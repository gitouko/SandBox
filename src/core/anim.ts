/**
 * Keyframe animation shared by Pan/Crop and video effects: interpolation
 * curves, evaluation, exact subdivision and the keyframe editing operations.
 *
 * Keys are sorted by time (animation time, see `animTime`). A key's `interp`
 * shapes the segment from it to the next key. Before the first key the first
 * key's value holds; after the last key the last key's value holds. Values are
 * plain objects: numbers and arrays of numbers interpolate, anything else
 * (flips, switches) is discrete and changes exactly at the next key.
 *
 * Numbers interpolate as numbers: an angle from 350 to 10 degrees turns back
 * through 180, and one from 0 to 720 turns twice. The value typed is the path
 * taken; nothing is wrapped or shortened.
 *
 * Exact subdivision. Inserting a key inside a segment must not change the
 * motion. For a segment with easing E, the part between normalized times a
 * and b, rescaled to run from 0 to 1, is
 *
 *   E[a,b](u) = (E(a + (b − a)·u) − E(a)) / (E(b) − E(a))
 *
 * A key stores the part of its easing it uses as `span` [a, b] (absent means
 * the whole curve). Splitting a segment at u gives [a, w] and [w, b] with
 * w = a + (b − a)·u, which together trace exactly the original curve; deleting
 * the inserted key joins them again. Linear segments never need a span.
 */

import { isCurve, matchCurves, mixCurves } from './curves.ts';
import type { Ticks } from './time.ts';

export type Interp = 'linear' | 'fast' | 'slow' | 'smooth' | 'sharp' | 'hold';

export const INTERPS: readonly Interp[] = ['linear', 'fast', 'slow', 'smooth', 'sharp', 'hold'];

export const INTERP_LABELS: Record<Interp, string> = {
  linear: 'Linear', fast: 'Fast', slow: 'Slow', smooth: 'Smooth', sharp: 'Sharp', hold: 'Hold',
};

/** The part [a, b] of a segment's easing curve that the segment uses, 0 ≤ a < b ≤ 1. */
export type Span = [number, number];

export interface KeyBase {
  time: Ticks;
  interp: Interp;
  span?: Span;
  /**
   * How the handles of a Bézier curve value travel to the next key (0.2.7). 'share': as VEGAS's do
   * (`mixCurves`); absent: across and up and down on their own.
   */
  handles?: 'share';
  /**
   * What a list of numbers is that is no Bézier curve (0.3.4), for keys whose lists differ in length:
   * the points of a polyline ('line'; 'octaves': straight by the logarithm of x) are each given the
   * other's points on their lines first; 'held': points that stand for something of their own (a
   * gradient's colors, a mesh) hold until the next key. Set from the parameter's definition.
   */
  list?: 'line' | 'octaves' | 'held';
}

/**
 * Easing curves on [0, 1], each rising from 0 to 1 and never falling:
 * fast starts quickly and settles, slow starts gently, smooth eases both ends,
 * sharp rushes at both ends and lingers in the middle. Hold stays at the start
 * value until the next key.
 */
export function ease(interp: Interp, u: number): number {
  switch (interp) {
    case 'linear': return u;
    case 'fast': return 1 - (1 - u) * (1 - u);
    case 'slow': return u * u;
    case 'smooth': return u * u * (3 - 2 * u);
    case 'sharp': return ((4 * u - 6) * u + 3) * u;
    case 'hold': return u >= 1 ? 1 : 0;
  }
}

/** Progress (0 at the key, 1 at the next key) of the segment starting at `k`, at normalized time `u`. */
export function progress(k: KeyBase, u: number): number {
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (k.interp === 'hold') return 0;
  const span = k.span;
  if (!span || k.interp === 'linear') return ease(k.interp, u);
  const [a, b] = span;
  const ea = ease(k.interp, a);
  const d = ease(k.interp, b) - ea;
  // Every easing rises strictly, so d > 0 unless repeated splitting narrowed the span to nothing.
  if (!(d > 1e-15)) return u;
  return (ease(k.interp, a + (b - a) * u) - ea) / d;
}

