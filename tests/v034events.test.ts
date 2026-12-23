/**
 * 0.3.4: event switches (Mute, Lock, Loop, Invert phase, Normalize, Undersample, Force), reusable
 * subclips, healing, closing gaps and pasting attributes: what each does to the project, to the
 * mix and to the frames read, and what stays as it was.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixInto } from '../src/audio/mixer.ts';
import { normalizeGain, peakOf } from '../src/audio/normalize.ts';
import { createEffect } from '../src/core/effects.ts';
import { createAudioEffect } from '../src/core/audioEffects.ts';
import { addTake, addTrack, copyEvents, groupEvents, insertMedia, moveEvents, removeAsset, setAudioFade, setPitch, setRate, setReverse, setTrack, splitEvents, switchTake, trimEvents, updateEvent } from '../src/core/edit.ts';
import { lockedChanges } from '../src/core/locks.ts';
import { rippleDelete } from '../src/core/ripple.ts';
import { addStream, attributeSources, closeGaps, missingStream, syncOffset, synchronize, eventsAfter, eventsToEnd, healEvents, pasteAttributes, setSwitch, type AttributeId } from '../src/core/switches.ts';
import { addSubclip, addSubclipTake, counterpart, duplicateSubclip, freeName, insertSubclip, rangeOfEvent, removeSubclips, subclipUses, updateSubclip } from '../src/core/subclips.ts';
import { createProject, eventPictureTime, newId, sourceTime, type Asset, type AudioEvent, type Project, type TimelineEvent, type VideoEvent } from '../src/core/model.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { audioParts, videoTree } from '../src/core/timeline.ts';
import { importVeg } from '../src/core/veg/import.ts';
import { readVeg } from '../src/core/veg/read.ts';
import { pcmOf } from './audio024.ts';
import { project as vegProject, U } from './vegWriter.ts';
import { asset, events, sampleProject, S } from './helpers.ts';

const SR = 48000;
const byId = (p: Project, id: string) => events(p).find((e) => e.id === id) as unknown as TimelineEvent;
const audioOf = (p: Project) => events(p).filter((e) => e.type === 'audio') as unknown as AudioEvent[];
const videoOf = (p: Project) => events(p).filter((e) => e.type === 'video') as unknown as VideoEvent[];
const same = (p: Project) => assert.deepEqual(parseProject(serializeProject(p, 'test')), JSON.parse(JSON.stringify(p)));
/** Ten seconds that say where they are, then the silence a decoder gives past a file's end. */
const ramp = { a: { seconds: 30, f: (i: number) => (i < SR * 10 ? i / (SR * 10) : 0) } };
function sound(length = 10): Project {
  let p = createProject();
  p = { ...p, assets: { a: asset('a', 'audio', 10, { video: undefined, audio: { sampleRate: SR, channels: 2, codec: 'pcm' } }) } };
  p = insertMedia(p, 'a', 0).project;
  return updateEvent(p, audioOf(p)[0].id, (e) => ({ ...e, length: length * S }));
}
function mix(p: Project, from: number, n: number, pcm = pcmOf(ramp)): Float32Array {
  const l = new Float32Array(n);
  assert.equal(mixInto(p, pcm, from, n, l, new Float32Array(n)), false);
  return l;
}

test('Mute takes the event out of the mix and the picture, and leaves everything of it in place', () => {
  let p = insertMedia(sampleProject(), 'av', 0).project;
  const [v, a] = [videoOf(p)[0], audioOf(p)[0]];
  p = setAudioFade(p, [a.id], 'in', S);
  const m = setSwitch(p, [v.id, a.id], 'mute', true);
  assert.equal(videoTree(p, S).length, 1);
  assert.equal(videoTree(m, S).length, 0);
  assert.equal(audioParts(p, 0, S).length, 1);
  assert.equal(audioParts(m, 0, S).length, 0);
  same(m);
  assert.deepEqual(setSwitch(m, [v.id, a.id], 'mute', false), p, 'unmuted, it is as it was');
  // With Track FX that have a memory, whose segments are made of the track's events, it is silent too.
  const q = sound();
  const id = audioOf(q)[0].id;
  const track = q.tracks.find((t) => t.type === 'audio')!.id;
  for (const fx of [createAudioEffect('simple-delay'), createAudioEffect('pitch-shift-2', { semitones: 3, preserve: false })]) {
    const withFx = setTrack(q, track, { audioEffects: [fx] });
    assert.ok(mix(withFx, SR, 4000).some((x) => x !== 0));
    assert.ok(mix(setSwitch(withFx, [id], 'mute', true), SR, 4000).every((x) => x === 0), fx.kind);
  }
});

