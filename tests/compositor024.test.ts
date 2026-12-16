/**
 * 0.2.4: THE EPICNESS OF FLIPPY's custom compositor class {C8C5F00A…}, which
 * VEGAS Pro 18 reports as Difference (the owner's inventory). New imports
 * composite those tracks by Difference; projects imported before keep Source
 * Alpha until Re-evaluate applies it (never over a mode the user chose, never
 * twice); unknown classes stay unsupported; the current report follows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createProject, type Project, type Track } from '../src/core/model.ts';
import { addAsset, insertMedia } from '../src/core/edit.ts';
import { reevaluateNative, recoverableCount } from '../src/core/veg/recover.ts';
import { currentCompatibility } from '../src/core/veg/current.ts';
import { compositorIdentity } from '../src/core/veg/catalog.ts';
import { compositePixel } from '../src/core/compositing.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { importVeg } from '../src/core/veg/import.ts';
import { readVeg } from '../src/core/veg/read.ts';
import { asset } from './helpers.ts';

const FLIPPY_CLASS = 'C8C5F00A-EA00-429D-8611-9B07E90692D1';

/** A project as SandBox 0.2.3 imported it: the class kept on the track, Source Alpha in use. */
function oldImport(classes: (string | null)[], modes: (Track['compositeMode'] | undefined)[] = []): Project {
  let p = createProject();
  p = addAsset(p, asset('v', 'video', 10));
  p = insertMedia(p, 'v', 0).project;
  const base = p.tracks.find((t) => t.type === 'video')!;
  const tracks: Track[] = classes.map((c, i) => ({
    ...base, id: `t${i}`, name: `Video ${i + 1}`, events: i === 0 ? base.events : [],
    ...(modes[i] ? { compositeMode: modes[i] } : {}),
    ...(c ? { native: { records: [{ kind: 'compositor', plugin: c, name: `Custom compositor {${c}}`, layout: 'track' }] } } : {}),
  }));
  return { ...p, tracks: [...tracks, ...p.tracks.filter((t) => t.type === 'audio')], native: { format: 'veg', file: 'x.veg', version: 0x0b0100, label: 'Vegas Pro 11.1' } };
}

test('the class is host-confirmed Difference; unknown classes have no mode', () => {
  assert.equal(compositorIdentity(FLIPPY_CLASS)?.mode, 'difference');
  assert.equal(compositorIdentity(FLIPPY_CLASS.toLowerCase())?.source, 'host');
  assert.equal(compositorIdentity('A0EA25A6-851F-481D-ABE4-9359422497C2')?.mode, undefined);
});

test('Re-evaluate applies Difference to tracks still at Source Alpha, keeps level and records, never twice', () => {
  const p = oldImport([FLIPPY_CLASS, FLIPPY_CLASS, null]);
  p.tracks[1] = { ...p.tracks[1], volume: 0.6, compositeDepth: 1 };
  assert.equal(recoverableCount(p), 2);
  const r = reevaluateNative(p);
  assert.deepEqual(r.compositing, { applied: 2, own: 0 });
  assert.equal(r.project.tracks[0].compositeMode, 'difference');
  assert.equal(r.project.tracks[1].compositeMode, 'difference');
  assert.equal(r.project.tracks[1].volume, 0.6, 'the composite level stays');
  assert.equal(r.project.tracks[1].compositeDepth, 1, 'the hierarchy stays');
  assert.equal(r.project.tracks[2].compositeMode, undefined);
  const rec = r.project.tracks[0].native!.records![0];
  assert.equal(rec.plugin, FLIPPY_CLASS, 'the native class stays');
  assert.equal(rec.mapped, 'difference');
  assert.equal(rec.recovered, true);
  assert.equal(recoverableCount(r.project), 0);
  const again = reevaluateNative(r.project);
  assert.deepEqual(again.compositing, { applied: 0, own: 0 });
  assert.deepEqual(again.project.tracks, r.project.tracks);
  // The original project object is untouched (the caller previews, then commits).
  assert.equal(p.tracks[0].compositeMode, undefined);
  // Saved and reopened, it stays applied.
  const back = parseProjectFile(serializeProject(r.project, 'test')).project;
  assert.equal(back.tracks[0].compositeMode, 'difference');
  assert.equal(back.tracks[0].native!.records![0].mapped, 'difference');
});

