/**
 * Waveform drawing data: which peaks a stretch of an event's timeline shows.
 *
 * The mapping from timeline to source is the event's own source clock
 * (`sourceTime`: rate, reverse, `sourceStart`), the one playback and export
 * read, and looping media wraps it with `mediaTime`. Peaks are looked up
 * through a min/max pyramid built once per peak table, so a pixel covering
 * minutes of fast-played source costs a few lookups, not a scan.
 */

import type { Asset, TimelineEvent } from '../core/model.ts';
import { clipEnds, eventLoop, sourceTime, wrapped } from '../core/model.ts';
import { TICKS_PER_SECOND, type Ticks } from '../core/time.ts';
import type { Peaks } from './library.ts';

/** levels[0] is the table itself; levels[k][i] covers buckets [i·2^k, (i+1)·2^k). */
const pyramids = new WeakMap<Peaks, Float32Array[]>();

function pyramid(p: Peaks): Float32Array[] {
  let levels = pyramids.get(p);
  if (levels) return levels;
  levels = [p.data];
  for (let prev = p.data; prev.length > 2;) {
    const n = Math.ceil(prev.length / 4);
    const next = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      const a = i * 4;
      const two = a + 2 < prev.length;
      next[i * 2] = two ? Math.min(prev[a], prev[a + 2]) : prev[a];
      next[i * 2 + 1] = two ? Math.max(prev[a + 1], prev[a + 3]) : prev[a + 1];
    }
    levels.push(next);
    prev = next;
  }
  pyramids.set(p, levels);
  return levels;
}

/** Min and max of buckets [b0, b1) (clamped to the table); [0, 0] when empty. */
export function bucketRange(p: Peaks, b0: number, b1: number): [number, number] {
  const levels = pyramid(p);
  let lo = 0;
  let hi = 0;
  let a = Math.max(0, b0);
  let b = Math.min(p.data.length / 2, b1);
  for (let k = 0; a < b && k < levels.length; k++) {
    const d = levels[k];
    if (a & 1) { lo = Math.min(lo, d[a * 2]); hi = Math.max(hi, d[a * 2 + 1]); a++; }
    if (b & 1 && a < b) { b--; lo = Math.min(lo, d[b * 2]); hi = Math.max(hi, d[b * 2 + 1]); }
    a >>= 1;
    b >>= 1;
  }
  return [lo, hi];
}

/** Peaks of the media between source times s0 < s1 (ticks, inside the file). */
function sourcePeaks(p: Peaks, s0: Ticks, s1: Ticks): [number, number] {
  const b0 = Math.floor((s0 / TICKS_PER_SECOND) * p.rate);
  const b1 = Math.max(b0 + 1, Math.ceil((s1 / TICKS_PER_SECOND) * p.rate));
  return bucketRange(p, b0, b1);
}

/**
 * The waveform's extent over the event's local timeline interval [t0, t1)
 * (ticks from its start), before gain: the peaks of the source it reads
 * there. Null where it reads outside the file (silence).
 */
export function waveRange(e: TimelineEvent, asset: Asset | undefined, p: Peaks, t0: Ticks, t1: Ticks): [number, number] | null {
  const a = sourceTime(e, e.start + t0);
  const b = sourceTime(e, e.start + t1);
  let s0 = Math.min(a, b);
  let s1 = Math.max(a, b);
  if (s1 === s0) s1 = s0 + 1;
  const loop = eventLoop(asset, e);
  // The sound starts after the silence its encoder put first.
  const lead = asset?.audio?.lead ? Math.round((asset.audio.lead * TICKS_PER_SECOND) / asset.audio.sampleRate) : 0;
  if (loop) {
    const end = loop.from + loop.period;
    if (s1 - s0 >= loop.period) return sourcePeaks(p, lead + loop.from, lead + end);
    const w0 = wrapped(loop, s0);
    const w1 = w0 + (s1 - s0);
    if (w1 <= end) return sourcePeaks(p, lead + w0, lead + w1);
    // Across the loop point: the end of what repeats, then its start.
    const [l1, h1] = sourcePeaks(p, lead + w0, lead + end);
    const [l2, h2] = sourcePeaks(p, lead + loop.from, lead + w1 - loop.period);
    return [Math.min(l1, l2), Math.max(h1, h2)];
  }
  const own = clipEnds(e);
  if (own) [s0, s1] = [Math.max(s0, own[0]), Math.min(s1, own[1])];
  const end = asset?.duration ? asset.duration : Infinity;
  s0 = Math.max(0, s0 + lead);
  s1 = Math.min(end, s1 + lead);
  return s1 > s0 ? sourcePeaks(p, s0, s1) : null;
}