test('nothing changes a locked event; what is not an edit of it still works', () => {
  let p = insertMedia(sampleProject(), 'av', 0).project;
  p = insertMedia(p, 'snd', 12 * S).project;
  const [v, a, s] = [videoOf(p)[0], audioOf(p)[0], audioOf(p)[1]];
  p = setSwitch(p, [v.id], 'locked', true);
  same(p);
  const track = p.tracks.find((t) => t.type === 'video')!.id;
  const refused: [string, Project][] = [
    ['move with its group', moveEvents(p, [a.id], S)], ['trim', trimEvents(p, [v.id], 'end', -S)], ['split', splitEvents(p, null, S).project], ['rate', setRate(p, [a.id], 2)],
    ['reverse', setReverse(p, [v.id], true)], ['ripple delete before it', rippleDelete(moveEvents(p, [], 0), [a.id], 'all' as never)], ['effects', updateEvent<VideoEvent>(p, v.id, (e) => ({ ...e, effects: [createEffect('invert')] }))],
    ['mute', setSwitch(p, [v.id], 'mute', true)], ['deleting its track', { ...p, tracks: p.tracks.filter((t) => t.id !== track) }], ['another track', { ...p, tracks: p.tracks.map((t) => (t.id === track ? { ...t, events: [] } : t)).concat({ ...p.tracks[0], id: 'x', events: [v] }) }],
  ];
  for (const [name, q] of refused) assert.deepEqual(lockedChanges(p, q), [v.id], name);
  const allowed: [string, Project][] = [
    ['unlock', setSwitch(p, [v.id], 'locked', false)], ['another event', moveEvents(p, [s.id], S)], ['another event of its group alone', setPitch(p, [a.id], 300)], ['its track', setTrack(p, track, { volume: 0.5 })],
    ['a new track', addTrack(p, 'video', 0).project], ['grouping', groupEvents(p, [v.id, s.id])], ['an overlap that crossfades', insertMedia(p, 'av', 5 * S, track).project],
  ];
  for (const [name, q] of allowed) { assert.notEqual(q, p, name); assert.deepEqual(lockedChanges(p, q), [], name); }
});

test('Loop repeats a file or a subclip\'s range to the sample, and off stops a looping entry', () => {
  // The whole file, past its end.
  const p = sound(25);
  const id = audioOf(p)[0].id;
  const at = (q: Project, sec: number, n = 100) => mix(q, Math.round(sec * SR), n);
  assert.ok(at(p, 12).every((x) => x === 0), 'without Loop there is nothing after the file');
  const on = setSwitch(p, [id], 'loop', true);
  same(on);
  assert.deepEqual(at(on, 12), at(on, 2));
  assert.deepEqual(at(on, 22.5), at(on, 2.5));
  // An entry that loops, and this event not.
  const looping = { ...p, assets: { a: { ...p.assets.a, loop: true } } } as Project;
  assert.deepEqual(at(looping, 12), at(looping, 2));
  assert.ok(at(setSwitch(looping, [id], 'loop', false), 12).every((x) => x === 0));
  assert.deepEqual(setSwitch(setSwitch(looping, [id], 'loop', false), [id], 'loop', null), looping, 'back to what the entry says');
  // A subclip's range of 1.5 s, forward and reversed: only samples of the range, at their places.
  for (const reverse of [false, true]) {
    let q: Project = { ...sound(), tracks: createProject().tracks };
    const made = addSubclip(q, { name: 'part', assetId: 'a', start: 3 * S, length: 1.5 * S, ...(reverse ? { reverse: true as const } : {}) })!;
    q = insertSubclip(made.project, made.id, 0, null, null, 7 * S).project;
    q = setSwitch(q, [audioOf(q)[0].id], 'loop', true);
    const x = mix(q, 0, 7 * SR);
    for (const i of [0, 1, 71998, 71999, 72000, 72001, 100000, 200000, 330000]) {
      const k = i % 72000;
      // Backward, the first moment is the range's end.
      const want = reverse ? (k === 0 ? 3 * SR : 4.5 * SR - k) : 3 * SR + k;
      assert.ok(Math.abs(x[i] - want / (SR * 10)) < 1e-6, `${reverse ? 'reversed' : 'forward'}, sample ${i}: ${x[i] * SR * 10} for ${want}`);
    }
  }
});

