/**
 * Custom compositors (0.2.4): VEGAS's Custom compositing mode, a two-input
 * plug-in in place of a track's compositing mode. SandBox has three:
 * Displacement Map, Height Map and Bump Map.
 *
 * Inputs (VEGAS manual, compositing; BananaV's description of VEGAS's
 * compositors, used for facts only): the track's picture — after its Track
 * FX and Track Motion — is the **map**; what is below it is the **source**
 * that the map guides: for a track, the picture accumulated below it (inside
 * its parent's group when it is a child); for a compositing parent, its
 * children's group. The result replaces the source. "Flip input surfaces"
 * swaps the two: the track's picture is drawn as what is below guides it.
 * Where the map is fully transparent it guides nothing (no move, flat), so a
 * track without an event at a time leaves what is below as it is.
 *
 * SandBox's own decisions (documented, not compared with VEGAS renders):
 * - The track's Level mixes the result with what is below (100 %: the
 *   result; 0 %: what is below, unchanged), with or without Flip.
 * - Bypass: the track composites by its built-in mode (Source Alpha unless set).
 * - The map's values are straight colors where it has any alpha; with "Alpha
 *   channel scales RGB channels" they are pulled toward neutral by its alpha
 *   (Displacement Map: toward 128/255 gray; Height Map: toward zero height).
 * - Sampling is bilinear between pixel centres; outside the frame the
 *   source is transparent or (Wrap pixels around) tiled.
 * - Height Map smooths heights with a Gaussian of the variance of VEGAS's
 *   four box passes (radius: Smoothness 720ths of the frame's longer side,
 *   per BananaV's description), not with the box passes themselves.
 * - VEGAS's 8-bit map arithmetic and its neighbour averaging of map values
 *   (as BananaV describes them) are not reproduced: SandBox reads the map
 *   at each pixel.
 *
 * Units are frame (project) pixels, y down; the renderer works at its render
 * scale in the same frame units. `compositePicture` is the CPU reference of
 * the CUSTOM_COMPOSITE shader (`render/shaders.ts`), compared pixel by pixel
 * in `tests/browser/effects.html`.
 */

import { EFFECT_INFO, EXTRA_EFFECT_INFO, bumpLight, type BumpMapParams, type Picture, type RGBA } from './effects.ts';
import { animatable, paramsAt, sanitizeParams, sanitizeValue, type Channels, type ParamDef, type Params } from './params.ts';
import type { Ticks } from './time.ts';

export const COMPOSITOR_KINDS = ['displacement-map', 'height-map', 'bump-map'] as const;
export type CompositorKind = (typeof COMPOSITOR_KINDS)[number];

/** A track's custom compositor: the Custom compositing mode with its plug-in, animated in project time. */
export interface TrackCompositor {
  id: string;
  kind: CompositorKind;
  bypass: boolean;
  params: Params;
  anim?: Channels;
}

export interface CompositorInfo {
  name: string;
  description: string;
  params: ParamDef[];
  defaults: Params;
}

const pct = (id: string, label: string, help: string): ParamDef => ({ id, label, type: 'number', min: 0, max: 1, step: 0.001, digits: 1, unit: '%', scale: 100, help });
const EDGE: ParamDef = { id: 'edge', label: 'Edge pixel handling', type: 'choice', options: [{ value: 'transparent', label: 'Transparent background' }, { value: 'wrap', label: 'Wrap pixels around' }], help: 'What shows where pixels would come from outside the frame: nothing, or the picture tiled' };
const FLIP: ParamDef = { id: 'flip', label: 'Flip input surfaces', type: 'bool', help: 'Swaps the two inputs: the track\'s picture is drawn as what is below it guides it' };
const RGB_CHOICE = [{ value: 'red', label: 'Red' }, { value: 'green', label: 'Green' }, { value: 'blue', label: 'Blue' }];

