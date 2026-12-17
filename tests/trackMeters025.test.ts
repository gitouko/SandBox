/**
 * Audio track meters (0.2.5): the levels the mixer measures are what each track sends to the
 * Master Bus — after its Track FX, volume, mute and pan —, silent for muted and not-soloed
 * tracks, at the time they are heard even where the Master FX are mixed ahead; and measuring
 * changes no sample.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAudioEffect } from '../src/core/audioEffects.ts';
import { addAsset, addTrack, insertMedia, setMaster, setMasterEffects, setTrack } from '../src/core/edit.ts';
import { createProject, type Project } from '../src/core/model.ts';
import { mixInto, newMeter } from '../src/audio/mixer.ts';
import { asset, S } from './helpers.ts';
import { SR, maxDiff, pcmOf } from './audio024.ts';

/** Two audio tracks: a 0.5 tone on the first from 0 s, a 0.25 tone on the second from 1 s. */
function two(): { p: Project; a: string; b: string } {
  let p = createProject();
  for (const id of ['a', 'b']) p = addAsset(p, asset(id, 'audio', 10, { video: undefined, audio: { sampleRate: SR, channels: 1, codec: 'pcm' } }));
  p = insertMedia(p, 'a', 0).project;
  const a = p.tracks.find((t) => t.type === 'audio')!.id;
  const made = addTrack(p, 'audio', p.tracks.length);
  p = insertMedia(made.project, 'b', S, null, made.trackId).project;
  return { p, a, b: made.trackId };
}
const pcm = pcmOf({ a: { seconds: 10, f: (i) => 0.5 * Math.sin(i * 0.1) }, b: { seconds: 10, f: (i) => 0.25 * Math.sin(i * 0.13) } });
function levels(p: Project, start: number, frames = 2048): Map<string, [number, number]> {
  const m = newMeter(true);
  mixInto(p, pcm, start, frames, new Float32Array(frames), new Float32Array(frames), null, null, m);
  return m.tracks!;
}
const near = (x: [number, number] | undefined, l: number, r: number, e = 0.004) => { const [a, b] = x ?? [0, 0]; return Math.abs(a - l) < e && Math.abs(b - r) < e; };

test('Track levels: each track\'s own peaks, after its effects, volume and pan', () => {
  const { p, a, b } = two();
  const at = 2 * SR;
  assert.ok(near(levels(p, at).get(a), 0.5, 0.5) && near(levels(p, at).get(b), 0.25, 0.25), JSON.stringify([...levels(p, at)]));
  assert.equal(levels(p, 0).get(b), undefined, 'nothing plays there yet');
  // Volume, then pan: hard left leaves the right silent.
  assert.ok(near(levels(setTrack(p, a, { volume: 0.5 }), at).get(a), 0.25, 0.25));
  assert.ok(near(levels(setTrack(p, a, { volume: 0.5, pan: -1 }), at).get(a), 0.25, 0));
  // Track FX before them: without memory, and in segments.
  assert.ok(near(levels(setTrack(p, a, { audioEffects: [createAudioEffect('gain', { gain: -20 })] }), at).get(a), 0.05, 0.05));
  assert.ok(near(levels(setTrack(p, a, { audioEffects: [createAudioEffect('simple-delay', { dry: -80, wet: 0, time: 0.5 })], volume: 0.5 }), at).get(a), 0.25, 0.25));
  // Over full scale is measured as it is: the mix holds it.
  assert.ok(near(levels(setTrack(p, a, { audioEffects: [createAudioEffect('gain', { gain: 12 })] }), at).get(a), 0.5 * 10 ** (12 / 20), 0.5 * 10 ** (12 / 20), 0.02));
});

test('Track levels: muted and not-soloed tracks show nothing', () => {
  const { p, a, b } = two();
  assert.equal(levels(setTrack(p, a, { mute: true }), 2 * SR).get(a), undefined);
  const solo = levels(setTrack(p, a, { solo: true }), 2 * SR);
  assert.ok(near(solo.get(a), 0.5, 0.5));
  assert.equal(solo.get(b), undefined);
  // The master is after them: its faders and mute change no track's meter.
  assert.ok(near(levels(setMaster(p, { gain: [0.1, 0.1] }), 2 * SR).get(a), 0.5, 0.5));
  assert.ok(near(levels(setMaster(p, { mute: true }), 2 * SR).get(a), 0.5, 0.5));
});

test('Track levels where the Master FX are mixed ahead: those of the moment heard, also from a segment mixed before metering', () => {
  const { p, b } = two();
  const q = setMasterEffects(p, [createAudioEffect('reverb')]);
  // First without meters (a render, or meters hidden): the segment is kept without levels.
  mixInto(q, pcm, 0, 2048, new Float32Array(2048), new Float32Array(2048));
  // The second track starts at 1 s: before it, silence; after it, its level.
  const before = levels(q, SR - 4096).get(b) ?? [0, 0];
  assert.deepEqual([...before], [0, 0]);
  assert.ok(near(levels(q, SR + 4096).get(b), 0.25, 0.25));
  assert.ok(near(levels(q, SR + 4096).get(b), 0.25, 0.25), 'the same from the kept segment');
});

test('Measuring changes nothing that is heard', () => {
  const { p, a } = two();
  for (const q of [p, setTrack(p, a, { pan: 0.3, volume: 0.7 }), setMasterEffects(setTrack(p, a, { audioEffects: [createAudioEffect('chorus')] }), [createAudioEffect('simple-delay')])]) {
    const mix = (meter: boolean) => { const l = new Float32Array(8192); const r = new Float32Array(8192); mixInto(structuredClone(q), pcm, SR, 8192, l, r, null, null, newMeter(meter)); return [l, r]; };
    const [l0, r0] = mix(false);
    const [l1, r1] = mix(true);
    assert.ok(maxDiff(l0, l1) < 1e-7 && maxDiff(r0, r1) < 1e-7);
  }
});
