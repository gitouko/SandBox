/**
 * Re-evaluate Native Compatibility's corrections (0.2.6, `veg/revise.ts`): what an earlier import
 * read otherwise is corrected only where the project still has it, pieces of an event included;
 * edits stay; doing it twice changes nothing; a file that is not the project's is refused.
 * Last, the owner's projects as 0.2.5's own importer wrote them become what 0.2.6 imports (skipped
 * where the private files are absent).
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, sourceTime, type Asset, type AudioEvent, type Project, type TimelineEvent, type VideoEvent } from '../src/core/model.ts';
import { defaultPanCrop } from '../src/core/pancrop.ts';
import { splitEvents } from '../src/core/edit.ts';
import { createEffect, type Effect } from '../src/core/effects.ts';
import { createAudioEffect } from '../src/core/audioEffects.ts';
import { parseProjectFile } from '../src/core/projectFile.ts';
import { importVeg } from '../src/core/veg/import.ts';
import { readVeg } from '../src/core/veg/read.ts';
import { reevaluateNative } from '../src/core/veg/recover.ts';
import { originalProblem, reviseNative, type RevisionPart } from '../src/core/veg/revise.ts';
import { fromRecord, mapAudioFx, mapVideoFx } from '../src/core/veg/nativeFx.ts';
import { TICKS_PER_SECOND as S, frameStart } from '../src/core/time.ts';

const toBase64 = (b: Uint8Array) => Buffer.from(b).toString('base64');
// The parts 0.2.6 had: what these tests are about (0.2.7's own are in `revise027.test.ts`).
const ALL = new Set<RevisionPart>(['effects', 'levels', 'framing', 'edges', 'sound', 'timing', 'velocity', 'resample', 'curves']);
const asset = (over: Partial<Asset> = {}): Asset => ({ id: 'm', kind: 'video', name: 'clip.mp4', size: 1, lastModified: 0, fingerprint: 'f', duration: 60 * S, origin: 'C:\\clip.mp4', video: { width: 640, height: 360, codec: 'avc', fps: 30, rotation: 0 }, audio: { sampleRate: 44100, channels: 2, codec: 'aac' }, ...over });
const UNIT = 1764 / 125;
/** Event 7 reads its take from `units` (100 ns units in the take's own time) at `rate`. */
const video = (units: number, rate: number, sourceStart: number, more: Partial<VideoEvent> = {}): VideoEvent => ({
  id: 'e1', type: 'video', start: 2 * S, length: 4 * S, offset: Math.round(units * UNIT), groupId: null, source: { kind: 'media', assetId: 'm' }, panCrop: defaultPanCrop([640, 360], [1280, 720]), effects: [], opacity: 1,
  rate, sourceStart, native: { id: '7' }, ...more,
} as VideoEvent);
const project = (events: TimelineEvent[], a = asset()): Project => {
  const p = createProject();
  return { ...p, assets: { m: a }, native: { file: 'old.veg' } as never, tracks: [{ id: 'v', type: 'video', name: 'V', mute: false, solo: false, volume: 1, events: events.filter((e) => e.type === 'video') } as never, { id: 'a', type: 'audio', name: 'A', mute: false, solo: false, volume: 1, events: events.filter((e) => e.type === 'audio') } as never] };
};
const units = 100_000_000;
const rate = 0.5;
const was = Math.round(units * UNIT);
const now = Math.round(units * UNIT * rate);
const original = () => project([video(units, rate, now, { native: { id: '7', take: { offset: String(units), rate, start: now } } })]);
const ev = (p: Project, i = 0) => p.tracks[0].events[i] as VideoEvent;

