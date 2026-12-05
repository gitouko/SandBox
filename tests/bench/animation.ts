/**
 * Measurement (not a test): cost of evaluating animation, which preview,
 * playback and export do per event per frame. Run with:
 * node tests/bench/animation.ts
 */
import { addKey, evalPan, setKeyInterp } from '../../src/core/pancrop.ts';
import { animateEffect, createEffect, effectAt, setEffectParamsAt } from '../../src/core/effects.ts';
import { defaultPanCrop } from '../../src/core/pancrop.ts';
import type { PanCrop } from '../../src/core/model.ts';

function time(label: string, n: number, fn: (i: number) => unknown): void {
  for (let i = 0; i < 2000; i++) fn(i);
  const t0 = performance.now();
  let sink = 0;
  for (let i = 0; i < n; i++) sink += fn(i) ? 1 : 0;
  const ns = ((performance.now() - t0) / n) * 1e6;
  console.log(`${label}: ${ns.toFixed(0)} ns per evaluation${sink < 0 ? '' : ''}`);
}

const still = defaultPanCrop([1920, 1080], [1920, 1080]);
let two: PanCrop = addKey(still, 1_000_000);
two = { ...two, keys: two.keys.map((k, i) => (i ? { ...k, x: 100 } : k)) };
const smooth = setKeyInterp(two, 0, 'smooth');
let many: PanCrop = still;
for (let i = 1; i <= 1000; i++) many = addKey({ ...many, keys: many.keys.map((k) => ({ ...k })) }, i * 1000);
many = { ...many, keys: many.keys.map((k, i) => ({ ...k, x: i % 7, interp: (['linear', 'fast', 'slow', 'smooth', 'sharp', 'hold'] as const)[i % 6] })) };
const sub = addKey(smooth, 333_333);

time('Pan/Crop, one key (static)', 1e6, (i) => evalPan(still, i % 1_000_000));
time('Pan/Crop, two keys, linear', 1e6, (i) => evalPan(two, i % 1_000_000));
time('Pan/Crop, two keys, smooth', 1e6, (i) => evalPan(smooth, i % 1_000_000));
time('Pan/Crop, smooth split by an inserted key (span)', 1e6, (i) => evalPan(sub, i % 1_000_000));
time('Pan/Crop, 1001 keys, mixed curves', 1e6, (i) => evalPan(many, (i * 7919) % 1_001_000));
const fxStatic = createEffect('vignette');
let fxAnim = animateEffect(createEffect('vignette'), 0);
fxAnim = setEffectParamsAt(fxAnim, 1_000_000, { ...fxAnim.params, outer: 2, color: [1, 0, 0, 1] } as never);
time('Vignette, static', 1e6, (i) => effectAt(fxStatic, i % 1_000_000));
time('Vignette, two keys', 1e6, (i) => effectAt(fxAnim, i % 1_000_000));
