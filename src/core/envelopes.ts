/**
 * Track automation envelopes (0.2.2): Audio Track Volume, Audio Track Pan,
 * Video Composite Level and Track Mute.
 *
 * An envelope is a list of points (sorted by project time; a point's `interp`
 * shapes the segment to the next point, as keyframes do in `anim.ts`). Before
 * the first point its value holds, after the last the last one's.
 *
 * Values are VEGAS's own units, as the native files store them:
 *   volume  linear gain, 0 … 2 (silence … +6 dB; 1 is 0 dB)
 *   pan     −1 (left) … 1 (right)
 *   level   composite level, 0 … 1
 *   mute    1 plays, 0 muted (discrete: it never interpolates; every segment holds)
 *
 * Static controls stay: the track's own volume, pan and level are trims on
 * top of an envelope (VEGAS Pro 18 manual, "Adjusting a track's volume",
 * "Panning a track", "Adjusting track opacity and trim levels"): the volume
 * trim multiplies the envelope's gain (dB add), the pan trim is added to the
 * envelope's pan (clamped to ±100 %), and the level trim multiplies the
 * envelope's level (the manual's "90 % has the same effect as decreasing every
 * point by 10 %"; read as a factor, inferred). The static mute button mutes
 * the whole track whatever the envelope says; a mute envelope mutes where it
 * is 0. Adding an envelope never changes the static values.
 *
 * `hidden` is presentation only: a hidden envelope still applies. An envelope
 * is never bypassed by hiding it.
 */

import { evaluate, insertKey, keyBefore, progress, removeKeys, setInterp, shiftKeys, type Interp, type KeyBase } from './anim.ts';
import type { Ticks } from './time.ts';

export type EnvelopeKind = 'volume' | 'pan' | 'level' | 'mute';

export interface EnvelopePoint extends KeyBase {
  value: number;
}

export interface TrackEnvelope {
  kind: EnvelopeKind;
  points: EnvelopePoint[];
  /** Presentation only: not drawn on the timeline (still applied). */
  hidden?: boolean;
}

export interface EnvelopeInfo {
  label: string;
  /** Which track type it belongs to ('both' for mute). */
  type: 'audio' | 'video' | 'both';
  min: number;
  max: number;
  /** A new envelope's value. */
  initial: number;
  discrete: boolean;
}

export const ENVELOPE_INFO: Record<EnvelopeKind, EnvelopeInfo> = {
  volume: { label: 'Volume', type: 'audio', min: 0, max: 2, initial: 1, discrete: false },
  pan: { label: 'Pan', type: 'audio', min: -1, max: 1, initial: 0, discrete: false },
  level: { label: 'Composite Level', type: 'video', min: 0, max: 1, initial: 1, discrete: false },
  mute: { label: 'Mute', type: 'both', min: 0, max: 1, initial: 1, discrete: true },
};

export const ENVELOPE_KINDS: readonly EnvelopeKind[] = ['volume', 'pan', 'level', 'mute'];

/** The envelope kinds a track of `type` can have, in menu order. */
export const envelopeKindsFor = (type: 'audio' | 'video'): EnvelopeKind[] => ENVELOPE_KINDS.filter((k) => ENVELOPE_INFO[k].type === type || ENVELOPE_INFO[k].type === 'both');

export const clampEnvelopeValue = (kind: EnvelopeKind, v: number): number => {
  const i = ENVELOPE_INFO[kind];
  if (!Number.isFinite(v)) return i.initial;
  if (i.discrete) return v >= 0.5 ? 1 : 0;
  return Math.min(i.max, Math.max(i.min, v));
};

/** A new envelope: one point at `t` holding the kind's neutral value (it changes nothing until edited). */
export function createEnvelope(kind: EnvelopeKind, t: Ticks = 0): TrackEnvelope {
  return { kind, points: [{ time: t, value: ENVELOPE_INFO[kind].initial, interp: ENVELOPE_INFO[kind].discrete ? 'hold' : 'linear' }] };
}

/** The envelope's value at project time `t`. */
export function envelopeAt(env: TrackEnvelope, t: Ticks): number {
  if (!env.points.length) return ENVELOPE_INFO[env.kind].initial;
  if (ENVELOPE_INFO[env.kind].discrete) {
    const i = keyBefore(env.points, t);
    return env.points[Math.max(0, i)].value >= 0.5 ? 1 : 0;
  }
  return evaluate(env.points, t, (k) => k.value);
}

/**
 * The envelope at every sample of a run: `out[i]` is its value at
 * `t0 + i·tps` (sample-accurate, so volume and pan never step per block).
 */
export function envelopeRun(env: TrackEnvelope, t0: Ticks, tps: number, out: Float32Array, frames = out.length): void {
  const pts = env.points;
  if (!pts.length) { out.fill(ENVELOPE_INFO[env.kind].initial, 0, frames); return; }
  const discrete = ENVELOPE_INFO[env.kind].discrete;
  let i = keyBefore(pts, t0);
  let n = 0;
  while (n < frames) {
    const t = t0 + n * tps;
    while (i + 1 < pts.length && pts[i + 1].time <= t) i++;
    if (i < 0 || i >= pts.length - 1) {
      // Held: before the first point or after the last, up to the next point.
      const v = pts[Math.max(0, Math.min(pts.length - 1, i))].value;
      const hold = discrete ? (v >= 0.5 ? 1 : 0) : v;
      const until = i < 0 ? Math.ceil((pts[0].time - t0) / tps) : frames;
      const end = Math.min(frames, Math.max(n + 1, until));
      out.fill(hold, n, end);
      n = end;
      if (i < 0 && n < frames && t0 + n * tps >= pts[0].time) i = 0;
      continue;
    }
    const a = pts[i];
    const b = pts[i + 1];
    const end = Math.min(frames, Math.max(n + 1, Math.ceil((b.time - t0) / tps)));
    if (discrete || a.interp === 'hold') {
      out.fill(discrete ? (a.value >= 0.5 ? 1 : 0) : a.value, n, end);
    } else {
      const d = b.time - a.time;
      const dv = b.value - a.value;
      for (let k = n; k < end; k++) out[k] = a.value + dv * progress(a, (t0 + k * tps - a.time) / d);
    }
    n = end;
  }
}

