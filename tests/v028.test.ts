/**
 * Prototype 0.2.8: VEGAS source timing for media put back in as renders of the project. Pictures
 * start from the frame a native place stands for, subclips do not repeat looping media, renders
 * state the silence their AAC starts with, and Re-evaluate offers the first two to earlier imports.
 * The corpus checks at the end skip without the owner's private files (tests/e2e/media/veg).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createProject, eventPictureTime, eventSoundLoop, isRetimed, loopPeriod, sourceBase, sourceTime, type Asset, type AudioEvent, type Project, type TimelineEvent, type VideoEvent } from '../src/core/model.ts';
import { addTake, splitEvents, switchTake } from '../src/core/edit.ts';
import { chainOf } from '../src/core/timeline.ts';
import { FORMAT_VERSION, parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { TICKS_PER_SECOND as S, frameStart, snapToFrame } from '../src/core/time.ts';
import { frameAligned, importVeg } from '../src/core/veg/import.ts';
import { readVeg } from '../src/core/veg/read.ts';
import type { VegDocument, VegEvent, VegMedia, VegTrack } from '../src/core/veg/document.ts';
import { REVISION_PARTS, reviseNative, type RevisionPart } from '../src/core/veg/revise.ts';
import { mixInto } from '../src/audio/mixer.ts';
import type { PcmCache } from '../src/audio/pcm.ts';
import { leadInFor } from '../src/engine/export.ts';
import { defaultPanCrop } from '../src/core/pancrop.ts';

const NTSC = { num: 30000, den: 1001 };
/** VEGAS's 100 ns units of a project frame boundary, rounded as VEGAS stores it. */
const unitsOf = (frame: number) => BigInt(Math.round((frame * 1e7 * 1001) / 30000));

function vegEvent(kind: 2 | 3, start: bigint, length: bigint, offset: bigint, mediaId = 1, id = 1n, rate = 1): VegEvent {
  return {
    id, kind, flags: 0, start, length, name: '', rate, activeTake: 0, takes: [{ mediaId, stream: 0, offset, remain: 0n, name: '' }], level: 1,
    fadeIn: 0n, fadeOut: 0n, curves: [4, 4, 4, 4], effects: [], audioFx: [], audioFxUnread: false, envelopes: [], headerSize: 0x60,
    ...(kind === 2 ? { audio: { channels: 1000, flags: 0, method: 0, pitch: 0, structSize: 0x28 } } : { video: { flags: 0x200, keepAspect: true, undersample: 1 } }),
  };
}
const vegTrack = (kind: 2 | 3, events: VegEvent[]): VegTrack => ({ kind, name: '', flags: 0, headerSize: 0x38, effects: [], postEffects: [], audioFx: [], audioFxUnread: false, envelopes: [], events });
function vegDoc(tracks: VegTrack[], media: VegMedia[] = [{ id: 1, path: 'C:\\clip.mp4', generated: false, structSize: 0x60 }], groups: bigint[][] = []): VegDocument {
  return {
    version: 0x0b0100, chunks: 0, issues: [], markers: [], outputFx: [], groups, media, tracks,
    settings: { width: 1280, height: 720, fps: 30000 / 1001, pixelAspect: 1, pixelFormat: 32, sampleRate: 48000, timecode: 0, bpm: 120, beatsPerMeasure: 4, beatNote: 4, videoItemSize: 0x2c0 },
  };
}
const eventsOf = (p: Project) => p.tracks.flatMap((t) => t.events);