test('Invert phase turns both channels over before the event\'s effects; two of them cancel', () => {
  const p = sound();
  const id = audioOf(p)[0].id;
  const inv = setSwitch(p, [id], 'invertPhase', true);
  same(inv);
  assert.deepEqual(mix(inv, SR, 1000), mix(p, SR, 1000).map((x) => -x));
  // Through event FX and at another rate as well, once each time.
  for (const change of [{ effects: [createAudioEffect('eq', { low: 6 } as never)] }, { rate: 1.5, sourceStart: 0, preservePitch: false }]) {
    const q = updateEvent<AudioEvent>(p, id, (e) => ({ ...e, ...change }) as AudioEvent);
    const [a, b] = [mix(q, SR, 500), mix(setSwitch(q, [id], 'invertPhase', true), SR, 500)];
    assert.ok(a.some((x) => Math.abs(x) > 0.01));
    a.forEach((x, i) => assert.ok(Math.abs(x + b[i]) < 1e-7));
  }
  const still = insertMedia(sampleProject(), 'img', 0);
  assert.equal(setSwitch(still.project, still.ids, 'invertPhase', true), still.project, 'video events have none');
});

test('Normalize measures the event\'s own part of its file, and keeps gain and fades apart from it', async () => {
  const pcm = Object.assign(pcmOf({ a: { seconds: 10, f: (i) => (i < 2 * SR ? 0.05 : i < 4 * SR ? -0.25 : i === 5 * SR ? 0.9 : 0) } }), { load: async () => {} });
  let p = sound(1);
  const id = audioOf(p)[0].id;
  const part = async (offset: number, length: number, more: Partial<AudioEvent> = {}) => peakOf(pcm, p.assets.a, { ...audioOf(p)[0], offset: offset * S, length: length * S, ...more } as AudioEvent);
  assert.ok(Math.abs(await part(0, 1) - 0.05) < 1e-6);
  assert.ok(Math.abs(await part(1, 2) - 0.25) < 1e-6, 'the lower side counts');
  assert.ok(Math.abs(await part(0, 1.5, { rate: 2, sourceStart: 0 }) - 0.25) < 1e-6, 'a faster event reads more');
  assert.ok(Math.abs(await part(4.5, 1) - 0.9) < 1e-6);
  assert.equal(normalizeGain(await part(7, 1)), 1, 'silence is left alone');
  p = updateEvent<AudioEvent>(p, id, (e) => ({ ...e, gain: 0.5 }));
  const g = normalizeGain(await part(0, 1));
  assert.ok(Math.abs(g * 0.05 - 10 ** (-0.1 / 20)) < 1e-6);
  const on = setSwitch(p, [id], 'normalize', new Map([[id, g]]));
  same(on);
  assert.ok(Math.abs(mix(on, 1000, 1, pcm)[0] - 0.5 * g * 0.05) < 1e-6);
  assert.equal(audioOf(on)[0].gain, 0.5);
  assert.deepEqual(setSwitch(on, [id], 'normalize', null), p);
  await assert.rejects(peakOf(pcm, p.assets.a, audioOf(p)[0], AbortSignal.abort()));
});

