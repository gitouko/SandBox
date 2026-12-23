/**
 * 0.3.4: Pitch Shift as an Audio Track FX. The track's mixed sound (its events with their own FX,
 * gains and fades) goes through the chain in order; with Preserve duration it stays where it is,
 * without it each stretch of sound is read faster or slower from its own beginning; it sounds the
 * same however the mix is cut up; volume, pan and mute come after.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventFxCache } from '../src/audio/eventFx.ts';
import { inThreadBackend } from '../src/audio/pitch.ts';
import { createStretchModule } from '../src/audio/stretch.ts';
import { mixTracks } from '../src/audio/mixer.ts';
import { createAudioEffect, type AudioEffect } from '../src/core/audioEffects.ts';
import { addAsset, insertMedia, setTrack, updateEvent } from '../src/core/edit.ts';
import { createProject, type AudioEvent, type Project, type Track } from '../src/core/model.ts';
import { readVeg } from '../src/core/veg/read.ts';
import { importVeg } from '../src/core/veg/import.ts';
import { pcmOf } from './audio024.ts';
import { audioChain, guid, project as vegProject, S as W, U } from './vegWriter.ts';
import { asset, S } from './helpers.ts';

/** Events of `a` at these places (seconds: start, length, place in the file) on one audio track. */
function track(rate: number, events: [number, number, number][], fx: AudioEffect[]): Project {
  let p = createProject();
  p = { ...p, settings: { ...p.settings, sampleRate: rate } };
  p = addAsset(p, asset('a', 'audio', 20, { video: undefined, audio: { sampleRate: rate, channels: 2, codec: 'pcm' } }));
  for (const [at, length, from] of events) {
    const r = insertMedia(p, 'a', Math.round(at * S), null, p.tracks.find((t) => t.type === 'audio')?.id ?? null);
    p = updateEvent(r.project, r.ids[0], (e) => ({ ...e, length: Math.round(length * S), offset: Math.round(from * S) }));
  }
  return fxOf(p, fx);
}
const audio = (p: Project): Track => p.tracks.find((t) => t.type === 'audio')!;
const fxOf = (p: Project, audioEffects: AudioEffect[]): Project => setTrack(p, audio(p).id, { audioEffects });
const sine = (rate: number, hz: number) => pcmOf({ a: { seconds: 20, rate, f: (i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / rate) } });
function mix(p: Project, pcm: ReturnType<typeof pcmOf>, from: number, n: number, fx: EventFxCache | null = null): Float32Array {
  const l = new Float32Array(n);
  const missing = mixTracks(p, pcm, from, n, l, new Float32Array(n), null, fx);
  assert.equal(missing, false);
  return l;
}
/** The frequency of a steady sine, from its phase over the middle of `x` (cents-exact). */
function hertz(x: Float32Array, rate: number, near: number): number {
  const at = (a: number, n: number) => { let [c, s] = [0, 0]; for (let i = 0; i < n; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n); c += x[a + i] * w * Math.cos((2 * Math.PI * near * i) / rate); s += x[a + i] * w * Math.sin((2 * Math.PI * near * i) / rate); } return Math.atan2(-s, c); };
  const n = Math.floor(x.length / 3);
  const hop = Math.round(rate / near) * 8;
  let d = at(n + hop, n) - at(n, n) - (2 * Math.PI * near * hop) / rate;
  d -= 2 * Math.PI * Math.round(d / (2 * Math.PI));
  return near + (d * rate) / (2 * Math.PI * hop);
}
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);
const shift = (semitones: number, more: object = {}) => createAudioEffect('pitch-shift-2', { semitones, preserve: false, ...more });
const energy = (x: Float32Array, a: number, b: number) => { let e = 0; for (let i = Math.round(a); i < Math.round(b); i++) e += x[i] * x[i]; return e / (b - a); };

