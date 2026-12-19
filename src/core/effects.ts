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
 *
 * 0.2.1 adds Color Curves, Convolution Kernel, Mirror, Spherize and Bump
 * Map. Their parameters are VEGAS's (as its projects store them and its Help
 * names them); their processing is SandBox's own reading of what each effect
 * does, not measured against VEGAS renders. Four of them read neighbouring or
 * displaced pixels: those are sampled bilinearly in the picture's own pixels
 * with clamped edges (`sampleImage`), like the GPU, so the reference here and
 * the shaders agree; distances are in frame pixels (the preview's lower
 * resolution scales them).
 */

import { newId } from './model.ts';
import { type Channels, type ParamDef, type Params, animatable, animateParam, channelsFromGrouped, isAnimatedIn, keyAllAt, paramsAt, sanitizeParams, sanitizeValue, stopParam, writeParamsAt } from './params.ts';
import type { KeyBase } from './anim.ts';
import { AUDIO_EFFECT_INFO } from './audioEffects.ts';
import { curvePoints, curveTable } from './curves.ts';
import { TICKS_PER_SECOND, type Ticks } from './time.ts';
import { INFO_024, TIME_KINDS, isKind024, type Kind024 } from './effects024Info.ts';
import { apply024 } from './effects024.ts';
import { INFO_025, REVISED, RETIRED, TIME_KINDS_025, isKind025, upgradedParams, type Kind025 } from './effects025Info.ts';
import { apply025 } from './effects025.ts';
import { CLOCK_KINDS, INFO_026, REVISED_026, isKind026, upgraded026, type Kind026 } from './effects026Info.ts';
import { apply026 } from './effects026.ts';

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

/** Each channel through a curve (stride-6 points over 0..1: Bézier handles), alpha too. */
export type ColorCurvesParams = { red: number[]; green: number[]; blue: number[]; alpha: number[] };
/**
 * A 3×3 weight matrix (`r1c1` … `r3c3`, row by row from the top), its outer ring turned by
 * `rotation` degrees, scaled (or normalized) and offset. Each weight is its own parameter
 * (0.2.2), so each animates on its own timing, as VEGAS's do.
 */
export type ConvolutionParams = {
  r1c1: number; r1c2: number; r1c3: number; r2c1: number; r2c2: number; r2c3: number; r3c1: number; r3c2: number; r3c3: number;
  rotation: number; scale: number; offset: number; normalize: boolean;
};
/** The nine weight parameters, row-major. */
export const KERNEL_IDS = ['r1c1', 'r1c2', 'r1c3', 'r2c1', 'r2c2', 'r2c3', 'r3c1', 'r3c2', 'r3c3'] as const;
/** A mirror line through `center` (fractions from the top left) at `angle` degrees: the side the angle points away from is reflected. */
export type MirrorParams = { angle: number; center: [number, number]; background: [number, number, number, number] };
/** A bulge (amount > 0) or pinch inside an ellipse `width` × `height` (fractions of the frame; each animates on its own) at `center`. */
export type SpherizeParams = { center: [number, number]; amount: number; width: number; height: number; proportional: boolean };
/** Lighting over bumps read from one channel. Positions in VEGAS's units: from the frame's middle, y up, 1 = half its longer side. */
export type BumpMapParams = { light: string; source: [number, number, number]; destination: [number, number]; intensity: number; focus: number; ambience: number; shininess: number; height: number; channel: string; whiteIsHigh: boolean };

/** Ranges as fractions of the picture's longer side; the channels blurred (the others are left as they were). */
export type GaussianBlurParams = { horizontal: number; vertical: number; red: boolean; green: boolean; blue: boolean; alpha: boolean };
/** A blur along one direction (degrees clockwise on screen from across) reaching `amount` of the picture's longer side. */
export type LinearBlurParams = { angle: number; amount: number };
/** Squeezes, shears and bends of the picture's edges, scaled by `amount`. */
export type DeformParams = {
  amount: number; centerImage: boolean; background: [number, number, number, number];
  squeezeLeft: number; squeezeRight: number; squeezeTop: number; squeezeBottom: number;
  shearHorizontal: number; shearVertical: number;
  curveLeft: number; curveRight: number; curveTop: number; curveBottom: number;
};

export type Effect = Instance<'hsl', HslParams> | Instance<'invert', InvertParams> | Instance<'vignette', VignetteParams>
  | Instance<'color-curves', ColorCurvesParams> | Instance<'convolution', ConvolutionParams> | Instance<'mirror', MirrorParams>
  | Instance<'spherize', SpherizeParams> | Instance<'bump-map', BumpMapParams>
  | Instance<'gaussian-blur', GaussianBlurParams> | Instance<'linear-blur', LinearBlurParams> | Instance<'deform', DeformParams>
  | Instance<Kind024, Params> | Instance<Kind025, Params> | Instance<Kind026, Params>;

export type EffectKind = Effect['kind'];
export type EffectParams = Effect['params'];

export interface EffectInfo {
  name: string;
  params: ParamDef[];
  defaults: Params;
}

/** A straight Bézier curve from (0, 0) to (1, 1): handles a fifth of the way along. */
export const STRAIGHT_CURVE = [0, 0, -0.2, 0, 0.2, 0.2, 1, 1, -0.2, -0.2, 0.2, 0];

