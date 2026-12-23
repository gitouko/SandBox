/**
 * 0.2.1 Audio Event FX: the new effects' processing (Distortion's level curves, ExpressFX
 * Distortion, Pitch Shift), the event chain in the mixer (order, before gain and fades), its
 * independence from block partition and position, split continuity, and the format.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAudioChain, createAudioEffect, type AudioEffect } from '../src/core/audioEffects.ts';
import { mixInto } from '../src/audio/mixer.ts';
import { EventFxCache, FX_SEGMENT, stagesOf } from '../src/audio/eventFx.ts';
import type { PcmCache } from '../src/audio/pcm.ts';
import { addAsset, insertMedia, moveEvents, setEventAudioEffects, setTrack, splitEvents } from '../src/core/edit.ts';
import { createProject, type AudioEvent, type Project } from '../src/core/model.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { TICKS_PER_SECOND } from '../src/core/time.ts';
import { asset, S } from './helpers.ts';

const SR = 48000;
const TPS = TICKS_PER_SECOND / SR;
const db = (x: number) => 20 * Math.log10(Math.abs(x));

function run(fx: AudioEffect[], input: number[]): number[] {
  const l = Float32Array.from(input);
  const r = Float32Array.from(input);
  applyAudioChain(fx, 0, l.length, TPS, l, r);
  return [...l];
}

test('Distortion: the diagonal changes nothing; a level curve maps input dB to output dB per half', () => {
  const xs = [0.5, -0.25, 0.1, -0.9, 0.001];
  const same = run([createAudioEffect('distortion')], xs);
  xs.forEach((x, i) => assert.ok(Math.abs(same[i] - x) < 1e-4, `diagonal at ${x}`));
  // 2:1 compression starting at −18 dB: −6 dB in → −12 dB out; −24 dB in is unchanged.
  const comp = createAudioEffect('distortion', { positive: [-84, -84, -18, -18, 0, -9], negative: [-84, -84, -18, -18, 0, -9] });
  const [a, b, c] = run([comp], [10 ** (-6 / 20), -(10 ** (-6 / 20)), 10 ** (-24 / 20)]);
  assert.ok(Math.abs(db(a) + 12) < 0.05 && a > 0);
  assert.ok(Math.abs(db(b) + 12) < 0.05 && b < 0, 'the negative half has its own curve, here the same');
  assert.ok(Math.abs(db(c) + 24) < 0.05);
  // Halves differ: only the negative half is gated.
  const gate = createAudioEffect('distortion', { negative: [-84, -84, -10, -84, 0, 0] });
  const [p, n] = run([gate], [0.1, -0.1]);
  assert.ok(Math.abs(p - 0.1) < 1e-4 && n === 0);
  // Dry and wet: −60 dB wet is none, 0 dB dry is the input.
  const dryOnly = run([createAudioEffect('distortion', { dry: 0, wet: -60, positive: [-84, -84, 0, -84] })], [0.3]);
  assert.ok(Math.abs(dryOnly[0] - 0.3) < 1e-6);
  // Slew limiting bounds how fast the wave may move.
  const slewed = run([createAudioEffect('distortion', { slew: true, slewAmount: 1 })], [0, 0.8, 0.8, 0.8]);
  assert.ok(slewed[1] < 0.01 && slewed[3] > slewed[1]);
});

test('ExpressFX Distortion: mix 0 is the input; distortion compresses peaks; hard clipping has a ceiling', () => {
  const xs = [0.05, 0.5, -0.9];
  const none = run([createAudioEffect('express-distortion', { mix: 0 })], xs);
  xs.forEach((x, i) => assert.ok(Math.abs(none[i] - x) < 1e-7));
  const full = run([createAudioEffect('express-distortion', { distortion: 1, slew: 0.5, mix: 1 })], [1, 0.5, 0.05]);
  assert.ok(Math.abs(full[0] - 1) < 1e-6, 'full scale stays full scale');
  assert.ok(full[1] > 0.95 && full[2] > 0.3, 'quieter parts are driven up toward full scale');
  const hard = run([createAudioEffect('express-distortion', { distortion: 0.5, slew: 1, hard: true, mix: 1 })], [0.9, -0.9, 0.01]);
  assert.equal(hard[0], 1);
  assert.equal(hard[1], -1);
  assert.ok(hard[2] > 0.01 && hard[2] < 1);
});

test('Pitch Shift stages: tape-like resampling or preserve duration; 0 changes nothing', () => {
  assert.deepEqual(stagesOf([createAudioEffect('pitch-shift-fx')]), []);
  const up = stagesOf([createAudioEffect('gain', { gain: -6 }), createAudioEffect('pitch-shift-fx', { semitones: 12 }), createAudioEffect('eq', { b1gain: 3 })]);
  assert.deepEqual(up.map((s) => s.kind), ['fx', 'resample', 'fx']);
  assert.ok(Math.abs((up[1] as { ratio: number }).ratio - 2) < 1e-12);
  const keep = stagesOf([createAudioEffect('pitch-shift-fx', { semitones: -3, cents: 50, preserve: true })]);
  assert.deepEqual(keep, [{ kind: 'preserve', cents: -250 }]);
});

/** A deterministic source: a 220 Hz tone with a slow swell, 20 s (made once). */
let shared: PcmCache | null = null;
const fakePcm = (): PcmCache => (shared ??= makePcm());
function makePcm(seconds = 20): PcmCache {
  const n = SR * seconds;
  const l = new Float32Array(n);
  for (let i = 0; i < n; i++) l[i] = 0.3 * Math.sin((2 * Math.PI * 220 * i) / SR) * (0.6 + 0.4 * Math.sin(i / 30000));
  const chunk = { l, r: l.map((x) => x * 0.8), lastUsed: 0 };
  return { rateOf: () => SR, load: async () => {}, chunkAt: (_id: string, i: number) => (i >= 0 && i < n ? { chunk, base: 0 } : null) } as unknown as PcmCache;
}

