/**
 * 0.2.3 native mask recovery (Re-evaluate Native Compatibility): masks kept by
 * a 0.2.2 import become editable masks on request — mask-only events
 * included, read again losslessly from their raw bytes — never replacing a
 * mask of the event's own, never bringing back one the user removed, never
 * twice; a format 8 file opens with its masks unapplied.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createProject, type NativeMask, type Project, type VideoEvent } from '../src/core/model.ts';
import { addAsset, insertMedia, splitEvents, trimEvents } from '../src/core/edit.ts';
import { reevaluateNative, recoverableCount } from '../src/core/veg/recover.ts';
import { currentCompatibility } from '../src/core/veg/current.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { importVeg } from '../src/core/veg/import.ts';
import { readVeg } from '../src/core/veg/read.ts';
import { ellipsePath, evalMask } from '../src/core/mask.ts';
import { asset, S } from './helpers.ts';

const native = (keys = 1): NativeMask => ({
  enabled: true, applyToFx: false,
  keys: Array.from({ length: keys }, (_, k) => ({ time: String(k * 10_000_000), curve: 0, paths: [{ id: '5', closed: true, antialias: true, mode: 1, opacity: 1, feather: 3, featherAmount: 0.02, flags: 3, anchors: [
    { id: '1', x: 10 + 20 * k, y: 10, inX: 10 + 20 * k, inY: 10, outX: 10 + 20 * k, outY: 10, kind: -1 },
    { id: '2', x: 200 + 20 * k, y: 10, inX: 200 + 20 * k, inY: 10, outX: 200 + 20 * k, outY: 10, kind: -1 },
    { id: '3', x: 100 + 20 * k, y: 150, inX: 100 + 20 * k, inY: 150, outX: 100 + 20 * k, outY: 150, kind: -1 },
  ] }] })),
});

/** A 0.2.2-style imported project: one video event with a kept, never-mapped mask and no effect records. */
function old(keys = 1): Project {
  let p = createProject();
  p = addAsset(p, asset('v', 'video', 10));
  p = insertMedia(p, 'v', 0).project;
  p = { ...p, native: { format: 'veg', file: 'x.veg', version: 0x0b0100, label: 'Vegas Pro 11.1' } };
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, native: { id: '1', mask: native(keys) } } : e)) })) };
}
const video = (p: Project) => p.tracks.flatMap((t) => t.events).filter((e): e is VideoEvent => e.type === 'video');

test('a mask-only event is recovered: its kept mask becomes editable, marked recovered; again changes nothing', () => {
  const p = old();
  assert.equal(recoverableCount(p), 1);
  const r = reevaluateNative(p);
  assert.deepEqual(r.masks, { applied: 1, partial: 0, own: 0 });
  assert.equal(r.added.size, 0);
  const e = video(r.project)[0];
  assert.equal(e.native!.mask!.mapped, 'recovered');
  assert.equal(e.panCrop.mask!.keys[0].paths[0].anchors.length, 3);
  assert.equal(e.panCrop.mask!.keys[0].paths[0].feather, 'both');
  assert.equal(recoverableCount(r.project), 0);
  assert.equal(reevaluateNative(r.project).masks.applied, 0, 'never twice');
  const cur = currentCompatibility(r.project)!;
  assert.ok(cur.items.some((i) => i.code === 'pan-mask-recovered' && i.status === 'implemented'));
});

test('the user\'s work wins: a removed recovered mask stays removed, an event\'s own mask is never replaced', () => {
  const r = reevaluateNative(old()).project;
  const removed: Project = { ...r, tracks: r.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, panCrop: { keepAspect: e.panCrop.keepAspect, keys: e.panCrop.keys } } : e)) })) };
  assert.equal(reevaluateNative(removed).masks.applied, 0);
  assert.equal(currentCompatibility(removed)!.items.find((i) => i.code === 'pan-mask-removed')!.count, 1);
  const own = old();
  const mine = ellipsePath('mine', 0, 0, 50, 50);
  const withOwn: Project = { ...own, tracks: own.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, panCrop: { ...e.panCrop, mask: { enabled: true, applyToFx: false, keys: [{ time: 0, interp: 'linear', paths: [mine] }] } } } : e)) })) };
  const q = reevaluateNative(withOwn);
  assert.deepEqual(q.masks, { applied: 0, partial: 0, own: 1 });
  assert.equal(video(q.project)[0].panCrop.mask!.keys[0].paths[0].id, 'mine');
  assert.equal(currentCompatibility(withOwn)!.items.find((i) => i.code === 'pan-mask-own')!.count, 1);
});

test('split and trimmed halves of an old import: each half gets the mask at the same content time (inferred timing for animated masks)', () => {
  let p = old(2);
  p = splitEvents(p, null, 3 * S).project;
  const [l, r] = video(p);
  p = trimEvents(p, [l.id], 'start', S / 2);
  const rec = reevaluateNative(p);
  assert.equal(rec.masks.applied, 2);
  const [a, b] = video(rec.project);
  assert.deepEqual(a.native!.mask!.mappedNotes, ['timing-inferred']);
  // Keys at the original content times, whatever the halves' offsets are now.
  for (const e of [a, b]) assert.deepEqual(e.panCrop.mask!.keys.map((k) => k.time), [0, S]);
  const x = (e: VideoEvent, t: number) => evalMask(e.panCrop.mask!, t)[0].anchors[0].x;
  assert.equal(x(a, S / 2), 20);
  assert.equal(x(b, 3 * S), 30);
  void r;
});

