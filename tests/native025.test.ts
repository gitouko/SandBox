/**
 * Native mappings added in 0.2.5: the legacy effect records (legacyFx.ts), the OFX effects read
 * by name, single keyframes, generated media, recovery, and the owner's projects when present.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createEffect } from '../src/core/effects.ts';
import { createProject, type NativeRecord, type Project, type VideoEvent } from '../src/core/model.ts';
import { insertGenerator } from '../src/core/edit.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { generatorIdentity, videoFxIdentity } from '../src/core/veg/catalog.ts';
import { curveInterp } from '../src/core/veg/curves.ts';
import { mapGenerator, ownSize } from '../src/core/veg/generated.ts';
import { mapLegacyFx } from '../src/core/veg/legacyFx.ts';
import { mapVideoFx, type MapNote, type NativeFx } from '../src/core/veg/nativeFx.ts';
import { readVeg } from '../src/core/veg/read.ts';
import { importVeg } from '../src/core/veg/import.ts';
import { recoverableCount, reevaluateNative } from '../src/core/veg/recover.ts';
import { processingCounts } from '../src/core/veg/summary.ts';
import { currentCompatibility } from '../src/core/veg/current.ts';

const DEFORM = 'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538';
const SECOND = 141_120_000;
type Loose = { kind: string; params: Record<string, any>; bypass: boolean; anim?: Record<string, { time: number; interp: string; value: any }[]> };

/** A legacy Deform record with the ten geometry controls in the order of their offsets (0x20…0x68). */
function deform(amount: number, v: number[], o: { center?: number; bgra?: number[]; pad?: number } = {}): Uint8Array {
  const b = new Uint8Array(112);
  const d = new DataView(b.buffer);
  d.setFloat64(0, amount, true);
  d.setUint32(8, o.center ?? 1, true);
  (o.bgra ?? [0, 0, 0, 0]).forEach((x, i) => d.setFloat32(12 + 4 * i, x, true));
  d.setUint32(28, o.pad ?? 0, true);
  v.forEach((x, i) => d.setFloat64(32 + 8 * i, x, true));
  return b;
}
const legacy = (plugin: string, data: Uint8Array, keys: [number, number, Uint8Array][] = [], bypass = false): NativeFx => ({ plugin, layout: 'legacy', bypass, params: {}, keys: {}, data, nativeKeys: keys.map(([time, curve, k]) => ({ time, curve, data: k })) });
const map = (fx: NativeFx, notes: MapNote[] = []) => mapLegacyFx(fx, notes) as unknown as Loose | null;
const NAMES = ['shearHorizontal', 'shearVertical', 'squeezeTop', 'squeezeBottom', 'squeezeLeft', 'squeezeRight', 'curveTop', 'curveBottom', 'curveLeft', 'curveRight'];

test('Deform: every geometry control from its own offset, the amount and the centering', () => {
  NAMES.forEach((name, i) => {
    const v = new Array(10).fill(0);
    v[i] = (i % 2 ? -1 : 1) * (0.1 + i * 0.08);
    const e = map(legacy(DEFORM, deform(0.75, v, { center: i % 2 })))!;
    assert.equal(e.kind, 'deform-2');
    assert.equal(e.params.amount, 0.75);
    assert.equal(e.params.centerImage, i % 2 === 1);
    NAMES.forEach((n, k) => assert.equal(e.params[n], k === i ? v[i] : 0, `${name} alone: ${n}`));
  });
});

