import { test } from 'node:test';
import assert from 'node:assert/strict';
import { animateEffect, animateEffectParam, createEffect, effectParams, keyEffectAt, setEffectParamsAt, stopEffectParam, type HslParams, type VignetteParams } from '../src/core/effects.ts';
import { channelsFromGrouped, paramsAt, writeParamsAt, type Params } from '../src/core/params.ts';
import { evaluate } from '../src/core/anim.ts';
import { S } from './helpers.ts';

test('parameters animate independently: keys in one never add keys to another', () => {
  let fx = animateEffect(createEffect('hsl'), 0);
  fx = setEffectParamsAt(fx, 2 * S, { hue: 0.5 });
  fx = setEffectParamsAt(fx, 3 * S, { hue: 0.25 });
  fx = setEffectParamsAt(fx, 5 * S, { saturation: 0 });
  assert.deepEqual(fx.anim!.hue.map((k) => k.time), [0, 2 * S, 3 * S]);
  assert.deepEqual(fx.anim!.saturation.map((k) => k.time), [0, 5 * S]);
  assert.deepEqual(fx.anim!.lightness.map((k) => k.time), [0]);
  const at = (t: number) => effectParams(fx, t) as HslParams;
  assert.ok(Math.abs(at(S).hue - 0.25) < 1e-12);
  assert.ok(Math.abs(at(2.5 * S).saturation - 0.5) < 1e-12, 'saturation interpolates over its own two keys');
  assert.equal(at(4 * S).hue, 0.25);
});

test('only changed parameters are written; static parameters change everywhere', () => {
  const fx = animateEffectParam(createEffect('hsl'), 'hue', 0);
  const next = setEffectParamsAt(fx, 2 * S, { hue: 0.4, saturation: 0.3, lightness: 1 });
  assert.equal(next.anim!.hue.length, 2);
  assert.equal(next.anim!.saturation, undefined);
  assert.equal((next.params as HslParams).saturation, 0.3, 'a static parameter changes everywhere');
  assert.equal((next.params as HslParams).lightness, 1);
  assert.equal(setEffectParamsAt(next, 2 * S, effectParams(next, 2 * S)), next, 'writing the same values changes nothing');
});

test('stopping one parameter keeps its value at the cursor and leaves the others animated', () => {
  let fx = animateEffect(createEffect('vignette'), 0);
  fx = setEffectParamsAt(fx, 4 * S, { outer: 2, center: [0.2, 0.8] });
  const off = stopEffectParam(fx, 'center', 2 * S);
  assert.deepEqual((off.params as VignetteParams).center.map((v) => Number(v.toFixed(12))), [0.35, 0.65]);
  assert.equal(off.anim!.center, undefined);
  assert.equal(off.anim!.outer.length, 2);
});

test('a split key in every animated parameter changes nothing', () => {
  let fx = animateEffect(createEffect('hsl'), 0);
  fx = { ...fx, anim: { ...fx.anim!, hue: fx.anim!.hue.map((k) => ({ ...k, interp: 'smooth' as const })) } };
  fx = setEffectParamsAt(fx, 3 * S, { hue: 0.9, saturation: 0.2 });
  const keyed = keyEffectAt(fx, 1.3 * S);
  for (const id of ['hue', 'saturation', 'lightness']) assert.ok(keyed.anim![id].some((k) => k.time === 1.3 * S));
  for (let t = 0; t <= 3 * S; t += S / 9) {
    const a = effectParams(fx, t) as HslParams;
    const b = effectParams(keyed, t) as HslParams;
    for (const k of ['hue', 'saturation', 'lightness'] as const) assert.ok(Math.abs(a[k] - b[k]) < 1e-12, `${k} at ${t}`);
  }
});

test('grouped keys convert to channels that evaluate identically, including spans and switches', () => {
  const keys = [
    { time: 0, interp: 'sharp' as const, span: [0.3, 0.9] as [number, number], params: { a: 0, v: [0, 1], b: false } as Params },
    { time: 10, interp: 'hold' as const, params: { a: 1, v: [1, 0], b: true } as Params },
    { time: 20, interp: 'fast' as const, params: { a: 3, v: [2, 2], b: false } as Params },
    { time: 30, interp: 'linear' as const, params: { a: -1, v: [0, 0], b: true } as Params },
  ];
  const ch = channelsFromGrouped(keys, ['a', 'v', 'b']);
  for (let t = -5; t <= 35; t += 0.25) {
    const grouped = evaluate(keys, t, (k) => k.params);
    const got = paramsAt({ a: 0, v: [0, 0], b: false }, ch, t);
    assert.deepEqual(got, grouped, `at ${t}`);
  }
  assert.deepEqual(ch.a[0].span, [0.3, 0.9]);
  const mid = writeParamsAt({ a: 0, v: [0, 0], b: false }, ch, 5, { a: 0.5 });
  assert.equal(mid.anim!.v.length, 4, 'other channels untouched');
  assert.equal(mid.anim!.a.length, 5);
});
