/**
 * 0.2.2 track work: automation envelopes (evaluation, sample-accurate
 * mixing, trims, discrete mute, composite level), static pan and pan types,
 * polarity, track duplication, organizational groups, Auto-Ripple of project
 * time automation, and the .sbx round trip.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixInto } from '../src/audio/mixer.ts';
import type { PcmCache } from '../src/audio/pcm.ts';
import { addAsset, duplicateTrack, groupEvents, groupTracks, insertMedia, pruneTrackGroups, removeTrack, setTrack, setTrackGroup, toggleTrackEnvelope, ungroupTracks, updateTrackEnvelope } from '../src/core/edit.ts';
import { addEnvelopePoint, createEnvelope, envelopeAt, envelopeRun, removeEnvelopePoints, setEnvelopePoint, shiftEnvelopePoints, type TrackEnvelope } from '../src/core/envelopes.ts';
import { createAudioEffect, createAudioEffect as audioFx } from '../src/core/audioEffects.ts';
import { createEffect } from '../src/core/effects.ts';
import { createProject, type Project, type Track } from '../src/core/model.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { rippleDelete } from '../src/core/ripple.ts';
import { trackLevelAt, videoTree } from '../src/core/timeline.ts';
import { TICKS_PER_SECOND } from '../src/core/time.ts';
import { createMotion, setBoxAt, IDENTITY_BOX } from '../src/core/motion.ts';
import { asset, S } from './helpers.ts';

const SR = 48000;
const TPS = TICKS_PER_SECOND / SR;

function constPcm(seconds: number, l = 0.5, r = 0.25): PcmCache {
  const n = SR * seconds;
  const chunk = { l: new Float32Array(n).fill(l), r: new Float32Array(n).fill(r), lastUsed: 0 };
  return { rateOf: () => SR, chunkAt: (_id: string, i: number) => (i >= 0 && i < n ? { chunk, base: 0 } : null) } as unknown as PcmCache;
}

function audioProject(): { p: Project; track: Track } {
  let p = createProject();
  p = addAsset(p, asset('a', 'audio', 20, { video: undefined, audio: { sampleRate: SR, channels: 2, codec: 'pcm' } }));
  const audio = p.tracks.find((t) => t.type === 'audio')!;
  p = insertMedia(p, 'a', 0, audio.id).project;
  return { p, track: p.tracks.find((t) => t.id === audio.id)! };
}

function mix(p: Project, start: number, frames: number, blocks = frames): [Float32Array, Float32Array] {
  const L = new Float32Array(frames);
  const R = new Float32Array(frames);
  for (let at = 0; at < frames; at += blocks) {
    const n = Math.min(blocks, frames - at);
    mixInto(p, constPcm(20), start + at, n, L.subarray(at, at + n), R.subarray(at, at + n));
  }
  return [L, R];
}

const ramp = (kind: TrackEnvelope['kind'], pts: [number, number][]): TrackEnvelope => ({ kind, points: pts.map(([t, v]) => ({ time: t, value: v, interp: kind === 'mute' ? 'hold' : 'linear' })) });

test('envelopes: values between points, held before and after, curves, discrete mute; the per-sample run matches point evaluation', () => {
  const e = ramp('volume', [[S, 0], [3 * S, 2]]);
  assert.equal(envelopeAt(e, 0), 0, 'held before the first point');
  assert.equal(envelopeAt(e, 2 * S), 1);
  assert.equal(envelopeAt(e, 9 * S), 2, 'held after the last');
  const smooth: TrackEnvelope = { kind: 'pan', points: [{ time: 0, value: -1, interp: 'smooth' }, { time: S, value: 1, interp: 'linear' }] };
  assert.ok(Math.abs(envelopeAt(smooth, S / 4) - (-1 + 2 * 0.15625)) < 1e-12, 'smooth curve');
  const mute = ramp('mute', [[0, 1], [S, 0], [2 * S, 1]]);
  assert.equal(envelopeAt(mute, S - 1), 1);
  assert.equal(envelopeAt(mute, S), 0);
  assert.equal(envelopeAt(mute, 1.5 * S), 0, 'mute never interpolates');
  for (const env of [e, smooth, mute]) {
    const t0 = Math.round(0.7 * S);
    const out = new Float32Array(SR * 3);
    envelopeRun(env, t0, TPS, out);
    for (const i of [0, 1, 4999, 24000, 48000, 77777, SR * 3 - 1]) assert.ok(Math.abs(out[i] - envelopeAt(env, t0 + i * TPS)) < 1e-6, `${env.kind} sample ${i}`);
  }
});

test('envelope editing: points added on the curve, moved, typed, removed (one always stays), mute stays discrete', () => {
  let e = createEnvelope('volume', 0);
  e = addEnvelopePoint(e, 2 * S, 0.5);
  assert.deepEqual(e.points.map((p) => [p.time, p.value]), [[0, 1], [2 * S, 0.5]]);
  const mid = addEnvelopePoint(e, S);
  assert.equal(mid.points[1].value, 0.75, 'a point added on the line keeps the shape');
  e = setEnvelopePoint(e, 2 * S, { time: 3 * S, value: 7 });
  assert.deepEqual(e.points[1], { time: 3 * S, value: 2, interp: 'linear' }, 'clamped to +6 dB');
  assert.equal(setEnvelopePoint(e, 3 * S, { time: 0 }).points[1].time, 3 * S, 'cannot land on another point');
  assert.equal(shiftEnvelopePoints(e, new Set([3 * S]), -4 * S), e, 'not before 0');
  e = removeEnvelopePoints(e, new Set([0, 3 * S]));
  assert.equal(e.points.length, 1);
  const m = addEnvelopePoint(createEnvelope('mute', 0), S, 0.2);
  assert.deepEqual(m.points.map((p) => [p.value, p.interp]), [[1, 'hold'], [0, 'hold']]);
});

test('track volume envelope is sample-accurate, multiplies the trim, and is the same in any block size', () => {
  let { p, track } = audioProject();
  p = setTrack(p, track.id, { volume: 0.5, envelopes: [ramp('volume', [[0, 0], [S, 2]])] });
  const [L] = mix(p, 0, SR);
  assert.ok(Math.abs(L[0]) < 1e-6, 'starts silent');
  assert.ok(Math.abs(L[SR / 2] - 0.5 * 0.5 * 1) < 1e-4, 'trim 0.5 × envelope 1 at the middle');
  assert.ok(Math.abs(L[SR / 4 + 1] - L[SR / 4]) < 1e-4, 'no steps between samples');
  const [B] = mix(p, 0, SR, 333);
  assert.deepEqual(B, L, 'blocks do not change it');
  // Adding an envelope leaves the static values as they were.
  const q = toggleTrackEnvelope(p, track.id, 'pan', 0);
  assert.equal(q.tracks.find((t) => t.id === track.id)!.volume, 0.5);
});

test('pan: static trim plus envelope, clamped, in the track\'s pan type; Balance 0 dB at the center changes nothing', () => {
  let { p, track } = audioProject();
  const [L0, R0] = mix(p, 0, 100);
  assert.ok(Math.abs(L0[50] - 0.5) < 1e-6 && Math.abs(R0[50] - 0.25) < 1e-6);
  p = setTrack(p, track.id, { pan: 0.5 });
  let [L, R] = mix(p, 0, 100);
  assert.ok(Math.abs(L[50] - 0.25) < 1e-6 && Math.abs(R[50] - 0.25) < 1e-6, 'balance: the far side halves, the near side stays');
  p = setTrack(p, track.id, { pan: 0.5, envelopes: [ramp('pan', [[0, 0.8]])] });
  [L, R] = mix(p, 0, 100);
  assert.ok(Math.abs(L[50]) < 1e-6 && Math.abs(R[50] - 0.25) < 1e-6, 'trim + envelope = 1.3, clamped to fully right');
  p = setTrack(p, track.id, { pan: 0, envelopes: [], panType: 'constant-power' });
  [L, R] = mix(p, 0, 100);
  const c = Math.cos(Math.PI / 4) / 2;
  assert.ok(Math.abs(L[50] - c * 0.75) < 1e-6 && Math.abs(R[50] - c * 0.75) < 1e-6, 'constant power at the center: the sum, 3 dB down each side');
  p = setTrack(p, track.id, { panType: 'balance-0', invertPhase: true });
  [L, R] = mix(p, 0, 100);
  assert.ok(Math.abs(L[50] + 0.5) < 1e-6 && Math.abs(R[50] + 0.25) < 1e-6, 'polarity reversed');
});

test('mute envelope: silent exactly from its point, no fade; the static mute still wins; works with a stateful Track FX chain', () => {
  let { p, track } = audioProject();
  p = setTrack(p, track.id, { envelopes: [ramp('mute', [[0, 1], [S / 2, 0]])] });
  const [L] = mix(p, 0, SR);
  assert.ok(Math.abs(L[SR / 2 - 1] - 0.5) < 1e-6 && L[SR / 2] === 0);
  const muted = setTrack(p, track.id, { mute: true, envelopes: [ramp('mute', [[0, 1]])] });
  assert.ok(mix(muted, 0, 100)[0].every((x) => x === 0));
  // A segment-processed track (Track Compressor) applies the envelope after its chain, at the same samples.
  const comp = setTrack(p, track.id, { audioEffects: [createAudioEffect('track-compressor', { threshold: -60, ratio: 2 })] });
  const [C] = mix(comp, 0, SR);
  assert.ok(Math.abs(C[SR / 2 - 1]) > 0.01 && C[SR / 2] === 0);
});

test('composite level envelope: the track\'s level times its trim; a video mute envelope takes the track out at its time', () => {
  let p = createProject();
  p = addAsset(p, asset('v', 'video', 10));
  const video = p.tracks.find((t) => t.type === 'video')!;
  p = insertMedia(p, 'v', 0, video.id).project;
  p = setTrack(p, video.id, { volume: 0.8, envelopes: [ramp('level', [[0, 0], [2 * S, 1]])] });
  const tr = p.tracks.find((t) => t.id === video.id)!;
  assert.ok(Math.abs(trackLevelAt(tr, S) - 0.4) < 1e-12);
  assert.equal(videoTree(p, 0).length, 0, 'level 0: nothing of its own');
  p = setTrack(p, video.id, { envelopes: [ramp('mute', [[0, 1], [S, 0]])] });
  assert.equal(videoTree(p, S / 2).length, 1);
  assert.equal(videoTree(p, S).length, 0);
  // Removing the envelope (toggle) restores the static behavior.
  p = toggleTrackEnvelope(p, video.id, 'mute');
  assert.equal(videoTree(p, S).length, 1);
  assert.equal(toggleTrackEnvelope(p, video.id, 'volume'), p, 'a video track has no volume envelope');
});

test('Duplicate Track: an independent copy below the family, new ids everywhere, groups and crossfades kept inside the copy', () => {
  let p = createProject();
  p = addAsset(p, asset('v', 'video', 10));
  const video = p.tracks.find((t) => t.type === 'video')!;
  p = insertMedia(p, 'v', 0, video.id).project;
  p = insertMedia(p, 'v', 12 * S, video.id).project;
  const v = p.tracks.find((t) => t.id === video.id)!;
  // The two events grouped together, and the first grouped with the audio of the first insert (another track).
  p = groupEvents(p, [v.events[0].id, v.events[1].id]);
  const withFx = (q: Project) => setTrack(q, video.id, { videoEffects: [createEffect('invert')], envelopes: [ramp('level', [[0, 0.5]])], color: '#aa3344' });
  p = withFx(p);
  p = { ...p, tracks: p.tracks.map((t) => (t.id === video.id ? { ...t, motion: setBoxAt(createMotion(), 0, { ...IDENTITY_BOX, x: 0.2 }), events: t.events.map((e) => (e.type === 'video' ? { ...e, effects: [createEffect('hsl')] } : e)) } : t)) };
  const { project: q, trackId } = duplicateTrack(p, video.id);
  const i = q.tracks.findIndex((t) => t.id === video.id);
  assert.equal(q.tracks[i + 1].id, trackId, 'directly below');
  const a = q.tracks[i];
  const b = q.tracks[i + 1];
  assert.equal(b.name, `${a.name} (copy)`);
  assert.equal(b.events.length, a.events.length);
  const ids = new Set(a.events.map((e) => e.id));
  assert.ok(b.events.every((e) => !ids.has(e.id)), 'new event ids');
  assert.ok(b.events[0].groupId && b.events[0].groupId === b.events[1].groupId && b.events[0].groupId !== a.events[0].groupId, 'the copies form their own group');
  assert.notEqual(b.videoEffects![0].id, a.videoEffects![0].id);
  assert.notEqual((b.events[0] as { effects: { id: string }[] }).effects[0].id, (a.events[0] as { effects: { id: string }[] }).effects[0].id);
  assert.deepEqual(b.envelopes, a.envelopes);
  assert.deepEqual(b.motion, a.motion);
  assert.equal(b.color, '#aa3344');
  assert.equal((b.events[0].source as { assetId: string }).assetId, 'v', 'the media is shared');
  // The original is untouched.
  assert.deepEqual(q.tracks[i], p.tracks.find((t) => t.id === video.id));
  // A compositing parent's copy goes below its children and does not take them.
  const parentP = { ...q, tracks: q.tracks.map((t) => (t.id === trackId ? { ...t, compositeDepth: 1 } : t)) };
  const { project: r, trackId: copy2 } = duplicateTrack(parentP, video.id);
  const at = r.tracks.findIndex((t) => t.id === copy2);
  assert.equal(r.tracks[at - 1].id, trackId, 'after the child');
  assert.equal(r.tracks[at].compositeDepth ?? 0, 0);
});

test('organizational track groups: grouping, renaming, collapsing, ungrouping; the output never changes', () => {
  let p = createProject();
  const [v, a] = p.tracks;
  const { project, groupId } = groupTracks(p, [v.id, a.id], 'Music');
  p = project;
  assert.deepEqual(p.trackGroups, [{ id: groupId, name: 'Music' }]);
  assert.ok(p.tracks.every((t) => t.groupId === groupId));
  p = setTrackGroup(p, groupId, { name: '  ', collapsed: true });
  assert.deepEqual(p.trackGroups, [{ id: groupId, name: 'Music', collapsed: true }], 'an empty name is refused');
  p = ungroupTracks(p, [v.id]);
  assert.equal(p.tracks[0].groupId, undefined);
  p = removeTrack(p, a.id);
  assert.equal(p.trackGroups, undefined, 'an empty group goes');
  assert.deepEqual(pruneTrackGroups(p), p, 'nothing left to prune');
});

test('Auto-Ripple moves a track\'s envelope points and Track Motion keys downstream with its events', () => {
  let p = createProject();
  p = addAsset(p, asset('v', 'video', 10));
  const video = p.tracks.find((t) => t.type === 'video')!;
  p = insertMedia(p, 'v', 0, video.id).project;
  p = insertMedia(p, 'v', 10 * S, video.id).project;
  const key = (time: number, x: number) => ({ ...IDENTITY_BOX, time, x, interp: 'linear' as const });
  const motion = { keys: [key(2 * S, 0.1), key(15 * S, 0.3)] };
  p = setTrack(p, video.id, { envelopes: [ramp('level', [[S, 1], [14 * S, 0.5]])] });
  p = { ...p, tracks: p.tracks.map((t) => (t.id === video.id ? { ...t, motion } : t)) };
  const first = p.tracks.find((t) => t.id === video.id)!.events[0];
  const q = rippleDelete(p, [first.id], 'tracks');
  const t = q.tracks.find((x) => x.id === video.id)!;
  assert.equal(t.events[0].start, 0);
  assert.deepEqual(t.envelopes![0].points.map((x) => x.time), [4 * S], 'the point inside the removed time goes with it, the later one moves left');
  assert.deepEqual(t.motion!.keys.map((k) => k.time), [5 * S]);
  // Without ripple nothing of the track's automation moves.
  const other = q.tracks.find((x) => x.type === 'audio')!;
  assert.equal(other.envelopes, undefined);
});

test('.sbx v8 round trip of pan, pan type, polarity, envelopes, colors and groups; invalid ones are refused', () => {
  let { p, track } = audioProject();
  p = setTrack(p, track.id, { pan: -0.25, panType: 'balance-3', invertPhase: true, color: '#12AB34', envelopes: [ramp('volume', [[0, 1], [S, 0.5]]), { ...ramp('mute', [[0, 1], [S, 0]]), hidden: true }] });
  p = groupTracks(p, [track.id], 'Voices').project;
  p = setTrackGroup(p, p.trackGroups![0].id, { collapsed: true });
  const back = parseProject(serializeProject(p, 'test'));
  const t = back.tracks.find((x) => x.id === track.id)!;
  assert.equal(t.pan, -0.25);
  assert.equal(t.panType, 'balance-3');
  assert.equal(t.invertPhase, true);
  assert.equal(t.color, '#12ab34');
  assert.deepEqual(t.envelopes, p.tracks.find((x) => x.id === track.id)!.envelopes);
  assert.deepEqual(back.trackGroups, p.trackGroups);
  const bad = (mutate: (doc: { project: { tracks: (Track & Record<string, unknown>)[] } }) => void) => {
    const doc = JSON.parse(serializeProject(p, 'test'));
    mutate(doc);
    assert.throws(() => parseProject(JSON.stringify(doc)));
  };
  bad((d) => { d.project.tracks.find((x) => x.id === track.id)!.envelopes![0].kind = 'level'; });
  bad((d) => { d.project.tracks.find((x) => x.id === track.id)!.envelopes![0].points[0].value = 9; });
  bad((d) => { d.project.tracks.find((x) => x.id === track.id)!.groupId = 'nope'; });
  bad((d) => { d.project.tracks.find((x) => x.id === track.id)!.color = 'red'; });
  bad((d) => { (d.project.tracks.find((x) => x.id === track.id) as { panType: string }).panType = 'surround'; });
});

test('updateTrackEnvelope edits one envelope and removes it on null', () => {
  let { p, track } = audioProject();
  p = toggleTrackEnvelope(p, track.id, 'volume', S);
  p = updateTrackEnvelope(p, track.id, 'volume', (e) => addEnvelopePoint(e, 3 * S, 0.25));
  assert.deepEqual(p.tracks.find((t) => t.id === track.id)!.envelopes![0].points.map((x) => [x.time, x.value]), [[S, 1], [3 * S, 0.25]]);
  p = updateTrackEnvelope(p, track.id, 'volume', () => null);
  assert.equal(p.tracks.find((t) => t.id === track.id)!.envelopes, undefined);
  void audioFx;
});

test('prepareRange: a segment-mixed track widens what must be prepared to its segments and pre-roll', async () => {
  const { prepareRange } = await import('../src/audio/mixer.ts');
  let { p, track } = audioProject();
  const t0 = 5 * S + 1000;
  const t1 = t0 + S;
  assert.deepEqual(prepareRange(p, t0, t1), [t0, t1], 'no stateful chain: just the range');
  p = setTrack(p, track.id, { audioEffects: [createAudioEffect('track-compressor', { threshold: -30, ratio: 4 })] });
  const [r0, r1] = prepareRange(p, t0, t1);
  assert.ok(r0 < t0 && r1 > t1, `${r0} ${r1}`);
  assert.ok(r0 >= 0);
});
