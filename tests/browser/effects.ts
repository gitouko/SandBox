/**
 * Browser check: WebGL compositor output vs the CPU reference effect math.
 * Open /tests/browser/effects.html from `npm run dev`. Differences of a
 * couple of 8-bit levels are rounding; larger ones indicate a shader bug or
 * a GPU precision problem.
 */
import { Compositor, type LayerInput } from '../../src/render/compositor.ts';
import { animateEffect, applyChain, createEffect, effectAt, setEffectParamsAt, type Effect } from '../../src/core/effects.ts';
import { defaultPanState, placement } from '../../src/core/pancrop.ts';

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
  const layer: LayerInput = { key: 'src', version: '1', source: () => bitmap, srcSize: [W, H], orientation: 0, placement: pl, effects, opacity: 1, mode: 'over', weight: 1 };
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
  ['Vignette custom', [fx('vignette', { outer: 0.8, inner: 0.3, aspect: 2, cx: 0.3, cy: 0.6, rotation: 30, feather: 3, color: [0.9, 0.2, 0.1, 0.8] })]],
  ['Vignette inverted', [fx('vignette', { invert: true, feather: 8 })]],
  ['Invert then HSL', [fx('invert', {}), fx('hsl', { hue: 0.5, saturation: 1.5 })]],
  ['HSL then Invert', [fx('hsl', { hue: 0.5, saturation: 1.5 }), fx('invert', {})]],
  ['Bypassed Invert', [{ ...fx('invert', {}), bypass: true }]],
  // Animated: what the renderer receives at a time between two keys (effectAt), rendered like any static effect.
  ['Vignette animated, 30 % between keys', [effectAt(setEffectParamsAt(animateEffect(fx('vignette', {}), 0), 1000, { ...fx('vignette', { outer: 0.4, color: [1, 0, 0, 1] }).params }), 300)]],
];
const rows = cases.map(([name, effects]) => {
  const r = check(effects);
  const pass = r.max <= TOLERANCE;
  return `<tr><td>${name}</td><td>${r.max.toFixed(2)}</td><td>${r.mean.toFixed(3)}</td><td class="${pass ? 'pass' : 'fail'}">${pass ? 'pass' : 'FAIL'}</td></tr>`;
});
const gl = (new OffscreenCanvas(1, 1).getContext('webgl2') as WebGL2RenderingContext);
const info = gl.getExtension('WEBGL_debug_renderer_info');
document.getElementById('out')!.innerHTML =
  `<p>Renderer: ${info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)} · float targets: ${compositor.usesFloatTargets}</p>` +
  `<table><tr><th>Case</th><th>Max diff</th><th>Mean diff</th><th>Result</th></tr>${rows.join('')}</table>`;
document.title = rows.every((r) => r.includes('class="pass"')) ? 'PASS' : 'FAIL';
