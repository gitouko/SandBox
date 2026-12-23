/**
 * Browser check: WebGL compositor output vs the CPU reference math, for
 * effects (after and before Pan/Crop), media generators and transitions.
 * Open /tests/browser/effects.html from `npm run dev`. Differences of a
 * couple of 8-bit levels are rounding; larger ones indicate a shader bug or
 * a GPU precision problem.
 */
import { Compositor, type LayerInput, type TrackInput } from '../../src/render/compositor.ts';
import { animateEffect, applyChain, applyImage, createEffect, effectAt, setEffectParamsAt, type Effect } from '../../src/core/effects.ts';
import { defaultPanState, mapToSource, placement, type PanState, type Placement } from '../../src/core/pancrop.ts';
import { ellipsePath, maskCoverage, rectanglePath, type MaskState } from '../../src/core/mask.ts';
import type { MaskPath } from '../../src/core/model.ts';
import { generatePixel, generatorDefaults, type GeneratorKind } from '../../src/core/generators.ts';
import { applyTransition, createTransition, over, type RGBA, type TransitionSpec } from '../../src/core/transitions.ts';
import { NOISE_STYLES } from '../../src/core/generators027.ts';
import { KINDS_027, gradientText, isKind027, pixel027, plan027 } from '../../src/core/transitions027.ts';
import { TRANSITION_PRESETS_027 } from '../../src/core/transitionPresets027.ts';
import { blurPass } from '../../src/core/effects.ts';
import { generatedUniforms } from '../../src/engine/frame.ts';
import { COMPOSITE_MODES, compositePixel, type CompositeMode } from '../../src/core/compositing.ts';
import { COMPOSITOR_INFO, compositePicture, type CompositorKind } from '../../src/core/compositors.ts';
import type { Params } from '../../src/core/params.ts';
import { lutValue } from '../../src/core/lut.ts';
import { meshAtRest } from '../../src/core/effects026Info.ts';
import { VIDEO_026 } from '../../src/core/components026.ts';
import { apply, boxMatrix, compose, DEFAULT_GLOW, DEFAULT_SHADOW, haloMatrix, haloSigma, IDENTITY_BOX, invert, type Affine, type HaloLook, type MotionAt, type MotionBox } from '../../src/core/motion.ts';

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

// 0.2.1 effects: the GPU against the whole-picture reference (`applyImage`), after Pan/Crop on
// the identity placement, and one before Pan/Crop (the reference processes the source first).
function checkImage(effects: Effect[]): { max: number; mean: number } {
  const layer: LayerInput = { key: 'src', version: '1', source: () => bitmap, srcSize: [W, H], orientation: 0, placement: pl, pre: [], effects, opacity: 1, mode: 'over', weight: 1 };
  compositor.render([{ opacity: 1, layers: [layer] }], [W, H], 1);
  let img = srcImg;
  for (const e of effects) img = applyImage(img, e);
  return compare((x, y) => texel(img, Math.floor(x), Math.floor(y)), W, H);
}
const curvesInvertBlue = fx('color-curves', { blue: [0, 1, -0.2, 0.2, 0.2, -0.2, 1, 0, -0.2, 0.2, 0.2, -0.2] });
const v021: [string, Effect[]][] = [
  ['Color Curves: Blues and Yellows', [curvesInvertBlue]],
  ['Color Curves: S curve on red, alpha lowered', [fx('color-curves', { red: [0, 0, -0.2, 0, 0.3, 0, 1, 1, -0.3, 0, 0.2, 0], alpha: [0, 0, -0.2, 0, 0.2, 0.1, 1, 0.6, -0.2, -0.1, 0.2, 0] })]],
  ['Convolution: Find Edges', [fx('convolution', { r1c1: 1, r1c2: 1, r1c3: 1, r2c1: 1, r2c2: -8, r2c3: 1, r3c1: 1, r3c2: 1, r3c3: 1 })]],
  ['Convolution: Emboss, offset 0.5', [fx('convolution', { r1c1: 2, r1c2: 0, r1c3: 0, r2c1: 0, r2c2: 0, r2c3: 0, r3c1: 0, r3c2: 0, r3c3: -2, offset: 0.5 })]],
  ['Convolution: Sharpen turned 30°, scale 0.8', [fx('convolution', { r1c1: 0, r1c2: -1, r1c3: 0, r2c1: -1, r2c2: 5, r2c3: -1, r3c1: 0, r3c2: -1, r3c3: 0, rotation: 30, normalize: false, scale: 0.8 })]],
  ['Mirror: Reflect Left', [fx('mirror', { angle: 90 })]],
  ['Mirror: 30° off center, red background', [fx('mirror', { angle: 30, center: [0.3, 0.7], background: [1, 0, 0, 1] })]],
  ['Spherize: bulge', [fx('spherize', { amount: 1, center: [0.6, 0.45] })]],
  ['Spherize: pinch, ellipse', [fx('spherize', { amount: -0.7, width: 0.8, height: 0.5, proportional: false })]],
  ['Bump Map: default', [fx('bump-map', {})]],
  ['Bump Map: spotlight, red channel, black high', [fx('bump-map', { light: 'spotlight', destination: [0.2, -0.1], focus: 0.9, channel: 'red', whiteIsHigh: false, height: 1 })]],
  ['Bump Map: omnidirectional', [fx('bump-map', { light: 'omni', source: [0.3, 0.2, 1] })]],
  ['Chain: Mirror then Color Curves then Convolution', [fx('mirror', { angle: -90 }), curvesInvertBlue, fx('convolution', { r1c1: 0, r1c2: -1, r1c3: 0, r2c1: -1, r2c2: 5, r2c3: -1, r3c1: 0, r3c2: -1, r3c3: 0 })]],
];
rows.push(...v021.map(([name, effects]) => row(name, checkImage(effects))));
{
  // Before Pan/Crop on the identity placement: the same picture.
  const effects = [fx('mirror', { angle: 0 }), fx('spherize', { amount: 0.8 })];
  const layer: LayerInput = { key: 'src', version: '1', source: () => bitmap, srcSize: [W, H], orientation: 0, placement: pl, pre: effects, effects: [], opacity: 1, mode: 'over', weight: 1 };
  compositor.render([{ opacity: 1, layers: [layer] }], [W, H], 1);
  let img = srcImg;
  for (const e of effects) img = applyImage(img, e);
  rows.push(row('Mirror and Spherize before Pan/Crop', compare((x, y) => texel(img, Math.floor(x), Math.floor(y)), W, H)));
}

// 0.2.2 effects: the blurs (separable passes) and Deform, against their CPU references.
const v022: [string, Effect[]][] = [
  ['Gaussian Blur: default', [fx('gaussian-blur', {})]],
  ['Gaussian Blur: horizontal only, wide', [fx('gaussian-blur', { horizontal: 0.2, vertical: 0 })]],
  ['Gaussian Blur: red and alpha only', [fx('gaussian-blur', { horizontal: 0.08, vertical: 0.05, green: false, blue: false })]],
  ['Linear Blur: 0°', [fx('linear-blur', { angle: 0, amount: 0.1 })]],
  ['Linear Blur: 35°, strong', [fx('linear-blur', { angle: 35, amount: 0.3 })]],
  ['Deform: shear and squeeze', [fx('deform', { shearHorizontal: 0.3, squeezeTop: 0.4, background: [0, 0.5, 1, 1] })]],
  ['Deform: curved edges, center image, half amount', [fx('deform', { amount: 0.5, curveLeft: 0.5, curveTop: -0.4, shearVertical: 0.2, centerImage: true })]],
  ['Chain: Deform then Gaussian Blur', [fx('deform', { squeezeLeft: 0.5 }), fx('gaussian-blur', { horizontal: 0.03, vertical: 0.03 })]],
];
rows.push(...v022.map(([name, effects]) => row(name, checkImage(effects))));

// 0.2.4 effects (FX24 against `effects024.ts`). Time-dependent ones at a fixed animation time, as `effectAt` gives them.
const timed = (e: Effect, seconds: number): Effect => ({ ...e, params: { ...e.params, time: seconds } } as Effect);
/** `?only=` a name's part (or 026): only 0.2.6's effects whose names have it. */
const only = new URLSearchParams(location.search).get('only');
if (only) rows.length = 0;