test('a tape-like shift transposes each stretch of sound from where it begins', () => {
  for (const rate of [44100, 48000]) {
    // Two events that touch are one stretch; a third after a gap starts its own.
    const p = track(rate, [[1, 1, 2], [2, 1, 3], [5, 2, 0]], [shift(7)]);
    const pcm = sine(rate, 440);
    const x = mix(p, pcm, 0, 8 * rate);
    const ratio = 2 ** (7 / 12);
    assert.ok(Math.abs(cents(hertz(x.subarray(rate * 1.1, rate * 2.2), rate, 440 * ratio), 440 * ratio)) < 0.5, 'exactly seven semitones up');
    assert.equal(energy(x, 0, rate), 0, 'nothing before the first event');
    // Two seconds of sound last 2 / 1.498 s; then silence, until the next stretch at its own place.
    const ends = Math.ceil(rate * (1 + 2 / ratio));
    assert.ok(energy(x, ends - 2000, ends - 100) > 0.1);
    assert.equal(energy(x, ends + 64, 5 * rate), 0);
    assert.ok(energy(x, 5 * rate + 10, 5 * rate + 2000) > 0.1, 'the third event is not moved');
    // Down: slower, cut where the next stretch begins, and going on after the last.
    const down = mix(fxOf(p, [shift(-12)]), pcm, 0, 10 * rate);
    assert.ok(Math.abs(cents(hertz(down.subarray(rate * 1.2, rate * 4.8), rate, 220), 220)) < 0.5);
    assert.ok(energy(down, 4.9 * rate, 5 * rate - 10) > 0.1);
    assert.ok(energy(down, 8.5 * rate, 8.9 * rate) > 0.1);
    assert.equal(energy(down, 9 * rate + 64, 10 * rate), 0);
  }
});

test('with Preserve duration the sound stays where it is', () => {
  const rate = 48000;
  // Bursts every half second: each must start where it did.
  const pcm = pcmOf({ a: { seconds: 20, rate, f: (i) => (i % 24000 < 12000 ? 0.5 * Math.sin((2 * Math.PI * 600 * i) / rate) : 0) } });
  for (const semitones of [-12, -5, 4, 12]) {
    const p = track(rate, [[0, 4, 0], [4, 4, 4]], [shift(semitones, { preserve: true, mode: 'a19' })]);
    const x = mix(p, pcm, 0, 8 * rate);
    const hz = 600 * 2 ** (semitones / 12);
    for (let b = 0; b < 16; b++) {
      const at = b * 24000;
      assert.ok(energy(x, at + 1500, at + 10500) > 0.05, `burst ${b} at ${semitones}`);
      assert.ok(energy(x, at + 14500, at + 22500) < 1e-3, `the pause after burst ${b} at ${semitones}`);
    }
    // Counted crossings: the pieces' joins move the phase, not the pitch.
    let n = 0;
    for (let i = 2000; i < 10000; i++) if (x[i] <= 0 && x[i + 1] > 0) n++;
    assert.ok(Math.abs(cents(n / (8000 / rate), hz)) < 60, `${n / (8000 / rate)} Hz for ${hz}`);
  }
});

test('the high-quality Preserve (Pitch Shift 0.2.5) runs on tracks through the processor, in place', async () => {
  const mod = createStretchModule(readFileSync(new URL('../src/audio/stretch/stretch.wasm', import.meta.url)));
  const rate = 48000;
  const p = track(rate, [[0.5, 6, 0]], [createAudioEffect('pitch-shift-fx', { semitones: 5, preserve: true })]);
  const pcm = Object.assign(sine(rate, 330), { load: async () => {} });
  const fx = new EventFxCache(null, () => inThreadBackend(() => mod));
  const early = new Float32Array(1000);
  assert.equal(mixTracks(p, pcm, rate, 1000, early, new Float32Array(1000), null, fx), true, 'not ready is said, never played unshifted');
  assert.equal(energy(early, 0, 1000), 0);
  await fx.prepare(p, pcm, null, 0, 7 * S, true);
  const x = mix(p, pcm, 0, 7 * rate, fx);
  const hz = 330 * 2 ** (5 / 12);
  assert.ok(Math.abs(cents(hertz(x.subarray(rate, 6 * rate), rate, hz), hz)) < 8, `${cents(hertz(x.subarray(rate, 6 * rate), rate, hz), hz)} cents`);
  assert.ok(energy(x, 0, 0.4 * rate) < 1e-6 && energy(x, 6.6 * rate, 7 * rate) < 1e-6, `${[energy(x, 0, 0.4 * rate), energy(x, 6.6 * rate, 7 * rate)]}`);
  assert.ok(energy(x, 0.55 * rate, 0.65 * rate) > 0.05 && energy(x, 6.35 * rate, 6.45 * rate) > 0.05, `${[energy(x, 0.55 * rate, 0.65 * rate), energy(x, 6.35 * rate, 6.45 * rate)]}`);
});