/** The format version that introduced each video effect (0.2.1's five are format 7). */
export const EFFECT_SINCE: Partial<Record<EffectKind, number>> = { 'color-curves': 7, convolution: 7, mirror: 7, spherize: 7, 'bump-map': 7, 'gaussian-blur': 8, 'linear-blur': 8, deform: 8, ...Object.fromEntries(Object.keys(INFO_024).map((k) => [k, 10])), ...Object.fromEntries(Object.keys(INFO_025).map((k) => [k, 11])), ...Object.fromEntries(Object.keys(INFO_026).map((k) => [k, 12])), 'scene-rotation': 13, stitching: 13, 'color-corrector-secondary-2': 15 };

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
  'color-curves': {
    name: 'Color Curves',
    params: (['red', 'green', 'blue', 'alpha'] as const).map((id): ParamDef => ({
      id, label: id[0].toUpperCase() + id.slice(1), type: 'curve', stride: 6, x: [0, 1], y: [0, 1], minPoints: 2, maxPoints: 32, pinned: true, xUnit: 'in', yUnit: 'out', digits: 3,
      help: `The ${id} channel: each input level (across) comes out at the curve's height. Drag points and their handles; the diagonal changes nothing`,
    })),
    defaults: { red: STRAIGHT_CURVE, green: STRAIGHT_CURVE, blue: STRAIGHT_CURVE, alpha: STRAIGHT_CURVE },
  },
  convolution: {
    name: 'Convolution Kernel',
    params: [
      ...KERNEL_IDS.map((id): ParamDef => ({ id, label: `Row ${id[1]}, column ${id[3]}`, type: 'number', min: -100, max: 100, step: 0.1, digits: 2, help: id === 'r2c2' ? 'The pixel itself' : 'The weight of this neighbour' })),
      { id: 'rotation', label: 'Rotation', type: 'number', min: -360, max: 360, step: 0.1, digits: 1, unit: '°', help: 'Turns the outer weights round the middle one: each 45° moves them one place clockwise' },
      { id: 'scale', label: 'Scale', type: 'number', min: -100, max: 100, step: 0.01, digits: 2, help: 'The weights times this (when Auto normalize is off)' },
      { id: 'offset', label: 'Offset', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, help: 'Added to each channel: 1 adds white' },
      { id: 'normalize', label: 'Auto normalize', type: 'bool', help: 'Divides the weights by their sum (when it is not 0)' },
    ],
    defaults: { r1c1: 0, r1c2: 0, r1c3: 0, r2c1: 0, r2c2: 1, r2c3: 0, r3c1: 0, r3c2: 0, r3c3: 0, rotation: 0, scale: 1, offset: 0, normalize: true },
  },
  mirror: {
    name: 'Mirror',
    params: [
      { id: 'angle', label: 'Angle', type: 'number', min: -360, max: 360, step: 0.1, digits: 1, unit: '°', help: '0 keeps the top half and reflects it down; 90 the left half, −90 the right half, 180 the bottom half' },
      { id: 'center', label: 'Center', type: 'vector', components: [{ label: 'X', min: 0, max: 1, step: 0.001, digits: 3 }, { label: 'Y', min: 0, max: 1, step: 0.001, digits: 3 }], help: 'A point of the mirror line, as fractions of the picture from the top left' },
      { id: 'background', label: 'Background', type: 'color', help: 'Where the reflection reaches past the picture' },
    ],
    defaults: { angle: 90, center: [0.5, 0.5], background: [0, 0, 0, 0] },
  },
  spherize: {
    name: 'Spherize',
    params: [
      { id: 'center', label: 'Center', type: 'vector', components: [{ label: 'X', min: 0, max: 1, step: 0.001, digits: 3 }, { label: 'Y', min: 0, max: 1, step: 0.001, digits: 3 }], help: 'As fractions of the picture, from the top left' },
      { id: 'amount', label: 'Amount', type: 'number', min: -1, max: 1, step: 0.001, digits: 3, help: 'Above 0 bulges out, below 0 pinches in' },
      { id: 'width', label: 'Horizontal size', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, help: 'The area\'s width as a fraction of the picture\'s' },
      { id: 'height', label: 'Vertical size', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, help: 'The area\'s height as a fraction of the picture\'s (not used when Proportional)' },
      { id: 'proportional', label: 'Proportional', type: 'bool', help: 'The height follows the width (Vertical is not used)' },
    ],
    defaults: { center: [0.5, 0.5], amount: 1, width: 1, height: 1, proportional: true },
  },
  'bump-map': {
    name: 'Bump Map',
    params: [
      { id: 'light', label: 'Light type', type: 'choice', options: [{ value: 'directional', label: 'Directional' }, { value: 'spotlight', label: 'Spotlight' }, { value: 'omni', label: 'Omnidirectional' }] },
      { id: 'source', label: 'Source', type: 'vector', components: [{ label: 'X', min: -3, max: 3, step: 0.01, digits: 2 }, { label: 'Y', min: -3, max: 3, step: 0.01, digits: 2 }, { label: 'Height', min: 0, max: 6, step: 0.01, digits: 2 }], help: 'Where the light is: across and up from the picture\'s middle (1 is half its longer side), and how high' },
      { id: 'destination', label: 'Destination', type: 'vector', components: [{ label: 'X', min: -3, max: 3, step: 0.01, digits: 2 }, { label: 'Y', min: -3, max: 3, step: 0.01, digits: 2 }], help: 'Where a spotlight points, counted like Source' },
      { id: 'intensity', label: 'Intensity', type: 'number', min: 0, max: 1, step: 0.001, digits: 3 },
      { id: 'focus', label: 'Focus', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, help: 'A spotlight\'s beam: lower is tighter' },
      { id: 'ambience', label: 'Ambience', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, help: 'Light from all around' },
      { id: 'shininess', label: 'Shininess', type: 'number', min: 0, max: 1, step: 0.001, digits: 3 },
      { id: 'height', label: 'Bump height', type: 'number', min: 0, max: 1, step: 0.001, digits: 3 },
      { id: 'channel', label: 'Bump channel', type: 'choice', options: [{ value: 'red', label: 'Red' }, { value: 'green', label: 'Green' }, { value: 'blue', label: 'Blue' }, { value: 'alpha', label: 'Alpha' }] },
      { id: 'whiteIsHigh', label: 'White is high', type: 'bool' },
    ],
    defaults: { light: 'directional', source: [-1, 1, 3], destination: [0, 0], intensity: 0.25, focus: 0.5, ambience: 0.1, shininess: 0.5, height: 0.5, channel: 'green', whiteIsHigh: true },
  },
  'gaussian-blur': {
    name: 'Gaussian Blur',
    params: [
      { id: 'horizontal', label: 'Horizontal range', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, help: 'How far the blur reaches across, as a share of the picture\'s longer side' },
      { id: 'vertical', label: 'Vertical range', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, help: 'How far the blur reaches up and down, as a share of the picture\'s longer side' },
      { id: 'red', label: 'Red', type: 'bool', help: 'Blur the red channel' },
      { id: 'green', label: 'Green', type: 'bool', help: 'Blur the green channel' },
      { id: 'blue', label: 'Blue', type: 'bool', help: 'Blur the blue channel' },
      { id: 'alpha', label: 'Alpha', type: 'bool', help: 'Blur the alpha channel' },
    ],
    defaults: { horizontal: 0.063, vertical: 0.063, red: true, green: true, blue: true, alpha: true },
  },
  'linear-blur': {
    name: 'Linear Blur',
    params: [
      { id: 'angle', label: 'Angle', type: 'number', min: 0, max: 360, step: 0.1, digits: 1, unit: '°', cyclic: true, help: 'The blur\'s direction: 0 across, 90 up and down' },
      { id: 'amount', label: 'Amount', type: 'number', min: 0, max: 1, step: 0.001, digits: 3, help: 'How far it reaches along that direction, as a share of the picture\'s longer side' },
    ],
    defaults: { angle: 0, amount: 0.1 },
  },
  deform: {
    name: 'Deform (0.2.2)',
    params: [
      { id: 'amount', label: 'Amount', type: 'number', min: -1, max: 1, step: 0.001, digits: 3, help: 'How much of the deformation, and which way' },
      { id: 'centerImage', label: 'Center image', type: 'bool', help: 'Keep the picture\'s middle in the middle after deforming it' },
      { id: 'background', label: 'Background', type: 'color', help: 'Where the picture no longer reaches' },
      ...(['Left', 'Right', 'Top', 'Bottom'] as const).map((e): ParamDef => ({ id: `squeeze${e}`, label: `Squeeze ${e.toLowerCase()}`, type: 'number', min: -1, max: 1, step: 0.001, digits: 3, help: `The ${e.toLowerCase()} edge squeezed (above 0) or spread` })),
      { id: 'shearHorizontal', label: 'Shear horizontal', type: 'number', min: -1, max: 1, step: 0.001, digits: 3, help: 'The picture slanted across' },
      { id: 'shearVertical', label: 'Shear vertical', type: 'number', min: -1, max: 1, step: 0.001, digits: 3, help: 'The picture slanted up and down' },
      ...(['Left', 'Right', 'Top', 'Bottom'] as const).map((e): ParamDef => ({ id: `curve${e}`, label: `Curve ${e.toLowerCase()}`, type: 'number', min: -1, max: 1, step: 0.001, digits: 3, help: `The ${e.toLowerCase()} edge bent` })),
    ],
    defaults: {
      amount: 1, centerImage: false, background: [0, 0, 0, 0], squeezeLeft: 0, squeezeRight: 0, squeezeTop: 0, squeezeBottom: 0,
      shearHorizontal: 0, shearVertical: 0, curveLeft: 0, curveRight: 0, curveTop: 0, curveBottom: 0,
    },
  },
  ...INFO_024,
  ...INFO_025,
  ...INFO_026,
};