// 0.2.6 effects (`shaders026.ts` against `effects026.ts`).
const clocked = (f: Effect, t: number): Effect => effectAt(f, Math.round(t * 141_120_000), { since: Math.round(t * 141_120_000), ruler: Math.round(t * 141_120_000), fps: 30 });
const cube = (dims: 1 | 3, size: number, f: (r: number, g: number, b: number) => [number, number, number]): string => {
  const n = dims === 3 ? size ** 3 : size;
  const data = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) data.set(dims === 3 ? f((i % size) / (size - 1), (Math.floor(i / size) % size) / (size - 1), Math.floor(i / size / size) / (size - 1)) : f(i / (size - 1), i / (size - 1), i / (size - 1)), i * 4);
  return lutValue({ title: 'test', dims, size, min: [0, 0, 0], max: [1, 1, 1], data });
};
const bentMesh = meshAtRest(4, 3).map((v, i) => v + 0.06 * Math.sin(i * 2.3));
const sCurve = [0, 0, -0.2, 0, 0.3, 0, 0.5, 0.6, -0.15, -0.2, 0.15, 0.2, 1, 1, -0.3, 0, 0.2, 0];
const bent = (y: number) => [0, 0.5, -0.2, 0, 0.2, 0.1, 0.5, y, -0.2, 0, 0.2, 0, 1, 0.5, -0.2, 0.1, 0.2, 0];
const q026: [string, Effect[], number?][] = [
  ['TV Simulator (0.2.6): defaults, at 1.25 s', [clocked(fx('tv-simulator-3', {}), 1.25)]],
  ['TV Simulator (0.2.6): everything, at 0.4 s', [clocked(fx('tv-simulator-3', { detailZoom: 0.5, lineSync: 0.9, verticalSync: 0.7, static: 0.3, apertureGrill: 0.8, scanPhasing: 0.4, phosphorescence: 0.7 }), 0.4)], 10],
  ['Levels (0.2.6): gamma 2.2 and ranges', [fx('levels-2', { inputStart: 0.1, inputEnd: 0.8, outputStart: 0.05, outputEnd: 0.9, gamma: 2.2 })]],
  ['Levels (0.2.6): green only, gamma 0.5', [fx('levels-2', { channel: 'green', gamma: 0.5 })]],
  ['Levels (0.2.6): alpha', [fx('levels-2', { channel: 'alpha', outputStart: 0.3 })]],
  ['Color Corrector (0.2.6): wheels, gamma, gain, offset', [fx('color-corrector-2', { lowAngle: 347.1, lowMagnitude: 0.6, midAngle: 103.5, midMagnitude: 0.5, highAngle: 240, highMagnitude: 0.7, saturation: 1.4, gamma: 1.5, gain: 0.9, offset: 8 })]],
  ['Color Corrector (0.2.6): gamma 0.5, gray', [fx('color-corrector-2', { gamma: 0.5, saturation: 0 })]],
  // 0.3.3: VEGAS's Color Corrector (Secondary): its presets, then every control at once.
  ...VIDEO_026.find((c) => c.kind === 'color-corrector-secondary-2')!.presets.map((pr): [string, Effect[]] => [`Color Corrector (Secondary) (0.3.3): ${pr.name}`, [fx('color-corrector-secondary-2', pr.params)]]),
  ['Color Corrector (Secondary) (0.3.3): every control', [fx('color-corrector-secondary-2', { chrominance: [241, 0.45], rotateHue: 37, saturation: 1.6, gamma: 0.7, gain: 1.2, offset: -12, alpha: 0.6, lumaLow: 40, lumaHigh: 200, lumaSmooth: 30, satLow: 20, satHigh: 140, satSmooth: 25, hueCenter: 120, hueWidth: 140, hueSmooth: 40 })]],
  ['Color Corrector (Secondary) (0.3.3): inverted, limits off but hue', [fx('color-corrector-secondary-2', { invertMask: true, lumaEnable: false, satEnable: false, hueCenter: 300, hueWidth: 60, hueSmooth: 20, saturation: 0, offset: 30 })]],
  ['Color Corrector (Secondary) (0.3.3): Show mask', [fx('color-corrector-secondary-2', { showMask: true, lumaLow: 60, lumaHigh: 180, lumaSmooth: 50, satLow: 10, satSmooth: 30 })]],
  ['Chroma Keyer (0.2.6): blue', [fx('chroma-keyer-2', { color: [0, 0, 1, 1], low: 0.2, high: 0.6 })]],
  ['Chroma Keyer (0.2.6): green mask, blurred', [fx('chroma-keyer-2', { color: [0, 1, 0, 1], low: 0.2, high: 0.5, blur: 0.2, showMask: true })]],
  ['Sharpen (0.2.6): heavy', [fx('sharpen-2', { amount: 1 })]],
  ['Newsprint (0.2.6): color', [fx('newsprint-2', { dotSize: 0.5 })]],
  ['Newsprint (0.2.6): black dots, small', [fx('newsprint-2', { dotSize: 0.1, type: 'monochrome' })]],
  ['Newsprint (0.2.6): offset', [fx('newsprint-2', { dotSize: 1, type: 'offset' })], 8],
  ...['dust', 'flicker', 'hair', 'jitter', 'scratches'].map((type, i): [string, Effect[]] => [`Film Effects (0.2.6): ${type}`, [clocked(fx('film-effects-2', { particles: true, type, amount: 1, grayscale: i % 2 === 0 }), 2 + i / 7)]]),
  ['Color Balance: red highlights', [fx('color-balance', { red: 0.3, blue: -0.1, type: 'highlights' })]],
  ['Color Balance: shadows, brightness not kept', [fx('color-balance', { green: 0.4, type: 'shadow', preserve: false })]],
  ['White Balance: warm light', [fx('white-balance', { temperature: 3000, tint: 20, amount: 0.7, brightness: 1.2 })]],
  ['White Balance: equalized', [fx('white-balance', { brightness: 0.7, equalize: true })]],
  ['Saturation Adjust: less in the middle, more above', [fx('saturation-adjust', { amount: -0.8, center: 0.4, spread: 0.5, high: 0.6 })]],
  ['LUT Filter: 3D, trilinear', [fx('lut-filter', { lut: cube(3, 9, (r, g, b) => [g * g, (r + b) / 2, 1 - b * r]) })]],
  ['LUT Filter: 3D, tetrahedral, 60 %', [fx('lut-filter', { lut: cube(3, 5, (r, g, b) => [g * g, (r + b) / 2, 1 - b * r]), interpolation: 'tetrahedral', strength: 0.6 })]],
  ['LUT Filter: 1D', [fx('lut-filter', { lut: cube(1, 33, (r) => [r * r, Math.sqrt(r), 1 - r]) })]],
  ['LAB Adjust: all', [fx('lab-adjust', { lightness: 1.2, channelA: 0.2, channelB: -0.3, desaturate: 0.4 })]],
  ['LAB Adjust: inverted luminance', [fx('lab-adjust', { invert: true })]],
  ['Black Restore', [fx('black-restore', { threshold: 0.4 })]],
  ['Broadcast Colors: hard limits', [fx('broadcast-colors', { lumaMin: 7.5, lumaMax: 100, chromaMax: 100, compositeMin: -20, compositeMax: 110 })]],
  ['Broadcast Colors: soft limits, computer RGB', [fx('broadcast-colors', { lumaMin: 10, lumaMax: 90, lumaMinSmooth: 0.5, lumaMaxSmooth: 0.5, chromaMax: 80, chromaSmooth: 0.5, compositeMax: 110, compositeMaxSmooth: 0.6, compositeMinSmooth: 0.4, studio: false, setup: false })]],
  ['Fill Light: warm, soft', [fx('fill-light', { strength: 90, tint: 100, softness: 20, bias: -30 })]],
  ...['restored', 'bleach-bypass', 'cross-process', 'warm-summer', 'cold-night', 'faded-film', 'high-contrast', 'noir', 'two-strip', 'neon'].map((look): [string, Effect[]] => [`Looks: ${look}`, [fx('looks', { look, strength: 0.8 })]]),
  ['Denoise: both, sharpened', [fx('denoise', { luminance: 12, chrominance: 15, amount: 0.4 })]],
  ['Defocus: circle with bloom', [fx('defocus', { radius: 6 })], 8],
  ['Defocus: hexagon, bright rim, smoothed', [fx('defocus', { radius: 8, iris: 'hexagon', curvature: -100, orientation: 20, threshold: 80, strength: 5, reduceFlicker: true })], 8],
  ['Quick Blur', [fx('quick-blur', { blend: 0.8 })]],
  ['Median: rectangle', [fx('median', { rangeX: 0.6, rangeY: 0.4 })]],
  ['Median: round, upper quarter, wide', [fx('median', { rangeX: 1, rangeY: 1, offset: 0.75, circular: true })]],
  ['Min and Max: maximum', [fx('min-max', { rangeX: 1, rangeY: 0.5 })]],
  ['Min and Max: minimum, round', [fx('min-max', { operation: 'minimum', rangeX: 1, rangeY: 1, circular: true })]],
  ['Offset and Wrap: repeated', [fx('offset-wrap', { offset: [0.3, -0.2], count: 2 })], 8],
  ['Offset and Wrap: mirrored across, off below', [fx('offset-wrap', { offset: [0.3, 0.2], wrapX: 'mirror', wrapY: 'off' })]],
  ['Black Bar Fill', [fx('black-bar-fill', { scale: 0.6, shadow: 1, location: [0.45, 0.5] })]],
  ['Lens Correction: ptLens', [fx('lens-correction', { k1: 0.05, k2: -0.1, k3: 0.02, scale: 1.1, center: [0.45, 0.5] })]],
  ['Lens Correction: polynomial', [fx('lens-correction', { model: 'polynomial', k1: 0.4, k2: -0.2, scale: 1 })]],
  ['Lens Correction: the grid', [fx('lens-correction', { k2: 0.2, show: true })], 12],
  ['Tiny Planet', [fx('tiny-planet', { longitude: 40, latitude: 20, z: 15 })], 8],
  ['Tiny Planet: the horizon', [fx('tiny-planet', { latitude: 90 })], 8],
  // 0.2.7.
  ['Scene Rotation', [fx('scene-rotation', { xAngle: 20, yAngle: -35, zAngle: 10 })], 8],
  ['Scene Rotation: side by side', [fx('scene-rotation', { yAngle: 90, stereo: 'side-by-side' })], 8],
  ['Scene Rotation: top and bottom', [fx('scene-rotation', { xAngle: 30, stereo: 'top-bottom' })], 8],
  ['Stitching: default', [fx('stitching', {})], 8],
  ...(['Samsumg Gear 360°', 'LG 360° Cam', 'Ricoh Theta V', 'Ricoh Theta S', 'Ricoh Theta'] as const).map((name): [string, Effect[], number] => [`Stitching: ${name}`, [fx('stitching', VIDEO_026.find((c) => c.kind === 'stitching')!.presets.find((pr) => pr.name === name)!.params)], 8]),
  ['Stitching: rotated', [fx('stitching', { fov: 210, rotation: 60, orientLeft: '180', orientRight: '-90' })], 8],
  ['Add Noise: even, gray', [clocked(fx('add-noise', {}), 0.5)]],
  ['Add Noise: Gaussian, colored', [clocked(fx('add-noise', { gaussian: true, monochromatic: false, level: 0.8 }), 0.5)]],
  ['Film Grain: colored', [clocked(fx('film-grain', { amount: 0.8, chromaticity: 1 }), 0.5)]],
  ['Glint: two streaks', [fx('glint', { threshold: 40, boost: 100, radiusX: 80, radiusY: 80 })], 8],
  ['Glint: masked, alone', [fx('glint', { threshold: 40, streaks: 1, orientation: 0, effectOnly: true, maskMode: 'effect', maskType: 'ellipse', maskSoftness: 20 })], 8],
  ['Rays: colored, uneven', [fx('rays', { threshold: 40, noise: 60, saturation: 80, hueSweep: 90, position: [0.3, 0.6] })]],
  ['Rays: the mask', [fx('rays', { maskMode: 'show', maskType: 'wipe', maskAngle: 30, maskSoftness: 40 })]],
  ['Mask Generator: green, turned round', [fx('mask-generator', { type: 'green', invert: true, lowIn: 0.2, highIn: 0.7, highOut: 0.9 })]],
  ['Layer Dimensionality: drop shadow and outer glow', [fx('picture-in-picture', { scaleX: 0.5 }), fx('layer-dimensionality', { shadowHeight: 0.2, shadowBlur: 0.6, glow: 'outer', glowAmount: 0.4 })]],
  ['Layer Dimensionality: inner shadow, inner glow', [fx('picture-in-picture', { scaleX: 0.5 }), fx('layer-dimensionality', { shadow: 'inner', shadowHeight: 0.5, shadowBlur: 1, glow: 'inner', glowAmount: 0.6 })]],
  ['Layer Dimensionality: embossed', [fx('picture-in-picture', { scaleX: 0.5 }), fx('layer-dimensionality', { shadow: 'none', foreground: 0.6, background: -0.4, roundness: 0.8, shininess: 0.6, opacity: 0.9 })], 8],
  ['Mesh Warp', [fx('mesh-warp', { gridX: 4, gridY: 3, mesh: bentMesh })], 12],
  ['Bézier Masking: a soft oval and a diamond', [fx('bezier-masking', { type1: 'oval', feather1: 20, enable2: true, type2: 'diamond', location2: [0.2, 0.3], width2: 0.3, angle2: 20, opacity2: 0.6 })], 8],
  ['Bézier Masking: inverted, blended', [fx('bezier-masking', { angle1: 15, invert: true, blend: 0.3 })], 8],
  ['Swirl (0.2.6): half, off the middle', [fx('swirl-2', { amount: 0.5, center: [0.4, 0.55], width: 0.8 })], 12],
  ['Swirl (0.2.6): the other way, not proportional', [fx('swirl-2', { amount: -0.3, proportional: false, width: 1, height: 0.5 })], 12],
  ['Pinch/Punch (0.2.6): punch', [fx('pinch-punch-2', { amount: 0.8 })], 8],
  ['Pinch/Punch (0.2.6): pinch', [fx('pinch-punch-2', { amount: -0.6, width: 0.7 })], 8],
  ['Spherize (0.2.6): out', [fx('spherize-2', { center: [0.6, 0.5] })], 8],
  ['Spherize (0.2.6): in', [fx('spherize-2', { amount: -0.7, proportional: false, width: 0.8, height: 0.5 })], 8],
  ['Gradient Map (0.2.6): three colors, blended', [fx('picture-in-picture', { scaleX: 0.7 }), fx('gradient-map-2', { count: 3, p1: 0, c1: [0, 0, 0, 0.6], p2: 0.45, c2: [0.94, 0, 0, 1], p3: 0.8, c3: [0, 0.93, 0.94, 1], blend: 0.8 })]],
  ['Gradient Map (0.2.6): nine colors', [fx('gradient-map-2', { count: 9 })]],
  ['Wave (0.2.6)', [fx('wave-2', { verticalPhase: 0.1, horizontalPhase: 0.3 })], 12],
  ['Bump Map (0.2.6): directional', [fx('bump-map-2', {})]],
  ['Bump Map (0.2.6): spotlight', [fx('bump-map-2', { light: 'spotlight', source: [-1, 1, 2], focus: 0.9, height: 0.8 })]],
  ['Bump Map (0.2.6): omnidirectional, black high', [fx('bump-map-2', { light: 'omni', source: [0.3, 0.2, 1], whiteIsHigh: false, shininess: 0.9, channel: 'red' })]],
  ...['circle', 'oval', 'oval-side', 'rectangle', 'diamond', 'square', 'triangle-right', 'arrow-down'].map((shape, i): [string, Effect[], number] => [`Cookie Cutter (0.2.6): ${shape}`, [fx('cookie-cutter-2', { shape, method: i % 2 ? 'cut' : 'keep', size: 0.2, border: 0.1, feather: i % 3 ? 0 : 0.1, repeatX: 1 + (i % 2), color: [0.2, 0.5, 1, 1] })], 8]),
  ['Border (0.2.6): blurred', [fx('border-2', { type: 'blurred', size: 0.2 })]],
  ['Border (0.2.6): a pyramid', [fx('border-2', { type: 'beveled', size: 1, angle: 240, color: [0.4, 0.6, 1, 1] })], 8],
  ['Border (0.2.6): solid, half transparent', [fx('border-2', { type: 'solid', size: 0.21, color: [0, 0, 1, 0.5] })]],
  ...['35mm', '105mm', '70-300mm', 'standard', 'sunburst'].map((lensType, i): [string, Effect[], number] => [`Lens Flare (0.2.6): ${lensType}`, [fx('lens-flare-2', { lensType, lightPosition: [0.3 + 0.1 * i, 0.35], tint: 0.2 * i, perspective: 0.3 - 0.15 * i, lightColor: [1, 0.8, 0.5, 1] })], 8]),
  // A pixel right at the threshold is kept or moved by it: one of the two.
  ['Unsharp Mask (0.2.6): extreme', [fx('unsharp-mask-2', { amount: 4, radius: 0.025, threshold: 0.1 })], 32],
  ['Unsharp Mask (0.2.6): outline', [fx('unsharp-mask-2', { amount: -3, radius: 0.05 })]],
  ['Color Match', [fx('color-match', { matchBrightness: true, sourceMean: [60, 10, 20], sourceSpread: [15, 12, 10], targetMean: [50, 0, 0], targetSpread: [25, 30, 30], strength: 0.8 })]],
  ['Flicker Control: added to the highlights', [clocked(fx('flicker-control', { mode: 'addition', type: 'highlights', frequency: 7 }), 0.4)]],
  ['Flicker Control: what it changed', [clocked(fx('flicker-control', { mode: 'addition', frequency: 7, mask: true }), 0.4)]],
  // Hue turned on nearly gray colors: ill-conditioned between float32 and float64.
  ['Color Grading: wheels and adjustments', [fx('color-grading', { lift: [0.1, 0, -0.05, 0.02], gamma: [1.2, 1, 0.8, 1.1], gain: [1.1, 0.9, 1, 1.05], offset: [0, 0.05, 0, -0.02], exposure: 0.3, contrast: 0.2, saturation: 1.3, hue: 0.05, temperature: 800, tint: 10 })], 10],
  ['Color Grading: RL wheels and levels', [fx('color-grading', { shadows: [0.4, 0, -0.5, 0], midtones: [0, 0.5, 0, 0.2], highlights: [-0.4, 0, 0.5, 0], master: [0, 0, 0, 0.05], inMin: 0.05, outMax: 0.9 })]],
  ['Color Grading: color curves', [fx('color-grading', { curveR: sCurve, curveY: sCurve })]],
  // (Before 0.3.4 neither side read these curves. A nearly black or white pixel's saturation is one level of light: a level there is many here.)
  ...(['hueHue', 'hueSat', 'hueLum', 'satSat', 'satLum', 'lumSat'] as const).map((id, i): [string, Effect[], number] => [`Color Grading: ${id}`, [fx('color-grading', { [id]: bent(i % 2 ? 0.8 : 0.3) })], id === 'satLum' ? 12 : 10]),
  ['Color Grading: a look LUT', [fx('color-grading', { lut: cube(3, 9, (r, g, b) => [g, b, r]), lutStrength: 0.5 })]],
];
for (const [name, effects, tol] of q026) {
  if (only && only !== '026' && !name.toLowerCase().includes(only.toLowerCase())) continue;
  try { rows.push(row(name, checkImage(effects), tol)); } catch (err) { rows.push(`<tr><td>${name}</td><td>${(err as Error).message.slice(0, 300)}</td><td></td><td class="fail">FAIL</td></tr>`); }
}
if (only) { finish(); await new Promise(() => {}); }
const v024: [string, Effect[]][] = [
  ['Swirl: default', [fx('swirl', {})]],
  ['Swirl: counter-clockwise, ellipse off centre', [fx('swirl', { amount: -0.8, center: [0.4, 0.6], width: 0.7, height: 0.5, proportional: false })]],
  ['Gradient Map: black to white', [fx('gradient-map', {})]],
  ['Gradient Map: four colors, half blend', [fx('gradient-map', { count: 4, p1: 0, c1: [0, 0, 0.3, 1], p2: 0.4, c2: [0, 0.8, 0.2, 1], p3: 0.7, c3: [1, 0.9, 0, 1], p4: 1, c4: [1, 1, 1, 1], blend: 0.5 })]],
  ['Light Rays: default', [fx('light-rays', {})]],
  ['Light Rays: low threshold, colored, long', [fx('light-rays', { origin: [0.8, 0.2], threshold: 0.2, length: 1, intensity: 1.5, color: [1, 0.6, 0.2, 1] })]],
  ['Soft Contrast: contrast, saturation, vignette', [fx('soft-contrast', { contrast: 0.7, saturation: 1.4, vignette: 0.6, vignetteSize: 0.3 })]],
  ['Soft Contrast: flattened', [fx('soft-contrast', { contrast: -0.8 })]],
  ['Threshold: channels 50 %', [fx('threshold', {})]],
  ['Wave: default', [fx('wave', {})]],
  ['Wave: strong, phased', [fx('wave', { verticalWaves: 3, horizontalWaves: 2, verticalAmplitude: 0.1, horizontalAmplitude: 0.08, verticalPhase: 0.3, horizontalPhase: 0.7 })]],
  ['Cookie Cutter: circle, keep', [fx('cookie-cutter', {})]],
  ['Cookie Cutter: 3×3 diamonds cut, bordered, feathered', [fx('cookie-cutter', { shape: 'diamond', method: 'cut', repeatX: 3, repeatY: 3, size: 0.35, border: 0.2, feather: 0.1, color: [1, 0, 0, 1] })]],
  ['Cookie Cutter: arrowheads right', [fx('cookie-cutter', { shape: 'arrow-right', size: 0.6 })]],
  ['Radial Pixelate: radial', [fx('radial-pixelate', { strength: 0.9 })]],
  ['Radial Pixelate: circular', [fx('radial-pixelate', { type: 'circular', strength: 0.4, center: [0.3, 0.5] })]],
  ['TV Simulator: at 1.25 s', [timed(fx('tv-simulator', {}), 1.25)]],
  ['TV Simulator: rolling, at 0.4 s', [timed(fx('tv-simulator', { roll: 0.5, jitter: 0.6, noise: 0.4 }), 0.4)]],
  ['Pinch/Punch: punch', [fx('pinch-punch', {})]],
  ['Pinch/Punch: pinch, ellipse', [fx('pinch-punch', { amount: -0.9, width: 0.8, height: 0.6, proportional: false })]],
  ['Unsharp Mask: default', [fx('unsharp-mask', {})]],
  ['Unsharp Mask: strong, wide, threshold', [fx('unsharp-mask', { amount: 4, radius: 0.1, threshold: 0.05 })]],
  ['Pixelate: square blocks', [fx('pixelate', { horizontal: 0.3 })]],
  ['Pixelate: horizontal lines', [fx('pixelate', { horizontal: 1, vertical: 0.05, proportional: false })]],
  ['Glow: default', [fx('glow', {})]],
  ['Glow: red, wide, intense', [fx('glow', { threshold: 0.3, radius: 0.5, intensity: 2, color: [1, 0.2, 0.2, 1] })]],
  ['Film Effects: at 2 s', [timed(fx('film-effects', { specks: 1, lines: 1 }), 2)]],
  ['Color Corrector (Secondary): reds rotated', [fx('color-corrector-secondary', { hueShift: 120, saturation: 1.5 })]],
  ['Sepia: default', [fx('sepia', {})]],
  ['Sepia: half, cold tone', [fx('sepia', { amount: 0.5, color: [0.3, 0.45, 0.6, 1] })]],
  ['Starburst: default', [fx('starburst', {})]],
  ['Starburst: eight rays, low threshold', [fx('starburst', { rays: 8, threshold: 0.3, length: 0.5, intensity: 1.2, color: [0.6, 0.8, 1, 1] })]],
  ['Lens Flare: 35mm', [fx('lens-flare', {})]],
  ['Lens Flare: 105mm, tinted, perspective', [fx('lens-flare', { lensType: '105mm', tint: 0.6, lightColor: [1, 0.7, 0.3, 1], perspective: 0.5, size: 1.4, lightPosition: [0.8, 0.25] })]],
  ['Border: solid', [fx('border', {})]],
  ['Border: blurred, translucent blue', [fx('border', { type: 'blurred', size: 0.5, color: [0.2, 0.4, 1, 0.6] })]],
  ['Border: beveled', [fx('border', { type: 'beveled', size: 0.6, angle: 240 })]],
  ['Chain: Swirl, Glow, Border', [fx('swirl', { amount: 0.3 }), fx('glow', {}), fx('border', { size: 0.3 })]],
];
rows.push(...v024.map(([name, effects]) => row(name, checkImage(effects))));
{
  // A hard threshold flips a pixel for the slightest difference, so its reference starts from the picture the GPU
  // actually holds (premultiplied to 8 bits by the upload), at a level in the widest gap between its brightnesses.
  const q8 = { w: W, h: H, px: srcImg.px.map((v) => Math.round(v * 255) / 255) };
  const lumas: number[] = [];
  for (let i = 0; i < W * H; i++) { const a = q8.px[i * 4 + 3]; if (a > 0) lumas.push((0.299 * q8.px[i * 4] + 0.587 * q8.px[i * 4 + 1] + 0.114 * q8.px[i * 4 + 2]) / a); }
  lumas.sort((a, b) => a - b);
  let level = 0.4;
  let gap = 0;
  for (let i = 1; i < lumas.length; i++) { const mid = (lumas[i] + lumas[i - 1]) / 2; if (mid > 0.35 && mid < 0.45 && lumas[i] - lumas[i - 1] > gap) { gap = lumas[i] - lumas[i - 1]; level = mid; } }
  const effects = [fx('threshold', { mode: 'luma', threshold: level, low: [0.1, 0, 0.3, 1], high: [1, 0.9, 0.2, 1] })];
  const layer: LayerInput = { key: 'src', version: '1', source: () => bitmap, srcSize: [W, H], orientation: 0, placement: pl, pre: [], effects, opacity: 1, mode: 'over', weight: 1 };
  compositor.render([{ opacity: 1, layers: [layer] }], [W, H], 1);
  const img = applyImage(q8, effects[0]);
  rows.push(row('Threshold: brightness, two colors', compare((x, y) => texel(img, Math.floor(x), Math.floor(y)), W, H)));
}
// The selection's soft edges are steep in hue and saturation (ill-conditioned between float32 and float64): a few levels more.
rows.push(row('Color Corrector (Secondary): show the selection of greens', checkImage([fx('color-corrector-secondary', { select: [0, 1, 0, 1], showMask: true, hueRange: 40 })]), 10));

