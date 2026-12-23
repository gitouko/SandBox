/**
 * 0.3.4: a subclip is as long as it is. An event that plays one stops at its ends, whatever its file
 * has round it: its edges, its picture, its sound (plain, retimed, pitched, with effects), its
 * waveform. With Loop it repeats itself, not the file. A `.veg` brings each subclip with the length
 * VEGAS had, and projects imported before get it by Re-evaluate.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventFxCache } from '../src/audio/eventFx.ts';
import { mixInto } from '../src/audio/mixer.ts';
import { peakOf } from '../src/audio/normalize.ts';
import { PitchCache, inThreadBackend } from '../src/audio/pitch.ts';
import { createStretchModule } from '../src/audio/stretch.ts';
import { createAudioEffect } from '../src/core/audioEffects.ts';
import { contentRoom, insertMedia, setPitch, setRate, slipEvents, splitEvents, trimEvents, updateEvent } from '../src/core/edit.ts';
import { eventPictureTime, sourceRange, sourceTime, type AudioEvent, type Project, type TimelineEvent, type VideoEvent } from '../src/core/model.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { addSubclip, insertSubclip, rangeOfEvent } from '../src/core/subclips.ts';
import { setSwitch } from '../src/core/switches.ts';
import { importVeg } from '../src/core/veg/import.ts';
import { readVeg } from '../src/core/veg/read.ts';
import { REVISION_PARTS, reviseNative } from '../src/core/veg/revise.ts';
import { waveRange } from '../src/media/peaks.ts';
import { peak as peakIn, pcmOf } from './audio024.ts';
import { project as vegProject, U } from './vegWriter.ts';
import { events, sampleProject, S } from './helpers.ts';

const SR = 48000;
const peak = (x: Float32Array, a = 0, b = x.length) => peakIn(x, Math.round(a), Math.round(b));
const byId = (p: Project, id: string) => events(p).find((e) => e.id === id) as unknown as TimelineEvent;
const videoOf = (p: Project) => events(p).filter((e) => e.type === 'video') as unknown as VideoEvent[];
const audioOf = (p: Project) => events(p).filter((e) => e.type === 'audio') as unknown as AudioEvent[];
const near = (a: number, b: number, by: number, what: string) => assert.ok(Math.abs(a - b) <= by, `${what}: ${a} for ${b}`);

/** Ten seconds, loud everywhere but quietest in seconds 3 to 5: a subclip of those is known by its level. */
const LOUD = 0.8;
const SOFT = 0.1;
const pcm = () => Object.assign(pcmOf({ av: { seconds: 10, f: (i) => (i >= 3 * SR && i < 5 * SR ? SOFT : LOUD) * Math.sin(i / 7) } }), { load: async () => {} });
/** Seconds 3 to 5 of a ten second file on the timeline at 1 s. */
function clipped(reverse = false): { p: Project; v: string; a: string } {
  const made = addSubclip(sampleProject(), { assetId: 'av', start: 3 * S, length: 2 * S, name: 'part', ...(reverse ? { reverse: true as const } : {}) })!;
  const put = insertSubclip(made.project, made.id, S);
  const [v, a] = put.ids.map((id) => byId(put.project, id));
  return { p: put.project, v: (v.type === 'video' ? v : a).id, a: (v.type === 'audio' ? v : a).id };
}
const longer = (p: Project, ids: string[], length: number) => ids.reduce((q, id) => updateEvent(q, id, (e) => ({ ...e, length: length * S })), p);
function heard(p: Project, seconds: number, fx: EventFxCache | null = null, pitch: PitchCache | null = null): Float32Array {
  const l = new Float32Array(seconds * SR);
  assert.equal(mixInto(p, pcm(), 0, l.length, l, new Float32Array(l.length), pitch, fx), false);
  return l;
}

