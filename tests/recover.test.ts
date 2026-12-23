/**
 * 0.2.1 native compatibility: the five video effects and three audio plug-ins read from VEGAS
 * settings, records kept for carried effects (with named OFX keyframes), Re-evaluate Native
 * Compatibility on projects imported by 0.2.0 (records only) and its rules: native order, Pan/Crop
 * placement, no duplicates, the user's removals respected. Corpus checks run when the owner's
 * private fixtures are present.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createEffect, type Effect } from '../src/core/effects.ts';
import { createProject, type AudioEvent, type NativeRecord, type Project, type VideoEvent } from '../src/core/model.ts';
import { addAsset, insertMedia } from '../src/core/edit.ts';
import { mapAudioFx, mapVideoFx, type MapNote, type NativeFx } from '../src/core/veg/nativeFx.ts';
import { decodeColorCurves } from '../src/core/veg/colorCurves.ts';
import { reevaluateNative, recoverableCount } from '../src/core/veg/recover.ts';
import { readVeg } from '../src/core/veg/read.ts';
import { importVeg } from '../src/core/veg/import.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { redactPaths } from '../src/ui/importReport.ts';
import { asset, S } from './helpers.ts';

/** Parameters, loosely typed for checks. */
const q = (e: { params: object }): Record<string, unknown> => e.params as Record<string, unknown>;
const ofx = (plugin: string, params: NativeFx['params'], keys: NativeFx['keys'] = {}): NativeFx => ({ plugin: `com.sonycreativesoftware:${plugin}`, layout: 'ofx', bypass: false, params, keys, nativeKeys: [] });

test('VEGAS Mirror, Spherize, Convolution Kernel and Bump Map settings read into SandBox\'s effects', () => {
  const notes: MapNote[] = [];
  const m = mapVideoFx(ofx('mirror', { Angle: -90, Center: [0.25, 0.8], Background: [0, 0, 0, 0] }, { Angle: [{ time: 0, interp: 1, value: [0] }, { time: S, interp: 4, value: [180] }] }), 'mirror', notes)!;
  assert.equal(m.kind, 'mirror');
  assert.equal(q(m).angle, -90);
  assert.ok(Math.abs((q(m).center as number[])[1] - 0.2) < 1e-12, 'OFX y up becomes y down');
  assert.deepEqual(m.anim?.angle?.map((k) => [k.time, k.interp, k.value]), [[0, 'linear', 0], [S, 'smooth', 180]]);
  const s = mapVideoFx(ofx('spherize', { Center: [0.6087, 0.4448], Amount: 1, Scaling: 1, ScalingHorizontal: 0.5789, ScalingVertical: 0.5789, ScalingProportional: 1 }), 'spherize-2', notes)!;
  // Its Center's 0 to 1 reaches half a frame past each edge (0.2.6: measured on VEGAS's render of this record).
  assert.deepEqual((q(s).center as number[]).map((v) => Math.round(v * 1e4) / 1e4), [0.7174, 0.6104]);
  assert.deepEqual([q(s).width, q(s).height], [0.5789, 0.5789]);
  assert.equal(q(s).proportional, true);
  const c = mapVideoFx(ofx('convolutionkernel', { Row1: 0, Row1Column1: 1, Row1Column2: 1, Row1Column3: 1, Row2: 0, Row2Column1: 1, Row2Column2: -8, Row2Column3: 1, Row3: 0, Row3Column1: 1, Row3Column2: 1, Row3Column3: 1, Rotation: 0, Scale: 1, Offset: 0, AutoNormalize: 1 }), 'convolution', notes)!;
  assert.deepEqual(['r1c1', 'r1c2', 'r1c3', 'r2c1', 'r2c2', 'r2c3', 'r3c1', 'r3c2', 'r3c3'].map((k) => q(c)[k]), [1, 1, 1, 1, -8, 1, 1, 1, 1]);
  const b = mapVideoFx(ofx('bumpmapfilter', { Location: 0, LocationSrc: [-1, 1, 3], LocationDst: [0, 0], Type: 1, Intensity: 0.25, Focus: 0.5, Ambience: 0.1, Shininess: 0.5, BumpHeight: 0.5, BumpChannel: 2, WhiteIsHigh: 0 }), 'bump-map-2', notes)!;
  assert.equal(q(b).light, 'spotlight');
  assert.equal(q(b).channel, 'blue');
  assert.equal(q(b).whiteIsHigh, false);
  // 0.2.2: weights and sizes keep their own keyframe timing (no shared vector keys).
  const k2 = (t: number, v: number) => ({ time: t, interp: 1, value: [v] });
  const anim = mapVideoFx(ofx('convolutionkernel', { Row1Column1: 1, Row2Column2: 1 }, { Row1Column1: [k2(0, 1), k2(S, 3)], Row2Column2: [k2(0, 1), k2(S / 2, 2), k2(2 * S, 4)] }), 'convolution', notes)!;
  assert.deepEqual(anim.anim?.r1c1?.map((k) => [k.time, k.value]), [[0, 1], [S, 3]]);
  assert.deepEqual(anim.anim?.r2c2?.map((k) => [k.time, k.value]), [[0, 1], [S / 2, 2], [2 * S, 4]]);
  assert.equal(anim.anim?.r1c2, undefined);
  const sz = mapVideoFx(ofx('spherize', { ScalingHorizontal: 0.5, ScalingVertical: 0.4, ScalingProportional: 0 }, { ScalingHorizontal: [k2(0, 0.5), k2(S, 1)], ScalingVertical: [k2(0, 0.4), k2(S / 3, 0.2)] }), 'spherize-2', notes)!;
  assert.deepEqual(sz.anim?.width?.map((k) => k.time), [0, S]);
  assert.deepEqual(sz.anim?.height?.map((k) => k.time), [0, S / 3]);
  assert.ok(!notes.some((n) => n.code === 'fx-keys-static'), 'nothing was left static');
  // The UI group fields (Row1, Scaling, Location) are not reported as missing parameters.
  assert.deepEqual(notes.filter((n) => n.code === 'fx-param-unmapped'), []);
});