function project(effects: AudioEffect[], at = 1.25): Project {
  let p = createProject();
  p = addAsset(p, asset('a', 'audio', 20, { video: undefined, audio: { sampleRate: SR, channels: 2, codec: 'pcm' } }));
  p = { ...p, settings: { ...p.settings, sampleRate: SR } };
  p = insertMedia(p, 'a', at * S).project;
  const e = p.tracks.find((t) => t.type === 'audio')!.events[0];
  return setEventAudioEffects(p, e.id, effects);
}

function mix(p: Project, start: number, total: number, blocks: number[], fx: EventFxCache | null = null): Float32Array[] {
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  let at = 0;
  let k = 0;
  while (at < total) {
    const n = Math.min(total - at, blocks[k++ % blocks.length]);
    assert.equal(mixInto(p, fakePcm(), start + at, n, L.subarray(at, at + n), R.subarray(at, at + n), null, fx), false);
    at += n;
  }
  return [L, R];
}

const chainWithMemory = () => [
  createAudioEffect('gain', { gain: -3 }),
  createAudioEffect('distortion', { positive: [-84, -84, -30, -24, 0, -3], lowPass: true, lowFreq: 2500 }),
  createAudioEffect('eq', { b2gain: 6 }),
];

test('the event chain runs in order, before the event gain and fades', () => {
  const plain = project([]);
  const gained = project([createAudioEffect('gain', { gain: -6.0206 })]);
  const [a] = mix(plain, 0, SR * 3, [SR * 3]);
  const [b] = mix(gained, 0, SR * 3, [SR * 3]);
  for (const i of [SR * 1.5, SR * 2.2].map(Math.round)) assert.ok(Math.abs(b[i] - a[i] / 2) < 1e-5, `half at ${i}`);
  // Order matters: gain before or after distortion gives different results.
  const d = createAudioEffect('distortion', { positive: [-84, -84, -20, -20, 0, -14], negative: [-84, -84, -20, -20, 0, -14] });
  const g = createAudioEffect('gain', { gain: 12 });
  const [x] = mix(project([d, g]), 0, SR * 3, [SR * 3]);
  const [y] = mix(project([g, d]), 0, SR * 3, [SR * 3]);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff = Math.max(diff, Math.abs(x[i] - y[i]));
  assert.ok(diff > 0.01, 'reordering the chain changes the sound');
  // Bypassed effects change nothing.
  const [z] = mix(project([{ ...g, bypass: true }]), 0, SR * 3, [SR * 3]);
  assert.deepEqual(z, a);
});

test('Event FX output is independent of block partition, start point and the cache', () => {
  const p = project(chainWithMemory());
  const total = SR * 11;
  const whole = mix(p, 0, total, [total]);
  for (const blocks of [[128], [4096], [441, 1000, 77, 9000], [SR * FX_SEGMENT - 1, 3]]) assert.deepEqual(mix(project(chainWithMemory()), 0, total, blocks), whole, `blocks ${blocks.join(',')}`);
  const start = Math.round(SR * 6.37);
  assert.deepEqual(mix(p, start, SR * 3, [1024])[0], whole[0].subarray(start, start + SR * 3));
  assert.deepEqual(mix(p, 0, total, [5000], new EventFxCache()), whole);
});

