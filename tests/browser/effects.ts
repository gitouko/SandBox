/**
 * Browser check: WebGL compositor output vs the CPU reference math, for
 * effects (after and before Pan/Crop), media generators and transitions.
 * Open /tests/browser/effects.html from `npm run dev`. Differences of a
 * couple of 8-bit levels are rounding; larger ones indicate a shader bug or
 * a GPU precision problem.
 */
import { Compositor, type LayerInput, type TrackInput } from '../../src/render/compositor.ts';
import { animateEffect, applyChain, createEffect, effectAt, setEffectParamsAt, type Effect } from '../../src/core/effects.ts';
import { defaultPanState, mapToSource, placement, type PanState } from '../../src/core/pancrop.ts';
import { generatePixel, generatorDefaults, type GeneratorKind } from '../../src/core/generators.ts';
import { applyTransition, createTransition, over, type RGBA, type TransitionSpec } from '../../src/core/transitions.ts';
import { generatedUniforms } from '../../src/engine/frame.ts';

const W = 96;
const H = 54;
/** Allowed difference in 8-bit levels; near-white colors at high saturation are ill-conditioned in HSL. */
const TOLERANCE = 6;

const src = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4;
  src[i] = (x * 255) / (W - 1);
  src[i + 1] = (y * 255) / (H - 1);
  src[i + 2] = ((x + y) * 7) % 256;
  src[i + 3] = x < 8 ? 128 : 255;
}
const bitmap = await createImageBitmap(new ImageData(src, W, H), { premultiplyAlpha: 'premultiply' });
const compositor = new Compositor(new OffscreenCanvas(W, H));
const pl = placement(defaultPanState([W, H], [W, H]), [W, H], [W, H], true);

function check(effects: Effect[]): { max: number; mean: number } {
  const layer: LayerInput = { key: 'src', version: '1', source: () => bitmap, srcSize: [W, H], orientation: 0, placement: pl, pre: [], effects, opacity: 1, mode: 'over', weight: 1 };
  compositor.render([{ opacity: 1, layers: [layer] }], [W, H], 1);
  const out = compositor.readPixels();
  let max = 0;
  let sum = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const ref = applyChain([src[i] / 255, src[i + 1] / 255, src[i + 2] / 255, src[i + 3] / 255], effects, x + 0.5, y + 0.5, W, H);
    const o = ((H - 1 - y) * W + x) * 4;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(out[o + c] - ref[c] * ref[3] * 255);
      sum += d;
      max = Math.max(max, d);
    }
  }
  return { max, mean: sum / (W * H * 3) };
}

const fx = (kind: Effect['kind'], params: object): Effect => {
  const e = createEffect(kind);
  return { ...e, params: { ...e.params, ...params } } as Effect;
};
const cases: [string, Effect[]][] = [
  ['Identity placement', []],
  ['HSL hue +0.3', [fx('hsl', { hue: 0.3 })]],
  ['HSL saturation 1.7, luminance 0.6', [fx('hsl', { saturation: 1.7, lightness: 0.6 })]],
  ['HSL desaturate', [fx('hsl', { saturation: 0 })]],
  ['Invert 100%', [fx('invert', { amount: 1 })]],
  ['Invert 60%', [fx('invert', { amount: 0.6 })]],
  ['Vignette default', [fx('vignette', {})]],
  ['Vignette custom', [fx('vignette', { outer: 0.8, inner: 0.3, aspect: 2, center: [0.3, 0.6], rotation: 30, feather: 3, color: [0.9, 0.2, 0.1, 0.8] })]],
  ['Vignette inverted', [fx('vignette', { invert: true, feather: 8 })]],
  ['Invert then HSL', [fx('invert', {}), fx('hsl', { hue: 0.5, saturation: 1.5 })]],
  ['HSL then Invert', [fx('hsl', { hue: 0.5, saturation: 1.5 }), fx('invert', {})]],
  ['Bypassed Invert', [{ ...fx('invert', {}), bypass: true }]],
  // Animated: what the renderer receives at a time between two keys (effectAt), rendered like any static effect.
  ['Vignette animated, 30 % between keys', [effectAt(setEffectParamsAt(animateEffect(fx('vignette', {}), 0), 1000, { ...fx('vignette', { outer: 0.4, color: [1, 0, 0, 1] }).params }), 300)]],
];
const rows = cases.map(([name, effects]) => row(name, check(effects)));

