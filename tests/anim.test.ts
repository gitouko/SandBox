import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INTERPS, clampKeyShift, ease, evaluate, insertKey, progress, removeKeys, setInterp, shiftKeys, type Interp, type KeyBase } from '../src/core/anim.ts';

type K = KeyBase & { v: { x: number; c: [number, number]; on: boolean } };
const val = (k: K) => k.v;
const make = (base: K, v: K['v']): K => ({ ...base, v });
const key = (time: number, interp: Interp, x: number, on = false): K => ({ time, interp, v: { x, c: [x, -x], on } });
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≈ ${b}`);

test('the six easings start at 0, end at 1 and follow their formulas', () => {
  const formula: Record<Interp, (u: number) => number> = {
    linear: (u) => u,
    fast: (u) => 1 - (1 - u) ** 2,
    slow: (u) => u ** 2,
    smooth: (u) => 3 * u ** 2 - 2 * u ** 3,
    sharp: (u) => 4 * u ** 3 - 6 * u ** 2 + 3 * u,
    hold: (u) => (u >= 1 ? 1 : 0),
  };
  for (const i of INTERPS) {
    close(ease(i, 0), 0);
    close(ease(i, 1), 1);
    for (const u of [0.1, 0.25, 0.5, 0.75, 0.9]) close(ease(i, u), formula[i](u));
    // Never falling, so a value never overshoots its two keys.
    for (let u = 0; u < 1; u += 0.01) assert.ok(ease(i, u + 0.01) >= ease(i, u) - 1e-12, `${i} rises`);
  }
  close(ease('fast', 0.5), 0.75);
  close(ease('slow', 0.5), 0.25);
  close(ease('smooth', 0.5), 0.5);
  close(ease('sharp', 0.5), 0.5);
});

test('values hold before the first and after the last key; hold jumps exactly at the next key', () => {
  const keys = [key(100, 'hold', 1, true), key(200, 'linear', 5), key(300, 'linear', 9)];
  assert.equal(evaluate(keys, 0, val).x, 1);
  assert.equal(evaluate(keys, 199, val).x, 1);
  assert.equal(evaluate(keys, 199, val).on, true);
  assert.equal(evaluate(keys, 200, val).x, 5);
  assert.equal(evaluate(keys, 200, val).on, false);
  assert.equal(evaluate(keys, 250, val).x, 7);
  assert.deepEqual(evaluate(keys, 250, val).c, [7, -7]);
  assert.equal(evaluate(keys, 10_000, val).x, 9);
});

test('discrete values change only at the next key, whatever the curve', () => {
  const keys = [key(0, 'smooth', 0, true), key(100, 'linear', 10, false)];
  assert.equal(evaluate(keys, 99, val).on, true);
  assert.equal(evaluate(keys, 100, val).on, false);
});

test('increasing, decreasing and flat segments follow the curve between their own values', () => {
  for (const i of INTERPS) {
    const up = [key(0, i, 10), key(1000, 'linear', 30)];
    const down = [key(0, i, 30), key(1000, 'linear', 10)];
    const flat = [key(0, i, 7), key(1000, 'linear', 7)];
    for (const t of [0, 250, 500, 999]) {
      close(evaluate(up, t, val).x, 10 + 20 * progress(up[0], t / 1000));
      close(evaluate(down, t, val).x, 30 - 20 * progress(down[0], t / 1000));
      close(evaluate(flat, t, val).x, 7);
    }
  }
});

/** Deterministic pseudo-random times. */
function times(seed: number, n: number, lo: number, hi: number): number[] {
  let s = seed;
  return Array.from({ length: n }, () => { s = (s * 16807) % 2147483647; return lo + 1 + (s % (hi - lo - 1)); });
}

test('inserting keys never changes the motion, and deleting them restores the original keys exactly', () => {
  for (const i of INTERPS) {
    const original = [key(0, i, 0, true), key(10_000, i, 100), key(14_000, 'linear', -50)];
    let keys: K[] = original;
    for (const t of times(i.length * 7 + 1, 12, 0, 14_000)) keys = insertKey(keys, t, val, make);
    assert.equal(keys.length, original.length + new Set(times(i.length * 7 + 1, 12, 0, 14_000)).size);
    for (let t = -500; t <= 15_000; t += 37) {
      const a = evaluate(original, t, val);
      const b = evaluate(keys, t, val);
      close(b.x, a.x, 1e-9);
      close(b.c[1], a.c[1], 1e-9);
      assert.equal(b.on, a.on);
    }
    const added = new Set(keys.map((k) => k.time).filter((t) => !original.some((k) => k.time === t)));
    const restored = removeKeys(keys, added);
    assert.equal(restored.length, original.length);
    for (let j = 0; j < restored.length; j++) {
      assert.equal(restored[j].time, original[j].time);
      assert.equal(restored[j].interp, original[j].interp);
      if (restored[j].span) for (const [x, y] of restored[j].span!.map((v, q) => [v, [0, 1][q]])) close(x, y, 1e-12);
    }
  }
});

test('inserted keys keep the rate of change continuous where the curve is smooth', () => {
  for (const i of ['smooth', 'fast', 'slow', 'sharp'] as Interp[]) {
    const original = [key(0, i, 0), key(10_000, 'linear', 100)];
    const keys = insertKey(original, 3_000, val, make);
    const slope = (ks: K[], t: number, h: number) => (evaluate(ks, t + h, val).x - evaluate(ks, t, val).x) / h;
    // One-sided slopes on both sides of the new key equal the original curve's.
    close(slope(keys, 3_000, -1), slope(original, 3_000, -1), 1e-9);
    close(slope(keys, 3_000, 1), slope(original, 3_000, 1), 1e-9);
    close(slope(keys, 3_000, -1), slope(keys, 3_000, 1), 1e-5);
  }
});

test('repeatedly halving a segment stays exact down to one tick', () => {
  const original = [key(0, 'smooth', 0), key(1 << 20, 'linear', 1000)];
  let keys = original;
  for (let t = 1 << 19; t >= 1; t >>= 1) keys = insertKey(keys, t, val, make);
  for (const t of [1, 2, 3, 5, 1000, 123_456, 1 << 19, (1 << 20) - 1]) close(evaluate(keys, t, val).x, evaluate(original, t, val).x, 1e-9);
});

test('a new interpolation starts a whole curve; existing keys are never duplicated', () => {
  let keys = insertKey([key(0, 'smooth', 0), key(100, 'linear', 10)], 40, val, make);
  assert.ok(keys[0].span && keys[1].span);
  keys = setInterp(keys, new Set([0]), 'fast');
  assert.equal(keys[0].span, undefined);
  assert.ok(keys[1].span, 'other segments keep their curves');
  assert.equal(insertKey(keys, 40, val, make).length, keys.length);
});

test('moving keys never lands on a key that is not moving and stays in range', () => {
  const keys = [key(0, 'linear', 0), key(10, 'linear', 1), key(20, 'linear', 2), key(30, 'linear', 3)];
  const sel = new Set([10]);
  assert.equal(clampKeyShift(keys, sel, 10, 1, 0, 30), 9, 'stops one step short of the key at 20');
  assert.equal(clampKeyShift(keys, sel, 15, 1, 0, 30), 15, 'may pass it');
  assert.equal(clampKeyShift(keys, sel, 100, 1, 0, 30), 19, 'clamped to the range, then short of the key at 30');
  assert.equal(clampKeyShift(keys, new Set([10, 20]), 10, 1, 0, 30), 9, 'moved keys may take each other\'s places, not a fixed key\'s');
  assert.equal(clampKeyShift(keys, new Set([10, 20]), -5, 1, 0, 30), -5);
  const moved = shiftKeys(keys, new Set([10, 20]), -5);
  assert.deepEqual(moved.map((k) => k.time), [0, 5, 15, 30]);
});

test('the last key is never removed', () => {
  const keys = [key(0, 'linear', 0), key(10, 'linear', 1)];
  assert.equal(removeKeys(keys, new Set([0, 10])).length, 1);
});
