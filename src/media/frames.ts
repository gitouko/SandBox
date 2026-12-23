/**
 * Decoded video frames for preview, playback and export.
 *
 * Two access paths, both returning the last frame whose timestamp is at or
 * before the requested source time:
 * - `sequential`: one decode lane per timeline event for forward playback and
 *   export. A lane keeps an iterator and advances it; a jump backwards or far
 *   ahead restarts it from the nearest keyframe. Two events showing the same
 *   file at different times get independent lanes.
 * - `exact`: random access for a paused or scrubbed playhead. Each asset has
 *   at most one decode in flight per channel; a newer request replaces any
 *   queued one and superseded requests resolve to SUPERSEDED, so the latest
 *   position always wins. Separate channels (the preview, the Pan/Crop
 *   workspace) do not supersede each other.
 *
 * Every returned sample is a clone owned by the caller, who must close it.
 * VideoFrames pin decoder memory, so caches stay small. Everything held for
 * an asset belongs to one attachment of its media (`MediaLibrary.generation`):
 * after a relink, older decoders, lanes and cached frames are dropped and
 * results still in flight for them are discarded.
 */

import { VideoSampleSink, type VideoSample } from 'mediabunny';
import type { Id } from '../core/model.ts';
import type { MediaLibrary } from './library.ts';

/** Forward distance (seconds) a lane decodes through instead of seeking. */
const MAX_FORWARD_DECODE = 2;
const EPS = 1e-7;
/** How far back an earlier event's lane may stand to be taken over: decoding this much is less than a new start. */
const ADOPT_SECONDS = 0.5;

const covers = (s: VideoSample, t: number) => s.timestamp <= t + EPS && t < s.timestamp + Math.max(s.duration, EPS) - EPS;

interface Lane {
  assetId: Id;
  generation: number;
  /** Source time the lane started decoding from. */
  from: number;
  /** Whether `current` has moved past the first decoded frame. */
  advanced: boolean;
  iter: AsyncGenerator<VideoSample, void, unknown>;
  current: VideoSample | null;
  next: VideoSample | null;
  ended: boolean;
  busy: Promise<unknown> | null;
  lastUsed: number;
}

interface ExactState {
  inFlight: boolean;
  /** Waiting requests, all of one batch (one picture): a newer batch supersedes them. */
  queued: { t: number; resolve: (s: VideoSample | null | typeof SUPERSEDED) => void; batch: number }[];
}

/** Frames kept per file for exact access: at least this many, more when one picture reads more times of it. */
const CACHE_MIN = 3;
const CACHE_MAX = 24;
let batchSeq = 0;

/**
 * A new batch number for exact requests that belong to one picture: requests of
 * the same batch never supersede each other (0.2.2: three events reading one file
 * at different times left the paused preview undrawn), a newer batch supersedes
 * the older ones still waiting.
 */
export function newFrameBatch(): number {
  return ++batchSeq;
}

/** Resolution of an exact request that a newer request for the same file replaced. */
export const SUPERSEDED = Symbol('superseded');

export class FrameProvider {
  private sinks = new Map<Id, { generation: number; sink: VideoSampleSink }>();
  private lanes = new Map<string, Lane>();
  private exactState = new Map<Id, ExactState>();
  /** Recently decoded frames per asset for exact access (owned here). */
  private cache = new Map<Id, VideoSample[]>();
  /** Per file: the latest batch and how many times of the file it asked for (sizes the cache). */
  private wanted = new Map<Id, { batch: number; n: number }>();
  private readonly library: MediaLibrary;

  constructor(library: MediaLibrary) {
    this.library = library;
  }

  private sink(assetId: Id): VideoSampleSink | null {
    const generation = this.library.generation(assetId);
    let s = this.sinks.get(assetId);
    if (s && s.generation !== generation) { this.forget(assetId); s = undefined; }
    if (!s) {
      const track = this.library.get(assetId)?.video;
      if (!track) return null;
      s = { generation, sink: new VideoSampleSink(track) };
      this.sinks.set(assetId, s);
    }
    return s.sink;
  }