/**
 * Retired effects (0.2.5, 0.2.6): kinds whose processing was replaced by one with VEGAS's controls. They
 * render as they did in the projects that have them, and are not offered for new work.
 */
export const isRetired = (kind: string): boolean => RETIRED.has(kind) || Object.hasOwn(REVISED_026, kind);
/** The effect that replaced a retired one. */
export const currentKind = (kind: string): EffectKind => (REVISED_026[kind] ?? REVISED[kind] ?? kind) as EffectKind;

/**
 * A retired effect as its current version, on the user's request: same id, place and bypass.
 * An effect whose controls are the same keeps every setting and keyframe; the others get the
 * nearest values of the new controls at animation time `t`, without keyframes.
 */
export function upgradeEffect(fx: Effect, t: Ticks): Effect {
  const now = upgraded026(fx.kind, (fx.anim ? paramsAt(fx.params as Params, fx.anim, t) : fx.params) as Params);
  if (now) {
    const next = { ...createEffect(now.kind, now.keys ? (fx.params as Params) : now.params), id: fx.id, bypass: fx.bypass } as Effect;
    return now.keys && fx.anim ? ({ ...next, anim: fx.anim } as Effect) : next;
  }
  const up = upgradedParams(fx.kind, (fx.anim ? paramsAt(fx.params as Params, fx.anim, t) : fx.params) as Params);
  if (!up) return fx;
  const next = { ...createEffect(up.kind, up.params), id: fx.id, bypass: fx.bypass } as Effect;
  if (up.kind === 'deform-2') return { ...next, params: createEffect(up.kind, fx.params).params, ...(fx.anim ? { anim: fx.anim } : {}) } as Effect;
  return next;
}