test('An event with a playback rate gets the place VEGAS reads it from, pieces of it too', () => {
  const p = project([video(units, rate, was)]);
  const r = reviseNative(p, { parts: ALL, original: original() });
  assert.equal(ev(r.project).sourceStart, now);
  assert.deepEqual(ev(r.project).native?.take, { offset: String(units), rate, start: now }, 'what the file says is kept');
  assert.deepEqual([...r.changed.get('timing')!], [['Events', 1]]);
  const again = reviseNative(r.project, { parts: ALL, original: original() });
  assert.equal(again.project, r.project, 'a second time nothing changes');
  // Split before: both halves follow, and play on from one another.
  const halves = splitEvents(p, ['e1'], 3 * S).project ?? (splitEvents(p, ['e1'], 3 * S) as unknown as Project);
  const h = reviseNative(halves, { parts: ALL, original: original() }).project;
  assert.equal(h.tracks[0].events.length, 2);
  assert.equal(ev(h, 0).sourceStart, now);
  assert.ok(Math.abs(sourceTime(ev(h, 1), ev(h, 1).start) - (now + S * rate)) <= 1);
});

test('Edited timing stays as it is and is counted', () => {
  const moved = project([video(units, rate, was + 5 * S)]);
  const r = reviseNative(moved, { parts: ALL, original: original() });
  assert.equal(r.project, moved);
  assert.equal(r.edited.get('timing'), 1);
  const faster = project([video(units, 2, was)]);
  assert.equal(reviseNative(faster, { parts: ALL, original: original() }).project, faster, 'another rate since');
  const off = reviseNative(project([video(units, rate, was)]), { parts: new Set<RevisionPart>(['effects']), original: original() });
  assert.equal(off.changed.size, 0, 'a part switched off');
});

test('Pictures a few microseconds off their frame go onto it; sound and pictures between frames stay', () => {
  const rate = { num: 30000, den: 1001 };
  const f = (n: number) => frameStart(n, rate);
  // As 0.2.5 imported one-frame events placed one after another: 333,668 units each where a frame is 333,666.67.
  const at = (id: string, start: number, length: number, native: VideoEvent['native'] = { id }) => video(0, 1, 0, { id, start, length, rate: undefined, sourceStart: undefined, native });
  const row = [at('a', f(78), 4_708_723), at('b', f(79) + 19, 4_708_709), at('c', f(80) + 24, 4_708_680)];
  const apart = at('d', f(90) + 3000, 4_708_704);
  const { native: _n, ...mine } = at('mine', f(95) + 19, 4_708_704);
  const p = project([...row, apart, mine as VideoEvent]);
  p.settings = { ...p.settings, rate };
  const r = reviseNative(p, { parts: ALL });
  assert.deepEqual([0, 1, 2].map((i) => [ev(r.project, i).start, ev(r.project, i).length]), [78, 79, 80].map((n) => [f(n), f(n + 1) - f(n)]));
  assert.equal(ev(r.project, 3), apart, '0.02 ms is no rounding');
  assert.equal(ev(r.project, 4), mine, 'only what came from a VEGAS project');
  assert.equal(r.changed.get('edges')?.get('Events'), 3);
  assert.equal(reviseNative(r.project, { parts: ALL }).project, r.project);
});

test('The fade that rounding left at such an edge goes with it, a fade of one\'s own stays', () => {
  const rate = { num: 30000, den: 1001 };
  const start = frameStart(92, rate);
  const p = project([video(0, 1, 0, { id: 'a', start: start - 42, length: 4_708_746, rate: undefined, sourceStart: undefined, fadeIn: 42, fadeOut: S / 10 })]);
  p.settings = { ...p.settings, rate };
  const e = ev(reviseNative(p, { parts: ALL }).project);
  assert.deepEqual([e.start, e.length, e.fadeIn, e.fadeOut], [start, 4_708_704, undefined, S / 10]);
});

test('Video levels come with the .veg file, as one setting of the project', () => {
  const o = original();
  o.settings = { ...o.settings, videoLevels: 'studio' };
  const p = project([video(units, rate, now)]);
  const r = reviseNative(p, { parts: ALL, original: o });
  assert.equal(r.project.settings.videoLevels, 'studio');
  assert.equal(r.changed.get('levels')?.get('Project'), 1);
  assert.equal(reviseNative(p, { parts: ALL }).project.settings.videoLevels, undefined, 'not without it');
  assert.equal(reviseNative(p, { parts: new Set<RevisionPart>(['timing']), original: o }).project.settings.videoLevels, undefined);
});

