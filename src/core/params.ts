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
 * choices are discrete and change exactly at the next key, and so (since 0.3.4)
 * do text, tables and gradient pictures and the numbers of `NumberDef.steps`. Angles and hue interpolate numerically, so the typed path
 * is the path taken (350° to 10° turns back through 180°).
 */

import { evaluate, insertKey, type KeyBase } from './anim.ts';
import { isCurve } from './curves.ts';
import { MAX_LUT_TEXT, lutOf } from './lut.ts';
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
  /**
   * Why it cannot have keyframes (0.3.4: a reason, and only for what keyframes would change nothing
   * of; until then settings that change an effect's timing or structure had none).
   */
  fixed?: string;
  /** A heading the effect's window puts it under (0.2.6). */
  group?: string;
  /** The label beside its control where its heading says the rest (0.3.3: VEGAS's "Low" under "Limit luminance"); `label` everywhere else. */
  short?: string;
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
  /** The slider's ends where they are narrower than the range (0.3.3: VEGAS's display range); the typed field takes the whole range. */
  slider?: [number, number];
  /** Every digit shown, as VEGAS's fields show them ("1.000"), where others leave off the trailing zeros (0.3.3). */
  digitsKept?: boolean;
  /** A count of parts that are there or not (0.3.4): it holds from key to key and never stands between two. */
  steps?: boolean;
}

export interface VectorDef extends Base {
  type: 'vector';
  components: { label: string; min: number; max: number; step: number; unit?: string; digits?: number; scale?: number }[];
  /** An angle in degrees and a magnitude 0–1, drawn as a color wheel with its typed fields (0.3.3: VEGAS's Chrominance). */
  wheel?: boolean;
}

/** Straight RGBA, each 0..1. */
export interface ColorDef extends Base { type: 'color' }
export interface BoolDef extends Base { type: 'bool' }
export interface ChoiceDef extends Base { type: 'choice'; options: { value: string; label: string }[] }
export interface TextDef extends Base { type: 'text'; maxLength: number; multiline?: boolean }

/**
 * A curve drawn through points (0.2.1): the value is a flat list of
 * `stride` numbers per point, sorted by x — x and y (stride 2: straight
 * lines between points), plus the in and out Bézier handles as offsets
 * (stride 6: x, y, in-dx, in-dy, out-dx, out-dy). Video effects' curves have
 * keyframes since 0.2.6 (`mixCurves`), an audio effect's since 0.3.4 (`mixLines`).
 */
export interface CurveDef extends Base {
  type: 'curve';
  stride: 2 | 6;
  x: [number, number];
  y: [number, number];
  minPoints: number;
  maxPoints: number;
  xUnit?: string;
  yUnit?: string;
  digits?: number;
  /** The graph runs along octaves: x is shown, and lines are straight, by its logarithm (0.2.6). */
  log?: boolean;
  /** The first point stays at the left edge and the last at the right one (both can move up and down; neither can be removed). */
  pinned?: boolean;
}

/** A color look-up table kept in the project (0.2.6, `lut.ts`): the empty text for none. */
export interface LutDef extends Base { type: 'lut' }
/** A gray picture that says when each place of a Gradient Wipe changes (0.2.7): `name|base64` of 128 × 128 bytes, or the empty text for none. */
export interface GradientDef extends Base { type: 'gradient' }
/** Colors along a gradient (0.2.7): five numbers a point, its place (0 to 1) and its color, in order. */
export interface StopsDef extends Base { type: 'stops' }
/** Mesh Warp's points (0.2.6): each one's place, x and y, row by row from the top left, as fractions of the frame. */
export interface MeshDef extends Base { type: 'mesh' }
/** A closed curve in its mask's own box (0.2.6): per point x, y and the in and out handles as offsets, −0.5 to 0.5 across and down. Empty: not drawn yet. */
export interface PathDef extends Base { type: 'path' }

/** Most numbers a mesh or a path may hold. */
export const MAX_MESH_NUMBERS = 1250;
export const MAX_PATH_POINTS = 64;

export type ParamDef = NumberDef | VectorDef | ColorDef | BoolDef | ChoiceDef | TextDef | CurveDef | LutDef | GradientDef | StopsDef | MeshDef | PathDef;

/** Whether a parameter can have keyframes: everything can (0.3.4) unless its definition says why not. */
export const animatable = (d: ParamDef): boolean => !d.fixed;

/** Whether its value holds from key to key: there is nothing between two of them. */
export const holds = (d: ParamDef): boolean => d.type === 'bool' || d.type === 'choice' || d.type === 'text' || d.type === 'lut' || d.type === 'gradient' || (d.type === 'number' && !!d.steps);