test('an event of a subclip is dragged as far as the subclip goes and no further, forward, backward, retimed', () => {
  for (const reverse of [false, true]) for (const rate of [1, 0.5, 2]) {
    let { p, v, a } = clipped(reverse);
    p = setRate(p, [v], rate);
    p = longer(p, [v, a], 1 / rate);
    const own = 2 / rate;
    const right = trimEvents(p, [v], 'end', 60 * S);
    for (const id of [v, a]) {
      near(byId(right, id).length, own * S, 2, `length, rate ${rate}${reverse ? ', reversed' : ''}`);
      const [lo, hi] = sourceRange(byId(right, id));
      near(lo, 3 * S, 4, 'from'); near(hi, 5 * S, 4, 'to');
      assert.ok(contentRoom(right, byId(right, id))[1] <= 1);
    }
    // The left edge the same way: trimmed, then pulled back out past where it was.
    const cut = trimEvents(right, [v], 'start', (own / 2) * S);
    near(byId(trimEvents(cut, [v], 'start', -60 * S), v).length, own * S, 4, 'pulled back out');
    // Slipping keeps inside it too.
    const slid = slipEvents(p, [v], (reverse ? -1 : 1) * 60 * S).project;
    const [lo, hi] = sourceRange(byId(slid, v));
    assert.ok(lo >= 3 * S - 4 && hi <= 5 * S + 4, `slipped to ${lo / S} … ${hi / S}`);
  }
  // Another event of the same file is as long as the file.
  const whole = insertMedia(sampleProject(), 'av', 0).project;
  assert.equal(byId(trimEvents(trimEvents(whole, [videoOf(whole)[0].id], 'end', -8 * S), [videoOf(whole)[0].id], 'end', 60 * S), videoOf(whole)[0].id).length, 10 * S);
});

test('past its end the picture stands still and there is no sound; never the rest of the file', async () => {
  for (const reverse of [false, true]) for (const rate of [1, 0.5]) {
    let { p, v, a } = clipped(reverse);
    p = longer(setRate(p, [v], rate), [v, a], 6);
    const own = 2 / rate;
    const e = byId(p, v);
    const at = (t: number) => eventPictureTime(p.assets.av, e, sourceTime(e, e.start + t * S) - (e.reverse ? 282 : 0))!;
    for (const t of [own + 0.01, own + 1, 5.9]) near(at(t), reverse ? 3 * S : 5 * S, 300, `picture at ${t} s`);
    if (!reverse) assert.ok(at(own + 1) < 5 * S, 'the last frame inside it, not the one after');
    near(at(own / 2), 4 * S, 300, 'half way');
    // (At another rate the sound is read like a tape here, so that the levels stay what they are.)
    const q = updateEvent(p, a, (x) => ({ ...x, preservePitch: false }) as TimelineEvent);
    const l = heard(q, 8);
    near(peak(l, 1.1 * SR, (1 + own - 0.1) * SR), SOFT, 0.02, 'its own sound');
    // (Backward, the sample at the subclip's start is the last one heard: at half speed for two.)
    assert.equal(peak(l, (1 + own) * SR + (reverse ? 1 / rate : 0)), 0, 'nothing after it');
    assert.ok(peak(l) < 1.6 * SOFT, 'and nothing of its neighbors at its ends');
    // With effects of its own that read ahead and ring on, still nothing of the rest of the file goes in.
    const fx = updateEvent(q, a, (x) => ({ ...x, effects: [createAudioEffect('pitch-shift-2', { semitones: 5, preserve: false }), createAudioEffect('gain', { gain: 0 })] }) as TimelineEvent);
    const cache = new EventFxCache(null, () => inThreadBackend(() => Promise.reject(new Error('not needed'))));
    await cache.prepare(fx, pcm(), null, 0, 8 * S, true);
    assert.ok(peak(heard(fx, 8, cache)) < 2 * SOFT, 'with effects');
  }
});

test('pitched and stretched sound ends with the subclip as well', async () => {
  const wasm = readFileSync(new URL('../src/audio/stretch/stretch.wasm', import.meta.url));
  const module = createStretchModule(wasm);
  const { p: p0, v, a } = clipped();
  const p = setPitch(longer(p0, [v, a], 6), [a], 700);
  const source = pcm();
  const cache = new PitchCache({ generation: () => 1 } as never, source, () => inThreadBackend(() => module));
  await cache.prepare(p, 0, 8 * S, true);
  const l = heard(p, 8, null, cache);
  assert.ok(peak(l, 1.3 * SR, 2.7 * SR) < 2 * SOFT && peak(l, 1.3 * SR, 2.7 * SR) > SOFT / 2);
  assert.equal(peak(l, 3 * SR), 0);
  assert.ok(peak(l) < 3 * SOFT, 'nothing of its neighbors in the processed sound');
});