/** A Color Curves record: four curves, two points each, the third inverted. */
function curvesRecord(): string {
  const point = (x: number, y: number, dy: number) => {
    const b = new ArrayBuffer(104);
    const dv = new DataView(b);
    dv.setFloat64(0, x, true); dv.setFloat64(8, y, true);
    dv.setFloat64(40, x ? -51 : -51, true); dv.setFloat64(48, x ? -dy : 0, true);
    dv.setFloat64(80, 51, true); dv.setFloat64(88, x ? 0 : dy, true);
    return new Uint8Array(b);
  };
  const head = new Uint8Array(20);
  const hv = new DataView(head.buffer);
  [1, 2, 2, 2, 2].forEach((v, i) => hv.setUint32(i * 4, v, true));
  const parts = [head, point(0, 0, 51), point(255, 255, 51), point(0, 0, 51), point(255, 255, 51), point(0, 255, -51), point(255, 0, -51), point(0, 0, 51), point(255, 255, 51)];
  const all = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { all.set(p, o); o += p.length; }
  return btoa(String.fromCharCode(...all));
}

test('Color Curves settings decode to four Bézier curves (the third inverted here)', () => {
  const d = decodeColorCurves(curvesRecord())!;
  assert.equal(d.curves.length, 4);
  assert.deepEqual(d.curves[2].slice(0, 2), [0, 1]);
  assert.deepEqual(d.curves[2].slice(6, 8), [1, 0]);
  assert.equal(decodeColorCurves('AAAA'), null, 'a damaged record is refused');
  const notes: MapNote[] = [];
  const e = mapVideoFx(ofx('colorcurves', { Property: curvesRecord() }), 'color-curves', notes)!;
  assert.equal(e.kind, 'color-curves');
  assert.ok(notes.some((n) => n.code === 'curves-read' && n.status === 'implemented'));
});

