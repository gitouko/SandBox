import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { PanCrop } from '../src/core/model.ts';
import { addKey, defaultPanCrop, defaultPanState, evalPan, fromObject, mapToFrame, mapToSource, moveKey, placement, removeKey, setKeyInterp, setPanAt, toObject, type PanState } from '../src/core/pancrop.ts';

const FRAME: [number, number] = [1920, 1080];
const close = (a: number, b: number, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('a source the size of the frame maps by identity at pixel centers', () => {
  const s = defaultPanState(FRAME, FRAME);
  const pl = placement(s, FRAME, FRAME, true);
  for (const [x, y] of [[0.5, 0.5], [960.5, 540.5], [1919.5, 1079.5]]) {
    const [qx, qy] = mapToSource(pl, x, y);
    close(qx, x); close(qy, y);
  }
  assert.deepEqual(pl.clip, [0, 0, 1920, 1080]);
});

test('default box fits a 4:3 source inside a 16:9 frame with side bars', () => {
  const src: [number, number] = [640, 480];
  const s = defaultPanState(src, FRAME);
  close(s.w / s.h, 16 / 9);
  const pl = placement(s, src, FRAME, true);
  close(pl.scale[0], 1080 / 480);
  const [lx] = mapToFrame(pl, 0, 0);
  const [rx] = mapToFrame(pl, 640, 0);
  close(lx, 960 - 320 * 2.25);
  close(rx, 960 + 320 * 2.25);
});

test('a smaller box zooms in on its region', () => {
  const s: PanState = { ...defaultPanState(FRAME, FRAME), x: 480, y: 270, w: 960, h: 540 };
  const pl = placement(s, FRAME, FRAME, true);
  const [qx, qy] = mapToSource(pl, 0, 0);
  close(qx, 0); close(qy, 0);
  const [qx2, qy2] = mapToSource(pl, 1920, 1080);
  close(qx2, 960); close(qy2, 540);
});

test('box aspect differing from the frame letterboxes when aspect is kept, stretches otherwise', () => {
  const s: PanState = { ...defaultPanState(FRAME, FRAME), w: 1080, h: 1080, x: 960, y: 540 };
  assert.deepEqual(placement(s, FRAME, FRAME, true).clip, [420, 0, 1500, 1080]);
  const st = placement(s, FRAME, FRAME, false);
  assert.deepEqual(st.clip, [0, 0, 1920, 1080]);
  close(st.scale[0], 1920 / 1080); close(st.scale[1], 1);
});

test('flips mirror about the frame center and rotation turns content the other way', () => {
  const base = defaultPanState(FRAME, FRAME);
  const h = placement({ ...base, flipH: true }, FRAME, FRAME, true);
  const [qx, qy] = mapToSource(h, 100, 200);
  close(qx, 1820); close(qy, 200);
  const v = placement({ ...base, flipV: true }, FRAME, FRAME, true);
  close(mapToSource(v, 100, 200)[1], 880);
  // Box turned 90° clockwise: the frame's right shows the source's bottom.
  const r = placement({ ...base, rotation: 90 }, FRAME, FRAME, true);
  const [rx, ry] = mapToSource(r, 960 + 100, 540);
  close(rx, 960); close(ry, 640);
});

test('crop limits are fractions of the source', () => {
  const s = { ...defaultPanState(FRAME, FRAME), crop: [0.1, 0.2, 0.25, 0] as [number, number, number, number] };
  assert.deepEqual(placement(s, FRAME, FRAME, true).limits, [192, 216, 1440, 1080]);
});

test('object transform round-trips through the Pan/Crop box', () => {
  const src: [number, number] = [1280, 720];
  const states: PanState[] = [
    defaultPanState(src, FRAME),
    { ...defaultPanState(src, FRAME), x: 300, y: 500, w: 800, h: 450, rotation: 33 },
    { ...defaultPanState(src, FRAME), x: 700, y: 100, w: 2560, h: 1440, rotation: -120, flipH: true },
    { ...defaultPanState(src, FRAME), rotation: 15, flipH: true, flipV: true },
  ];
  for (const keep of [true, false]) for (const s of states) {
    const o = toObject(s, src, FRAME, keep);
    const back = fromObject(o, s, src, FRAME, keep);
    const a = placement(s, src, FRAME, keep);
    const b = placement(back, src, FRAME, keep);
    for (let i = 0; i < 6; i++) close(a.m[i], b.m[i], 1e-9);
  }
});

test('object rotation is visual clockwise rotation regardless of flips', () => {
  const src: [number, number] = [1920, 1080];
  for (const flipH of [false, true]) {
    const s = fromObject({ x: 960, y: 540, scaleX: 1, scaleY: 1, rotation: 90, flipH, flipV: false }, defaultPanState(src, FRAME), src, FRAME, true);
    const pl = placement(s, src, FRAME, true);
    // A point right of the source center appears below it after a clockwise turn.
    const [x, y] = mapToFrame(pl, 960 + (flipH ? -100 : 100), 540);
    close(x, 960); close(y, 640);
  }
});

test('moving the object keeps its scale; letterboxing becomes crop on the first manipulation', () => {
  const src: [number, number] = [1920, 1080];
  const prev: PanState = { ...defaultPanState(src, FRAME), w: 1080, h: 1080 };
  const o = toObject(prev, src, FRAME, true);
  const moved = fromObject({ ...o, x: o.x + 300 }, prev, src, FRAME, true);
  close(moved.w / moved.h, 16 / 9);
  const a = placement(prev, src, FRAME, true);
  const b = placement(moved, src, FRAME, true);
  close(a.scale[0], b.scale[0]);
  close(moved.crop[0], 420 / 1920); close(moved.crop[2], 420 / 1920);
  // The pixel that was at the frame center is now 300 px to the right.
  const [qx, qy] = mapToSource(a, 960, 540);
  const [fx, fy] = mapToFrame(b, qx, qy);
  close(fx, 1260); close(fy, 540);
});

function pc(): PanCrop {
  return defaultPanCrop(FRAME, FRAME);
}

test('keyframes interpolate linearly, hold, and clamp outside their range', () => {
  let p = addKey(pc(), 100);
  p = setPanAt(p, 100, { ...evalPan(p, 100), x: 1960, rotation: 90, flipH: true });
  assert.equal(p.keys.length, 2);
  const mid = evalPan(p, 50);
  close(mid.x, 1460); close(mid.rotation, 45);
  assert.equal(mid.flipH, false, 'flips switch at their key, never interpolate');
  assert.equal(evalPan(p, 100).flipH, true);
  assert.equal(evalPan(p, -10).x, 960);
  assert.equal(evalPan(p, 1000).x, 1960);
  const held = setKeyInterp(p, 0, 'hold');
  assert.equal(evalPan(held, 99).x, 960);
});

test('single key edits stay static; animated edits create keys at the cursor', () => {
  const s = pc();
  const edited = setPanAt(s, 500, { ...evalPan(s, 500), x: 10 });
  assert.equal(edited.keys.length, 1);
  assert.equal(edited.keys[0].time, 0);
  let p = addKey(s, 100);
  p = setPanAt(p, 50, { ...evalPan(p, 50), y: 1 });
  assert.deepEqual(p.keys.map((k) => k.time), [0, 50, 100]);
  assert.equal(removeKey(removeKey(removeKey(p, 0), 50), 100).keys.length, 1);
  assert.deepEqual(moveKey(p, 50, 100).keys.map((k) => k.time), [0, 50, 100], 'occupied target is refused');
  assert.deepEqual(moveKey(p, 50, 150).keys.map((k) => k.time), [0, 100, 150]);
});
