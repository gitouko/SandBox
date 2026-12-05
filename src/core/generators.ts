/**
 * Generated media: definitions and CPU reference math for the built-in
 * generators. Generated events need no file: their picture is computed for
 * the project's frame size and then placed by Pan/Crop and processed by
 * effects and transitions like any other picture.
 *
 * Text is rasterized with Canvas 2D (`render/text.ts`); the others are drawn
 * by the GPU (`render/shaders.ts`, GENERATE) with the formulas below, in
 * encoded SDR values with straight-alpha color interpolation, output
 * premultiplied. Edges are antialiased over one frame pixel; the
 * checkerboard is averaged over a 2×2 grid inside each pixel.
 */

import { type Channels, type ParamDef, type Params, animatable, paramsAt, sanitizeParams, sanitizeValue } from './params.ts';
import type { Ticks } from './time.ts';

export type GeneratorKind = 'text' | 'solid-color' | 'color-gradient' | 'checkerboard' | 'shapes';

export interface GeneratorInfo {
  name: string;
  params: ParamDef[];
  defaults: Params;
}

const point = (label: string, help?: string): ParamDef => ({ id: '', label, type: 'vector', help, components: [{ label: 'X', min: -1, max: 2, step: 0.001, digits: 3 }, { label: 'Y', min: -1, max: 2, step: 0.001, digits: 3 }] });

export const GENERATOR_INFO: Record<GeneratorKind, GeneratorInfo> = {
  text: {
    name: 'Titles & Text',
    params: [
      { id: 'text', label: 'Text', type: 'text', maxLength: 10_000, multiline: true },
      { id: 'font', label: 'Font', type: 'text', maxLength: 200 },
      { id: 'size', label: 'Size', type: 'number', min: 1, max: 2000, step: 1, digits: 0, unit: 'px' },
      { id: 'color', label: 'Color', type: 'text', maxLength: 7 },
      { id: 'bold', label: 'Bold', type: 'bool' },
      { id: 'italic', label: 'Italic', type: 'bool' },
      { id: 'align', label: 'Align', type: 'choice', options: [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }] },
    ],
    defaults: { text: 'Sample Text', font: 'sans-serif', size: 96, color: '#ffffff', bold: true, italic: false, align: 'center' },
  },
  'solid-color': {
    name: 'Solid Color',
    params: [{ id: 'color', label: 'Color', type: 'color' }],
    defaults: { color: [0, 0, 0, 1] },
  },
  'color-gradient': {
    name: 'Color Gradient',
    params: [
      { id: 'mode', label: 'Type', type: 'choice', options: [{ value: 'linear', label: 'Linear' }, { value: 'radial', label: 'Radial' }] },
      { id: 'color1', label: 'Start color', type: 'color' },
      { id: 'color2', label: 'End color', type: 'color' },
      { id: 'angle', label: 'Angle', type: 'number', min: 0, max: 360, step: 1, digits: 1, unit: '°', cyclic: true, help: 'Linear: direction from the start color to the end color, 0 left to right, 90 top to bottom' },
      { ...point('Center', 'Middle of a linear gradient, or the start of a radial one, as fractions of the frame'), id: 'center' },
      { id: 'size', label: 'Size', type: 'number', min: 0.01, max: 4, step: 0.01, digits: 2, help: 'Linear: the transition length as a share of the frame along the angle. Radial: the radius as a share of the distance from the middle to a corner' },
    ],
    defaults: { mode: 'linear', color1: [0, 0, 0, 1], color2: [1, 1, 1, 1], angle: 0, center: [0.5, 0.5], size: 1 },
  },
  checkerboard: {
    name: 'Checkerboard',
    params: [
      { id: 'color1', label: 'Color 1', type: 'color' },
      { id: 'color2', label: 'Color 2', type: 'color' },
      { id: 'cell', label: 'Cell size', type: 'vector', components: [{ label: 'Width', min: 1, max: 8192, step: 1, digits: 1, unit: 'px' }, { label: 'Height', min: 1, max: 8192, step: 1, digits: 1, unit: 'px' }] },
      { id: 'offset', label: 'Position', type: 'vector', components: [{ label: 'X', min: -8192, max: 8192, step: 1, digits: 1, unit: 'px' }, { label: 'Y', min: -8192, max: 8192, step: 1, digits: 1, unit: 'px' }], help: 'Where a cell corner sits, from the middle of the frame' },
      { id: 'rotation', label: 'Rotation', type: 'number', min: -360, max: 360, step: 0.1, digits: 2, unit: '°', cyclic: true },
    ],
    defaults: { color1: [1, 1, 1, 1], color2: [0, 0, 0, 1], cell: [120, 120], offset: [0, 0], rotation: 0 },
  },
  shapes: {
    name: 'Shapes',
    params: [
      { id: 'shape', label: 'Shape', type: 'choice', options: [{ value: 'rectangle', label: 'Rectangle' }, { value: 'ellipse', label: 'Ellipse' }] },
      { id: 'size', label: 'Size', type: 'vector', components: [{ label: 'Width', min: 0, max: 16384, step: 1, digits: 1, unit: 'px' }, { label: 'Height', min: 0, max: 16384, step: 1, digits: 1, unit: 'px' }] },
      { ...point('Center', 'As fractions of the frame from the top left'), id: 'center' },
      { id: 'color', label: 'Fill', type: 'color' },
      { id: 'opacity', label: 'Opacity', type: 'number', min: 0, max: 1, step: 0.01, digits: 1, unit: '%', scale: 100 },
    ],
    defaults: { shape: 'rectangle', size: [640, 360], center: [0.5, 0.5], color: [1, 1, 1, 1], opacity: 1 },
  },
};

