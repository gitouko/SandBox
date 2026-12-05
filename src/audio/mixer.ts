/**
 * The project mixer, shared by playback and export: sums every audible event
 * into stereo at the project sample rate with event gain, track volume and
 * equal-power crossfades, then applies the output safety clipper. Pitched
 * events are read from their processed runs (`pitch.ts`) instead of the
 * decoded source; looping media is read at its wrapped position.
 *
 * Sources are read at their native rate through a band-limited interpolator:
 * a 32-tap Kaiser-windowed sinc, tabulated at 4096 phases. When the rates
 * differ, its cutoff sits just below the lower Nyquist frequency, so the
 * images a 44.1 kHz source would otherwise fold into a 48 kHz mix (and the
 * aliases of downsampling) are suppressed. At equal rates, whole-sample
 * positions pass through unchanged.
 */

import type { Id, Project } from '../core/model.ts';
import { audioParts, crossfadeGain } from '../core/timeline.ts';
import { TICKS_PER_SECOND, sampleTicks, type Ticks } from '../core/time.ts';
import type { PcmCache } from './pcm.ts';
import type { PitchCache } from './pitch.ts';

/** Peaks above this level (−1 dBFS) are softly limited toward full scale. */
const CLIP_KNEE = 0.891;

/** Identity up to the knee, then a tanh curve approaching ±1. Continuous with slope 1 at the knee. */
export function softClip(x: number): number {
  const a = Math.abs(x);
  if (a <= CLIP_KNEE) return x;
  const range = 1 - CLIP_KNEE;
  return Math.sign(x) * (CLIP_KNEE + range * Math.tanh((a - CLIP_KNEE) / range));
}

/** Taps on each side of the interpolated position. */
export const HALF_TAPS = 16;
const TAPS = HALF_TAPS * 2;
const PHASES = 4096;
const KAISER_BETA = 8.6;
/** Passband edge as a fraction of the lower rate when converting. */
const CUTOFF = 0.46;

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 30; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

const kernels = new Map<number, Float32Array>();

/**
 * Coefficients for every phase: row p holds the taps for fractional position
 * p / PHASES, applied to samples k − HALF_TAPS + 1 … k + HALF_TAPS. `cut` is the
 * cutoff in cycles per source sample. Each row sums to 1 (unity gain at DC).
 */
function kernel(cut: number): Float32Array {
  let t = kernels.get(cut);
  if (t) return t;
  t = new Float32Array((PHASES + 1) * TAPS);
  const norm = besselI0(KAISER_BETA);
  for (let p = 0; p <= PHASES; p++) {
    const frac = p / PHASES;
    let sum = 0;
    for (let j = 0; j < TAPS; j++) {
      const x = j - HALF_TAPS + 1 - frac;
      const w = Math.abs(x) >= HALF_TAPS ? 0 : besselI0(KAISER_BETA * Math.sqrt(1 - (x / HALF_TAPS) ** 2)) / norm;
      const v = x === 0 ? 2 * cut : Math.sin(2 * Math.PI * cut * x) / (Math.PI * x);
      t[p * TAPS + j] = v * w;
      sum += v * w;
    }
    for (let j = 0; j < TAPS; j++) t[p * TAPS + j] /= sum;
  }
  kernels.set(cut, t);
  return t;
}

export interface NeededRange { assetId: Id; i0: number; i1: number }

/**
 * Native sample ranges the mix of [t0, t1) reads, for prefetching. Pitched
 * events are left out: their runs load what they process (`PitchCache`).
 */
export function neededAudio(p: Project, pcm: PcmCache, t0: Ticks, t1: Ticks): NeededRange[] {
  const out: NeededRange[] = [];
  for (const { event: e } of audioParts(p, t0, t1)) {
    const rate = pcm.rateOf(e.source.assetId);
    if (!rate || e.pitch) continue;
    let s0 = e.offset + (Math.max(t0, e.start) - e.start);
    let s1 = e.offset + (Math.min(t1, e.start + e.length) - e.start);
    const asset = p.assets[e.source.assetId];
    if (asset?.loop && asset.duration > 0) {
      const d = asset.duration;
      const w0 = ((s0 % d) + d) % d;
      // Within one pass through the file: that part; across a wrap: the whole file.
      [s0, s1] = w0 + (s1 - s0) <= d ? [w0, w0 + (s1 - s0)] : [0, d];
    }
    out.push({ assetId: e.source.assetId, i0: Math.floor((s0 * rate) / TICKS_PER_SECOND) - HALF_TAPS, i1: Math.ceil((s1 * rate) / TICKS_PER_SECOND) + HALF_TAPS + 1 });
  }
  return out;
}