// 0.2.5 effects (FX25 against `effects025.ts`). Rows at a tolerance of their own say why.
const q025: [string, Effect[], number?][] = [
  ['Deform: compress vertically (one reading a pixel)', [fx('deform-2', { amount: 0.5, squeezeLeft: 1, squeezeRight: 1 })]],
  ['Deform: compress by an uneven amount', [fx('deform-2', { amount: 0.18419165, squeezeLeft: 1, squeezeRight: 1, background: [0, 0.5, 1, 1] })]],
  ['Deform: shear and squeeze', [fx('deform-2', { amount: 1, shearHorizontal: 0.3, squeezeTop: 0.4, background: [0, 0.5, 1, 1] })]],
  ['Deform: curved edges, centred, negative amount', [fx('deform-2', { amount: -0.5, curveLeft: 0.5, curveTop: -0.4, shearVertical: 0.2 })]],
  ['Deform: squeeze left to a point', [fx('deform-2', { amount: 1, squeezeLeft: 1 })], 12],
  ['Picture in Picture: a third, upper left', [fx('picture-in-picture', { location: [0.25, 0.25], scaleX: 0.333 })]],
  ['Picture in Picture: turned, translucent, enlarged', [fx('picture-in-picture', { location: [0.6, 0.4], scaleX: 1.3, angle: 35, opacity: 0.6 })]],
  ['Picture in Picture: parallelogram', [fx('picture-in-picture', { mode: 'parallelogram', scaleX: 0.7, scaleY: 0.4, shear: 0.5, angle: -20 })]],
  ['Picture in Picture: free form', [fx('picture-in-picture', { mode: 'free-form', topLeft: [0.1, 0.2], topRight: [0.9, 0.05], bottomLeft: [0.25, 0.9], bottomRight: [0.7, 0.7] })]],
  ['Picture in Picture: whole frame changes nothing', [fx('picture-in-picture', { scaleX: 1 })]],
  ['Newsprint: color', [fx('newsprint', { dotSize: 0.5 })]],
  ['Newsprint: monochrome, small', [fx('newsprint', { dotSize: 0.1, type: 'monochrome' })]],
  // Three inks' dot edges, each a pixel wide, from a mean the GPU keeps in 8 bits: one step of it moves an edge a few hundredths.
  ['Newsprint: offset', [fx('newsprint', { dotSize: 1, type: 'offset' })], 8],
  ['Crop: a window, turned, faded', [fx('crop', { xCrop: 0.5, yCrop: 0.6, location: [0.4, 0.55], angle: 12, opacity: 0.8 })]],
  ['Levels: input, output and gamma', [fx('levels', { inputStart: 0.1, inputEnd: 0.8, outputStart: 0.05, outputEnd: 0.9, gamma: 2.2 })]],
  ['Levels: green only, gamma below 1', [fx('levels', { channel: 'green', gamma: 0.6 })]],
  ['Levels: alpha', [fx('levels', { channel: 'alpha', outputStart: 0.3 })]],
  ['Brightness and Contrast: both up', [fx('brightness-contrast', { brightness: 0.15, contrast: 0.4 })]],
  ['Brightness and Contrast: flat, low center', [fx('brightness-contrast', { contrast: -0.5, center: 0.2 })]],
  ['Color Corrector: three wheels, gamma, gain', [fx('color-corrector', { lowAngle: 347.1, lowMagnitude: 0.6, midAngle: 103.5, midMagnitude: 0.5, highAngle: 240, highMagnitude: 0.7, saturation: 1.4, gamma: 1.5, gain: 0.9, offset: 8 })]],
  ['Color Corrector: gamma below 1, gray', [fx('color-corrector', { gamma: 0.5, saturation: 0 })]],
  ['Chroma Keyer: blue', [fx('chroma-keyer', { color: [0, 0, 1, 1], low: 0.2, high: 0.6 })]],
  ['Chroma Keyer: green mask, blurred', [fx('chroma-keyer', { color: [0, 1, 0, 1], low: 0.2, high: 0.5, blur: 0.2, showMask: true })]],
  ['Channel Blend: grayscale with an offset', [fx('channel-blend', { rr: 0.3, rg: 0.6, rb: 0.1, gr: 0.3, gg: 0.6, gb: 0.1, br: 0.3, bg: 0.6, bb: 0.1, bo: 0.1 })]],
  ['Channel Blend: normalized, alpha from green', [fx('channel-blend', { normalize: true, rb: 2, ag: 1, aa: 0 })]],
  ['Black and White: 60 %', [fx('black-white', { amount: 0.6 })]],
  ['Chroma Blur: 8 × 3 pixels', [fx('chroma-blur', { horizontal: 8, vertical: 3 })]],
  ['Sharpen: medium', [fx('sharpen', {})]],
  ['Sharpen: light', [fx('sharpen', { amount: 0.1 })]],
  ['Radial Blur: proportional', [fx('radial-blur', { strength: 0.6, center: [0.3, 0.6] })]],
  ['Radial Blur: Gaussian', [fx('radial-blur', { type: 'gaussian', strength: 0.8 })]],
  ['Starburst: defaults', [fx('starburst-2', { threshold: 55 })], 8],
  ['Starburst: all controls', [fx('starburst-2', { threshold: 70, brilliance: 1796, strength: 80, radius: 20, points: 6, centerBurst: 87, aspect: 1.5, orientation: 20, softenEdges: 50, reduceFlicker: true, effectOnly: true })], 8],
  ['Light Rays: strong, off centre', [timed(fx('light-rays-2', { strength: 0.8, sensitivity: 0.9, lightSource: [0.8, 0.2], tint: [1, 0.6, 0.2, 1] }), 1)]],
  ['Light Rays: bounded, sparkling, blended', [timed(fx('light-rays-2', { bound: true, radiusX: 0.4, radiusY: 0.5, feather: 0.6, noise: 0.4, blend: 0.2 }), 1.3)], 8],
  ['TV Simulator: defaults, at 1.25 s', [timed(fx('tv-simulator-2', {}), 1.25)]],
  ['TV Simulator: bad sync and snow, at 0.4 s', [timed(fx('tv-simulator-2', { lineSync: 0.32, verticalSync: 0.254, static: 0.3, detailZoom: 1, scanPhasing: 0.4 }), 0.4)], 10],
  ['Soft Contrast: defaults', [fx('soft-contrast-2', {})]],
  ['Soft Contrast: tint, trims, black rectangle', [fx('soft-contrast-2', { tint: 40, hue: 43, lowTrim: 30, highTrim: 20, exterior: 'black', softness: 50, width: 70, height: 60, cornerRadius: 40 })]],
  ['Soft Contrast: blurred outside an ellipse', [fx('soft-contrast-2', { exterior: 'blur', shape: 'ellipse', horizontalBlur: 60, verticalBlur: 30, width: 60, height: 60 })]],
  ['Gradient Map: seven colors', [fx('gradient-map', { count: 7, p1: 0, c1: [0.2, 0, 0.5, 1], p2: 0.18, c2: [0, 0, 1, 1], p3: 0.35, c3: [0, 1, 1, 1], p4: 0.51, c4: [0, 1, 0, 1], p5: 0.66, c5: [1, 1, 0, 1], p6: 0.81, c6: [1, 0, 0, 1], p7: 1, c7: [1, 1, 1, 1] })]],
  ['Film Effects: grayscale, at 2 s', [timed(fx('film-effects', { grayscale: true, tintAmount: 0.35 }), 2)]],
  ['Chain: Picture in Picture after Levels, Sharpen after both', [fx('levels', { gamma: 1.5 }), fx('picture-in-picture', { scaleX: 0.6, angle: 10 }), fx('sharpen', {})]],
];
rows.push(...q025.map(([name, effects, tol]) => row(name, checkImage(effects), tol)));