export const COMPOSITOR_INFO: Record<CompositorKind, CompositorInfo> = {
  'displacement-map': {
    name: 'Displacement Map',
    description: 'Moves the pixels of what is below by the track\'s picture: one of its channels moves them across, another up or down; middle gray (128) leaves them.',
    params: [
      pct('scaleH', 'Horizontal scale', 'How far pixels move across at full brightness: 100 % is the frame\'s width'),
      pct('scaleV', 'Vertical scale', 'How far pixels move up or down at full brightness: 100 % is the frame\'s height'),
      EDGE,
      { id: 'xChannel', label: 'X axis channel', type: 'choice', options: RGB_CHOICE, help: 'The map\'s channel that moves pixels across: brighter than 128 brings them from the right, darker from the left' },
      { id: 'xInvert', label: 'X axis invert', type: 'bool', help: 'Moves pixels across the other way' },
      { id: 'yChannel', label: 'Y axis channel', type: 'choice', options: RGB_CHOICE, help: 'The map\'s channel that moves pixels up or down: brighter than 128 brings them from below, darker from above' },
      { id: 'yInvert', label: 'Y axis invert', type: 'bool', help: 'Moves pixels up or down the other way' },
      { id: 'alphaScales', label: 'Alpha channel scales RGB channels', type: 'bool', help: 'Where the map is see-through, pixels move less' },
      FLIP,
    ],
    defaults: { scaleH: 0.1, scaleV: 0.1, edge: 'transparent', xChannel: 'red', xInvert: false, yChannel: 'green', yInvert: false, alphaScales: false, flip: false },
  },
  'height-map': {
    name: 'Height Map',
    description: 'Bends what is below as if seen through water whose surface the track\'s picture shapes: lighter is higher, and the slopes move the pixels, more where the surface is deeper.',
    params: [
      pct('amplitude', 'Amplitude', 'How high the map\'s brightest parts stand: 100 % is the frame\'s longer side'),
      pct('elevation', 'Elevation', 'How deep below the surface the picture lies: deeper bends it more'),
      pct('heightScale', 'Height scale', 'How much the surface\'s own height adds to the depth'),
      EDGE,
      { id: 'channel', label: 'Source channel', type: 'choice', options: [{ value: 'intensity', label: 'Intensity' }, ...RGB_CHOICE], help: 'The map\'s channel the heights come from: Intensity averages red, green and blue' },
      { id: 'smoothness', label: 'Smoothness', type: 'number', min: 1, max: 31, step: 1, digits: 0, help: 'How much the surface is smoothed (each step is 1/720 of the frame\'s longer side)' },
      { id: 'invert', label: 'Invert data source', type: 'bool', help: 'Low parts high and high parts low' },
      { id: 'alphaScales', label: 'Alpha channel scales RGB channels', type: 'bool', help: 'Where the map is see-through, it is lower' },
      FLIP,
    ],
    defaults: { amplitude: 0.1, elevation: 0.1, heightScale: 1, edge: 'transparent', channel: 'intensity', smoothness: 14, invert: false, alphaScales: false, flip: false },
  },
  'bump-map': {
    name: 'Bump Map',
    description: 'Lights what is below by the bumps of the track\'s picture: Bump Map\'s lighting (the Video FX) with the bumps read from the other input.',
    params: [...EFFECT_INFO['bump-map'].params, FLIP],
    defaults: { ...EFFECT_INFO['bump-map'].defaults, flip: false },
  },
};

/** Compositors in the component catalog and the effect windows: `compositor:<kind>` (ids distinct from Video FX: Bump Map is both). */
export const COMPOSITOR_PREFIX = 'compositor:';
export const compositorComponentId = (kind: CompositorKind): string => `${COMPOSITOR_PREFIX}${kind}`;
export function compositorKindOf(id: string): CompositorKind | null {
  const k = id.startsWith(COMPOSITOR_PREFIX) ? id.slice(COMPOSITOR_PREFIX.length) : '';
  return isCompositorKind(k) ? k : null;
}
for (const k of COMPOSITOR_KINDS) EXTRA_EFFECT_INFO[compositorComponentId(k)] = COMPOSITOR_INFO[k];

export const isCompositorKind = (v: unknown): v is CompositorKind => typeof v === 'string' && (COMPOSITOR_KINDS as readonly string[]).includes(v);

export function sanitizeCompositorParams(kind: CompositorKind, input: unknown): Params {
  const info = COMPOSITOR_INFO[kind];
  return sanitizeParams(info.params, info.defaults, input);
}