test('Undersample holds source frames without moving time, forward and reversed', () => {
  const a: Asset = asset('v', 'video', 20);
  const e = (more: Partial<VideoEvent>) => ({ id: 'e', type: 'video', start: 0, length: 10 * S, offset: 0, groupId: null, source: { kind: 'media', assetId: 'v' }, ...more }) as unknown as VideoEvent;
  const frame = (ev: VideoEvent, n: number) => { const t = eventPictureTime(a, ev, sourceTime(ev, Math.round((n * S) / 30)))!; return Math.floor((t / S) * 30 + 1e-4); };
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => frame(e({}), n)), [0, 1, 2, 3, 4, 5]);
  assert.deepEqual([0, 1, 2, 3, 4, 5].map((n) => frame(e({ undersample: 0.5 }), n)), [0, 0, 2, 2, 4, 4]);
  assert.deepEqual([0, 1, 2, 3, 4, 5, 6].map((n) => frame(e({ undersample: 0.25 }), n)), [0, 0, 0, 0, 4, 4, 4]);
  // A share that does not divide evenly: distinct frames come as often as asked, in order, never ahead.
  const shown = Array.from({ length: 240 }, (_, n) => frame(e({ undersample: 0.7 }), n));
  assert.ok(shown.every((f, n) => f <= n && n - f < 2 && (n === 0 || f >= shown[n - 1])));
  assert.equal(new Set(shown).size, 168);
  // A split and a slip change nothing in which frames are held: they are counted from the file's start.
  assert.deepEqual([0, 1, 2].map((n) => frame(e({ undersample: 0.5, offset: S / 30 }), n)), [0, 2, 2]);
  const p = insertMedia(sampleProject(), 'av', 0).project;
  const on = setSwitch(p, [videoOf(p)[0].id], 'undersample', 0.5);
  same(on);
  assert.equal(videoOf(setSwitch(on, [videoOf(p)[0].id], 'undersample', 1))[0].undersample, undefined);
});

test('healing joins the pieces of a split back into the event it was, and says why others cannot be', () => {
  let p = insertMedia(sampleProject(), 'av', 0).project;
  p = setAudioFade(p, [audioOf(p)[0].id], 'out', S);
  p = updateEvent<VideoEvent>(p, videoOf(p)[0].id, (e) => ({ ...e, effects: [createEffect('invert')] }));
  for (const change of [(q: Project) => q, (q: Project) => setRate(q, [videoOf(q)[0].id], 1.5), (q: Project) => setReverse(q, [videoOf(q)[0].id], true)]) {
    const whole = change(p);
    let cut = splitEvents(whole, null, 2 * S).project;
    cut = splitEvents(cut, null, 5 * S).project;
    assert.equal(events(cut).length, 6);
    const r = healEvents(cut, events(cut).map((e) => e.id));
    assert.equal(r.joined, 4);
    assert.deepEqual(r.project.tracks, whole.tracks);
  }
  const cut = splitEvents(p, null, 2 * S).project;
  const all = events(cut).map((e) => e.id);
  const right = videoOf(cut)[1];
  assert.match(healEvents(moveEvents(cut, [right.id], S), all).why!, /do not touch/);
  assert.match(healEvents(updateEvent<VideoEvent>(cut, right.id, (e) => ({ ...e, opacity: 0.5 })), all).why!, /opacity/);
  assert.equal(healEvents(cut, [right.id]).joined, 0);
});

