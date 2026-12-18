/**
 * 0.2.6's Video FX as models: identities, presets in range, format 12, neutral settings, the
 * effects that replaced older ones, look-up tables as untrusted input, time-dependent effects,
 * and the rules that can be stated exactly. (GPU against CPU: `tests/browser/effects.ts`.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyImage, createEffect, effectAt, EFFECT_SINCE, isRetired, upgradeEffect, type Effect, type Picture } from '../src/core/effects.ts';
import { CLOCK_KINDS, KINDS_026, REVISED_026, linked026, meshAtRest, remesh } from '../src/core/effects026Info.ts';
import { RUNS_026, apply026, flickerFrames, plan026, timecodeText } from '../src/core/effects026.ts';
import { SHADERS_026 } from '../src/render/shaders026.ts';
import { componentById, componentsOf } from '../src/core/components.ts';
import { LUT_PREFIX, LutError, applyLut, lutOf, lutValue, parseCube } from '../src/core/lut.ts';
import { insertGenerator, updateEvent } from '../src/core/edit.ts';
import { createProject, type Project, type VideoEvent } from '../src/core/model.ts';
import type { Params } from '../src/core/params.ts';
import { TICKS_PER_SECOND } from '../src/core/time.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';

const [W, H] = [48, 32];
const picture = (): Picture => {
  const px = new Float64Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = [x / (W - 1), y / (H - 1), x > W / 2 ? 0.9 : 0.2];
    for (let k = 0; k < 3; k++) px[(y * W + x) * 4 + k] = c[k];
    px[(y * W + x) * 4 + 3] = 1;
  }
  return { w: W, h: H, px } as Picture;
};
const worst = (a: Picture, b: Picture) => { let m = 0; for (let i = 0; i < a.px.length; i++) m = Math.max(m, Math.abs(a.px[i] - b.px[i])); return m; };
const fx = (kind: string, params: Params = {}) => createEffect(kind as Effect['kind'], params as never);
const P = (f: Effect) => f.params as unknown as Params;
const holding = (effects: Effect[]): Project => {
  const p = insertGenerator(createProject(), 'solid-color', 0);
  return updateEvent<VideoEvent>(p.project, p.id, (e) => ({ ...e, effects }));
};
const clock = (s: number) => ({ since: s * TICKS_PER_SECOND, ruler: s * TICKS_PER_SECOND, fps: 30 });
const cube = (n: number, f: (r: number, g: number, b: number) => number[]) => {
  let t = `TITLE "test"\nLUT_3D_SIZE ${n}\n`;
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) t += `${f(r / (n - 1), g / (n - 1), b / (n - 1)).join(' ')}\n`;
  return t;
};

test('Every 0.2.6 effect: an identity, a place in the catalogue, presets in range, saved in format 12 and refused before', () => {
  assert.equal(KINDS_026.length, 47, 'thirty new ones and seventeen corrected');
  assert.deepEqual([...RUNS_026].sort(), [...SHADERS_026].filter((r) => RUNS_026.includes(r)).sort(), 'every reference pass has its shader');
  for (const kind of KINDS_026) {
    const c = componentById(kind, 'video-fx')!;
    assert.ok(c && !c.retired && c.description.length > 20 && c.presets.length > 0, kind);
    assert.equal(EFFECT_SINCE[kind], 12, kind);
    for (const preset of c.presets) {
      const e = fx(kind, preset.params);
      for (const [id, v] of Object.entries(preset.params)) assert.deepEqual(P(e)[id], v, `${kind}, ${preset.name}, ${id}: within its control's range`);
      for (const pass of plan026(kind, { ...P(e), time: 1.25, ruler: 1.25, fps: 30 }, 1920, 1080)) assert.ok((pass.p ?? []).length <= 40 && (pass.p ?? []).every(Number.isFinite), `${kind}, ${preset.name}: finite numbers for the shader`);
    }
    const q = holding([fx(kind)]);
    const text = serializeProject(q, 'test');
    assert.deepEqual(parseProjectFile(text).project, q);
    const old = JSON.parse(text); old.version = 11;
    assert.throws(() => parseProjectFile(JSON.stringify(old)), /kind/, `${kind} is not in format 11`);
  }
  // 0.2.7 adds Scene Rotation and Dual Fish Eye Stitching (`effects027.test.ts`).
  assert.equal(componentsOf('video-fx').length, 74);
});

test('Corrected effects replace the older ones on request only, keeping what they were', () => {
  for (const [old, next] of Object.entries(REVISED_026)) {
    if (old === 'tv-simulator') continue;
    assert.ok(isRetired(old as never), old);
    const before = fx(old);
    assert.equal(before.kind, old, 'the old effect still opens and draws as it did');
    const up = upgradeEffect(before, 0);
    assert.equal(up.kind, next);
  }
  const tv = upgradeEffect(fx('tv-simulator-2', { lineSync: 0.4, interlacing: 0.3 }), 0);
  assert.equal(P(tv).lineSync, 0.4);
  assert.equal(P(tv).interlacing, 0.3);
});

test('Neutral settings change nothing', () => {
  const src = picture();
  const same: [string, Params][] = [['tv-simulator-3', { detailZoom: 0, apertureGrill: 0, interlacing: 0, lineSync: 1, verticalSync: 1, scanPhasing: 0, phosphorescence: 0, static: 0 }],
    ['levels-2', {}], ['color-corrector-2', {}], ['color-balance', {}], ['mesh-warp', {}], ['color-grading', {}], ['offset-wrap', {}], ['lut-filter', {}]];
  for (const [kind, q] of same) assert.ok(worst(applyImage(src, fx(kind, q)), src) < 1 / 512, kind);
});

test('TV Simulator follows the event\'s clock: Vertical sync rolls whole lines, and the same moment always draws the same picture', () => {
  const src = picture();
  const at = (t: number) => applyImage(src, effectAt(fx('tv-simulator-3', { detailZoom: 0, apertureGrill: 0, interlacing: 0, lineSync: 1, verticalSync: 0.5, scanPhasing: 0, phosphorescence: 0, static: 0 }), 0, clock(t)));
  // Half sync: one frame height a second, up or down by the model's own rule.
  const half = at(0.25);
  for (let x = 0; x < W; x++) assert.equal(half.px[x * 4 + 1], src.px[(8 * W + x) * 4 + 1], 'a quarter of a second at half sync: a quarter of the height');
  const noisy = fx('tv-simulator-3', { static: 0.5, lineSync: 0.3 });
  const draw = (t: number) => applyImage(src, effectAt(noisy, 0, clock(t)));
  assert.equal(worst(draw(0.4), draw(0.4)), 0);
  assert.ok(worst(draw(0.4), draw(0.5)) > 0.01);
  for (const k of CLOCK_KINDS) assert.ok(KINDS_026.includes(k as never), k);
});

test('Look-up tables: .cube files are read, bounded and refused with a reason; values survive their text form', () => {
  const inverse = parseCube(cube(5, (r, g, b) => [1 - r, 1 - g, 1 - b]), 'inverse');
  for (const tetra of [true, false]) assert.ok(applyLut(inverse, [0.2, 0.5, 0.9], tetra).every((v, i) => Math.abs(v - [0.8, 0.5, 0.1][i]) < 1e-3));
  const text = lutValue(inverse);
  assert.ok(text.startsWith(LUT_PREFIX));
  assert.ok(applyLut(lutOf(text)!, [0.1, 0.2, 0.3], true).every((v, i) => Math.abs(v - [0.9, 0.8, 0.7][i]) < 1e-3));
  for (const bad of ['', 'LUT_3D_SIZE 0\n', 'LUT_3D_SIZE 999\n', 'LUT_3D_SIZE 2\n0 0 0\n', 'LUT_3D_SIZE 2\n' + '0 0 nan\n'.repeat(8), 'LUT_1D_SIZE 99999999\n', cube(2, () => [0, 0, 0]) + '1 1 1\n']) assert.throws(() => parseCube(bad), LutError, JSON.stringify(bad.slice(0, 30)));
  for (const bad of ['cube:', 'cube:{}', 'cube:{"size":4}\nAAAA', `cube:{"dim":3,"size":65}\n${'A'.repeat(16)}`, 'cube:{"dim":3,"size":1e9}\nAA==', 'plain text']) assert.equal(lutOf(bad), null, bad);
});

test('A project file keeps each look-up table once and refuses a damaged one', () => {
  const lut = lutValue(parseCube(cube(9, (r, g, b) => [r * r, g, b]), 'curve'));
  const p = holding(Array.from({ length: 12 }, () => fx('lut-filter', { lut })));
  const text = serializeProject(p, 'test');
  assert.ok(text.length < lut.length * 2, 'twelve effects, one table');
  assert.deepEqual(parseProjectFile(text).project, p);
  const doc = JSON.parse(text);
  assert.equal(Object.keys(doc.tables).length, 1);
  for (const bad of [{ '@table:1': 'not a table' }, { other: lut }, [lut], { '@table:1': 5 }]) assert.throws(() => parseProjectFile(JSON.stringify({ ...doc, tables: bad })));
  assert.equal(serializeProject(holding([fx('invert')]), 'test').includes('"tables"'), false, 'files without tables stay as they were');
});

test('Timecode counts in every format', () => {
  assert.equal(timecodeText('time-frames', 3661.5, 30), '01:01:01.15');
  assert.equal(timecodeText('frames', 2, 30), '60.000');
  assert.match(timecodeText('time', 3661.5, 30), /^01:01:01[.,]500$/);
});

test('Linked controls and the mesh keep their parts consistent', () => {
  const rest = meshAtRest(4, 4);
  const pulled = [...rest]; pulled[0] += 0.1;
  const finer = remesh(pulled, 4, 4, 8, 8);
  assert.equal(finer.length, meshAtRest(8, 8).length);
  assert.ok(Math.abs(finer[0] - pulled[0]) < 1e-9, 'a moved corner stays where it was put');
  const wb = fx('white-balance');
  const patch = linked026('white-balance', P(wb), { temperature: 3200 } as Params);
  assert.ok(Object.keys(patch).length > 1, 'a temperature sets its neutral color too');
});

test('Flicker Control reads a bounded window of neighbouring frames', () => {
  for (const w of [1, 4, 8, 100]) {
    const f = flickerFrames(w, 0.5);
    assert.ok(f.length <= 17 && f.every((x) => Number.isInteger(x.offset) && x.weight >= 0), `${w}`);
  }
});

test('Every effect keeps a finite picture on one-pixel and wide frames', () => {
  for (const kind of KINDS_026) for (const [w, h] of [[1, 1], [33, 2]]) {
    const img = { w, h, px: new Float64Array(w * h * 4).fill(0.5) } as Picture;
    for (const preset of componentById(kind, 'video-fx')!.presets.slice(0, 2)) {
      const out = apply026(img, kind, { ...P(fx(kind, preset.params)), time: 0.5, ruler: 0.5, fps: 30 });
      assert.ok(out.w === w && out.h === h && out.px.every(Number.isFinite), `${kind}, ${preset.name}, ${w} × ${h}`);
    }
  }
});

/** What a pixel of a corrected warp reads: a picture whose red and green are its own place. */
const places = (kind: Parameters<typeof apply026>[1], params: Record<string, unknown>, w: number, h: number) => {
  const px = new Float64Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([(x + 0.5) / w, (y + 0.5) / h, 0, 1], (y * w + x) * 4);
  const out = apply026({ px, w, h }, kind, { ...P(fx(kind, params as never)) });
  return (x: number, y: number) => { const i = (Math.floor(y) * w + Math.floor(x)) * 4; return [out.px[i] * w, out.px[i + 1] * h]; };
};

