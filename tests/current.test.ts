/**
 * 0.2.2 reports: the Original Import Report kept with the project (bounded,
 * never rewritten by recovery) and the Current Compatibility Report computed
 * from the project as it is (records, masks, notes, carried findings), across
 * edits and a save and reopen.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { currentCompatibility, fnv1a, originalImport } from '../src/core/veg/current.ts';
import type { ImportReport } from '../src/core/veg/import.ts';
import { createProject, type NativeMask, type Project, type VideoEvent } from '../src/core/model.ts';
import { addAsset, deleteEvents, insertMedia } from '../src/core/edit.ts';
import { createEffect } from '../src/core/effects.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { asset } from './helpers.ts';

// Format 9: native ids and times are decimal text (lossless 64-bit).
const mask: NativeMask = { enabled: true, applyToFx: false, keys: [{ time: '0', curve: 0, paths: [{ id: '7', closed: true, antialias: true, mode: 1, opacity: 1, feather: 0, featherAmount: 0, flags: 3, anchors: [
  { id: '1', x: 10, y: 10, inX: 8, inY: 10, outX: 12, outY: 10, kind: 0 }, { id: '2', x: 100, y: 10, inX: 100, inY: 8, outX: 100, outY: 12, kind: 2 }, { id: '3', x: 50, y: 80, inX: 50, inY: 80, outX: 50, outY: 80, kind: 1 },
] }] }], raw: 'AAEC' };

function imported(): { p: Project; report: ImportReport; ids: string[] } {
  let p = createProject();
  p = addAsset(p, asset('v', 'video', 10));
  const video = p.tracks.find((t) => t.type === 'video')!;
  p = insertMedia(p, 'v', 0, video.id).project;
  p = insertMedia(p, 'v', 20 * 141120000, video.id).project;
  const kept = createEffect('invert');
  const removed = 'gone-fx-id';
  const evs = p.tracks.find((t) => t.id === video.id)!.events as VideoEvent[];
  const [a, b] = evs;
  p = { ...p, tracks: p.tracks.map((t) => (t.id !== video.id ? t : { ...t, native: { notes: ['flags 0x11', 'envelope 7 (2 points)'] }, events: t.events.map((e) => (e.id === a.id
    ? { ...(e as VideoEvent), effects: [kept], native: { id: '1', records: [
      { kind: 'video-fx', plugin: 'C3062BE7-E69D-11D1-9AA9-00A0C99B12C5', name: 'Invert (legacy)', layout: 'native-legacy', mapped: kept.id },
      { kind: 'video-fx', plugin: 'com.sonycreativesoftware:hsladjust', name: 'HSL Adjust', layout: 'ofx', mapped: removed },
      { kind: 'video-fx', plugin: 'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538', name: 'Deform (legacy)', layout: 'native-legacy' },
    ], mask } }
    : e)) })) };
  p = { ...p, native: { format: 'veg', file: 'x.veg', version: 0x0b0100, label: 'Vegas Pro 11.1' } };
  const report: ImportReport = { file: 'x.veg', version: 0x0b0100, label: 'Vegas Pro 11.1', tracks: 2, events: 2, skipped: 0, media: [], summary: { processed: 1, inferred: 0, partial: 0, kept: 2, unreadable: 0 }, items: [
    { code: 'undersample', status: 'unsupported', area: 'processing', title: 'Undersample rates are not supported', native: '0.5', count: 1, where: [{ track: 0, event: b.id, time: b.start }] },
    { code: 'pan-no-fill', status: 'unsupported', area: 'processing', title: 'Pan/Crop with "Stretch to fill frame" off is shown filling the frame', count: 2, where: [{ track: 0, event: a.id }, { track: 0, event: b.id }] },
    { code: 'fx-unsupported', status: 'preserved', area: 'processing', title: 'Deform (legacy): kept, not rendered', count: 1, where: [{ track: 0, event: a.id }] },
    { code: 'track-motion-3d', status: 'partial', area: 'processing', title: '3D Track Motion parts are not applied', count: 1, where: [{ track: 0 }] },
  ] };
  return { p, report, ids: [a.id, b.id] };
}

test('the original record: bounded findings with places as track and event ids, the source fingerprint', () => {
  const { p, report, ids } = imported();
  const bytes = new TextEncoder().encode('VEGAS bytes');
  const o = originalImport(report, p, 'SandBox 0.2.2', bytes);
  assert.equal(o.fingerprint!.size, bytes.length);
  assert.equal(o.fingerprint!.fnv1a, fnv1a(bytes));
  assert.equal(fnv1a(new Uint8Array()), '811c9dc5', 'FNV-1a offset basis');
  assert.equal(o.findings[0].status, 'unsupported', 'most significant first');
  assert.deepEqual(o.findings.find((f) => f.code === 'undersample')!.places, [{ track: p.tracks[0].id, event: ids[1], time: 20 * 141120000 }]);
});

test('the current report: carried, removed and kept effects; masks, switches and unknown envelopes from what the project keeps', () => {
  const { p, report } = imported();
  const q: Project = { ...p, native: { ...p.native!, original: originalImport(report, p, 'SandBox 0.2.2') } };
  const cur = currentCompatibility(q)!;
  assert.deepEqual(cur.effects, { carried: 1, recovered: 0, removed: 1, kept: 1 });
  const codes = new Map(cur.items.map((i) => [i.code, i]));
  assert.equal(codes.get('fx-carried')!.status, 'implemented', 'Invert (legacy): VEGAS\'s render draws it as Invert (0.2.6)');
  assert.ok(codes.get('fx-removed')!.title.includes('since removed'));
  assert.equal(codes.get('fx-kept')!.count, 1);
  assert.equal(codes.get('pan-mask')!.native, '1 mask keyframe, 1 path, 3 anchors at the first');
  assert.equal(codes.get('pan-mask')!.status, 'preserved', 'never mapped (an import before 0.2.3): kept, not applied');
  assert.equal(codes.get('track-flags')!.native, '0x10', 'bit 0 is the mute switch, interpreted');
  assert.equal(codes.get('track-envelope')!.status, 'unsupported');
  assert.equal(codes.get('undersample')!.count, 1, 'carried from the original while its event exists');
  assert.equal(codes.get('track-motion-3d')!.count, 1);
  assert.equal(cur.items.filter((i) => i.code === 'fx-unsupported').length, 0, 'effect findings are recomputed, not carried twice');
  assert.equal(currentCompatibility(createProject()), null, 'not a native project');
});

test('edits and a save and reopen: findings follow the project; the original stays as it was', () => {
  const { p, report, ids } = imported();
  let q: Project = { ...p, native: { ...p.native!, original: originalImport(report, p, 'SandBox 0.2.2') } };
  q = deleteEvents(q, [ids[1]]);
  const cur = currentCompatibility(q)!;
  assert.equal(cur.items.some((i) => i.code === 'undersample'), false);
  assert.deepEqual(cur.gone.map((g) => g.title), ['Undersample rates are not supported'], 'listed as no longer applying');
  assert.equal(cur.items.find((i) => i.code === 'pan-no-fill')!.count, 1, 'one of its two events remains');
  const back = parseProject(serializeProject(q, 'test'));
  assert.deepEqual(back.native!.original, q.native!.original, 'kept exactly');
  assert.deepEqual(back.tracks[0].events[0].native!.mask, mask, 'the mask survives the round trip');
  assert.deepEqual(currentCompatibility(back)!.items.map((i) => [i.code, i.count]), cur.items.map((i) => [i.code, i.count]));
});

test('a project imported before 0.2.2 (no original record) says so instead of claiming nothing is unsupported', () => {
  const { p } = imported();
  const cur = currentCompatibility(p)!;
  assert.equal(cur.original, null);
  assert.ok(cur.items.length > 0);
});

test('kept masks and original findings are validated and bounded', () => {
  const { p, report } = imported();
  const q: Project = { ...p, native: { ...p.native!, original: originalImport(report, p, 'SandBox 0.2.2') } };
  const doc = JSON.parse(serializeProject(q, 'test'));
  doc.project.native.original.findings[0].status = 'great';
  assert.throws(() => parseProject(JSON.stringify(doc)));
  const doc2 = JSON.parse(serializeProject(q, 'test'));
  doc2.project.tracks[0].events[0].native.mask.raw = 'not base64!';
  assert.throws(() => parseProject(JSON.stringify(doc2)));
});