export function sanitizeCompositorChannels(kind: CompositorKind, anim: Channels): Channels | undefined {
  const info = COMPOSITOR_INFO[kind];
  const out: Channels = {};
  for (const d of info.params) {
    const keys = anim[d.id];
    if (!keys?.length || !animatable(d)) continue;
    out[d.id] = keys.map((k) => ({ ...k, value: sanitizeValue(d, k.value, structuredClone(info.defaults[d.id])) }));
  }
  return Object.keys(out).length ? out : undefined;
}

export function createCompositor(kind: CompositorKind, id: string, params: Params = {}): TrackCompositor {
  return { id, kind, bypass: false, params: sanitizeCompositorParams(kind, { ...COMPOSITOR_INFO[kind].defaults, ...params }) };
}

/** The compositor's parameters at project time `t`. */
export const compositorParams = (c: TrackCompositor, t: Ticks): Params => paramsAt(c.params, c.anim, t);

// The reference.

const MID = 128 / 255;
const CH: Record<string, number> = { red: 0, green: 1, blue: 2, alpha: 3 };

/** The shader's packed numbers for a compositor at render size, shared by the reference. */
export interface CompositorNumbers {
  kind: 0 | 1 | 2;
  /** Displacement: reach across and down in frame pixels (signed by invert; brighter moves toward +x / +y source), channels, alpha scales. */
  a: [number, number, number, number];
  /** Displacement: y channel, alpha scales, wrap, flip | Height: channel (0 intensity, 1–3 rgb), invert, alpha scales, wrap | Bump: (lighting in `bump`). */
  b: [number, number, number, number];
  /** Height: amplitude in frame pixels, depth (elevation) in frame pixels, height scale, smoothing sigma in frame pixels. */
  c: [number, number, number, number];
  flip: boolean;
  wrap: boolean;
  bump?: BumpMapParams;
}

/** Height Map's Gaussian: the variance of four box passes of radius Smoothness/720 of the longer side (at least 1 pixel). */
export function heightSigma(smoothness: number, frame: [number, number]): number {
  const r = Math.max(1, Math.round((smoothness / 720) * Math.max(frame[0], frame[1])));
  const n = 2 * r + 1;
  return Math.sqrt((4 * (n * n - 1)) / 12);
}

export function compositorNumbers(kind: CompositorKind, q: Params, frame: [number, number]): CompositorNumbers {
  const [w, h] = frame;
  const wrap = q.edge === 'wrap';
  const flip = q.flip === true;
  if (kind === 'displacement-map') {
    const sx = Number(q.scaleH) * w * (q.xInvert ? -1 : 1);
    const sy = Number(q.scaleV) * h * (q.yInvert ? -1 : 1);
    return { kind: 0, a: [sx, sy, CH[String(q.xChannel)] ?? 0, CH[String(q.yChannel)] ?? 1], b: [q.alphaScales ? 1 : 0, wrap ? 1 : 0, 0, 0], c: [0, 0, 0, 0], flip, wrap };
  }
  if (kind === 'height-map') {
    const L = Math.max(w, h);
    const ch = q.channel === 'red' ? 1 : q.channel === 'green' ? 2 : q.channel === 'blue' ? 3 : 0;
    return { kind: 1, a: [0, 0, 0, 0], b: [ch, q.invert ? 1 : 0, q.alphaScales ? 1 : 0, wrap ? 1 : 0], c: [Number(q.amplitude) * L, Number(q.elevation) * L, Number(q.heightScale), heightSigma(Number(q.smoothness), frame)], flip, wrap };
  }
  return { kind: 2, a: [0, 0, 0, 0], b: [0, 0, 0, 0], c: [0, 0, 0, 0], flip, wrap: false, bump: q as unknown as BumpMapParams };
}

const straight = (c: RGBA): RGBA => (c[3] > 1e-6 ? [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]] : [0, 0, 0, 0]);