{
  // Effects that need spare targets, before Pan/Crop on a source larger than the frame (0.2.4 took frame-sized ones there).
  const big: [number, number] = [W * 2, H * 2];
  const bigSrc = new Uint8ClampedArray(big[0] * big[1] * 4);
  for (let y = 0; y < big[1]; y++) for (let x = 0; x < big[0]; x++) bigSrc.set([(x * 255) / (big[0] - 1), (y * 255) / (big[1] - 1), x > 60 && x < 110 && y > 30 && y < 70 ? 255 : 40, 255], (y * big[0] + x) * 4);
  const bigBitmap = await createImageBitmap(new ImageData(bigSrc, big[0], big[1]), { premultiplyAlpha: 'premultiply' });
  const bigImg: Img = { w: big[0], h: big[1], px: Float64Array.from(bigSrc, (v) => v / 255) };
  const place = placement({ ...defaultPanState(big, [W, H]), w: W, h: H }, big, [W, H], true);
  for (const [name, effects] of [['Glow before Pan/Crop, source larger than the frame', [fx('glow', { threshold: 0.3 })]], ['Unsharp Mask before Pan/Crop, source larger than the frame', [fx('unsharp-mask', { amount: 2, radius: 0.05 })]],
    ['Soft Contrast before Pan/Crop, source larger than the frame', [fx('soft-contrast-2', { diffusion: 60 })]], ['Starburst before Pan/Crop, source larger than the frame', [fx('starburst-2', { threshold: 79.5 })]]] as [string, Effect[]][]) {
    const layer: LayerInput = { key: 'big', version: '1', source: () => bigBitmap, srcSize: big, orientation: 0, placement: place, pre: effects, effects: [], opacity: 1, mode: 'over', weight: 1 };
    compositor.render([{ opacity: 1, layers: [layer] }], [W, H], 1);
    let img = bigImg;
    for (const e of effects) img = applyImage(img, e);
    rows.push(row(name, compare((x, y) => bilinear(img, ...mapToSource(place, x, y)), W, H), 8));
  }
}