test('A picture\'s place in its media, stored a fraction of a microsecond off a frame, is that frame; sound keeps its tick', () => {
  const at = 150;
  // 1 to 3.3 units before and after the boundary, as the owner's projects store them after splits.
  const offsets = [unitsOf(at) - 3n, unitsOf(at) - 1n, unitsOf(at) + 2n, unitsOf(at) - 2000n];
  const video = offsets.map((o, i) => vegEvent(3, unitsOf(10 * i), unitsOf(10), o, 1, BigInt(10 + i)));
  const audio = offsets.map((o, i) => vegEvent(2, unitsOf(10 * i), unitsOf(10), o, 1, BigInt(20 + i)));
  const { project } = importVeg(vegDoc([vegTrack(3, video), vegTrack(2, audio)]), 'x.veg');
  const [v, a] = project.tracks;
  const boundary = frameStart(at, NTSC);
  assert.deepEqual(v.events.slice(0, 3).map(sourceBase), [boundary, boundary, boundary], 'within 20 µs: on the frame');
  assert.equal(sourceBase(v.events[3]), Math.round(Number(offsets[3]) * 14.112), '200 µs before it is a place of its own');
  // Sound: within one unit is the frame (as every version read it), anything else to the tick.
  assert.deepEqual(a.events.map(sourceBase), [Math.round(Number(offsets[0]) * 14.112), boundary, Math.round(Number(offsets[2]) * 14.112), Math.round(Number(offsets[3]) * 14.112)], 'sound keeps its places');
  // Keyframes count from the event's start, so the animation clock moves with the place.
  assert.equal(v.events[0].offset, boundary);
});

test('With media of the project\'s rate, the frame a picture shows is the one from that boundary on', () => {
  const { project } = importVeg(vegDoc([vegTrack(3, [vegEvent(3, 0n, unitsOf(5), unitsOf(150) - 2n)])]), 'x.veg');
  const e = project.tracks[0].events[0];
  for (let k = 0; k < 5; k++) {
    const s = sourceTime(e, frameStart(k, NTSC));
    // A source frame k spans [frameStart(k), frameStart(k + 1)); the lookup is exact to 0.1 µs.
    assert.equal(Math.floor((s * 30000) / (S * 1001) + 1e-9), 150 + k, `frame ${k}`);
  }
});

const subclipMedia: VegMedia[] = [
  { id: 1, path: 'C:\\clip.mp4', generated: false, structSize: 0x60 },
  { id: 2, path: 'C:\\clip.mp4', generated: false, structSize: 0x60, subclip: { path: 'C:\\clip.mp4', start: 0n, length: 1_147_500_000n, reverse: true, fields: ['0', '1147500000', '1'] } },
  { id: 3, path: 'C:\\clip.mp4', generated: false, structSize: 0x60, subclip: { path: 'C:\\clip.mp4', start: 100_000_000n, length: 200_000_000n, reverse: false, fields: ['100000000', '200000000', '0'] } },
];

test('Events of subclips are marked, forward and reversed, video and audio; other events of the same file are not', () => {
  const v = [vegEvent(3, 0n, unitsOf(25), 653_339_667n, 2, 1n), vegEvent(3, unitsOf(30), unitsOf(10), 0n, 3, 2n), vegEvent(3, unitsOf(50), unitsOf(10), unitsOf(3), 1, 3n)];
  const a = [vegEvent(2, 0n, unitsOf(25), 653_339_667n, 2, 4n)];
  const { project, report } = importVeg(vegDoc([vegTrack(3, v), vegTrack(2, a)], subclipMedia, [[1n, 4n]]), 'x.veg');
  const [rev, fwd, plain] = project.tracks[0].events;
  const sound = project.tracks[1].events[0];
  assert.equal(rev.subclip, true);
  assert.equal(rev.reverse, true);
  assert.equal(fwd.subclip, true);
  assert.equal(plain.subclip, undefined);
  assert.equal(sound.subclip, true);
  // The reversed subclip of [0, 114.75 s) read from 65.33 s plays the file backward from 49.416 s.
  assert.equal(Math.round(sourceBase(rev) / S * 1000) / 1000, 49.416);
  assert.equal(new Set(eventsOf(project).map((e) => (e.source as { assetId: string }).assetId)).size, 1, 'one entry for the file');
  assert.ok(report.items.some((f) => f.code === 'reverse' && /not repeated/.test(f.title)));
});