export const isEffectKind = (k: unknown): k is EffectKind => typeof k === 'string' && Object.hasOwn(EFFECT_INFO, k);

/**
 * Definitions of a video effect or an audio track effect: chain editors and
 * the keyframe view handle both the same way (they share the parameter
 * machinery); the renderer and the mixer each read only their own kinds.
 */
/**
 * Parameter sets edited through the effect windows that are not effects (0.2.4: custom
 * compositors, as `compositor:<kind>`); their modules register them here.
 */
export const EXTRA_EFFECT_INFO: Record<string, EffectInfo> = {};

export function effectInfo(kind: string): EffectInfo {
  return (EFFECT_INFO as Record<string, EffectInfo>)[kind] ?? (AUDIO_EFFECT_INFO as Record<string, EffectInfo>)[kind] ?? EXTRA_EFFECT_INFO[kind];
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
/**
 * Format 7's vector parameters that format 8 keeps as separate numbers (each animated on its own
 * timing): Convolution Kernel's rows become nine weights, Spherize's size its width and height.
 * Their keys split exactly: the same times, curves and spans for each part.
 */
export const SPLIT_PARAMS: Partial<Record<EffectKind, Record<string, string[]>>> = {
  convolution: { row1: ['r1c1', 'r1c2', 'r1c3'], row2: ['r2c1', 'r2c2', 'r2c3'], row3: ['r3c1', 'r3c2', 'r3c3'] },
  spherize: { size: ['width', 'height'] },
};

export function splitVectorParams(kind: EffectKind, params: Record<string, unknown>, anim: Record<string, unknown> | undefined): { params: Record<string, unknown>; anim: Record<string, unknown> | undefined } {
  const split = SPLIT_PARAMS[kind];
  if (!split) return { params, anim };
  const p = { ...params };
  const a = anim ? { ...anim } : undefined;
  for (const [from, to] of Object.entries(split)) {
    const v = p[from];
    delete p[from];
    if (Array.isArray(v)) to.forEach((id, i) => { p[id] = v[i]; });
    const keys = a?.[from];
    if (!a || keys === undefined) continue;
    delete a[from];
    if (!Array.isArray(keys)) continue;
    to.forEach((id, i) => {
      a[id] = keys.map((k) => (k && typeof k === 'object' && Array.isArray((k as { value?: unknown }).value) ? { ...(k as object), value: ((k as { value: unknown[] }).value)[i] } : k));
    });
  }
  return { params: p, anim: a };
}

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

/**
 * What a moving effect goes by (0.2.6): the time since its event began, as VEGAS counts it (the
 * project's for Track and Output FX, the media's for Media FX), the time on the ruler and the
 * project's frame rate.
 */
export interface EffectClock { since: Ticks; ruler: Ticks; fps: number }

/**
 * The effect as it renders at animation time `t`: static parameters, no keys. Effects whose
 * picture changes by itself (0.2.4: TV Simulator's static and roll, Film Effects' grain and
 * jitter) also get the time in seconds (`time`), so each frame is always the same picture.
 */
export function effectAt(fx: Effect, t: Ticks, clock?: EffectClock): Effect {
  const timed = TIME_KINDS.includes(fx.kind) || TIME_KINDS_025.includes(fx.kind);
  if (CLOCK_KINDS.includes(fx.kind)) {
    const c = clock ?? { since: t, ruler: t, fps: 30 };
    const params = { ...((fx.anim ? effectParams(fx, t) : fx.params) as Params), time: c.since / TICKS_PER_SECOND, ruler: c.ruler / TICKS_PER_SECOND, fps: c.fps };
    return { id: fx.id, kind: fx.kind, bypass: fx.bypass, params } as unknown as Effect;
  }
  if (!fx.anim && !timed) return fx;
  const params = fx.anim ? effectParams(fx, t) : fx.params;
  return { id: fx.id, kind: fx.kind, bypass: fx.bypass, params: timed ? { ...params, time: t / TICKS_PER_SECOND } : params } as Effect;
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

/** Effects that read other pixels than their own (they need the whole picture: `applyImage`). */
export const SAMPLING_EFFECTS: readonly EffectKind[] = ['convolution', 'mirror', 'spherize', 'bump-map'];

/**
 * Runs a chain of per-pixel effects on one straight-alpha pixel at (px, py) of a w×h image;
 * bypassed effects are skipped. Effects that read other pixels are skipped here (`applyImage`).
 */
export function applyChain(rgba: RGBA, effects: readonly Effect[], px: number, py: number, w: number, h: number): RGBA {
  let c: RGB = [rgba[0], rgba[1], rgba[2]];
  let a = rgba[3];
  for (const e of effects) {
    if (e.bypass) continue;
    if (e.kind === 'hsl') c = applyHsl(c, e.params);
    else if (e.kind === 'invert') c = applyInvert(c, e.params);
    else if (e.kind === 'vignette') c = applyVignette(c, vignetteShare(px, py, w, h, e.params), e.params);
    else if (e.kind === 'color-curves') [c[0], c[1], c[2], a] = applyCurves([c[0], c[1], c[2], a], curveTables(e.params));
  }
  return [c[0], c[1], c[2], a];
}

// Color Curves.

/** Entries of each channel's lookup table (the GPU reads the same table). */
export const CURVE_TABLE = 1024;
const tableCache = new WeakMap<ColorCurvesParams, Float32Array>();
/** One channel's table by its curve: while one channel animates, the others are not worked out again. */
const channelCache = new WeakMap<readonly number[], Float32Array>();

/** The four channels' tables, interleaved RGBA (entry i is input i / (CURVE_TABLE − 1)), clamped to 0..1. */
export function curveTables(p: ColorCurvesParams): Float32Array {
  let t = tableCache.get(p);
  if (t) return t;
  t = new Float32Array(CURVE_TABLE * 4);
  (['red', 'green', 'blue', 'alpha'] as const).forEach((ch, c) => {
    let one = channelCache.get(p[ch]);
    if (!one) { one = curveTable(curvePoints(p[ch], 6), true, 0, 1, CURVE_TABLE); channelCache.set(p[ch], one); }
    for (let i = 0; i < CURVE_TABLE; i++) t![i * 4 + c] = clamp01(one[i]);
  });
  tableCache.set(p, t);
  return t;
}

/** A channel value through its table, linearly between entries (as the shader does). */
export function lookup(t: Float32Array, c: number, v: number): number {
  const f = clamp01(v) * (CURVE_TABLE - 1);
  const i = Math.min(CURVE_TABLE - 2, Math.floor(f));
  const k = f - i;
  return t[i * 4 + c] + (t[(i + 1) * 4 + c] - t[i * 4 + c]) * k;
}

export function applyCurves(c: RGBA, t: Float32Array): RGBA {
  return [lookup(t, 0, c[0]), lookup(t, 1, c[1]), lookup(t, 2, c[2]), lookup(t, 3, c[3])];
}

/** Whether every curve is the diagonal (the effect changes nothing). */
export function curvesIdentity(p: ColorCurvesParams): boolean {
  const t = curveTables(p);
  for (let i = 0; i < CURVE_TABLE; i += 31) for (let c = 0; c < 4; c++) if (Math.abs(t[i * 4 + c] - i / (CURVE_TABLE - 1)) > 1e-4) return false;
  return true;
}

// Convolution Kernel.

/** The outer ring of a 3×3 matrix clockwise from the top left, as row-major indices. */
const RING = [0, 1, 2, 5, 8, 7, 6, 3];

/** The nine weights (row-major) after rotation and scaling or normalization, plus the offset. */
export function convolutionWeights(p: ConvolutionParams): { w: number[]; offset: number } {
  const base = KERNEL_IDS.map((id) => p[id]);
  const w = base.slice();
  // Each 45° moves the ring one place clockwise; between, the weights are interpolated.
  const shift = (((p.rotation / 45) % 8) + 8) % 8;
  for (let j = 0; j < 8; j++) {
    const from = (((j - shift) % 8) + 8) % 8;
    const a = Math.floor(from);
    const f = from - a;
    w[RING[j]] = base[RING[a]] * (1 - f) + base[RING[(a + 1) % 8]] * f;
  }
  const sum = w.reduce((s, x) => s + x, 0);
  const k = p.normalize ? (Math.abs(sum) > 1e-6 ? 1 / sum : 1) : p.scale;
  return { w: w.map((x) => x * k), offset: p.offset };
}

// Mirror and Spherize: where each output pixel reads.

/** The mirror line's normal in picture pixels (y down), pointing to the side that is kept. */
export function mirrorNormal(angle: number): [number, number] {
  const r = (angle * Math.PI) / 180;
  return [-Math.sin(r), -Math.cos(r)];
}

/** The position pixel (x, y) of a w×h picture reads (null: past the picture, the background shows). */
export function mirrorSource(x: number, y: number, w: number, h: number, p: MirrorParams): [number, number] | null {
  const [nx, ny] = mirrorNormal(p.angle);
  const cx = p.center[0] * w;
  const cy = p.center[1] * h;
  const d = (x - cx) * nx + (y - cy) * ny;
  if (d >= 0) return [x, y];
  const sx = x - 2 * d * nx;
  const sy = y - 2 * d * ny;
  return sx < 0 || sy < 0 || sx > w || sy > h ? null : [sx, sy];
}

/** The ellipse's radii in pixels. */
export function spherizeRadii(w: number, h: number, p: SpherizeParams): [number, number] {
  return [Math.max(1e-6, (p.width * w) / 2), Math.max(1e-6, ((p.proportional ? p.width : p.height) * h) / 2)];
}

/**
 * The position pixel (x, y) reads: inside the ellipse its distance from the center (as a share
 * ρ of the ellipse) is remapped — toward (2/π)·asin ρ for a bulge, sin(πρ/2) for a pinch,
 * mixed by the amount — so the middle is magnified or shrunk and the edge stays put.
 */
export function spherizeSource(x: number, y: number, w: number, h: number, p: SpherizeParams): [number, number] {
  const [rx, ry] = spherizeRadii(w, h, p);
  const cx = p.center[0] * w;
  const cy = p.center[1] * h;
  const dx = (x - cx) / rx;
  const dy = (y - cy) / ry;
  const rho = Math.hypot(dx, dy);
  if (rho >= 1 || rho < 1e-9) return [x, y];
  const a = Math.max(-1, Math.min(1, p.amount));
  const target = a >= 0 ? (2 / Math.PI) * Math.asin(rho) : Math.sin((Math.PI / 2) * rho);
  const k = (rho + (target - rho) * Math.abs(a)) / rho;
  return [cx + dx * k * rx, cy + dy * k * ry];
}

// Whole-picture reference (tests): premultiplied RGBA in 0..1, sampled like the GPU.

export interface Picture { w: number; h: number; px: Float64Array }

/** Bilinear sample at (x, y) in pixels (centers at +0.5), edges clamped: premultiplied RGBA. */
export function sampleImage(img: Picture, x: number, y: number): RGBA {
  const u = Math.min(img.w - 0.5, Math.max(0.5, x)) - 0.5;
  const v = Math.min(img.h - 0.5, Math.max(0.5, y)) - 0.5;
  const x0 = Math.floor(u);
  const y0 = Math.floor(v);
  const fx = u - x0;
  const fy = v - y0;
  const x1 = Math.min(img.w - 1, x0 + 1);
  const y1 = Math.min(img.h - 1, y0 + 1);
  const out: RGBA = [0, 0, 0, 0];
  for (let c = 0; c < 4; c++) {
    const g = (xx: number, yy: number) => img.px[(yy * img.w + xx) * 4 + c];
    out[c] = (g(x0, y0) * (1 - fx) + g(x1, y0) * fx) * (1 - fy) + (g(x0, y1) * (1 - fx) + g(x1, y1) * fx) * fy;
  }
  return out;
}

const straight = (c: RGBA): RGBA => (c[3] > 1e-6 ? [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]] : [0, 0, 0, 0]);
const CHANNEL_INDEX: Record<string, number> = { red: 0, green: 1, blue: 2, alpha: 3 };

/** Bump Map's light at pixel (x, y): what multiplies the color and the white added (before intensity). */
export function bumpLight(heightAt: (x: number, y: number) => number, x: number, y: number, w: number, h: number, p: BumpMapParams): { diffuse: number; specular: number } {
  const gx = (heightAt(x + 1, y) - heightAt(x - 1, y)) / 2;
  const gy = (heightAt(x, y + 1) - heightAt(x, y - 1)) / 2;
  const k = 8 * p.height;
  // The surface normal in picture space with y up.
  let n: [number, number, number] = [-gx * k, gy * k, 1];
  const nl = Math.hypot(...n);
  n = [n[0] / nl, n[1] / nl, n[2] / nl];
  const half = Math.max(w, h) / 2;
  const P: [number, number, number] = [(x - w / 2) / half, -(y - h / 2) / half, 0];
  const S = p.source;
  let L: [number, number, number];
  let spot = 1;
  if (p.light === 'directional') L = [S[0], S[1], S[2]];
  else {
    L = [S[0] - P[0], S[1] - P[1], S[2] - P[2]];
    if (p.light === 'spotlight') {
      const axis = [p.destination[0] - S[0], p.destination[1] - S[1], -S[2]];
      const al = Math.hypot(...axis) || 1;
      const ll = Math.hypot(...L) || 1;
      const cosA = -(L[0] * axis[0] + L[1] * axis[1] + L[2] * axis[2]) / (al * ll);
      const cone = Math.cos(p.focus * Math.PI / 4);
      spot = Math.min(1, Math.max(0, (cosA - cone) / Math.max(1e-5, 1 - cone)));
    }
  }
  const ll = Math.hypot(...L) || 1;
  L = [L[0] / ll, L[1] / ll, L[2] / ll];
  const diffuse = Math.max(0, n[0] * L[0] + n[1] * L[1] + n[2] * L[2]) * spot;
  const H = [L[0], L[1], L[2] + 1];
  const hl = Math.hypot(...H) || 1;
  const nh = Math.max(0, (n[0] * H[0] + n[1] * H[1] + n[2] * H[2]) / hl);
  const specular = p.shininess * Math.pow(nh, 2 + 98 * p.shininess) * spot;
  return { diffuse, specular };
}

// Gaussian Blur and Linear Blur (0.2.2).

/**
 * A blur's standard deviation in pixels for a reach of `r` pixels: where the
 * Gaussian falls to 1/255 of its middle, at least 0.6 (VEGAS's relation as
 * BananaV's measurements describe it; not yet compared with VEGAS here).
 */
export function blurSigma(r: number): number {
  return Math.max(0.6, (Math.abs(r) + 1.5) / Math.sqrt(2 * Math.log(255)));
}

/** Gaussian Blur's standard deviations across and down, in the pixels of a w×h picture (null: changes nothing). */
export function gaussianSigmas(p: GaussianBlurParams, w: number, h: number): [number, number] | null {
  if ((p.horizontal <= 0 && p.vertical <= 0) || !(p.red || p.green || p.blue || p.alpha)) return null;
  const longer = Math.max(w, h);
  return [blurSigma(p.horizontal * longer), blurSigma(p.vertical * longer)];
}

/** Linear Blur's direction (y down) and standard deviation in the pixels of a w×h picture (null: changes nothing). */
export function linearBlurLine(p: LinearBlurParams, w: number, h: number): { dir: [number, number]; sigma: number } | null {
  if (p.amount <= 0) return null;
  const a = (p.angle * Math.PI) / 180;
  return { dir: [Math.cos(a), Math.sin(a)], sigma: blurSigma(p.amount * Math.max(w, h)) };
}

/**
 * One pass of the shared blur (the BLUR shader's taps): pairs of pixels at
 * their weighted middle, ±3σ along `dir`, edge pixels held beyond the picture.
 */
export function blurPass(img: Picture, dir: [number, number], sigma: number): Picture {
  const { w, h } = img;
  const out = new Float64Array(w * h * 4);
  const r = Math.ceil(3 * sigma);
  const pairs = Math.ceil(r / 2);
  const step = Math.max(1, pairs / 256);
  const k = -0.5 / (sigma * sigma);
  const at = (x: number, y: number) => sampleImage(img, Math.min(w - 0.5, Math.max(0.5, x)), Math.min(h - 0.5, Math.max(0.5, y)));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = x + 0.5;
    const py = y + 0.5;
    const acc = [...at(px, py)];
    let total = 1;
    if (sigma >= 0.05) {
      for (let i = 0; i < 256 && i < pairs / step; i++) {
        const d0 = 2 * i * step + 1;
        const d1 = d0 + 1;
        const w0 = Math.exp(k * d0 * d0);
        const w1 = Math.exp(k * d1 * d1);
        const wt = (w0 + w1) * step;
        const d = (d0 * w0 + d1 * w1) / (w0 + w1);
        const a = at(px + dir[0] * d, py + dir[1] * d);
        const b = at(px - dir[0] * d, py - dir[1] * d);
        for (let c = 0; c < 4; c++) acc[c] += (a[c] + b[c]) * wt;
        total += 2 * wt;
      }
    }
    out.set(acc.map((v) => v / total), (y * w + x) * 4);
  }
  return { w, h, px: out };
}