// 0.2.3 Pan/Crop masks: the coverage raster (`maskCoverage`, the CPU code the compositor uploads)
// sampled bilinearly through the placement; cut = picture × coverage, Apply to FX = the picture
// before its effects after Pan/Crop mixed toward the processed one by the coverage.
function checkMask(state: MaskState, place: Placement, pre: Effect[], post: Effect[]): { max: number; mean: number } {
  const layer: LayerInput = { key: 'src', version: '1', source: () => bitmap, srcSize: [W, H], orientation: 0, placement: place, pre, effects: post, opacity: 1, mode: 'over', weight: 1, mask: { key: 'mask:t', state } };
  compositor.render([{ opacity: 1, layers: [layer] }], [W, H], 1);
  const cov = maskCoverage(state, [W, H], W, H);
  const covImg: Img = { w: W, h: H, px: new Float64Array(W * H * 4) };
  for (let i = 0; i < W * H; i++) covImg.px[i * 4] = Math.round(cov.data[i] * 255) / 255;
  const processed: Img = { w: W, h: H, px: new Float64Array(W * H * 4) };
  for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) processed.px.set(premul(applyChain(straight(texel(srcImg, i, j)), pre, i + 0.5, j + 0.5, W, H)), (j * W + i) * 4);
  const active = post.filter((e) => !e.bypass);
  const masks = !state.applyToFx || active.length > 0;
  return compare((x, y) => {
    const [qx, qy] = mapToSource(place, x, y);
    const plain = bilinear(processed, qx, qy);
    const done = premul(applyChain(straight(plain), post, x, y, W, H));
    if (!masks) return done;
    const k = bilinear(covImg, qx, qy)[0];
    return state.applyToFx ? (plain.map((v, c) => v + (done[c] - v) * k) as RGBA) : (done.map((v) => v * k) as RGBA);
  }, W, H);
}
const ellipseState = (over: Partial<MaskState> = {}, path: Partial<MaskPath> = {}): MaskState => ({ applyToFx: false, featherBase: H, paths: [{ ...ellipsePath('e', 18, 8, 70, 46), ...path }], ...over });
const maskCases: [string, MaskState, Placement, Effect[], Effect[]][] = [
  ['Mask: ellipse cuts the picture', ellipseState(), pl, [], []],
  ['Mask: through a 2× zoom, Invert after Pan/Crop, cut', ellipseState(), zpl, [], [fx('invert', {})]],
  ['Mask: Apply to FX, Invert after Pan/Crop (inside only)', ellipseState({ applyToFx: true }), zpl, [], [fx('invert', {})]],
  ['Mask: Apply to FX with no effect after Pan/Crop changes nothing', ellipseState({ applyToFx: true }), pl, [fx('invert', {})], []],
  ['Mask: negative, feathered both ways, 60 % opacity', ellipseState({}, { mode: 'negative', feather: 'both', featherAmount: 0.15, opacity: 0.6 }), pl, [], []],
  ['Mask: two paths (rectangle minus ellipse), feathered out, HSL after', { applyToFx: false, featherBase: H, paths: [rectanglePath('r', 5, 5, 90, 50), { ...ellipsePath('e', 30, 15, 60, 40), mode: 'negative', feather: 'out', featherAmount: 0.1 }] }, zpl, [], [fx('hsl', { hue: 0.4 })]],
  ['Mask: Apply to FX, effects before and after Pan/Crop', ellipseState({ applyToFx: true }, { feather: 'in', featherAmount: 0.1 }), zpl, [fx('hsl', { saturation: 0 })], [fx('invert', {})]],
];
rows.push(...maskCases.map(([name, st, place, pre, post]) => row(name, checkMask(st, place, pre, post))));