test('A velocity envelope and Smart resample come with the file; events of one\'s own hold their frames', () => {
  const curve = [{ time: was, value: 1, interp: 'linear' as const }, { time: was + 2 * S, value: 3, interp: 'linear' as const }];
  const q = project([video(units, 1, was, { rate: undefined, velocity: curve, native: { id: '7' } })]);
  q.settings = { ...q.settings, resample: 'smart' };
  const mine = video(units, 1, 0, { id: 'mine', start: 20 * S, offset: 0, rate: undefined, sourceStart: undefined, native: undefined });
  const p = project([video(units, 1, was, { rate: undefined, sourceStart: undefined, native: { id: '7', notes: ['envelope-202'] } }), mine]);
  const r = reviseNative(p, { parts: ALL, original: q });
  assert.deepEqual(ev(r.project).velocity, curve);
  assert.equal(ev(r.project).sourceStart, was);
  assert.deepEqual(ev(r.project).native?.notes, []);
  assert.equal(r.project.settings.resample, 'smart');
  assert.equal(ev(r.project).resample, undefined);
  assert.equal(ev(r.project, 1).resample, 'disable');
  assert.equal(reviseNative(r.project, { parts: ALL, original: q }).project, r.project);
});

test('Corrected effects take their settings from the native record; ones edited since stay', () => {
  const f64s = (...v: number[]) => new Uint8Array(new Float64Array(v).buffer);
  const record = { kind: 'video-fx', plugin: 'B892D510-9487-4022-B261-738123B55E47', layout: 'legacy', name: 'TV Simulator (legacy)', position: 1, data: toBase64(f64s(1, 0.3, 0.8, 0.5, 1, 0.2, 0.5, 0)) };
  const fresh = mapVideoFx(fromRecord(record as never), 'tv-simulator-3', [])!;
  assert.equal((fresh.params as Record<string, number>).detailZoom, 0);
  const old = (over = {}) => ({ ...createEffect('tv-simulator-2', { detailZoom: 1, apertureGrill: 0.3, interlacing: 0.8, lineSync: 0.5, verticalSync: 1, scanPhasing: 0.2, phosphorescence: 0.5, static: 0, ...over } as never), id: 'fx' }) as Effect;
  const at = (fx: Effect) => project([video(0, 1, 0, { rate: undefined, sourceStart: undefined, offset: 0, effects: [fx], native: { id: '7', records: [{ ...record, mapped: 'fx' }] } as never })]);
  const r = reviseNative(at({ ...old(), bypass: true } as Effect), { parts: ALL });
  assert.deepEqual([ev(r.project).effects[0].kind, ev(r.project).effects[0].id, ev(r.project).effects[0].bypass, ev(r.project).effects[0].params], ['tv-simulator-3', 'fx', true, fresh.params]);
  const mine = at(old({ lineSync: 0.1 }));
  const kept = reviseNative(mine, { parts: ALL });
  assert.equal(kept.project, mine);
  assert.equal(kept.edited.get('effects'), 1);
  const gone = project([video(0, 1, 0, { rate: undefined, sourceStart: undefined, offset: 0, native: { id: '7', records: [{ ...record, mapped: 'fx' }] } as never })]);
  assert.equal(reviseNative(gone, { parts: ALL }).project, gone, 'a removed effect does not come back');

  const words = new Uint8Array(16 + 36); const d = new DataView(words.buffer); [7, 0, 2, 1, 18].forEach((v, i) => d.setInt32(16 + 4 * i, v, true));
  const shift = mapAudioFx('ED1B4100-93BE-11D0-AEBC-00A0C9053912', words, false, [])!;
  const sound: AudioEvent = { id: 'x', type: 'audio', start: 0, length: S, offset: 0, groupId: null, source: { kind: 'media', assetId: 'm' }, gain: 1, fadeIn: 0, fadeOut: 0, pitch: 0, effects: [{ ...createAudioEffect('pitch-shift-fx', { ...shift.params }), id: 'ps' }], native: { id: '8', records: [{ kind: 'audio-fx', plugin: 'ED1B4100-93BE-11D0-AEBC-00A0C9053912', name: 'Pitch Shift', position: 0, data: toBase64(words), mapped: 'ps' }] } } as never;
  const a = reviseNative(project([sound]), { parts: ALL });
  assert.deepEqual((a.project.tracks[1].events[0] as AudioEvent).effects?.map((x) => [x.kind, x.id]), [['pitch-shift-2', 'ps']]);
});

