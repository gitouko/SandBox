/**
 * Parameter definitions and per-parameter animation, shared by video effects,
 * media generators and transitions.
 *
 * A component's parameters are a flat object `params` (static values) plus
 * optional `anim`: for each animated parameter, its own keys. Parameters are
 * animated independently: Hue may have five keys while Saturation has two,
 * and editing one never adds keys to another. A key's `interp` shapes the
 * segment to the next key of the same parameter, with the curves and exact
 * subdivision of `anim.ts`. While a parameter has keys, its static value is
 * not used; turning its animation off stores the value at the cursor.
 *
 * Values: numbers and vectors (number arrays) interpolate; booleans and
 * choices are discrete and change exactly at the next key; text and fonts are
 * never animated. Angles and hue interpolate numerically, so the typed path
 * is the path taken (350° to 10° turns back through 180°).
 */

import { evaluate, insertKey, type KeyBase } from './anim.ts';
import type { Ticks } from './time.ts';

export type ParamValue = number | number[] | boolean | string;
export type Params = Record<string, ParamValue>;

export type ParamKey = KeyBase & { value: ParamValue };
/** Animated parameters: parameter id → its keys, sorted by time, at least one. */
export type Channels = Record<string, ParamKey[]>;

interface Base {
  /** Stable identifier: the key in `params` and `anim`; never a display name. */
  id: string;
  label: string;
  /** Hover help. */
  help?: string;
}

export interface NumberDef extends Base {
  type: 'number';
  min: number;
  max: number;
  step: number;
  unit?: string;
  digits?: number;
  /** Shown value = stored value × scale (e.g. 0..1 shown as %). */
  scale?: number;
  /** Angles and hue: the ends of the range are the same; interpolation stays numeric. */
  cyclic?: boolean;
}

export interface VectorDef extends Base {
  type: 'vector';
  components: { label: string; min: number; max: number; step: number; unit?: string; digits?: number; scale?: number }[];
}

/** Straight RGBA, each 0..1. */
export interface ColorDef extends Base { type: 'color' }
export interface BoolDef extends Base { type: 'bool' }
export interface ChoiceDef extends Base { type: 'choice'; options: { value: string; label: string }[] }
export interface TextDef extends Base { type: 'text'; maxLength: number; multiline?: boolean }

export type ParamDef = NumberDef | VectorDef | ColorDef | BoolDef | ChoiceDef | TextDef;

/** Whether a parameter can have keyframes. Text never; everything else can. */
export const animatable = (d: ParamDef): boolean => d.type !== 'text';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A value of the right shape and range for `d`, or `fallback` when `v` cannot be one. */
export function sanitizeValue(d: ParamDef, v: unknown, fallback: ParamValue): ParamValue {
  switch (d.type) {
    case 'number': {
      const n = typeof v === 'number' ? v : NaN;
      return Number.isFinite(n) ? clamp(n, d.min, d.max) : fallback;
    }
    case 'vector': {
      if (!Array.isArray(v) || v.length !== d.components.length) return fallback;
      const out = v.map((x, i) => (typeof x === 'number' && Number.isFinite(x) ? clamp(x, d.components[i].min, d.components[i].max) : NaN));
      return out.every(Number.isFinite) ? out : fallback;
    }
    case 'color': {
      if (!Array.isArray(v) || v.length !== 4) return fallback;
      const out = v.map((x) => (typeof x === 'number' && Number.isFinite(x) ? clamp(x, 0, 1) : NaN));
      return out.every(Number.isFinite) ? out : fallback;
    }
    case 'bool':
      return typeof v === 'boolean' ? v : fallback;
    case 'choice':
      return typeof v === 'string' && d.options.some((o) => o.value === v) ? v : fallback;
    case 'text':
      return typeof v === 'string' && v.length <= d.maxLength ? v : fallback;
  }
}

/** Every defined parameter in range; missing or invalid values take the defaults, unknown ones are dropped. */
export function sanitizeParams(defs: readonly ParamDef[], defaults: Params, input: unknown): Params {
  const given = input && typeof input === 'object' && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  const out: Params = {};
  for (const d of defs) out[d.id] = sanitizeValue(d, given[d.id], structuredClone(defaults[d.id]));
  return out;
}

