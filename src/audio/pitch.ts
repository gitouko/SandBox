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
 * Bounded processing (0.1.5): a run longer than `CHUNK_SECONDS` is processed
 * in fixed chunks of its own sample index. Each chunk is a gated segment that
 * starts `PREROLL_SECONDS` before the chunk (so the processor has settled)
 * and continues `LOOKAHEAD_SECONDS` past it (so the gate after it does not
 * reach the chunk's own samples); consecutive chunks are joined by an
 * equal-power crossfade over the last `JOIN_SECONDS` before each boundary.
 * Every sample is a fixed function of the run, whichever chunk is processed
 * first, so playback and export stay identical; a seek deep into a long event
 * waits for one chunk instead of everything before it. A run of one chunk is
 * processed exactly as before (one gated segment).
 *
 * Processing happens off the main thread in a worker (or in-thread where no
 * worker is given, as in tests), one chunk at a time, starting with the chunk
 * that playback or export needs next, and arrives progressively: the mixer
 * plays what is ready and reports the rest as missing. Results are cached by
 * media generation, source range, pitch and loop; least recently used runs
 * are dropped beyond a budget.
 */

import type { AudioEvent, Id, Project, Track } from '../core/model.ts';
import { REVERSE_FRAME_BIAS, clipEnds, eventEnd, eventSoundLoop, isRetimed, sourceBase, sourceRange, wrapped, type Loop } from '../core/model.ts';
import { audioParts } from '../core/timeline.ts';
import { TICKS_PER_SECOND, type Ticks } from '../core/time.ts';
import type { MediaLibrary } from '../media/library.ts';
import { sourceSampleAt } from './mixer.ts';
import type { PcmCache } from './pcm.ts';
import { SegmentShifter, type StretchModule, type Voice } from './stretch.ts';
import { DEFAULT_PIECES, STRETCH_BLOCK, hasFormants, methodOf, stretchKey } from '../core/stretch.ts';
import { stretchWindow } from '../core/audioFx026Info.ts';
import { runStretch, stretchBy, stretchReach } from '../core/audioFx026.ts';

/**
 * A run: the media `assetId` over logical times [`s0`, `s1`), transposed by
 * `cents`. For plain events logical time is source time. For events with a
 * playback rate (`speed`) or reversed (`dir` −1) it is timeline time, and the
 * source is read at `base + dir × speed × time`: the input is resampled to
 * the rate and transposed back by the rate's pitch, so the event plays
 * longer or shorter at its own pitch (plus `cents`), as VEGAS's stretch
 * methods do without "Lock to stretch".
 */
export interface RunSpec {
  assetId: Id;
  s0: Ticks;
  s1: Ticks;
  cents: number;
  speed?: number;
  dir?: 1 | -1;
  base?: number;
  /** A stretch method other than Smooth, or formants of its own (0.3.4), and its text for keys. */
  voice?: RunVoice;
  how?: string;
}

/** What a run is processed with besides its transposition (`core/stretch.ts`): the processor's block and formants, or pieces of this many ms. */
export interface RunVoice extends Omit<Voice, 'cents'> { pieces?: number }

/** Whether the event's rate changes its speed but not its pitch (the rate's transposition is compensated). */
const keepsPitch = (e: AudioEvent): boolean => (e.rate ?? 1) !== 1 && e.preservePitch !== false && methodOf(e) !== 'none';

/**
 * Whether an audio event is read through a processed run: pitched, or played at a rate other
 * than 1 with its pitch preserved. A rated event whose pitch follows the rate (Preserve Pitch
 * off) and has no pitch of its own is read straight from its source, like a tape.
 */
export const needsRun = (e: AudioEvent): boolean => methodOf(e) !== 'none' && (!!e.pitch || keepsPitch(e) || !!formantsOf(e));

/**
 * The formants a run gives its sound, or null where they are left as they come out: `keep` counts
 * from where they are in the file, so for an event played at a rate from before that moved them.
 */
function formantsOf(e: AudioEvent): { formant: number; keep: boolean } | null {
  const s = e.stretch;
  if (!s || !hasFormants(methodOf(e)) || (!s.keepFormants && !s.formantShift)) return null;
  const by = 2 ** ((s.formantShift ?? 0) / 1200);
  if (!s.keepFormants) return { formant: by, keep: false };
  const rate = e.rate ?? 1;
  // Played at its own pitch, its formants are at their own place already.
  if (!s.formantShift && !e.pitch && (rate === 1 || keepsPitch(e))) return null;
  return { formant: by / rate, keep: true };
}

/** What of an event's stretch settings its run is processed with; undefined for Smooth, as before 0.3.4. */
export function runVoice(e: AudioEvent): RunVoice | undefined {
  const m = methodOf(e);
  if (m === 'none') return undefined;
  if (m === 'pieces') return { pieces: stretchWindow(e.stretch?.mode ?? DEFAULT_PIECES) };
  const f = formantsOf(e);
  if (m === 'smooth' && !f) return undefined;
  return { ...(m === 'smooth' ? {} : { block: STRETCH_BLOCK[m] }), ...f };
}

/**
 * The transposition of a run's input, in cents: the event's pitch, less the rate's own
 * transposition (1200 × log2 rate) when the pitch is preserved.
 */
export const runCents = (e: AudioEvent): number => (keepsPitch(e) ? e.pitch - 1200 * Math.log2(e.rate!) : e.pitch);

const runCache = new WeakMap<Track, Map<Id, RunSpec>>();

/** The processing run of every pitched audio event on `track` (cached per track object). */
export function pitchRuns(track: Track): Map<Id, RunSpec> {
  let out = runCache.get(track);
  if (out) return out;
  out = new Map();
  const groups = new Map<string, AudioEvent[]>();
  const retimed: AudioEvent[] = [];
  for (const e of track.events) {
    if (e.type !== 'audio' || !needsRun(e)) continue;
    if (isRetimed(e)) { retimed.push(e); continue; }
    const key = `${e.source.assetId}|${e.pitch}|${stretchKey(e)}|${e.start - sourceBase(e)}`;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  // Retimed events join a run when they read the same source line: same rate, direction and
  // base (the source time at timeline 0, within the rounding of a split), touching or overlapping.
  for (const e of retimed) {
    const speed = e.rate ?? 1;
    const dir = e.reverse ? -1 : 1;
    const base = sourceBase(e) - dir * speed * e.start;
    const key = `${e.source.assetId}|r${runCents(e)}|${stretchKey(e)}|${speed}|${dir}`;
    const near = [...groups.entries()].find(([k, list]) => k.startsWith(`${key}|`) && Math.abs(Number(k.slice(key.length + 1)) - base) <= 2 && list.length);
    const k = near ? near[0] : `${key}|${base}`;
    groups.set(k, [...(groups.get(k) ?? []), e]);
  }
  for (const list of groups.values()) list.sort((a, b) => a.start - b.start);
  for (const list of groups.values()) {
    // Events are in start order; merge those that touch or overlap.
    let members: AudioEvent[] = [];
    let end = -Infinity;
    const flush = () => {
      if (!members.length) return;
      const first = members[0];
      let spec: RunSpec;
      if (isRetimed(first)) {
        const speed = first.rate ?? 1;
        const dir = first.reverse ? -1 : 1;
        spec = { assetId: first.source.assetId, s0: first.start, s1: end, cents: runCents(first), speed, dir, base: sourceBase(first) - dir * speed * first.start };
      } else {
        const delta = first.start - sourceBase(first);
        spec = { assetId: first.source.assetId, s0: first.start - delta, s1: end - delta, cents: first.pitch };
      }
      const voice = runVoice(first);
      if (voice) spec = { ...spec, voice, how: stretchKey(first) };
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
export type PitchBackend = ((input: Float32Array[], sampleRate: number, cents: number | Voice, onPiece: (offset: number, data: Float32Array[]) => void, signal: AbortSignal) => Promise<void>) & { dispose?: () => void };

/** Bounded processing: chunk length, pre-roll, lookahead and join crossfade, in seconds of source. */
export const CHUNK_SECONDS = 8;
export const PREROLL_SECONDS = 0.5;
export const LOOKAHEAD_SECONDS = 0.25;
export const JOIN_SECONDS = 0.03;

export interface Run {
  key: string;
  assetId: Id;
  generation: number;
  rate: number;
  /** Native sample index (of logical source time) of `l[0]`. */
  i0: number;
  n: number;
  cents: number;
  /** Retimed runs: the playback rate, direction and source base (see `RunSpec`). */
  speed: number;
  dir: 1 | -1;
  base: number;
  voice?: RunVoice;
  /** What repeats, for a looping event. */
  loop: Loop | null;
  /** The subclip an event is held to where it goes on past it, in source time (0.3.4). */
  own: readonly [Ticks, Ticks] | null;
  /** Samples of the file before its sound starts (`AudioInfo.lead`). */
  lead: number;
  l: Float32Array;
  r: Float32Array;
  /** Chunk length, join crossfade, pre-roll and lookahead in samples. */
  chunk: number;
  xf: number;
  pre: number;
  ahead: number;
  /** Per chunk: output samples delivered, counted from the chunk's input start (`chunkInput`). */
  filled: Int32Array;
  /** Per chunk: complete. */
  complete: Uint8Array;
  /** Per boundary c (between chunks c − 1 and c): crossfaded. */
  joined: Uint8Array;
  /** Chunk c's own output before its boundary, awaiting the join with chunk c − 1. */
  early: Map<number, [Float32Array, Float32Array]>;
  /** The run index processing should continue from (where playback or export needs audio next). */
  want: number;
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

/** The input range [a, b) of chunk `c` (run indices). */
export function chunkInput(run: Pick<Run, 'n' | 'chunk' | 'pre' | 'ahead'>, c: number): [number, number] {
  const count = Math.ceil(run.n / run.chunk);
  if (count <= 1) return [0, run.n];
  return [Math.max(0, c * run.chunk - run.pre), Math.min(run.n, (c + 1) * run.chunk + run.ahead)];
}

/** Whether source time `m` is outside a subclip's range; the sample at its very end is. */
const outside = (own: readonly [Ticks, Ticks], m: Ticks): boolean => m < own[0] - REVERSE_FRAME_BIAS / 2 || m >= own[1] - REVERSE_FRAME_BIAS / 2;

/** Whether run sample `i` is processed (indices outside the run are silence, always ready). */
export function runReady(run: Run, i: number): boolean {
  if (i < 0 || i >= run.n) return true;
  const c = Math.floor(i / run.chunk);
  const count = run.complete.length;
  // The last `xf` samples before a boundary are the join: both chunks are needed.
  if (c + 1 < count && i >= (c + 1) * run.chunk - run.xf) return !!run.joined[c + 1];
  return i - chunkInput(run, c)[0] < run.filled[c];
}

/** The end of the processed stretch starting at `i` within its chunk (`i` itself when not ready). */
export function runReadyEnd(run: Run, i: number): number {
  if (i < 0 || i >= run.n || !runReady(run, i)) return i;
  const c = Math.floor(i / run.chunk);
  const count = run.complete.length;
  const a = chunkInput(run, c)[0];
  let end = Math.min(run.n, a + run.filled[c], (c + 1) * run.chunk);
  if (c + 1 < count && !run.joined[c + 1]) end = Math.min(end, (c + 1) * run.chunk - run.xf);
  else if (c + 1 < count && end >= (c + 1) * run.chunk - run.xf) end = (c + 1) * run.chunk;
  return Math.max(i, end);
}

/** About two minutes of 48 kHz stereo; runs in use are kept beyond it. */
const BUDGET_SAMPLES = 48000 * 120;
const IN_USE_MS = 2000;
const STALE_MS = 1500;

/** Whether nothing more will come to a run: every chunk is processed, or it failed (0.3.4). */
export const runDone = (run: Pick<Run, 'complete' | 'error'>): boolean => run.error !== null || run.complete.every((c) => c === 1);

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
  private spec(p: Project, track: Track, e: AudioEvent): Pick<Run, 'key' | 'assetId' | 'generation' | 'rate' | 'i0' | 'n' | 'cents' | 'loop' | 'own' | 'lead' | 'speed' | 'dir' | 'base' | 'voice'> | null {
    const spec = pitchRuns(track).get(e.id);
    const rate = this.pcm.rateOf(e.source.assetId);
    if (!spec || !rate) return null;
    const asset = p.assets[spec.assetId];
    const nt = TICKS_PER_SECOND / rate;
    const i0 = Math.ceil(spec.s0 / nt);
    const n = Math.max(0, Math.ceil(spec.s1 / nt) - i0);
    const loop = eventSoundLoop(asset, e);
    // An event that goes on past its subclip (0.3.4) hears nothing of the file round it, nor does what processes it.
    const ends = clipEnds(e);
    const [lo, hi] = sourceRange(e);
    const own = ends && (lo < ends[0] - nt || hi > ends[1] + nt) ? ends : null;
    const lead = asset?.audio?.lead ?? 0;
    const generation = this.library.generation(spec.assetId);
    const speed = spec.speed ?? 1;
    const dir = spec.dir ?? 1;
    const base = spec.base ?? 0;
    const retimed = spec.speed !== undefined;
    return { key: `${spec.assetId}@${generation}|${rate}|${i0}|${n}|${spec.cents}|${loop ? `${loop.period}${loop.from ? `+${loop.from}` : ''}` : 0}${lead ? `|+${lead}` : ''}${retimed ? `|x${speed}|${dir}|${base}` : ''}${spec.how ? `|${spec.how}` : ''}${own ? `|${own.join('-')}` : ''}`, assetId: spec.assetId, generation, rate, i0, n, cents: spec.cents, loop, own, lead, speed, dir, base, ...(spec.voice ? { voice: spec.voice } : {}) };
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
    const wantFirst = new Set<Run>();
    for (const { event: e, track } of audioParts(p, t0, t1)) {
      if (!needsRun(e)) continue;
      const s = this.spec(p, track, e);
      if (!s) continue;
      let run = this.runs.get(s.key);
      if (!run || (run.error && !awaited)) {
        if (run) this.drop(run);
        run = this.create(s);
      }
      run.wanted = now;
      run.awaited ||= awaited;
      // Where this mix needs the run first: processing continues from there.
      const nt = TICKS_PER_SECOND / run.rate;
      const logical = isRetimed(e) ? Math.max(t0, e.start) : sourceBase(e) + Math.max(0, t0 - e.start);
      const idx = Math.max(0, Math.min(run.n - 1, Math.floor(logical / nt) - run.i0));
      run.want = wantFirst.has(run) ? Math.min(run.want, idx) : idx;
      wantFirst.add(run);
      jobs.push(run.done.then(() => { if (run.error) throw run.error; }));
    }
    this.pump();
    return Promise.all(jobs).then(() => {});
  }

  private create(s: NonNullable<ReturnType<PitchCache['spec']>>): Run {
    let settle = () => {};
    const done = new Promise<void>((res) => { settle = res; });
    const chunk = Math.max(1, Math.round(CHUNK_SECONDS * s.rate));
    const count = Math.max(1, Math.ceil(s.n / chunk));
    const run: Run = {
      ...s, l: new Float32Array(s.n), r: new Float32Array(s.n), done, error: null, settle,
      chunk, xf: Math.round(JOIN_SECONDS * s.rate), pre: Math.round(PREROLL_SECONDS * s.rate), ahead: Math.round(LOOKAHEAD_SECONDS * s.rate),
      filled: new Int32Array(count), complete: new Uint8Array(count), joined: new Uint8Array(count), early: new Map(), want: 0,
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
      for (let c = this.nextChunk(run); c >= 0; c = this.nextChunk(run)) {
        const [a, b] = chunkInput(run, c);
        const pieces = run.voice?.pieces;
        const input = pieces ? await this.pieces(run, a, b, pieces) : await this.gather(run, a, b);
        if (this.runs.get(run.key) !== run || this.library.generation(run.assetId) !== run.generation) throw new DOMException('Media changed', 'AbortError');
        if (pieces) this.deliver(run, c, a, 0, input);
        else await this.backend()(input, run.rate, run.voice ? { cents: run.cents, ...run.voice } : run.cents, (offset, data) => this.deliver(run, c, a, offset, data), run.abort.signal);
        run.complete[c] = 1;
        this.join(run, c);
        this.join(run, c + 1);
        this.onProgress?.();
      }
      this.finish(run, null);
    } catch (e) {
      const aborted = (e as DOMException).name === 'AbortError';
      this.finish(run, aborted ? new Error('Pitch processing was canceled.') : new Error(`Pitch processing failed: ${(e as Error).message || (e as Error).name}`));
      // An abandoned run is not cached as failed: asking again starts over.
      if (aborted) this.drop(run);
      else console.warn('Pitch processing failed', e);
    }
  }

  /** The next chunk to process: the first incomplete one from where audio is wanted, then any earlier one. */
  private nextChunk(run: Run): number {
    const count = run.complete.length;
    const from = Math.min(count - 1, Math.floor(run.want / run.chunk));
    for (let c = from; c < count; c++) if (!run.complete[c]) return c;
    for (let c = 0; c < from; c++) if (!run.complete[c]) return c;
    return -1;
  }

  /** A piece of chunk `c`'s output (`offset` from its input start `a`): its own samples go to the run, the part before its boundary waits for the join. */
  private deliver(run: Run, c: number, a: number, offset: number, data: Float32Array[]): void {
    const L = data[0];
    const Rr = data[1] ?? data[0];
    const own0 = c * run.chunk;
    const own1 = Math.min(run.n, (c + 1) * run.chunk);
    const count = run.complete.length;
    for (let j = 0; j < L.length; j++) {
      const k = a + offset + j;
      if (k >= own0 && k < own1) {
        // A chunk's last `xf` samples are crossfaded later; until then they hold this chunk's output.
        if (!(c + 1 < count && run.joined[c + 1] && k >= own1 - run.xf)) { run.l[k] = L[j]; run.r[k] = Rr[j]; }
      } else if (c > 0 && k >= own0 - run.xf && k < own0) {
        let e = run.early.get(c);
        if (!e) { e = [new Float32Array(run.xf), new Float32Array(run.xf)]; run.early.set(c, e); }
        e[0][k - (own0 - run.xf)] = L[j];
        e[1][k - (own0 - run.xf)] = Rr[j];
      }
    }
    run.filled[c] = Math.max(run.filled[c], offset + L.length);
    // The join after this chunk needs this chunk's samples before the boundary.
    this.join(run, c + 1);
    this.join(run, c);
    this.onProgress?.();
  }

  /** Crossfades boundary c (equal power) once chunk c − 1 is complete and chunk c has delivered its samples before the boundary. */
  private join(run: Run, c: number): void {
    if (c <= 0 || c >= run.complete.length || run.joined[c] || !run.complete[c - 1]) return;
    const b = c * run.chunk;
    const [a] = chunkInput(run, c);
    if (run.filled[c] < b - a) return;
    const e = run.early.get(c)!;
    for (let j = 0; j < run.xf; j++) {
      const k = b - run.xf + j;
      const w = ((j + 0.5) / run.xf) * (Math.PI / 2);
      run.l[k] = run.l[k] * Math.cos(w) + e[0][j] * Math.sin(w);
      run.r[k] = run.r[k] * Math.cos(w) + e[1][j] * Math.sin(w);
    }
    run.early.delete(c);
    run.joined[c] = 1;
  }

  /** The run's input over run indices [a, b): source samples at its logical positions, wrapped into the file for looping media. */
  private async gather(run: Run, a: number, b: number): Promise<Float32Array[]> {
    const nt = TICKS_PER_SECOND / run.rate;
    const n = b - a;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    if (run.speed !== 1 || run.dir !== 1 || run.base !== 0) {
      // Retimed: the source line base + dir × speed × time, resampled through the band-limited
      // interpolator (its cutoff lowered when reading faster than the file's own rate).
      const m0 = run.base + run.dir * run.speed * (run.i0 + a) * nt;
      const m1 = run.base + run.dir * run.speed * (run.i0 + b) * nt;
      await this.loadLine(run, m0, m1);
      const at: [number, number] = [0, 0];
      const cut = run.speed > 1 ? 0.5 / run.speed : 0.5;
      for (let k = 0; k < n; k++) {
        let m = run.base + run.dir * run.speed * (run.i0 + a + k) * nt;
        m = wrapped(run.loop, m);
        if (m < 0 || (run.own && outside(run.own, m))) { l[k] = 0; r[k] = 0; continue; }
        if (!sourceSampleAt(this.pcm, run.assetId, run.rate, m / nt + run.lead, at, cut)) throw new Error('audio could not be decoded');
        l[k] = at[0];
        r[k] = at[1];
      }
      return [l, r];
    }
    if (!run.loop) {
      await this.pcm.load(run.assetId, run.i0 + a + run.lead, run.i0 + b + run.lead);
      for (let k = 0; k < n;) {
        const i = run.i0 + a + k + run.lead;
        if (i < 0) { k++; continue; }
        const c = this.pcm.chunkAt(run.assetId, i, run.rate);
        if (!c) throw new Error('audio could not be decoded');
        const from = i - c.base;
        const count = Math.min(n - k, c.chunk.l.length - from);
        l.set(c.chunk.l.subarray(from, from + count), k);
        r.set(c.chunk.r.subarray(from, from + count), k);
        k += count;
      }
      if (run.own) for (let k = 0; k < n; k++) if (outside(run.own, (run.i0 + a + k) * nt)) { l[k] = 0; r[k] = 0; }
      return [l, r];
    }
    await this.loadLoop(run, run.loop);
    const at: [number, number] = [0, 0];
    for (let k = 0; k < n; k++) {
      // Logical sample times are whole ticks, so wrapping them is exact; the media position may fall between samples.
      const m = wrapped(run.loop, (run.i0 + a + k) * nt);
      if (!sourceSampleAt(this.pcm, run.assetId, run.rate, m / nt + run.lead, at)) throw new Error('audio could not be decoded');
      l[k] = at[0];
      r[k] = at[1];
    }
    return [l, r];
  }

  private loadLoop(run: Run, loop: Loop): Promise<unknown> {
    const nt = TICKS_PER_SECOND / run.rate;
    return this.pcm.load(run.assetId, Math.max(0, Math.floor(loop.from / nt) + run.lead - 64), Math.ceil((loop.from + loop.period) / nt) + run.lead + 64);
  }

  /** Decodes what a line from source time `m0` to `m1` reads of the run's file. */
  private async loadLine(run: Run, m0: number, m1: number): Promise<void> {
    const nt = TICKS_PER_SECOND / run.rate;
    const lo = Math.floor(Math.min(m0, m1) / nt) - 64;
    const hi = Math.ceil(Math.max(m0, m1) / nt) + 64;
    if (run.loop) await this.loadLoop(run, run.loop);
    else await this.pcm.load(run.assetId, Math.max(0, lo + run.lead), Math.max(0, hi + run.lead));
  }

  /**
   * Output [a, b) of a run stretched in pieces (0.3.4; `runStretch`): the pieces are cut from the
   * file's own sound read at the speed that gives the pitch heard, each where the event is in it at
   * that moment. Nothing outside the run's own part of the file is in them.
   */
  private async pieces(run: Run, a: number, b: number, windowMs: number): Promise<Float32Array[]> {
    const nt = TICKS_PER_SECOND / run.rate;
    const st = stretchBy(2 ** (run.cents / 1200), windowMs, run.rate);
    const [lo, hi] = stretchReach(st, a, b);
    const from = Math.max(0, lo);
    const n = Math.max(0, Math.min(hi, Math.ceil(run.n / st.factor)) - from);
    const speed = run.speed * st.factor;
    const m0 = run.base + run.dir * run.speed * run.i0 * nt;
    const line = (j: number) => m0 + run.dir * speed * (from + j) * nt;
    await this.loadLine(run, line(0), line(n));
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    const at: [number, number] = [0, 0];
    const cut = speed > 1 ? 0.5 / speed : 0.5;
    for (let j = 0; j < n; j++) {
      let m = line(j);
      m = wrapped(run.loop, m);
      if (m < 0 || (run.own && outside(run.own, m))) continue;
      if (!sourceSampleAt(this.pcm, run.assetId, run.rate, m / nt + run.lead, at, cut)) throw new Error('audio could not be decoded');
      l[j] = at[0];
      r[j] = at[1];
    }
    return runStretch(st, l, r, from, a, b);
  }

  private drop(run: Run): void {
    if (this.runs.get(run.key) !== run) return;
    this.runs.delete(run.key);
    this.resident -= run.n;
    run.abort.abort();
    if (!run.error && run.complete.some((x) => !x)) this.finish(run, new Error('Pitch processing was canceled.'));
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
