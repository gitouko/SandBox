/**
 * Video effect definitions and CPU reference math.
 *
 * Effects run in SDR on encoded (non-linear) values with straight alpha, in
 * chain order: those before Pan/Crop on the source picture (in its pixels),
 * the others on the placed frame (see `VideoEvent.panCropIndex`). Each effect's result
 * is clipped to 0..1, as an 8-bit pipeline would hold it. The WebGL shaders in
 * `render/shaders.ts` implement the same formulas; tests compare against the
 * functions here.
 *
 * The formulas follow BananaV's descriptions of VEGAS Pro's effects (measured
 * by BananaV against VEGAS renders). SandBox has not independently compared
 * them with VEGAS output, so no pixel equivalence is claimed.
 */

import { newId } from './model.ts';
import { type Channels, type ParamDef, type Params, animatable, animateParam, channelsFromGrouped, isAnimatedIn, keyAllAt, paramsAt, sanitizeParams, sanitizeValue, stopParam, writeParamsAt } from './params.ts';
import type { KeyBase } from './anim.ts';
import { AUDIO_EFFECT_INFO } from './audioEffects.ts';
import type { Ticks } from './time.ts';

export type HslParams = { hue: number; saturation: number; lightness: number };
export type InvertParams = { amount: number };
export type VignetteParams = {
  outer: number;
  inner: number;
  aspect: number;
  /** Center as fractions of the frame (or of the source before Pan/Crop), origin top left. */
  center: [number, number];
  /** Degrees. */
  rotation: number;
  feather: number;
  /** Straight RGBA, 0..1. */
  color: [number, number, number, number];
  invert: boolean;
};

/**
 * An effect instance. `kind` is the component's stable identifier (see
 * `components.ts`). Parameters are static (`params`) unless they have keys
 * in `anim`, each parameter on its own (see `params.ts`).
 */
type Instance<K extends string, P extends Params> = { id: string; kind: K; bypass: boolean; params: P; anim?: Channels };

export type Effect = Instance<'hsl', HslParams> | Instance<'invert', InvertParams> | Instance<'vignette', VignetteParams>;

export type EffectKind = Effect['kind'];
export type EffectParams = Effect['params'];

export interface EffectInfo {
  name: string;
  params: ParamDef[];
  defaults: Params;
}

export const EFFECT_INFO: Record<EffectKind, EffectInfo> = {
  hsl: {
    name: 'HSL Adjust',
    params: [
      { id: 'hue', label: 'Add to hue', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, cyclic: true, help: 'Turns of the color wheel added to every hue (0 and 1 are the same)' },
      { id: 'saturation', label: 'Saturation', type: 'number', min: 0, max: 2, step: 0.001, digits: 3 },
      { id: 'lightness', label: 'Luminance', type: 'number', min: 0, max: 2, step: 0.001, digits: 3 },
    ],
    defaults: { hue: 0, saturation: 1, lightness: 1 },
  },
  invert: {
    name: 'Invert',
    params: [{ id: 'amount', label: 'Blend amount', type: 'number', min: 0, max: 1, step: 0.001, digits: 3 }],
    defaults: { amount: 1 },
  },
  vignette: {
    name: 'Vignette',
    params: [
      { id: 'outer', label: 'Outer radius', type: 'number', min: 0, max: 3, step: 0.001, digits: 3, help: 'In half diagonals of the image' },
      { id: 'inner', label: 'Inner radius', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, help: 'As a share of the outer radius' },
      { id: 'aspect', label: 'Aspect', type: 'number', min: 0.25, max: 4, step: 0.001, digits: 3 },
      { id: 'center', label: 'Center', type: 'vector', components: [{ label: 'X', min: 0, max: 1, step: 0.001, digits: 3 }, { label: 'Y', min: 0, max: 1, step: 0.001, digits: 3 }], help: 'As fractions of the image, from the top left' },
      { id: 'rotation', label: 'Rotation', type: 'number', min: 0, max: 360, step: 0.1, digits: 2, unit: '°', cyclic: true },
      { id: 'feather', label: 'Feather', type: 'number', min: 0, max: 10, step: 0.001, digits: 3 },
      { id: 'color', label: 'Color', type: 'color' },
      { id: 'invert', label: 'Invert (cover the middle)', type: 'bool' },
    ],
    defaults: { outer: 1, inner: 0, aspect: 1, center: [0.5, 0.5], rotation: 0, feather: 5, color: [0, 0, 0, 1], invert: false },
  },
};

export const isEffectKind = (k: unknown): k is EffectKind => typeof k === 'string' && Object.hasOwn(EFFECT_INFO, k);

