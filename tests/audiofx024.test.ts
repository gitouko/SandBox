/**
 * 0.2.4's audio effects measured with controlled signals: Reverb (decay time,
 * pre-delay, stereo, neutral settings), Smooth/Enhance (frequency response),
 * Chorus and ExpressFX Chorus (delay, modulation), ExpressFX Delay (echo
 * times and decay), ExpressFX Flange/Wah-Wah (comb, band-pass), Vibrato
 * (pitch moves as its graph says, at its rate); and the stateful scheme:
 * track tails after the last event, block partitions, seeks and regions,
 * cascaded histories, oscillator phase anchored to project time.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAudioChain, chainHistory, createAudioEffect, effectHistory, lfoPhase, neutralEffect, type AudioEffect } from '../src/core/audioEffects.ts';
import { setTrack, setEventAudioEffects } from '../src/core/edit.ts';
import { sampleTicks } from '../src/core/time.ts';
import { stagesOf, varyPos, varyStage } from '../src/audio/eventFx.ts';
import { SR, maxDiff, mix, mixBlocks, oneEvent, pcmOf, peak, rms } from './audio024.ts';

const TPS = sampleTicks(SR);
const sine = (f: number, a = 0.5) => (i: number) => a * Math.sin((2 * Math.PI * f * i) / SR);
/** Runs a chain over a mono signal from sample 0 (both channels the same). */
function run(chain: AudioEffect[], n: number, f: (i: number) => number): [Float32Array, Float32Array] {
  const l = new Float32Array(n);
  for (let i = 0; i < n; i++) l[i] = f(i);
  const r = l.slice();
  applyAudioChain(chain, 0, n, TPS, l, r);
  return [l, r];
}
const impulse = (i: number) => (i === 0 ? 1 : 0);
const db = (x: number) => 20 * Math.log10(x);
/** Energy (dB) of 10 ms windows, from the end backwards (Schroeder integration). */
function decayCurve(x: Float32Array): number[] {
  const w = SR / 100;
  const e: number[] = [];
  let tail = 0;
  const acc: number[] = [];
  for (let i = x.length - 1; i >= 0; i--) { tail += x[i] * x[i]; if (i % w === 0) acc.push(tail); }
  acc.reverse();
  for (const v of acc) e.push(10 * Math.log10(v / acc[0]));
  return e;
}

test('Reverb: the tail falls 60 dB in about the decay time, starts after the pre-delay, differs left and right', () => {
  for (const decay of [1, 2.5]) {
    const fx = createAudioEffect('reverb', { dry: -80, early: -80, wet: 0, decay, predelay: 50, bassCut: false, highCut: false, mode: '5' });
    const [l, r] = run([fx], Math.round((decay * 1.8 + 0.3) * SR), impulse);
    // Nothing of the late part before the pre-delay (plus the shortest comb).
    assert.ok(peak(l, 0, Math.round(0.05 * SR)) < 1e-6, 'silent before the pre-delay');
    const curve = decayCurve(l);
    const at = (dB: number) => curve.findIndex((v) => v <= dB) / 100;
    const t60 = (at(-35) - at(-5)) * 2;
    assert.ok(Math.abs(t60 - decay) / decay < 0.2, `T60 ${t60.toFixed(2)} s for decay ${decay}`);
    assert.ok(maxDiff(l, r) > 1e-3, 'left and right differ');
  }
});

test('Reverb: early reflections at the style\'s time; neutral settings change nothing', () => {
  const fx = createAudioEffect('reverb', { dry: -80, early: 0, wet: -80, style: '5', bassCut: false, highCut: false });
  const [l] = run([fx], SR / 10, impulse);
  const first = l.findIndex((v) => Math.abs(v) > 1e-4);
  assert.equal(first, Math.round(0.036 * SR), 'Mode 6 - 36 ms');
  const neutral = createAudioEffect('reverb', { dry: 0, wet: -80, early: -80 });
  assert.ok(neutralEffect(neutral));
  assert.equal(chainHistory([neutral]), 0);
});

test('Smooth/Enhance: Smooth softens the highs, Enhance raises them, lows stay; 0 is neutral', () => {
  const level = (op: number, f: number) => rms(run([createAudioEffect('smooth-enhance', { operation: op })], SR, sine(f))[0], SR / 2, SR) / rms(run([], SR, sine(f))[0], SR / 2, SR);
  assert.ok(db(level(-5, 8000)) < -10, 'Smooth −5 cuts 8 kHz');
  assert.ok(Math.abs(db(level(-5, 100))) < 0.5, 'Smooth −5 keeps 100 Hz');
  assert.ok(db(level(-1, 8000)) > db(level(-5, 8000)) + 5, 'less smoothing at −1');
  assert.ok(db(level(5, 12000)) > 4, 'Enhance 5 raises 12 kHz');
  assert.ok(Math.abs(db(level(5, 100))) < 0.5, 'Enhance keeps 100 Hz');
  assert.ok(neutralEffect(createAudioEffect('smooth-enhance', { operation: 0 })));
});