const looping = (seconds: number, more: Partial<Asset> = {}): Asset => ({
  id: 'm', kind: 'video', name: 'render.mp4', size: 1, lastModified: 0, fingerprint: 'f', duration: Math.round((seconds + 0.01) * S), loop: true, origin: 'C:\\clip.mp4',
  video: { width: 1280, height: 720, codec: 'avc', fps: 29.97, rotation: 0, duration: Math.round(seconds * S) }, audio: { sampleRate: 48000, channels: 2, codec: 'aac', wholeLoop: true }, ...more,
});

test('Looping media is not repeated for a subclip: past the end of a shorter file there is no picture and no loop', () => {
  const a = looping(34.1);
  const base = { id: 'e', type: 'video', start: 0, length: S, offset: 0, groupId: null, source: { kind: 'media', assetId: 'm' }, panCrop: defaultPanCrop([1280, 720], [1280, 720]), effects: [], opacity: 1 } as VideoEvent;
  const sub = { ...base, subclip: true as const };
  const s = Math.round(49.416 * S);
  assert.equal(eventPictureTime(a, base, s), s - loopPeriod(a), 'others go round the file');
  assert.equal(eventPictureTime(a, sub, s), null, 'a subclip past the end shows nothing');
  assert.equal(eventPictureTime(a, sub, Math.round(10 * S)), Math.round(10 * S), 'and the file itself where it reads within it');
  assert.equal(eventPictureTime(a, sub, -1), null);
  assert.equal(eventPictureTime(a, sub, a.video!.duration!), null, 'its picture ends at the stream\'s end');
  assert.ok(eventSoundLoop(a, base)!.period > 0);
  assert.equal(eventSoundLoop(a, sub), null);
});

test('A subclip\'s sound past the end of a shorter looping file is silent; the same event without the mark repeats the file', () => {
  const rate = 48000;
  const seconds = 2;
  const data = new Float32Array(rate * seconds * 4);
  for (let i = 0; i < rate * seconds; i++) data[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / rate);
  const pcm = { rateOf: () => rate, chunkAt: (_: string, i: number) => (i >= 0 && i < data.length ? { chunk: { l: data, r: data, lastUsed: 0 }, base: 0 } : null) } as unknown as PcmCache;
  const asset: Asset = { ...looping(seconds), kind: 'audio', video: undefined, duration: seconds * S };
  const event = (subclip: boolean): AudioEvent => ({ id: 'a', type: 'audio', start: 0, length: S, offset: Math.round(3.25 * S), groupId: null, source: { kind: 'media', assetId: 'm' }, gain: 1, pitch: 0, ...(subclip ? { subclip: true as const } : {}) });
  const mix = (e: AudioEvent) => {
    const p: Project = { ...createProject(), assets: { m: asset }, tracks: [{ id: 't', type: 'audio', name: 'A', mute: false, solo: false, volume: 1, events: [e] } as never] };
    const l = new Float32Array(rate / 4);
    const r = new Float32Array(rate / 4);
    assert.equal(mixInto(p, pcm, 0, l.length, l, r), false);
    return l;
  };
  const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  assert.ok(peak(mix(event(false))) > 0.45, 'without the mark: 3.25 s reads the file at 1.25 s');
  assert.equal(peak(mix(event(true))), 0, 'a subclip: nothing past the file');
});

