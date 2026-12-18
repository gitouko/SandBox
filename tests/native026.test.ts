/**
 * 0.2.6's native timing, framing, curves and provenance: the source clock of rated events, the
 * loop period, Pan/Crop framing without Maintain aspect ratio, velocity envelopes, animated curve
 * values and the format 12 fields, on synthetic values and on the owner's projects when present.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { asset, S } from './helpers.ts';
import { createProject, loopPeriod, mediaTime, sourceDelta, sourceRange, VEGAS_AAC_LEAD, type Project, type VideoEvent } from '../src/core/model.ts';
import { addAsset, insertMedia, replaceAsset, resolveAsset, setAssetLead, setReverse, splitEvents, trimEvents, withVelocity } from '../src/core/edit.ts';
import { panAt, refMapping } from '../src/core/pancrop.ts';
import { velocityAt, velocityTravel, velocityTurns, type VelocityPoint } from '../src/core/velocity.ts';
import { curveAt, curvePoints, curveTable, matchCurves } from '../src/core/curves.ts';
import { mix } from '../src/core/anim.ts';
import { createEffect, effectAt, setEffectParamsAt, type Effect } from '../src/core/effects.ts';
import { FORMAT_VERSION, parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { importVeg, placeInFile, velocityPoints } from '../src/core/veg/import.ts';
import { paramBody, readVeg } from '../src/core/veg/read.ts';
import { Block } from '../src/core/veg/riff.ts';
import { mapVideoFx, type MapNote, type NativeFx } from '../src/core/veg/nativeFx.ts';

const MEDIA = new URL('./e2e/media/veg/', import.meta.url);
const load = (name: string) => { const f = new URL(name, MEDIA); return existsSync(f) ? new Uint8Array(readFileSync(f)) : null; };
const video = (p: Project): VideoEvent => p.tracks.flatMap((t) => t.events).find((e): e is VideoEvent => e.type === 'video')!;
const roundTrip = (p: Project) => parseProjectFile(serializeProject(p, 'test')).project;

test('a native take offset is in the event\'s own time: its place in the media is offset × rate, kept below a frame', () => {
  assert.equal(placeInFile(10_000_000n, 1), S);
  assert.equal(placeInFile(10_000_000n, 0.25), S / 4);
  assert.equal(placeInFile(10_000_000n, 4), 4 * S);
  // 1.2345678 s at 1/3: not on any frame, and not moved to one.
  const at = placeInFile(12_345_678n, 1 / 3);
  assert.ok(Math.abs(at - (1.2345678 / 3) * S) < 1);
  assert.notEqual(at % (S / 30), 0);
});

test('rated events of every corpus project end where their media ends (offset + rest) × rate', (t) => {
  let seen = 0;
  for (const f of ['New MAD VEG 3 Remake.veg', 'scan.veg', 'CoolVEGReplace.veg', 'THE EPICNESS OF FLIPPY VEG FILE.veg', 'X Goes Crazy.veg']) {
    const bytes = load(f);
    if (!bytes) continue;
    const doc = readVeg(bytes);
    const { project: p } = importVeg(doc, f);
    const byId = new Map(p.tracks.flatMap((x) => x.events).map((e) => [e.native!.id, e]));
    for (const e of doc.tracks.flatMap((x) => x.events)) {
      const take = e.takes[e.activeTake] ?? e.takes[0];
      const made = byId.get(e.id.toString());
      if (!made || !take || e.rate === 1 || made.reverse || made.source.kind !== 'media') continue;
      seen++;
      assert.equal(made.sourceStart, placeInFile(take.offset, e.rate));
      assert.deepEqual(made.native!.take, { offset: take.offset.toString(), rate: e.rate, start: made.sourceStart });
    }
  }
  if (!seen) t.skip('the owner\'s projects are not here');
});

test('looping media repeats by the picture\'s own length, once it is known', () => {
  const a = asset('a', 'video', 30.998639, { loop: true });
  assert.equal(loopPeriod(a), a.duration);
  const b = { ...a, video: { ...a.video!, duration: Math.round(30.864167 * S) } };
  assert.equal(loopPeriod(b), Math.round(30.864167 * S));
  assert.equal(mediaTime(b, b.video.duration + 5), 5);
  assert.equal(mediaTime(b, -5), b.video.duration - 5);
  assert.equal(loopPeriod({ ...b, loop: undefined }), 0);
  assert.equal(loopPeriod({ ...b, kind: 'audio' }), b.duration);
});

const boxOf = (p: Project, e: VideoEvent) => {
  const v = p.assets[(e.source as { assetId: string }).assetId].video!;
  return panAt(e.panCrop, e.offset, [v.width, v.height]);
};

test('Pan/Crop of another picture size: 480×360 to 624×352 with Maintain aspect ratio off frames 624×352', () => {
  let p = addAsset(createProject(), asset('m', 'video', 10, { video: { width: 480, height: 360, codec: 'avc', fps: 30, rotation: 0 } }));
  p = insertMedia(p, 'm', 0).project;
  const set = (keepAspect: boolean) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, panCrop: { keepAspect, keys: [{ ...e.panCrop.keys[0], x: 240, y: 180, w: 480, h: 360 }] } } : e)) })) }) as Project;
  const found = asset('n', 'video', 10, { video: { width: 624, height: 352, codec: 'avc', fps: 24, rotation: 0 } });
  const off = replaceAsset(set(false), 'm', found, false);
  const e = video(off);
  assert.equal(e.panCrop.fit, 'stretch');
  const box = boxOf(off, e);
  assert.deepEqual([box.x, box.y, box.w, box.h].map((v) => Math.round(v * 1e6) / 1e6), [312, 176, 624, 352]);
  // 0.2.7: a box showing the whole old picture shows the whole new one, as in VEGAS (its default box, in the frame's shape).
  const on = replaceAsset(set(true), 'm', found, false);
  const kept = boxOf(on, video(on));
  assert.equal(video(on).panCrop.ref, undefined);
  assert.deepEqual([kept.w, kept.h].map(Math.round), [626, 352], 'the whole new picture');
  // A box of its own with the aspect ratio kept: the new picture fitted inside the old area, as before.
  const own = { ...set(true), tracks: set(true).tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, panCrop: { ...e.panCrop, keys: [{ ...e.panCrop.keys[0], w: 400, h: 300 }] } } : e)) })) } as Project;
  const fitted = replaceAsset(own, 'm', found, false);
  assert.deepEqual(video(fitted).panCrop.ref, [480, 360]);
  assert.equal(video(fitted).panCrop.fit, undefined);
  const mk = refMapping([480, 360], [624, 352]);
  const ownBox = boxOf(fitted, video(fitted));
  assert.deepEqual([ownBox.w, ownBox.h].map((v) => Math.round(v * 1e3) / 1e3), [400 / mk.kx, 300 / mk.ky].map((v) => Math.round(v * 1e3) / 1e3), 'the old area');
  // A second replacement keeps the mapping; the original size drops it.
  const back = replaceAsset(off, 'm', asset('o', 'video', 10, { video: { width: 480, height: 360, codec: 'avc', fps: 30, rotation: 0 } }), false);
  assert.equal(video(back).panCrop.ref, undefined);
  assert.equal(video(back).panCrop.fit, undefined);
  // Saved, opened, and read by an older format as what it would have meant there.
  assert.deepEqual(roundTrip(off).tracks, off.tracks);
  const m = refMapping([480, 360], [624, 352], 'stretch');
  assert.deepEqual([m.kx, m.ky], [480 / 624, 360 / 352]);
});

test('a velocity envelope moves the source by its exact integral, whatever way a time is reached', () => {
  const v: VelocityPoint[] = [{ time: 0, interp: 'linear', value: 0.25 }, { time: S, interp: 'smooth', value: 0.25 }, { time: 2 * S, interp: 'fast', value: 4 }, { time: 3 * S, interp: 'hold', value: -1 }, { time: 4 * S, interp: 'linear', value: 1 }];
  let sum = 0;
  const n = 400_000;
  for (let i = 0; i < n; i++) sum += velocityAt(v, ((i + 0.5) / n) * 5 * S) * ((5 * S) / n);
  assert.ok(Math.abs(velocityTravel(v, 0, 5 * S) - sum) / S < 1e-4, `${velocityTravel(v, 0, 5 * S) / S} against ${sum / S}`);
  for (const at of [0.3, 1.4, 2.9, 3.5]) assert.ok(Math.abs(velocityTravel(v, 0, at * S) + velocityTravel(v, at * S, 5 * S) - velocityTravel(v, 0, 5 * S)) < 1e-3);
  assert.ok(velocityTurns(v, 0, 5 * S).some((x) => x > 2 * S && x < 3 * S), 'turns where it passes 0');
});

test('an event with a velocity envelope keeps its reading position through splits and trims', () => {
  let p = insertMedia(addAsset(createProject(), asset('m', 'video', 60, { audio: undefined })), 'm', 0).project;
  const id = video(p).id;
  const points: VelocityPoint[] = [{ time: 0, interp: 'smooth', value: 0.5 }, { time: 20 * S, interp: 'linear', value: 2 }];
  p = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? withVelocity(e as VideoEvent, points) : e)) })) } as Project;
  const at = (q: Project, time: number) => { const e = q.tracks.flatMap((t) => t.events).find((x) => x.start <= time && x.start + x.length > time)!; return e.sourceStart! + sourceDelta(e, time - e.start); };
  const whole = [1, 7.3, 12, 18.9].map((s) => at(p, s * S));
  const split = splitEvents(p, [id], 9 * S);
  const cut = 'project' in split ? (split as { project: Project }).project : (split as unknown as Project);
  [1, 7.3, 12, 18.9].forEach((s, i) => assert.ok(Math.abs(at(cut, s * S) - whole[i]) <= 2, `split at ${s}`));
  const trimmed = trimEvents(p, [id], 'start', 3 * S);
  [7.3, 12, 18.9].forEach((s, i) => assert.ok(Math.abs(at(trimmed, s * S) - whole[i + 1]) <= 2, `trim at ${s}`));
  assert.deepEqual(roundTrip(p).tracks, p.tracks);
  const reversed = setReverse(p, [id], true);
  assert.deepEqual(sourceRange(video(reversed)).map(Math.round), sourceRange(video(p)).map(Math.round), 'reversed over the same part');
  assert.equal(withVelocity(video(p), null).velocity, undefined);
});

test('native velocity points: 100 ns times, their curves, values within bounds', () => {
  const r = velocityPoints([{ time: 10_000_000n, value: 4, curve: 4 }, { time: 0n, value: 0.25, curve: 0 }, { time: 20_000_000n, value: 99, curve: 1 }], 7)!;
  assert.deepEqual(r.points.map((x) => [x.time, x.value]), [[7, 0.25], [S + 7, 4], [2 * S + 7, 10]]);
  assert.equal(r.limited, true);
  assert.equal(r.points[0].interp, 'hold');
  assert.equal(velocityPoints([], 0), null);
});

test('New MAD VEG 3 Remake: its velocity envelope, Smart resample and every envelope point are carried', (t) => {
  const bytes = load('New MAD VEG 3 Remake.veg');
  if (!bytes) return t.skip('the project is not here');
  const { project: p, report } = importVeg(readVeg(bytes), 'x.veg');
  const moving = p.tracks.flatMap((x) => x.events).filter((e): e is VideoEvent => e.type === 'video' && !!e.velocity);
  assert.ok(moving.length >= 1);
  const e = moving.find((x) => x.velocity!.length === 3)!;
  assert.deepEqual(e.velocity!.map((x) => x.value), [0.25, 0.25, 4]);
  assert.equal(e.rate, 4);
  assert.equal(e.native!.envelopes!.find((x) => x.kind === 202)!.points.length, 3);
  assert.equal(p.settings.resample, 'smart');
  assert.ok(report.items.some((f) => f.code === 'event-velocity'));
  assert.deepEqual(roundTrip(p).tracks, p.tracks);
});

test('media located for a VEGAS project starts its AAC sound where VEGAS does; other media is left alone', () => {
  const unresolved = { ...asset('m', 'video', 10), unresolved: true as const, origin: 'C:\\a.mp4' };
  let p = insertMedia(addAsset(createProject(), unresolved), 'm', 0).project;
  const found = asset('f', 'video', 10);
  assert.equal(resolveAsset(p, 'm', found, true).assets.m.audio!.lead, VEGAS_AAC_LEAD);
  assert.equal(resolveAsset(p, 'm', found, false).assets.m.audio!.lead, undefined, 'a file that states its delay is read as it states');
  p = addAsset(createProject(), asset('n', 'video', 10));
  assert.equal(replaceAsset(p, 'n', found, false, true).assets.n.audio!.lead, undefined, 'not a VEGAS entry');
  const q = setAssetLead(p, 'n', 1024);
  assert.equal(roundTrip(q).assets.n.audio!.lead, 1024);
  assert.equal(setAssetLead(q, 'n', 0).assets.n.audio!.lead, undefined);
});

// Curves

const A = [0, 0, -0.2, 0, 0.2, 0.35, 0.4, 0.7, -0.1, -0.05, 0.1, 0.05, 1, 1, -0.2, -0.1, 0.2, 0];
const B = [0, 0.1, -0.2, 0, 0.1, 0.1, 0.2, 0.1, -0.05, 0, 0.05, 0.1, 0.6, 0.5, -0.1, 0, 0.1, 0, 0.8, 0.9, -0.05, -0.1, 0.05, 0.05, 1, 0.8, -0.1, 0, 0.2, 0];
const at = (v: number[], x: number) => curveAt(curvePoints(v, 6), x, true);

test('curves with different points are matched without changing their shape, and mixing does not depend on the way', () => {
  const [a, b] = matchCurves(A, B);
  assert.equal(a.length, b.length);
  for (let i = 0; i <= 200; i++) {
    assert.ok(Math.abs(at(a, i / 200) - at(A, i / 200)) < 1e-9);
    assert.ok(Math.abs(at(b, i / 200) - at(B, i / 200)) < 1e-9);
  }
  const mid = mix(A, B, 0.4) as number[];
  for (const q of [0.1, 0.5, 0.9]) for (let i = 0; i <= 50; i++) assert.ok(Math.abs(at(mix(A, mid, q) as number[], i / 50) - at(mix(A, B, 0.4 * q) as number[], i / 50)) < 1e-9);
});

test('a curve\'s table is the curve', () => {
  const t = curveTable(curvePoints(B, 6), true, 0, 1, 1024);
  for (let i = 0; i < 1024; i++) assert.ok(Math.abs(t[i] - at(B, i / 1023)) < 1e-7);
});

test('Color Curves animate: a key per curve, saved and opened, its shape moving between them', () => {
  let fx = createEffect('color-curves', { red: A } as never) as Effect;
  fx = { ...fx, anim: { red: [{ time: 0, interp: 'linear', value: A }, { time: S, interp: 'linear', value: B }] } } as Effect;
  const half = effectAt(fx, S / 2) as unknown as { params: { red: number[] } };
  assert.ok(Math.abs(at(half.params.red, 0) - 0.05) < 1e-12);
  let p = insertMedia(addAsset(createProject(), asset('m', 'video', 10, { audio: undefined })), 'm', 0).project;
  p = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, effects: [fx] } : e)) })) } as Project;
  assert.deepEqual(roundTrip(p).tracks, p.tracks);
  const edited = setEffectParamsAt(fx, S / 2, { red: A } as never) as unknown as { anim: Record<string, unknown[]> };
  assert.equal(edited.anim.red.length, 3, 'a change at the cursor adds a key');
});

/** A Color Curves record as VEGAS stores one (colorCurves.ts): each curve from (0, lo) to (255, hi). */
function curvesText(ends: [number, number][]): string {
  const b = new Uint8Array(20 + 104 * 8);
  const d = new DataView(b.buffer);
  d.setUint32(0, 1, true);
  ends.forEach(([lo, hi], c) => {
    d.setUint32(4 + 4 * c, 2, true);
    [[0, lo], [255, hi]].forEach(([x, y], i) => { d.setFloat64(20 + 104 * (2 * c + i), x, true); d.setFloat64(28 + 104 * (2 * c + i), y, true); });
  });
  return Buffer.from(b).toString('base64');
}