export const GENERATOR_KINDS = Object.keys(GENERATOR_INFO) as GeneratorKind[];
export const isGeneratorKind = (k: unknown): k is GeneratorKind => typeof k === 'string' && Object.hasOwn(GENERATOR_INFO, k);

/** Text styles are typed as before; generators other than text have animatable parameters. */
export const isAnimatableGenerator = (k: GeneratorKind): boolean => k !== 'text';

export function generatorDefaults(kind: GeneratorKind): Params {
  return structuredClone(GENERATOR_INFO[kind].defaults);
}

export function sanitizeGeneratorParams(kind: GeneratorKind, input: unknown): Params {
  const info = GENERATOR_INFO[kind];
  const out = sanitizeParams(info.params, info.defaults, input);
  if (kind === 'text' && !/^#[0-9a-fA-F]{6}$/.test(String(out.color))) out.color = info.defaults.color;
  return out;
}

export function sanitizeGeneratorChannels(kind: GeneratorKind, anim: Channels): Channels | undefined {
  if (!isAnimatableGenerator(kind)) return undefined;
  const info = GENERATOR_INFO[kind];
  const out: Channels = {};
  for (const d of info.params) {
    const keys = anim[d.id];
    if (!keys?.length || !animatable(d)) continue;
    out[d.id] = keys.map((k) => ({ ...k, value: sanitizeValue(d, k.value, structuredClone(info.defaults[d.id])) }));
  }
  return Object.keys(out).length ? out : undefined;
}

/** A generator's parameters at animation time `t`. */
export const generatorParamsAt = (params: Params, anim: Channels | undefined, t: Ticks): Params => paramsAt(params, anim, t);

// Reference math (GLSL mirrors this in render/shaders.ts)

export type RGBA = [number, number, number, number];
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const premul = (c: number[], k = 1): RGBA => { const a = clamp01(c[3]) * k; return [clamp01(c[0]) * a, clamp01(c[1]) * a, clamp01(c[2]) * a, a]; };
const mixStraight = (a: number[], b: number[], t: number): number[] => a.map((v, i) => v + (b[i] - v) * t);
const DEG = Math.PI / 180;

/** The gradient position (0 at the start color, 1 at the end color) at frame point (x, y). */
export function gradientT(q: Params, x: number, y: number, w: number, h: number): number {
  const c = q.center as number[];
  const dx = x - c[0] * w;
  const dy = y - c[1] * h;
  const size = Number(q.size);
  if (q.mode === 'radial') return Math.hypot(dx, dy) / (size * 0.5 * Math.hypot(w, h));
  const nx = Math.cos(Number(q.angle) * DEG);
  const ny = Math.sin(Number(q.angle) * DEG);
  const extent = Math.abs(nx) * w + Math.abs(ny) * h;
  return (dx * nx + dy * ny) / (size * extent) + 0.5;
}

/** The generated pixel (premultiplied) at frame point (x, y): a pixel center in a w×h frame. */
export function generatePixel(kind: GeneratorKind, q: Params, x: number, y: number, w: number, h: number): RGBA {
  switch (kind) {
    case 'solid-color':
      return premul(q.color as number[]);
    case 'color-gradient':
      return premul(mixStraight(q.color1 as number[], q.color2 as number[], clamp01(gradientT(q, x, y, w, h))));
    case 'checkerboard': {
      const cell = q.cell as number[];
      const off = q.offset as number[];
      const r = Number(q.rotation) * DEG;
      const cs = Math.cos(r);
      const sn = Math.sin(r);
      const out: RGBA = [0, 0, 0, 0];
      for (const sy of [-0.25, 0.25]) for (const sx of [-0.25, 0.25]) {
        const dx = x + sx - (w / 2 + off[0]);
        const dy = y + sy - (h / 2 + off[1]);
        // Into the pattern's own axes: the pattern turns clockwise by `rotation`.
        const u = dx * cs + dy * sn;
        const v = -dx * sn + dy * cs;
        const odd = (Math.floor(u / cell[0]) + Math.floor(v / cell[1])) & 1;
        const c = premul((odd ? q.color2 : q.color1) as number[]);
        for (let i = 0; i < 4; i++) out[i] += c[i] / 4;
      }
      return out;
    }
    case 'shapes': {
      const size = q.size as number[];
      const c = q.center as number[];
      const dx = x - c[0] * w;
      const dy = y - c[1] * h;
      const rx = Math.max(1e-6, size[0] / 2);
      const ry = Math.max(1e-6, size[1] / 2);
      let sd: number;
      if (q.shape === 'ellipse') {
        // The implicit function divided by its gradient: the distance to the edge, to first order.
        const f = (dx / rx) ** 2 + (dy / ry) ** 2 - 1;
        const g = 2 * Math.hypot(dx / (rx * rx), dy / (ry * ry));
        sd = g > 1e-12 ? f / g : -Math.min(rx, ry);
      } else {
        sd = Math.max(Math.abs(dx) - rx, Math.abs(dy) - ry);
      }
      const cov = size[0] <= 0 || size[1] <= 0 ? 0 : clamp01(0.5 - sd);
      return premul(q.color as number[], cov * clamp01(Number(q.opacity)));
    }
    default:
      return [0, 0, 0, 0];
  }
}
