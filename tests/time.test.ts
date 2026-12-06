import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROJECT_RATES, TICKS_PER_SECOND, frameAt, frameStart, frameTicks, formatTimecode, isExactRate, sampleAt, sampleTicks, secondsToTicks, snapToFrame, ticksToMicros } from '../src/core/time.ts';

test('every project rate and common sample rate is exact', () => {
  for (const r of PROJECT_RATES) assert.ok(Number.isInteger(frameTicks(r)), `${r.num}/${r.den}`);
  for (const r of [{ num: 120000, den: 1001 }, { num: 120, den: 1 }, { num: 144, den: 1 }, { num: 240, den: 1 }]) assert.ok(isExactRate(r));
  for (const hz of [8000, 11025, 16000, 22050, 32000, 44100, 48000, 88200, 96000, 176400, 192000]) assert.ok(Number.isInteger(sampleTicks(hz)), `${hz}`);
  assert.equal(isExactRate({ num: 11, den: 1 }), false);
  assert.throws(() => frameTicks({ num: 11, den: 1 }));
});

test('one hour of 29.97 fps accumulates without drift', () => {
  const r = { num: 30000, den: 1001 };
  const f = frameTicks(r);
  assert.equal(f, 4_708_704);
  let acc = 0;
  for (let i = 0; i < 107_892; i++) acc += f;
  assert.equal(acc, frameStart(107_892, r));
  assert.equal(frameAt(acc, r), 107_892);
  assert.equal(frameAt(acc - 1, r), 107_891);
});

test('frame index and start are inverse, flooring toward negative infinity', () => {
  for (const r of PROJECT_RATES) for (const i of [-3, -1, 0, 1, 59, 123_456]) {
    assert.equal(frameAt(frameStart(i, r), r), i);
    assert.equal(frameAt(frameStart(i + 1, r) - 1, r), i);
  }
  assert.equal(frameAt(-1, { num: 25, den: 1 }), -1);
  assert.equal(sampleAt(-1, 48000), -1);
});

test('snapping goes to the nearest frame boundary', () => {
  const r = { num: 25, den: 1 };
  const f = frameTicks(r);
  assert.equal(snapToFrame(3 * f + f / 2 - 1, r), 3 * f);
  assert.equal(snapToFrame(3 * f + f / 2 + 1, r), 4 * f);
});

test('second conversions recover exact ticks of frame and sample boundaries', () => {
  for (const r of PROJECT_RATES) for (const i of [1, 1001, 54_321, 2_000_000]) {
    assert.equal(secondsToTicks((i * r.den) / r.num), frameStart(i, r));
  }
  assert.equal(secondsToTicks(3003 / 90000), frameTicks({ num: 30000, den: 1001 }));
  assert.equal(secondsToTicks(1024 / 48000), 1024 * sampleTicks(48000));
  assert.equal(ticksToMicros(TICKS_PER_SECOND), 1_000_000);
});

test('timecode labels count frames', () => {
  const r = { num: 30, den: 1 };
  assert.equal(formatTimecode(frameStart(30 * 61 + 7, r), r), '00:01:01:07');
});

test('typed times parse as timecode, clock time or seconds and land on frames', async () => {
  const { parseTimecode, formatTimecode, TICKS_PER_SECOND: TPS, frameTicks: ft } = await import('../src/core/time.ts');
  const r30 = { num: 30, den: 1 };
  const ntsc = { num: 30000, den: 1001 };
  assert.equal(parseTimecode('00:00:01;15', r30), 1.5 * TPS);
  assert.equal(parseTimecode('1;15', r30), 1.5 * TPS);
  assert.equal(parseTimecode('1:02;00', r30), 62 * TPS);
  assert.equal(parseTimecode('1.5', r30), 1.5 * TPS);
  assert.equal(parseTimecode('0:01.5', r30), 1.5 * TPS);
  assert.equal(parseTimecode('0.01', r30), 0, 'rounded to the nearest frame');
  assert.equal(parseTimecode('0;07', ntsc), 7 * ft(ntsc));
  for (const bad of ['', ' ', 'abc', '1;xx', '1::2', '-1', '1:2:3:4:5', '1.5;03', '00:00:01;30', '00:00:01:30']) assert.equal(parseTimecode(bad, r30), null, bad);
  // Non-drop timecode with colons (as formatTimecode writes it); the 0.1.3 semicolon form still reads.
  assert.equal(parseTimecode('00:00:01:15', r30), 1.5 * TPS);
  assert.equal(parseTimecode('1:2:3:4', r30), (3723 + 4 / 30) * TPS);
  for (const t of [0, 7 * ft(r30), 3661 * TPS + 12 * ft(r30)]) assert.equal(parseTimecode(formatTimecode(t, r30), r30), t);
});