test('the same sound however the mix is cut up and wherever it starts', () => {
  const rate = 48000;
  const chain = [createAudioEffect('track-compressor', { ratio: 6, threshold: -20 }), shift(3), createAudioEffect('express-delay', { mix: 0.4, delay: 120, decay: 0.5 }), shift(-2, { preserve: true, mode: 'a07' }), createAudioEffect('distortion', { wet: -3 })];
  const pcm = pcmOf({ a: { seconds: 20, rate, f: (i) => 0.4 * Math.sin(i / 11) * Math.sin(i / 3000) + 0.2 * Math.sin(i / 3.7) } });
  const events: [number, number, number][] = [[0.3, 0.05, 1], [0.35, 3.2, 4], [3.1, 4, 7], [9, 2.5, 2]];
  const whole = mix(track(rate, events, chain), pcm, 0, 13 * rate);
  const cut = track(rate, events, chain);
  const got = new Float32Array(13 * rate);
  // Backwards, in odd pieces: each segment is first asked for from somewhere else.
  for (let end = 13 * rate; end > 0;) { const from = Math.max(0, end - 7777); got.set(mix(cut, pcm, from, end - from), from); end = from; }
  assert.deepEqual(got, whole);
  assert.ok(energy(whole, 0.4 * rate, 7 * rate) > 1e-3);
});

test('settings on their way sound the same too, however the mix is cut up: on the track and on its events', () => {
  const rate = 48000;
  const keys = (...list: [number, unknown, string?][]) => list.map(([at, value, interp]) => ({ time: Math.round(at * S), interp: interp ?? 'linear', value }));
  const moving = (kind: string, params: object, anim: object): AudioEffect => ({ ...createAudioEffect(kind as AudioEffect['kind'], params as never), anim } as AudioEffect);
  const onTrack = [
    moving('pitch-shift-2', { preserve: false, mode: 'a07' }, { semitones: keys([0.5, 0], [2, 7], [4, -5], [9.5, 3]), preserve: keys([0, false, 'hold'], [3.3, true, 'hold'], [5.2, false, 'hold']), mode: keys([0, 'a07', 'hold'], [4.4, 'a15', 'hold']) }),
    moving('distortion', {}, { wet: keys([1, -12], [6, 0]) }),
  ];
  const onEvents = [
    moving('vibrato', { frequency: 4 }, { semitones: keys([0, 0], [2, 3]), frequency: keys([0, 3], [2.5, 9]) }),
    moving('time-stretch', { length: 100 }, { length: keys([0, 100], [1.5, 140], [2.4, 80]) }),
    moving('gapper-snipper', { frequency: 6 }, { frequency: keys([0, 4], [2, 11]), effect: keys([0, 'gapper', 'hold'], [1.2, 'snipper', 'hold']) }),
  ];
  const pcm = pcmOf({ a: { seconds: 20, rate, f: (i) => 0.4 * Math.sin(i / 11) * Math.sin(i / 3000) + 0.2 * Math.sin(i / 3.7) } });
  const make = () => {
    const p = track(rate, [[0.3, 0.05, 1], [0.35, 3.2, 4], [3.1, 4, 7], [9, 2.5, 2]], onTrack);
    return { ...p, tracks: p.tracks.map((t) => (t.type === 'audio' ? { ...t, events: t.events.map((e) => ({ ...e, effects: onEvents }) as AudioEvent) } : t)) } as Project;
  };
  const whole = mix(make(), pcm, 0, 12 * rate);
  const cut = make();
  const got = new Float32Array(12 * rate);
  for (let end = 12 * rate; end > 0;) { const from = Math.max(0, end - 7777); got.set(mix(cut, pcm, from, end - from), from); end = from; }
  let most = 0;
  let at = -1;
  for (let i = 0; i < whole.length; i++) { const d = Math.abs(whole[i] - got[i]); if (d > most) { most = d; at = i; } }
  assert.equal(most, 0, `${most} at ${(at / rate).toFixed(3)} s`);
  assert.ok(energy(whole, 0.4 * rate, 7 * rate) > 1e-3);
});

test('order matters and is kept; before the shift is before it', () => {
  const rate = 48000;
  const pcm = sine(rate, 200);
  // A hard limiter makes harmonics: transposed after it, they move too.
  const clip = createAudioEffect('distortion', { wet: 12 , dry: -80 });
  const p = (fx: AudioEffect[]) => mix(track(rate, [[0, 4, 0]], fx), pcm, rate, rate);
  const [a, b] = [p([clip, shift(12)]), p([shift(12), clip])];
  assert.notDeepEqual(a, b);
  const gain = createAudioEffect('gain', { gain: -6 });
  const [c, d] = [p([gain, shift(12)]), p([shift(12), gain])];
  for (let i = 0; i < rate; i += 97) assert.ok(Math.abs(c[i] - d[i]) < 1e-6, 'a plain gain is the same on either side');
});