// Deform (0.2.2).

/**
 * Deform's map from an output pixel back to the picture pixel it shows, in
 * a w×h picture (null: no picture there; the background shows). The
 * deformation, as VEGAS's is described (BananaV's notes): the top and bottom
 * curves bend the rows (each edge by amount × curve × half the height at the
 * middle, nothing at the corners), the left and right ones the columns; the
 * left and right squeezes scale the height from one side to the other, the
 * top and bottom ones the width; then the shears slant it. Rendering undoes
 * these in reverse order; the shears are undone from the slanted place, as
 * VEGAS undoes them. Center image moves the deformed middle to the middle.
 */
export function deformSource(x: number, y: number, w: number, h: number, p: DeformParams): [number, number] | null {
  const a = p.amount;
  if (a === 0) return [x, y];
  const hw = w / 2;
  const hh = h / 2;
  const kx = h > 1 ? (w * p.shearHorizontal * a) / (h - 1) : 0;
  const ky = w > 1 ? (h * p.shearVertical * a) / (w - 1) : 0;
  const st = (1 - a * p.squeezeTop) * hw;
  const sb = (1 - a * p.squeezeBottom) * hw;
  const sl = (1 - a * p.squeezeLeft) * hh;
  const sr = (1 - a * p.squeezeRight) * hh;
  const top = a * p.curveTop * hh;
  const bottom = a * p.curveBottom * hh;
  const left = -a * p.curveLeft * hw;
  const right = -a * p.curveRight * hw;
  if (p.centerImage) {
    // Where the middle goes, forward through the same steps.
    let [mx, my] = [hw, hh];
    my = (h - bottom + top) * (my / h) - top;
    const b = ((my - hh) * (my - hh)) / (hh * hh);
    const lm = b * left - left;
    mx = (b * right - right + w - lm) * (mx / w) + lm;
    my = ((mx * ((sr - sl) / w) + sl) * (my - hh)) / hh + hh;
    mx = ((my * ((sb - st) / h) + st) * (mx - hw)) / hw + hw;
    mx += my * kx;
    my += mx * ky;
    x -= hw - mx;
    y -= hh - my;
  }
  // Shears, undone from the slanted place.
  const t = x * ky;
  x -= y * kx;
  y -= t;
  // Squeeze top/bottom: the half width at this row.
  const across = y * ((sb - st) / h) + st;
  if (across === 0) return null;
  x = ((x - hw) * hw) / across + hw;
  // Squeeze left/right: the half height at this column.
  const up = x * ((sr - sl) / w) + sl;
  if (up === 0) return null;
  y = ((y - hh) * hh) / up + hh;
  // Curves of the left and right edges (columns), then of the top and bottom (rows).
  const v = ((y - hh) * (y - hh)) / (hh * hh);
  const l = v * left - left;
  const r = v * right - right + w;
  if (r === l) return null;
  x = ((x - l) / (r - l)) * w;
  const u = ((x - hw) * (x - hw)) / (hw * hw);
  const tt = u * top - top;
  const bb = u * bottom - bottom + h;
  if (bb === tt) return null;
  y = ((y - tt) / (bb - tt)) * h;
  return x < 0 || y < 0 || x > w || y > h ? null : [x, y];
}