test('A Swirl whose center 0.2.5 read the other way round is corrected, not taken for an edit', () => {
  const d = new DataView(new ArrayBuffer(48));
  [0.5, 0.1, 0.2, 1, 1].forEach((v, i) => d.setFloat64(8 * i, v, true)); d.setUint32(40, 1, true);
  const record = { kind: 'video-fx', plugin: 'B3A8C4CF-E5AD-4B2F-A603-2F0FCB3B546E', layout: 'legacy', name: 'Swirl (legacy)', position: 1, data: toBase64(new Uint8Array(d.buffer)) };
  const at = (center: number[]) => project([video(0, 1, 0, { rate: undefined, sourceStart: undefined, offset: 0, effects: [{ ...createEffect('swirl', { amount: 0.5, center } as never), id: 'fx' }], native: { id: '7', records: [{ ...record, mapped: 'fx' }] } as never })]);
  const r = reviseNative(at([0.6, 0.3]), { parts: ALL });
  assert.equal(ev(r.project).effects[0].kind, 'swirl-2');
  assert.deepEqual((ev(r.project).effects[0].params as unknown as { center: number[] }).center, [0.6, 0.7]);
  assert.equal(reviseNative(at([0.6, 0.4]), { parts: ALL }).edited.get('effects'), 1, 'one moved by the user stays');
});

test('0.2.4\'s Secondary becomes VEGAS\'s from its record; one whose selection was edited stays', () => {
  const params = { Chrominance: [0, 0], RotateHue: 180, Saturation: 1, Gamma: 1, Gain: 1, Offset: 0, Alpha: 1, ShowMask: 0, InvertMask: 0, LimitLuminance: 0, EnableLimitLuminance: 1, LimitLuminanceLow: 0, LimitLuminanceHigh: 255, LimitLuminanceSmooth: 0, LimitSaturation: 0, EnableLimitSaturation: 1, LimitSaturationLow: 0, LimitSaturationHigh: 162, LimitSaturationSmooth: 0, LimitHue: 0, EnableLimitHue: 1, LimitHueCenter: 180, LimitHueWidth: 360, LimitHueSmooth: 0 };
  const record = { kind: 'video-fx', plugin: 'com.vegascreativesoftware:colorcorrectorsecondary', layout: 'ofx', name: 'Color Corrector (Secondary)', position: 1, params };
  const then = mapVideoFx(fromRecord(record as never), 'color-corrector-secondary', [])!;
  const at = (over = {}) => project([video(0, 1, 0, { rate: undefined, sourceStart: undefined, offset: 0, effects: [{ ...createEffect('color-corrector-secondary', { ...then.params, ...over } as never), id: 'fx' }], native: { id: '7', records: [{ ...record, mapped: 'fx' }] } as never })]);
  const r = reviseNative(at(), { parts: ALL });
  const fx = ev(r.project).effects[0];
  assert.deepEqual([fx.kind, fx.id, (fx.params as Record<string, unknown>).rotateHue, (fx.params as Record<string, unknown>).satHigh], ['color-corrector-secondary-2', 'fx', 180, 162]);
  for (const over of [{ hueRange: 40 }, { lumMin: 0.2 }, { select: [0, 1, 0, 1] }, { smoothness: 0.5 }, { hueShift: 90 }]) {
    const mine = at(over);
    const kept = reviseNative(mine, { parts: ALL });
    assert.equal(kept.project, mine, JSON.stringify(over));
    assert.equal(kept.edited.get('effects'), 1);
  }
});