/** Index of the last key at or before `t`, or -1 when `t` is before the first key. */
export function keyBefore(keys: readonly KeyBase[], t: Ticks): number {
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= t) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/**
 * Interpolates two values of the same shape: numbers and number arrays by
 * `p`, everything else from `a`. Values are immutable: at p = 0 `a` itself is
 * returned. Lists of different lengths are Bézier curves with different
 * numbers of points: they are given the same points first (`matchCurves`).
 */
export function mix<T>(a: T, b: T, p: number): T {
  if (p === 0) return a;
  if (typeof a === 'number') return (a + ((b as number) - a) * p) as T;
  if (Array.isArray(a)) {
    if (a.length !== (b as unknown[]).length) {
      const [x, y] = matchCurves(a as number[], b as unknown as number[]);
      return x.map((v, i) => v + (y[i] - v) * p) as T;
    }
    const out = new Array(a.length);
    for (let i = 0; i < a.length; i++) out[i] = mix(a[i], (b as unknown[])[i], p);
    return out as T;
  }
  if (a && typeof a === 'object') {
    const out: Record<string, unknown> = {};
    for (const k in a) out[k] = mix((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], p);
    return out as T;
  }
  return a;
}

/**
 * The value at animation time `t`, where `value(k)` reads a key's value. Held
 * values are the keys' own (immutable) objects.
 */
export function evaluate<K extends KeyBase, V>(keys: readonly K[], t: Ticks, value: (k: K) => V): V {
  const i = keyBefore(keys, t);
  if (i < 0) return value(keys[0]);
  if (i >= keys.length - 1) return value(keys[keys.length - 1]);
  const a = keys[i];
  const b = keys[i + 1];
  const p = progress(a, (t - a.time) / (b.time - a.time));
  const [x, y] = [value(a), value(b)];
  if (a.list && Array.isArray(x) && Array.isArray(y) && x.length !== y.length) return (a.list === 'held' ? x : mixLines(x as number[], y as number[], p, a.list === 'octaves')) as V;
  if (a.handles === 'share' && p > 0 && Array.isArray(x) && Array.isArray(y) && isCurve(x as number[]) && isCurve(y as number[])) return mixCurves(x as number[], y as number[], p) as V;
  return mix(x, y, p);
}

/** Two polylines (x, y pairs, x ascending) with different points, `p` of the way from the first to the second: both read at every x that either has. */
export function mixLines(a: readonly number[], b: readonly number[], p: number, log = false): number[] {
  if (p <= 0) return a as number[];
  if (p >= 1) return b as number[];
  const place = (x: number) => (log ? Math.log(Math.max(1e-9, x)) : x);
  const at = (v: readonly number[], x: number): number => {
    const n = v.length / 2;
    if (x <= v[0]) return v[1];
    for (let i = 1; i < n; i++) if (x <= v[2 * i]) { const [x0, x1] = [place(v[2 * i - 2]), place(v[2 * i])]; return x1 > x0 ? v[2 * i - 1] + ((v[2 * i + 1] - v[2 * i - 1]) * (place(x) - x0)) / (x1 - x0) : v[2 * i + 1]; }
    return v[2 * n - 1];
  };
  const xs = [...new Set([...a.filter((_, i) => i % 2 === 0), ...b.filter((_, i) => i % 2 === 0)])].sort((x, y) => x - y);
  return xs.flatMap((x) => { const [u, v] = [at(a, x), at(b, x)]; return [x, u + (v - u) * p]; });
}

const sameSpan = (s: Span | undefined): Span => s ?? [0, 1];

/** A key's span, normalized: omitted when it is the whole curve or does not matter. */
function withSpan<K extends KeyBase>(k: K, span: Span): K {
  const { span: _old, ...rest } = k;
  const whole = span[0] <= 0 && span[1] >= 1;
  return (whole || k.interp === 'linear' || k.interp === 'hold' ? rest : { ...rest, span }) as K;
}

/**
 * Inserts a key at `t` holding the evaluated value, splitting the segment it
 * falls in exactly (see the module comment). `make(time, value)` builds the
 * new key from a value. Returns the keys unchanged if one exists at `t`.
 */