test('Takes keep whether they play a subclip: switching away clears it, switching back restores it', () => {
  const asset = (id: string): Asset => ({ id, kind: 'video', name: `${id}.mp4`, size: 1, lastModified: 0, fingerprint: id, duration: 60 * S, video: { width: 640, height: 360, codec: 'avc', fps: 30, rotation: 0 } });
  const e = { id: 'e', type: 'video', start: 0, length: S, offset: 0, groupId: null, source: { kind: 'media', assetId: 'm' }, panCrop: defaultPanCrop([640, 360], [640, 360]), effects: [], opacity: 1, subclip: true, reverse: true, sourceStart: 10 * S } as VideoEvent;
  let p: Project = { ...createProject(), assets: { m: asset('m'), n: asset('n') }, tracks: [{ id: 'v', type: 'video', name: 'V', mute: false, solo: false, volume: 1, events: [e] } as never] };
  p = addTake(p, ['e'], 'n', true, 0);
  const other = p.tracks[0].events[0];
  assert.equal(other.subclip, undefined);
  assert.equal(other.takes?.[0].subclip, true);
  p = switchTake(p, 'e', 0);
  const back = p.tracks[0].events[0];
  assert.equal(back.subclip, true);
  assert.equal(sourceBase(back), 10 * S);
  // Saved and read again, in the current format (14 when written; 15 since 0.3.3).
  const again = parseProjectFile(serializeProject(p, 'test'));
  assert.equal(again.version, FORMAT_VERSION);
  assert.equal(again.project.tracks[0].events[0].subclip, true);
  assert.equal(again.project.tracks[0].events[0].takes?.[0].subclip, undefined);
  const third = parseProjectFile(serializeProject(addTake(again.project, ['e'], 'n', true, 0), 'test')).project.tracks[0].events[0];
  assert.equal(third.takes?.find((t) => t.assetId === 'm')?.subclip, true);
});

test('Format 13 files mean what they meant: a subclip mark in one is not read', () => {
  const e = { id: 'e', type: 'video', start: 0, length: S, offset: 0, groupId: null, source: { kind: 'media', assetId: 'm' }, panCrop: defaultPanCrop([640, 360], [640, 360]), effects: [], opacity: 1, subclip: true } as VideoEvent;
  const p: Project = { ...createProject(), assets: { m: { id: 'm', kind: 'video', name: 'm.mp4', size: 1, lastModified: 0, fingerprint: 'm', duration: 60 * S, video: { width: 640, height: 360, codec: 'avc', fps: 30, rotation: 0 } } }, tracks: [{ id: 'v', type: 'video', name: 'V', mute: false, solo: false, volume: 1, events: [e] } as never] };
  const doc = JSON.parse(serializeProject(p, 'test'));
  doc.version = 13;
  assert.equal(parseProjectFile(JSON.stringify(doc)).project.tracks[0].events[0].subclip, undefined);
  doc.version = FORMAT_VERSION + 1;
  assert.throws(() => parseProjectFile(JSON.stringify(doc)), new RegExp(`newer SandBox \\(format ${FORMAT_VERSION + 1}\\)`));
  doc.version = 14;
  doc.project.tracks[0].events[0].subclip = 'yes';
  assert.throws(() => parseProjectFile(JSON.stringify(doc)));
});

const ALL = new Set<RevisionPart>(REVISION_PARTS.map((x) => x.id));
const nativeVideo = (id: string, start: number, offset: number, more: Partial<VideoEvent> = {}): VideoEvent => ({
  id, type: 'video', start, length: frameStart(3, NTSC), offset, groupId: null, source: { kind: 'media', assetId: 'm' }, panCrop: defaultPanCrop([1280, 720], [1280, 720]), effects: [], opacity: 1, native: { id }, ...more,
} as VideoEvent);
const earlierProject = (events: TimelineEvent[], loop = true): Project => ({
  ...createProject({ width: 1280, height: 720, rate: NTSC, sampleRate: 48000, autoCrossfade: true }), native: { file: 'old.veg' } as never,
  assets: { m: { ...looping(34.1), loop } },
  tracks: [{ id: 'v', type: 'video', name: 'V', mute: false, solo: false, volume: 1, events } as never],
});

