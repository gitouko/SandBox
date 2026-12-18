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
import { CREDIT_INFO, NOISE_INFO, TEXT_MORE, TEXT_MORE_DEFAULTS, noisePixel, stopColor } from './generators027.ts';

export type GeneratorKind = 'text' | 'solid-color' | 'color-gradient' | 'checkerboard' | 'shapes' | 'test-pattern' | 'noise-texture' | 'credit-roll';

/**
 * Test Pattern's patterns (0.2.4), named as VEGAS's presets are. Color bars follow their
 * published layouts (SMPTE EG 1 for the NTSC bars: seven bars, the reversed blue row, then −I,
 * white, +Q, black and the PLUGE; EBU's eight bars for PAL), in full-range RGB. Since 0.2.7 they
 * are drawn as VEGAS draws them (`vegasPattern`, the `layout` parameter); the first drawing, whose
 * porches, ramp and gradient were SandBox's reading of their names, stays for projects that have it.
 */
export const TEST_PATTERNS: [string, string][] = [['smpte-ntsc', 'SMPTE Bars (NTSC)'], ['smpte-pal', 'SMPTE Bars (PAL)'], ['bars-ntsc', 'Color Bars (NTSC)'], ['bars-pal', 'Color Bars (PAL)'],
  ['white-porches', 'White Porches'], ['yellow-porches', 'Yellow Porches'], ['pluge-porches', 'Pluge and Porches'], ['ramp', 'Ramp'], ['gradient', 'Gradient']];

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
      { id: 'size', label: 'Size', type: 'number', fixed: true, min: 1, max: 2000, step: 1, digits: 0, unit: 'px' },
      { id: 'color', label: 'Color', type: 'text', maxLength: 7 },
      { id: 'bold', label: 'Bold', type: 'bool', fixed: true },
      { id: 'italic', label: 'Italic', type: 'bool', fixed: true },
      { id: 'align', label: 'Align', type: 'choice', fixed: true, options: [{ value: 'left', label: 'Left' }, { value: 'center', label: 'Center' }, { value: 'right', label: 'Right' }] },
      ...TEXT_MORE,
    ],
    defaults: { text: 'Sample Text', font: 'sans-serif', size: 96, color: '#ffffff', bold: true, italic: false, align: 'center', ...TEXT_MORE_DEFAULTS },
  },
  'solid-color': {
    name: 'Solid Color',
    params: [{ id: 'color', label: 'Color', type: 'color' }],
    defaults: { color: [0, 0, 0, 1] },
  },
  'color-gradient': {
    name: 'Color Gradient',
    params: [
      { id: 'mode', label: 'Type', type: 'choice', options: [{ value: 'linear', label: 'Linear' }, { value: 'radial', label: 'Radial' }, { value: 'elliptical', label: 'Elliptical' }, { value: 'rectangular', label: 'Rectangular' }] },
      { id: 'color1', label: 'Start color', type: 'color' },
      { id: 'color2', label: 'End color', type: 'color' },
      { id: 'stops', label: 'Color points', type: 'stops', help: 'Colors of your own along the gradient, up to sixteen; without any it goes from the start color to the end color' },
      { id: 'angle', label: 'Angle', type: 'number', min: 0, max: 360, step: 1, digits: 1, unit: '°', cyclic: true, help: 'Linear: direction from the start color to the end color, 0 left to right, 90 top to bottom' },
      { ...point('Center', 'Middle of a linear gradient, or the start of a radial one, as fractions of the frame'), id: 'center' },
      { id: 'size', label: 'Size', type: 'number', min: 0.01, max: 4, step: 0.01, digits: 2, help: 'Linear: the transition length as a share of the frame along the angle. Radial: the radius as a share of the distance from the middle to a corner' },
    ],
    defaults: { mode: 'linear', color1: [0, 0, 0, 1], color2: [1, 1, 1, 1], stops: [], angle: 0, center: [0.5, 0.5], size: 1 },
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
  'test-pattern': {
    name: 'Test Pattern',
    params: [
      { id: 'pattern', label: 'Pattern', type: 'choice', options: TEST_PATTERNS.map(([value, label]) => ({ value, label })) },
      { id: 'level', label: 'Bar level', type: 'number', min: 0.5, max: 1, step: 0.01, digits: 1, unit: '%', scale: 100, help: 'The color bars\' amplitude in SandBox\'s first drawing (75 % is the usual; white in the PAL patterns is always 100 %); VEGAS\'s bars have their own' },
      { id: 'layout', label: 'Drawn as', type: 'choice', options: [{ value: 'vegas', label: 'VEGAS draws them' }, { value: 'first', label: 'SandBox first drew them (0.2.4 to 0.2.6)' }], help: 'VEGAS\'s patterns have black at 16 and white at 235, as video has' },
    ],
    defaults: { pattern: 'smpte-ntsc', level: 0.75, layout: 'vegas' },
  },
  'noise-texture': NOISE_INFO,
  'credit-roll': CREDIT_INFO,
};