export function insertKey<K extends KeyBase, V>(keys: readonly K[], t: Ticks, value: (k: K) => V, make: (base: K, value: V) => K): K[] {
  const i = keyBefore(keys, t);
  if (i >= 0 && keys[i].time === t) return keys.slice();
  const v = evaluate(keys, t, value);
  const out = keys.slice();
  if (i < 0) {
    // Before the first key the first value holds, so the new key holds it too.
    out.unshift(withSpan(make({ ...keys[0], time: t }, v), [0, 1]));
    return out;
  }
  const a = keys[i];
  if (i >= keys.length - 1) {
    out.push(withSpan(make({ ...a, time: t }, v), [0, 1]));
    return out;
  }
  const b = keys[i + 1];
  const [s0, s1] = sameSpan(a.span);
  const w = s0 + (s1 - s0) * ((t - a.time) / (b.time - a.time));
  out[i] = withSpan(a, [s0, w]);
  out.splice(i + 1, 0, withSpan(make({ ...a, time: t }, v), [w, s1]));
  return out;
}

/**
 * Removes the keys at `times`, never the last remaining key. Where a removed
 * key continued its predecessor's curve (same interpolation, adjoining
 * spans), the two segments join into one, so deleting an untouched inserted
 * key restores the original motion exactly.
 */
export function removeKeys<K extends KeyBase>(keys: readonly K[], times: ReadonlySet<Ticks>): K[] {
  let out = keys.slice();
  for (const t of [...times].sort((x, y) => y - x)) {
    if (out.length <= 1) break;
    const i = out.findIndex((k) => k.time === t);
    if (i < 0) continue;
    const prev = out[i - 1];
    const k = out[i];
    if (prev) {
      const [a, b] = sameSpan(prev.span);
      const [c, d] = sameSpan(k.span);
      const joined = prev.interp === k.interp && Math.abs(b - c) < 1e-12 && i < out.length - 1;
      out[i - 1] = withSpan(prev, joined ? [a, d] : [0, 1]);
    }
    out = out.filter((_, j) => j !== i);
  }
  return out;
}

/** Sets the interpolation of the segments starting at `times`; a new curve starts whole. */
export function setInterp<K extends KeyBase>(keys: readonly K[], times: ReadonlySet<Ticks>, interp: Interp): K[] {
  return keys.map((k) => (times.has(k.time) && (k.interp !== interp || k.span) ? withSpan({ ...k, interp }, [0, 1]) : k));
}

/**
 * The largest shift toward `delta` (in whole steps of `step`) that moves the
 * keys at `times` without leaving [lo, hi] and without any of them landing on
 * the time of a key that is not moving, so no key is ever overwritten.
 */
export function clampKeyShift(keys: readonly KeyBase[], times: ReadonlySet<Ticks>, delta: Ticks, step: Ticks, lo: Ticks, hi: Ticks): Ticks {
  const moving = keys.filter((k) => times.has(k.time)).map((k) => k.time);
  if (!moving.length) return 0;
  const fixed = new Set(keys.filter((k) => !times.has(k.time)).map((k) => k.time));
  let d = Math.max(lo - Math.min(...moving), Math.min(hi - Math.max(...moving), delta));
  d = Math.trunc(d / step) * step;
  const ok = (x: Ticks) => moving.every((t) => !fixed.has(t + x));
  // Step back toward zero until nothing collides.
  while (d !== 0 && !ok(d)) d -= Math.sign(d) * step;
  return d;
}

/** Moves the keys at `times` by `delta`; callers clamp first with `clampKeyShift`. */
export function shiftKeys<K extends KeyBase>(keys: readonly K[], times: ReadonlySet<Ticks>, delta: Ticks): K[] {
  if (!delta) return keys.slice();
  return keys.map((k) => (times.has(k.time) ? { ...k, time: k.time + delta } : k)).sort((a, b) => a.time - b.time);
}

/** Replaces the value of the key at `t` (or of the only key, which is a static value). */
export function updateKeyAt<K extends KeyBase>(keys: readonly K[], t: Ticks, fn: (k: K) => K): K[] | null {
  const i = keys.length === 1 ? 0 : keys.findIndex((k) => k.time === t);
  if (i < 0) return null;
  const out = keys.slice();
  out[i] = fn(out[i]);
  return out;
}