test('Deform: the background is blue, green, red, alpha; its padding never becomes a color', () => {
  const notes: MapNote[] = [];
  const red = map(legacy(DEFORM, deform(1, new Array(10).fill(0), { bgra: [0, 0, 1, 1], pad: 0xdeadbeef })), notes)!;
  assert.deepEqual(red.params.background, [1, 0, 0, 1]);
  assert.ok(notes.some((n) => n.code === 'deform-background-order' && n.status === 'inferred'));
  // Leftover memory where the padding is changes nothing; a value no color has gives transparent, and says so.
  const padded: MapNote[] = [];
  assert.deepEqual(map(legacy(DEFORM, deform(1, new Array(10).fill(0.1), { pad: 0x7f123456 })), padded)!.params.background, [0, 0, 0, 0]);
  assert.equal(padded.length, 0);
  for (const bad of [[5, 0, 0, 1], [NaN, 0, 0, 1], [0, 0, 0, -3e30]]) {
    const n: MapNote[] = [];
    const e = map(legacy(DEFORM, deform(1, [0.5, 0, 0, 0, 0, 0, 0, 0, 0, 0], { bgra: bad })), n)!;
    assert.deepEqual(e.params.background, [0, 0, 0, 0], 'never clamped into a visible color');
    assert.equal(e.params.shearHorizontal, 0.5, 'the shape is still carried');
    assert.ok(n.some((x) => x.code === 'deform-background' && x.status === 'partial'));
  }
});

test('Deform: keyframes are what plays; the ordinary settings never override the key at 0', () => {
  const curved = new Array(10).fill(0); curved[6] = 0.3;
  const one = map(legacy(DEFORM, deform(1, new Array(10).fill(0)), [[0, 0, deform(-0.4, curved)]]))!;
  assert.equal(one.params.amount, -0.4);
  assert.equal(one.params.curveTop, 0.3);
  assert.equal(one.anim, undefined, 'one key is a static setting');
  const two = map(legacy(DEFORM, deform(1, curved), [[2 * SECOND, 4, deform(1, curved)], [SECOND, 1, deform(-1, curved)]], true))!;
  assert.equal(two.bypass, true);
  assert.equal(two.params.amount, -1);
  assert.deepEqual(two.anim, { amount: [{ time: SECOND, interp: 'hold', value: -1 }, { time: 2 * SECOND, interp: 'smooth', value: 1 }] }, 'only what differs is animated');
  // Animated shape, background and centering follow the same keys.
  const a = new Array(10).fill(0.2);
  const moving = map(legacy(DEFORM, deform(1, a), [[0, 2, deform(1, a, { center: 0 })], [SECOND, 3, deform(1, a.map((x) => -x), { bgra: [0, 1, 0, 0.5] })]]))!;
  assert.equal(Object.keys(moving.anim!).length, 12, 'ten controls, the background and the centering');
  assert.deepEqual(moving.anim!.centerImage.map((k) => k.value), [false, true]);
  assert.deepEqual(moving.anim!.squeezeLeft.map((k) => [k.interp, k.value]), [['slow', 0.2], ['fast', -0.2]]);
});

test('Deform: records that do not fit are refused, and unreadable keys never fall back to the ordinary settings', () => {
  assert.equal(map(legacy(DEFORM, new Uint8Array(111))), null);
  assert.equal(map(legacy(DEFORM, deform(7, new Array(10).fill(0)))), null);
  assert.equal(map(legacy(DEFORM, deform(1, new Array(10).fill(0), { center: 9 }))), null);
  assert.equal(map(legacy(DEFORM, deform(1, new Array(10).fill(0)), [[0, 0, new Uint8Array(4)]])), null);
  const notes: MapNote[] = [];
  const e = map(legacy(DEFORM, deform(1, new Array(10).fill(0)), [[0, 0, deform(0.5, new Array(10).fill(0))], [SECOND, 0, new Uint8Array(4)]]), notes)!;
  assert.equal(e.params.amount, 0.5);
  assert.ok(notes.some((n) => n.code === 'fx-keys-unread' && n.status === 'partial'));
});

const f64s = (...v: number[]) => { const b = new Uint8Array(v.length * 8); const d = new DataView(b.buffer); v.forEach((x, i) => d.setFloat64(i * 8, x, true)); return b; };

