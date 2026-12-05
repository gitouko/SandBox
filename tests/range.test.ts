import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange } from '../src/engine/export.ts';
import { insertMedia } from '../src/core/edit.ts';
import { createProject, type Project } from '../src/core/model.ts';
import { frameTicks } from '../src/core/time.ts';
import { S, sampleProject } from './helpers.ts';

const at = (p: Project, num: number, den = 1, sampleRate = 48000): Project => ({ ...p, settings: { ...p.settings, rate: { num, den }, sampleRate } });

test('a frame-aligned selection renders exactly its frames and samples (1 s to 3 s at 60 fps)', () => {
  const p = at(insertMedia(sampleProject(), 'av', 0).project, 60);
  const r = renderRange(p, [1 * S, 3 * S]);
  assert.deepEqual([r.f0, r.f1 - 1, r.frames], [60, 179, 120]);
  assert.equal(r.start, 1 * S);
  assert.equal(r.end, 3 * S);
  assert.equal(r.s1 - r.s0, 96000);
  assert.equal(r.s0, 48000);
});

test('the whole project: frames until the last event ends, audio until its end', () => {
  const p = at(insertMedia(sampleProject(), 'av', 0).project, 60);
  const r = renderRange(p, null);
  assert.deepEqual([r.f0, r.frames, r.s0, r.s1], [0, 600, 0, 480000]);
});

test('rational frame rates and selections off the frame grid round to the nearest frames', () => {
  const p = at(createProject(), 30000, 1001);
  const ft = frameTicks(p.settings.rate);
  const r = renderRange(p, [10 * ft + ft / 3, 40 * ft + (2 * ft) / 3]);
  assert.deepEqual([r.f0, r.f1, r.frames], [10, 41, 31]);
  // At 48 kHz an NTSC frame is 1601.6 samples: the audio boundaries round to the nearest sample.
  assert.equal(r.s0, Math.round((10 * ft) / (S / 48000)));
  assert.ok(Math.abs((r.s1 - r.s0) * (S / 48000) - (r.end - r.start)) <= S / 48000);
  // Never less than one frame.
  assert.equal(renderRange(p, [5 * ft, 5 * ft + 2]).frames, 1);
});