test('Re-evaluate: places a fraction of a microsecond before a frame move onto it; only the source clock moves, and only once', () => {
  const b = frameStart(150, NTSC);
  const below = nativeVideo('1', 0, b - 2);                                   // 0.14 µs before: an earlier import's
  const above = nativeVideo('2', frameStart(10, NTSC), b + 2);                 // after it: the right frame already
  const exact = nativeVideo('3', frameStart(20, NTSC), b);
  const far = nativeVideo('4', frameStart(30, NTSC), b - Math.round(S / 1000)); // a millisecond: a place of its own
  const own = { ...nativeVideo('5', frameStart(40, NTSC), b - 2), native: undefined } as VideoEvent;
  const rated = nativeVideo('6', frameStart(50, NTSC), b - 2, { rate: 0.5, sourceStart: b - 2 });
  const p = earlierProject([below, above, exact, far, own, rated]);
  const r = reviseNative(p, { parts: ALL });
  const out = r.project.tracks[0].events;
  assert.equal(r.changed.get('places')?.get('Events'), 2);
  assert.equal(sourceBase(out[0]), b);
  assert.equal(out[0].offset, b - 2, 'the animation clock (keyframes) stays');
  assert.equal(sourceBase(out[1]), b, 'after the boundary: onto it as well');
  assert.equal(out[2], exact);
  assert.equal(out[3], far);
  assert.equal(out[4], own, 'events of one\'s own are left alone');
  assert.equal(out[5], rated, 'retimed events are not');
  assert.equal(reviseNative(r.project, { parts: ALL }).changed.get('places'), undefined, 'nothing to offer the second time');
  // A split of a corrected event continues it exactly.
  assert.equal(sourceTime(out[0], frameStart(1, NTSC)), frameStart(151, NTSC));
  assert.ok(!isRetimed(out[0]));
});

test('Re-evaluate: with the .veg, events that play a subclip get the mark; another entry\'s events and unmarked ones do not', () => {
  const rev = nativeVideo('1', 0, 0, { reverse: true, sourceStart: Math.round(49.416 * S) });
  const plain = nativeVideo('2', frameStart(10, NTSC), 0);
  const p = earlierProject([rev, plain]);
  const original = earlierProject([{ ...rev, subclip: true }, plain]);
  const r = reviseNative(p, { parts: ALL, original });
  assert.equal(r.changed.get('subclips')?.get('Events'), 1);
  assert.equal(r.project.tracks[0].events[0].subclip, true);
  assert.equal(r.project.tracks[0].events[1].subclip, undefined);
  assert.equal(reviseNative(r.project, { parts: ALL, original }).changed.get('subclips'), undefined, 'and only once');
  assert.equal(reviseNative(p, { parts: new Set(ALL).add('subclips') }).changed.get('subclips'), undefined, 'not without the file');
  const elsewhere: Project = { ...p, assets: { m: { ...p.assets.m, origin: 'C:\\another.mp4' } } };
  assert.equal(reviseNative(elsewhere, { parts: ALL, original }).changed.get('subclips'), undefined, 'not when the event now reads another file');
});

/**
 * What SandBox 0.2.6/0.2.7 made of a document: the same as 0.2.8 except that a picture's take offset
 * was on its frame only within one unit, so its animation clock (and the source of an event at normal
 * speed, and its velocity keys) lay that much off, and the take's recorded start with it.
 */
function as027(doc: VegDocument): Project {
  const p = importVeg(doc, 'x.veg').project;
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => {
    if (e.type !== 'video' || !e.native?.take) return e;
    const u = BigInt(e.native.take.offset);
    const d = frameAligned(u, p.settings.rate) - frameAligned(u, p.settings.rate, 200n);
    if (!d) return e;
    const plain = (e.rate ?? 1) === 1 && !e.reverse;
    return {
      ...e, offset: e.offset + d,
      ...(e.sourceStart !== undefined && plain ? { sourceStart: e.sourceStart + d } : {}),
      ...(e.velocity ? { velocity: e.velocity.map((k) => ({ ...k, time: k.time + d })) } : {}),
      native: { ...e.native, take: { ...e.native.take, ...(plain ? { start: e.native.take.start + d } : {}) } },
    } as VideoEvent;
  }) })) };
}
const near150 = unitsOf(150) - 2n;