test('Swirl, Spherize and Pinch/Punch move the picture as VEGAS\'s render of THE EPICNESS OF FLIPPY shows', () => {
  const [w, h] = [384, 216];
  // Swirl at 1: 15 (1 − r)² radians round the middle, r counted in the ellipse the frame holds. Halfway out: 3.75.
  const swirl = places('swirl-2', { amount: 1 }, w, h);
  const [x, y] = swirl(w / 2 + w / 4, h / 2);
  const turn = 15 * 0.25;
  assert.ok(Math.abs(x - (w / 2 + Math.cos(turn) * (w / 4))) < 2 && Math.abs(y - (h / 2 - Math.sin(turn) * (h / 4))) < 2, `${x} ${y}`);
  assert.deepEqual(swirl(2, 2).map(Math.round), [3, 3], 'outside the ellipse nothing moves (the pixel\'s middle)');
  // Spherize at 1: each place reads 1 − 0.8 cos(90° r) of its way out.
  const ball = places('spherize-2', {}, w, h);
  const out = ball(w / 2 + w / 4, h / 2)[0] - w / 2;
  assert.ok(Math.abs(out - (w / 4) * (1 - 0.8 * Math.cos(Math.PI / 4))) < 1.2, String(out));
  const punch = places('pinch-punch-2', { amount: 1 }, w, h);
  assert.ok(Math.abs(punch(w / 2 + w / 4, h / 2)[0] - w / 2 - (w / 4) * (1 - 0.4)) < 1.2);
});