test('one that does nothing costs nothing; the fader, pan and name come after', () => {
  const rate = 48000;
  const pcm = sine(rate, 300);
  const plain = track(rate, [[0, 3, 0]], []);
  for (const fx of [shift(0), { ...shift(5), bypass: true }]) assert.deepEqual(mix(fxOf(plain, [fx]), pcm, 0, rate), mix(plain, pcm, 0, rate));
  const cache = new EventFxCache();
  const p = fxOf(plain, [shift(5)]);
  const loud = mix(p, pcm, 0, rate, cache);
  const unit = cache.trackUnit(p, audio(p)).key;
  const q = setTrack(p, audio(p).id, { volume: 0.5, name: 'Bass' });
  assert.equal(cache.trackUnit(q, audio(q)).key, unit, 'moving the fader makes nothing again');
  const soft = mix(q, pcm, 0, rate, cache);
  for (let i = 0; i < rate; i += 101) assert.ok(Math.abs(soft[i] - loud[i] / 2) < 1e-6);
  const moved = updateEvent(p, audio(p).events[0].id, (e) => ({ ...e, start: S }));
  assert.notEqual(cache.trackUnit(moved, audio(moved)).key, unit);
  const muted = setTrack(p, audio(p).id, { mute: true });
  assert.equal(energy(mix(muted, pcm, 0, rate, cache), 0, rate), 0);
});

test('events keep their own FX, gain and fades before the track\'s shift', () => {
  const rate = 48000;
  const pcm = sine(rate, 250);
  let p = track(rate, [[0, 2, 0], [2, 2, 0]], [shift(12, { preserve: true, mode: 'a10' })]);
  const [first, second] = audio(p).events;
  p = updateEvent(p, first.id, (e) => ({ ...(e as AudioEvent), gain: 0.25 }));
  p = updateEvent(p, second.id, (e) => ({ ...(e as AudioEvent), effects: [createAudioEffect('pitch-shift-2', { semitones: 7, preserve: false })] }));
  const x = mix(p, pcm, 0, 4 * rate, new EventFxCache());
  const count = (a: number, b: number) => { let n = 0; for (let i = Math.round(a); i < Math.round(b); i++) if (x[i] <= 0 && x[i + 1] > 0) n++; return (n * rate) / (b - a); };
  assert.ok(Math.abs(cents(count(0.3 * rate, 1.7 * rate), 500)) < 60);
  assert.ok(Math.abs(cents(count(2.3 * rate, 3.2 * rate), 500 * 2 ** (7 / 12))) < 60, `${count(2.3 * rate, 3.2 * rate)} Hz: the event's seven semitones and the track's twelve`);
  assert.ok(energy(x, 0.3 * rate, 1.7 * rate) < energy(x, 2.3 * rate, 3.2 * rate) / 8);
});

test('a VEGAS track\'s Pitch Shift is imported in its place in the chain and heard', () => {
  const PITCH = 'ED1B4100-93BE-11D0-AEBC-00A0C9053912';
  const settings = (...v: number[]) => { const s = new W(0).raw(guid(PITCH)); for (const x of v) s.raw(new W(4).u32(0, x).bytes); return s.bytes; };
  const items = [{ plugin: '54F29260-79B1-11D0-AEBC-00A0C9053912', name: 'Simple Delay', settings: settings(0, 200, 10, -60, 0) }, { plugin: PITCH, name: 'Pitch Shift', settings: settings(-12, 0, 2, 1, 18, 0, 0, 0, 1) }, { plugin: 'FDB0D300-6F82-11D0-AEBC-00A0C9053912', name: 'Unknown here', settings: settings(1) }];
  const r = importVeg(readVeg(vegProject({ modern: true, events: [{ kind: 2, start: 0n, length: 3n * U, offset: 0n, id: 5n }], audioChain: audioChain(items) })), 'x.veg');
  const t = audio(r.project);
  assert.deepEqual(t.audioEffects!.map((f) => f.kind), ['simple-delay', 'pitch-shift-2']);
  assert.deepEqual([t.native!.records![1].mapped, t.native!.records![1].position], [t.audioEffects![1].id, 1]);
  assert.ok(r.report.items.some((i) => i.code === 'track-audio-fx-pitched' && i.status === 'inferred'));
  const id = Object.keys(r.project.assets)[0];
  const rate = r.project.settings.sampleRate;
  const pcm = pcmOf({ [id]: { seconds: 4, rate, f: (i) => 0.5 * Math.sin((2 * Math.PI * 400 * i) / rate) } });
  const x = mix(r.project, pcm, 0, 2 * rate);
  let n = 0;
  for (let i = rate / 2; i < 1.5 * rate; i++) if (x[i] <= 0 && x[i + 1] > 0) n++;
  assert.ok(Math.abs(cents(n, 200)) < 60, `${n} Hz`);
});
