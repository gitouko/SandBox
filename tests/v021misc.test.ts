/** 0.2.1: animated Pan/Crop flips (signed size through zero) and the curve helpers. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evalPan } from '../src/core/pancrop.ts';
import type { PanCrop } from '../src/core/model.ts';
import { curveAt, curvePoints } from '../src/core/curves.ts';
import { sanitizeCurve, type CurveDef } from '../src/core/params.ts';
import { S } from './helpers.ts';

test('an animated flip happens where the signed size crosses zero, not at the next key', () => {
  // CoolVEGReplace's one animated flip: a 0.1 × 0.3 box flipped vertically grows to 640 × 360 over 1.33 s.
  const pc: PanCrop = { keepAspect: false, keys: [
    { time: 0, interp: 'linear', x: 320, y: 180, w: 0.1, h: 0.3, rotation: 0, flipH: false, flipV: true, crop: [0, 0, 0, 0] },
    { time: Math.round(1.3333 * S), interp: 'linear', x: 320, y: 180, w: 640, h: 360, rotation: 0, flipH: false, flipV: false, crop: [0, 0, 0, 0] },
  ] };
  assert.equal(evalPan(pc, 0).flipV, true);
  const cross = (0.3 / 360.3) * 1.3333 * S;
  assert.equal(evalPan(pc, Math.floor(cross * 0.5)).flipV, true, 'still flipped just after the start');
  assert.equal(evalPan(pc, Math.ceil(cross * 2)).flipV, false, 'upright right after the crossing');
  assert.ok(Math.abs(evalPan(pc, Math.round(0.5 * S)).h - (-0.3 + 360.3 * (0.5 / 1.3333))) < 1e-6, 'the size is the signed interpolation');
  // Same sign: unchanged behaviour.
  const same: PanCrop = { ...pc, keys: pc.keys.map((k) => ({ ...k, flipV: true })) };
  assert.equal(evalPan(same, Math.round(0.5 * S)).flipV, true);
});

test('curves: straight lines or Bézier handles, flat beyond the ends; values sanitized', () => {
  const lin = curvePoints([0, 0, 0.5, 1, 1, 0], 2);
  assert.equal(curveAt(lin, 0.25, false), 0.5);
  assert.equal(curveAt(lin, -1, false), 0);
  const diag = curvePoints([0, 0, -0.2, 0, 0.2, 0.2, 1, 1, -0.2, -0.2, 0.2, 0], 6);
  for (const x of [0.1, 0.33, 0.9]) assert.ok(Math.abs(curveAt(diag, x, true) - x) < 1e-9);
  const d: CurveDef = { id: 'c', label: 'c', type: 'curve', stride: 2, x: [0, 1], y: [0, 1], minPoints: 2, maxPoints: 4, pinned: true };
  assert.deepEqual(sanitizeCurve(d, [0.7, 2, 0.2, 0.5]), [0, 0.5, 1, 1], 'sorted, clamped, ends pinned');
  assert.equal(sanitizeCurve(d, [0.5, 0.5]), null, 'too few points');
  assert.equal(sanitizeCurve(d, [0, 0, 1]), null, 'not whole points');
});