/** One effect on a whole picture (premultiplied in and out): the CPU reference of the GPU's passes. */
export function applyImage(img: Picture, fx: Effect): Picture {
  const { w, h } = img;
  const out = new Float64Array(w * h * 4);
  const put = (x: number, y: number, c: RGBA) => out.set(c, (y * w + x) * 4);
  const own = (x: number, y: number): RGBA => [...img.px.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)] as RGBA;
  if (!fx.bypass && fx.kind === 'gaussian-blur') {
    const s = gaussianSigmas(fx.params, w, h);
    if (!s) return { w, h, px: img.px.slice() };
    const blurred = blurPass(blurPass(img, [1, 0], s[0]), [0, 1], s[1]);
    const keep = [fx.params.red, fx.params.green, fx.params.blue, fx.params.alpha];
    for (let i = 0; i < w * h * 4; i++) out[i] = keep[i % 4] ? blurred.px[i] : img.px[i];
    return { w, h, px: out };
  }
  if (!fx.bypass && isKind024(fx.kind)) return apply024(img, fx.kind, fx.params as Params);
  if (!fx.bypass && isKind025(fx.kind)) return apply025(img, fx.kind, fx.params as Params);
  if (!fx.bypass && isKind026(fx.kind)) return apply026(img, fx.kind, fx.params as Params);
  if (!fx.bypass && fx.kind === 'linear-blur') {
    const line = linearBlurLine(fx.params, w, h);
    return line ? blurPass(img, line.dir, line.sigma) : { w, h, px: img.px.slice() };
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const px = x + 0.5;
    const py = y + 0.5;
    if (fx.bypass) { put(x, y, own(x, y)); continue; }
    if (fx.kind === 'deform') {
      const s = deformSource(px, py, w, h, fx.params);
      const b = fx.params.background;
      put(x, y, s ? sampleImage(img, s[0], s[1]) : [b[0] * b[3], b[1] * b[3], b[2] * b[3], b[3]]);
    } else if (fx.kind === 'mirror') {
      const s = mirrorSource(px, py, w, h, fx.params);
      const b = fx.params.background;
      put(x, y, s ? sampleImage(img, s[0], s[1]) : [b[0] * b[3], b[1] * b[3], b[2] * b[3], b[3]]);
    } else if (fx.kind === 'spherize') {
      const s = spherizeSource(px, py, w, h, fx.params);
      put(x, y, s[0] === px && s[1] === py ? own(x, y) : sampleImage(img, s[0], s[1]));
    } else if (fx.kind === 'convolution') {
      const { w: k, offset } = convolutionWeights(fx.params);
      const c = own(x, y);
      if (c[3] <= 0) { put(x, y, [0, 0, 0, 0]); continue; }
      const sum = [0, 0, 0];
      for (let j = 0; j < 9; j++) {
        if (!k[j]) continue;
        const s = straight(sampleImage(img, px + (j % 3) - 1, py + Math.floor(j / 3) - 1));
        for (let ch = 0; ch < 3; ch++) sum[ch] += s[ch] * k[j];
      }
      put(x, y, [clamp01(sum[0] + offset) * c[3], clamp01(sum[1] + offset) * c[3], clamp01(sum[2] + offset) * c[3], c[3]]);
    } else if (fx.kind === 'bump-map') {
      const c = straight(own(x, y));
      if (c[3] <= 0) { put(x, y, [0, 0, 0, 0]); continue; }
      const ch = CHANNEL_INDEX[fx.params.channel] ?? 1;
      const high = fx.params.whiteIsHigh;
      const heightAt = (sx: number, sy: number) => { const v = straight(sampleImage(img, sx, sy))[ch]; return high ? v : 1 - v; };
      const { diffuse, specular } = bumpLight(heightAt, px, py, w, h, fx.params);
      const k = fx.params.ambience + 4 * fx.params.intensity * diffuse;
      const add = 4 * fx.params.intensity * specular;
      put(x, y, [clamp01(c[0] * k + add) * c[3], clamp01(c[1] * k + add) * c[3], clamp01(c[2] * k + add) * c[3], c[3]]);
    } else {
      const c = straight(own(x, y));
      const r = applyChain(c, [fx], px, py, w, h);
      put(x, y, [r[0] * r[3], r[1] * r[3], r[2] * r[3], r[3]]);
    }
  }
  return { w, h, px: out };
}
