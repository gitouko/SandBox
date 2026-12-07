/**
 * Retimed events (imported playback rates and reverse playback): the source
 * clock, editing that keeps every source position, playback through
 * pitch-preserving runs, located media, and format 6.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mixInto } from '../src/audio/mixer.ts';
import type { PcmCache } from '../src/audio/pcm.ts';
import { PitchCache, inThreadBackend, needsRun, pitchRuns, runCents } from '../src/audio/pitch.ts';
import { createStretchModule } from '../src/audio/stretch.ts';
import { addAsset, contentRoom, insertMedia, resolveAsset, splitEvents, trimEvents, slipEvents } from '../src/core/edit.ts';
import { createProject, sourceRange, sourceTime, type AudioEvent, type Project, type TimelineEvent } from '../src/core/model.ts';
import { FORMAT_VERSION, parseProject, serializeProject } from '../src/core/projectFile.ts';
import type { MediaLibrary } from '../src/media/library.ts';
import { asset, events, S } from './helpers.ts';

const SR = 48000;

/** A project with one 10 s A/V clip inserted at 0, both its events changed by `f`. */
function retimed(f: (e: TimelineEvent) => Partial<TimelineEvent>, p0 = createProject()): Project {
  let p = addAsset(p0, asset('av', 'video', 10));
  p = insertMedia(p, 'av', 0).project;
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, ...f(e) }) as TimelineEvent) })) };
}

const first = (p: Project, type: 'video' | 'audio') => events(p).find((e) => e.type === type)!;

test('the source clock: plain, faster and reversed', () => {
  const plain = first(retimed(() => ({ offset: S, length: 2 * S })), 'video');
  assert.equal(sourceTime(plain, S / 2), S + S / 2);
  const fast = first(retimed(() => ({ length: 2 * S, rate: 2, sourceStart: S })), 'video');
  assert.equal(sourceTime(fast, S / 2), 2 * S);
  assert.deepEqual(sourceRange(fast), [S, 5 * S]);
  const back = first(retimed(() => ({ length: 2 * S, reverse: true, sourceStart: 6 * S })), 'video');
  assert.equal(sourceTime(back, 0), 6 * S);
  assert.equal(sourceTime(back, S), 5 * S);
  assert.deepEqual(sourceRange(back), [4 * S, 6 * S]);
  // 0.2.1: the source clock stays separate at normal speed (format 6 dropped it there; see projectFile).
  const one = first(retimed(() => ({ offset: S, length: S, sourceStart: 7 * S })), 'video');
  assert.equal(sourceTime(one, 0), 7 * S);
  assert.equal(sourceTime(one, S / 2), 7 * S + S / 2);
});

test('a split keeps every source position, in both directions and at any rate', () => {
  for (const change of [{ rate: 0.27, sourceStart: 3 * S }, { rate: 2.5, sourceStart: 0 }, { reverse: true, sourceStart: 9 * S }, { rate: 1.5, reverse: true, sourceStart: 9 * S }]) {
    const p = retimed(() => ({ length: 3 * S, ...change }));
    const whole = first(p, 'video');
    const at = S + 12345;
    const { project: q, rightIds } = splitEvents(p, null, at);
    const left = events(q).find((e) => e.id === whole.id)!;
    const right = events(q).find((e) => e.id === rightIds[0])!;
    for (const t of [0, 1000, S, at - 1]) assert.ok(Math.abs(sourceTime(left, t) - sourceTime(whole, t)) <= 1, JSON.stringify(change));
    for (const t of [at, at + 1, 2 * S, 3 * S - 1]) assert.ok(Math.abs(sourceTime(right, t) - sourceTime(whole, t)) <= 1, JSON.stringify(change));
    assert.equal(right.continues, true, 'the right half continues the left');
  }
});

test('trimming and slipping move the source clock with the event', () => {
  const p = retimed(() => ({ start: S, length: 2 * S, rate: 2, sourceStart: 2 * S }));
  const e = first(p, 'video');
  const trimmed = first(trimEvents(p, [e.id], 'start', S / 2), 'video');
  assert.equal(trimmed.start, S + S / 2);
  assert.equal(sourceTime(trimmed, trimmed.start), sourceTime(e, trimmed.start));
  const { project: slipped } = slipEvents(p, [e.id], S / 4);
  const s = first(slipped, 'video');
  assert.equal(s.start, e.start);
  assert.equal(sourceTime(s, s.start), sourceTime(e, e.start) + S / 2, 'a quarter second of timeline is half a second of source at rate 2');
});

test('extension room is counted in timeline time at the event\'s rate and direction', () => {
  const p = retimed(() => ({ start: 0, length: 2 * S, rate: 2, sourceStart: 2 * S }));
  // Source [2 s, 6 s] of 10 s: 2 s of source before (1 s of timeline), 4 s after (2 s).
  assert.deepEqual(contentRoom(p, first(p, 'video')), [S, 2 * S]);
  const r = retimed(() => ({ start: 0, length: 2 * S, reverse: true, sourceStart: 6 * S }));
  // Reading backward from 6 s: 4 s of source above (before), 4 s below (after).
  assert.deepEqual(contentRoom(r, first(r, 'video')), [4 * S, 4 * S]);
});