function row(name: string, r: { max: number; mean: number }, tolerance = TOLERANCE): string {
  const pass = r.max <= tolerance;
  return `<tr><td>${name}</td><td>${r.max.toFixed(2)}</td><td>${r.mean.toFixed(3)}</td><td class="${pass ? 'pass' : 'fail'}">${pass ? 'pass' : 'FAIL'}</td></tr>`;
}

// Shared reference helpers: premultiplied images, sampled bilinearly with clamped edges like the GPU.
type Img = { w: number; h: number; px: Float64Array };
const premulOf = (data: Uint8ClampedArray, w: number, h: number): Img => {
  const px = new Float64Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { const a = data[i * 4 + 3] / 255; for (let c = 0; c < 3; c++) px[i * 4 + c] = (data[i * 4 + c] / 255) * a; px[i * 4 + 3] = a; }
  return { w, h, px };
};
const texel = (img: Img, i: number, j: number): RGBA => {
  const x = Math.min(img.w - 1, Math.max(0, i));
  const y = Math.min(img.h - 1, Math.max(0, j));
  const o = (y * img.w + x) * 4;
  return [img.px[o], img.px[o + 1], img.px[o + 2], img.px[o + 3]];
};
const bilinear = (img: Img, x: number, y: number): RGBA => {
  const fx = x - 0.5;
  const fy = y - 0.5;
  const i = Math.floor(fx);
  const j = Math.floor(fy);
  const u = fx - i;
  const v = fy - j;
  const a = texel(img, i, j), b = texel(img, i + 1, j), c = texel(img, i, j + 1), d = texel(img, i + 1, j + 1);
  return [0, 1, 2, 3].map((k) => (a[k] * (1 - u) + b[k] * u) * (1 - v) + (c[k] * (1 - u) + d[k] * u) * v) as RGBA;
};
/** Max and mean difference in 8-bit levels between the presented frame and a premultiplied reference. */
function compare(reference: (x: number, y: number) => RGBA, w: number, h: number): { max: number; mean: number } {
  const out = compositor.readPixels();
  let max = 0;
  let sum = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const ref = reference(x + 0.5, y + 0.5);
    const o = ((h - 1 - y) * w + x) * 4;
    for (let c = 0; c < 3; c++) {
      const d = Math.abs(out[o + c] - Math.min(1, ref[c]) * 255);
      sum += d;
      max = Math.max(max, d);
    }
  }
  return { max, mean: sum / (w * h * 3) };
}
const straight = (c: RGBA): RGBA => (c[3] > 0 ? [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]] : [0, 0, 0, 0]);
const premul = (c: RGBA): RGBA => [c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]];
const srcImg = premulOf(src, W, H);

