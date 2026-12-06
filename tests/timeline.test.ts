import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertMedia, moveEvents, setTrack, splitEvents, trimEvents } from '../src/core/edit.ts';
import type { Project, TimelineEvent, Track } from '../src/core/model.ts';
import { activeEvents, audioParts, chainOf, crossfadeGain, eventFades, eventsInRange, videoLayers } from '../src/core/timeline.ts';
import { S, events, sampleProject } from './helpers.ts';

function twoClips(gap: number): Project {
  let { project } = insertMedia(sampleProject(), 'av', 0);
  ({ project } = insertMedia(project, 'av', 10 * S + gap));
  return project;
}

test('partial overlap creates a crossfade equal to the overlap', () => {
  const p = twoClips(-2 * S);
  const track = p.tracks[0];
  const [a, b] = track.events;
  assert.deepEqual(eventFades(track, a.id), { fadeIn: 0, fadeOut: 2 * S });
  assert.deepEqual(eventFades(track, b.id), { fadeIn: 2 * S, fadeOut: 0 });
  const layers = videoLayers(p, 9 * S)[0].layers;
  assert.deepEqual(layers.map((l) => [l.event.id, l.mode, l.weight]), [[a.id, 'over', 1], [b.id, 'dissolve', 0.5]]);
});

test('removing the overlap removes the crossfade', () => {
  const p = twoClips(-2 * S);
  const b = p.tracks[0].events[1];
  const moved = moveEvents(p, [b.id], 2 * S);
  for (const e of moved.tracks[0].events) assert.deepEqual(eventFades(moved.tracks[0], e.id), { fadeIn: 0, fadeOut: 0 });
});

test('trimming changes the crossfade length with the overlap', () => {
  const p = twoClips(-2 * S);
  const [a, b] = p.tracks[0].events;
  const t = trimEvents(p, [a.id], 'end', -1 * S);
  assert.equal(eventFades(t.tracks[0], b.id).fadeIn, 1 * S);
});

test('equal-power audio gains keep constant power through the crossfade', () => {
  const p = twoClips(-2 * S);
  const parts = audioParts(p, 8 * S, 10 * S);
  assert.equal(parts.length, 2);
  for (const t of [8 * S, 8.5 * S, 9 * S, 9.9 * S]) {
    const [ga, gb] = parts.map((x) => crossfadeGain(x.event, x.fades, t));
    assert.ok(Math.abs(ga * ga + gb * gb - 1) < 1e-12);
  }
  const [ga, gb] = parts.map((x) => crossfadeGain(x.event, x.fades, 9 * S));
  assert.ok(Math.abs(ga - Math.SQRT1_2) < 1e-12 && Math.abs(gb - Math.SQRT1_2) < 1e-12);
});

test('contained and same-start events stack instead of crossfading', () => {
  let { project } = insertMedia(sampleProject(), 'av', 0);
  ({ project } = insertMedia(project, 'img', 2 * S));
  ({ project } = insertMedia(project, 'av', 0));
  const track = project.tracks[0];
  for (const e of track.events) assert.deepEqual(eventFades(track, e.id), { fadeIn: 0, fadeOut: 0 });
  const layers = videoLayers(project, 3 * S)[0].layers;
  assert.ok(layers.every((l) => l.mode === 'over'));
  assert.equal(layers.length, 3);
  assert.equal(layers.at(-1)!.event.start, 2 * S, 'the later start draws on top');
});

const off = (p: Project): Project => ({ ...p, settings: { ...p.settings, autoCrossfade: false } });
const on = (p: Project): Project => ({ ...p, settings: { ...p.settings, autoCrossfade: true } });

test('overlaps created with automatic crossfades off stack deterministically', () => {
  let { project } = insertMedia(off(sampleProject()), 'av', 0);
  ({ project } = insertMedia(project, 'av', 8 * S));
  const layers = videoLayers(project, 9 * S)[0].layers;
  assert.deepEqual(layers.map((l) => [l.mode, l.weight]), [['over', 1], ['over', 1]]);
  assert.ok(audioParts(project, 9 * S, 9 * S + 1).every((x) => crossfadeGain(x.event, x.fades, 9 * S) === 1));
});

test('turning automatic crossfades off keeps established crossfades, also through trims and moves', () => {
  const p = off(twoClips(-2 * S));
  const [a, b] = p.tracks[0].events;
  assert.equal(eventFades(p.tracks[0], b.id).fadeIn, 2 * S, 'the toggle alone changes nothing');
  const trimmed = trimEvents(p, [a.id], 'end', -1 * S);
  assert.equal(eventFades(trimmed.tracks[0], b.id).fadeIn, 1 * S, 'an existing overlap keeps crossfading');
  const moved = moveEvents(p, [b.id], 1 * S);
  assert.equal(eventFades(moved.tracks[0], b.id).fadeIn, 1 * S);
});