test('Re-evaluate with the .veg: an earlier import\'s rated picture near a frame is neither "edited" nor moved; one with a velocity envelope moves onto its frame under Places, once', () => {
  const rated = { ...vegEvent(3, 0n, unitsOf(10), near150, 1, 1n, 2) };
  const velocity = { ...vegEvent(3, unitsOf(20), unitsOf(10), near150, 1, 2n), envelopes: [{ kind: 202, points: [{ time: 0n, value: 1.5, curve: 0 }] }] };
  const doc = vegDoc([vegTrack(3, [rated, velocity])]);
  const fresh = importVeg(doc, 'x.veg').project;
  const old = as027(doc);
  const [r0, v0] = old.tracks[0].events as VideoEvent[];
  assert.notEqual(v0.offset, fresh.tracks[0].events[1].offset, 'the simulated earlier import differs');
  const r = reviseNative(old, { parts: ALL, original: fresh });
  assert.deepEqual([...r.edited], [], 'nothing taken for an edit');
  assert.equal(r.changed.get('timing'), undefined);
  assert.equal(r.changed.get('velocity'), undefined);
  assert.equal(r.changed.get('places')?.get('Events'), 1);
  const [r1, v1] = r.project.tracks[0].events as VideoEvent[];
  assert.equal(r1, r0, 'the rated event is left as it is');
  assert.equal(v1.sourceStart, frameStart(150, NTSC), 'on its frame');
  assert.deepEqual(v1.velocity, v0.velocity, 'its envelope stays in its own clock');
  assert.equal(v1.offset, v0.offset);
  for (const at of [0, 0.5, 0.99]) assert.ok(Math.abs(sourceTime(v1, v1.start + v1.length * at) - sourceTime(fresh.tracks[0].events[1], v1.start + v1.length * at)) <= 3, `where 0.2.8 imports it, at ${at}`);
  const again = reviseNative(r.project, { parts: ALL, original: fresh });
  assert.equal(again.project, r.project, 'a second time changes nothing');
  assert.deepEqual([...again.edited], []);
});

test('Re-evaluate: a split made off the frame grid stays one chain, both halves moved alike; a project 0.2.8 imported is left alone', () => {
  const doc = vegDoc([vegTrack(3, [vegEvent(3, 0n, unitsOf(40), near150, 1, 1n)])]);
  const old = as027(doc);
  const split = splitEvents(old, null, frameStart(20, NTSC) + 1_000_000).project;
  const t0 = split.tracks[0];
  assert.ok(chainOf(t0, t0.events[1].id), 'a chain before');
  const r = reviseNative(split, { parts: ALL });
  const t1 = r.project.tracks[0];
  assert.equal(r.changed.get('places')?.get('Events'), 2);
  assert.ok(chainOf(t1, t1.events[1].id), 'and after');
  assert.equal(sourceBase(t1.events[0]), frameStart(150, NTSC));
  assert.equal(sourceBase(t1.events[1]) - sourceBase(t1.events[0]), sourceBase(t0.events[1]) - sourceBase(t0.events[0]), 'moved alike');
  // 0.2.8's own import owes nothing, split or not, with or without its .veg.
  const fresh = importVeg(doc, 'x.veg').project;
  const freshSplit = splitEvents(fresh, null, frameStart(20, NTSC) + 1_000_000).project;
  for (const opts of [{ parts: ALL }, { parts: ALL, original: fresh }]) {
    const n = reviseNative(freshSplit, opts);
    assert.equal(n.changed.get('places'), undefined);
    assert.equal(n.project, freshSplit);
  }
});

test('Re-evaluate: another take\'s start a fraction of a microsecond off its frame moves onto it', () => {
  const b = frameStart(150, NTSC);
  const e = nativeVideo('1', 0, frameStart(20, NTSC), { takes: [{ assetId: 'm', start: b - 2, name: 'Other' }] });
  const r = reviseNative(earlierProject([e]), { parts: ALL });
  assert.equal(r.project.tracks[0].events[0].takes?.[0].start, b);
  assert.equal(r.changed.get('places')?.get('Events'), 1);
});