  /** Frame for forward playback or export on the lane `key` (normally the event id). */
  async sequential(key: string, asset: Id, t: number): Promise<VideoSample | null> {
    // Decoders and frames belong to the physical source, shared by the entries that read it.
    const assetId = this.library.resource(asset);
    let lane = this.lanes.get(key) ?? this.adopt(key, assetId, t);
    if (lane?.busy) await lane.busy.catch(() => {});
    lane = this.lanes.get(key);
    // A lane serves forward requests from where it started, up to a short distance past its
    // current frame. Asking for a time before the current frame means going back: restart.
    const cur = lane?.current;
    const generation = this.library.generation(assetId);
    const usable = lane && lane.assetId === assetId && lane.generation === generation && t + EPS >= lane.from &&
      (!cur || !lane.advanced || cur.timestamp <= t + EPS) &&
      t - Math.max(lane.from, cur?.timestamp ?? lane.from) < MAX_FORWARD_DECODE;
    if (!usable) {
      if (lane) this.closeLane(key);
      const sink = this.sink(assetId);
      if (!sink) return null;
      lane = { assetId, generation, from: t, advanced: false, iter: sink.samples(t), current: null, next: null, ended: false, busy: null, lastUsed: performance.now() };
      this.lanes.set(key, lane);
    }
    const l = lane!;
    l.lastUsed = performance.now();
    const work = this.advance(l, t);
    l.busy = work;
    try {
      await work;
    } catch (e) {
      // A failed decoder cannot continue; the next request starts a fresh lane.
      l.busy = null;
      this.closeLane(key);
      throw e;
    } finally {
      l.busy = null;
    }
    if (this.lanes.get(key) !== l || !l.current || l.current.timestamp > t + EPS) return null;
    return l.current.clone();
  }

  /**
   * The frame after the one the lane `key` last returned (Frame Blend), or
   * null at the end of the file. Call right after `sequential` for the same key.
   */
  sequentialNext(key: string): VideoSample | null {
    const l = this.lanes.get(key);
    return l?.next ? l.next.clone() : null;
  }

  private async advance(l: Lane, t: number): Promise<void> {
    if (!l.current) {
      const r = await l.iter.next();
      if (r.done) { l.ended = true; return; }
      l.current = r.value;
    }
    for (;;) {
      if (!l.next && !l.ended) {
        const r = await l.iter.next();
        if (r.done) l.ended = true;
        else l.next = r.value;
      }
      if (l.next && l.next.timestamp <= t + EPS) {
        l.current.close();
        l.current = l.next;
        l.next = null;
        l.advanced = true;
      } else {
        return;
      }
    }
  }

  private closeLane(key: string): void {
    const l = this.lanes.get(key);
    if (!l) return;
    this.lanes.delete(key);
    const close = () => {
      l.current?.close();
      l.next?.close();
      void l.iter.return(undefined).catch(() => {});
    };
    if (l.busy) void l.busy.finally(close);
    else close();
  }

  /** When the picture being drawn was begun: lanes last used before it belong to earlier ones. */
  private drawing = 0;

  /** Playback is about to draw a picture from the lanes (0.3.4). */
  beginDraw(): void { this.drawing = performance.now(); }

  /**
   * The picture is drawn: the lanes it did not use are closed. Until 0.3.4 playback kept one for every
   * event it had passed (a decoder and up to two frames each) until it was stopped: ten seconds of
   * a quickly cut project held sixty decoders, more than a phone gives a page before closing it.
   */
  endDraw(): void {
    for (const [key, l] of this.lanes) if (l.lastUsed < this.drawing) this.closeLane(key);
  }

  /**
   * A new event that goes on where an earlier one stopped reading the same file (a clip cut in pieces)
   * takes its lane over instead of starting another decoder at the keyframe before. Only a lane no
   * event of the last drawn picture needed since is taken, and only where it gives what a new one would:
   * its frame is at or before `t`, a short way back.
   */
  private adopt(key: string, assetId: Id, t: number): Lane | undefined {
    if (!this.drawing) return undefined;
    const generation = this.library.generation(assetId);
    let best: [string, Lane] | null = null;
    for (const [k, l] of this.lanes) {
      if (l.assetId !== assetId || l.generation !== generation || l.busy || !l.current || l.lastUsed >= this.drawing || this.awaited.has(k)) continue;
      const back = t - l.current.timestamp;
      if (back < -EPS || back >= ADOPT_SECONDS || t + EPS < l.from || (best && l.current.timestamp <= best[1].current!.timestamp)) continue;
      best = [k, l];
    }
    if (!best) return undefined;
    this.lanes.delete(best[0]);
    this.lanes.set(key, best[1]);
    return best[1];
  }

