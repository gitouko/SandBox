/**
 * 0.2.3 corrections: copied events keep coherent native provenance (their
 * records follow their own effect instances), audio split halves with their
 * own instances still sound as one unit, and the current report says how a
 * carried finding's count is known when the import recorded only some places.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type AudioEvent, type NativeRecord, type OriginalFinding, type Project, type VideoEvent } from '../src/core/model.ts';
import { addAsset, copyEvents, deleteEvents, insertMedia, pasteCopies, pasteRepeat, splitEvents } from '../src/core/edit.ts';
import { createEffect } from '../src/core/effects.ts';
import { createAudioEffect } from '../src/core/audioEffects.ts';
import { carriedFinding, countText, currentCompatibility } from '../src/core/veg/current.ts';
import { reevaluateNative } from '../src/core/veg/recover.ts';
import { unitOf } from '../src/audio/eventFx.ts';
import { asset, S } from './helpers.ts';

/** An imported-looking project: one A/V event whose video carries Invert and keeps Deform, and whose audio carries Distortion. */
function imported(): { p: Project; v: VideoEvent; a: AudioEvent } {
  let p = createProject();
  p = addAsset(p, asset('m', 'video', 10));
  p = insertMedia(p, 'm', 0).project;
  const inv = createEffect('invert');
  const dist = createAudioEffect('distortion');
  p = {
    ...p,
    native: { format: 'veg', file: 'x.veg', version: 0x0b0100, label: 'Vegas Pro 11.1' },
    tracks: p.tracks.map((t) => ({
      ...t,
      events: t.events.map((e) => {
        if (e.type === 'video') {
          const records: NativeRecord[] = [
            { kind: 'video-fx', plugin: 'com.sonycreativesoftware:invert', name: 'Invert', layout: 'ofx', mapped: inv.id, position: 0 },
            { kind: 'video-fx', plugin: 'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538', name: 'Deform (legacy)', layout: 'native-legacy', position: 1 },
          ];
          return { ...e, effects: [inv], native: { id: '1', records } };
        }
        return { ...e, effects: [dist], native: { id: '2', records: [{ kind: 'audio-fx', plugin: '39224540-6F92-11D0-AEBC-00A0C9053912', name: 'Distortion', layout: 'dx', mapped: dist.id, position: 0 }] } };
      }),
    })),
  };
  const all = p.tracks.flatMap((t) => t.events);
  return { p, v: all.find((e) => e.type === 'video') as VideoEvent, a: all.find((e) => e.type === 'audio') as AudioEvent };
}

const eventsOf = (p: Project) => p.tracks.flatMap((t) => t.events);

/** Every event's mapped records name one of its own effects. */
function coherent(p: Project): boolean {
  return eventsOf(p).every((e) => (e.native?.records ?? []).every((r) => !r.mapped || (e.effects ?? []).some((fx) => fx.id === r.mapped)));
}

test('split: each half has its own effect instances and its records follow them', () => {
  const { p } = imported();
  const { project, rightIds } = splitEvents(p, null, 4 * S);
  assert.equal(rightIds.length, 2);
  assert.ok(coherent(project), 'every mapped record names its own event\'s effect');
  const ids = eventsOf(project).flatMap((e) => (e.effects ?? []).map((fx) => fx.id));
  assert.equal(new Set(ids).size, ids.length, 'no effect id is shared between events');
  const cur = currentCompatibility(project)!;
  assert.equal(cur.effects.removed, 0, 'nothing reads as removed by the user');
  assert.equal(cur.effects.carried, 4, 'Invert and Distortion carried on both halves');
  assert.equal(cur.effects.kept, 2);
  // Re-evaluate finds nothing to re-add (the halves' effects are not "removed").
  assert.equal(reevaluateNative(project).added.size, 0);
});

test('paste and Paste Repeat: copies are independent and coherent; deleting the original keeps them carried', () => {
  const { p, v, a } = imported();
  const clip = copyEvents(p, [v.id, a.id])!;
  let q = pasteCopies(p, clip, [12 * S]).project;
  q = pasteRepeat(q, clip, 30 * S, 3, 11 * S).project;
  assert.ok(coherent(q));
  const ids = eventsOf(q).flatMap((e) => (e.effects ?? []).map((fx) => fx.id));
  assert.equal(new Set(ids).size, ids.length);
  const after = deleteEvents(q, [v.id, a.id]);
  const cur = currentCompatibility(after)!;
  assert.equal(cur.effects.removed, 0);
  assert.equal(cur.effects.carried, 8, 'four copies × (Invert, Distortion)');
});

test('audio halves with their own instances still form one Audio Event FX unit (a split changes nothing heard)', () => {
  const { p, a } = imported();
  assert.ok(unitOf(p, p.tracks.find((t) => t.type === 'audio')!, a));
  const { project } = splitEvents(p, null, 4 * S);
  const track = project.tracks.find((t) => t.type === 'audio')!;
  const [l, r] = track.events as AudioEvent[];
  assert.notEqual(l.effects![0].id, r.effects![0].id);
  const ul = unitOf(project, track, l)!;
  const ur = unitOf(project, track, r)!;
  assert.equal(ul, ur, 'one unit');
  assert.equal(ul.members.length, 2);
});

test('carried findings: exact when every place was recorded, as imported or a range when sampled', () => {
  const places = (n: number) => Array.from({ length: n }, (_, i) => ({ event: `e${i}` }));
  const alive = (ids: string[]) => new Map(ids.map((id) => [id, { track: 0, event: id }]));
  const tracks = new Map<string, number>();
  const all: OriginalFinding = { code: 'x', status: 'implemented', area: 'processing', title: 'All', count: 3, places: places(3) };
  assert.equal(carriedFinding(all, alive(['e0', 'e1', 'e2']), tracks)!.count, 3);
  assert.equal(carriedFinding(all, alive(['e1']), tracks)!.count, 1, 'exact: how many remain');
  assert.equal(carriedFinding(all, alive([]), tracks), null, 'gone');
  const sampled: OriginalFinding = { code: 'y', status: 'implemented', area: 'processing', title: 'Sampled', count: 500, places: places(8) };
  const untouched = carriedFinding(sampled, alive(places(8).map((x) => x.event)), tracks)!;
  assert.equal(untouched.basis, 'imported');
  assert.equal(untouched.count, 500);
  assert.equal(countText(untouched), '500×*');
  const some = carriedFinding(sampled, alive(['e0', 'e1', 'e2']), tracks)!;
  assert.deepEqual([some.basis, some.count, some.known], ['at-most', 495, 3]);
  assert.equal(countText(some), '3–495×');
  const none = carriedFinding(sampled, alive([]), tracks)!;
  assert.ok(none, 'recorded places all gone, but unrecorded ones may remain: still listed');
  assert.deepEqual([none.basis, none.count, none.known], ['at-most', 492, 0]);
  assert.equal(countText(none), '≤492×');
  const project: OriginalFinding = { code: 'z', status: 'implemented', area: 'structure', title: 'Project', count: 1 };
  assert.equal(carriedFinding(project, alive([]), tracks)!.basis, undefined);
});