test('Loop repeats the subclip itself; its waveform, Normalize and a subclip made of it keep to it', async () => {
  const { p: p0, v, a } = clipped();
  const p = longer(p0, [v, a], 6);
  const on = setSwitch(p, [v, a], 'loop', true);
  const e = byId(on, v);
  assert.deepEqual([0, 1, 2, 3, 4.5].map((t) => eventPictureTime(on.assets.av, e, sourceTime(e, e.start + t * S))! / S), [3, 4, 3, 4, 3.5]);
  near(peak(heard(on, 8), 3.1 * SR, 6.9 * SR), SOFT, 0.02, 'repeats its own sound');
  assert.deepEqual(contentRoom(on, e), [Infinity, Infinity]);
  assert.equal(contentRoom(setSwitch(on, [v, a], 'loop', false), byId(p, v))[1], -4 * S);
  // The waveform: 100 buckets a second, the loud part everywhere but in the subclip.
  const data = Float32Array.from({ length: 2000 }, (_, i) => ((i >> 1) >= 300 && (i >> 1) < 500 ? SOFT : LOUD) * (i & 1 ? 1 : -1));
  const peaks = { rate: 100, data } as never;
  const s = byId(p, a);
  assert.equal(waveRange(s, p.assets.av, peaks, 3 * S, 4 * S), null);
  near(waveRange(s, p.assets.av, peaks, S, 5 * S)![1], SOFT, 1e-6, 'drawn as loud as it is');
  near(waveRange(byId(on, a), p.assets.av, peaks, 3 * S, 4 * S)![1], SOFT, 1e-6, 'repeated');
  near(await peakOf(pcm(), p.assets.av, s as AudioEvent), SOFT, 0.01, 'measured');
  const r = rangeOfEvent(p, byId(p, v))!;
  assert.deepEqual([r.start, r.length], [3 * S, 2 * S]);
  // Pieces of it are held to the same range, and all of it is kept in the file.
  const [first] = splitEvents(p, [v], 2 * S).project.tracks.flatMap((t) => t.events).filter((x) => x.type === 'video');
  near(byId(trimEvents(splitEvents(p, [v], 2 * S).project, [first.id], 'end', 60 * S), first.id).length, 2 * S, 2, 'a piece');
  assert.deepEqual(parseProject(serializeProject(on, 'test')), JSON.parse(JSON.stringify(on)));
});

const path = (n: number, a: bigint, b: bigint, reverse = 0) => `META:\\SubClip\\{C:\\b.avi} (${n})[${a}][${b}][${reverse}]`;
const load = (o: Parameters<typeof vegProject>[0]) => importVeg(readVeg(vegProject({ fps: 30, ...o })), 'x.veg');

test('a .veg brings each subclip as long as it was, and its events end where it does', () => {
  const { project: p, report } = load({
    media: [{ id: 20, path: path(1, 10n * U, 2n * U) }, { id: 21, path: path(2, 12n * U, 3n * U, 1) }],
    events: [
      { kind: 3, start: 0n, length: U, offset: 0n, takes: [{ media: 20, offset: 0n, remain: 2n * U, name: '' }] },
      { kind: 3, start: 5n * U, length: U, offset: 0n, takes: [{ media: 21, offset: U, remain: 2n * U, name: '' }] },
      { kind: 2, start: 0n, length: U, offset: 0n, takes: [{ media: 20, offset: U / 2n, remain: (3n * U) / 2n, name: '' }] },
    ],
  });
  assert.deepEqual(p.subclips!.map((s) => [s.start / S, s.length / S]), [[10, 2], [12, 3]]);
  const [v1, v2] = videoOf(p);
  assert.equal(byId(trimEvents(p, [v1.id], 'end', 60 * S), v1.id).length, 2 * S);
  assert.equal(byId(trimEvents(p, [v2.id], 'end', 60 * S), v2.id).length, 2 * S);
  assert.equal(byId(trimEvents(p, [audioOf(p)[0].id], 'end', 60 * S), audioOf(p)[0].id).length, 1.5 * S);
  assert.ok(events(p).every((e) => (e as TimelineEvent).loop === undefined));
  assert.ok(!report.items.some((i) => i.code === 'subclip-repeats'));
});