  /** Lanes of the picture being drawn: not to be given away before their own events have asked. */
  private awaited: ReadonlySet<string> = new Set();
  expect(keys: ReadonlySet<string>): void { this.awaited = keys; }

  /** Closes lanes not used in the last `idleMs`, or all with 0. */
  releaseLanes(idleMs = 0, keep?: ReadonlySet<string>): void {
    const now = performance.now();
    for (const [key, l] of this.lanes) if (!keep?.has(key) && now - l.lastUsed >= idleMs) this.closeLane(key);
  }

  /**
   * Random-access frame: null when the file has no frame at `t` (before its
   * first frame), SUPERSEDED when a newer request for the same file replaced it.
   */
  exact(asset: Id, t: number, channel = 'preview', batch = newFrameBatch()): Promise<VideoSample | null | typeof SUPERSEDED> {
    const assetId = this.library.resource(asset);
    if (!this.sink(assetId)) return Promise.resolve(null);
    const w = this.wanted.get(assetId);
    if (w?.batch === batch) w.n++;
    else if (!w || batch > w.batch) this.wanted.set(assetId, { batch, n: 1 });
    const hit = this.cache.get(assetId)?.find((s) => covers(s, t));
    if (hit) return Promise.resolve(hit.clone());
    const key = `${channel}|${assetId}`;
    let st = this.exactState.get(key);
    if (!st) {
      st = { inFlight: false, queued: [] };
      this.exactState.set(key, st);
    }
    return new Promise((resolve) => {
      // An older picture's waiting requests give way; this picture's own requests all wait their turn.
      const keep = st.queued.filter((q) => q.batch >= batch);
      for (const q of st.queued) if (q.batch < batch) q.resolve(SUPERSEDED);
      st.queued = keep;
      st.queued.push({ t, resolve, batch });
      if (!st.inFlight) void this.pump(assetId, st);
    });
  }

  private async pump(assetId: Id, st: ExactState): Promise<void> {
    st.inFlight = true;
    while (st.queued.length) {
      const { t, resolve } = st.queued.shift()!;
      try {
        const cached = this.cache.get(assetId)?.find((s) => covers(s, t));
        if (cached) { resolve(cached.clone()); continue; }
        const sink = this.sink(assetId);
        const sample = sink ? await sink.getSample(t) : null;
        // The media changed while decoding: this frame belongs to the old file.
        if (sink !== this.sink(assetId)) { sample?.close(); resolve(SUPERSEDED); continue; }
        if (sample) this.remember(assetId, sample);
        resolve(sample?.clone() ?? null);
      } catch (e) {
        console.warn('Frame decode failed', e);
        resolve(null);
      }
    }
    st.inFlight = false;
  }

  private remember(assetId: Id, sample: VideoSample): void {
    const list = this.cache.get(assetId) ?? [];
    list.unshift(sample);
    const keep = Math.max(CACHE_MIN, Math.min(CACHE_MAX, this.wanted.get(assetId)?.n ?? 0));
    while (list.length > keep) list.pop()!.close();
    this.cache.set(assetId, list);
  }

  /** Drops everything held for an asset (relinked or removed media). */
  forget(asset: Id): void {
    const assetId = this.library.resource(asset);
    for (const [key, l] of this.lanes) if (l.assetId === assetId) this.closeLane(key);
    for (const s of this.cache.get(assetId) ?? []) s.close();
    this.cache.delete(assetId);
    this.wanted.delete(assetId);
    this.sinks.delete(assetId);
    for (const [key, st] of this.exactState) {
      if (!key.endsWith(`|${assetId}`)) continue;
      for (const q of st.queued) q.resolve(SUPERSEDED);
      st.queued = [];
      // A pump still running finishes its current decode and stops.
      this.exactState.delete(key);
    }
  }

  dispose(): void {
    this.releaseLanes(0);
    for (const id of new Set([...this.cache.keys(), ...this.sinks.keys()])) this.forget(id);
    for (const st of this.exactState.values()) for (const q of st.queued) q.resolve(SUPERSEDED);
    this.exactState.clear();
  }
}