test('Chorus: a voice at the chorus delay without depth; modulation moves the pitch around the source', () => {
  const still = createAudioEffect('chorus', { dry: -60, wet: 0, size: 1, depth: 0.01, rate: 0.001, delay: 40, feedback: 0 });
  const [l] = run([still], SR / 5, impulse);
  const at = l.findIndex((v) => Math.abs(v) > 0.1);
  assert.ok(Math.abs(at - 0.04 * SR) <= 2, `the voice at ${at}`);
  // Modulated: the zero crossings of a 1 kHz tone come closer and further apart.
  const moving = createAudioEffect('chorus', { dry: -60, wet: 0, size: 1, depth: 0.5, rate: 2, delay: 10 });
  const [m] = run([moving], SR, sine(1000));
  const periods: number[] = [];
  let last = -1;
  for (let i = 1000; i < SR; i++) if (m[i - 1] <= 0 && m[i] > 0) { if (last >= 0) periods.push(i - last); last = i; }
  assert.ok(Math.max(...periods) - Math.min(...periods) >= 2, 'the period varies');
  // Feedback repeats the voice: a second copy one delay later.
  const fb = createAudioEffect('chorus', { dry: -60, wet: 0, size: 1, depth: 0.01, rate: 0.001, delay: 20, feedback: 0.5 });
  const [e] = run([fb], SR / 5, impulse);
  assert.ok(Math.abs(e[Math.round(0.04 * SR) + 1]) > 0.1 || Math.abs(e[Math.round(0.04 * SR)]) > 0.1, 'the fed-back copy');
  assert.ok(effectHistory(fb) > effectHistory(still));
});

test('ExpressFX Chorus and Flange/Wah-Wah: their mixes; the wah is a band-pass around 500 Hz', () => {
  assert.ok(neutralEffect(createAudioEffect('express-chorus', { mix: 0 })));
  const ch = createAudioEffect('express-chorus', { mix: 1, size: 1, depth: 0.01, rate: 0.001 });
  const [c] = run([ch], SR / 10, impulse);
  assert.ok(Math.abs(c.findIndex((v) => Math.abs(v) > 0.1) - 0.02 * SR) <= 2, 'its voice at 20 ms');
  const wah = (f: number) => rms(run([createAudioEffect('express-flange', { effect: 'wah', mix: 1, depth: 0.01, rate: 0.001 })], SR, sine(f))[0], SR / 2, SR);
  assert.ok(wah(500) > 0.3, `passes 500 Hz (${wah(500)})`);
  assert.ok(wah(5000) < 0.1 && wah(60) < 0.1, 'rejects far frequencies');
  const fl = createAudioEffect('express-flange', { effect: 'flange', mix: 1, depth: 0.01, rate: 0.001 });
  const [f] = run([fl], SR / 20, impulse);
  const first = f.findIndex((v) => Math.abs(v) > 0.1);
  assert.ok(Math.abs(first - 0.001 * SR) <= 2, `the flange's delay about 1 ms (${first})`);
});

test('ExpressFX Delay at Event, Track and Master scope: echo times and decay; history to −96 dB', () => {
  const fx = createAudioEffect('express-delay', { delay: 100, decay: 0.5, mix: 1 });
  const [l] = run([fx], SR / 2, (i) => (i === 0 ? 0.5 : 0));
  for (let k = 1; k <= 4; k++) assert.ok(Math.abs(l[k * 4800] - 0.5 * 0.5 ** (k - 1)) < 1e-6, `echo ${k}`);
  // 0.5 per round: −96 dB after 16 rounds of 0.1 s.
  assert.ok(Math.abs(effectHistory(fx) - 1.72) < 0.05, `${effectHistory(fx)}`);
  const pcm = pcmOf({ a: { seconds: 0.2, f: (i) => (i === 0 ? 0.5 : 0) } });
  const base = oneEvent(0.2);
  const track = base.tracks.find((t) => t.type === 'audio')!;
  // Track scope: the echoes continue after the 0.2 s event.
  const onTrack = setTrack(base, track.id, { audioEffects: [fx] });
  const [t] = mix(onTrack, pcm, 0, SR);
  assert.ok(Math.abs(t[3 * 4800] - 0.125) < 1e-6, 'a track tail past the event\'s end');
  // Event scope: the event keeps its length (the tail stops at its end).
  const onEvent = setEventAudioEffects(base, track.events[0].id, [fx]);
  const [e] = mix(onEvent, pcm, 0, SR);
  assert.ok(Math.abs(e[4800] - 0.5) < 1e-6 && Math.abs(e[3 * 4800]) < 1e-9, 'an event tail ends with the event');
});