/**
 * Definitions of a video effect or an audio track effect: chain editors and
 * the keyframe view handle both the same way (they share the parameter
 * machinery); the renderer and the mixer each read only their own kinds.
 */
export function effectInfo(kind: string): EffectInfo {
  return (EFFECT_INFO as Record<string, EffectInfo>)[kind] ?? (AUDIO_EFFECT_INFO as Record<string, EffectInfo>)[kind];
}

export function defaultParams<K extends EffectKind>(kind: K): Extract<Effect, { kind: K }>['params'] {
  return structuredClone(EFFECT_INFO[kind].defaults) as never;
}

export function createEffect(kind: EffectKind, params?: Partial<EffectParams>): Effect {
  const base = defaultParams(kind) as Params;
  return { id: newId(), kind, bypass: false, params: params ? sanitizeParams(EFFECT_INFO[kind].params, base, { ...base, ...structuredClone(params) }) : base } as Effect;
}

/** Every parameter in its documented range; anything missing or invalid becomes the default. */
export function sanitizeEffectParams(kind: EffectKind, input: unknown): EffectParams {
  return sanitizeParams(EFFECT_INFO[kind].params, EFFECT_INFO[kind].defaults, input) as EffectParams;
}

/**
 * Format 2's parameters as format 3 holds them: the vignette's center was
 * two numbers `cx` and `cy`, now one vector.
 */
export function upgradeParams(kind: EffectKind, input: unknown): unknown {
  if (kind !== 'vignette' || !input || typeof input !== 'object') return input;
  const { cx, cy, ...rest } = input as Record<string, unknown>;
  return { ...rest, center: [cx, cy] };
}

/**
 * 0.1.2 kept animated effects as grouped keys (every parameter at every key).
 * They become independent channels that evaluate exactly as before.
 */
export function channelsFromKeys(kind: EffectKind, keys: readonly (KeyBase & { params: unknown })[]): Channels {
  const info = EFFECT_INFO[kind];
  const sanitized = keys.map((k) => ({ ...k, params: sanitizeEffectParams(kind, upgradeParams(kind, k.params)) as Params }));
  return channelsFromGrouped(sanitized, info.params.filter(animatable).map((d) => d.id));
}

/** Validates an effect's channels against its definitions: known animatable parameters, values in range. */
export function sanitizeChannels(kind: EffectKind, anim: Channels): Channels | undefined {
  const defs = EFFECT_INFO[kind].params;
  const out: Channels = {};
  for (const d of defs) {
    const keys = anim[d.id];
    if (!keys?.length || !animatable(d)) continue;
    const fallback = EFFECT_INFO[kind].defaults[d.id];
    out[d.id] = keys.map((k) => ({ ...k, value: sanitizeValue(d, k.value, structuredClone(fallback)) }));
  }
  return Object.keys(out).length ? out : undefined;
}

export const isAnimated = (fx: Effect): boolean => isAnimatedIn(fx.anim);

/** The effect's parameters at animation time `t`. */
export function effectParams<E extends Effect>(fx: E, t: Ticks): E['params'] {
  return paramsAt(fx.params, fx.anim, t);
}

/** The effect as it renders at animation time `t`: static parameters, no keys. */
export function effectAt(fx: Effect, t: Ticks): Effect {
  if (!fx.anim) return fx;
  return { id: fx.id, kind: fx.kind, bypass: fx.bypass, params: effectParams(fx, t) } as Effect;
}

/**
 * Writes parameters at animation time `t`. Only parameters whose value
 * changes are written: static ones everywhere, animated ones at a key at `t`
 * (added by exact subdivision when needed). Other parameters are untouched.
 */
export function setEffectParamsAt(fx: Effect, t: Ticks, params: Partial<EffectParams>): Effect {
  const r = writeParamsAt(fx.params as Params, fx.anim, t, params as Params);
  if (r.params === fx.params && r.anim === fx.anim) return fx;
  return withAnim({ ...fx, params: r.params } as Effect, r.anim);
}

function withAnim(fx: Effect, anim: Channels | undefined): Effect {
  if (anim && Object.keys(anim).length) return { ...fx, anim } as Effect;
  const { anim: _a, ...rest } = fx;
  return rest as Effect;
}

/** Animates every animatable parameter that is still static, each with one key at `t` holding its value. */
export function animateEffect(fx: Effect, t: Ticks): Effect {
  let anim = fx.anim;
  for (const d of effectInfo(fx.kind).params) if (animatable(d)) anim = animateParam(fx.params as Params, anim, d.id, t);
  return withAnim(fx, anim);
}