test('The other legacy records read their fields', () => {
  const wave = map(legacy('EC1A2314-0C38-11D2-9AAC-00A0C99B12C5', f64s(5, 0, 0.1, 0, 0, 0), [[0, 0, f64s(5, 0, 0.1, 0, 0, 0)], [SECOND, 0, f64s(5, 0, 0.1, 0, 6.28318530718 / 2, 0)]]))!;
  assert.equal(wave.params.verticalWaves, 5);
  assert.deepEqual(Object.keys(wave.anim!), ['verticalPhase']);
  assert.ok(Math.abs(wave.anim!.verticalPhase[1].value - 0.5) < 1e-9, 'radians to turns');
  const tv = map(legacy('B892D510-9487-4022-B261-738123B55E47', f64s(1, 0, 0, 1, 1, 0, 0, 0), [[0, 2, f64s(1, 0.3, 0.8, 0.5, 1, 0, 0, 0.1)], [SECOND, 0, f64s(1, 0.3, 0.8, 1, 1, 0, 0, 0.1)]]))!;
  assert.equal(tv.kind, 'tv-simulator-3');
  assert.equal(tv.params.detailZoom, 0, 'stored as the size itself: 1 is no zoom (TV Simulator Research, 0.2.6)');
  assert.equal(tv.params.lineSync, 0.5, 'the key at 0, not the neutral ordinary settings beside it');
  assert.deepEqual(tv.anim!.lineSync.map((k) => k.value), [0.5, 1]);
  const swirl = new Uint8Array(48); swirl.set(f64s(-1, 0.1, 0.2, 1, 0.5)); swirl[40] = 1;
  const notes: MapNote[] = [];
  const s = map(legacy('B3A8C4CF-E5AD-4B2F-A603-2F0FCB3B546E', swirl), notes)!;
  assert.deepEqual([s.params.amount, s.params.center[0], s.params.center[1], s.params.width, s.params.height, s.params.proportional], [-1, 0.6, 0.7, 1, 0.5, true], 'the center counts down from the middle (0.2.6: two events of THE EPICNESS OF FLIPPY against VEGAS\'s render)');
  assert.equal(s.kind, 'swirl-2');
  assert.ok(!notes.some((n) => n.code === 'legacy-center'));
  map(legacy('C8E20570-4059-4EDF-9CAE-EEF966DF3B19', swirl), notes);
  assert.ok(notes.some((n) => n.code === 'legacy-center'), 'Pinch/Punch is read the same way, unconfirmed');
  // Gradient Map: the colors are stored as made, read by place.
  const g = new Uint8Array(304); const gd = new DataView(g.buffer);
  gd.setFloat64(0, 0.5, true); gd.setUint32(12, 3, true);
  [[0, 0, 1, 1, 0], [1, 0, 0, 1, 1], [0, 1, 0, 1, 0.4]].forEach(([b, gr, r, a, at], i) => { [b, gr, r, a].forEach((x, k) => gd.setFloat32(16 + 32 * i + 4 * k, x, true)); gd.setFloat64(32 + 32 * i, at, true); });
  const gm = map(legacy('300F2F5F-D7C7-48BE-B796-90FC740B654E', g))!;
  assert.deepEqual([gm.params.count, gm.params.blend, gm.params.c1, gm.params.p2, gm.params.c2, gm.params.c3], [3, 0.5, [1, 0, 0, 1], 0.4, [0, 1, 0, 1], [0, 0, 1, 1]]);
  const news = new Uint8Array(16); news.set(f64s(0.254));
  assert.deepEqual(map(legacy('F32240A5-0996-475C-973A-BFCCF166E472', news))!.params, { dotSize: 0.254, type: 'monochrome' });
  news[8] = 2; const nn: MapNote[] = [];
  map(legacy('F32240A5-0996-475C-973A-BFCCF166E472', news), nn);
  assert.ok(nn.some((n) => n.code === 'newsprint-type' && n.status === 'partial'), 'a type no project shows is not given a name');
  const xml = new TextEncoder().encode('<Softlight><Stretch>0.1</Stretch><Strength>0.5</Strength><Diffusion>0.1</Diffusion><LowTrim>0</LowTrim><HighTrim>0.02</HighTrim><Saturation>0.25</Saturation><Hue>0.5</Hue></Softlight>');
  const soft = new Uint8Array(4 + xml.length); soft[0] = xml.length & 255; soft[1] = xml.length >> 8; soft.set(xml, 4);
  const sc = map(legacy('0065ED0E-1232-42BF-A455-133867EE9A4A', soft))!;
  assert.deepEqual([sc.kind, sc.params.contrast, sc.params.diffusion, sc.params.tint, sc.params.hue, sc.params.exterior], ['soft-contrast-2', 50, 20, 25, 180, 'none']);
});