test('Framing and media: replaced pictures fill their frame, loops and AAC sound follow VEGAS', () => {
  const pan = { ...defaultPanCrop([480, 360], [640, 480]), keepAspect: false, ref: [480, 360] as [number, number] };
  const p = project([video(0, 1, 0, { rate: undefined, sourceStart: undefined, offset: 0, panCrop: pan })], asset({ loop: true }));
  const r = reviseNative(p, { parts: ALL, media: new Map([['m', { videoDuration: 59 * S, unstatedLead: true }]]) });
  assert.equal(ev(r.project).panCrop.fit, 'stretch');
  assert.equal(r.project.assets.m.video?.duration, 59 * S);
  assert.equal(r.project.assets.m.audio?.lead, 2112);
  const own = { ...p, assets: { m: { ...p.assets.m, origin: undefined } } } as Project;
  assert.equal(reviseNative(own, { parts: new Set<RevisionPart>(['sound']), media: new Map([['m', { videoDuration: 59 * S, unstatedLead: true }]]) }).project, own, 'media that did not come from VEGAS');
});

test('Only the project\'s own file serves; numbers two events share are not used', () => {
  const p = project([video(units, rate, was)]);
  assert.equal(originalProblem(p, original()), null);
  assert.match(originalProblem(p, project([video(units, rate, now, { native: { id: '99' } })]))!, /not the VEGAS project/);
  assert.match(originalProblem(createProject(), original())!, /no event/);
  const twice = original();
  twice.tracks[0].events = [ev(twice), { ...ev(twice), id: 'e9', start: 30 * S }];
  const r = reviseNative(p, { parts: ALL, original: twice });
  assert.equal(r.project, p);
  assert.equal(r.matched?.ambiguous, 1);
});

const MEDIA = new URL('./e2e/media/', import.meta.url);
const OLD = new URL('025/', MEDIA);
const CORPUS = existsSync(OLD) ? readdirSync(OLD).filter((f) => f.endsWith('.sbx') && existsSync(new URL(`veg/${encodeURIComponent(f.replace(/sbx$/, 'veg'))}`, MEDIA))) : [];
test('The owner\'s projects as 0.2.5 imported them become what 0.2.6 imports, once', { skip: !CORPUS.length }, () => {
  // Effects without their ids, which every import makes anew.
  const effects = (e: TimelineEvent) => JSON.stringify(((e.effects ?? []) as Effect[]).map(({ id: _id, params, ...rest }) => [rest, Object.entries(params).sort()]));
  for (const f of CORPUS) {
    const fresh = importVeg(readVeg(new Uint8Array(readFileSync(new URL(`veg/${encodeURIComponent(f.replace(/sbx$/, 'veg'))}`, MEDIA)))), f.replace(/sbx$/, 'veg')).project;
    const old = parseProjectFile(readFileSync(new URL(encodeURIComponent(f), OLD), 'utf8')).project;
    assert.equal(originalProblem(old, fresh), null, f);
    const r = reviseNative(reevaluateNative(old).project, { parts: ALL, original: fresh });
    assert.deepEqual([...r.edited], [], `${f}: nothing taken for an edit`);
    const want = new Map(fresh.tracks.flatMap((t) => t.events as TimelineEvent[]).map((e) => [e.native!.id, e]));
    for (const e of r.project.tracks.flatMap((t) => t.events as TimelineEvent[])) {
      const w = want.get(e.native!.id)!;
      for (const at of [0, 0.5, 0.99]) assert.ok(Math.abs(sourceTime(e, e.start + e.length * at) - sourceTime(w, w.start + w.length * at)) <= 3, `${f} ${e.native!.id}: source`);
      assert.deepEqual([(e as VideoEvent).velocity, (e as VideoEvent).resample, (e as VideoEvent).panCrop?.fit], [(w as VideoEvent).velocity, (w as VideoEvent).resample, (w as VideoEvent).panCrop?.fit], `${f} ${e.native!.id}`);
      assert.equal(effects(e), effects(w), `${f} ${e.native!.id}: effects`);
    }
    assert.deepEqual([r.project.settings.resample, r.project.settings.videoLevels], [fresh.settings.resample, fresh.settings.videoLevels], f);
    const again = reviseNative(r.project, { parts: ALL, original: fresh });
    assert.equal(again.project, r.project, `${f}: a second time changes nothing`);
  }
});