test('keyed text parameters are read where they use their record up exactly, and kept as stored otherwise', () => {
  const text = (s: string) => { const b = Buffer.from(`${s}\0`, 'utf16le'); const n = Buffer.alloc(4); n.writeUInt32LE(b.length); return Buffer.concat([n, b]); };
  const key = (frame: number, interp: number, s: string) => { const h = Buffer.alloc(12); h.writeDoubleLE(frame, 0); h.writeInt32LE(interp, 8); return Buffer.concat([h, text(s)]); };
  const n = Buffer.alloc(4); n.writeUInt32LE(2);
  const body = new Uint8Array(Buffer.concat([text('first'), n, key(0, 1, 'first'), key(30, 2, 'a longer second value')]));
  const r = paramBody(new Block(body, 0, body.length), 0, body.length);
  assert.deepEqual(r.keys.map((k) => [k.frame, k.interpolation, k.text]), [[0, 1, 'first'], [30, 2, 'a longer second value']]);
  for (const bad of [body.slice(0, -1), new Uint8Array([...body, 0])]) {
    const x = paramBody(new Block(bad, 0, bad.length), 0, bad.length);
    assert.equal(x.keys.length, 0);
    assert.equal(x.value, null);
  }
});

test('native animated Color Curves become keyframes of each curve that changes', () => {
  const straight: [number, number][] = [[0, 255], [0, 255], [0, 255], [0, 255]];
  const first = curvesText(straight);
  const second = curvesText([[255, 0], [0, 255], [0, 255], [0, 255]]);
  const fx: NativeFx = { plugin: 'com.sonycreativesoftware:colorcurves', layout: 'ofx', bypass: false, params: { Property: first }, nativeKeys: [], keys: { Property: [{ time: S, interp: 1, value: [], text: second }, { time: 0, interp: 1, value: [], text: first }] } };
  const notes: MapNote[] = [];
  const e = mapVideoFx(fx, 'color-curves', notes) as unknown as { anim: Record<string, { time: number; value: number[] }[]> };
  assert.deepEqual(Object.keys(e.anim), ['red']);
  assert.deepEqual(e.anim.red.map((k) => k.time), [0, S]);
  assert.ok(Math.abs(at(e.anim.red[1].value, 0) - 1) < 1e-9);
  assert.ok(notes.some((x) => x.code === 'curves-animated' && x.status === 'inferred'));
  const bad: MapNote[] = [];
  const kept = mapVideoFx({ ...fx, keys: { Property: [{ time: 0, interp: 1, value: [], text: 'nonsense' }] } }, 'color-curves', bad)!;
  assert.equal(kept.anim, undefined);
  assert.ok(bad.some((x) => x.code === 'curves-keys-unread'));
});