test('One enumeration of native curves, for legacy effects too; unknown numbers are linear', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => curveInterp(n).interp), ['linear', 'hold', 'slow', 'fast', 'smooth', 'sharp']);
  assert.deepEqual(curveInterp(9), { interp: 'linear', known: false });
});

const ofx = (plugin: string, params: NativeFx['params'], keys: NativeFx['keys'] = {}): NativeFx => ({ plugin, layout: 'ofx', bypass: false, params, keys, nativeKeys: [] });
const viaId = (id: string, params: NativeFx['params'], keys: NativeFx['keys'] = {}, notes: MapNote[] = []) => mapVideoFx(ofx(id, params, keys), videoFxIdentity('ofx', id).sandbox!, notes) as unknown as Loose | null;

test('Picture in Picture: the file\'s parameters, y from the top, one Scale for both axes', () => {
  const notes: MapNote[] = [];
  const e = viaId('com.sonycreativesoftware:pictureinpicture', { Location: [0.16, 0.843], Scale: 0.333, Angle: 0, Opacity: 1 }, {}, notes)!;
  assert.deepEqual([e.kind, e.params.mode, e.params.scaleX, e.params.scaleY, e.params.angle, e.params.opacity], ['picture-in-picture', 'fixed-shape', 0.333, 0.333, 0, 1]);
  assert.ok(Math.abs(e.params.location[0] - 0.16) < 1e-12 && Math.abs(e.params.location[1] - 0.157) < 1e-12);
  assert.ok(!notes.some((n) => n.code === 'fx-param-unmapped' || n.code === 'fx-named'));
  const moving = viaId('com.sonycreativesoftware:pictureinpicture', { Location: [0, 0], Scale: 0.5 }, { Scale: [{ time: 0, interp: 0, value: [0.2] }, { time: SECOND, interp: 0, value: [0.8] }] })!;
  assert.deepEqual(moving.anim!.scaleX.map((k) => k.value), [0.2, 0.8]);
  assert.deepEqual(moving.anim!.scaleY, moving.anim!.scaleX, 'both axes keep one Scale while it moves');
});

test('One OFX keyframe: its value plays, reported when the ordinary one differs', () => {
  const notes: MapNote[] = [];
  const e = viaId('com.vegascreativesoftware:gaussianblur', { HorizontalRange: 0.5, VerticalRange: 0.1 }, { HorizontalRange: [{ time: 0, interp: 0, value: [0.2] }], VerticalRange: [{ time: 0, interp: 0, value: [0.1] }] }, notes)!;
  assert.ok(Math.abs(Number(Object.values(e.params)[0]) - 0.2) < 1e-9, JSON.stringify(e.params));
  assert.equal(e.anim, undefined);
  assert.equal(notes.filter((n) => n.code === 'fx-single-key').length, 1);
});

test('Effects no project shows yet are read by name, or kept when a name is not one of their controls', () => {
  const notes: MapNote[] = [];
  const b = viaId('com.vegascreativesoftware:brightnessandcontrast', { Brightness: 0.25, Contrast: -0.5, ContrastCenter: 0.4 }, {}, notes)!;
  assert.deepEqual(b.params, { brightness: 0.25, contrast: -0.5, center: 0.4 });
  assert.ok(notes.some((n) => n.code === 'fx-named' && n.status === 'inferred'));
  const unknown: MapNote[] = [];
  assert.equal(viaId('com.vegascreativesoftware:levels', { InputStart: 0.1, Wobble: 3 }, {}, unknown), null);
  assert.ok(unknown.some((n) => n.code === 'fx-names-unknown'));
  assert.equal(videoFxIdentity('ofx', 'com.example:levels').sandbox, undefined, 'another vendor\'s');
});