// Effects before and after Pan/Crop: the box shows the left half of the source, zoomed 2×.
const zoom: PanState = { ...defaultPanState([W, H], [W, H]), x: W / 4, y: H / 2, w: W / 2, h: H / 2 };
const zpl = placement(zoom, [W, H], [W, H], true);
function checkOrder(pre: Effect[], post: Effect[]): { max: number; mean: number } {
  const layer: LayerInput = { key: 'src', version: '1', source: () => bitmap, srcSize: [W, H], orientation: 0, placement: zpl, pre, effects: post, opacity: 1, mode: 'over', weight: 1 };
  compositor.render([{ opacity: 1, layers: [layer] }], [W, H], 1);
  // Reference: each source texel processed by the effects before Pan/Crop, sampled through Pan/Crop, then the effects after it.
  const processed: Img = { w: W, h: H, px: new Float64Array(W * H * 4) };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) {
    const c = premul(applyChain(straight(texel(srcImg, i, j)), pre, i + 0.5, j + 0.5, W, H));
    processed.px.set(c, (j * W + i) * 4);
  }
  return compare((x, y) => {
    const [qx, qy] = mapToSource(zpl, x, y);
    return premul(applyChain(straight(bilinear(processed, qx, qy)), post, x, y, W, H));
  }, W, H);
}
const vig = fx('vignette', { outer: 0.7, feather: 2, color: [0.1, 0.2, 0.9, 1] });
const orderCases: [string, Effect[], Effect[]][] = [
  ['Pan/Crop zoom, no effects (direct path)', [], []],
  ['Vignette after Pan/Crop', [], [vig]],
  ['Vignette before Pan/Crop', [vig], []],
  ['Invert before, HSL after Pan/Crop', [fx('invert', { amount: 0.7 })], [fx('hsl', { hue: 0.2 })]],
  ['HSL and Vignette both before Pan/Crop', [fx('hsl', { saturation: 1.5 }), vig], []],
];
rows.push(...orderCases.map(([name, pre, post]) => row(name, checkOrder(pre, post))));
// The order must change the picture (the vignette is framed on the source or on the frame).
{
  checkOrder([], [vig]);
  const after = compositor.readPixels().slice();
  checkOrder([vig], []);
  const before = compositor.readPixels();
  let diff = 0;
  for (let i = 0; i < after.length; i += 4) diff = Math.max(diff, Math.abs(after[i + 2] - before[i + 2]));
  rows.push(`<tr><td>Vignette before vs after Pan/Crop differ</td><td>${diff}</td><td></td><td class="${diff > 40 ? 'pass' : 'fail'}">${diff > 40 ? 'pass' : 'FAIL'}</td></tr>`);
}

// Generators
const GW = 192;
const GH = 108;
const gcomp = new Compositor(new OffscreenCanvas(GW, GH));
function checkGenerator(kind: GeneratorKind, q: Record<string, unknown>): { max: number; mean: number } {
  const params = { ...generatorDefaults(kind), ...q } as never;
  const fr: [number, number] = [GW, GH];
  const layer: LayerInput = { key: `gen:${kind}`, version: JSON.stringify(params), source: () => null, generate: generatedUniforms(kind, params, fr), srcSize: fr, orientation: 0, placement: placement(defaultPanState(fr, fr), fr, fr, true), pre: [], effects: [], opacity: 1, mode: 'over', weight: 1 };
  gcomp.render([{ opacity: 1, layers: [layer] }], fr, 1);
  const out = gcomp.readPixels();
  let max = 0;
  let sum = 0;
  for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) {
    const ref = generatePixel(kind, params, x + 0.5, y + 0.5, GW, GH);
    const o = ((GH - 1 - y) * GW + x) * 4;
    for (let c = 0; c < 3; c++) { const d = Math.abs(out[o + c] - ref[c] * 255); sum += d; max = Math.max(max, d); }
  }
  return { max, mean: sum / (GW * GH * 3) };
}
const genCases: [string, GeneratorKind, Record<string, unknown>][] = [
  ['Solid color (transparent red)', 'solid-color', { color: [1, 0.1, 0.1, 0.6] }],
  ['Linear gradient 30°', 'color-gradient', { angle: 30, color1: [0.9, 0.1, 0.2, 1], color2: [0.1, 0.3, 0.9, 0.5], center: [0.4, 0.6], size: 0.8 }],
  ['Radial gradient', 'color-gradient', { mode: 'radial', color1: [1, 1, 1, 1], color2: [0, 0, 0, 0], center: [0.3, 0.3], size: 0.7 }],
  ['Checkerboard rotated', 'checkerboard', { cell: [13, 9], offset: [5, -3], rotation: 20, color1: [1, 0.8, 0, 1], color2: [0, 0.2, 0.4, 1] }],
  ['Rectangle', 'shapes', { size: [80, 37], center: [0.45, 0.55], color: [0.2, 0.9, 0.3, 1], opacity: 0.8 }],
  ['Ellipse', 'shapes', { shape: 'ellipse', size: [100, 60], center: [0.5, 0.5], color: [1, 1, 1, 1] }],
];
rows.push(...genCases.map(([name, kind, q]) => row(name, checkGenerator(kind, q))));