test('Track FX tails: block partitions, a seek into the tail and a region render agree exactly', () => {
  const base = oneEvent(0.5);
  const track = base.tracks.find((t) => t.type === 'audio')!;
  const p = setTrack(base, track.id, { audioEffects: [createAudioEffect('express-delay', { delay: 300, decay: 0.7, mix: 0.6 }), createAudioEffect('reverb', { decay: 1.5, wet: -6 })] });
  const pcm = pcmOf({ a: { seconds: 0.5, f: sine(330, 0.4) } });
  const total = 7 * SR;
  const [whole] = mix(p, pcm, 0, total);
  const [blocks] = mixBlocks(p, pcm, 0, total, [5, 2048, 4097, 10000]);
  assert.equal(maxDiff(whole, blocks), 0);
  const from = Math.round(3.3 * SR);
  assert.equal(maxDiff(mix(p, pcm, from, SR)[0], whole.subarray(from, from + SR)), 0, 'a region in the tail');
  assert.ok(rms(whole, 3 * SR, 4 * SR) > 1e-4, 'the tail is still sounding at 3 s');
  // A delay feeding a reverb reaches back through both.
  const [d, rv] = p.tracks.find((t) => t.id === track.id)!.audioEffects!;
  assert.ok(Math.abs(chainHistory([d, rv]) - (effectHistory(d) + effectHistory(rv))) < 1e-9);
});

test('oscillators are anchored to project time: animated rates integrate to the same phase from anywhere', () => {
  const fx = createAudioEffect('chorus', { rate: 1 });
  const keyed: AudioEffect = { ...fx, anim: { rate: [{ time: 0, interp: 'linear', value: 1 }, { time: 10 * SR * TPS, interp: 'linear', value: 3 }] } };
  // Static: rate × time.
  assert.ok(Math.abs(lfoPhase(fx, 'rate', SR * 2.25, TPS) - 0.25) < 1e-9);
  // Animated: the step-held integral, the same however far it is asked for.
  let ph = 0;
  for (let s = 0; s < 6 * SR; s += 64) ph += (1 + (2 * s) / (10 * SR)) * 64 / SR;
  const want = ph - Math.floor(ph);
  assert.ok(Math.abs(lfoPhase(keyed, 'rate', 6 * SR, TPS) - want) < 1e-6, `${lfoPhase(keyed, 'rate', 6 * SR, TPS)} vs ${want}`);
  assert.ok(Math.abs(lfoPhase(keyed, 'rate', 6 * SR, TPS) - lfoPhase(keyed, 'rate', 6 * SR, TPS)) === 0, 'cached checkpoints give the same');
});

test('Vibrato: the pitch follows its graph at its rate; a flat graph is neutral; it is an event effect', () => {
  const triangle = varyStage({ semitones: 1, frequency: 5, output: 0, graph: [0, 0, 250, 100, 750, -100, 1000, 0], blend: false }, SR)!;
  assert.equal(triangle.cycle, SR / 5);
  // Over one cycle the input read averages the mean speed; at a quarter cycle the speed is a semitone up.
  const up = triangle.speeds[250];
  assert.ok(Math.abs(up - 2 ** (1 / 12)) < 1e-3, `${up}`);
  assert.ok(Math.abs(triangle.speeds[750] - 2 ** (-1 / 12)) < 1e-3);
  assert.equal(varyPos(triangle, 0), 0);
  assert.ok(Math.abs(varyPos(triangle, triangle.cycle) - triangle.prefix[1000]) < 1e-9, 'whole cycles add up');
  // Octave up (flat +100): every sample read twice as fast.
  const octave = varyStage({ semitones: 12, frequency: 1, output: 0, graph: [0, 100, 1000, 100], blend: false }, SR)!;
  assert.ok(Math.abs(varyPos(octave, 12345) - 2 * 12345) < 1e-6);
  assert.equal(varyStage({ semitones: 12, frequency: 1, output: 0, graph: [0, 0, 1000, 0], blend: false }, SR), null, 'flat at 0: nothing');
  assert.equal(stagesOf([createAudioEffect('vibrato', { graph: [0, 0, 250, 100, 750, -100, 1000, 0] })], SR)[0].kind, 'vary');
  // Through an event: a 1 kHz tone's local frequency swings by about a semitone either way.
  const base = oneEvent(1);
  const track = base.tracks.find((t) => t.type === 'audio')!;
  const p = setEventAudioEffects(base, track.events[0].id, [createAudioEffect('vibrato', { semitones: 1, frequency: 5, graph: [0, 0, 250, 100, 750, -100, 1000, 0] })]);
  const [l] = mix(p, pcmOf({ a: { seconds: 1, f: sine(1000) } }), 0, SR);
  const crossings: number[] = [];
  for (let i = 1; i < SR * 0.6; i++) if (l[i - 1] <= 0 && l[i] > 0) crossings.push(i - l[i] / (l[i] - l[i - 1]));
  const freqs = crossings.slice(1).map((c, i) => SR / (c - crossings[i]));
  const hi = Math.max(...freqs);
  const lo = Math.min(...freqs);
  assert.ok(Math.abs(hi / 1000 - 2 ** (1 / 12)) < 0.01 && Math.abs(lo / 1000 - 2 ** (-1 / 12)) < 0.01, `${lo.toFixed(1)}–${hi.toFixed(1)} Hz`);
});