test('Distortion, ExpressFX Distortion and Pitch Shift records read into the event chain', () => {
  const rec = (guid: number[], words: number[]) => {
    const b = new Uint8Array(16 + words.length * 4);
    b.set(guid.slice(0, 16));
    const dv = new DataView(b.buffer);
    words.forEach((w, i) => dv.setInt32(16 + i * 4, w, true));
    return b;
  };
  const g = new Array(16).fill(7);
  const notes: MapNote[] = [];
  const x = mapAudioFx('00000002-0F56-11D2-9887-00A0C969725B', rec(g, [0, 1000, 1, 1000, 2]), false, notes)!;
  assert.deepEqual(x.params, { distortion: 0, slew: 1, hard: true, mix: 1 }, 'the "Mangle" preset as the corpus stores it');
  const p = mapAudioFx('ED1B4100-93BE-11D0-AEBC-00A0C9053912', rec(g, [-4, 0, 2, 1, 18, 0, 0, 0, 0]), false, notes)!;
  assert.equal(p.kind, 'pitch-shift-2');
  assert.equal(q(p).semitones, -4);
  assert.equal(q(p).preserve, true);
  assert.equal(q(p).mode, 'a19');
  const words = new Array(140).fill(0);
  Object.assign(words, { 0: 0, 1: 400, 2: -600, 3: 240, 4: 0, 5: 100, 8: 3, 9: -840, 10: -840, 11: -180, 12: -180, 13: 0, 14: -90 });
  const d = mapAudioFx('39224540-6F92-11D0-AEBC-00A0C9053912', rec(g, words), false, notes)!;
  assert.equal(q(d).dry, -60);
  assert.equal(q(d).wet, 24);
  assert.deepEqual(q(d).positive, [-84, -84, -18, -18, 0, -9]);
  assert.deepEqual(q(d).negative, q(d).positive, 'no negative points: the positive curve');
});

/** A video event as 0.2.0 imported it: HSL carried (no record), Mirror before Pan/Crop and Spherize after it kept as records. */
function legacyProject(): Project {
  let p = addAsset(createProject(), asset('v', 'video', 10));
  p = insertMedia(p, 'v', 0).project;
  const records: NativeRecord[] = [
    { kind: 'video-fx', plugin: 'com.sonycreativesoftware:mirror', name: 'Mirror', layout: 'ofx', position: 0, params: { Angle: 0, Center: [0.5, 0.5], Background: [0, 0, 0, 0] } },
    { kind: 'video-fx', plugin: 'com.sonycreativesoftware:spherize', name: 'Spherize', layout: 'ofx', position: 3, params: { Center: [0.5, 0.5], Amount: -0.5, ScalingHorizontal: 1, ScalingVertical: 1, ScalingProportional: 1 } },
    { kind: 'video-fx', plugin: '2246E033-7543-42B7-AE6C-AF60237216FA', name: 'Unidentified', layout: 'legacy', position: 4 },
  ];
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, effects: [createEffect('hsl', { saturation: 0 })], native: { id: '1', records } } : e)) })) };
}
const video = (p: Project) => p.tracks.flatMap((t) => t.events).find((e) => e.type === 'video') as VideoEvent;

test('Re-evaluate carries kept effects in their native order around Pan/Crop, once', () => {
  const p = legacyProject();
  assert.equal(recoverableCount(p), 2);
  const r = reevaluateNative(p);
  const e = video(r.project);
  assert.deepEqual(e.effects.map((f) => f.kind), ['mirror', 'hsl', 'spherize-2']);
  assert.equal(e.panCropIndex, 1, 'Mirror ran before Pan/Crop');
  assert.equal(r.appended, 0);
  assert.equal(e.native!.records!.filter((x) => x.mapped).length, 2);
  assert.ok(!e.native!.records![2].mapped, 'an unidentified plug-in stays kept');
  // Again: nothing to add, nothing duplicated.
  assert.equal(recoverableCount(r.project), 0);
  assert.equal(reevaluateNative(r.project).added.size, 0);
  // The user removes the carried Mirror: it does not come back.
  const removed: Project = { ...r.project, tracks: r.project.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.type === 'video' ? { ...x, effects: x.effects.filter((f) => f.kind !== 'mirror'), panCropIndex: undefined } as VideoEvent : x)) })) };
  assert.deepEqual(video(reevaluateNative(removed).project).effects.map((f) => f.kind), ['hsl', 'spherize-2']);
  // It saves and reopens exactly (format 7 records with `mapped`).
  assert.deepEqual(parseProjectFile(serializeProject(r.project, 'test')).project, r.project);
});