test('closing gaps keeps what plays together together; selections to the end and after the cursor', () => {
  let p = insertMedia(sampleProject(), 'av', 2 * S).project;
  const snd = insertMedia(p, 'snd', 20 * S);
  const av2 = insertMedia(snd.project, 'av', 22 * S);
  p = av2.project;
  const r = closeGaps(p, events(p).map((e) => e.id));
  // From 12 to 20 nothing plays: everything after moves back 8 s, and the sound stays 2 s ahead of the clip.
  assert.equal(r.closed, 1);
  assert.deepEqual(events(r.project).map((e) => e.start / S).sort((a, b) => a - b), [2, 2, 12, 14, 14]);
  assert.equal(closeGaps(r.project, events(p).map((e) => e.id)).closed, 0);
  const only = closeGaps(p, [...snd.ids, ...av2.ids]);
  assert.equal(only.closed, 0, 'what is not selected is not a reason to move');
  assert.deepEqual(new Set(eventsAfter(p, 20 * S)), new Set([...snd.ids, ...av2.ids]));
  assert.equal(eventsAfter(p, 21 * S).length, 2, 'the event the cursor is in is not after it');
  assert.deepEqual(eventsToEnd(p, snd.ids).length, 2, 'the audio track from there on');
});

test('attributes: only what is chosen is pasted, onto events of the same type; keyframes keep their distance from the start', () => {
  let p = insertMedia(sampleProject(), 'av', 0).project;
  p = insertMedia(p, 'av', 20 * S).project;
  const [v1, v2] = videoOf(p);
  const [a1, a2] = audioOf(p);
  p = updateEvent<VideoEvent>(p, v1.id, (e) => ({ ...e, opacity: 0.3, offset: S, length: 4 * S, effects: [{ ...createEffect('convolution'), anim: { scale: [{ time: S, interp: 'linear', value: 0 }, { time: 2 * S, interp: 'linear', value: 1 }] } } as never], panCrop: { ...e.panCrop, keys: [{ ...e.panCrop.keys[0], time: 1.5 * S, x: 42 }] }, undersample: 0.5, mute: true, locked: true }));
  p = updateEvent<AudioEvent>(p, a1.id, (e) => ({ ...e, gain: 2, pitch: 500, stretch: { method: 'quick' }, channels: 'swap', effects: [createAudioEffect('eq')] }));
  p = updateEvent<VideoEvent>(p, v2.id, (e) => ({ ...e, offset: 3 * S, length: 5 * S }));
  const clip = copyEvents(p, [v1.id]);
  assert.ok(attributeSources(clip).video && attributeSources(clip).audio);
  const paste = (...which: AttributeId[]) => pasteAttributes(p, clip, [v2.id, a2.id], new Set(which), newId);
  const fx = paste('fx');
  const e = byId(fx, v2.id) as VideoEvent;
  assert.equal(e.effects[0].kind, 'convolution');
  assert.notEqual(e.effects[0].id, (byId(p, v1.id) as VideoEvent).effects[0].id);
  assert.deepEqual((e.effects[0].anim as Record<string, { time: number }[]>).scale.map((k) => k.time), [3 * S, 4 * S], 'the first key is at the start of both');
  assert.equal(e.opacity, 1);
  assert.equal((byId(fx, a2.id) as AudioEvent).effects?.length, 1);
  assert.equal((byId(fx, a2.id) as AudioEvent).pitch, 0);
  const pan = byId(paste('panCrop'), v2.id) as VideoEvent;
  assert.deepEqual([pan.panCrop.keys[0].x, pan.panCrop.keys[0].time], [42, 3.5 * S]);
  const pitch = byId(paste('pitch', 'channels', 'level'), a2.id) as AudioEvent;
  assert.deepEqual([pitch.pitch, pitch.stretch, pitch.channels, pitch.gain, pitch.effects], [500, { method: 'quick' }, 'swap', 2, undefined]);
  const sw = byId(paste('switches', 'resample'), v2.id) as VideoEvent;
  assert.deepEqual([sw.mute, sw.locked, sw.undersample], [true, undefined, 0.5]);
  for (const id of [v2.id, a2.id]) { const [x, y] = [byId(p, id), byId(paste('fx', 'panCrop', 'level', 'fades', 'pitch', 'resample', 'channels', 'switches'), id)]; assert.deepEqual([y.start, y.length, y.offset, y.source, y.groupId], [x.start, x.length, x.offset, x.source, x.groupId]); }
  same(paste('fx', 'panCrop', 'level', 'fades', 'pitch', 'rate', 'resample', 'channels', 'switches'));
  assert.equal(paste(), p);
});