// Track Motion: the box moves the track's picture (bilinear, transparent outside); pixels within
// 1.5 px of the box's edge are left out (the GPU antialiases them).
function checkMotion(mo: MotionAt, halo?: { look: HaloLook }): { max: number; mean: number } {
  const layer: LayerInput = { key: 'src', version: '1', source: () => bitmap, srcSize: [W, H], orientation: 0, placement: pl, pre: [], effects: [], opacity: 1, mode: 'over', weight: 1 };
  compositor.render([{ opacity: 1, layers: [layer], motion: mo }], [W, H], 1);
  const frame: [number, number] = [W, H];
  const box = boxMatrix(mo.box, frame);
  const inv = invert(box)!;
  const moved = (x: number, y: number, m: Affine | null = inv): RGBA | null => {
    const [u, v] = apply(m!, x, y);
    if (u < 1.5 || v < 1.5 || u > W - 1.5 || v > H - 1.5) return u < -1.5 || v < -1.5 || u > W + 1.5 || v > H + 1.5 ? [0, 0, 0, 0] : null;
    return bilinear(srcImg, u, v);
  };
  // The halo: the picture's coverage moved by the halo's map, blurred (transparent outside the frame), tinted.
  let mask: Float64Array | null = null;
  if (halo) {
    const hinv = invert(compose(haloMatrix(mo.box, halo.look, frame), box))!;
    mask = new Float64Array(W * H);
    // Coverage by 8×8 subsamples per pixel, like the GPU's antialiased edges.
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      let a = 0;
      for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
        const [u, v] = apply(hinv, x + (i + 0.5) / 8, y + (j + 0.5) / 8);
        if (u >= 0 && v >= 0 && u <= W && v <= H) a += bilinear(srcImg, u, v)[3];
      }
      mask[y * W + x] = a / 64;
    }
    const sigma = haloSigma(halo.look.blur, W);
    const pass = (m: Float64Array, dx: number, dy: number) => {
      if (sigma < 0.05) return m;
      const out = new Float64Array(W * H);
      const r = Math.ceil(3 * sigma);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        let acc = 0;
        let tot = 0;
        for (let d = -r; d <= r; d++) {
          const wgt = Math.exp((-0.5 * d * d) / (sigma * sigma));
          const xx = x + dx * d, yy = y + dy * d;
          tot += wgt;
          if (xx >= 0 && yy >= 0 && xx < W && yy < H) acc += m[yy * W + xx] * wgt;
        }
        out[y * W + x] = acc / tot;
      }
      return out;
    };
    mask = pass(pass(mask, 1, 0), 0, 1);
  }
  const out = compositor.readPixels();
  let max = 0;
  let sum = 0;
  let n = 0;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const pic = moved(x + 0.5, y + 0.5);
    if (!pic) continue;
    let c = pic;
    if (halo && mask) {
      const [r, g, b, a] = halo.look.color;
      const k = mask[y * W + x] * halo.look.intensity;
      c = compositePixel('source-alpha', pic, [r * a * k, g * a * k, b * a * k, a * k]);
    }
    const ref = compositePixel('source-alpha', c, [0, 0, 0, 1]);
    const o = ((H - 1 - y) * W + x) * 4;
    for (let k = 0; k < 3; k++) {
      const d = Math.abs(out[o + k] - Math.min(1, ref[k]) * 255);
      sum += d;
      max = Math.max(max, d);
    }
    n++;
  }
  return { max, mean: sum / (n * 3) };
}
const mbox = (b: Partial<MotionBox>): MotionBox => ({ ...IDENTITY_BOX, ...b });
rows.push(row('Track Motion: moved right and up, half size', checkMotion({ box: mbox({ x: 0.2, y: 0.1, w: 0.5, h: 0.5 }) })));
rows.push(row('Track Motion: rotated 30°, flipped horizontally', checkMotion({ box: mbox({ w: -0.7, h: 0.6, rotation: 30 }) })));
rows.push(row('Track Motion: orientation 45°, rotation about an offset center', checkMotion({ box: mbox({ w: 0.5, h: 0.5, orientation: 45, rotation: -20, px: 0.2, py: -0.1 }) })));
{
  const shadow: HaloLook = { ...DEFAULT_SHADOW, x: 0.05, y: -0.08, blur: 0.4, intensity: 0.9 };
  rows.push(row('Track Motion: 2D Shadow behind a smaller box', checkMotion({ box: mbox({ w: 0.6, h: 0.6 }), shadow }, { look: shadow })));
  const glow: HaloLook = { ...DEFAULT_GLOW, color: [1, 0.8, 0.2, 1], blur: 0.6 };
  rows.push(row('Track Motion: 2D Glow, rotated box', checkMotion({ box: mbox({ w: 0.5, h: 0.5, rotation: 15 }), glow }, { look: glow })));
}