test('splitting an event with Event FX changes nothing; moving it moves the same sound', () => {
  const p = project(chainWithMemory());
  const id = p.tracks.find((t) => t.type === 'audio')!.events[0].id;
  const total = SR * 12;
  const whole = mix(p, 0, total, [total]);
  const q = splitEvents(p, [id], 5.55 * S).project;
  const halves = q.tracks.find((t) => t.type === 'audio')!.events as AudioEvent[];
  assert.equal(halves.length, 2);
  assert.ok(halves.every((e) => e.effects?.length === 3), 'both halves keep the chain');
  assert.deepEqual(mix(q, 0, total, [5000]), whole);
  // Moved by exactly 0.5 s (24000 samples): the same samples, later.
  const moved = moveEvents(p, [id], 0.5 * S);
  const later = mix(moved, 0, total, [total]);
  const off = SR / 2;
  let worst = 0;
  for (let i = SR; i < total - off; i++) worst = Math.max(worst, Math.abs(later[0][i + off] - whole[0][i]));
  assert.ok(worst < 1e-6, `moved sound differs by ${worst}`);
});

test('Pitch Shift (tape): an octave up plays twice as fast within the event and ends early', () => {
  const plain = project([], 0);
  const up = project([createAudioEffect('pitch-shift-fx', { semitones: 12 })], 0);
  const total = SR * 20;
  const [a] = mix(plain, 0, total, [total]);
  const [b] = mix(up, 0, total, [total]);
  // Output at i reads input at 2i (the event starts at 0).
  for (const i of [1000, 12345, 300000]) assert.ok(Math.abs(b[i] - a[2 * i]) < 2e-3, `sample ${i}: ${b[i]} vs ${a[2 * i]}`);
  // The input ends with the event (20 s): from 10 s on, silence.
  assert.ok(b.subarray(SR * 10 + 64, total - 64).every((x) => Math.abs(x) < 1e-6));
});

test('Pitch Shift with Preserve duration is prepared ahead and plays silent until ready', async () => {
  const p = project([createAudioEffect('pitch-shift-fx', { semitones: 5, preserve: true })]);
  const l = new Float32Array(1000);
  const r = new Float32Array(1000);
  assert.equal(mixInto(p, fakePcm(), SR * 2, 1000, l, r, null, new EventFxCache()), true, 'not processed yet: missing');
  // A stand-in processor (the real one is the Signalsmith worker): transposition as a plain copy here.
  const fx = new EventFxCache(null, () => async (input, _rate, _cents, onPiece) => { onPiece(0, input.map((c) => c.slice())); });
  await fx.prepare(p, fakePcm(), null, SR * 2 * TPS, (SR * 2 + 1000) * TPS, true);
  assert.equal(mixInto(p, fakePcm(), SR * 2, 1000, l, r, null, fx), false);
  const [plain] = mix(project([]), SR * 2, 1000, [1000]);
  assert.ok(l.every((x, i) => Math.abs(x - plain[i]) < 1e-6), 'the stand-in leaves the sound as it was');
});

test('format 7 keeps Audio Event FX; Pitch Shift on a track needs format 16, and never runs on the master', () => {
  const p = project(chainWithMemory().concat(createAudioEffect('pitch-shift-fx', { semitones: -7 })));
  const back = parseProject(serializeProject(p, 'test'));
  const e = back.tracks.find((t) => t.type === 'audio')!.events[0] as AudioEvent;
  assert.deepEqual(e.effects?.map((f) => f.kind), ['gain', 'distortion', 'eq', 'pitch-shift-fx']);
  assert.deepEqual((e.effects?.[1].params as { positive?: number[] }).positive, [-84, -84, -30, -24, 0, -3]);
  const track = back.tracks.find((t) => t.type === 'audio')!;
  const bad = setTrack(back, track.id, { audioEffects: [createAudioEffect('pitch-shift-fx', { semitones: 2 })] });
  const text = serializeProject(bad, 'test');
  assert.deepEqual(parseProject(text).tracks.find((t) => t.type === 'audio')!.audioEffects?.map((f) => f.kind), ['pitch-shift-fx']);
  assert.throws(() => parseProject(JSON.stringify({ ...JSON.parse(text), version: 15 })), /audioEffects\[0\]\.kind/);
  for (const kind of ['vibrato', 'gapper-snipper', 'time-stretch'] as const) assert.throws(() => parseProject(serializeProject(setTrack(back, track.id, { audioEffects: [createAudioEffect(kind)] }), 'test')), /audioEffects\[0\]\.kind/, kind);
  assert.throws(() => parseProject(serializeProject({ ...back, master: { effects: [createAudioEffect('pitch-shift-2', { semitones: 2 })] } as never }, 'test')), /master\.effects\[0\]\.kind/);
  // Curves are sanitized: sorted, ends pinned to the edges.
  const raw = JSON.parse(serializeProject(p, 'test'));
  raw.project.tracks.find((t: { type: string }) => t.type === 'audio').events[0].effects[1].params.positive = [0, -2, -40, -50, -70, -84];
  const fixed = parseProject(JSON.stringify(raw)).tracks.find((t) => t.type === 'audio')!.events[0] as AudioEvent;
  assert.deepEqual((fixed.effects?.[1].params as { positive?: number[] }).positive, [-84, -84, -40, -50, 0, -2]);
});