test('Generated media: OFX Solid Color keeps its color, keys and size, never its preset\'s name', () => {
  for (const id of ['com.sonycreativesoftware:solidcolor', '{Svfx:com.vegascreativesoftware:solidcolor}']) assert.equal(generatorIdentity(id, '').sandbox, 'solid-color', id);
  assert.equal(generatorIdentity('com.example:solidcolor', '').sandbox, undefined);
  const notes: MapNote[] = [];
  const g = mapGenerator(ofx('com.vegascreativesoftware:solidcolor', { Color: [0.5, 0.25, 1, 0.75] }), 'White', notes)!;
  assert.deepEqual(g, { kind: 'generated', generator: 'solid-color', params: { color: [0.5, 0.25, 1, 0.75] } });
  const k = mapGenerator(ofx('com.vegascreativesoftware:solidcolor', { Color: [1, 1, 1, 1] }, { Color: [{ time: 0, interp: 0, value: [1, 0, 0, 1] }, { time: SECOND, interp: 0, value: [0, 0, 1, 1] }] }), '', [])!;
  assert.deepEqual(k.params.color, [1, 0, 0, 1]);
  assert.equal(k.anim!.color.length, 2);
  assert.equal(mapGenerator(ofx('com.vegascreativesoftware:solidcolor', {}), '', []), null, 'no color stored: not guessed');
  assert.deepEqual(ownSize(4096, 2304, [1280, 720]), [4096, 2304]);
  assert.equal(ownSize(1280, 720, [1280, 720]), undefined);
  assert.equal(ownSize(100000, 10, [1280, 720]), undefined);
});

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const videoOf = (p: Project) => p.tracks.flatMap((t) => t.events).find((e) => e.type === 'video') as VideoEvent;

test('Recovery: kept Deform, Picture in Picture and Solid Color become SandBox\'s on request only, once, and saved projects keep their old Deform', () => {
  let p = insertGenerator(createProject(), 'solid-color', 0, null, { color: [0, 0, 0, 0] }).project;
  const v = [0, 0, 0.5, 0.5, 0, 0, 0, 0, 0, 0];
  const records: NativeRecord[] = [
    { kind: 'generator', plugin: 'com.vegascreativesoftware:solidcolor', name: 'VEGAS Solid Color', layout: 'ofx', params: { Color: [0, 1, 0, 1] } },
    { kind: 'video-fx', plugin: DEFORM, name: 'Deform (legacy)', layout: 'legacy', position: 1, data: b64(deform(1, new Array(10).fill(0))), keys: [{ time: 0, curve: 0, data: b64(deform(0.5, v)) }] },
    { kind: 'video-fx', plugin: 'com.sonycreativesoftware:pictureinpicture', name: 'Picture in Picture', layout: 'ofx', position: 3, params: { Location: [0.84, 0.843], Scale: 0.333 } },
  ];
  const own = createEffect('deform', { amount: 0.25, curveTop: 0.5 } as never);
  p = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, effects: [own], native: { id: '1', records: [...records, { kind: 'video-fx', plugin: 'x', name: 'x', layout: 'ofx', position: 2, mapped: own.id }], notes: ['generator-unsupported'] } }) as VideoEvent) })) };
  const opened = parseProjectFile(serializeProject(p, 'test')).project;
  assert.deepEqual(opened, p, 'opening changes nothing');
  assert.equal(recoverableCount(opened), 3);
  const r = reevaluateNative(opened);
  const e = videoOf(r.project);
  assert.deepEqual(e.effects.map((f) => f.kind), ['deform-2', 'deform', 'picture-in-picture'], 'native order around the effect the user has');
  assert.deepEqual(e.effects[1], own, 'the older Deform is never replaced by recovery');
  assert.equal((e.effects[0] as unknown as Loose).params.amount, 0.5);
  assert.deepEqual(e.source.kind === 'generated' && e.source.params.color, [0, 1, 0, 1]);
  assert.equal(e.native!.notes, undefined);
  assert.equal(recoverableCount(r.project), 0);
  const again = reevaluateNative(r.project);
  assert.equal(again.added.size + again.generators.applied, 0);
  assert.deepEqual(again.project, r.project);
  // Removed by the user: stays removed.
  const removed = { ...r.project, tracks: r.project.tracks.map((t) => ({ ...t, events: t.events.map((x) => ({ ...x, effects: [] }) as unknown as VideoEvent) })) };
  assert.equal(videoOf(reevaluateNative(removed).project).effects.length, 0);
  // Another picture put there since: the kept generator is left alone.
  const changed = { ...opened, tracks: opened.tracks.map((t) => ({ ...t, events: t.events.map((x) => ({ ...x, source: { kind: 'generated', generator: 'checkerboard', params: {} } }) as unknown as VideoEvent) })) };
  assert.deepEqual(reevaluateNative(changed).generators, { applied: 0, own: 1 });
});