// Generators
const GW = 192;
const GH = 108;
const gcompRef = { c: new Compositor(new OffscreenCanvas(GW, GH)) };
function checkGenerator(kind: GeneratorKind, q: Record<string, unknown>): { max: number; mean: number } {
  const params = { ...generatorDefaults(kind), ...q } as never;
  const fr: [number, number] = [GW, GH];
  // Keyed like the app's static generators: one cache entry per parameter state.
  const layer: LayerInput = { key: `gen:${kind}:${JSON.stringify(params)}`, version: JSON.stringify(params), source: () => null, generate: generatedUniforms(kind, params, fr), srcSize: fr, orientation: 0, placement: placement(defaultPanState(fr, fr), fr, fr, true), pre: [], effects: [], opacity: 1, mode: 'over', weight: 1 };
  gcompRef.c.render([{ opacity: 1, layers: [layer] }], fr, 1);
  const out = gcompRef.c.readPixels();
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
  ...(['smpte-ntsc', 'smpte-pal', 'bars-ntsc', 'pluge-porches', 'ramp', 'gradient'] as const).map((pattern): [string, GeneratorKind, Record<string, unknown>] => [`Test Pattern: ${pattern}`, 'test-pattern', { pattern, level: 0.75 }]),
  ...NOISE_STYLES.map(([style, label], i): [string, GeneratorKind, Record<string, unknown>] => [`Noise Texture: ${label}`, 'noise-texture', { style, layers: 1 + i * 0.65, frequency: [3 + i, 5 - i * 0.4], offset: [0.3 * i, -0.2], progress: 25 * i, seed: i * 977, grain: 0.6, bias: i % 2 ? 0.05 : 0, color1: [0.1, 0.2, 0.5, 1], color2: [1, 0.8, 0.3, 0.7], swap: i === 3 }]),
  ...(['linear', 'radial', 'elliptical', 'rectangular'] as const).map((mode): [string, GeneratorKind, Record<string, unknown>] => [`Color Gradient: ${mode}, four points`, 'color-gradient', { mode, angle: 33, center: [0.4, 0.55], size: 0.8, stops: [0.05, 1, 0, 0, 1, 0.3, 0, 1, 0.2, 0.5, 0.31, 0.2, 0.2, 1, 1, 0.9, 1, 1, 1, 1] }]),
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
  if (isKind027(spec.kind)) {
    // 0.2.7's: worked out once for the frame, with the pictures blurred first where it asks for it.
    const plan = plan027(spec.kind, spec.params, p, W, H);
    const [ax, ay, bx, by] = plan.blur;
    const soft = (s: (x: number, y: number) => RGBA, sx: number, sy: number) => {
      if (!(sx > 0 || sy > 0)) return s;
      const px: RGBA[] = [];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.push(s(x + 0.5, y + 0.5));
      const done = blurPass(blurPass({ w: W, h: H, px: Float64Array.from(px.flat()) }, [1, 0], sx), [0, 1], sy);
      return (x: number, y: number) => bilinear(done as unknown as Img, x, y);
    };
    const [a, b] = exit ? [(u: number, v: number) => over(sb(u, v), sa(u, v)), sa] : [sa, sb];
    const [a2, b2] = [soft(a, ax, ay), soft(b, bx, by)];
    return compare((x, y) => pixel027(plan, x, y, W, H, a2, b2), W, H);
  }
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
  // 0.2.7: every factory preset of the new ones, at a progress of its own, two as exit fades.
  ...KINDS_027.flatMap((k) => TRANSITION_PRESETS_027[k].presets.map((pr, i): [string, TransitionSpec, number, boolean] => [`${k}: ${pr.name}`, createTransition(k, pr.params), [0.31, 0.5, 0.73, 0.12, 0.88][i % 5], i === 1])),
  ['gradient-wipe: custom picture, inverted', createTransition('gradient-wipe', { gradient: 'custom', picture: gradientText('test', Array.from({ length: 16384 }, (_, i) => (i * 37 + (i >> 7) * 11) % 256)), invert: true, border: 0.2, borderColor: [0.9, 0.1, 0.4, 1] }), 0.42, false],
  ['star-wipe: flips, mirrors, 3 cycles, reverse', createTransition('star-wipe', { arms: 7, center: [0.3, 0.7], angle: 20, cycles: 3, horizontalFlip: true, verticalFlip: true, horizontalMirror: true, verticalMirror: true, direction: 'reverse', border: 0.3 }), 0.4, false],
];
rows.push(...trCases.map(([name, spec, p, exit]) => row(`Transition: ${name}`, checkTransition(spec, p, exit))));

// Track compositing (0.1.4): B (stripes, partly transparent) at Level 0.8 over A (the gradient,
// transparent at its left edge) by each mode, both over the opaque black background. Reference:
// compositePixel, the CPU definition of every mode.
const semi = new Uint8ClampedArray(stripes);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (Math.floor(y / 6) % 2 === 0) semi[(y * W + x) * 4 + 3] = 160;
const bitmapS = await createImageBitmap(new ImageData(semi, W, H), { premultiplyAlpha: 'premultiply' });
const imgS = premulOf(semi, W, H);
const flat = new Uint8ClampedArray(W * H * 4);
for (let i = 0; i < W * H; i++) flat.set([51, 128, 179, 255], i * 4);
const bitmapC = await createImageBitmap(new ImageData(flat, W, H), { premultiplyAlpha: 'premultiply' });
const imgC = premulOf(flat, W, H);
const BLACK: RGBA = [0, 0, 0, 1];
const at = (c: RGBA, k: number): RGBA => [c[0] * k, c[1] * k, c[2] * k, c[3] * k];
const layerOf = (key: string, bmp: ImageBitmap): LayerInput => ({ key, version: '1', source: () => bmp, srcSize: [W, H], orientation: 0, placement: pl, pre: [], effects: [], opacity: 1, mode: 'over', weight: 1 });
const px = (img: Img, x: number, y: number) => texel(img, Math.floor(x), Math.floor(y));
function checkMode(mode: CompositeMode): { max: number; mean: number } {
  compositor.render([{ opacity: 1, layers: [layerOf('src', bitmap)] }, { opacity: 0.8, mode, layers: [layerOf('S', bitmapS)] }], [W, H], 1);
  return compare((x, y) => compositePixel(mode, at(px(imgS, x, y), 0.8), compositePixel('source-alpha', px(srcImg, x, y), BLACK)), W, H);
}
rows.push(...COMPOSITE_MODES.map((m) => row(`Compositing: ${m}, Level 80 %`, checkMode(m))));
// A parent group: C at the bottom; above it a parent (S, Multiply into its group) with one child
// (the gradient, Screen); the group joins C by Overlay.
function checkGroup(): { max: number; mean: number } {
  const tracks: TrackInput[] = [
    { opacity: 1, layers: [layerOf('C', bitmapC)] },
    { opacity: 0.9, mode: 'multiply', parentMode: 'overlay', layers: [layerOf('S', bitmapS)], children: [{ opacity: 0.7, mode: 'screen', layers: [layerOf('src', bitmap)] }] },
  ];
  compositor.render(tracks, [W, H], 1);
  return compare((x, y) => {
    const under = compositePixel('source-alpha', px(imgC, x, y), BLACK);
    let group = compositePixel('screen', at(px(srcImg, x, y), 0.7), [0, 0, 0, 0]);
    group = compositePixel('multiply', at(px(imgS, x, y), 0.9), group);
    return compositePixel('overlay', group, under);
  }, W, H);
}
rows.push(row('Compositing: parent group (child Screen, parent Multiply, group Overlay)', checkGroup()));

