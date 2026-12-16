/**
 * 0.2.4 Master Bus: a neutral bus mixes exactly as before; faders per channel
 * (static gain × per-sample automation), mute, Pre/Post-FX placement as a real
 * processing order, Master FX with memory in fixed master segments (block-,
 * seek- and region-independent, tails after the tracks end), the meter before
 * the safety stage, linked faders, dB conversions and the file format.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { softClip } from '../src/audio/mixer.ts';
import { createAudioEffect } from '../src/core/audioEffects.ts';
import { MASTER_MAX_GAIN, dbToLinear, linearToDb, linkedGains, masterActive, withMaster } from '../src/core/master.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import type { Project } from '../src/core/model.ts';
import { SR, maxDiff, mix, mixBlocks, newMeter, oneEvent, pcmOf, peak, rms } from './audio024.ts';
import { S } from './helpers.ts';

const sine = (f: number, a: number) => (i: number) => a * Math.sin((2 * Math.PI * f * i) / SR);

test('dB and linear: silence is −∞ (no logarithm of zero), the floor and below are silence', () => {
  assert.equal(linearToDb(0), -Infinity);
  assert.equal(dbToLinear(-Infinity), 0);
  assert.equal(dbToLinear(-96), 0);
  assert.ok(Math.abs(dbToLinear(-6) - 0.501187) < 1e-6);
  assert.ok(Math.abs(linearToDb(dbToLinear(7.5)) - 7.5) < 1e-12);
  assert.ok(Math.abs(MASTER_MAX_GAIN - 3.98107) < 1e-5);
});

test('linked faders keep the balance and stop together at the top; a −∞ channel follows the other', () => {
  const [l, r] = linkedGains([dbToLinear(-6), dbToLinear(-12)], 3);
  assert.ok(Math.abs(linearToDb(l) + 3) < 1e-9 && Math.abs(linearToDb(r) + 9) < 1e-9);
  const top = linkedGains([dbToLinear(10), dbToLinear(4)], 6);
  assert.ok(Math.abs(linearToDb(top[0]) - 12) < 1e-9 && Math.abs(linearToDb(top[1]) - 6) < 1e-9, 'the louder stops at +12 dB, the balance stays');
  const off = linkedGains([0, dbToLinear(-6)], 2);
  assert.ok(Math.abs(linearToDb(off[0]) + 4) < 1e-9 && off[0] === off[1]);
});

test('a neutral bus changes nothing: the same samples as a project without one', () => {
  const p = oneEvent(2);
  const pcm = pcmOf({ a: { seconds: 2, f: sine(440, 0.95) } });
  const q = withMaster(p, { gain: [1, 1], effects: [], mute: false });
  assert.equal(q.master, undefined, 'neutral values are not stored');
  const r: Project = { ...p, master: { effects: [createAudioEffect('gain', { gain: 0 })] } };
  assert.equal(masterActive(r), true, 'an effect on the bus takes the master path');
  assert.equal(maxDiff(mix(p, pcm, 0, SR)[0], mix(r, pcm, 0, SR)[0]), 0);
});

test('faders scale each channel before the safety stage; mute silences the output (renders too)', () => {
  const p = oneEvent(1);
  const pcm = pcmOf({ a: { seconds: 1, f: sine(500, 0.5) } });
  const [l0] = mix(p, pcm, 0, 4800);
  const q = withMaster(p, { gain: [dbToLinear(-6), dbToLinear(3)] });
  const [l, r] = mix(q, pcm, 0, 4800);
  for (const i of [10, 100, 2345]) {
    assert.ok(Math.abs(l[i] - softClip(l0[i] * dbToLinear(-6))) < 1e-7);
    assert.ok(Math.abs(r[i] - softClip(l0[i] * dbToLinear(3))) < 1e-7);
  }
  const m = withMaster(q, { ...q.master, mute: true });
  assert.equal(peak(mix(m, pcm, 0, 4800)[0]), 0);
});

test('master volume automation is evaluated per sample: a straight ramp, no steps', () => {
  const p = oneEvent(1);
  const pcm = pcmOf({ a: { seconds: 1, f: () => 0.5 } });
  const q = withMaster(p, { volume: { kind: 'volume', points: [{ time: 0, interp: 'linear', value: 1 }, { time: S, interp: 'linear', value: 0 }] } });
  const [l] = mixBlocks(q, pcm, 0, SR, [64, 1000, 7]);
  for (const i of [0, 1, 63, 64, 65, 12345, 47999]) assert.ok(Math.abs(l[i] - 0.5 * (1 - i / SR)) < 1e-6, `sample ${i}`);
  // Static trim and automation combine: −6 dB × the envelope.
  const t = withMaster(q, { ...q.master, gain: [0.5, 0.5] });
  assert.ok(Math.abs(mix(t, pcm, 0, SR)[0][24000] - 0.25 * 0.5) < 1e-6);
});

test('Pre-FX and Post-FX faders are different processing orders: the compressor sees different levels', () => {
  const p = oneEvent(2);
  const pcm = pcmOf({ a: { seconds: 2, f: sine(200, 0.7) } });
  const comp = createAudioEffect('track-compressor', { threshold: -20, ratio: 10, attack: 0, release: 50, autoGain: false });
  const fader = dbToLinear(-20);
  const post = withMaster(p, { gain: [fader, fader], effects: [comp] });
  const pre = withMaster(p, { gain: [fader, fader], effects: [comp], fader: 'pre' });
  const lPost = mix(post, pcm, 0, SR)[0];
  const lPre = mix(pre, pcm, 0, SR)[0];
  // Post: compressed from 0.7 (−3 dB, 17 dB over the threshold) and then −20 dB.
  // Pre: −20 dB first (0.07, −23 dB: below the threshold), so the compressor leaves it.
  const a = rms(lPre, 24000, 48000);
  const b = rms(lPost, 24000, 48000);
  assert.ok(Math.abs(a - (0.7 * fader) / Math.SQRT2) < 0.002, `pre ${a}`);
  assert.ok(b < a * 0.3, `post ${b} vs pre ${a}`);
});

test('Master FX with memory: a delay tail after the tracks end; blocks, seeks and region renders agree', () => {
  const p = oneEvent(0.25);
  const pcm = pcmOf({ a: { seconds: 0.25, f: (i) => (i === 0 ? 0.8 : 0) } });
  const q = withMaster(p, { effects: [createAudioEffect('express-delay', { delay: 500, decay: 0.5, mix: 1 })] });
  const total = 6 * SR;
  const [whole] = mix(q, pcm, 0, total);
  // Echoes at 0.5 s, 1 s, 1.5 s …, each half the one before (the impulse event ends at 0.25 s).
  for (let k = 1; k <= 6; k++) assert.ok(Math.abs(whole[k * SR / 2] - 0.8 * 0.5 ** (k - 1)) < 1e-3, `echo ${k}: ${whole[k * SR / 2]}`);
  assert.ok(Math.abs(whole[0]) < 1e-6, 'mix 100 % leaves only echoes');
  const [blocks] = mixBlocks(q, pcm, 0, total, [3, 2048, 999, 48000]);
  assert.equal(maxDiff(whole, blocks), 0, 'any block partition gives the same samples');
  // A region starting inside the tail (5.2 s) equals the same span of the whole render.
  const from = Math.round(5.2 * SR);
  const [region] = mix(q, pcm, from, SR / 2);
  assert.equal(maxDiff(region, whole.subarray(from, from + SR / 2)), 0);
});

test('the meter reads the levels before the safety stage: peaks, overs and what the clipper changed', () => {
  const p = oneEvent(1);
  const pcm = pcmOf({ a: { seconds: 1, f: sine(100, 0.9) } });
  const q = withMaster(p, { gain: [dbToLinear(6), 1] });
  const meter = newMeter();
  const [l] = mixBlocks(q, pcm, 0, SR, [2048], meter);
  assert.ok(Math.abs(meter.peak[0] - 0.9 * dbToLinear(6)) < 1e-3);
  assert.ok(Math.abs(meter.peak[1] - 0.9) < 1e-3);
  assert.ok(meter.over > 0 && meter.limited >= meter.over);
  assert.ok(peak(l) <= 1, 'the output never exceeds full scale');
});

test('format 10 saves the bus and reads it back; invalid buses are refused; older formats open neutral', () => {
  const p = withMaster(oneEvent(1), { gain: [0.5, 2], mute: true, bypassFx: true, fader: 'pre', effects: [createAudioEffect('reverb')], volume: { kind: 'volume', points: [{ time: 0, interp: 'linear', value: 1 }] } });
  const back = parseProjectFile(serializeProject(p, 'test')).project;
  assert.deepEqual(back.master, p.master);
  const doc = JSON.parse(serializeProject(p, 'test'));
  for (const bad of [{ gain: [5, 1] }, { gain: [1] }, { fader: 'middle' }, { effects: [{ id: 'x', kind: 'vibrato', bypass: false, params: {} }] }]) {
    assert.throws(() => parseProjectFile(JSON.stringify({ ...doc, project: { ...doc.project, master: bad } })), `refused: ${JSON.stringify(bad)}`);
  }
  const old = parseProjectFile(JSON.stringify({ ...doc, version: 9 })).project;
  assert.equal(old.master, undefined, 'format 9 has no bus: it opens neutral');
});