test('effects the user added after the native ones stay after them; unmatched places append', () => {
  const p = legacyProject();
  // Two effects added at the end: taken to come after the native chain.
  const edited: Project = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, effects: [...e.effects, createEffect('invert'), createEffect('vignette')] } as VideoEvent : e)) })) };
  const r = reevaluateNative(edited);
  assert.deepEqual(video(r.project).effects.map((f: Effect) => f.kind), ['mirror', 'hsl', 'spherize-2', 'invert', 'vignette']);
  assert.equal(r.appended, 0);
  // A chain whose carried effects were all replaced by the user's: nothing to place by, so Spherize goes last.
  const replaced: Project = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => {
    if (e.type !== 'video') return e;
    const records = e.native!.records!.map((x, i) => (i === 0 ? { ...x, mapped: 'removed-effect' } : x));
    return { ...e, effects: [createEffect('invert'), createEffect('vignette')], native: { ...e.native!, records } } as VideoEvent;
  }) })) };
  const q = reevaluateNative(replaced);
  assert.deepEqual(video(q.project).effects.map((f: Effect) => f.kind), ['invert', 'vignette', 'spherize-2']);
  assert.equal(q.appended, 1, 'Spherize could not be placed by position');
  // 0.2.2: the caller can leave such effects as kept records instead of appending them.
  const kept = reevaluateNative(replaced, { appendUnmatched: false });
  assert.deepEqual(video(kept.project).effects.map((f: Effect) => f.kind), ['invert', 'vignette']);
  assert.equal(kept.appended, 0);
  assert.deepEqual([...kept.skipped], [[[...q.added.keys()][0], 1]]);
  assert.equal(recoverableCount(kept.project), recoverableCount(replaced), 'the skipped record is still recoverable later');
});

const VIBRATO = 'D6802BA0-A056-11D0-AEBC-00A0C9053912';
test('audio records become Audio Event FX, and Track FX where a track can run them: Pitch Shift since 0.3.4, never Vibrato', () => {
  let p = addAsset(createProject(), asset('a', 'audio', 5, { video: undefined }));
  p = insertMedia(p, 'a', 0).project;
  const settings = (words: number[]) => { const b = new Uint8Array(16 + 4 * words.length); const dv = new DataView(b.buffer); words.forEach((w, i) => dv.setInt32(16 + 4 * i, w, true)); return btoa(String.fromCharCode(...b)); };
  const rec = (plugin: string, position: number, words: number[]): NativeRecord => ({ kind: 'audio-fx', plugin, name: plugin, layout: 'chain', position, data: settings(words) });
  p = {
    ...p, tracks: p.tracks.map((t) => (t.type !== 'audio' ? t : {
      ...t,
      native: { records: [rec('ED1B4100-93BE-11D0-AEBC-00A0C9053912', 0, [3, 0, 2, 0, 0]), rec(VIBRATO, 1, [0, 100, 5000, 0, 2, 0, 0, 1000, 0])] },
      events: t.events.map((e) => ({ ...e, native: { id: '2', records: [rec('ED1B4100-93BE-11D0-AEBC-00A0C9053912', 0, [3, 0, 2, 0, 0]), rec('00000002-0F56-11D2-9887-00A0C969725B', 1, [500, 500, 0, 500])] } })),
    })),
  };
  const r = reevaluateNative(p);
  const track = r.project.tracks.find((t) => t.type === 'audio')!;
  const e = track.events[0] as AudioEvent;
  // 0.2.7: records become the corrected ExpressFX Distortion, as a new import makes them.
  assert.deepEqual(e.effects?.map((f) => f.kind), ['pitch-shift-2', 'express-distortion-2']);
  assert.deepEqual(track.audioEffects?.map((f) => [f.kind, (f.params as { semitones: number }).semitones]), [['pitch-shift-2', 3]]);
  assert.equal(track.native!.records![0].mapped, track.audioEffects![0].id);
  assert.ok(!track.native!.records![1].mapped);
  assert.equal(reevaluateNative(r.project).added.size, 0, 'once');
});