/**
 * VEGAS's Test Pattern at pixel (x, y), whole numbers from the top left of a w×h picture, as its
 * 8-bit picture has it: video's 16 to 235 for black and white, positions in whole pixels. After
 * BananaV's measurements of VEGAS's patterns (`test_pattern.rs`, see THIRD_PARTY_NOTICES.md); the
 * gradient's red (falling across) and blue (rising downward) agree with the seams it makes as a
 * displacement map in the owner's render of CoolVEGReplace. `pattern` indexes `TEST_PATTERNS`.
 * The CPU reference of the GENERATE shader's kind 5.
 */
export function vegasPattern(pattern: number, x: number, y: number, w: number, h: number): RGBA {
  const rgb = (r: number, g: number, b: number): RGBA => [r / 255, g / 255, b / 255, 1];
  const gray = (v: number) => rgb(v, v, v);
  const up = h - 1 - y;
  // The ramp, the porches and the PLUGE have a border a tenth of the picture wide.
  if (pattern >= 4 && pattern <= 7 && (x < w / 10 || x > w - w / 10 || up < h / 10 || up > h - h / 10)) return gray(7);
  const BARS = [[180, 180, 180], [180, 180, 16], [16, 180, 180], [16, 180, 16], [180, 16, 180], [180, 16, 16], [16, 16, 180]];
  const i = Math.min(6, Math.floor(x / Math.max(1, Math.floor(w / 7))));
  const bar = (pal: boolean) => (pal && i === 0 ? gray(235) : rgb(BARS[i][0], BARS[i][1], BARS[i][2]));
  const porch = x < 0.3 * w ? 235 : x < 0.5 * w ? 180 : x < 0.7 * w ? 125 : 70;
  switch (pattern) {
    case 0: case 1: {
      const pal = pattern === 1;
      if (up >= Math.floor(h / 3)) return bar(pal);
      if (up >= Math.floor(h / 4)) return i === 0 ? rgb(7, 7, 235) : i === 2 ? rgb(180, 7, 180) : i === 4 ? rgb(7, 180, 180) : i === 6 ? gray(180) : gray(16);
      const half = Math.floor(w / 2);
      if (pal && x < half) return gray(16);
      if (x < Math.floor(w / 6)) return rgb(7, 40, 113);
      if (x < Math.floor(w / 3)) return gray(235);
      if (x < half) return rgb(70, 7, 165);
      const q = Math.floor(w / 21);
      return gray(x < 15 * q ? 16 : x < 16 * q ? 7 : x < 17 * q ? 16 : x < 18 * q ? 25 : 16);
    }
    case 2: case 3: return bar(pattern === 3);
    case 4: return gray(porch);
    case 5: return rgb(porch, porch, 7);
    case 6:
      if (x < 0.5 * w) return gray(x < 0.2 * w ? 7 : x < 0.3 * w ? 16 : x < 0.4 * w ? 25 : 16);
      return gray(up > 0.7 * h ? 235 : up > 0.5 * h ? 180 : up > 0.3 * h ? 125 : 70);
    case 7: return gray(Math.floor((255 / w) * x));
    default: return rgb(Math.floor(255 - (255 / w) * x), Math.floor((255 / w) * x), Math.floor(255 - (255 / h) * up));
  }
}

