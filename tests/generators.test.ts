import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generatePixel, generatorDefaults, gradientT, sanitizeGeneratorParams } from '../src/core/generators.ts';
import { duplicateEvents, insertGenerator, splitEvents, updateEvent } from '../src/core/edit.ts';
import type { GeneratedSource, Project, VideoEvent } from '../src/core/model.ts';
import { sourceBounds } from '../src/core/model.ts';
import { paramsAt, animateParam, writeParamsAt } from '../src/core/params.ts';
import { S, sampleProject } from './helpers.ts';

const near = (a: number[], b: number[], eps = 1e-9) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= eps, `${a} ≈ ${b}`));

test('solid color is the color, premultiplied', () => {
  near(generatePixel('solid-color', { color: [1, 0.5, 0, 0.5] }, 3.5, 7.5, 100, 50), [0.5, 0.25, 0, 0.5]);
});

test('linear gradients span the frame along their angle; radial ones reach the corners at size 1', () => {
  const q = generatorDefaults('color-gradient');
  assert.ok(Math.abs(gradientT(q, 0, 540, 1920, 1080)) < 1e-12);
  assert.ok(Math.abs(gradientT(q, 1920, 540, 1920, 1080) - 1) < 1e-12);
  assert.ok(Math.abs(gradientT({ ...q, angle: 90 }, 960, 1080, 1920, 1080) - 1) < 1e-12);
  assert.ok(Math.abs(gradientT({ ...q, mode: 'radial' }, 0, 0, 1920, 1080) - 1) < 1e-12);
  near(generatePixel('color-gradient', q, 960, 540, 1920, 1080), [0.5, 0.5, 0.5, 1]);
  // Straight-alpha interpolation: fading to a transparent color keeps the hue.
  const fade = generatePixel('color-gradient', { ...q, color1: [1, 0, 0, 1], color2: [1, 0, 0, 0] }, 960, 540, 1920, 1080);
  near(fade, [0.5, 0, 0, 0.5]);
});

test('checkerboard cells alternate and average at their edges', () => {
  const q = generatorDefaults('checkerboard');
  near(generatePixel('checkerboard', q, 960 + 60, 540 + 60, 1920, 1080), [1, 1, 1, 1]);
  near(generatePixel('checkerboard', q, 960 + 180, 540 + 60, 1920, 1080), [0, 0, 0, 1]);
  near(generatePixel('checkerboard', q, 960, 540 + 60, 1920, 1080), [0.5, 0.5, 0.5, 1], 1e-9);
});

test('shapes cover their inside, antialias over one pixel and respect opacity', () => {
  const q = { ...generatorDefaults('shapes'), size: [100, 50], center: [0.5, 0.5] };
  near(generatePixel('shapes', q, 960, 540, 1920, 1080), [1, 1, 1, 1]);
  near(generatePixel('shapes', q, 960 + 49.5, 540, 1920, 1080), [1, 1, 1, 1]);
  near(generatePixel('shapes', q, 960 + 50.5, 540, 1920, 1080), [0, 0, 0, 0]);
  near(generatePixel('shapes', q, 960 + 50, 540, 1920, 1080), [0.5, 0.5, 0.5, 0.5]);
  const el = { ...q, shape: 'ellipse', size: [200, 200], opacity: 0.5 };
  near(generatePixel('shapes', el, 960, 540, 1920, 1080), [0.5, 0.5, 0.5, 0.5]);
  near(generatePixel('shapes', el, 960 + 120, 540, 1920, 1080), [0, 0, 0, 0]);
  near(generatePixel('shapes', el, 960 + 100, 540, 1920, 1080), [0.25, 0.25, 0.25, 0.25], 0.02);
});

test('generator parameters are validated and clamped', () => {
  assert.deepEqual(sanitizeGeneratorParams('solid-color', { color: [2, -1, 0.5, 1], extra: 1 }), { color: [1, 0, 0.5, 1] });
  assert.equal(sanitizeGeneratorParams('shapes', { shape: 'star' }).shape, 'rectangle');
  assert.equal(sanitizeGeneratorParams('text', { color: 'red' }).color, '#ffffff');
});

test('generated events: any length, independent duplicates, animation survives splits exactly', () => {
  let { project, id } = insertGenerator(sampleProject(), 'shapes', 0);
  const e = () => project.tracks[0].events.find((x) => x.id === id) as VideoEvent;
  assert.equal(e().length, 5 * S);
  assert.equal(sourceBounds(project, e())[1], Infinity);
  project = updateEvent<VideoEvent>(project, id, (ev) => {
    const src = ev.source as GeneratedSource;
    const anim = animateParam(src.params, src.anim, 'center', 0);
    const w = writeParamsAt(src.params, anim, 4 * S, { center: [0.9, 0.1] });
    return { ...ev, source: { ...src, params: w.params, anim: w.anim } };
  });
  const before = e().source as GeneratedSource;
  const split = splitEvents(project, null, 1.7 * S);
  const right = split.project.tracks[0].events.find((x) => x.id === split.rightIds[0]) as VideoEvent;
  const rs = right.source as GeneratedSource;
  assert.ok(rs.anim!.center.some((k) => k.time === right.offset));
  for (let t = 1.7 * S; t < 5 * S; t += S / 5) near(paramsAt(rs.params, rs.anim, t).center as number[], paramsAt(before.params, before.anim, t).center as number[], 1e-12);
  const dup = duplicateEvents(project, [id]);
  const copy = dup.project.tracks[0].events.find((x) => x.id === dup.ids[0]) as VideoEvent;
  assert.notEqual(copy.source, e().source);
  assert.deepEqual(copy.source, e().source);
});

export type { Project };