/** Whether an envelope changes anything (a single neutral point does not). */
export function neutralEnvelope(env: TrackEnvelope): boolean {
  const v = ENVELOPE_INFO[env.kind].initial;
  return env.points.every((p) => p.value === v);
}

export const findEnvelope = (envs: readonly TrackEnvelope[] | undefined, kind: EnvelopeKind): TrackEnvelope | undefined => envs?.find((e) => e.kind === kind);

/** An active (non-neutral) envelope of `kind`, or undefined. */
export function activeEnvelope(envs: readonly TrackEnvelope[] | undefined, kind: EnvelopeKind): TrackEnvelope | undefined {
  const e = findEnvelope(envs, kind);
  return e && !neutralEnvelope(e) ? e : undefined;
}

// Editing (pure; `edit.ts` wraps these for tracks)

export function addEnvelopePoint(env: TrackEnvelope, t: Ticks, value?: number): TrackEnvelope {
  const discrete = ENVELOPE_INFO[env.kind].discrete;
  // An empty envelope (a new automation) starts at the kind's neutral level.
  if (!env.points.length) return { ...env, points: [{ time: t, interp: discrete ? 'hold' : 'linear', value: clampEnvelopeValue(env.kind, value ?? ENVELOPE_INFO[env.kind].initial) }] };
  let points = insertKey(env.points, t, (k) => k.value, (base, v) => ({ ...base, time: t, value: v }));
  if (value !== undefined) points = points.map((p) => (p.time === t ? { ...p, value: clampEnvelopeValue(env.kind, value) } : p));
  if (discrete) points = points.map((p) => ({ ...p, interp: 'hold' as Interp }));
  return { ...env, points };
}

export function removeEnvelopePoints(env: TrackEnvelope, times: ReadonlySet<Ticks>): TrackEnvelope {
  const points = removeKeys(env.points, times);
  // An envelope always keeps one point.
  return points.length ? { ...env, points } : { ...env, points: [{ ...env.points[0], value: ENVELOPE_INFO[env.kind].initial }] };
}

export function setEnvelopePoint(env: TrackEnvelope, t: Ticks, change: { time?: Ticks; value?: number; interp?: Interp }): TrackEnvelope {
  let points = env.points.map((p) => (p.time === t ? {
    ...p,
    ...(change.value !== undefined ? { value: clampEnvelopeValue(env.kind, change.value) } : {}),
    ...(change.interp && !ENVELOPE_INFO[env.kind].discrete ? { interp: change.interp } : {}),
  } : p));
  if (change.time !== undefined && change.time !== t) {
    const to = Math.max(0, Math.round(change.time));
    // A point cannot land on another one.
    if (points.some((p) => p.time === to)) return { ...env, points };
    points = points.map((p) => (p.time === t ? { ...p, time: to } : p)).sort((a, b) => a.time - b.time);
  }
  return { ...env, points };
}

export function setEnvelopeInterp(env: TrackEnvelope, times: ReadonlySet<Ticks>, interp: Interp): TrackEnvelope {
  if (ENVELOPE_INFO[env.kind].discrete) return env;
  return { ...env, points: setInterp(env.points, times, interp) };
}

/** Moves points by `delta` (kept at or after 0 and apart from the others; returns the envelope unchanged if they would collide). */
export function shiftEnvelopePoints(env: TrackEnvelope, times: ReadonlySet<Ticks>, delta: Ticks): TrackEnvelope {
  if (!delta) return env;
  const moved = env.points.filter((p) => times.has(p.time)).map((p) => p.time + delta);
  if (moved.some((t) => t < 0)) return env;
  const stay = new Set(env.points.filter((p) => !times.has(p.time)).map((p) => p.time));
  if (moved.some((t) => stay.has(t))) return env;
  return { ...env, points: shiftKeys(env.points, times, delta) };
}

/**
 * Auto-Ripple and inserted/removed time: points at or after `from` move by
 * `d` (negative: removed time; points inside the removed span collapse to
 * its start, the last of them kept).
 */
export function shiftEnvelopeTime(env: TrackEnvelope, from: Ticks, d: Ticks): TrackEnvelope {
  if (!d) return env;
  const out: EnvelopePoint[] = [];
  for (const p of env.points) {
    if (p.time < from) { out.push(p); continue; }
    if (d < 0 && p.time < from - d) {
      const at = from;
      const prev = out[out.length - 1];
      if (prev && prev.time === at) out[out.length - 1] = { ...p, time: at };
      else out.push({ ...p, time: at });
      continue;
    }
    const at = p.time + d;
    const prev = out[out.length - 1];
    if (prev && prev.time === at) out[out.length - 1] = { ...p, time: at };
    else out.push({ ...p, time: at });
  }
  return { ...env, points: out };
}

/** Points within [t0, t1] of a copy, rebased to start at 0 (for copy and paste of a time selection). */
export function envelopeSlice(env: TrackEnvelope, t0: Ticks, t1: Ticks): EnvelopePoint[] {
  return env.points.filter((p) => p.time >= t0 && p.time <= t1).map((p) => ({ ...p, time: p.time - t0 }));
}