test('the length is checked against what every take says of its media: an end is not taken for a length', () => {
  const take = (media: number, offset: bigint, remain: bigint) => [{ media, offset, remain, name: '' }];
  const { project: p } = load({
    media: [{ id: 20, path: path(1, 10n * U, 12n * U) }, { id: 21, path: path(2, 10n * U, 12n * U) }, { id: 22, path: path(3, 10n * U, 12n * U) }],
    events: [
      // Twice as fast: times are counted at the event's rate.
      { kind: 3, start: 0n, length: U / 2n, offset: 0n, rate: 2, takes: take(20, 0n, U) },
      { kind: 3, start: 2n * U, length: U, offset: 0n, takes: take(20, U, U) },
      { kind: 3, start: 4n * U, length: U, offset: 0n, takes: take(21, 0n, 12n * U) },
      // Takes that agree with neither leave it as it is stated.
      { kind: 3, start: 6n * U, length: U, offset: 0n, takes: take(22, 0n, 7n * U) },
    ],
  });
  assert.deepEqual(p.subclips!.map((s) => s.length / S), [2, 12, 12]);
});

test('an event VEGAS repeated its subclip in repeats it here; up to a frame over is only its last frame', () => {
  const frame = U / 30n;
  const { project: p, report } = load({
    media: [{ id: 20, path: path(1, 10n * U, 2n * U) }, { id: 21, path: path(2, 10n * U, 2n * U - frame / 2n) }],
    events: [
      { kind: 3, start: 0n, length: 5n * U, offset: 0n, takes: [{ media: 20, offset: 0n, remain: 2n * U, name: '' }] },
      { kind: 3, start: 8n * U, length: 2n * U, offset: 0n, takes: [{ media: 21, offset: 0n, remain: 2n * U - frame / 2n, name: '' }] },
    ],
  });
  const [long, over] = videoOf(p);
  assert.deepEqual([long.loop, over.loop], [true, undefined]);
  assert.equal(eventPictureTime(Object.values(p.assets)[0], long, sourceTime(long, 3 * S)), 11 * S);
  assert.match(report.items.find((i) => i.code === 'subclip-repeats')!.native!, /^1 event/);
  assert.deepEqual(contentRoom(p, over).map((x) => x + 0), [0, 0], 'it keeps the frame it ends on');
  assert.equal(byId(trimEvents(p, [over.id], 'end', S), over.id).length, 2 * S);
});

test('projects imported before get the subclips and their lengths from the .veg, once', () => {
  const { project: original } = load({
    media: [{ id: 20, path: path(1, 10n * U, 2n * U) }, { id: 21, path: path(2, 20n * U, U) }],
    events: [
      { kind: 3, start: 0n, length: U, offset: 0n, id: 1n, takes: [{ media: 20, offset: 0n, remain: 2n * U, name: '' }] },
      { kind: 3, start: 3n * U, length: 5n * U, offset: 0n, id: 2n, takes: [{ media: 20, offset: 0n, remain: 2n * U, name: '' }] },
      { kind: 3, start: 9n * U, length: U, offset: 0n, id: 3n, takes: [{ media: 20, offset: 0n, remain: 2n * U, name: '' }] },
    ],
  });
  const parts = new Set(REVISION_PARTS.map((x) => x.id));
  // As 0.3.3 left it: the mark, no range, no list. The third event was since pulled on into the rest of the file.
  const { subclips: _s, ...bare } = original;
  const old = { ...bare, tracks: bare.tracks.map((t) => ({ ...t, events: t.events.map((e) => { const { clip: _c, loop: _l, ...rest } = e; return rest.native!.id === '3' ? { ...rest, length: 6 * S } : rest; }) })) } as Project;
  const r = reviseNative(old, { parts, original });
  const [a, b, c] = videoOf(r.project);
  assert.deepEqual(r.project.subclips!.map((s) => s.length / S), [2, 1]);
  assert.deepEqual([a.clip!.length / S, a.loop, b.clip!.length / S, b.loop, c.clip], [2, undefined, 2, true, undefined]);
  assert.equal(a.clip!.id, r.project.subclips![0].id);
  assert.equal(r.edited.get('subclips'), 1);
  assert.equal(byId(trimEvents(r.project, [a.id], 'end', 60 * S), a.id).length, 2 * S);
  parseProject(serializeProject(r.project, 'test'));
  assert.equal(reviseNative(r.project, { parts, original }).changed.get('subclips'), undefined, 'only once');
  // One this version imported before it knew what VEGAS repeats; a list the person changed stays as it is.
  const recent = { ...original, subclips: original.subclips!.slice(0, 1), tracks: original.tracks.map((t) => ({ ...t, events: t.events.map((e) => { const { loop: _l, ...rest } = e; return rest; }) })) } as Project;
  const q = reviseNative(recent, { parts, original }).project;
  assert.deepEqual([videoOf(q)[1].loop, q.subclips!.length], [true, 1]);
});