/** Animates one parameter with a key at `t` holding its current value. */
export function animateEffectParam(fx: Effect, id: string, t: Ticks): Effect {
  return withAnim(fx, animateParam(fx.params as Params, fx.anim, id, t));
}

/** Stops animating one parameter, keeping its value at `t`. */
export function stopEffectParam(fx: Effect, id: string, t: Ticks): Effect {
  const r = stopParam(fx.params as Params, fx.anim, id, t);
  return withAnim({ ...fx, params: r.params } as Effect, r.anim);
}

/** Turns all animation off, keeping the values at `t` as the static parameters. */
export function stopAnimation(fx: Effect, t: Ticks): Effect {
  if (!fx.anim) return fx;
  const { anim: _keys, ...rest } = fx;
  return { ...rest, params: effectParams(fx, t) } as Effect;
}

/** A key at `t` in every animated parameter, holding exactly its value there (used by splits). */
export function keyEffectAt(fx: Effect, t: Ticks): Effect {
  const anim = keyAllAt(fx.anim, t);
  return anim === fx.anim ? fx : ({ ...fx, anim } as Effect);
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

export type RGB = [number, number, number];
export type RGBA = [number, number, number, number];

/** HSL of an RGB color in 0..1: hue in turns (red 0), lightness (max + min) / 2. */
export function rgbToHsl([r, g, b]: RGB): RGB {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  if (d <= 1e-7) return [0, 0, l];
  const s = l <= 0.5 ? d / (max + min) : d / (2 - max - min);
  let h: number;
  if (max === r) h = (((g - b) / d) % 6 + 6) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return [h / 6, s, l];
}

/** Inverse of `rgbToHsl`; a saturation above 1 may leave the RGB cube. */
export function hslToRgb([h, s, l]: RGB): RGB {
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const channel = (t: number) => {
    t = ((t % 1) + 1) % 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 0.5) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  return [channel(h + 1 / 3), channel(h), channel(h - 1 / 3)];
}

export function applyHsl(c: RGB, p: HslParams): RGB {
  const [h, s, l] = rgbToHsl(c.map(clamp01) as RGB);
  const out = hslToRgb([(((h + p.hue) % 1) + 1) % 1, s * p.saturation, clamp01(l * p.lightness)]);
  return out.map(clamp01) as RGB;
}

/** `(1 - a)·c + a·(1 - c)`, identical to `c + (1 - 2c)·a`. */
export function applyInvert(c: RGB, p: InvertParams): RGB {
  const a = clamp01(p.amount);
  return c.map((v) => clamp01(v + (1 - 2 * v) * a)) as RGB;
}

/**
 * Share of the vignette color at pixel center (px, py) of a w×h frame.
 * The ellipse is widened by s = (1 + aspect) / 2 across and narrowed by it
 * vertically, rotated, and measured in units of the frame's half diagonal.
 */
export function vignetteShare(px: number, py: number, w: number, h: number, p: VignetteParams): number {
  const dx = px - p.center[0] * w;
  const dy = py - p.center[1] * h;
  const rad = (p.rotation * Math.PI) / 180;
  const sn = Math.sin(rad);
  const cs = Math.cos(rad);
  const widen = (p.aspect - 1) * 0.5 + 1;
  const along = (dx * cs + dy * sn) / widen;
  const across = (-dx * sn + dy * cs) * widen;
  const r = Math.hypot(along, across);
  const outer = Math.hypot(w, h) * p.outer * 0.5;
  const inner = outer * p.inner;
  const band = outer - inner < 1e-6 ? 1 : outer - inner;
  let m = 0;
  if (r > inner) m = Math.min(1, Math.pow(clamp01((r - inner) / band), 100 / ((p.feather + 0.001) ** 2)));
  if (p.invert) m = 1 - m;
  return m * p.color[3];
}

/** Applied to straight color; alpha is kept, so transparent areas stay transparent. */
export function applyVignette(c: RGB, share: number, p: VignetteParams): RGB {
  return c.map((v, i) => clamp01(v * (1 - share) + p.color[i] * share)) as RGB;
}

/** Runs a chain on one straight-alpha pixel at (px, py) of a w×h image; bypassed effects are skipped. */
export function applyChain(rgba: RGBA, effects: readonly Effect[], px: number, py: number, w: number, h: number): RGBA {
  let c: RGB = [rgba[0], rgba[1], rgba[2]];
  for (const e of effects) {
    if (e.bypass) continue;
    if (e.kind === 'hsl') c = applyHsl(c, e.params);
    else if (e.kind === 'invert') c = applyInvert(c, e.params);
    else c = applyVignette(c, vignetteShare(px, py, w, h, e.params), e.params);
  }
  return [c[0], c[1], c[2], rgba[3]];
}
