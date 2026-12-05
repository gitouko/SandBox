import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyChain, applyHsl, applyInvert, createEffect, defaultParams, hslToRgb, rgbToHsl, sanitizeEffectParams, vignetteShare, type Effect, type RGB } from '../src/core/effects.ts';

const near = (a: number[], b: number[], eps = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${a} ≈ ${b}`));

test('HSL conversion round-trips and handles achromatic colors', () => {
  for (const c of [[1, 0, 0], [0.2, 0.5, 0.9], [0.5, 0.5, 0.5], [0, 0, 0], [1, 1, 1], [0.9, 0.1, 0.4]] as RGB[]) near(hslToRgb(rgbToHsl(c)), c);
  assert.deepEqual(rgbToHsl([0.5, 0.5, 0.5]), [0, 0, 0.5]);
  near(rgbToHsl([0, 1, 0]), [1 / 3, 1, 0.5]);
});

test('HSL Adjust: identity, hue wrap, desaturate, lightness clamp', () => {
  const id = defaultParams('hsl');
  near(applyHsl([0.3, 0.6, 0.1], id), [0.3, 0.6, 0.1]);
  near(applyHsl([1, 0, 0], { ...id, hue: 1 / 3 }), [0, 1, 0]);
  near(applyHsl([1, 0, 0], { ...id, hue: 0.999999 + 1 / 3 }), [0, 1, 0], 1e-4);
  near(applyHsl([0.2, 0.6, 0.4], { ...id, saturation: 0 }), [0.4, 0.4, 0.4]);
  near(applyHsl([0.5, 0.5, 0.5], { ...id, lightness: 2 }), [1, 1, 1]);
  near(applyHsl([0.8, 0.2, 0.2], { ...id, saturation: 2 }), [1, 0, 0], 1e-9);
});

test('Invert blends toward the opposite: full, half and none', () => {
  near(applyInvert([0.2, 0.7, 1], { amount: 1 }), [0.8, 0.3, 0]);
  near(applyInvert([0.2, 0.7, 1], { amount: 0.5 }), [0.5, 0.5, 0.5]);
  near(applyInvert([0.2, 0.7, 1], { amount: 0 }), [0.2, 0.7, 1]);
  near(applyInvert([0.2, 0.7, 1], { amount: 0.6 }), [0.2 * 0.4 + 0.8 * 0.6, 0.7 * 0.4 + 0.3 * 0.6, 0.4]);
});

test('Vignette: clear middle, full color at the outer radius, inverted and transparent colors', () => {
  const p = defaultParams('vignette');
  const [w, h] = [1920, 1080];
  assert.equal(vignetteShare(960, 540, w, h, p), 0);
  assert.equal(vignetteShare(0, 0, w, h, p), 1);
  const edge = vignetteShare(1920, 540, w, h, p);
  assert.ok(edge > 0 && edge < 1);
  assert.equal(vignetteShare(960, 540, w, h, { ...p, invert: true }), 1);
  assert.equal(vignetteShare(0, 0, w, h, { ...p, color: [0, 0, 0, 0.5] }), 0.5);
  assert.equal(vignetteShare(960 + 500, 540, w, h, { ...p, inner: 0.9 }), 0);
  // Wider aspect reaches farther across than up.
  const wide = { ...p, aspect: 2 };
  assert.ok(vignetteShare(960 + 700, 540, w, h, wide) < vignetteShare(960, 540 + 700, w, h, wide));
});

test('effect order changes the result and bypass skips an effect', () => {
  const inv = createEffect('invert');
  const hsl: Effect = { ...createEffect('hsl'), kind: 'hsl', params: { hue: 0, saturation: 1, lightness: 0.5 } } as Effect;
  const px: [number, number, number, number] = [0.8, 0.4, 0.2, 1];
  const a = applyChain(px, [inv, hsl], 0, 0, 10, 10);
  const b = applyChain(px, [hsl, inv], 0, 0, 10, 10);
  assert.notDeepEqual(a, b);
  near(applyChain(px, [{ ...inv, bypass: true }], 0, 0, 10, 10), px);
  assert.equal(applyChain([0.5, 0.5, 0.5, 0.25], [inv], 0, 0, 10, 10)[3], 0.25, 'alpha is preserved');
});

test('loaded effect parameters are clamped to their ranges', () => {
  assert.deepEqual(sanitizeEffectParams('hsl', { hue: 5, saturation: -1, lightness: Number.NaN }), { hue: 1, saturation: 0, lightness: 1 });
  assert.deepEqual(sanitizeEffectParams('vignette', { center: [2, -1], color: [1, 2, 0, 0.5], invert: 'yes' }), { ...defaultParams('vignette'), center: [1, 0], color: [1, 1, 0, 0.5] });
  assert.deepEqual(createEffect('invert', { amount: 0.25 }).params, { amount: 0.25 });
});