test('a subclip is a range of the file: made from what an event plays, read back exactly, whatever became of the event', () => {
  let p = insertMedia(sampleProject(), 'av', 0).project;
  const id = videoOf(p)[0].id;
  p = setRate(trimEvents(trimEvents(p, [id], 'start', 2 * S), [id], 'end', -3 * S), [id], 0.5);
  // 2 … 4.5 s of the file, played at half speed.
  const range = rangeOfEvent(p, videoOf(p)[0])!;
  assert.deepEqual([range.start, range.length, range.reverse], [2 * S, 2.5 * S, undefined]);
  const back = rangeOfEvent(p, videoOf(setReverse(p, [id], true))[0])!;
  assert.deepEqual([back.start, back.length, back.reverse], [2 * S, 2.5 * S, true]);
  const made = addSubclip(p, { ...range, stream: undefined, name: 'part' })!;
  assert.deepEqual(made.project.tracks, p.tracks, 'making one changes nothing on the timeline');
  same(made.project);
  // On the timeline: picture and sound linked, at normal speed, over exactly the range.
  const put = insertSubclip(made.project, made.id, 30 * S);
  assert.equal(put.ids.length, 2);
  for (const e of put.ids.map((x) => byId(put.project, x))) { assert.deepEqual([sourceTime(e, e.start), sourceTime(e, e.start + e.length), e.length], [2 * S, 4.5 * S, 2.5 * S]); assert.equal(e.clip!.id, made.id); }
  assert.equal(byId(put.project, put.ids[0]).groupId, byId(put.project, put.ids[1]).groupId);
  same(put.project);
  // Reversed: from its end backward. One stream only, when it is of one.
  const rev = addSubclip(p, { ...back, name: 'back' })!;
  const r = insertSubclip(rev.project, rev.id, 30 * S);
  assert.equal(r.ids.length, 1);
  const e = byId(r.project, r.ids[0]);
  assert.deepEqual([e.type, e.reverse, sourceTime(e, e.start), sourceTime(e, e.start + e.length)], ['video', true, 4.5 * S, 2 * S]);
  // Changing or removing the subclip leaves its events; the entry it is part of cannot be removed under it.
  const changed = updateSubclip(put.project, made.id, { start: 0, length: S, name: 'other', reverse: true });
  assert.deepEqual(changed.tracks, put.project.tracks);
  assert.deepEqual([changed.subclips![0].name, changed.subclips![0].length, changed.subclips![0].reverse], ['other', S, true]);
  assert.equal(subclipUses(put.project, made.id).length, 2);
  const gone = removeSubclips(put.project, [made.id]);
  assert.equal(gone.subclips, undefined);
  assert.deepEqual(gone.tracks, put.project.tracks);
  same(gone);
  let bare = { ...made.project, tracks: createProject().tracks } as Project;
  assert.equal(removeAsset(bare, 'av'), bare);
  bare = removeSubclips(bare, [made.id]);
  assert.equal(removeAsset(bare, 'av').assets.av, undefined);
  // Bounds and names.
  assert.equal(addSubclip(p, { assetId: 'av', start: 11 * S, length: S, name: 'x' }), null);
  assert.equal(addSubclip(p, { assetId: 'img', start: 0, length: S, name: 'x' }), null);
  assert.deepEqual(addSubclip(p, { assetId: 'av', start: 9 * S, length: 5 * S, name: 'x' })!.project.subclips![0].length, S);
  assert.equal(freeName(made.project, 'part'), 'part (2)');
  assert.equal(duplicateSubclip(made.project, made.id)!.project.subclips![1].name, 'part (2)');
});

