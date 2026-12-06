/**
 * 0.1.5: a split anywhere (inside crossfades, entrance and exit fades, audio
 * fades, any number of times) changes nothing in what is seen or heard; the
 * halves stay joined until they are separated, and saving keeps the chains.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertMedia, moveEvents, setAudioFade, setCrossfade, setFade, setOverlap, setTransition, splitEvents, trimEvents } from '../src/core/edit.ts';
import type { AudioEvent, Project, VideoEvent } from '../src/core/model.ts';
import { audioFadeGain, audioParts, chainOf, crossfadePartner, eventFades, videoFades, videoLayers } from '../src/core/timeline.ts';
import { createTransition } from '../src/core/transitions.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { S, sampleProject } from './helpers.ts';

/** A [0,10) and B [8,18) crossfading over [8,10) (picture: clock wipe), B with a 3 s exit fade (iris); audio fades on both. */
function scene(): Project {
  let { project: p } = insertMedia(sampleProject(), 'av', 0);
  ({ project: p } = insertMedia(p, 'av', 8 * S));
  const v = p.tracks[0].events as VideoEvent[];
  p = setTransition(p, v[1].id, 'in', createTransition('clock-wipe'));
  p = setFade(p, v[1].id, 'out', 3 * S);
  p = setTransition(p, v[1].id, 'out', createTransition('iris'));
  p = setFade(p, v[0].id, 'in', 1.5 * S);
  const a = p.tracks.find((t) => t.type === 'audio')!.events;
  p = setAudioFade(p, [a[0].id], 'in', 2 * S, 'fast');
  p = setAudioFade(p, [a[1].id], 'out', 4 * S, 'smooth');
  return p;
}

const look = (q: Project, t: number) => videoLayers(q, Math.round(t * S)).map((x) => x.layers.map((l) => [(l.event.source as { assetId: string }).assetId, l.event.offset + Math.round(t * S) - l.event.start, l.mode, +l.weight.toFixed(12), l.steps?.map((st) => [st.spec.kind, +st.p.toFixed(12), st.exit])]));
const sound = (q: Project, t: number) => {
  const at = Math.round(t * S);
  return audioParts(q, at, at + 1)
    .filter(({ event: e }) => e.start <= at && at < e.start + e.length)
    .map(({ event: e, fades }) => [e.offset + at - e.start, +audioFadeGain(e as AudioEvent, fades, at).toFixed(12)])
    .sort((x, y) => x[0] - y[0] || x[1] - y[1]);
};
const times = Array.from({ length: 191 }, (_, i) => i * 0.1 + 0.003);

function same(p: Project, q: Project, what: string): void {
  for (const t of times) {
    assert.deepEqual(look(q, t), look(p, t), `${what}: picture at ${t.toFixed(3)} s`);
    assert.deepEqual(sound(q, t), sound(p, t), `${what}: sound at ${t.toFixed(3)} s`);
  }
}

test('a split anywhere in either event changes neither picture nor sound', () => {
  const p = scene();
  const v = p.tracks[0].events;
  for (const [name, id] of [['A', v[0].id], ['B', v[1].id]] as const) {
    for (const at of [0.7, 1, 1.5, 3, 8, 8.4, 9, 9.99, 10, 12, 15, 15.5, 16.2, 17.9]) {
      const r = splitEvents(p, [id], at * S);
      if (!r.rightIds.length) continue;
      same(p, r.project, `${name} split at ${at} s`);
    }
  }
});

test('many splits (both tracks, all events, chains of several halves) change nothing, and survive saving', () => {
  const p = scene();
  let q = p;
  for (const at of [9.5, 1.2, 8.3, 16.7, 9.8, 12, 17.5]) q = splitEvents(q, null, at * S).project;
  assert.ok(q.tracks[0].events.length >= 12);
  same(p, q, 'seven splits');
  const reopened = parseProject(serializeProject(q, 'test'));
  same(p, reopened, 'seven splits, saved and reopened');
});

test('moving a half away ends the chain: each event then has its own edges', () => {
  const p = scene();
  const b = p.tracks[0].events[1];
  const r = splitEvents(p, [b.id], 9 * S);
  const right = r.rightIds[0];
  const track = () => (q: Project) => q.tracks[0];
  assert.ok(chainOf(track()(r.project), right));
  const moved = moveEvents(r.project, [right], 20 * S);
  assert.equal(chainOf(moved.tracks[0], right), null);
  // Its left half now sits inside A: it draws on top, no crossfade.
  assert.equal(eventFades(moved.tracks[0], b.id).fadeIn, 0);
  // Moving it back exactly joins them again: continuous as before.
  const back = moveEvents(moved, [right], -20 * S);
  same(p, back, 'moved away and back');
  // Trimming the right half's start separates them too.
  const trimmed = trimEvents(r.project, [right], 'start', S / 10);
  assert.equal(chainOf(trimmed.tracks[0], right), null);
});

