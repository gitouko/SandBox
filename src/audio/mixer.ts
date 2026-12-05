/**
 * The project mixer, shared by playback and export: sums every audible event
 * into stereo at the project sample rate with event gain, track volume and
 * equal-power crossfades, then applies the output safety clipper.
 *
 * Sources are read at their native rate with 4-point Hermite interpolation,
 * which is adequate for the usual 44.1/48 kHz conversions; it is not a
 * band-limited resampler, so downsampling high-rate sources can alias.
 */

import type { Id, Project } from '../core/model.ts';
import { audioParts, crossfadeGain } from '../core/timeline.ts';
import { TICKS_PER_SECOND, sampleTicks, type Ticks } from '../core/time.ts';
import type { PcmCache } from './pcm.ts';

/** Peaks above this level (−1 dBFS) are softly limited toward full scale. */
const CLIP_KNEE = 0.891;

/** Identity up to the knee, then a tanh curve approaching ±1. Continuous with slope 1 at the knee. */
export function softClip(x: number): number {
  const a = Math.abs(x);
  if (a <= CLIP_KNEE) return x;
  const range = 1 - CLIP_KNEE;
  return Math.sign(x) * (CLIP_KNEE + range * Math.tanh((a - CLIP_KNEE) / range));
}

function hermite(xm1: number, x0: number, x1: number, x2: number, t: number): number {
  const c = (x1 - xm1) * 0.5;
  const v = x0 - x1;
  const w = c + v;
  const a = w + v + (x2 - x0) * 0.5;
  const b = w + a;
  return (((a * t) - b) * t + c) * t + x0;
}

export interface NeededRange { assetId: Id; i0: number; i1: number }

/** Native sample ranges the mix of [t0, t1) reads, for prefetching. */
export function neededAudio(p: Project, pcm: PcmCache, t0: Ticks, t1: Ticks): NeededRange[] {
  const out: NeededRange[] = [];
  for (const { event: e } of audioParts(p, t0, t1)) {
    const rate = pcm.rateOf(e.source.assetId);
    if (!rate) continue;
    const s0 = e.offset + (Math.max(t0, e.start) - e.start);
    const s1 = e.offset + (Math.min(t1, e.start + e.length) - e.start);
    out.push({ assetId: e.source.assetId, i0: Math.floor((s0 * rate) / TICKS_PER_SECOND) - 2, i1: Math.ceil((s1 * rate) / TICKS_PER_SECOND) + 3 });
  }
  return out;
}

/**
 * Mixes `frames` project samples starting at project sample `start` into
 * `l` and `r` (overwritten). Returns true if any needed audio was not yet
 * decoded (that part is silent).
 */
export function mixInto(p: Project, pcm: PcmCache, start: number, frames: number, l: Float32Array, r: Float32Array): boolean {
  l.fill(0, 0, frames);
  r.fill(0, 0, frames);
  const sr = p.settings.sampleRate;
  const tps = sampleTicks(sr);
  const t0 = start * tps;
  const t1 = t0 + frames * tps;
  let missing = false;
  for (const { event: e, track, fades } of audioParts(p, t0, t1)) {
    const assetId = e.source.assetId;
    const rate = pcm.rateOf(assetId);
    if (!rate) continue;
    const gain = e.gain * track.volume;
    if (gain === 0) continue;
    const end = e.start + e.length;
    const i0 = Math.max(0, Math.ceil((e.start - t0) / tps));
    const i1 = Math.min(frames, Math.ceil((end - t0) / tps));
    const nativeTicks = TICKS_PER_SECOND / rate;
    const fadeInEnd = e.start + fades.fadeIn;
    const fadeOutStart = end - fades.fadeOut;
    let cached: ReturnType<PcmCache['chunkAt']> = null;
    const at = (ch: 0 | 1, i: number): number => {
      if (i < 0) return 0;
      if (!cached || i < cached.base || i >= cached.base + cached.chunk.l.length) {
        cached = pcm.chunkAt(assetId, i, rate);
        if (!cached) { missing = true; return 0; }
      }
      return (ch === 0 ? cached.chunk.l : cached.chunk.r)[i - cached.base];
    };
    for (let i = i0; i < i1; i++) {
      const t = t0 + i * tps;
      const pos = (e.offset + (t - e.start)) / nativeTicks;
      const k = Math.floor(pos);
      const f = pos - k;
      let g = gain;
      if (t < fadeInEnd || t >= fadeOutStart) g *= crossfadeGain(e, fades, t);
      if (f === 0) {
        l[i] += at(0, k) * g;
        r[i] += at(1, k) * g;
      } else {
        l[i] += hermite(at(0, k - 1), at(0, k), at(0, k + 1), at(0, k + 2), f) * g;
        r[i] += hermite(at(1, k - 1), at(1, k), at(1, k + 1), at(1, k + 2), f) * g;
      }
    }
  }
  for (let i = 0; i < frames; i++) {
    l[i] = softClip(l[i]);
    r[i] = softClip(r[i]);
  }
  return missing;
}