test('a new overlap takes the setting at the moment it is created', () => {
  const apart = twoClips(2 * S);
  const [a, b] = apart.tracks[0].events;
  const stacked = moveEvents(off(apart), [b.id], -4 * S);
  assert.deepEqual(eventFades(stacked.tracks[0], b.id), { fadeIn: 0, fadeOut: 0 }, 'created with the setting off');
  assert.equal(eventFades(on(stacked).tracks[0], b.id).fadeIn, 0, 'turning it on later does not add a crossfade');
  const faded = moveEvents(on(apart), [b.id], -4 * S);
  assert.equal(eventFades(faded.tracks[0], b.id).fadeIn, 2 * S);
  // Separating the crossfaded pair and overlapping it again with the setting off: a new overlap.
  const apartAgain = moveEvents(off(faded), [b.id], 10 * S);
  const back = moveEvents(apartAgain, [b.id], -10 * S);
  assert.deepEqual(eventFades(back.tracks[0], b.id), { fadeIn: 0, fadeOut: 0 });
  assert.deepEqual(eventFades(back.tracks[0], a.id), { fadeIn: 0, fadeOut: 0 }, 'the stationary event follows the setting for the new overlap too');
  // Within one drag (one edit from the same base) an existing overlap stays an existing overlap.
  const dragged = moveEvents(off(faded), [b.id], 1 * S);
  assert.equal(eventFades(dragged.tracks[0], b.id).fadeIn, 1 * S);
});

test('splitting keeps the crossfade relationships on both halves', () => {
  const p = off(twoClips(-2 * S));
  const split = splitEvents(p, null, 12 * S).project;
  const b = split.tracks[0].events.find((e) => e.start === 8 * S)!;
  assert.equal(eventFades(split.tracks[0], b.id).fadeIn, 2 * S);
});

test('triple overlaps nest dissolves in start order', () => {
  let { project } = insertMedia(sampleProject(), 'av', 0);
  ({ project } = insertMedia(project, 'av', 6 * S));
  ({ project } = insertMedia(project, 'av', 8 * S));
  const layers = videoLayers(project, 9 * S)[0].layers;
  assert.deepEqual(layers.map((l) => l.mode), ['over', 'dissolve', 'dissolve']);
});

test('upper tracks draw over lower ones; mute and solo decide visibility', () => {
  let p = sampleProject();
  p = { ...p, tracks: [{ ...p.tracks[0], id: 'top' }, { ...p.tracks[0], id: 'bottom' }, p.tracks[1]] };
  ({ project: p } = insertMedia(p, 'img', 0, 'top'));
  ({ project: p } = insertMedia(p, 'img', 0, 'bottom'));
  assert.deepEqual(videoLayers(p, S).map((x) => x.track.id), ['bottom', 'top']);
  assert.deepEqual(videoLayers(setTrack(p, 'top', { mute: true }), S).map((x) => x.track.id), ['bottom']);
  assert.deepEqual(videoLayers(setTrack(p, 'bottom', { solo: true }), S).map((x) => x.track.id), ['bottom']);
});

/** Stacking order: by start, split-chain members at their chain's start (0.1.5), stable. */
function byStacking(track: Track, list: TimelineEvent[]): TimelineEvent[] {
  return list.map((e, i) => ({ e, i, k: chainOf(track, e.id)?.start ?? e.start })).sort((x, y) => x.k - y.k || x.i - y.i).map((x) => x.e);
}

test('active-event lookup matches a linear scan on a large track', () => {
  let { project } = insertMedia(sampleProject(), 'av', 0);
  for (let i = 0; i < 200; i++) project = splitEvents(project, null, (i + 1) * (S / 25)).project;
  ({ project } = insertMedia(project, 'img', S / 3));
  const track = project.tracks[0];
  for (const t of [0, S / 7, S / 3, 2 * S, 9.99 * S, 10 * S]) {
    const expected = byStacking(track, track.events.filter((e) => e.start <= t && t < e.start + e.length)).map((e) => e.id);
    assert.deepEqual(activeEvents(track, t).map((e) => e.id), expected);
  }
  assert.ok(events(project).length > 400);
});

test('range lookup matches a linear scan', () => {
  let { project } = insertMedia(sampleProject(), 'av', 0);
  for (let i = 0; i < 50; i++) project = splitEvents(project, null, (i + 1) * (S / 7)).project;
  ({ project } = insertMedia(project, 'img', S / 2));
  const track = project.tracks[0];
  for (const [a, b] of [[0, S / 10], [S / 3, 2 * S], [9 * S, 20 * S], [11 * S, 12 * S]]) {
    const expected = byStacking(track, track.events.filter((e) => e.start < b && e.start + e.length > a)).map((e) => e.id);
    assert.deepEqual(eventsInRange(track, a, b).map((e) => e.id), expected);
  }
});