test('a format 8 file opens with its kept masks unapplied and unchanged in meaning', () => {
  const p = old();
  const doc = JSON.parse(serializeProject(p, 'test'));
  doc.version = 8;
  delete doc.project.settings.resample; // (0.2.6 reads Smart resample)
  const m = doc.project.tracks.flatMap((t: { events: { native?: { mask?: { keys: { time: unknown; paths: { id: unknown; anchors: { id: unknown }[] }[] }[] } } }[] }) => t.events).find((e: { native?: unknown }) => e.native).native.mask;
  for (const k of m.keys) { k.time = Number(k.time); for (const path of k.paths) { path.id = Number(path.id); for (const a of path.anchors) a.id = Number(a.id); } }
  const back = parseProjectFile(JSON.stringify(doc));
  assert.equal(back.version, 8);
  assert.equal(video(back.project)[0].panCrop.mask, undefined);
  assert.deepEqual(video(back.project)[0].native!.mask, native());
  assert.equal(reevaluateNative(back.project).masks.applied, 1);
});

const FLIPPY = new URL('./e2e/media/veg/THE%20EPICNESS%20OF%20FLIPPY%20VEG%20FILE.veg', import.meta.url);

test('THE EPICNESS OF FLIPPY imported by 0.2.2: Re-evaluate applies its 7 masks exactly as a 0.2.3 import does (ids and anchors from the raw bytes)', { skip: !existsSync(FLIPPY) && 'private fixture not present' }, () => {
  const fresh = importVeg(readVeg(new Uint8Array(readFileSync(FLIPPY))), 'THE EPICNESS OF FLIPPY VEG FILE.veg').project;
  // What 0.2.2 saved: no editable masks, kept masks never mapped, numbers for ids, no origin.
  const doc = JSON.parse(serializeProject(fresh, 'test'));
  doc.version = 8;
  delete doc.project.settings.resample; // (0.2.6 reads Smart resample)
  // (0.2.4 maps effects 0.2.2 had no kinds for: as 0.2.2 saved, they are not there and their records unmapped.)
  const OLD_KINDS = new Set(['hsl', 'invert', 'vignette', 'color-curves', 'convolution', 'mirror', 'spherize', 'bump-map', 'gaussian-blur', 'linear-blur', 'deform']);
  const OLD_AUDIO = new Set(['gain', 'pan', 'eq', 'distortion', 'express-distortion', 'pitch-shift-fx', 'track-gate', 'track-compressor', 'track-eq']);
  const newOut = new Set((doc.project.outputEffects ?? []).filter((f: { kind: string }) => !OLD_KINDS.has(f.kind)).map((f: { id: string }) => f.id));
  doc.project.outputEffects = (doc.project.outputEffects ?? []).filter((f: { id: string }) => !newOut.has(f.id));
  for (const r of doc.project.native.records ?? []) if (newOut.has(r.mapped)) delete r.mapped;
  for (const t of doc.project.tracks) {
    if (t.audioEffects) {
      const gone = new Set(t.audioEffects.filter((f: { kind: string }) => !OLD_AUDIO.has(f.kind)).map((f: { id: string }) => f.id));
      t.audioEffects = t.audioEffects.filter((f: { id: string }) => !gone.has(f.id));
      for (const r of t.native?.records ?? []) if (gone.has(r.mapped)) delete r.mapped;
      if (!t.audioEffects.length) delete t.audioEffects;
    }
  }
  for (const t of doc.project.tracks) for (const e of t.events) {
    if (e.effects) {
      const gone = new Set(e.effects.filter((f: { kind: string }) => !(t.type === 'video' ? OLD_KINDS : OLD_AUDIO).has(f.kind)).map((f: { id: string }) => f.id));
      e.effects = e.effects.filter((f: { id: string }) => !gone.has(f.id));
      for (const r of e.native?.records ?? []) if (gone.has(r.mapped)) delete r.mapped;
    }
    for (const f of e.effects ?? []) if (f.kind === 'color-curves') delete f.anim; // (0.2.6 animates curves)
    if (e.panCrop) delete e.panCrop.mask;
    const m = e.native?.mask;
    if (!m) continue;
    delete m.mapped; delete m.mappedNotes; delete m.base;
    for (const k of m.keys) { k.time = Number(k.time); for (const path of k.paths) { path.id = Number(path.id); for (const a of path.anchors) a.id = Number(a.id); } }
  }
  const old22 = parseProjectFile(JSON.stringify(doc)).project;
  assert.equal(video(old22).filter((e) => e.panCrop.mask).length, 0, 'opening never applies them');
  const r = reevaluateNative(old22);
  assert.equal(r.masks.applied, 7);
  const masks = (p: Project) => video(p).filter((e) => e.panCrop.mask).map((e) => [e.id, e.panCrop.mask]);
  assert.deepEqual(masks(r.project), masks(fresh));
  assert.ok(video(r.project).filter((e) => e.native?.mask).every((e) => e.native!.mask!.mapped === 'recovered'));
});