test('the JSON report leaves folders out unless asked', () => {
  assert.equal(redactPaths('C:\\Users\\Admin\\Desktop\\clip.mp4'), '…\\clip.mp4');
  assert.equal(redactPaths('com.sonycreativesoftware:mirror'), 'com.sonycreativesoftware:mirror');
});

const CORPUS = new URL('./e2e/media/veg/', import.meta.url);
for (const name of ['THE EPICNESS OF FLIPPY VEG FILE.veg', 'X Goes Crazy.veg', 'CoolVEGReplace.veg']) {
  const url = new URL(encodeURIComponent(name), CORPUS);
  test(`corpus ${name}: the new effects render, their native records are kept and marked`, { skip: !existsSync(url) && 'private fixture not present' }, () => {
    const { project } = importVeg(readVeg(new Uint8Array(readFileSync(url))), name);
    const kinds = new Map<string, number>();
    let records = 0;
    let mapped = 0;
    for (const t of project.tracks) for (const e of t.events) {
      for (const f of (e.type === 'video' ? e.effects : e.effects ?? []) as { kind: string }[]) kinds.set(f.kind, (kinds.get(f.kind) ?? 0) + 1);
      for (const r of e.native?.records ?? []) { records++; if (r.mapped) mapped++; }
    }
    assert.ok(mapped > 0 && mapped <= records);
    // Every carried record points at an effect that exists.
    const ids = new Set<string>();
    for (const t of project.tracks) {
      for (const f of [...(t.videoEffects ?? []), ...(t.audioEffects ?? [])]) ids.add(f.id);
      for (const e of t.events) for (const f of (e.type === 'video' ? e.effects : e.effects ?? []) as { id: string }[]) ids.add(f.id);
    }
    // (Generator records, 0.2.4, are marked with the generator they became.)
    for (const t of project.tracks) for (const e of t.events) for (const r of e.native?.records ?? []) if (r.mapped && r.kind !== 'generator') assert.ok(ids.has(r.mapped));
    if (name.startsWith('CoolVEG')) {
      const tp = project.tracks.flatMap((t) => t.events).filter((e) => e.type === 'video' && e.source.kind === 'generated' && e.source.generator === 'test-pattern');
      assert.ok(tp.length > 0, 'Test Pattern generated');
      for (const e of tp) assert.ok(e.native?.records?.some((r) => r.kind === 'generator' && r.mapped === 'test-pattern'));
    }
    // A fresh import has nothing left to re-evaluate.
    assert.equal(recoverableCount(project), 0);
    if (name.startsWith('THE EPICNESS')) {
      for (const k of ['color-curves', 'convolution', 'mirror', 'spherize-2', 'bump-map-2', 'distortion', 'pitch-shift-2']) assert.ok(kinds.get(k), `${k} carried`);
      // 0.2.5: the legacy families, every instance.
      for (const [k, n] of Object.entries({ 'deform-2': 685, 'newsprint-2': 21, 'swirl-2': 18, 'light-rays-2': 14, 'soft-contrast-2': 13, 'gradient-map-2': 12, threshold: 12, 'wave-2': 3, 'tv-simulator-3': 1 })) assert.equal(kinds.get(k), n, k);
      assert.deepEqual(project.outputEffects?.map((f) => f.kind), ['deform-2']);
    }
  });
}