/**
 * The decoded source at fractional native sample position `pos`, through the
 * band-limited interpolator at the file's own rate (exact at whole samples).
 * Returns false when a needed chunk is not resident.
 */
export function sourceSampleAt(pcm: PcmCache, assetId: Id, rate: number, pos: number, out: [number, number]): boolean {
  let k = Math.floor(pos);
  let phase = Math.round((pos - k) * PHASES);
  if (phase === PHASES) { k++; phase = 0; }
  const read = (i: number) => (i < 0 ? null : pcm.chunkAt(assetId, i, rate));
  if (phase === 0) {
    const c = read(k);
    if (k >= 0 && !c) return false;
    out[0] = c ? c.chunk.l[k - c.base] : 0;
    out[1] = c ? c.chunk.r[k - c.base] : 0;
    return true;
  }
  const table = kernel(0.5);
  let sl = 0;
  let sr = 0;
  for (let j = 0; j < TAPS; j++) {
    const i = k - HALF_TAPS + 1 + j;
    if (i < 0) continue;
    const c = read(i);
    if (!c) return false;
    const w = table[phase * TAPS + j];
    sl += c.chunk.l[i - c.base] * w;
    sr += c.chunk.r[i - c.base] * w;
  }
  out[0] = sl;
  out[1] = sr;
  return true;
}

/**
 * Mixes `frames` project samples starting at project sample `start` into
 * `l` and `r` (overwritten). Returns true if any needed audio was not yet
 * decoded or processed (that part is silent).
 */
export function mixInto(p: Project, pcm: PcmCache, start: number, frames: number, l: Float32Array, r: Float32Array, pitch: PitchCache | null = null): boolean {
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
    const sameRate = rate === sr;
    const table = kernel(sameRate ? 0.5 : CUTOFF * Math.min(1, sr / rate));
    // A pitched event reads its processed run: one buffer indexed from the run's first
    // sample, zero outside the run and missing where processing has not arrived yet.
    const run = e.pitch ? pitch?.lookup(p, track, e) ?? null : null;
    if (e.pitch && !run) { missing = true; continue; }
    const asset = p.assets[assetId];
    const loop = !run && asset?.loop ? asset.duration : 0;
    const shift = run ? run.i0 : 0;
    let cached: ReturnType<PcmCache['chunkAt']> = null;
    const whole = run ? { chunk: { l: run.l, r: run.r, lastUsed: 0 }, base: 0 } : null;
    const chunkFor = (i: number): ReturnType<PcmCache['chunkAt']> => {
      if (whole) return i >= run!.ready && i < run!.n ? null : whole;
      if (!cached || i < cached.base || i >= cached.base + cached.chunk.l.length) cached = pcm.chunkAt(assetId, i, rate);
      return cached;
    };
    const at = (ch: 0 | 1, i: number): number => {
      if (i < 0 || (run && i >= run.n)) return 0;
      const c = chunkFor(i);
      if (!c) { missing = true; return 0; }
      return (ch === 0 ? c.chunk.l : c.chunk.r)[i - c.base];
    };
    for (let i = i0; i < i1; i++) {
      const t = t0 + i * tps;
      let s = e.offset + (t - e.start);
      if (loop) s = ((s % loop) + loop) % loop;
      const pos = s / nativeTicks - shift;
      let k = Math.floor(pos);
      let phase = Math.round((pos - k) * PHASES);
      if (phase === PHASES) { k++; phase = 0; }
      let g = gain;
      if (t < fadeInEnd || t >= fadeOutStart) g *= crossfadeGain(e, fades, t);
      if (sameRate && phase === 0) {
        l[i] += at(0, k) * g;
        r[i] += at(1, k) * g;
        continue;
      }
      const first = k - HALF_TAPS + 1;
      const row = phase * TAPS;
      let sl = 0;
      let sr2 = 0;
      // Fast path: every tap inside the current chunk (for a run: inside its processed part).
      const c0 = first >= 0 ? chunkFor(first) : null;
      if (c0 && first + TAPS <= (run ? run.ready : c0.base + c0.chunk.l.length)) {
        const cl = c0.chunk.l;
        const cr = c0.chunk.r;
        const o = first - c0.base;
        for (let j = 0; j < TAPS; j++) {
          const c = table[row + j];
          sl += cl[o + j] * c;
          sr2 += cr[o + j] * c;
        }
      } else {
        for (let j = 0; j < TAPS; j++) {
          const c = table[row + j];
          sl += at(0, first + j) * c;
          sr2 += at(1, first + j) * c;
        }
      }
      l[i] += sl * g;
      r[i] += sr2 * g;
    }
  }
  for (let i = 0; i < frames; i++) {
    l[i] = softClip(l[i]);
    r[i] = softClip(r[i]);
  }
  return missing;
}
