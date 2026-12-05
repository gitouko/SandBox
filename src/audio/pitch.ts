/**
 * Pitch-shifted audio for events with a non-zero pitch, shared by playback
 * and export.
 *
 * Processing runs. Events on one track that read the same media at the same
 * pitch with the same alignment (start − offset) and touch or overlap form
 * one run, processed as a single gated segment (`stretch.ts`) and read by
 * each event for its own part. An untouched split therefore sounds exactly
 * like the unsplit event; once the halves are moved apart, trimmed or pitched
 * differently, each is processed on its own, and nothing outside an event's
 * run reaches the processor. Duplicates of one note share their run.
 *
 * Runs are indexed in native samples of logical source time (index k is
 * source time k × native sample ticks). For looping media the input is read
 * at those logical times wrapped into the file, so the processed audio
 * continues across loop boundaries on the event's unwrapped clock.
 *
 * Processing happens off the main thread in a worker (or in-thread where no
 * worker is given, as in tests), one run at a time, in the order requested,
 * and arrives progressively: the mixer plays what is ready and reports the
 * rest as missing. Results are cached by media generation, source range,
 * pitch and loop; least recently used runs are dropped beyond a budget.
 */

import type { AudioEvent, Id, Project, Track } from '../core/model.ts';
import { eventEnd } from '../core/model.ts';
import { audioParts } from '../core/timeline.ts';
import { TICKS_PER_SECOND, type Ticks } from '../core/time.ts';
import type { MediaLibrary } from '../media/library.ts';
import { sourceSampleAt } from './mixer.ts';
import type { PcmCache } from './pcm.ts';
import { SegmentShifter, type StretchModule } from './stretch.ts';

/** A run in source time: the media `assetId` from `s0` to `s1`, transposed by `cents`. */
export interface RunSpec {
  assetId: Id;
  s0: Ticks;
  s1: Ticks;
  cents: number;
}

const runCache = new WeakMap<Track, Map<Id, RunSpec>>();

