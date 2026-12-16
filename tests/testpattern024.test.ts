/**
 * 0.2.4 Test Pattern generator: the patterns' geometry and colors (resolution
 * independent), persistence (format 10 only), the native mapping of the
 * stored pattern number, and recovery of projects imported before 0.2.4
 * (only the event's source changes; media the user chose is kept).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TEST_PATTERNS, generatorDefaults, testPatternPixel } from '../src/core/generators.ts';
import { createProject, type NativeRecord, type Project, type VideoEvent } from '../src/core/model.ts';
import { insertGenerator, updateEvent } from '../src/core/edit.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { testPatternOf } from '../src/core/veg/catalog.ts';
import { reevaluateNative, recoverableCount } from '../src/core/veg/recover.ts';
import { currentCompatibility } from '../src/core/veg/current.ts';

const idx = (p: string) => TEST_PATTERNS.findIndex(([v]) => v === p);
const px = (p: string, u: number, v: number, w = 1920, h = 1080, level = 0.75) => testPatternPixel(idx(p), level, u * w, v * h, w, h).map((x) => Math.round(x * 1000) / 1000);

test('SMPTE bars (NTSC): seven 75 % bars, the reversed blue row, then −I, white, +Q and the PLUGE', () => {
  assert.deepEqual(px('smpte-ntsc', 0.05, 0.3), [0.75, 0.75, 0.75, 1]);
  assert.deepEqual(px('smpte-ntsc', 0.2, 0.3), [0.75, 0.75, 0, 1]);
  assert.deepEqual(px('smpte-ntsc', 0.95, 0.3), [0, 0, 0.75, 1]);
  assert.deepEqual(px('smpte-ntsc', 0.05, 0.7), [0, 0, 0.75, 1]);
  assert.deepEqual(px('smpte-ntsc', 0.2, 0.7), [0, 0, 0, 1]);
  assert.deepEqual(px('smpte-ntsc', 0.25, 0.9), [1, 1, 1, 1]);
  // The PLUGE: below black, black, above black (3.5 % and 7 % here).
  assert.deepEqual(px('smpte-ntsc', 16.5 / 21, 0.9), [0.035, 0.035, 0.035, 1]);
  assert.deepEqual(px('smpte-ntsc', 17.5 / 21, 0.9), [0.07, 0.07, 0.07, 1]);
});

test('Color bars: PAL has eight bars with 100 % white; the level sets the others', () => {
  assert.deepEqual(px('bars-pal', 0.05, 0.5), [1, 1, 1, 1]);
  assert.deepEqual(px('bars-pal', 0.95, 0.5), [0, 0, 0, 1]);
  assert.deepEqual(px('bars-pal', 0.3, 0.5, 1920, 1080, 1), [0, 1, 1, 1]);
  assert.deepEqual(px('bars-ntsc', 0.05, 0.5, 1920, 1080, 1), [1, 1, 1, 1]);
});

test('Patterns depend on the frame\'s proportions only, not its size', () => {
  for (const [p] of TEST_PATTERNS) for (const [u, v] of [[0.1, 0.1], [0.5, 0.5], [0.83, 0.92]]) {
    assert.deepEqual(px(p, u, v, 1920, 1080), px(p, u, v, 640, 360), `${p} at ${u},${v}`);
  }
  // Ramp: black to white across.
  assert.deepEqual(px('ramp', 0.25, 0.5), [0.25, 0.25, 0.25, 1]);
});

function withPattern(pattern: string): Project {
  return insertGenerator(createProject(), 'test-pattern', 0, null, { pattern }).project;
}

test('Persistence: format 10 keeps Test Pattern; a format 9 file naming it is refused', () => {
  const p = withPattern('pluge-porches');
  const back = parseProjectFile(serializeProject(p, 'test')).project;
  const e = back.tracks.flatMap((t) => t.events)[0] as VideoEvent;
  assert.equal(e.source.kind === 'generated' && e.source.params.pattern, 'pluge-porches');
  const json = JSON.parse(serializeProject(p, 'test'));
  json.version = 9;
  assert.throws(() => parseProjectFile(JSON.stringify(json)), /generator/);
});

test('Native: only the established pattern number maps (5: Gradient)', () => {
  assert.deepEqual(testPatternOf(new Uint8Array([5, 0, 0, 0])), { pattern: 'gradient', value: 5 });
  assert.equal(testPatternOf(new Uint8Array([2, 0, 0, 0])), null);
  assert.equal(testPatternOf(new Uint8Array([5, 0, 0])), null);
  assert.equal(testPatternOf(undefined), null);
});

/** An event as SandBox 0.2.3 imported a Test Pattern: a transparent stand-in, the record kept. */
function oldImport(data: number[]): { p: Project; id: string } {
  const r = insertGenerator(createProject(), 'solid-color', 0, null, { color: [0, 0, 0, 0] });
  const rec: NativeRecord = { kind: 'generator', plugin: 'C55DDAF9-B236-11D2-BAD4-00C04F8EDC09', name: 'Sony Test Pattern', layout: 'native', preset: 'Gradient', data: Buffer.from(data).toString('base64') };
  const p = updateEvent<VideoEvent>(r.project, r.id, (e) => ({ ...e, native: { id: '1', records: [rec], notes: ['generator-unsupported'] } }));
  return { p, id: r.id };
}

test('Recovery: an old import\'s Test Pattern becomes generated; only its source changes; never twice', () => {
  const { p, id } = oldImport([5, 0, 0, 0]);
  assert.equal(recoverableCount(p), 1);
  const before = p.tracks.flatMap((t) => t.events).find((e) => e.id === id) as VideoEvent;
  const r = reevaluateNative(p);
  assert.equal(r.generators.applied, 1);
  const e = r.project.tracks.flatMap((t) => t.events).find((x) => x.id === id) as VideoEvent;
  assert.deepEqual(e.source, { kind: 'generated', generator: 'test-pattern', params: { ...generatorDefaults('test-pattern'), pattern: 'gradient' } });
  assert.equal(e.start, before.start);
  assert.equal(e.length, before.length);
  assert.deepEqual(e.panCrop, before.panCrop);
  assert.equal(e.native?.records?.[0].mapped, 'test-pattern');
  assert.equal(e.native?.notes, undefined);
  assert.equal(recoverableCount(r.project), 0);
  assert.equal(reevaluateNative(r.project).generators.applied, 0);
  const items = currentCompatibility(r.project)?.items ?? [];
  assert.ok(!items.length || items.some((i) => i.code === 'gen-test-pattern'));
});

test('Recovery: unknown pattern numbers stay unsupported; media the user chose is kept', () => {
  assert.equal(recoverableCount(oldImport([2, 0, 0, 0]).p), 0);
  const { p, id } = oldImport([5, 0, 0, 0]);
  const mine = updateEvent<VideoEvent>(p, id, (e) => ({ ...e, source: { kind: 'generated', generator: 'solid-color', params: { color: [1, 0, 0, 1] } } }));
  assert.equal(recoverableCount(mine), 0);
  const r = reevaluateNative(mine);
  assert.equal(r.generators.applied, 0);
  const e = r.project.tracks.flatMap((t) => t.events).find((x) => x.id === id) as VideoEvent;
  assert.equal(e.source.kind === 'generated' && e.source.generator, 'solid-color');
});