/** The parameters at animation time `t`: static values, with animated ones evaluated. */
export function paramsAt<P extends Params>(params: P, anim: Channels | undefined, t: Ticks): P {
  if (!anim) return params;
  let out: P | null = null;
  for (const id in anim) {
    const keys = anim[id];
    if (!keys?.length) continue;
    out ??= { ...params };
    (out as Params)[id] = evaluate(keys, t, (k) => k.value);
  }
  return out ?? params;
}

export const isAnimatedIn = (anim: Channels | undefined): boolean => !!anim && Object.values(anim).some((k) => k.length > 0);

function sameValue(a: ParamValue, b: ParamValue): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => x === b[i]);
  return a === b;
}

/** Inserts a key at `t` in a channel, holding the evaluated value and splitting its segment exactly. */
export function insertParamKey(keys: readonly ParamKey[], t: Ticks): ParamKey[] {
  return insertKey(keys, t, (k) => k.value, (b, v) => ({ ...b, value: v }));
}

/**
 * Writes `next` at animation time `t`, parameter by parameter: only
 * parameters whose value at `t` changes are written. A static parameter
 * changes everywhere; an animated one gets its key at `t` edited or a new key
 * there (splitting its segment exactly), even when it has only one key so
 * far. Other parameters keep their keys untouched.
 */
export function writeParamsAt<P extends Params>(params: P, anim: Channels | undefined, t: Ticks, next: Params): { params: P; anim: Channels | undefined } {
  const current = paramsAt(params, anim, t);
  let outParams = params;
  let outAnim = anim;
  for (const id in next) {
    if (!(id in params)) continue;
    const v = next[id];
    if (sameValue(current[id], v)) continue;
    const keys = anim?.[id];
    if (keys?.length) {
      const withKey = keys.some((k) => k.time === t) ? keys : insertParamKey(keys, t);
      outAnim = { ...outAnim, [id]: withKey.map((k) => (k.time === t ? { ...k, value: structuredClone(v) } : k)) };
    } else {
      outParams = { ...outParams, [id]: structuredClone(v) };
    }
  }
  return { params: outParams, anim: outAnim };
}

/** Starts animating parameter `id` with one key at `t` holding its current value. */
export function animateParam(params: Params, anim: Channels | undefined, id: string, t: Ticks): Channels {
  if (anim?.[id]?.length) return anim;
  return { ...anim, [id]: [{ time: t, interp: 'linear', value: structuredClone(paramsAt(params, anim, t)[id]) }] };
}

/** Stops animating parameter `id`, keeping its value at `t` as the static value. */
export function stopParam<P extends Params>(params: P, anim: Channels | undefined, id: string, t: Ticks): { params: P; anim: Channels | undefined } {
  if (!anim?.[id]) return { params, anim };
  const value = paramsAt(params, anim, t)[id];
  const { [id]: _gone, ...rest } = anim;
  return { params: { ...params, [id]: value }, anim: Object.keys(rest).length ? rest : undefined };
}

/** Adds a key at `t` to every animated parameter that has none there, without changing the motion. */
export function keyAllAt(anim: Channels | undefined, t: Ticks): Channels | undefined {
  if (!anim) return anim;
  let out: Channels | undefined;
  for (const id in anim) {
    const keys = anim[id];
    if (!keys.length || keys.some((k) => k.time === t)) continue;
    out ??= { ...anim };
    out[id] = insertParamKey(keys, t);
  }
  return out ?? anim;
}

/**
 * Independent channels from 0.1.2's grouped keys (every parameter at every
 * key). Each parameter gets the same times, curves and spans with its own
 * values, so it evaluates exactly as before: a grouped key's interpolation
 * applied the same progress to every parameter.
 */
export function channelsFromGrouped(keys: readonly (KeyBase & { params: Params })[], ids: readonly string[]): Channels {
  const out: Channels = {};
  for (const id of ids) {
    out[id] = keys.map((k) => {
      const key: ParamKey = { time: k.time, interp: k.interp, value: structuredClone(k.params[id]) };
      if (k.span) key.span = [k.span[0], k.span[1]];
      return key;
    });
  }
  return out;
}
