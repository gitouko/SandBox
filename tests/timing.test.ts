import { test } from 'node:test';
import assert from 'node:assert/strict';
import { beatTicks, dropFrameNumber, formatDropFrame, formatRuler, gridLines, nearestGrid, parseRuler, seriesAt, spacingTicks, unitTicks } from '../src/core/timing.ts';
import { DEFAULT_SETTINGS, type ProjectSettings } from '../src/core/model.ts';
import { TICKS_PER_SECOND as TPS, frameTicks } from '../src/core/time.ts';

const with_ = (patch: Partial<ProjectSettings>): ProjectSettings => ({ ...DEFAULT_SETTINGS, ...patch });
const ruler = (bpm: number, beatsPerMeasure = 4, beatNote: 1 | 2 | 4 | 8 | 16 | 32 = 4) => with_({ ruler: { format: 'measures-beats', start: 0, bpm, beatsPerMeasure, beatNote } });

test('note values follow the beat note: in 6/8 at 120 BPM the eighth is the beat (0.5 s), a quarter two beats', () => {
  const s = ruler(120, 6, 8);
  assert.equal(unitTicks('beat', s), TPS / 2);
  assert.equal(unitTicks('eighth', s), TPS / 2);
  assert.equal(unitTicks('quarter', s), TPS);
  assert.equal(unitTicks('measure', s), 3 * TPS);
  const q = ruler(120);
  assert.equal(unitTicks('quarter', q), TPS / 2);
  assert.equal(unitTicks('dotted-quarter', q), (3 * TPS) / 4);
  assert.equal(unitTicks('triplet-eighth', q), TPS / 6);
  assert.equal(unitTicks('sixty-fourth', q), TPS / 32);
  assert.equal(unitTicks('frame', with_({ rate: { num: 30000, den: 1001 } })), frameTicks({ num: 30000, den: 1001 }));
  assert.equal(unitTicks('sample', with_({ sampleRate: 44100 })), TPS / 44100);
  assert.equal(unitTicks('microsecond', q), 141.12);
  assert.equal(spacingTicks({ unit: 'ruler', count: 1 }, q), null);
});

test('repeated musical positions never drift: the k-th is the nearest tick to its exact time', () => {
  // 117.3 BPM: a beat is a non-integer number of ticks.
  const s = ruler(117.3);
  const beat = beatTicks(s.ruler!);
  assert.ok(!Number.isInteger(beat));
  let accumulated = 0;
  const step = Math.round(beat);
  for (let k = 1; k <= 100_000; k++) accumulated += step;
  const exact = (100_000 * 60 * TPS) / 117.3;
  assert.ok(Math.abs(seriesAt(0, beat, 100_000) - exact) <= 0.5, 'anchored');
  assert.ok(Math.abs(accumulated - exact) > 1000, 'adding rounded steps would drift (what the series avoids)');
  // Microseconds: 141.12 ticks each.
  assert.equal(seriesAt(5, 141.12, 1_000_000), 5 + 141_120_000);
  assert.equal(nearestGrid(Math.round(beat * 7.4), beat), seriesAt(0, beat, 7));
});

test('grid lines in a range, bounded', () => {
  const lines = gridLines(0, 2 * TPS, TPS / 2)!;
  assert.deepEqual(lines, [0, TPS / 2, TPS, 1.5 * TPS, 2 * TPS]);
  assert.equal(gridLines(0, 3600 * TPS, 141.12), null, 'too many lines: the caller thins them');
});

test('drop-frame timecode at 29.97: the minute labels skip ;00 and ;01 except every tenth minute, and parse back', () => {
  const r = { num: 30000, den: 1001 };
  assert.equal(formatDropFrame(1799, r), '00:00:59;29');
  assert.equal(formatDropFrame(1800, r), '00:01:00;02');
  assert.equal(formatDropFrame(17982, r), '00:10:00;00');
  for (const n of [0, 1799, 1800, 17981, 17982, 107892, 999_999]) {
    const m = /^(\d+):(\d+):(\d+);(\d+)$/.exec(formatDropFrame(n, r))!;
    assert.equal(dropFrameNumber(+m[1], +m[2], +m[3], +m[4], r), n);
  }
  assert.equal(dropFrameNumber(0, 1, 0, 0, r), null, 'a skipped label is not a time');
  const r60 = { num: 60000, den: 1001 };
  assert.equal(formatDropFrame(3600, r60), '00:01:00;04');
});

test('ruler formats show and parse the same times; the start offset is display only', () => {
  const s = with_({ rate: { num: 30, den: 1 }, sampleRate: 48000, ruler: { format: 'time-frames', start: 0, bpm: 120, beatsPerMeasure: 4, beatNote: 4 } });
  const t = 61 * TPS + 7 * frameTicks(s.rate);
  assert.equal(formatRuler(t, s), '00:01:01:07');
  assert.equal(parseRuler('00:01:01:07', s), t);
  assert.equal(formatRuler(t, s, 'frames'), String(61 * 30 + 7));
  assert.equal(parseRuler('1837', s, 'frames'), t);
  assert.equal(formatRuler(1.5 * TPS, s, 'time'), '00:00:01.500');
  assert.equal(formatRuler(TPS / 4, s, 'samples'), '12000');
  assert.equal(parseRuler('12000', s, 'samples'), TPS / 4);
  assert.equal(parseRuler('250', s, 'milliseconds'), TPS / 4);
  assert.equal(parseRuler('1', s, 'microseconds'), 141);
  assert.equal(formatRuler(2.25 * TPS, s, 'measures-beats'), '2.1.032');
  assert.equal(parseRuler('2.1.032', s, 'measures-beats'), 2.25 * TPS);
  assert.equal(parseRuler('5.9', s, 'measures-beats'), null, 'beat outside the measure');
  // A one-hour offset shows in time formats only.
  const off = with_({ ...s, ruler: { ...s.ruler!, start: 3600 * TPS } });
  assert.equal(formatRuler(0, off), '01:00:00:00');
  assert.equal(parseRuler('01:00:01:00', off), TPS);
  assert.equal(formatRuler(0, off, 'measures-beats'), '1.1.000');
});
