/**
 * A sound read faster or slower than it lasts, as a tape would play it (0.3.4): where each sample of
 * the result reads its input. Two things the first version of this (0.2.4, one speed from the start of
 * an event) could not say:
 *
 * - **a speed that changes** (keyframes): the place read is the speed added up over the time since,
 *   so a change of pitch bends the sound and never jumps in it;
 * - **a track**, whose sound goes on and off: from every place where a stretch of it begins (events
 *   that touch or overlap are one), reading starts again at that place. Without that, sound would
 *   move away from its events by as much as the track is long. What is read never passes the next
 *   such place: faster sound ends early, slower sound is cut where the next begins.
 */

import { interpolateArrays } from './mixer.ts';

/** Samples between two places where the speed is looked up. */
export const TAPE_STEP = 64;
/** Taps the interpolator reads on each side. */
const TAPS = 16;

export interface Tape {
  /** Where stretches of sound begin, ascending samples; the first may be 0. Before it nothing is heard. */
  starts: Float64Array;
  /** One speed throughout, or null with `speedAt`. */
  ratio: number | null;
  /** The speed at a sample of the result (looked at in the middle of each step). */
  speedAt?: (j: number) => number;
  fastest: number;
  /** With a changing speed, the lowest it has. */
  slowest?: number;
  /** Level at a sample of the result (Vibrato's output); absent: 1. */
  gainAt?: (j: number) => number;
  /** Samples between two looks at the speed, where `TAPE_STEP` is too far apart (a vibrato's cycles). */
  step?: number;
  /** Places read at every step of a stretch, made as far as asked. */
  grids: Map<number, { pos: Float64Array; made: number }>;
}

export const tapeOf = (starts: ArrayLike<number>, ratio: number | null, more: { speedAt?: (j: number) => number; fastest: number; slowest?: number; gainAt?: (j: number) => number; step?: number }): Tape =>
  ({ starts: Float64Array.from(starts), ratio, grids: new Map(), ...more });

/** The stretch sample `j` belongs to (−1: before the first). */
function stretchAt(t: Tape, j: number): number {
  let lo = 0;
  let hi = t.starts.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (t.starts[m] <= j) lo = m + 1; else hi = m; }
  return lo - 1;
}

/** Where sample `j` of the result reads the input, `s` being its stretch. */
function placeIn(t: Tape, s: number, j: number): number {
  const start = t.starts[s];
  if (t.ratio !== null) return start + (j - start) * t.ratio;
  const step = t.step ?? TAPE_STEP;
  const k = Math.floor((j - start) / step);
  let g = t.grids.get(s);
  if (!g) { g = { pos: new Float64Array(256), made: 1 }; g.pos[0] = start; t.grids.set(s, g); }
  if (k + 2 > g.pos.length) { const more = new Float64Array(Math.max(k + 2, g.pos.length * 2)); more.set(g.pos); g.pos = more; }
  while (g.made < k + 2) { g.pos[g.made] = g.pos[g.made - 1] + step * t.speedAt!(start + (g.made - 0.5) * step); g.made++; }
  const f = (j - start - k * step) / step;
  return g.pos[k] + (g.pos[k + 1] - g.pos[k]) * f;
}

/** Where sample `j` of the result reads the input; NaN before the first stretch. */
export function tapePlace(t: Tape, j: number): number {
  const s = stretchAt(t, j);
  return s < 0 ? NaN : placeIn(t, s, j);
}

/** The input [from, to) that the result's [a, b) is read from. */
export function tapeReach(t: Tape, a: number, b: number): [number, number] {
  const reach = TAPS * Math.ceil(Math.max(1, t.fastest));
  let lo = Infinity;
  let hi = -Infinity;
  for (let s = Math.max(0, stretchAt(t, a)); s < t.starts.length && t.starts[s] < b; s++) {
    const end = s + 1 < t.starts.length ? t.starts[s + 1] : Infinity;
    const from = placeIn(t, s, Math.max(a, t.starts[s]));
    if (from >= end) continue;
    lo = Math.min(lo, from);
    hi = Math.max(hi, Math.min(end, placeIn(t, s, Math.min(b, end) - 1)));
  }
  return hi < lo ? [a, a] : [Math.floor(lo) - reach, Math.ceil(hi) + reach + 1];
}

/** Filter cutoffs come in eighths of an octave, so a gliding speed uses a few filters and not one per sample. */
const cutoff = (speed: number): number => (speed > 1 ? 0.46 / 2 ** (Math.ceil(Math.log2(speed) * 8) / 8) : 0.5);

/** The result's [a, b) from an input that starts at sample `from`. */
export function runTape(t: Tape, input: [Float32Array, Float32Array], from: number, a: number, b: number): [Float32Array, Float32Array] {
  const l = new Float32Array(b - a);
  const r = new Float32Array(b - a);
  const at: [number, number] = [0, 0];
  // Read faster than its rate, the sound is band-limited as it would be at that speed.
  const one = t.ratio !== null ? (t.ratio > 1 ? 0.46 / t.ratio : 0.5) : 0;
  let s = stretchAt(t, a);
  let shown = -2;
  let [inL, inR] = input;
  for (let j = a; j < b; j++) {
    while (s + 1 < t.starts.length && t.starts[s + 1] <= j) s++;
    if (s < 0) continue;
    // Not even the interpolator's taps look past the next stretch's beginning.
    if (s !== shown) {
      shown = s;
      const stop = s + 1 < t.starts.length ? Math.max(0, Math.min(input[0].length, t.starts[s + 1] - from)) : input[0].length;
      [inL, inR] = [input[0].subarray(0, stop), input[1].subarray(0, stop)];
    }
    const place = placeIn(t, s, j);
    if (s + 1 < t.starts.length && place >= t.starts[s + 1]) continue;
    const cut = one || cutoff(placeIn(t, s, j + 1) - place);
    interpolateArrays(inL, inR, place - from, cut, at);
    const g = t.gainAt ? t.gainAt(j) : 1;
    l[j - a] = at[0] * g;
    r[j - a] = at[1] * g;
  }
  return [l, r];
}