const DIR = new URL('./e2e/media/veg/', import.meta.url);
const file = (n: string) => new URL(encodeURIComponent(n), DIR);
const load = (n: string) => importVeg(readVeg(new Uint8Array(readFileSync(file(n)))), n);
const skip = (n: string) => ({ skip: !existsSync(file(n)) && 'private fixture not present' });

test('corpus: Deform Research: twenty events, each control as VEGAS Pro 18 saved it', skip('Deform Research.veg'), () => {
  const { project, report } = load('Deform Research.veg');
  const fx = project.tracks[0].events.map((e) => (e as VideoEvent).effects[0] as unknown as Loose);
  assert.equal(fx.length, 20);
  assert.ok(fx.every((f) => f.kind === 'deform-2'));
  const set = (f: Loose) => NAMES.filter((n) => Math.abs(f.params[n]) > 1e-4);
  const seen = new Set(fx.flatMap(set));
  assert.deepEqual([...seen].sort(), [...NAMES].sort(), 'every control is exercised');
  const animated = fx.filter((f) => f.anim);
  assert.equal(animated.length, 1);
  assert.deepEqual(animated[0].anim!.amount.map((k) => Math.round(k.value * 100) / 100), [-1, 1]);
  assert.equal(report.skipped, 0);
});

test('corpus: New MAD VEG 3 Remake: 4 tracks, 198 events, 64 Picture in Picture at its two places, animated TV Simulators', skip('New MAD VEG 3 Remake.veg'), () => {
  const { project, report } = load('New MAD VEG 3 Remake.veg');
  assert.deepEqual([report.tracks, report.events, report.skipped], [4, 198, 0]);
  assert.equal(new Set(project.tracks.flatMap((t) => t.events.map((e) => e.groupId)).filter(Boolean)).size, 99);
  const fx = project.tracks.flatMap((t) => t.events).flatMap((e) => (e.type === 'video' ? (e.effects as unknown as Loose[]) : []));
  const pip = fx.filter((f) => f.kind === 'picture-in-picture');
  const at = (x: number) => pip.filter((f) => Math.abs(f.params.location[0] - x) < 1e-6 && Math.abs(f.params.location[1] - 0.157) < 1e-6 && f.params.scaleX === f.params.scaleY && Math.abs(f.params.scaleX - 0.333) < 1e-6).length;
  assert.deepEqual([pip.length, at(0.16), at(0.84)], [64, 32, 32]);
  const tv = fx.filter((f) => f.kind === 'tv-simulator-3');
  assert.equal(tv.length, 3);
  assert.equal(tv.reduce((n, f) => n + Math.max(0, ...Object.values(f.anim ?? {}).map((k) => k.length)), 0), 7, 'three records, seven keys');
  // The Solid Color is in the media list only: no event shows it, and the report says so.
  assert.equal(project.tracks.flatMap((t) => t.events).filter((e) => e.type === 'video' && e.source.kind === 'generated').length, 0);
  assert.ok(project.native!.records!.some((r) => r.kind === 'media' && /Solid Color/.test(r.name)));
  assert.deepEqual(parseProjectFile(serializeProject(project, 'test')).project, project);
});

