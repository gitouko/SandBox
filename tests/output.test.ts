/** A render's own picture (0.2.6): its frames' times, its place for another shape, and kept setups as untrusted data. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BUILT_IN_OUTPUTS, outputBox, outputFrames, outputProblem, validSetups } from '../src/core/output.ts';
import { renderRange } from '../src/engine/export.ts';
import { insertGenerator } from '../src/core/edit.ts';
import { createProject, type Project } from '../src/core/model.ts';
import { TICKS_PER_SECOND as S, frameStart } from '../src/core/time.ts';

const NTSC = { num: 30000, den: 1001 };
const project = (seconds: number): Project => {
  const r = insertGenerator(createProject({ ...createProject().settings, width: 1280, height: 720, rate: { num: 60000, den: 1001 } }), 'solid-color', 0);
  return { ...r.project, tracks: r.project.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, length: seconds * S })) })) } as Project;
};

test('Frame n of the file shows the project at n frames of the file\'s rate, exactly', () => {
  const p = project(10);
  const own = renderRange(p, null);
  assert.deepEqual([own.frames, own.at(3)], [600, 3 * (S * 1001) / 60000], 'the project\'s own frames as always');
  const r = renderRange(p, null, NTSC);
  assert.equal(r.frames, 300, '10 s at 29.97: 299.7, so the 300th begins before the end');
  for (const n of [0, 1, 17, 299]) assert.equal(r.at(n), (n * S * 1001) / 30000);
  assert.deepEqual([r.s0, r.s1], [own.s0, own.s1], 'the sound is the same');
  const film = renderRange(p, null, { num: 24, den: 1 });
  assert.deepEqual([film.frames, film.at(24)], [240, S]);
  // A region keeps its place: its first frame is the project's.
  const part = renderRange(p, [2 * S, 4 * S], NTSC);
  const base = renderRange(p, [2 * S, 4 * S]);
  assert.equal(part.at(0), base.start);
  assert.equal(part.at(30), base.start + S * 1001 / 1000);
  assert.equal(part.frames, outputFrames(base.end - base.start, NTSC));
});

test('A length of whole frames has exactly that many, at every rate', () => {
  for (const rate of [NTSC, { num: 24, den: 1 }, { num: 25, den: 1 }, { num: 60000, den: 1001 }, { num: 2997, den: 100 }, { num: 1, den: 1 }]) for (const n of [1, 2, 7, 100, 12345]) {
    assert.equal(outputFrames(frameStart(n, rate), rate), n);
    assert.equal(outputFrames(frameStart(n, rate) + 1000, rate), n + 1);
  }
});

test('Another shape gets borders or is stretched; the same shape fills', () => {
  assert.deepEqual(outputBox([1280, 720], { width: 1920, height: 1080, fit: 'letterbox' }), { x: 0, y: 0, w: 1920, h: 1080, scale: 1.5 });
  assert.deepEqual(outputBox([1920, 1080], { width: 854, height: 480, fit: 'letterbox' }), { x: 0, y: 0, w: 854, h: 480, scale: 854 / 1920 }, 'a size no even pixels hold exactly');
  assert.deepEqual(outputBox([1280, 720], { width: 640, height: 480, fit: 'letterbox' }), { x: 0, y: 60, w: 640, h: 360, scale: 0.5 });
  assert.deepEqual(outputBox([640, 480], { width: 1920, height: 1080, fit: 'letterbox' }), { x: 240, y: 0, w: 1440, h: 1080, scale: 2.25 });
  const s = outputBox([640, 480], { width: 1920, height: 1080, fit: 'stretch' });
  assert.deepEqual([s.x, s.y, s.w, s.h, s.scale], [0, 0, 1920, 1080, 3]);
});

test('Sizes and rates an encoder cannot take are refused with a reason', () => {
  assert.match(outputProblem({ width: 1281, height: 720, rate: NTSC, fit: 'letterbox' })!, /even/);
  assert.match(outputProblem({ width: 4, height: 720, rate: NTSC, fit: 'letterbox' })!, /Width must be between/);
  assert.match(outputProblem({ width: 1280, height: 720, rate: { num: 0, den: 1 }, fit: 'letterbox' })!, /rate/);
  for (const b of BUILT_IN_OUTPUTS.filter((x) => x.container === 'mp4')) assert.equal(outputProblem(b.picture!), null, b.name);
  // 0.2.7: VEGAS's WAV templates, audio only, by their bits a sample.
  assert.deepEqual(BUILT_IN_OUTPUTS.filter((x) => x.container === 'wav').map((x) => [x.picture, x.wavBits ?? 16]), [[undefined, 16], [undefined, 24], [undefined, 32]]);
});

test('Kept WAV setups keep 24 and 32 bits; anything else is 16', () => {
  assert.deepEqual(validSetups([{ name: 'W24', container: 'wav', wavBits: 24 }, { name: 'W32', container: 'wav', wavBits: 32 }, { name: 'W8', container: 'wav', wavBits: 8 }, { name: 'Wx', container: 'wav', wavBits: '24' }]),
    [{ name: 'W24', container: 'wav', wavBits: 24 }, { name: 'W32', container: 'wav', wavBits: 32 }, { name: 'W8', container: 'wav' }, { name: 'Wx', container: 'wav' }]);
});

test('Kept setups are read as untrusted data', () => {
  const good = { name: 'Mine', container: 'mp4', picture: { width: 1920, height: 1080, rate: NTSC, fit: 'stretch' }, bitrate: 12 };
  assert.deepEqual(validSetups([good]), [good]);
  const bad = [null, 7, { name: '' }, { ...good, name: 'A'.repeat(100) }, { ...good, name: 'B', container: 'exe' }, { ...good, name: 'C', picture: { width: 1e9, height: 2, rate: NTSC } }, { ...good, name: 'D', picture: null }, { ...good }];
  assert.deepEqual(validSetups([good, ...bad]), [good], 'damaged ones and a name used twice are left out');
  assert.deepEqual(validSetups('nothing'), []);
  assert.equal(validSetups([{ ...good, bitrate: -5 }])[0].bitrate, undefined);
  assert.equal(validSetups(Array.from({ length: 500 }, (_, i) => ({ ...good, name: `n${i}` }))).length, 100);
});