/** What the keys of a parameter are marked with (`KeyBase.list`). */
const listOf = (d: ParamDef): ParamKey['list'] => (d.type === 'curve' && d.stride === 2 ? (d.log ? 'octaves' : 'line') : d.type === 'stops' || d.type === 'mesh' ? 'held' : undefined);

/** Keys in the form the parameter's definition gives them: values in range, whole numbers of parts held, lists marked. */
export function sanitizeKeys(d: ParamDef, keys: readonly ParamKey[], fallback: ParamValue): ParamKey[] {
  const list = listOf(d);
  return keys.map((k) => {
    const { list: _l, ...rest } = k;
    const value = sanitizeValue(d, k.value, structuredClone(fallback));
    return { ...rest, ...(d.type === 'number' && d.steps ? { interp: 'hold' as const, value: Math.round(value as number) } : { value }), ...(list ? { list } : {}) };
  });
}

/**
 * How far a handle may reach up or down, in heights of the curve's graph (1 before 0.2.6, which
 * flattened steep native curves: VEGAS's reach 1.6 in CoolVEGReplace).
 */
export const HANDLE_REACH = 8;

/** A curve value in range: whole points, sorted by x, x and y clamped, handles within the curve's width and `HANDLE_REACH`. */
export function sanitizeCurve(d: CurveDef, v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length % d.stride || v.length / d.stride < d.minPoints || v.length / d.stride > d.maxPoints) return null;
  if (!v.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  const pts: number[][] = [];
  const span = [d.x[1] - d.x[0], HANDLE_REACH * (d.y[1] - d.y[0])];
  for (let i = 0; i < v.length; i += d.stride) {
    const p = (v as number[]).slice(i, i + d.stride);
    p[0] = clamp(p[0], d.x[0], d.x[1]);
    p[1] = clamp(p[1], d.y[0], d.y[1]);
    for (let k = 2; k < d.stride; k++) p[k] = clamp(p[k], -span[k % 2], span[k % 2]);
    pts.push(p);
  }
  pts.sort((a, b) => a[0] - b[0]);
  if (d.pinned) {
    if (pts.length < 2) return null;
    pts[0][0] = d.x[0];
    pts[pts.length - 1][0] = d.x[1];
  }
  return pts.flat();
}

/** Most points a gradient may have. */
export const MAX_STOPS = 16;
/** A gradient's points in order, in range; null for what is not a list of them. One alone is none. */
export function sanitizeStops(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length % 5 || v.length > MAX_STOPS * 5 || !v.every((x) => typeof x === 'number' && Number.isFinite(x))) return null;
  if (v.length < 10) return [];
  const rows = Array.from({ length: v.length / 5 }, (_, i) => v.slice(i * 5, i * 5 + 5).map((x: number, k) => clamp(x, k ? 0 : -1, k ? 1 : 2)));
  return rows.sort((a, b) => a[0] - b[0]).flat();
}

/** A gradient's side in samples, and the longest name kept with it. */
export const GRADIENT_SIZE = 128;
const GRADIENT_TEXT = /^[^|]{0,200}\|[A-Za-z0-9+/]{21846}==$/;
export const isGradientText = (v: string): boolean => v.length <= 22060 && GRADIENT_TEXT.test(v);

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
    case 'curve':
      return sanitizeCurve(d, v) ?? fallback;
    case 'lut':
      return typeof v === 'string' && (v === '' || (v.length <= MAX_LUT_TEXT && lutOf(v) !== null)) ? v : fallback;
    case 'gradient':
      return typeof v === 'string' && (v === '' || isGradientText(v)) ? v : fallback;
    case 'stops':
      return sanitizeStops(v) ?? fallback;
    case 'mesh':
      return Array.isArray(v) && v.length >= 8 && v.length % 2 === 0 && v.length <= MAX_MESH_NUMBERS && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? v.map((x: number) => clamp(x, -4, 5)) : fallback;
    case 'path':
      return Array.isArray(v) && v.length % 6 === 0 && v.length <= 6 * MAX_PATH_POINTS && v.every((x) => typeof x === 'number' && Number.isFinite(x)) ? v.map((x: number) => clamp(x, -20, 20)) : fallback;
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
export function animateParam(params: Params, anim: Channels | undefined, id: string, t: Ticks, d?: ParamDef): Channels {
  if (anim?.[id]?.length) return anim;
  const value = structuredClone(paramsAt(params, anim, t)[id]);
  const list = d && listOf(d);
  return { ...anim, [id]: [{ time: t, interp: d && holds(d) ? 'hold' : 'linear', value, ...(list ? { list } : Array.isArray(value) && isCurve(value) ? { handles: 'share' as const } : {}) }] };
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