test('corpus: X Goes Crazy: Deform on the track, every legacy effect read', skip('X Goes Crazy.veg'), () => {
  const { project } = load('X Goes Crazy.veg');
  const deforms = project.tracks.flatMap((t) => (t.videoEffects ?? []) as unknown as Loose[]).filter((f) => f.kind === 'deform-2');
  assert.equal(deforms.length, 1);
  // "Compress Vertically": both side squeezes full, at this amount.
  assert.deepEqual([deforms[0].params.amount, NAMES.filter((n) => deforms[0].params[n] !== 0).map((n) => [n, deforms[0].params[n]])], [0.24998855573357748, [['squeezeLeft', 1], ['squeezeRight', 1]]]);
  const left = project.tracks.flatMap((t) => [...(t.native?.records ?? []), ...t.events.flatMap((e) => e.native?.records ?? [])]).filter((r) => r.kind === 'video-fx' && !r.mapped);
  assert.equal(left.length, 0, left.map((r) => r.name).join());
});

test('corpus: the Master Bus of New MAD VEG 3 Remake is at −2 dB (both faders); the other projects\' are at 0 dB', skip('New MAD VEG 3 Remake.veg'), () => {
  const { project, report } = load('New MAD VEG 3 Remake.veg');
  const [l, r] = project.master!.gain!;
  assert.ok(Math.abs(20 * Math.log10(l) + 2) < 1e-5 && l === r, `${20 * Math.log10(l)} dB`);
  assert.ok(report.items.some((i) => i.code === 'master-bus' && i.status === 'inferred'));
  for (const n of ['CoolVEGReplace.veg', 'X Goes Crazy.veg', 'scan.veg']) if (existsSync(file(n))) assert.equal(load(n).project.master, undefined, n);
});

test('corpus: the processing summary counts every effect once and adds up', skip('THE EPICNESS OF FLIPPY VEG FILE.veg'), () => {
  const doc = readVeg(new Uint8Array(readFileSync(file('THE EPICNESS OF FLIPPY VEG FILE.veg'))));
  const { project, report } = importVeg(doc, 'x');
  const native = doc.outputFx.length + doc.tracks.reduce((n, t) => n + t.effects.length + t.audioFx.length + (t.compositor ? 1 : 0) + t.events.reduce((m, e) => m + e.effects.length + e.audioFx.length + (e.video?.transitionIn ? 1 : 0) + (e.video?.transitionOut ? 1 : 0), 0), 0);
  const s = report.summary;
  assert.equal(s.processed + s.inferred + s.partial + s.kept + s.unreadable, native);
  assert.equal(s.unreadable, 0);
  // The same from the saved and reopened project; an effect the user removes moves out of its class, and only that.
  const { removed, ...now } = processingCounts(parseProjectFile(serializeProject(project, 'test')).project);
  assert.deepEqual([now, removed], [s, 0]);
  const less = processingCounts({ ...project, outputEffects: [] });
  assert.deepEqual([less.processed, less.removed], [s.processed - 1, 1]);
});

test('corpus: what a partly read effect leaves out is named while the effect is there', skip('X Goes Crazy.veg'), () => {
  const { project } = load('X Goes Crazy.veg');
  const named = (p: typeof project) => currentCompatibility(p)!.items.filter((i) => i.code === 'legacy-particles').map((i) => [i.status, i.count]);
  assert.deepEqual(named(project), [['partial', 1]]);
  // The render dialog lists it from here: gone with the effect, though the import's finding stays in the record.
  const without = { ...project, tracks: project.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, effects: e.effects.filter((f) => f.kind !== 'film-effects-2') } : e)) })) } as typeof project;
  assert.deepEqual(named(without), []);
});
