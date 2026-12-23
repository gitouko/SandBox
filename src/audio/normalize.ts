/**
 * Normalize (0.3.4): the gain that brings the loudest sample of what an audio event plays of its
 * source to `NORMALIZE_PEAK`. Measured on the decoded file, over the event's own part of it and as
 * its Channels setting passes the two sides on; before its rate, pitch, effects, gain and fades,
 * none of which it depends on. Nothing measures again by itself: a gain found once is the event's.
 */

import type { Asset, AudioEvent } from '../core/model.ts';
import { MAX_NORMALIZE, NORMALIZE_PEAK, clipEnds, eventSoundLoop, sourceRange, wrapped } from '../core/model.ts';
import { TICKS_PER_SECOND } from '../core/time.ts';
import type { PcmCache } from './pcm.ts';

/** The loudest sample of what `e` plays of its source (0 for silence). Rejects when aborted or when the sound cannot be read. */
export async function peakOf(pcm: PcmCache, asset: Asset, e: AudioEvent, signal?: AbortSignal): Promise<number> {
  const rate = pcm.rateOf(asset.id);
  if (!rate) throw new Error(`${asset.name} is offline`);
  let [lo, hi] = sourceRange(e);
  const loop = eventSoundLoop(asset, e);
  if (loop) {
    const w = wrapped(loop, lo);
    [lo, hi] = w + (hi - lo) <= loop.from + loop.period ? [w, w + (hi - lo)] : [loop.from, loop.from + loop.period];
  }
  const own = clipEnds(e);
  if (own) [lo, hi] = [Math.max(lo, own[0]), Math.min(hi, own[1])];
  const lead = asset.audio?.lead ?? 0;
  const at = (t: number) => Math.round((t * rate) / TICKS_PER_SECOND) + lead;
  const [i0, i1] = [Math.max(0, at(Math.max(0, lo))), at(asset.duration > 0 ? Math.min(hi, asset.duration) : hi)];
  const route = e.channels;
  let peak = 0;
  // A few seconds at a time, so that a long event neither fills the memory nor stops the interface.
  for (let i = i0; i < i1;) {
    const end = Math.min(i1, i + rate * 5);
    signal?.throwIfAborted();
    await pcm.load(asset.id, i, end);
    signal?.throwIfAborted();
    while (i < end) {
      const c = pcm.chunkAt(asset.id, i, rate);
      if (!c) throw new Error(`the sound of ${asset.name} could not be decoded`);
      const from = i - c.base;
      const n = Math.min(end - i, c.chunk.l.length - from);
      if (n <= 0) { i = end; break; }
      const { l, r } = c.chunk;
      for (let k = from; k < from + n; k++) {
        const a = route === 'right' ? r[k] : l[k];
        const b = route === 'left' ? l[k] : r[k];
        const v = route === 'combine' ? Math.abs(l[k] + r[k]) / 2 : Math.max(Math.abs(a), Math.abs(b));
        if (v > peak && Number.isFinite(v)) peak = v;
      }
      i += n;
    }
  }
  return peak;
}

/** The gain for a peak; 1 for silence, which nothing makes louder. */
export const normalizeGain = (peak: number): number => (peak > 0 ? Math.min(MAX_NORMALIZE, NORMALIZE_PEAK / peak) : 1);