function texel(img: Picture, i: number, j: number, wrap: boolean): RGBA {
  if (wrap) {
    i = ((i % img.w) + img.w) % img.w;
    j = ((j % img.h) + img.h) % img.h;
  } else if (i < 0 || j < 0 || i >= img.w || j >= img.h) return [0, 0, 0, 0];
  const o = (j * img.w + i) * 4;
  return [img.px[o], img.px[o + 1], img.px[o + 2], img.px[o + 3]];
}

/** `img` between its pixel centres at frame point (x, y): transparent outside, or tiled. */
export function sampleEdge(img: Picture, x: number, y: number, wrap: boolean): RGBA {
  const fx = x - 0.5;
  const fy = y - 0.5;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const u = fx - i;
  const v = fy - j;
  const a = texel(img, i, j, wrap), b = texel(img, i + 1, j, wrap), c = texel(img, i, j + 1, wrap), d = texel(img, i + 1, j + 1, wrap);
  const out: RGBA = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) out[k] = (a[k] * (1 - u) + b[k] * u) * (1 - v) + (c[k] * (1 - u) + d[k] * u) * v;
  return out;
}

/** Edges held: the reference of the shader's clamped reads (heights, bumps). */
function clampedTexel(img: Picture, i: number, j: number): RGBA {
  return texel(img, Math.min(img.w - 1, Math.max(0, i)), Math.min(img.h - 1, Math.max(0, j)), false);
}
function sampleClamped(img: Picture, x: number, y: number): RGBA {
  const fx = Math.min(img.w - 0.5, Math.max(0.5, x)) - 0.5;
  const fy = Math.min(img.h - 0.5, Math.max(0.5, y)) - 0.5;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const u = fx - i;
  const v = fy - j;
  const a = clampedTexel(img, i, j), b = clampedTexel(img, i + 1, j), c = clampedTexel(img, i, j + 1), d = clampedTexel(img, i + 1, j + 1);
  const out: RGBA = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) out[k] = (a[k] * (1 - u) + b[k] * u) * (1 - v) + (c[k] * (1 - u) + d[k] * u) * v;
  return out;
}

/** Displacement Map's move along one channel at a map pixel: −1 … 127/128 of the reach, 0 at 128 gray. */
export function displacementValue(m: RGBA, ch: number, alphaScales: boolean): number {
  if (m[3] <= 0) return 0;
  const s = m[ch] / m[3];
  const v = alphaScales ? MID + (s - MID) * m[3] : s;
  return (255 * v - 128) / 128;
}

/** Height Map's unsmoothed height (0..1) of a map pixel. */
export function heightValue(m: RGBA, n: CompositorNumbers): number {
  const ch = n.b[0];
  const sum = ch === 0 ? (m[0] + m[1] + m[2]) / 3 : m[ch - 1];
  let v = n.b[2] ? sum : m[3] > 1e-6 ? sum / m[3] : 0;
  v = Math.min(1, Math.max(0, v));
  return n.b[1] ? 1 - v : v;
}

/** The Gaussian taps the shader takes (offsets in render pixels): every `step` pixels out to 3σ, at most 128 a side. */
export function heightTaps(sigma: number): { n: number; step: number } {
  const reach = Math.ceil(3 * sigma);
  const step = Math.max(1, Math.ceil(reach / 128));
  return { n: Math.floor(reach / step), step };
}

/** One smoothing pass of a height plane (w×h, render pixels) along x (`dx` 1) or y, edges held. */
export function smoothPass(plane: Float64Array, w: number, h: number, sigma: number, alongX: boolean): Float64Array {
  const out = new Float64Array(plane.length);
  const { n, step } = heightTaps(sigma);
  const k = -0.5 / (sigma * sigma);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let acc = 0;
    let total = 0;
    for (let i = -n; i <= n; i++) {
      const d = i * step;
      const wt = Math.exp(k * d * d);
      const xx = alongX ? Math.min(w - 1, Math.max(0, x + d)) : x;
      const yy = alongX ? y : Math.min(h - 1, Math.max(0, y + d));
      acc += plane[yy * w + xx] * wt;
      total += wt;
    }
    out[y * w + x] = acc / total;
  }
  return out;
}