test('a subclip is a take like any other, backward beside a forward one, and switching goes back exactly', () => {
  let p = insertMedia(sampleProject(), 'av', 0).project;
  const v = videoOf(p)[0];
  const made = addSubclip(p, { assetId: 'av', start: S, length: 3 * S, reverse: true, name: 'back' })!;
  p = addSubclipTake(made.project, [v.id], made.id, true, switchTake);
  const e = videoOf(p)[0];
  assert.deepEqual([e.reverse, sourceTime(e, e.start), e.length, e.clip?.id], [true, 4 * S, v.length, made.id]);
  same(p);
  const back = switchTake(p, v.id, 0);
  assert.deepEqual([videoOf(back)[0].reverse, sourceTime(videoOf(back)[0], 0), videoOf(back)[0].clip], [undefined, 0, undefined]);
  assert.deepEqual(videoOf(switchTake(back, v.id, 0))[0].reverse, true);
  // An ordinary take goes on playing the way the event does.
  const plain = addTake(setReverse(p, [v.id], true), [v.id], 'av', true);
  assert.equal(videoOf(plain)[0].reverse, true);
});

test('what does not belong in a project file is refused, and older formats have none of it', () => {
  const p = insertMedia(sampleProject(), 'av', 0).project;
  const made = addSubclip(p, { assetId: 'av', start: S, length: S, name: 'x' })!;
  const doc = JSON.parse(serializeProject(setSwitch(insertSubclip(made.project, made.id, 0).project, [videoOf(p)[0].id], 'mute', true), 'test'));
  const bad = (f: (d: typeof doc) => void, why: RegExp) => { const d = structuredClone(doc); f(d); assert.throws(() => parseProject(JSON.stringify(d)), why); };
  bad((d) => { d.project.subclips[0].assetId = 'nope'; }, /subclips\[0\]\.assetId/);
  bad((d) => { d.project.subclips[0].assetId = 'img'; }, /still picture/);
  bad((d) => { d.project.subclips[0].length = 0; }, /length/);
  bad((d) => { d.project.subclips[0].start = -5; }, /start/);
  bad((d) => { d.project.subclips.push(d.project.subclips[0]); }, /there already/);
  bad((d) => { d.project.tracks[0].events[0].loop = 'yes'; }, /loop/);
  bad((d) => { d.project.tracks[0].events[0].undersample = 2; }, /undersample/);
  const old = structuredClone(doc);
  old.version = 15;
  const q = parseProject(JSON.stringify(old));
  assert.equal(q.subclips, undefined);
  assert.ok(events(q).every((e) => !e.mute && !e.clip));
});

