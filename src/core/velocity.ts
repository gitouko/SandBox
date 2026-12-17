/**
 * Event velocity envelopes (0.2.6): how fast a video event's source runs over time, as a factor
 * of its playback rate (1: as it is, 0: the picture stands still, below 0: backward).
 *
 * Points are keyframes in animation time, anchored to the event's content like every other key,
 * so trims, splits and moves leave them where they are. The source position is the integral of
 * the envelope, never the elapsed time times the value there: each segment's easing has an exact
 * antiderivative, so a position does not depend on how it was reached (seeking, playback and
 * region renders agree to the tick).
 *
 * A native VEGAS event stores this envelope as kind 202 (`veg/import.ts`).
 */

import { ease, evaluate, keyBefore, type Interp, type KeyBase } from './anim.ts';
import type { Ticks } from './time.ts';

export interface VelocityPoint extends KeyBase { value: number }

/** The range a point may have. VEGAS's own field shows −100 % to 300 %; files go further (400 % in New MAD VEG 3 Remake). */
export const VELOCITY_RANGE: [number, number] = [-10, 10];
export const MAX_VELOCITY_POINTS = 10_000;

/** ∫₀ᵘ ease(interp, s) ds. */
function easeArea(interp: Interp, u: number): number {
  switch (interp) {
    case 'linear': return (u * u) / 2;
    case 'fast': return u * u - (u * u * u) / 3;
    case 'slow': return (u * u * u) / 3;
    case 'smooth': return u * u * u * (1 - u / 2);
    case 'sharp': return u * u * (u * u - 2 * u + 1.5);
    case 'hold': return 0;
  }
}

/** ∫₀ᵘ progress(k, s) ds for the segment starting at `k` (`progress` in anim.ts, its span included). */
function progressArea(k: KeyBase, u: number): number {
  if (k.interp === 'hold') return 0;
  if (!k.span || k.interp === 'linear') return easeArea(k.interp, u);
  const [a, b] = k.span;
  const ea = ease(k.interp, a);
  const d = ease(k.interp, b) - ea;
  if (!(d > 1e-15)) return (u * u) / 2;
  return ((easeArea(k.interp, a + (b - a) * u) - easeArea(k.interp, a)) / (b - a) - ea * u) / d;
}

/** The velocity at animation time `t`: the first and last points' values hold outside them. */
export const velocityAt = (points: readonly VelocityPoint[], t: Ticks): number => (points.length ? evaluate(points as VelocityPoint[], t, (p) => p.value) : 1);

const areas = new WeakMap<readonly VelocityPoint[], number[]>();

/** The envelope's area from its first point to each point. */
function areasOf(points: readonly VelocityPoint[]): number[] {
  let a = areas.get(points);
  if (a) return a;
  a = [0];
  for (let i = 0; i + 1 < points.length; i++) {
    const p = points[i];
    const d = points[i + 1].time - p.time;
    a.push(a[i] + d * (p.value + (points[i + 1].value - p.value) * progressArea(p, 1)));
  }
  areas.set(points, a);
  return a;
}

/** The area from the first point to animation time `t` (negative before it). */
function areaTo(points: readonly VelocityPoint[], t: Ticks): number {
  const i = keyBefore(points, t);
  if (i < 0) return points[0].value * (t - points[0].time);
  const sum = areasOf(points)[i];
  const p = points[i];
  if (i === points.length - 1) return sum + p.value * (t - p.time);
  const next = points[i + 1];
  const d = next.time - p.time;
  const u = (t - p.time) / d;
  return sum + d * (p.value * u + (next.value - p.value) * progressArea(p, u));
}

/** How far the source runs between two animation times, in ticks at a playback rate of 1 (signed). */
export function velocityTravel(points: readonly VelocityPoint[], from: Ticks, to: Ticks): number {
  return points.length ? areaTo(points, to) - areaTo(points, from) : to - from;
}

/** Animation times in (from, to) where the source may turn round: the points, and where the velocity passes 0. */
export function velocityTurns(points: readonly VelocityPoint[], from: Ticks, to: Ticks): Ticks[] {
  const out: Ticks[] = [];
  points.forEach((p, i) => {
    if (p.time > from && p.time < to) out.push(p.time);
    const next = points[i + 1];
    if (!next || p.value * next.value >= 0 || p.interp === 'hold') return;
    let lo = p.time;
    let hi = next.time;
    while (hi - lo > 1) {
      const mid = Math.floor((lo + hi) / 2);
      if (velocityAt(points, mid) * p.value > 0) lo = mid; else hi = mid;
    }
    if (hi > from && hi < to) out.push(hi);
  });
  return out;
}

/** Whether an envelope changes anything (every point at 1 does not). */
export const neutralVelocity = (points: readonly VelocityPoint[] | undefined): boolean => !points?.length || points.every((p) => p.value === 1);