test('a mode the user chose is kept; an unknown class stays unsupported', () => {
  const p = oldImport([FLIPPY_CLASS, 'DEADBEEF-0000-0000-0000-000000000000'], ['add']);
  const r = reevaluateNative(p);
  assert.deepEqual(r.compositing, { applied: 0, own: 1 });
  assert.equal(r.project.tracks[0].compositeMode, 'add');
  assert.equal(r.project.tracks[1].compositeMode, undefined);
  const report = currentCompatibility(r.project)!;
  const unknown = report.items.find((i) => i.code === 'composite-custom' && i.native === 'DEADBEEF-0000-0000-0000-000000000000');
  assert.equal(unknown?.status, 'unsupported');
  const known = report.items.find((i) => i.code === 'composite-custom' && i.native === FLIPPY_CLASS);
  assert.match(known!.title, /Re-evaluate/);
});

test('the current report follows the track: mapped, then changed by the user', () => {
  const r = reevaluateNative(oldImport([FLIPPY_CLASS])).project;
  let rep = currentCompatibility(r)!;
  assert.equal(rep.items.find((i) => i.code === 'composite-custom-mapped')?.status, 'implemented');
  assert.ok(!rep.items.some((i) => i.code === 'composite-custom'));
  const changed: Project = { ...r, tracks: r.tracks.map((t, i) => (i === 0 ? { ...t, compositeMode: 'screen' } : t)) };
  rep = currentCompatibility(changed)!;
  assert.equal(rep.items.find((i) => i.code === 'composite-custom-changed')?.status, 'preserved');
});

test('Difference on controlled pictures: |below − picture| where both show, either alone elsewhere', () => {
  const near = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  // compositePixel(mode, picture (the track), below): premultiplied RGBA.
  assert.ok(near(compositePixel('difference', [0.7, 0.3, 0.5, 1], [0.2, 0.9, 0.5, 1]), [0.5, 0.6, 0, 1]));
  // A transparent picture leaves what is below.
  assert.ok(near(compositePixel('difference', [0, 0, 0, 0], [0.2, 0.9, 0.5, 1]), [0.2, 0.9, 0.5, 1]));
  // Over transparency (nothing below) the picture shows as it is.
  assert.ok(near(compositePixel('difference', [0.7, 0.3, 0.5, 1], [0, 0, 0, 0]), [0.7, 0.3, 0.5, 1]));
  // Black changes nothing; white inverts.
  assert.ok(near(compositePixel('difference', [0, 0, 0, 1], [0.25, 0.5, 0.75, 1]), [0.25, 0.5, 0.75, 1]));
  assert.ok(near(compositePixel('difference', [1, 1, 1, 1], [0.25, 0.5, 0.75, 1]), [0.75, 0.5, 0.25, 1]));
});

const FLIPPY = new URL('./e2e/media/veg/THE%20EPICNESS%20OF%20FLIPPY%20VEG%20FILE.veg', import.meta.url);
test('THE EPICNESS OF FLIPPY: its four custom-compositor tracks import as Difference, as VEGAS Pro 18 reports them', { skip: !existsSync(FLIPPY) && 'private fixture not present' }, () => {
  const doc = readVeg(new Uint8Array(readFileSync(FLIPPY)));
  // The native track blocks, in file order (the inventory's track order and event counts).
  assert.deepEqual(doc.tracks.map((t) => [t.kind, t.events.length, t.compositeMode, t.compositor ?? null]), [
    [3, 6, 4, null], [3, 1, 0xffffffff, FLIPPY_CLASS], [3, 2, 0xffffffff, FLIPPY_CLASS], [3, 28, 0xffffffff, FLIPPY_CLASS], [3, 636, 0xffffffff, FLIPPY_CLASS],
    [2, 779, undefined, null], [2, 3, undefined, null],
  ]);
  const { project: p, report } = importVeg(doc, 'THE EPICNESS OF FLIPPY VEG FILE.veg');
  assert.deepEqual(p.tracks.filter((t) => t.type === 'video').map((t) => t.compositeMode ?? 'source-alpha'), ['source-alpha', 'difference', 'difference', 'difference', 'difference']);
  assert.ok(p.tracks.filter((t) => t.type === 'video').every((t) => t.volume === 1), 'composite level 1.0 kept');
  assert.equal(report.items.find((i) => i.code === 'composite-custom-mapped')?.count, 4);
  assert.ok(!report.items.some((i) => i.code === 'composite-custom'));
  const cur = currentCompatibility({ ...p, native: { ...p.native!, original: undefined } })!;
  assert.equal(cur.items.find((i) => i.code === 'composite-custom-mapped')?.count, 4);
  // Nothing left for Re-evaluate to do with them.
  assert.deepEqual(reevaluateNative(p).compositing, { applied: 0, own: 0 });
});
