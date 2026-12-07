import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TICKS_PER_SECOND as TPS, ceilToFrame, durationFrames, durationTicks, floorToFrame, formatTimecode, frameAt, frameStart, framesToTicks, isExactRate, longestFrame, parseRate, parseTimecode, rateProblem, snapToFrame, stepFrames, ticksToFrames } from '../src/core/time.ts';
import { renderRange } from '../src/engine/export.ts';
import { createProject } from '../src/core/model.ts';

/** The exact boundary, independently: round(n × TPS × den / num) with BigInt, ties away from zero. */
const exact = (n: number, num: number, den: number) => {
  const x = BigInt(n) * BigInt(TPS) * BigInt(den);
  const q = BigInt(num);
  return Number(x >= 0n ? (2n * x + q) / (2n * q) : -((-2n * x + q) / (2n * q)));
};

const CUSTOM = [
  { num: 47, den: 2 }, // 23.5
  { num: 2997, den: 100 }, // literal 29.97
  { num: 144, den: 1 },
  { num: 23999, den: 100 }, // 239.99
  { num: 23, den: 1 },
  { num: 1, den: 1 },
];

test('typed rates are exactly what was typed; NTSC stays a separate, listed rate', () => {
  assert.deepEqual(parseRate('23.5'), { num: 47, den: 2 });
  assert.deepEqual(parseRate('29.97'), { num: 2997, den: 100 });
  assert.deepEqual(parseRate('239.99'), { num: 23999, den: 100 });
  assert.deepEqual(parseRate('240'), { num: 240, den: 1 });
  assert.deepEqual(parseRate('60000/1001'), { num: 60000, den: 1001 });
  assert.deepEqual(parseRate(' 23,976 '), { num: 2997, den: 125 });
  for (const bad of ['', 'abc', '1.2345', '-5', '0', '1e3', '24fps']) assert.equal(parseRate(bad), null, bad);
  assert.equal(rateProblem({ num: 24001, den: 100 }) !== null, true, '240.01 is above the limit');
  assert.equal(rateProblem({ num: 99, den: 100 }) !== null, true, 'below 1 fps');
  for (const r of CUSTOM) assert.equal(rateProblem(r), null, `${r.num}/${r.den}`);
  assert.equal(isExactRate({ num: 2997, den: 100 }), false);
});

test('frame boundaries of non-exact rates are the rounded exact boundaries, without drift over hours', () => {
  for (const r of CUSTOM) {
    for (const n of [0, 1, 2, 3, 47, 1000, 99_999, 3_600 * 240, 10_000_000]) {
      assert.equal(frameStart(n, r), exact(n, r.num, r.den), `${r.num}/${r.den} frame ${n}`);
      assert.equal(frameAt(frameStart(n, r), r), n);
      assert.equal(frameAt(frameStart(n + 1, r) - 1, r), n);
    }
    // Consecutive frames differ by at most one tick from the nominal length.
    const nominal = (TPS * r.den) / r.num;
    for (let n = 0; n < 500; n++) {
      const d = frameStart(n + 1, r) - frameStart(n, r);
      assert.ok(Math.abs(d - nominal) < 1, `${r.num}/${r.den} frame ${n}: ${d}`);
      assert.ok(d <= longestFrame(r));
    }
  }
  // One hour of 29.97 typed literally: 107,892 frames end exactly at round(107892 × TPS × 100 / 2997).
  const r = { num: 2997, den: 100 };
  assert.equal(frameStart(107_892, r), exact(107_892, 2997, 100));
});

test('snapping, flooring, stepping and frame counts agree with the boundaries', () => {
  for (const r of CUSTOM) {
    for (const n of [5, 123, 4567]) {
      const a = frameStart(n, r);
      const b = frameStart(n + 1, r);
      const mid = Math.floor((a + b) / 2);
      assert.equal(floorToFrame(b - 1, r), a);
      assert.equal(ceilToFrame(a + 1, r), b);
      assert.equal(ceilToFrame(a, r), a);
      assert.equal(snapToFrame(a + 1, r), a);
      assert.equal(snapToFrame(b - 1, r), b);
      assert.ok([a, b].includes(snapToFrame(mid, r)));
      assert.equal(stepFrames(a + 3, 2, r), frameStart(n + 2, r));
      assert.equal(stepFrames(a, -1, r), frameStart(n - 1, r));
      assert.equal(ticksToFrames(a, r), n);
      assert.equal(framesToTicks(n, r), a);
      assert.equal(durationTicks(a, 10, r), frameStart(n + 10, r) - a);
      assert.equal(durationFrames(a, frameStart(n + 10, r) - a, r), 10);
      const half = framesToTicks(n + 0.5, r);
      assert.ok(half > a && half < b);
      assert.ok(Math.abs(ticksToFrames(half, r) - (n + 0.5)) < 1e-6);
    }
  }
});

test('timecode reads back what it writes at any rate, NTSC included', () => {
  for (const r of [...CUSTOM, { num: 30000, den: 1001 }, { num: 60000, den: 1001 }, { num: 30, den: 1 }]) {
    for (const n of [0, 7, 1799, 107_892, 400_000]) {
      const t = frameStart(n, r);
      assert.equal(parseTimecode(formatTimecode(t, r), r), t, `${r.num}/${r.den} frame ${n}: ${formatTimecode(t, r)}`);
    }
  }
  // Without frames, a clock time is real time.
  assert.equal(parseTimecode('2.5', { num: 47, den: 2 }, false), 2.5 * TPS);
});

test('renders of non-exact rates take exact boundaries, whole and selected', () => {
  const p = createProject({ width: 640, height: 360, rate: { num: 47, den: 2 }, sampleRate: 48000, autoCrossfade: true });
  const r = renderRange(p, [frameStart(10, p.settings.rate) + 5, frameStart(57, p.settings.rate) - 3]);
  assert.equal(r.f0, 10);
  assert.equal(r.f1, 57);
  assert.equal(r.start, frameStart(10, p.settings.rate));
  assert.equal(r.end, frameStart(57, p.settings.rate));
  assert.equal(r.s0, Math.round(r.start / (TPS / 48000)));
});