test('located media replaces an unresolved asset in place: same id, origin kept, native Pan/Crop size recorded', () => {
  let p = retimed(() => ({}));
  p = { ...p, assets: { av: { ...p.assets.av, unresolved: true, origin: 'C:\\clip.avi', video: { ...p.assets.av.video!, width: 480, height: 360 } } } };
  const found = asset('new', 'video', 10, { name: 'clip.mp4' });
  const q = resolveAsset(p, 'av', found);
  assert.equal(q.assets.av.unresolved, undefined);
  assert.equal(q.assets.av.origin, 'C:\\clip.avi');
  assert.equal(q.assets.av.name, 'clip.mp4');
  assert.equal(q.assets.av.id, 'av');
  const v = first(q, 'video');
  assert.deepEqual(v.type === 'video' && v.panCrop.ref, [480, 360]);
  assert.deepEqual(events(q).map((e) => [e.id, e.start, e.length, e.offset]), events(p).map((e) => [e.id, e.start, e.length, e.offset]));
});

test('formats 6 and later keep rates, reverse and native records; they refuse what does not validate', () => {
  const p = retimed((e) => (e.type === 'audio' ? { length: 2 * S, rate: 0.5, sourceStart: S, native: { id: '42', records: [{ kind: 'audio-fx', plugin: '{8C2DA5E0-0000-0000-0000-000000000000}', name: 'Sony Chorus', layout: 'native', data: 'AAEC', keys: [{ time: 0, curve: 4, data: 'AA==' }] }], notes: ['channels'] } } : { length: 2 * S, reverse: true, sourceStart: 4 * S }));
  const text = serializeProject(p, 'test');
  assert.equal(JSON.parse(text).version, FORMAT_VERSION);
  assert.ok(FORMAT_VERSION >= 7);
  assert.deepEqual(parseProject(text), JSON.parse(JSON.stringify(p)));
  const bad = (f: (d: { project: { tracks: { events: Record<string, unknown>[] }[] } }) => void, re: RegExp) => {
    const d = JSON.parse(text);
    f(d);
    assert.throws(() => parseProject(JSON.stringify(d)), re);
  };
  const audio = (d: { project: { tracks: { events: Record<string, unknown>[] }[] } }) => d.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'audio')!;
  bad((d) => { delete audio(d).sourceStart; }, /sourceStart/);
  bad((d) => { audio(d).rate = 0; }, /rate/);
  bad((d) => { audio(d).rate = 1e9; }, /rate/);
  bad((d) => { audio(d).native = { records: 'x' }; }, /native/);
  // Format 6 has a source clock only with a rate or reverse; format 7 keeps one at normal speed too.
  const v6 = JSON.parse(text);
  v6.version = 6;
  audio(v6).rate = undefined;
  audio(v6).sourceStart = 3 * S;
  assert.equal(parseProject(JSON.stringify(v6)).tracks.flatMap((t) => t.events).find((e) => e.type === 'audio')!.sourceStart, undefined);
  const v7 = JSON.parse(JSON.stringify(v6));
  v7.version = 7;
  assert.equal(parseProject(JSON.stringify(v7)).tracks.flatMap((t) => t.events).find((e) => e.type === 'audio')!.sourceStart, 3 * S);
  // A format 5 file has no rates: the fields are not read.
  const v5 = JSON.parse(text);
  v5.version = 5;
  for (const t of v5.project.tracks) for (const e of t.events) delete e.native;
  assert.ok(parseProject(JSON.stringify(v5)).tracks.every((t) => t.events.every((e) => e.rate === undefined && !e.reverse)));
});

// Playback: a retimed audio event is resampled by its rate and pitch-corrected, as VEGAS plays it.
const wasm = readFileSync(new URL('../src/audio/stretch/stretch.wasm', import.meta.url));
const library = { generation: () => 1 } as unknown as MediaLibrary;

function fakePcm(f: (i: number) => number, seconds: number): PcmCache {
  const l = new Float32Array(SR * seconds).map((_, i) => f(i));
  const chunk = { l, r: l, lastUsed: 0 };
  return {
    rateOf: () => SR,
    load: async () => {},
    chunkAt: (_: string, i: number) => (i >= 0 && i < l.length ? { chunk, base: 0 } : null),
  } as unknown as PcmCache;
}

function freq(x: Float32Array, a: number, b: number): number {
  const zc: number[] = [];
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) zc.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
  return SR / ((zc[zc.length - 1] - zc[0]) / (zc.length - 1));
}

function audioProject(change: Partial<AudioEvent>): Project {
  let p = addAsset(createProject(), asset('a', 'audio', 8, { video: undefined, audio: { sampleRate: SR, channels: 1, codec: 'pcm' } }));
  p = insertMedia(p, 'a', 0).project;
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, ...change }) as TimelineEvent) })) };
}

test('retimed audio keeps its pitch at half and double speed', async () => {
  for (const rate of [0.5, 2]) {
    const p = audioProject({ length: 3 * S, rate, sourceStart: 0 });
    const e = p.tracks.find((t) => t.type === 'audio')!.events[0] as AudioEvent;
    assert.ok(needsRun(e));
    assert.equal(runCents(e), -1200 * Math.log2(rate));
    const pcm = fakePcm((i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR), 8);
    const cache = new PitchCache(library, pcm, () => inThreadBackend(() => createStretchModule(wasm)));
    await cache.prepare(p, 0, 3 * S, true);
    const l = new Float32Array(SR * 3);
    const r = new Float32Array(SR * 3);
    assert.equal(mixInto(p, pcm, 0, l.length, l, r, cache), false);
    const f = freq(l, SR / 2, 2 * SR);
    assert.ok(Math.abs(1200 * Math.log2(f / 440)) < 5, `rate ${rate}: ${f} Hz`);
  }
});

test('a retimed event split in place stays one processing run', () => {
  const p = audioProject({ length: 3 * S, rate: 0.5, sourceStart: 0 });
  const q = splitEvents(p, null, S + 777).project;
  const track = q.tracks.find((t) => t.type === 'audio')!;
  assert.equal(new Set(pitchRuns(track).values()).size, 1);
});