/** Test Pattern as SandBox first drew it (0.2.4 to 0.2.6), at (x, y) of a w×h frame (straight RGBA): the CPU reference of the GENERATE shader's kind 4. */
export function testPatternPixel(pattern: number, level: number, x: number, y: number, w: number, h: number): RGBA {
  const u = x / w;
  const v = y / h;
  const L = level;
  // White, yellow, cyan, green, magenta, red, blue, black.
  const BARS: [number, number, number][] = [[1, 1, 1], [1, 1, 0], [0, 1, 1], [0, 1, 0], [1, 0, 1], [1, 0, 0], [0, 0, 1], [0, 0, 0]];
  const bar = (i: number, white: number): RGBA => { const b = BARS[i]; const k = i === 0 ? white : L; return [b[0] * k, b[1] * k, b[2] * k, 1]; };
  const gray = (g: number): RGBA => [g, g, g, 1];
  switch (pattern) {
    case 0: {
      const i = Math.min(6, Math.floor(u * 7));
      if (v < 2 / 3) return bar(i, L);
      if (v < 3 / 4) return i % 2 ? gray(0) : bar(6 - i, L);
      const q = u * 28;
      if (q < 5) return [0, 0.129, 0.298, 1];
      if (q < 10) return gray(1);
      if (q < 15) return [0.196, 0, 0.416, 1];
      if (q < 20) return gray(0);
      const pl = u * 21;
      if (pl < 16) return gray(0);
      if (pl < 17) return gray(0.035);
      if (pl < 18) return gray(0.07);
      return gray(0);
    }
    case 1: case 3: return bar(Math.min(7, Math.floor(u * 8)), 1);
    case 2: return bar(Math.min(6, Math.floor(u * 7)), L);
    case 4: case 5: case 6: {
      if (u < 0.1 || u > 0.9) return gray(0);
      if (pattern === 4) return gray(1);
      if (pattern === 5) return [L, L, 0, 1];
      const c = (u - 0.1) / 0.8;
      return c > 0.35 && c < 0.65 && v > 0.3 && v < 0.7 ? gray(c < 0.45 ? 0 : c < 0.55 ? 0.035 : 0.07) : gray(0);
    }
    case 7: return gray(Math.min(1, Math.max(0, u)));
    default: {
      const rgb = hueRgb(u);
      const k = 1 - v;
      return [rgb[0] * k, rgb[1] * k, rgb[2] * k, 1];
    }
  }
}

/** Full-saturation hue `t` turns (red at 0) as RGB. */
function hueRgb(t: number): [number, number, number] {
  const f = (n: number) => { const k = (n + t * 6) % 6; return 1 - Math.max(0, Math.min(1, Math.min(k, 4 - k))); };
  return [f(5), f(3), f(1)];
}

export const GENERATOR_KINDS = Object.keys(GENERATOR_INFO) as GeneratorKind[];
export const isGeneratorKind = (k: unknown): k is GeneratorKind => typeof k === 'string' && Object.hasOwn(GENERATOR_INFO, k);

export function generatorDefaults(kind: GeneratorKind): Params {
  return structuredClone(GENERATOR_INFO[kind].defaults);
}

export function sanitizeGeneratorParams(kind: GeneratorKind, input: unknown): Params {
  const info = GENERATOR_INFO[kind];
  const out = sanitizeParams(info.params, info.defaults, input);
  if (kind === 'text' && !/^#[0-9a-fA-F]{6}$/.test(String(out.color))) out.color = info.defaults.color;
  // 0.2.7's text settings are written only where they were given: text of earlier projects reads as it was saved.
  if (kind === 'text') for (const d of TEXT_MORE) if (!(input && typeof input === 'object' && d.id in input)) delete out[d.id];
  return out;
}

export function sanitizeGeneratorChannels(kind: GeneratorKind, anim: Channels): Channels | undefined {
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
  if (q.mode === 'elliptical' || q.mode === 'rectangular') {
    // An ellipse or a rectangle of the frame's own shape, turned by the angle.
    const a = -Number(q.angle) * DEG;
    const u = (dx * Math.cos(a) - dy * Math.sin(a)) / (w / 2);
    const v = (dx * Math.sin(a) + dy * Math.cos(a)) / (h / 2);
    return (q.mode === 'elliptical' ? Math.hypot(u, v) : Math.max(Math.abs(u), Math.abs(v))) / size;
  }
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
    case 'test-pattern':
    {
      const pattern = Math.max(0, TEST_PATTERNS.findIndex(([v]) => v === q.pattern));
      return premul(q.layout === 'first' ? testPatternPixel(pattern, Number(q.level), x, y, w, h) : vegasPattern(pattern, Math.floor(x), Math.floor(y), w, h));
    }
    case 'color-gradient':
      return premul((q.stops as number[] | undefined)?.length ? stopColor(q.stops as number[], gradientT(q, x, y, w, h)) : mixStraight(q.color1 as number[], q.color2 as number[], clamp01(gradientT(q, x, y, w, h))));
    case 'noise-texture':
      return noisePixel(q, x, y, w, h);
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