/** The smoothed height plane (0..1) of `map` at render scale `scale` (pixels of `map`). */
export function heightPlane(map: Picture, n: CompositorNumbers, scale: number): Picture {
  let plane: Float64Array = new Float64Array(map.w * map.h);
  for (let i = 0; i < plane.length; i++) plane[i] = heightValue([map.px[i * 4], map.px[i * 4 + 1], map.px[i * 4 + 2], map.px[i * 4 + 3]], n);
  const sigma = n.c[3] * scale;
  plane = smoothPass(plane, map.w, map.h, sigma, true);
  plane = smoothPass(plane, map.w, map.h, sigma, false);
  const px = new Float64Array(map.w * map.h * 4);
  for (let i = 0; i < plane.length; i++) { px[i * 4] = plane[i]; px[i * 4 + 3] = 1; }
  return { w: map.w, h: map.h, px };
}

/**
 * The compositor's result at frame point (x, y) of a w×h frame (pictures at
 * scale 1, frame pixels): `source` guided by `map`. `heights` is Height
 * Map's smoothed plane (`heightPlane`).
 */
export function compositorPixel(n: CompositorNumbers, source: Picture, map: Picture, x: number, y: number, w: number, h: number, heights?: Picture): RGBA {
  const own = sampleEdge(source, x, y, false);
  let out: RGBA;
  if (n.kind === 0) {
    const m = sampleClamped(map, x, y);
    const dx = displacementValue(m, n.a[2], n.b[0] > 0) * n.a[0];
    const dy = displacementValue(m, n.a[3], n.b[0] > 0) * n.a[1];
    out = sampleEdge(source, x + dx, y + dy, n.wrap);
  } else if (n.kind === 1) {
    const H = (sx: number, sy: number) => sampleClamped(heights!, sx, sy)[0] * n.c[0];
    const depth = H(x, y) * n.c[2] + n.c[1];
    const gx = (H(x + 1, y) - H(x - 1, y)) / 2;
    const gy = (H(x, y + 1) - H(x, y - 1)) / 2;
    out = depth > 0 ? sampleEdge(source, x + gx * depth, y + gy * depth, n.wrap) : own;
  } else {
    const p = n.bump!;
    const c = straight(own);
    if (c[3] <= 0) out = [0, 0, 0, 0];
    else {
      const ch = CH[p.channel] ?? 1;
      const heightAt = (sx: number, sy: number) => { const v = straight(sampleClamped(map, sx, sy))[ch]; return p.whiteIsHigh ? v : 1 - v; };
      const { diffuse, specular } = bumpLight(heightAt, x, y, w, h, p);
      const k = p.ambience + 4 * p.intensity * diffuse;
      const add = 4 * p.intensity * specular;
      const cl = (v: number) => Math.min(1, Math.max(0, v));
      out = [cl(c[0] * k + add) * c[3], cl(c[1] * k + add) * c[3], cl(c[2] * k + add) * c[3], c[3]];
    }
  }
  return out;
}

/** The result mixed with what is below (the same pixel) by the track's Level. */
export function mixLevel(below: RGBA, out: RGBA, level: number): RGBA {
  const l = Math.min(1, Math.max(0, level));
  return [below[0] + (out[0] - below[0]) * l, below[1] + (out[1] - below[1]) * l, below[2] + (out[2] - below[2]) * l, below[3] + (out[3] - below[3]) * l];
}

/** The whole picture (scale 1): `below` and the track's `picture`, in the order Flip input surfaces gives. */
export function compositePicture(kind: CompositorKind, q: Params, below: Picture, picture: Picture, level: number): Picture {
  const n = compositorNumbers(kind, q, [below.w, below.h]);
  const source = n.flip ? picture : below;
  const map = n.flip ? below : picture;
  const heights = n.kind === 1 ? heightPlane(map, n, 1) : undefined;
  const px = new Float64Array(below.w * below.h * 4);
  for (let y = 0; y < below.h; y++) for (let x = 0; x < below.w; x++) {
    const o = (y * below.w + x) * 4;
    const b: RGBA = [below.px[o], below.px[o + 1], below.px[o + 2], below.px[o + 3]];
    px.set(mixLevel(b, compositorPixel(n, source, map, x + 0.5, y + 0.5, below.w, below.h, heights), level), o);
  }
  return { w: below.w, h: below.h, px };
}