/** The processing run of every pitched audio event on `track` (cached per track object). */
export function pitchRuns(track: Track): Map<Id, RunSpec> {
  let out = runCache.get(track);
  if (out) return out;
  out = new Map();
  const groups = new Map<string, AudioEvent[]>();
  for (const e of track.events) {
    if (e.type !== 'audio' || !e.pitch) continue;
    const key = `${e.source.assetId}|${e.pitch}|${e.start - e.offset}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  for (const list of groups.values()) {
    // Events are in start order; merge those that touch or overlap.
    let members: AudioEvent[] = [];
    let end = -Infinity;
    const flush = () => {
      if (!members.length) return;
      const first = members[0];
      const delta = first.start - first.offset;
      const spec: RunSpec = { assetId: first.source.assetId, s0: first.start - delta, s1: end - delta, cents: first.pitch };
      for (const m of members) out!.set(m.id, spec);
      members = [];
    };
    for (const e of list) {
      if (e.start > end) flush();
      members.push(e);
      end = Math.max(end, eventEnd(e));
    }
    flush();
  }
  runCache.set(track, out);
  return out;
}

/** Processes one run's input; `onPiece` receives consecutive output pieces. Rejects with an AbortError when aborted. */
export type PitchBackend = ((input: Float32Array[], sampleRate: number, cents: number, onPiece: (offset: number, data: Float32Array[]) => void, signal: AbortSignal) => Promise<void>) & { dispose?: () => void };

export interface Run {
  key: string;
  assetId: Id;
  generation: number;
  rate: number;
  /** Native sample index (of logical source time) of `l[0]`. */
  i0: number;
  n: number;
  cents: number;
  /** Loop length in ticks for looping media, else 0. */
  loop: Ticks;
  l: Float32Array;
  r: Float32Array;
  /** Samples processed so far, from the start. */
  ready: number;
  done: Promise<void>;
  error: Error | null;
  settle: () => void;
  lastUsed: number;
  /** When `prepare` last asked for it; runs nobody asked for lately are skipped or abandoned. */
  wanted: number;
  /** An export is waiting for it: never abandon. */
  awaited: boolean;
  abort: AbortController;
}

/** About two minutes of 48 kHz stereo; runs in use are kept beyond it. */
const BUDGET_SAMPLES = 48000 * 120;
const IN_USE_MS = 2000;
const STALE_MS = 1500;

export class PitchCache {
  private runs = new Map<string, Run>();
  private queue: Run[] = [];
  private active: Run | null = null;
  private resident = 0;
  private readonly library: MediaLibrary;
  private readonly pcm: PcmCache;
  private readonly makeBackend: () => PitchBackend;
  private backendInstance: PitchBackend | null = null;
  /** Called when processed audio arrives, e.g. to redraw. */
  onProgress: (() => void) | null = null;

  constructor(library: MediaLibrary, pcm: PcmCache, backend: () => PitchBackend) {
    this.library = library;
    this.pcm = pcm;
    this.makeBackend = backend;
  }

  private backend(): PitchBackend {
    return (this.backendInstance ??= this.makeBackend());
  }

  /** The run an event reads, if the event is pitched and its media is attached. */
  private spec(p: Project, track: Track, e: AudioEvent): Omit<Run, 'l' | 'r' | 'ready' | 'done' | 'error' | 'settle' | 'lastUsed' | 'wanted' | 'awaited' | 'abort'> | null {
    const spec = pitchRuns(track).get(e.id);
    const rate = this.pcm.rateOf(e.source.assetId);
    if (!spec || !rate) return null;
    const asset = p.assets[spec.assetId];
    const nt = TICKS_PER_SECOND / rate;
    const i0 = Math.ceil(spec.s0 / nt);
    const n = Math.max(0, Math.ceil(spec.s1 / nt) - i0);
    const loop = asset?.loop ? asset.duration : 0;
    const generation = this.library.generation(spec.assetId);
    return { key: `${spec.assetId}@${generation}|${rate}|${i0}|${n}|${spec.cents}|${loop}`, assetId: spec.assetId, generation, rate, i0, n, cents: spec.cents, loop };
  }

  /** The processed run for a pitched event, or null when not requested yet. */
  lookup(p: Project, track: Track, e: AudioEvent): Run | null {
    const s = this.spec(p, track, e);
    const run = s ? this.runs.get(s.key) : undefined;
    if (!run) return null;
    run.lastUsed = performance.now();
    return run;
  }

  /**
   * Starts processing every run the mix of [t0, t1) needs. The promise
   * settles when all of them are complete (export awaits it with `awaited`;
   * playback just asks ahead and lets the mix play what is ready).
   */
  prepare(p: Project, t0: Ticks, t1: Ticks, awaited = false): Promise<void> {
    const now = performance.now();
    const jobs: Promise<void>[] = [];
    for (const { event: e, track } of audioParts(p, t0, t1)) {
      if (!e.pitch) continue;
      const s = this.spec(p, track, e);
      if (!s) continue;
      let run = this.runs.get(s.key);
      if (!run || (run.error && !awaited)) {
        if (run) this.drop(run);
        run = this.create(s);
      }
      run.wanted = now;
      run.awaited ||= awaited;
      jobs.push(run.done.then(() => { if (run.error) throw run.error; }));
    }
    this.pump();
    return Promise.all(jobs).then(() => {});
  }

  private create(s: NonNullable<ReturnType<PitchCache['spec']>>): Run {
    let settle = () => {};
    const done = new Promise<void>((res) => { settle = res; });
    const run: Run = {
      ...s, l: new Float32Array(s.n), r: new Float32Array(s.n), ready: 0, done, error: null, settle,
      lastUsed: performance.now(), wanted: performance.now(), awaited: false, abort: new AbortController(),
    };
    this.runs.set(run.key, run);
    this.resident += s.n;
    this.queue.push(run);
    return run;
  }

  private finish(run: Run, error: Error | null): void {
    run.error = error;
    run.settle();
  }

  /** Runs the next queued run; one at a time, because processors are shared. */
  private pump(): void {
    if (this.active) {
      const a = this.active;
      if (!a.awaited && performance.now() - a.wanted > STALE_MS) a.abort.abort();
      return;
    }
    let run: Run | undefined;
    while ((run = this.queue.shift())) {
      if (this.runs.get(run.key) !== run) continue;
      if (run.awaited || performance.now() - run.wanted <= STALE_MS) break;
      // Nobody asked for it lately (an intermediate pitch, a passed position): skip it.
      this.drop(run);
    }
    if (!run) return;
    this.active = run;
    void this.process(run).finally(() => {
      this.active = null;
      this.evict();
      this.pump();
    });
  }

  private async process(run: Run): Promise<void> {
    try {
      const input = await this.gather(run);
      if (this.runs.get(run.key) !== run || this.library.generation(run.assetId) !== run.generation) throw new DOMException('Media changed', 'AbortError');
      await this.backend()(input, run.rate, run.cents, (offset, data) => {
        run.l.set(data[0], offset);
        run.r.set(data[1] ?? data[0], offset);
        run.ready = offset + data[0].length;
        this.onProgress?.();
      }, run.abort.signal);
      this.finish(run, null);
    } catch (e) {
      const aborted = (e as DOMException).name === 'AbortError';
      this.finish(run, aborted ? new Error('Pitch processing was canceled.') : new Error(`Pitch processing failed: ${(e as Error).message || (e as Error).name}`));
      // An abandoned run is not cached as failed: asking again starts over.
      if (aborted) this.drop(run);
      else console.warn('Pitch processing failed', e);
    }
  }

  /** The run's input: source samples at its logical positions, wrapped into the file for looping media. */
  private async gather(run: Run): Promise<Float32Array[]> {
    const nt = TICKS_PER_SECOND / run.rate;
    const l = new Float32Array(run.n);
    const r = new Float32Array(run.n);
    if (!run.loop) {
      await this.pcm.load(run.assetId, run.i0, run.i0 + run.n);
      for (let k = 0; k < run.n;) {
        const i = run.i0 + k;
        if (i < 0) { k++; continue; }
        const c = this.pcm.chunkAt(run.assetId, i, run.rate);
        if (!c) throw new Error('audio could not be decoded');
        const from = i - c.base;
        const count = Math.min(run.n - k, c.chunk.l.length - from);
        l.set(c.chunk.l.subarray(from, from + count), k);
        r.set(c.chunk.r.subarray(from, from + count), k);
        k += count;
      }
      return [l, r];
    }
    await this.pcm.load(run.assetId, 0, Math.ceil(run.loop / nt) + 1);
    const at: [number, number] = [0, 0];
    for (let k = 0; k < run.n; k++) {
      // Logical sample times are whole ticks, so wrapping them is exact; the media position may fall between samples.
      const m = (((run.i0 + k) * nt) % run.loop + run.loop) % run.loop;
      if (!sourceSampleAt(this.pcm, run.assetId, run.rate, m / nt, at)) throw new Error('audio could not be decoded');
      l[k] = at[0];
      r[k] = at[1];
    }
    return [l, r];
  }

  private drop(run: Run): void {
    if (this.runs.get(run.key) !== run) return;
    this.runs.delete(run.key);
    this.resident -= run.n;
    run.abort.abort();
    if (!run.error && run.ready < run.n) this.finish(run, new Error('Pitch processing was canceled.'));
  }

  private evict(): void {
    if (this.resident <= BUDGET_SAMPLES) return;
    const now = performance.now();
    const old = [...this.runs.values()].filter((r) => r !== this.active && !r.awaited && now - r.lastUsed > IN_USE_MS && now - r.wanted > IN_USE_MS).sort((a, b) => a.lastUsed - b.lastUsed);
    for (const r of old) {
      if (this.resident <= BUDGET_SAMPLES) break;
      this.drop(r);
    }
  }

  /** Drops everything derived from an asset's media (relinked, replaced or removed). */
  forget(assetId: Id): void {
    for (const r of [...this.runs.values()]) if (r.assetId === assetId) this.drop(r);
  }

  clear(): void {
    for (const r of [...this.runs.values()]) this.drop(r);
    this.queue = [];
  }

  /** Clears and stops the backend (its worker). */
  dispose(): void {
    this.clear();
    this.backendInstance?.dispose?.();
    this.backendInstance = null;
  }
}

/** Processes in the calling thread: for tests and environments without workers. */
export function inThreadBackend(load: () => Promise<StretchModule>): PitchBackend {
  let mod: Promise<StretchModule> | null = null;
  return async (input, rate, cents, onPiece, signal) => {
    mod ??= load();
    const sh = new SegmentShifter(await mod, input, rate, cents);
    while (!sh.finished) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      const at = sh.delivered;
      onPiece(at, sh.step());
    }
  };
}

/**
 * Processes in a dedicated worker (`pitchWorker.ts`), so long runs never block
 * the interface or the audio scheduler. Runs are sent one at a time; pieces
 * come back as they are ready.
 */
export function workerBackend(): PitchBackend {
  let worker: Worker | null = null;
  let next = 0;
  const pending = new Map<number, { onPiece: (offset: number, data: Float32Array[]) => void; resolve: () => void; reject: (e: Error) => void }>();
  const start = () => {
    const w = new Worker(new URL('./pitchWorker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (ev: MessageEvent) => {
      const m = ev.data as { id: number; offset?: number; data?: Float32Array[]; done?: boolean; error?: string };
      const job = pending.get(m.id);
      if (!job) return;
      if (m.data) job.onPiece(m.offset!, m.data);
      if (m.done) { pending.delete(m.id); job.resolve(); }
      if (m.error) { pending.delete(m.id); job.reject(new Error(m.error)); }
    };
    w.onerror = (ev) => {
      for (const job of pending.values()) job.reject(new Error(ev.message || 'the pitch worker stopped'));
      pending.clear();
      worker = null;
    };
    return w;
  };
  const backend: PitchBackend = (input, rate, cents, onPiece, signal) => new Promise<void>((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
    worker ??= start();
    const id = ++next;
    pending.set(id, { onPiece, resolve, reject });
    signal.addEventListener('abort', () => {
      if (!pending.delete(id)) return;
      worker?.postMessage({ cancel: id });
      reject(new DOMException('Aborted', 'AbortError'));
    }, { once: true });
    worker.postMessage({ id, rate, cents, input }, input.map((c) => c.buffer));
  });
  backend.dispose = () => {
    worker?.terminate();
    worker = null;
    for (const job of pending.values()) job.reject(new DOMException('Aborted', 'AbortError'));
    pending.clear();
  };
  return backend;
}