test('fades and transitions at a cut inside a chain separate the halves there; chain ends edit the whole chain', () => {
  const p = scene();
  const b = p.tracks[0].events[1] as VideoEvent;
  const r = splitEvents(p, [b.id], 12 * S);
  const right = r.rightIds[0];
  // A fade-in set on the right half (at the cut) separates the halves.
  const faded = setFade(r.project, right, 'in', S);
  assert.equal(chainOf(faded.tracks[0], right), null);
  assert.equal((faded.tracks[0].events.find((e) => e.id === right) as VideoEvent).fadeIn, S);
  // A transition style set on either half goes to the chain's edge: the first member's fade-in.
  const styled = setTransition(r.project, right, 'in', createTransition('push'));
  assert.equal((styled.tracks[0].events.find((e) => e.id === b.id) as VideoEvent).transition?.kind, 'push');
  assert.ok(chainOf(styled.tracks[0], right));
  // The exit fade of the chain's last member may cover the whole chain.
  const long = setFade(r.project, right, 'out', 99 * S);
  assert.equal((long.tracks[0].events.find((e) => e.id === right) as VideoEvent).fadeOut, 10 * S);
  // Audio: the chain's fade-in handle edits the first member, limited to the chain.
  const au = r.project.tracks.find((t) => t.type === 'audio')!;
  const firstAudio = au.events.find((e) => e.start === 8 * S)!;
  const longIn = setAudioFade(r.project, [firstAudio.id], 'in', 99 * S);
  assert.equal(longIn.tracks.find((t) => t.type === 'audio')!.events.find((e) => e.id === firstAudio.id)!.fadeIn, 10 * S);
});

test('a crossfade between chains: its partner, typed durations and removing it', () => {
  const p = scene();
  const [a, b] = p.tracks[0].events;
  // Split both events inside the overlap.
  let q = splitEvents(p, [a.id], 9.5 * S).project;
  q = splitEvents(q, [b.id], 8.5 * S).project;
  const track = q.tracks[0];
  const pr = crossfadePartner(track, b.id);
  assert.ok(pr);
  assert.equal(pr.len, 2 * S);
  assert.equal(chainOf(track, pr.id)?.first.id, a.id, 'the partner is A\'s chain (its last member)');
  // A typed duration (1.5 s; the media has no frames to lengthen it) changes the overlap between
  // the chains, centered, keeping both chains.
  const r = setOverlap(q, pr.id, b.id, 1.5 * S);
  assert.equal(r.length, 1.5 * S);
  assert.equal(crossfadePartner(r.project.tracks[0], b.id)?.len, 1.5 * S);
  assert.ok(chainOf(r.project.tracks[0], b.id) && chainOf(r.project.tracks[0], a.id));
  const f = videoFades(r.project.tracks[0], r.project.tracks[0].events.find((e) => e.id === b.id) as VideoEvent);
  assert.equal(f.fadeIn, 1.5 * S);
  // Removing the crossfade removes the relationship from every member of both chains.
  const cut = setCrossfade(q, pr.id, b.id, false);
  assert.equal(crossfadePartner(cut.tracks[0], b.id), null);
  assert.ok(cut.tracks[0].events.every((e) => !e.crossfadeFrom?.some((x) => chainOf(cut.tracks[0], x)?.first.id === a.id || x === a.id)));
});

test('older projects have no chains: their adjacent halves keep the 0.1.4 behaviour', () => {
  const p = scene();
  const r = splitEvents(p, [p.tracks[0].events[1].id], 9 * S);
  const text = serializeProject(r.project, 'test').replace(/"continues":true,?/g, '').replace(/,(\s*[}\]])/g, '$1');
  const doc = JSON.parse(text);
  doc.version = 4;
  const old = parseProject(JSON.stringify(doc));
  assert.ok(old.tracks.every((t) => t.events.every((e) => !e.continues)));
  assert.notDeepEqual(look(old, 8.5), look(p, 8.5), 'without a chain the contained half draws on top, as 0.1.4 rendered it');
});