test('CoolVEGReplace: its animated Color Curves are read whole and carried (three keys)', (t) => {
  const bytes = load('CoolVEGReplace.veg');
  if (!bytes) return t.skip('the project is not here');
  const doc = readVeg(bytes);
  const fx = doc.tracks.flatMap((x) => [...x.effects, ...x.events.flatMap((e) => e.effects)]).find((f) => /colorcurves/i.test(f.plugin) && f.keys.length)!;
  assert.deepEqual(fx.keys[0][1].map((k) => [Math.round(k.frame * 100) / 100, k.interpolation, k.text!.length]), [[0, 1, 2978], [48.53, 1, 2978], [114, 1, 1151]]);
  const { project: p, report } = importVeg(doc, 'x.veg');
  const made = p.tracks.flatMap((x) => [...((x as { videoEffects?: Effect[] }).videoEffects ?? []), ...x.events.flatMap((e) => (e.type === 'video' ? e.effects : []))]).find((f) => f.kind === 'color-curves' && f.anim)!;
  assert.ok(Object.values(made.anim!).every((keys) => keys!.length === 3));
  assert.ok(report.items.some((i) => i.code === 'curves-animated'));
});

// Format 12

test(`format ${FORMAT_VERSION} refuses malformed new fields, and older formats never had them`, () => {
  let p = insertMedia(addAsset(createProject(), asset('m', 'video', 10, { audio: undefined })), 'm', 0).project;
  const id = video(p).id;
  p = { ...p, settings: { ...p.settings, resample: 'smart' }, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...withVelocity(e as VideoEvent, [{ time: 0, interp: 'linear', value: 2 }]), resample: 'disable' } : e)) })) } as Project;
  const file = JSON.parse(serializeProject(p, 'test'));
  const open = (change: (f: any) => void) => { const f = structuredClone(file); change(f); return () => parseProjectFile(JSON.stringify(f)); };
  const ev = (f: any) => f.project.tracks.flatMap((t: any) => t.events).find((e: any) => e.velocity);
  assert.doesNotThrow(open(() => {}));
  assert.throws(open((f) => { delete ev(f).sourceStart; }));
  assert.throws(open((f) => { ev(f).velocity[0].value = 11; }));
  assert.throws(open((f) => { ev(f).velocity = new Array(10_001).fill(ev(f).velocity[0]); }));
  assert.throws(open((f) => { ev(f).resample = 'flow'; }));
  assert.throws(open((f) => { f.project.assets.m.video.duration = -1; }));
  const old = open((f) => { f.version = 11; f.project.settings.resample = 'disable'; })();
  assert.equal(video(old.project).velocity, undefined);
  assert.equal(video(old.project).resample, undefined);
});