test('Gradient Map colors transparent parts with its first color; Cookie Cutter\'s repeats keep their shape round', () => {
  const clear = apply026({ px: new Float64Array(4 * 4), w: 2, h: 2 }, 'gradient-map-2', P(fx('gradient-map-2', { c1: [1, 0.5, 0, 1], c2: [0, 0, 1, 1] } as never)));
  assert.deepEqual([...clear.px.slice(0, 4)].map((v) => Math.round(v * 100) / 100), [1, 0.5, 0, 1]);
  // Four across and three down, cut out of white: as tall as wide, on the diagonal of one repeat.
  const [w, h] = [480, 270];
  const white = { px: new Float64Array(w * h * 4).fill(1), w, h };
  const cut = apply026(white, 'cookie-cutter-2', P(fx('cookie-cutter-2', { method: 'cut', size: 0.21, repeatX: 4, repeatY: 3 } as never)));
  const gone = (x: number, y: number) => cut.px[(y * w + x) * 4 + 3] < 0.5;
  let [across, down] = [0, 0];
  for (let x = 0; x < w / 4; x++) if (gone(x, h / 6)) across++;
  for (let y = 0; y < h / 3; y++) if (gone(w / 8, y)) down++;
  const radius = 0.21 * Math.hypot(w / 4, h / 3);
  assert.ok(Math.abs(across - 2 * radius) <= 2 && Math.abs(down - 2 * radius) <= 2, `${across} × ${down}, radius ${radius}`);
});