// Transitions: A (the gradient source) on the track below B (stripes), both full frame.
const stripes = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4;
  const on = Math.floor(y / 6) % 2;
  stripes.set([on ? 230 : 40, on ? 120 : 60, on ? 30 : 150, 255], i);
}
const bitmapB = await createImageBitmap(new ImageData(stripes, W, H), { premultiplyAlpha: 'premultiply' });
const imgB = premulOf(stripes, W, H);
const opaqueSrc = new Uint8ClampedArray(src);
for (let i = 3; i < opaqueSrc.length; i += 4) opaqueSrc[i] = 255;
const imgA = premulOf(opaqueSrc, W, H);
const bitmapA = await createImageBitmap(new ImageData(opaqueSrc, W, H), { premultiplyAlpha: 'premultiply' });
function checkTransition(spec: TransitionSpec, p: number, exit: boolean): { max: number; mean: number } {
  const base = (key: string, bmp: ImageBitmap): LayerInput => ({ key, version: '1', source: () => bmp, srcSize: [W, H], orientation: 0, placement: pl, pre: [], effects: [], opacity: 1, mode: 'over', weight: 1 });
  const tracks: TrackInput[] = [{ opacity: 1, layers: [base('A', bitmapA), { ...base('B', bitmapB), mode: 'transition', steps: [{ spec, p, exit }] }] }];
  compositor.render(tracks, [W, H], 1);
  const sa = (x: number, y: number) => bilinear(imgA, x, y);
  const sb = (x: number, y: number) => bilinear(imgB, x, y);
  // Exit fades: the event (B) over what is below (A) goes to what is below.
  return compare((x, y) => (exit ? applyTransition(spec, p, x, y, W, H, (u, v) => over(sb(u, v), sa(u, v)), sa) : applyTransition(spec, p, x, y, W, H, sa, sb)), W, H);
}
const trCases: [string, TransitionSpec, number, boolean][] = [
  ['Dissolve 0.3 (shader path)', createTransition('dissolve'), 0.3, true],
  ['Linear wipe 30°, feather 0.2', createTransition('linear-wipe', { angle: 30, feather: 0.2 }), 0.45, false],
  ['Linear wipe hard, reversed', createTransition('linear-wipe', { angle: 200, feather: 0, reverse: true }), 0.6, false],
  ['Clock wipe ccw from 45°', createTransition('clock-wipe', { start: 45, direction: 'ccw', feather: 20 }), 0.35, false],
  ['Clock wipe hard', createTransition('clock-wipe', { feather: 0 }), 0.7, false],
  ['Iris diamond out at (0.3, 0.6)', createTransition('iris', { shape: 'diamond', center: [0.3, 0.6], feather: 0.15 }), 0.4, false],
  ['Iris circle in', createTransition('iris', { direction: 'in', feather: 0 }), 0.5, false],
  ['Iris rectangle and oval', createTransition('iris', { shape: 'oval' }), 0.55, false],
  ['Push up', createTransition('push', { direction: 'up' }), 0.37, false],
  ['Push left', createTransition('push', { direction: 'left' }), 0.61, false],
  ['Slide in from the right', createTransition('slide', { direction: 'right', mode: 'in' }), 0.42, false],
  ['Slide out to the bottom', createTransition('slide', { direction: 'down', mode: 'out' }), 0.58, false],
  ['Exit fade: linear wipe', createTransition('linear-wipe', { angle: 90 }), 0.5, true],
  ['Exit fade: push right', createTransition('push', { direction: 'right' }), 0.25, true],
];
rows.push(...trCases.map(([name, spec, p, exit]) => row(`Transition: ${name}`, checkTransition(spec, p, exit))));
const gl = (new OffscreenCanvas(1, 1).getContext('webgl2') as WebGL2RenderingContext);
const info = gl.getExtension('WEBGL_debug_renderer_info');
document.getElementById('out')!.innerHTML =
  `<p>Renderer: ${info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)} · float targets: ${compositor.usesFloatTargets}</p>` +
  `<table><tr><th>Case</th><th>Max diff</th><th>Mean diff</th><th>Result</th></tr>${rows.join('')}</table>`;
document.title = rows.every((r) => r.includes('class="pass"')) ? 'PASS' : 'FAIL';
