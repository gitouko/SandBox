/**
 * Video effect definitions and CPU reference math.
 *
 * Effects run in SDR on encoded (non-linear) values with straight alpha,
 * after the event's Pan/Crop placement, in chain order. Each effect's result
 * is clipped to 0..1, as an 8-bit pipeline would hold it. The WebGL shaders in
 * `render/shaders.ts` implement the same formulas; tests compare against the
 * functions here.
 *
 * The formulas follow BananaV's descriptions of VEGAS Pro's effects (measured
 * by BananaV against VEGAS renders). SandBox has not independently compared
 * them with VEGAS output, so no pixel equivalence is claimed.
 */

import { newId } from './model.ts';

export interface HslParams { hue: number; saturation: number; lightness: number }
export interface InvertParams { amount: number }
export interface VignetteParams {
  outer: number;
  inner: number;
  aspect: number;
  /** Center as fractions of the frame, origin top left. */
  cx: number;
  cy: number;
  /** Degrees. */
  rotation: number;
  feather: number;
  /** Straight RGBA, 0..1. */
  color: [number, number, number, number];
  invert: boolean;
}

export type Effect =
  | { id: string; kind: 'hsl'; bypass: boolean; params: HslParams }
  | { id: string; kind: 'invert'; bypass: boolean; params: InvertParams }
  | { id: string; kind: 'vignette'; bypass: boolean; params: VignetteParams };

export type EffectKind = Effect['kind'];

export interface ParamSpec {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
}

export const EFFECT_INFO: Record<EffectKind, { name: string; params: ParamSpec[] }> = {
  hsl: {
    name: 'HSL Adjust',
    params: [
      { key: 'hue', label: 'Add to hue', min: 0, max: 1, step: 0.001 },
      { key: 'saturation', label: 'Saturation', min: 0, max: 2, step: 0.001 },
      { key: 'lightness', label: 'Luminance', min: 0, max: 2, step: 0.001 },
    ],
  },
  invert: {
    name: 'Invert',
    params: [{ key: 'amount', label: 'Blend amount', min: 0, max: 1, step: 0.001 }],
  },
  vignette: {
    name: 'Vignette',
    params: [
      { key: 'outer', label: 'Outer radius', min: 0, max: 3, step: 0.001 },
      { key: 'inner', label: 'Inner radius', min: 0, max: 1, step: 0.001 },
      { key: 'aspect', label: 'Aspect', min: 0.25, max: 4, step: 0.001 },
      { key: 'cx', label: 'Center X', min: 0, max: 1, step: 0.001 },
      { key: 'cy', label: 'Center Y', min: 0, max: 1, step: 0.001 },
      { key: 'rotation', label: 'Rotation', min: 0, max: 360, step: 0.1 },
      { key: 'feather', label: 'Feather', min: 0, max: 10, step: 0.001 },
    ],
  },
};

interface ParamsOf { hsl: HslParams; invert: InvertParams; vignette: VignetteParams }

const DEFAULTS: ParamsOf = {
  hsl: { hue: 0, saturation: 1, lightness: 1 },
  invert: { amount: 1 },
  vignette: { outer: 1, inner: 0, aspect: 1, cx: 0.5, cy: 0.5, rotation: 0, feather: 5, color: [0, 0, 0, 1], invert: false },
};

export function defaultParams<K extends EffectKind>(kind: K): ParamsOf[K] {
  return structuredClone(DEFAULTS[kind]);
}

export function createEffect(kind: EffectKind): Effect {
  return { id: newId(), kind, bypass: false, params: defaultParams(kind) } as Effect;
}

/** Clamps every numeric parameter to its documented range (used when loading projects). */
export function sanitizeEffect(e: Effect): Effect {
  const params: Record<string, unknown> = { ...defaultParams(e.kind), ...e.params };
  for (const spec of EFFECT_INFO[e.kind].params) {
    const v = Number(params[spec.key]);
    params[spec.key] = Number.isFinite(v) ? Math.min(spec.max, Math.max(spec.min, v)) : (DEFAULTS[e.kind] as unknown as Record<string, number>)[spec.key];
  }
  if (e.kind === 'vignette') {
    const c = Array.isArray(params.color) ? params.color.slice(0, 4).map(Number) : [];
    params.color = c.length === 4 && c.every(Number.isFinite) ? c.map(clamp01) : [0, 0, 0, 1];
    params.invert = params.invert === true;
  }
  return { id: String(e.id || newId()), kind: e.kind, bypass: e.bypass === true, params } as unknown as Effect;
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
  const dx = px - p.cx * w;
  const dy = py - p.cy * h;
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

/** Runs a chain on one straight-alpha pixel at (px, py); bypassed effects are skipped. */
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
