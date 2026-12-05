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
 *   at most one decode in flight; a newer request replaces any queued one and
 *   superseded requests resolve to null, so the latest position always wins.
 *
 * Every returned sample is a clone owned by the caller, who must close it.
 * VideoFrames pin decoder memory, so caches stay small.
 */

import { VideoSampleSink, type VideoSample } from 'mediabunny';
import type { Id } from '../core/model.ts';
import type { MediaLibrary } from './library.ts';

/** Forward distance (seconds) a lane decodes through instead of seeking. */
const MAX_FORWARD_DECODE = 2;
const EPS = 1e-7;

const covers = (s: VideoSample, t: number) => s.timestamp <= t + EPS && t < s.timestamp + Math.max(s.duration, EPS) - EPS;

interface Lane {
  assetId: Id;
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
  queued: { t: number; resolve: (s: VideoSample | null | typeof SUPERSEDED) => void } | null;
}

/** Resolution of an exact request that a newer request for the same file replaced. */
export const SUPERSEDED = Symbol('superseded');

export class FrameProvider {
  private sinks = new Map<Id, VideoSampleSink>();
  private lanes = new Map<string, Lane>();
  private exactState = new Map<Id, ExactState>();
  /** Recently decoded frames per asset for exact access (owned here). */
  private cache = new Map<Id, VideoSample[]>();
  private readonly cachePerAsset = 3;
  private readonly library: MediaLibrary;

  constructor(library: MediaLibrary) {
    this.library = library;
  }

  private sink(assetId: Id): VideoSampleSink | null {
    let s = this.sinks.get(assetId);
    if (!s) {
      const track = this.library.get(assetId)?.video;
      if (!track) return null;
      s = new VideoSampleSink(track);
      this.sinks.set(assetId, s);
    }
    return s;
  }

  /** Frame for forward playback or export on the lane `key` (normally the event id). */
  async sequential(key: string, assetId: Id, t: number): Promise<VideoSample | null> {
    let lane = this.lanes.get(key);
    if (lane?.busy) await lane.busy.catch(() => {});
    lane = this.lanes.get(key);
    // A lane serves forward requests from where it started, up to a short distance past its
    // current frame. Asking for a time before the current frame means going back: restart.
    const cur = lane?.current;
    const usable = lane && lane.assetId === assetId && t + EPS >= lane.from &&
      (!cur || !lane.advanced || cur.timestamp <= t + EPS) &&
      t - Math.max(lane.from, cur?.timestamp ?? lane.from) < MAX_FORWARD_DECODE;
    if (!usable) {
      if (lane) this.closeLane(key);
      const sink = this.sink(assetId);
      if (!sink) return null;
      lane = { assetId, from: t, advanced: false, iter: sink.samples(t), current: null, next: null, ended: false, busy: null, lastUsed: performance.now() };
      this.lanes.set(key, lane);
    }
    const l = lane!;
    l.lastUsed = performance.now();
    const work = this.advance(l, t);
    l.busy = work;
    try {
      await work;
    } finally {
      l.busy = null;
    }
    if (this.lanes.get(key) !== l || !l.current || l.current.timestamp > t + EPS) return null;
    return l.current.clone();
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

  /** Closes lanes not used in the last `idleMs`, or all with 0. */
  releaseLanes(idleMs = 0, keep?: ReadonlySet<string>): void {
    const now = performance.now();
    for (const [key, l] of this.lanes) if (!keep?.has(key) && now - l.lastUsed >= idleMs) this.closeLane(key);
  }

  /**
   * Random-access frame: null when the file has no frame at `t` (before its
   * first frame), SUPERSEDED when a newer request for the same file replaced it.
   */
  exact(assetId: Id, t: number): Promise<VideoSample | null | typeof SUPERSEDED> {
    const hit = this.cache.get(assetId)?.find((s) => covers(s, t));
    if (hit) return Promise.resolve(hit.clone());
    let st = this.exactState.get(assetId);
    if (!st) {
      st = { inFlight: false, queued: null };
      this.exactState.set(assetId, st);
    }
    return new Promise((resolve) => {
      st.queued?.resolve(SUPERSEDED);
      st.queued = { t, resolve };
      if (!st.inFlight) void this.pump(assetId, st);
    });
  }

  private async pump(assetId: Id, st: ExactState): Promise<void> {
    st.inFlight = true;
    while (st.queued) {
      const { t, resolve } = st.queued;
      st.queued = null;
      try {
        const cached = this.cache.get(assetId)?.find((s) => covers(s, t));
        const sample = cached ? cached : await this.sink(assetId)?.getSample(t) ?? null;
        if (sample && !cached) this.remember(assetId, sample);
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
    while (list.length > this.cachePerAsset) list.pop()!.close();
    this.cache.set(assetId, list);
  }

  /** Drops everything held for an asset (relinked or removed media). */
  forget(assetId: Id): void {
    for (const [key, l] of this.lanes) if (l.assetId === assetId) this.closeLane(key);
    for (const s of this.cache.get(assetId) ?? []) s.close();
    this.cache.delete(assetId);
    this.sinks.delete(assetId);
    this.exactState.get(assetId)?.queued?.resolve(SUPERSEDED);
    this.exactState.delete(assetId);
  }

  dispose(): void {
    this.releaseLanes(0);
    for (const id of [...this.cache.keys()]) this.forget(id);
  }
}