test('VEGAS subclips: every entry is one of its own, with its range and direction, used or not; takes too', () => {
  const clip = (path: string, n: number, start: bigint, length: bigint, reverse: number) => `META:\\SubClip\\{${path}} (${n})[${start}][${length}][${reverse}]`;
  const media = [
    { id: 20, path: clip('C:\\b.avi', 1, 2n * U, 3n * U, 0) }, { id: 21, path: clip('C:\\b.avi', 2, 2n * U, 3n * U, 1) },
    { id: 22, path: clip('C:\\b.avi', 3, 5n * U, U / 2n, 0) }, { id: 23, path: clip('C:\\s.wav', 1, 0n, 4n * U, 0) },
  ];
  for (const modern of [false, true]) {
    const bytes = vegProject({
      modern, fps: 30, media,
      events: [
        { kind: 3, start: 0n, length: 2n * U, offset: 0n, media: 20, flags: 0x30010300 },
        { kind: 3, start: 2n * U, length: U, offset: U / 2n, media: 21, video: { flags: 0x301, undersample: 0.5 } },
        { kind: 2, start: 0n, length: U, offset: U, media: 20, normalize: 2.5, flags: 0x30010300, sound: { method: 3, rest: [0, 0, 1] } },
        { kind: 3, start: 4n * U, length: U, offset: 0n, takes: [{ media: 7, offset: U, name: 'whole' }, { media: 21, offset: U, name: 'back' }, { media: 22, offset: 0n }], active: 0 },
      ],
    });
    const { project, report } = importVeg(readVeg(bytes), 'x.veg');
    const subs = project.subclips!;
    assert.deepEqual(subs.map((s) => [project.assets[s.assetId].name, s.start / S, s.length / S, !!s.reverse]), [['b.avi', 2, 3, false], ['b.avi', 2, 3, true], ['b.avi', 5, 0.5, false], ['s.wav', 0, 4, false]]);
    assert.equal(new Set(subs.map((s) => s.name)).size, 4);
    assert.equal(subs[1].name, 'back');
    assert.equal(subs[3].native!.path, media[3].path);
    const [v1, v2, v3] = videoOf(project);
    const a = audioOf(project)[0];
    assert.deepEqual([v1.clip!.id, v2.clip!.id, a.clip!.id], [subs[0].id, subs[1].id, subs[0].id]);
    assert.deepEqual([sourceTime(v1, v1.start), sourceTime(v2, v2.start), sourceTime(v2, v2.start + v2.length), sourceTime(a, 0)].map((t) => t / S), [2, 4.5, 3.5, 3]);
    // Its takes: a reversed subclip from its end, a forward one from its start.
    assert.deepEqual(v3.takes!.map((t) => [t.start / S, t.reverse, t.clip?.id]), [[4, true, subs[1].id], [5, false, subs[2].id]]);
    const back = videoOf(switchTake(project, v3.id, 0)).find((e) => e.id === v3.id)!;
    assert.deepEqual([sourceTime(back, back.start) / S, sourceTime(back, back.start + back.length) / S], [4, 3]);
    // Normalize stays apart from the level; the event's other native words are kept where they are not the usual ones.
    assert.deepEqual([a.gain, a.normalize, a.native!.flags, a.native!.sound!.method], [1, 2.5, 0x30010300, 3]);
    assert.equal(a.native!.sound!.rest, modern ? '000000000000000001000000' : undefined);
    assert.deepEqual([v2.undersample, v2.native!.picture], [0.5, { flags: 0x301, undersample: 0.5 }]);
    assert.ok(report.items.some((i) => i.code === 'subclips' && i.native!.includes('4')));
    same(project);
  }
});

test('the missing stream is added in step with its picture, and linked events come back into sync either way', () => {
  let p = insertMedia(sampleProject(), 'av', 2 * S).project;
  const [v, a] = [videoOf(p)[0], audioOf(p)[0]];
  p = setReverse(setRate(trimEvents(p, [v.id], 'start', S), [v.id], 1.5), [v.id], true);
  assert.equal(missingStream(p, byId(p, v.id)), null);
  const alone = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.filter((e) => e.id !== a.id) })) };
  assert.equal(missingStream(alone, byId(alone, v.id)), 'audio');
  const r = addStream(alone, v.id, (type, e) => counterpart(alone, type, e), newId)!;
  const [v2, a2] = [byId(r.project, v.id), byId(r.project, r.id)];
  assert.equal(a2.groupId, v2.groupId);
  for (const t of [v2.start, v2.start + S]) assert.equal(sourceTime(a2, t), sourceTime(v2, t));
  same(r.project);
  assert.equal(addStream(r.project, v.id, (type, e) => counterpart(alone, type, e), newId), null);
  // The sound moved 0.2 s later on its own.
  const off = { ...r.project, tracks: r.project.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === r.id ? { ...e, start: e.start + S / 5 } : e)) })) } as Project;
  assert.equal(syncOffset(off, byId(off, r.id))!.offset, S / 5);
  assert.equal(syncOffset(off, byId(off, v.id))!.offset, -S / 5);
  assert.deepEqual(synchronize(off, [v.id, r.id], false).tracks, r.project.tracks, 'with both selected the sound goes back to the picture');
  const slipped = byId(synchronize(off, [r.id], true), r.id);
  assert.equal(slipped.start, a2.start + S / 5);
  assert.equal(sourceTime(slipped, 4 * S), sourceTime(byId(off, v.id), 4 * S));
  assert.equal(synchronize(r.project, [v.id, r.id], false), r.project);
});