test('Format 14: a take\'s subclip mark must be true or absent', () => {
  const e = { id: 'e', type: 'video', start: 0, length: S, offset: 0, groupId: null, source: { kind: 'media', assetId: 'm' }, panCrop: defaultPanCrop([640, 360], [640, 360]), effects: [], opacity: 1, takes: [{ assetId: 'm', start: 0, subclip: true }] } as VideoEvent;
  const p: Project = { ...createProject(), assets: { m: { id: 'm', kind: 'video', name: 'm.mp4', size: 1, lastModified: 0, fingerprint: 'm', duration: 60 * S, video: { width: 640, height: 360, codec: 'avc', fps: 30, rotation: 0 } } }, tracks: [{ id: 'v', type: 'video', name: 'V', mute: false, solo: false, volume: 1, events: [e] } as never] };
  const doc = JSON.parse(serializeProject(p, 'test'));
  assert.equal(parseProjectFile(JSON.stringify(doc)).project.tracks[0].events[0].takes?.[0].subclip, true);
  doc.project.tracks[0].events[0].takes[0].subclip = 1;
  assert.throws(() => parseProjectFile(JSON.stringify(doc)));
});

test('Rendered AAC starts with VEGAS\'s 2112 samples of encoder silence (with the encoder\'s own), stated by the file; other codecs state their own', () => {
  assert.equal(leadInFor('aac'), 2112);
  // Together with what the browser's encoder puts first: 2112 in all, never less than none.
  assert.deepEqual([0, 1024, 2112, 3000, -5].map((x) => leadInFor('aac', x)), [2112, 1088, 0, 0, 2112]);
  for (const c of ['opus', 'flac', 'pcm-s16', 'pcm-s24', 'pcm-f32', null] as const) assert.equal(leadInFor(c, 0), 0, String(c));
});

// The owner's projects (private, git-ignored): skipped when absent.
const CORPUS = fileURLToPath(new URL('./e2e/media/veg/', import.meta.url));
const teox = `${CORPUS}THE EPICNESS OF FLIPPY VEG FILE.veg`;

test('THE EPICNESS OF FLIPPY: every picture starts on a frame or well inside one, sound keeps its places, A/V pairs keep their differences', { skip: !existsSync(teox) }, () => {
  const { project, report } = importVeg(readVeg(new Uint8Array(readFileSync(teox))), 'THE EPICNESS OF FLIPPY VEG FILE.veg');
  const all = eventsOf(project);
  assert.equal(all.length, 1455);
  assert.equal(report.skipped, 0);
  const video = all.filter((e): e is VideoEvent => e.type === 'video' && e.source.kind === 'media' && !isRetimed(e));
  let onFrame = 0;
  for (const e of video) {
    const s = sourceBase(e);
    const d = Math.abs(snapToFrame(s, project.settings.rate) - s);
    assert.ok(d === 0 || d > S / 1000, `event ${e.native?.id}: ${d} ticks from a frame`);
    if (d === 0) onFrame++;
  }
  assert.equal(onFrame, 671, 'all 554 on their frame before, and the 117 stored 0.1 to 0.33 µs off one');
  // The four linked pairs whose sound and picture start at different places keep the difference (to the frame alignment).
  const byGroup = new Map<string, TimelineEvent[]>();
  for (const e of all) if (e.groupId) byGroup.set(e.groupId, [...(byGroup.get(e.groupId) ?? []), e]);
  const unequal = [...byGroup.values()].filter((g) => g.length === 2 && Math.abs(sourceBase(g[0]) - sourceBase(g[1])) > S / 1000);
  assert.equal(unequal.length, 4);
  const ms = unequal.map((g) => { const a = g.find((e) => e.type === 'audio')!; const v = g.find((e) => e.type === 'video')!; return Math.round(((sourceBase(a) - sourceBase(v)) / S) * 1e4) / 10; }).sort((x, y) => x - y);
  assert.deepEqual(ms, [5.2, 28.7, 33.4, 40.6]);
  assert.equal(all.filter((e) => e.subclip).length, 2, 'the reversed subclip\'s picture and sound');
});
