import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUTOMATION_STEP, applyAudioChain, chainMatrix, createAudioEffect, dbToGain, panMatrix, type AudioEffect } from '../src/core/audioEffects.ts';
import { animateParam } from '../src/core/params.ts';
import { audioFadeGain, crossfadeGain, eventFades, fadeShape } from '../src/core/timeline.ts';
import type { AudioEvent, Track } from '../src/core/model.ts';
import { sampleTicks } from '../src/core/time.ts';
import { S } from './helpers.ts';

const near = (a: number, b: number, eps = 1e-12) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test('Gain multiplies by 10^(dB/20); −96 dB is silence', () => {
  near(dbToGain(0), 1);
  near(dbToGain(-6.0206), 0.5, 1e-5);
  near(dbToGain(20), 10);
  assert.equal(dbToGain(-96), 0);
  const m = chainMatrix([createAudioEffect('gain', { gain: -6.0206 })], 0);
  near(m[0], 0.5, 1e-5); near(m[3], 0.5, 1e-5); near(m[1], 0); near(m[2], 0);
});

test('pan laws: balance keeps the center at its value and silences the far side; add channels moves it; constant power pans the mono sum', () => {
  assert.deepEqual(panMatrix(0, 'balance-0'), [1, 0, 0, 1]);
  const b3 = panMatrix(0, 'balance-3');
  near(b3[0], 10 ** (-3 / 20)); near(b3[3], 10 ** (-3 / 20));
  assert.deepEqual(panMatrix(1, 'balance-6').map((v) => Math.round(v * 1e9) / 1e9), [0, 0, 0, 1]);
  const half = panMatrix(-0.5, 'balance-0');
  near(half[0], 1); near(half[3], 0.5);
  // Add channels, fully right: both channels in the right at full volume.
  assert.deepEqual(panMatrix(1, 'add-channels'), [0, 0, 1, 1]);
  assert.deepEqual(panMatrix(-1, 'add-channels'), [1, 1, 0, 0]);
  // Constant power: equal power at the center (cos² + sin² of the mono sum).
  const cp = panMatrix(0, 'constant-power');
  near((cp[0] * 2) ** 2 + (cp[2] * 2) ** 2, 1);
});

test('a chain applies in order: gain then pan equals the product of their matrices', () => {
  const chain: AudioEffect[] = [createAudioEffect('gain', { gain: 6 }), createAudioEffect('pan', { pan: 0.3, mode: 'balance-3' })];
  const m = chainMatrix(chain, 0);
  const g = dbToGain(6);
  const p = panMatrix(0.3, 'balance-3');
  for (let i = 0; i < 4; i++) near(m[i], p[i] * g);
  // Bypassed effects are skipped.
  assert.deepEqual(chainMatrix([{ ...chain[0], bypass: true }], 0), [1, 0, 0, 1]);
});

test('automation: evaluated on the project sample grid, so any block partition gives the same samples, with no steps', () => {
  const tps = sampleTicks(48000);
  let fx = createAudioEffect('gain', { gain: 0 });
  fx = { ...fx, anim: animateParam(fx.params, undefined, 'gain', 0) } as AudioEffect;
  fx = { ...fx, anim: { gain: [{ time: 0, interp: 'linear', value: 0 }, { time: S, interp: 'linear', value: -40 }] } } as AudioEffect;
  const n = 4800;
  const whole = { l: new Float32Array(n).fill(1), r: new Float32Array(n).fill(1) };
  applyAudioChain([fx], 1000, n, tps, whole.l, whole.r);
  const parts = { l: new Float32Array(n).fill(1), r: new Float32Array(n).fill(1) };
  for (const [a, b] of [[0, 777], [777, 2048], [2048, 4800]]) applyAudioChain([fx], 1000 + a, b - a, tps, parts.l.subarray(a, b), parts.r.subarray(a, b));
  assert.deepEqual(parts.l, whole.l);
  // Smooth: consecutive samples differ by far less than a block step would.
  let maxStep = 0;
  for (let i = 1; i < n; i++) maxStep = Math.max(maxStep, Math.abs(whole.l[i] - whole.l[i - 1]));
  assert.ok(maxStep < 1e-3, `largest step ${maxStep}`);
  // At grid points the gain is exact.
  const at = 1024 - 1000;
  near(whole.l[at], dbToGain((-40 * 1024 * tps) / S), 1e-6);
  assert.equal(AUTOMATION_STEP, 64);
});

const ev = (start: number, length: number, extra: Partial<AudioEvent> = {}): AudioEvent => ({ id: `a${start}`, type: 'audio', start, length, offset: 0, groupId: null, source: { kind: 'media', assetId: 'snd' }, gain: 1, pitch: 0, ...extra });

test('audio fades: curves from silence to full; without explicit fades the gain is exactly the crossfade gain', () => {
  const track: Track = { id: 't', type: 'audio', name: 'A', mute: false, solo: false, volume: 1, events: [ev(0, 4 * S), { ...ev(3 * S, 4 * S), crossfadeFrom: ['a0'] }] };
  for (const e of track.events as AudioEvent[]) {
    const f = eventFades(track, e.id);
    for (let t = e.start; t < e.start + e.length; t += S / 7) assert.equal(audioFadeGain(e, f, t), crossfadeGain(e, f, t));
  }
  const e = ev(0, 4 * S, { fadeIn: S, fadeOut: 2 * S, fadeInCurve: 'slow', fadeOutCurve: 'fast' });
  const f = { fadeIn: 0, fadeOut: 0 };
  near(audioFadeGain(e, f, 0), 0);
  near(audioFadeGain(e, f, S / 2), 0.25);
  near(audioFadeGain(e, f, S), 1);
  near(audioFadeGain(e, f, 3 * S), fadeShape('fast', 0.5));
  near(audioFadeGain(e, f, 4 * S - 1), fadeShape('fast', 1 / (2 * S)), 1e-9);
  // A fade shorter than the crossfade on that edge changes nothing; a longer one takes over.
  const x = { ...ev(3 * S, 4 * S, { fadeIn: S / 2 }), crossfadeFrom: ['a0'] };
  const tr = { ...track, events: [track.events[0], x] };
  near(audioFadeGain(x, eventFades(tr, x.id), 3.5 * S), crossfadeGain(x, eventFades(tr, x.id), 3.5 * S));
  const y = { ...x, fadeIn: 2 * S, fadeInCurve: 'linear' as const };
  near(audioFadeGain(y, eventFades({ ...tr, events: [track.events[0], y] }, y.id), 4 * S), 0.5);
});