// Custom compositors (0.2.4): the gradient below, a map above (red ramp across, green ramp down,
// blue in bands; partly see-through at the bottom right, fully transparent in a corner). The
// reference is compositePicture on the same 8-bit premultiplied pictures the GPU uploads.
const mapData = new Uint8ClampedArray(W * H * 4);
for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
  const i = (y * W + x) * 4;
  mapData[i] = Math.round((x * 255) / (W - 1));
  mapData[i + 1] = Math.round(255 - (y * 255) / (H - 1));
  mapData[i + 2] = (Math.floor(x / 12) + Math.floor(y / 9)) % 2 ? 230 : 30;
  mapData[i + 3] = x < 10 && y < 10 ? 0 : x > 60 && y > 30 ? 120 : 255;
}
const bitmapMap = await createImageBitmap(new ImageData(mapData, W, H), { premultiplyAlpha: 'premultiply' });
// Premultiplied as an 8-bit upload holds it.
const premul8 = (data: Uint8ClampedArray, w: number, h: number): Img => {
  const out = new Float64Array(w * h * 4);
  for (let i = 0; i < w * h; i++) { const a = data[i * 4 + 3]; for (let c = 0; c < 3; c++) out[i * 4 + c] = Math.round((data[i * 4 + c] * a) / 255) / 255; out[i * 4 + 3] = a / 255; }
  return { w, h, px: out };
};
const map8 = premul8(mapData, W, H);
const src8 = premul8(src, W, H);
const flat8 = premul8(flat, W, H);
const overBlack = (img: Img): Img => { const out = new Float64Array(img.px.length); for (let i = 0; i < img.w * img.h; i++) { const c = compositePixel('source-alpha', [img.px[i * 4], img.px[i * 4 + 1], img.px[i * 4 + 2], img.px[i * 4 + 3]], BLACK); out.set(c, i * 4); } return { w: img.w, h: img.h, px: out }; };
function checkCompositor(kind: CompositorKind, q: Params, level = 1): { max: number; mean: number } {
  const params = { ...COMPOSITOR_INFO[kind].defaults, ...q };
  compositor.render([{ opacity: 1, layers: [layerOf('src', bitmap)] }, { opacity: level, compositor: { kind, params }, layers: [layerOf('map', bitmapMap)] }], [W, H], 1);
  // At the top level, what is below includes the frame's opaque black background (render starts from it).
  const ref = overBlack(compositePicture(kind, params, overBlack(src8), map8, level));
  return compare((x, y) => texel(ref, Math.floor(x), Math.floor(y)), W, H);
}
const compCases: [string, CompositorKind, Params, number?][] = [
  ['Displacement Map: default', 'displacement-map', {}],
  ['Displacement Map: 30 %/20 %, wrap, X inverted, blue across', 'displacement-map', { scaleH: 0.3, scaleV: 0.2, edge: 'wrap', xInvert: true, xChannel: 'blue' }],
  ['Displacement Map: alpha scales, Level 60 %', 'displacement-map', { scaleH: 0.25, alphaScales: true }, 0.6],
  ['Displacement Map: flipped inputs', 'displacement-map', { scaleH: 0.2, scaleV: 0.15, flip: true }],
  ['Height Map: default', 'height-map', {}],
  ['Height Map: green, inverted, smoothness 4, wrap, elevation 30 %', 'height-map', { channel: 'green', invert: true, smoothness: 4, edge: 'wrap', elevation: 0.3, amplitude: 0.2 }],
  ['Height Map: alpha scales, smoothness 31, flipped', 'height-map', { alphaScales: true, smoothness: 31, flip: true }],
  ['Bump Map (compositor): default', 'bump-map', {}],
  ['Bump Map (compositor): spotlight, blue bumps, Level 70 %', 'bump-map', { light: 'spotlight', source: [0.5, -0.3, 1], destination: [-0.2, 0.2], channel: 'blue', intensity: 0.6, height: 0.8 }, 0.7],
];
// Height Map moves pixels by the slopes of smoothed heights, which magnify the map's storage
// precision (16-bit float targets vs the reference's exact 8-bit values) into sub-pixel position
// differences; where they land on a jump of the gradient's blue sawtooth a pixel differs by a few
// more levels (the mean stays at rounding). Those rows allow 10 levels.
rows.push(...compCases.map(([name, kind, q, level]) => row(`Custom compositor: ${name}`, checkCompositor(kind, q, level ?? 1), kind === 'height-map' ? 10 : TOLERANCE)));
// A parent with a custom compositor: its children's group (the gradient, over transparency) is the
// source, the parent's picture the map; the group then goes over C by Source Alpha.
{
  const params = { ...COMPOSITOR_INFO['displacement-map'].defaults, scaleH: 0.2 };
  compositor.render([
    { opacity: 1, layers: [layerOf('C', bitmapC)] },
    { opacity: 1, compositor: { kind: 'displacement-map', params }, layers: [layerOf('map', bitmapMap)], children: [{ opacity: 1, layers: [layerOf('src', bitmap)] }] },
  ], [W, H], 1);
  const group = compositePicture('displacement-map', params, src8, map8, 1);
  rows.push(row('Custom compositor: parent (Displacement Map) over its child, the group over a flat color', compare((x, y) => compositePixel('source-alpha', texel(group, Math.floor(x), Math.floor(y)), compositePixel('source-alpha', texel(flat8, Math.floor(x), Math.floor(y)), BLACK)), W, H)));
}
// Generator texture cache under pressure: more distinct states than the cache holds (64) in a
// row on one compositor (0.1.3 blacked out here), each identical to the same state rendered by a
// compositor with an empty cache; then the first state again, and a state after rendering at
// another resolution. (The exact comparison is with the uncached render: against the CPU
// reference a few states differ by one of the four antialiasing samples where a cell edge passes
// within float32 precision of a sample point, a property of the reference, not of the cache.)
{
  const states = Array.from({ length: 80 }, (_, i) => ({ cell: [6 + (i % 17), 5 + (i % 11)], rotation: i * 4, color1: [1, (i % 7) / 6, 0, 1], color2: [0, 0.2, (i % 5) / 4, 1] }));
  const shared = gcompRef.c;
  const pictures = states.map((q) => { checkGenerator('checkerboard', q); return shared.readPixels().slice(); });
  let worst = 0;
  states.forEach((q, i) => {
    const fresh = new Compositor(new OffscreenCanvas(GW, GH));
    gcompRef.c = fresh;
    checkGenerator('checkerboard', q);
    const ref = fresh.readPixels();
    gcompRef.c = shared;
    fresh.dispose();
    for (let k = 0; k < ref.length; k++) worst = Math.max(worst, Math.abs(ref[k] - pictures[i][k]));
  });
  rows.push(row('Generator cache: 80 checkerboard states in a row, each identical to an uncached render', { max: worst, mean: 0 }, 0));
  rows.push(row('Generator cache: the first state again after 80 (vs the reference)', checkGenerator('checkerboard', states[0])));
  const fr: [number, number] = [GW, GH];
  const params = { ...generatorDefaults('color-gradient'), angle: 15 } as never;
  gcompRef.c.render([{ opacity: 1, layers: [{ key: 'gen:g', version: 'r', source: () => null, generate: generatedUniforms('color-gradient', params, fr), srcSize: fr, orientation: 0, placement: placement(defaultPanState(fr, fr), fr, fr, true), pre: [], effects: [], opacity: 1, mode: 'over', weight: 1 }] }], fr, 0.5);
  rows.push(row('Generator cache: correct at full size after a half-size render', checkGenerator('checkerboard', states[1])));
  const stats = gcompRef.c.cacheStats();
  rows.push(`<tr><td>Generator cache bounded: ${stats.count} textures, ${(stats.bytes / 1048576).toFixed(1)} MiB</td><td></td><td></td><td class="${stats.count <= 64 ? 'pass' : 'fail'}">${stats.count <= 64 ? 'pass' : 'FAIL'}</td></tr>`);
}
// Wide blurs at a fraction of the size (0.2.5) against the same blurs at full size (which the
// rows above check against the reference): a hard picture — noise, hard edges, a bright edge
// column, transparency — at a size where the fraction is used. Both are 8-bit read-backs, so a
// difference of one level is rounding.
{
  const [BW, BH] = [960, 540];
  const hard = new Uint8ClampedArray(BW * BH * 4);
  let seed = 1;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let y = 0; y < BH; y++) for (let x = 0; x < BW; x++) {
    const i = (y * BW + x) * 4;
    const block = (Math.floor(x / 120) + Math.floor(y / 90)) % 2;
    for (let c = 0; c < 3; c++) hard[i + c] = x > BW - 3 ? 255 : block ? 255 * rnd() : c === 1 ? 250 : 10;
    hard[i + 3] = x > 400 && x < 520 && y > 200 && y < 330 ? 0 : 255;
  }
  const pic = await createImageBitmap(new ImageData(hard, BW, BH), { premultiplyAlpha: 'premultiply' });
  const big = new Compositor(new OffscreenCanvas(BW, BH));
  const bpl = placement(defaultPanState([BW, BH], [BW, BH]), [BW, BH], [BW, BH], true);
  const layer = (effects: Effect[]): LayerInput => ({ key: 'hard', version: '1', source: () => pic, srcSize: [BW, BH], orientation: 0, placement: bpl, pre: [], effects, opacity: 1, mode: 'over', weight: 1 });
  const both = (tracks: TrackInput[]): { max: number; mean: number } => {
    const at = (full: boolean) => { big.fullBlursForTest = full; big.render(tracks, [BW, BH], 1); return big.readPixels().slice(); };
    const a = at(true);
    const b = at(false);
    let max = 0; let sum = 0;
    for (let k = 0; k < a.length; k++) { const d = Math.abs(a[k] - b[k]); sum += d; if (d > max) max = d; }
    return { max, mean: sum / a.length };
  };
  const one = (...effects: Effect[]) => both([{ opacity: 1, layers: [layer(effects)] }]);
  // (At 100 % both are the reduced one: the full-size shader thins its samples there and is up to 2.9 levels from the exact kernel, the reduced one 0.09.)
  for (const r of [0.03, 0.05, 0.1, 0.3, 1]) rows.push(row(`Wide blur, reduced against full size: Gaussian Blur ${r * 100} %`, one(fx('gaussian-blur', { horizontal: r, vertical: r })), 1));
  rows.push(row('Wide blur, reduced against full size: Gaussian Blur, across only, red kept', one(fx('gaussian-blur', { horizontal: 0.2, vertical: 0, red: false })), 1));
  rows.push(row('Wide blur, reduced against full size: Gaussian Blur, a narrow axis and a wide one', one(fx('gaussian-blur', { horizontal: 0.01, vertical: 0.4 })), 1));
  rows.push(row('Wide blur, reduced against full size: Glow', one(fx('glow', { radius: 1, threshold: 0.2 })), 1));
  rows.push(row('Wide blur, reduced against full size: Unsharp Mask', one(fx('unsharp-mask', { radius: 0.5, amount: 1 })), 2));
  rows.push(row('Wide blur, reduced against full size: Soft Contrast, diffusion', one(fx('soft-contrast-2', { diffusion: 100 })), 1));
  const shadow: HaloLook = { ...DEFAULT_SHADOW, blur: 0.8, intensity: 1 };
  rows.push(row('Wide blur, reduced against full size: 2D Shadow', both([{ opacity: 1, layers: [layer([])], motion: { box: { ...IDENTITY_BOX, w: 0.5, h: 0.5 }, shadow } }]), 1));
  big.dispose();
}
finish();

/** Writes the table and the page's result. */
function finish(): void {
  const gl = (new OffscreenCanvas(1, 1).getContext('webgl2') as WebGL2RenderingContext);
  const info = gl.getExtension('WEBGL_debug_renderer_info');
  document.getElementById('out')!.innerHTML =
    `<p>Renderer: ${info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)} · float targets: ${compositor.usesFloatTargets}</p>` +
    `<table><tr><th>Case</th><th>Max diff</th><th>Mean diff</th><th>Result</th></tr>${rows.join('')}</table>`;
  document.title = rows.every((r) => r.includes('class="pass"')) ? 'PASS' : 'FAIL';
}
