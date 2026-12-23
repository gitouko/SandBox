/**
 * 0.2.6's audio effects: identities, presets and formats, then their processing: finite, independent
 * of how the sound is cut into blocks, neutral where they should be, and doing what each control says.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AUDIO_EFFECT_INFO, AUDIO_EFFECT_KINDS, EVENT_ONLY_AUDIO_FX, applyAudioChain, chainAhead, createAudioEffect, effectHistory, graphicFilter, neutralEffect, upgradeAudioEffect, type AudioEffect, type AudioEffectKind } from '../src/core/audioEffects.ts';
import { AUDIO_KINDS_026, AUDIO_PRESETS_026, ORDER_026, STRETCHES_026, stretchWindow, valuesOf, type AudioKind026 } from '../src/core/audioFx026Info.ts';
import { runStretch, stretchBy, stretchReach } from '../src/core/audioFx026.ts';
import { filterResponse } from '../src/core/audioFx025.ts';
import { stagesOf } from '../src/audio/eventFx.ts';
import { withTempo } from '../src/core/tempo.ts';
import { componentById } from '../src/core/components.ts';
import { createProject } from '../src/core/model.ts';
import { addTrack } from '../src/core/edit.ts';
import type { Params } from '../src/core/params.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { mapAudioFx, type MapNote } from '../src/core/veg/nativeFx.ts';
import { audioKind026 } from '../src/core/veg/nativeAudio026.ts';
import { NATIVE_AUDIO_CLASSES } from '../src/core/veg/catalog.ts';
import { sampleTicks } from '../src/core/time.ts';

const audioNames = NATIVE_AUDIO_CLASSES.map(audioKind026);
const SR = 48000;
const TPS = sampleTicks(SR);
const fx = (kind: string, params: Params = {}) => createAudioEffect(kind as AudioEffectKind, params);
/** Speech-like test sound: a note that comes and goes, some noise, its right side its own. */
const sound = (from: number, n: number) => {
  const [l, r] = [new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const t = from + i;
    const on = t >= 0 && Math.floor(t / 12000) % 3 !== 2 ? 1 : 0.02;
    const hiss = ((Math.sin(t * 12.9898) * 43758.5453) % 1) * 0.08;
    l[i] = t < 0 ? 0 : on * (0.45 * Math.sin((2 * Math.PI * 220 * t) / SR) + hiss);
    r[i] = t < 0 ? 0 : on * (0.35 * Math.sin((2 * Math.PI * 330 * t) / SR) - hiss);
  }
  return [l, r] as const;
};
const run = (chain: AudioEffect[], from: number, n: number, input = sound) => { const [l, r] = input(from, n); applyAudioChain(chain, from, n, TPS, l, r); return [l, r] as const; };
const tone = (hz: number, level = 0.5) => (from: number, n: number) => { const b = Float32Array.from({ length: n }, (_, i) => level * Math.sin((2 * Math.PI * hz * (from + i)) / SR)); return [b, b.slice()] as const; };
const rms = (b: Float32Array, a = 0, z = b.length) => { let s = 0; for (let i = a; i < z; i++) s += b[i] * b[i]; return Math.sqrt(s / (z - a)); };
const dB = (v: number) => 20 * Math.log10(Math.max(1e-9, v));
const near = (a: number, b: number, e: number, what = '') => assert.ok(Math.abs(a - b) <= e, `${what}: ${a} against ${b}`);

test('Every 0.2.6 audio effect: an identity, a place in the catalogue, presets in range, saved in format 12 and refused before', () => {
  assert.equal(AUDIO_KINDS_026.length, 32, 'the thirty-one new ones and the corrected Pitch Shift');
  let presets = 0;
  for (const kind of AUDIO_KINDS_026) {
    const info = AUDIO_EFFECT_INFO[kind];
    const c = componentById(kind, 'audio-fx')!;
    assert.ok(c && c.description.length > 20, kind);
    assert.deepEqual(fx(kind).params, info.defaults, `${kind}: its defaults lie in their ranges`);
    for (const id of ORDER_026[kind]) assert.ok(!id || info.params.some((d) => d.id === id), `${kind}: ${id}`);
    for (const preset of c.presets) {
      const e = fx(kind, preset.params);
      for (const [id, v] of Object.entries(preset.params)) assert.deepEqual((e.params as Params)[id], v, `${kind}, ${preset.name}, ${id}: within its control's range`);
    }
    presets += c.presets.length - 1;
    const base = addTrack(createProject(), 'audio').project;
    const eventOnly = EVENT_ONLY_AUDIO_FX.includes(kind);
    // Pitch Shift runs on tracks since 0.3.4 (format 16); Time Stretch would move everything after it.
    assert.equal(eventOnly, STRETCHES_026.includes(kind) && kind !== 'pitch-shift-2');
    const p = { ...base, tracks: base.tracks.map((t) => (t.type === 'audio' ? { ...t, audioEffects: [fx(kind)] } : t)) };
    const text = serializeProject(p, 'test');
    if (eventOnly) { assert.throws(() => parseProjectFile(text), /kind/, `${kind} cannot run on a track`); continue; }
    assert.deepEqual(parseProjectFile(text).project, p);
    const old = JSON.parse(text); old.version = 11;
    assert.throws(() => parseProjectFile(JSON.stringify(old)), /kind/, `${kind} is not in format 11`);
  }
  assert.ok(presets > 350, `${presets} factory presets`);
  assert.equal(AUDIO_EFFECT_KINDS.length, 51);
});

const PROCESSED = AUDIO_KINDS_026.filter((k) => !STRETCHES_026.includes(k));
test('Every preset gives a finite sound of a reasonable level', () => {
  for (const kind of PROCESSED) for (const preset of [{ name: 'Default', params: {} }, ...AUDIO_PRESETS_026[kind]]) {
    const [l, r] = run([fx(kind, preset.params)], 0, 24000);
    let peak = 0;
    for (let i = 0; i < l.length; i++) peak = Math.max(peak, Math.abs(l[i]), Math.abs(r[i]));
    assert.ok(Number.isFinite(peak) && peak < 24, `${kind}, ${preset.name}: ${peak}`);
    assert.ok([...l.subarray(0, 64)].every(Number.isFinite));
  }
});

test('A sample does not depend on where a run starts, once its history has passed', () => {
  const odd: Partial<Record<AudioKind026, Params>> = {
    'multi-tap-delay': AUDIO_PRESETS_026['multi-tap-delay'][0].params, 'flange-wah-wah': { effect: 'phaser', dry: -6, wet: 0, rate: 3, depth: 0.5, center: 800, resonance: 0.5 },
    'noise-gate': { threshold: -24, attack: 5, release: 60 }, 'express-noise-gate': { threshold: -24, attack: 5, release: 60 }, 'resonant-filter': { frequency: 700, resonance: 0.6, mix: 1, type: 'band', filterOrder: 'fourth' },
    'express-dynamics': { threshold: -20, ratio: 4, attack: 1, release: 120, autoGain: true }, 'express-eq': { bass: 6, mid: -6, treble: 3, mix: 1 }, 'graphic-eq': AUDIO_PRESETS_026['graphic-eq'][2].params, 'express-graphic-eq': { b4: 12, b8: -12 },
    'graphic-dynamics': AUDIO_PRESETS_026['graphic-dynamics'][0].params, 'paragraphic-eq': { b2gain: 9, b3gain: -12, highOn: true, highFreq: 6000, highGain: 6 }, 'multi-band-dynamics': AUDIO_PRESETS_026['multi-band-dynamics'][3].params, 'express-stutter': { silence: 17, sound: 23, space: true, mix: 1 },
    'studio-compressor': { threshold: -24, ratio: 6, release: 60, adaptive: 1 }, 'studio-limiter': { threshold: -12, release: 40, clipGain: 3 }, 'vocal-strip': AUDIO_PRESETS_026['vocal-strip'][6].params, 'stereo-delay': { sync: false, left: 60, right: 95, feedback: 0.4, mode: 'bucket', drift: 0.2, noise: -60 },
    'studio-reverb': { time: 0.1, size: 0.1, mix: 0.5 }, phaser: { feedback: 0.3 }, 'chorus-flanger': { feedback: 0.3 }, 'tube-stage': { drive: 12, stages: '2' }, 'studio-gate': { threshold: -30, range: 40, lookAhead: 2 }, 'wave-hammer': { threshold: -20, ratio: 6, release: 60, maxThreshold: -6 }, 'tremolo-pan': { rate: 4.3, phase: 1 },
  };
  for (const kind of PROCESSED) {
    const e = fx(kind, odd[kind] ?? {});
    const pre = Math.ceil((effectHistory(e) + 0.02) * SR);
    const post = chainAhead([e], SR);
    const at = 240000;
    const n = 4800;
    // ExpressFX Audio Restoration learns the noise as it goes: it is compared from a longer run.
    const a = run([e], at - pre, pre + n + post);
    const b = run([e], at - pre - 31234, pre + 31234 + n + post);
    let off = 0;
    for (let i = 0; i < n; i++) off = Math.max(off, Math.abs(a[0][pre + i] - b[0][pre + 31234 + i]), Math.abs(a[1][pre + i] - b[1][pre + 31234 + i]));
    assert.ok(off < (kind === 'express-audio-restoration' ? 0.05 : 0.004), `${kind}: ${off.toFixed(5)} with ${(pre / SR).toFixed(2)} s of history`);
  }
});

test('Neutral settings leave the sound alone, and are skipped', () => {
  const cases: [string, Params][] = [['noise-gate', { threshold: -80 }], ['resonant-filter', { mix: 0 }], ['paragraphic-eq', {}], ['multi-band-dynamics', {}], ['graphic-eq', {}], ['express-graphic-eq', {}], ['express-eq', {}], ['express-dynamics', {}], ['express-stutter', { mix: 0 }], ['express-amplitude-modulation', { mix: 0 }], ['tremolo-pan', { depth: 0 }]];
  for (const [kind, q] of cases) {
    const e = fx(kind, q);
    assert.ok(neutralEffect(e), kind);
    assert.deepEqual(run([e], 0, 2000), sound(0, 2000), kind);
  }
});

test('Equalizers reach the gains they are set to', () => {
  const at = (chain: AudioEffect[], hz: number) => dB(rms(run(chain, 0, 48000, tone(hz))[0], 24000) / rms(tone(hz)(0, 48000)[0], 24000));
  const pq = fx('paragraphic-eq', { b3gain: -15, b3freq: 1000, b3width: 1 });
  near(at([pq], 1000), -15, 0.1, 'a notch');
  near(at([pq], 60), 0, 0.2, 'far from it');
  const g = fx('graphic-eq', { curve: [20, 0, 500, 0, 1000, -20, 2000, 0, 20000, 0], accuracy: 'high' });
  near(at([g], 1000), -20, 1.5, 'Graphic EQ');
  near(filterResponse(graphicFilter('graphic-eq', g.params as Params, SR), SR, 8000), 0, 0.05, 'Graphic EQ elsewhere');
  near(at([fx('express-graphic-eq', { b6: 12, accuracy: 'high' })], 900), 12, 1, 'ExpressFX Graphic EQ');
  near(at([fx('resonant-filter', { frequency: 1000, resonance: 0, mix: 1, type: 'low', filterOrder: 'second' })], 100), 0, 0.2, 'the low-pass passes lows');
  assert.ok(at([fx('resonant-filter', { frequency: 500, resonance: 0, mix: 1, type: 'low', filterOrder: 'fourth' })], 4000) < -50);
  near(at([fx('express-eq', { bass: 12, mid: 0, treble: 0, mix: 1 })], 40), 12, 0.5, 'ExpressFX bass');
});

test('Dynamics hold the levels they are set to', () => {
  const level = (kind: string, q: Params, input: number) => dB(rms(run([fx(kind, q)], 0, 96000, tone(500, 10 ** (input / 20)))[0], 60000, 90000) * Math.SQRT2);
  near(level('express-dynamics', { threshold: -18, ratio: 2, attack: 1, release: 500, autoGain: false }, -6), -12, 0.6, '2:1 above −18 dB');
  near(level('express-dynamics', { threshold: -6, ratio: 50, attack: 1, release: 500, autoGain: false }, 0), -6, 0.5, 'a limiter at −6 dB');
  near(level('graphic-dynamics', { curve: [-84, -84, -12, -12, 0, -12], attack: 1, release: 100, autoGain: false }, 0), -12, 0.3, 'the drawn limiter');
  assert.ok(level('noise-gate', { threshold: -20, attack: 1, release: 20 }, -40) < -100, 'below the gate: silence');
  near(level('noise-gate', { threshold: -20, attack: 1, release: 20 }, -10), -10, 0.1, 'above it: the sound');
  near(level('studio-gate', { threshold: -20, range: 12, release: 20, filterType: 'off', highPass: 0 }, -40), -52, 0.3, 'lowered by the range');
  // Maximizers: nothing leaves above their output level.
  const peak = (kind: string, q: Params) => { const [l, r] = run([fx(kind, q)], 0, 48000); return Math.max(...[...l, ...r].map(Math.abs)); };
  assert.ok(peak('studio-limiter', { threshold: -12, output: -1, makeup: true, shape: 1 }) <= 10 ** (-1 / 20) + 1e-6);
  assert.ok(peak('wave-hammer', { bypass: true, maxThreshold: -12, maxOutput: -3 }) <= 10 ** (-3 / 20) + 1e-6);
});

test('Delays and modulation keep their times, and every loop ends', () => {
  const click = (from: number, n: number) => { const b = new Float32Array(n); if (from <= 0 && -from < n) b[-from] = 1; return [b, b.slice()] as const; };
  const [l, r] = run([fx('stereo-delay', { mode: 'digital', sync: false, left: 100, right: 150, feedback: 0, damping: 0, lowCut: 10, mix: 1 })], 0, 9600, click);
  assert.equal(l.indexOf(Math.max(...l)), 4800);
  assert.equal(r.indexOf(Math.max(...r)), 7200);
  const [t] = run([fx('multi-tap-delay', { dry: -80, wet: 0, taps: 1, t1gain: 1, t1delay: 50 })], 0, 4800, click);
  near(t.indexOf(Math.max(...t)), (50 + 0.123) * 48, 1.5, 'the tap and its nudge');
  for (const [kind, q] of [['chorus-flanger', { feedback: 1 }], ['stereo-delay', { mode: 'analog', sync: false, left: 50, right: 50, feedback: 1, mix: 1 }], ['stereo-delay', { mode: 'bucket', sync: false, left: 50, right: 50, feedback: 0.9, mix: 1, noise: -100 }], ['multi-tap-delay', { feedback: 1.5, wet: 0 }], ['phaser', { feedback: 1 }], ['studio-reverb', { time: 1 }]] as [string, Params][]) {
    const burst = (from: number, n: number) => { const [a, b] = sound(from, n); for (let i = 9600; i < n; i++) a[i] = b[i] = 0; return [a, b] as const; };
    const [x] = run([fx(kind, q)], 0, SR * 12, burst);
    assert.ok(rms(x, SR * 11) < rms(x, SR) * 0.75 + 1e-6, `${kind}: its loop fades`);
    assert.ok(rms(x, SR * 11) < 0.5, kind);
  }
  const [st] = run([fx('express-stutter', { silence: 50, sound: 50, mix: 1 })], 0, 9600, (_f, n) => [new Float32Array(n).fill(1), new Float32Array(n).fill(1)] as const);
  assert.ok(st[1200] === 1 && st[3600] === 0 && st[6000] === 1);
  const [am] = run([fx('express-amplitude-modulation', { rate: 1, depth: 1, mix: 1 })], 0, 48000, (_f, n) => [new Float32Array(n).fill(1), new Float32Array(n).fill(1)] as const);
  near(am[12000], 1, 1e-3, 'the wave\'s top');
  assert.equal(am[36000], 0, 'the wave\'s bottom');
});

test('Dither rounds to its bits; Audio Restoration lowers steady noise and mends a click', () => {
  const [l] = run([fx('dither', { depth: 'b8', noise: 'triangular', shaping: 'off' })], 0, 4800);
  assert.ok(l.every((v) => Number.isInteger(v * 128)));
  const hiss = (from: number, n: number) => { const b = Float32Array.from({ length: n }, (_, i) => 0.01 * ((Math.sin((from + i) * 78.233) * 43758.5453) % 1)); return [b, b.slice()] as const; };
  const [x] = run([fx('express-audio-restoration', { reduction: 24, floor: -96, above: 100 })], 0, SR * 4, hiss);
  assert.ok(dB(rms(x, SR * 2, SR * 3.5) / rms(hiss(0, SR * 4)[0])) < -10, 'steady noise comes down');
  const clicked = (from: number, n: number) => { const [a, b] = tone(200, 0.3)(from, n); const c = 24000 - from; if (c >= 0 && c < n) { a[c] = 1; b[c] = 1; } return [a, b] as const; };
  const [y] = run([fx('express-audio-restoration', { reduction: 0, clicks: 10 })], 0, 48000, clicked);
  assert.ok(Math.max(...y.subarray(23900, 24100).map(Math.abs)) < 0.35, 'the click is gone');
});

test('Tempo sync: a flange, a tremolo and each side of a delay take a note', () => {
  const s = createProject().settings;
  const q = (kind: string, p: Params) => withTempo([fx(kind, p)], s)[0].params as Params;
  near(Number(q('flange-wah-wah', { sync: true, note: 'n13', multiplier: 2 }).rate), 1, 1e-9, 'two quarters at 120');
  near(Number(q('tremolo-pan', { sync: true, note: 'n13' }).rate), 2, 1e-9);
  const d = q('stereo-delay', { sync: true, leftNote: 'n10', rightNote: 'n13' });
  near(Number(d.left), 250, 1e-9);
  near(Number(d.right), 500, 1e-9);
});

test('Time Stretch: the length changes, the pitch does not, and pieces are the same wherever a segment starts', () => {
  const [l, r] = tone(440)(0, 96000);
  const st = stretchBy(1.5, stretchWindow('a19'), SR);
  const [a] = runStretch(st, l, r, 0, 0, 120000);
  let crossings = 0;
  for (let i = 24001; i < 120000; i++) if (a[i - 1] < 0 && a[i] >= 0) crossings++;
  near(crossings / (96000 / SR), 440, 3, 'still 440 Hz');
  near(rms(a, 12000, 110000), rms(l, 0, 96000), 0.02, 'as loud');
  const from = 48000;
  const [i0, i1] = stretchReach(st, from, from + 9600);
  const [b] = runStretch(st, l.subarray(Math.max(0, i0), i1), r.subarray(Math.max(0, i0), i1), Math.max(0, i0), from, from + 9600);
  near(rms(b), rms(l), 0.02, 'a segment of its own');
  // A compressed sound ends early.
  const [c] = runStretch(stretchBy(0.5, 50, SR), l, r, 0, 0, 96000);
  assert.ok(rms(c, 60000) === 0 && rms(c, 0, 40000) > 0.3);
});

test('The corrected Pitch Shift is tape-speed sound for half a piece, then keeps the length; the old one stays and is changed on request', () => {
  const old = fx('pitch-shift-fx', { semitones: 7, preserve: true, mode: 'a19' });
  assert.equal(stagesOf([old])[0].kind, 'preserve', 'as it sounded');
  const now = upgradeAudioEffect(old);
  assert.deepEqual([now.kind, now.id, now.params], ['pitch-shift-2', old.id, old.params]);
  const [st] = stagesOf([now], SR);
  assert.ok(st.kind === 'stretch' && st.hop === 1200 && st.ratio === 2 ** (7 / 12));
  assert.equal(stagesOf([fx('pitch-shift-2', { semitones: 7 })])[0].kind, 'resample', 'without Preserve duration it is a tape');
  assert.ok(!AUDIO_EFFECT_KINDS.includes('pitch-shift-fx'));
});

test('Values in VEGAS\'s order become settings', () => {
  assert.deepEqual(valuesOf('dither', [0, 3, 2]), { depth: 'b8', noise: 'triangular', shaping: 'loudness' });
  assert.deepEqual(valuesOf('graphic-dynamics', [2, -84, -84, 0, -6, 5, 100, 1, 1, 0]), { curve: [-84, -84, 0, -6], attack: 5, release: 100, output: 1, autoGain: true, sync: false });
  assert.equal(valuesOf('tube-stage', [0, 0, 0, 0, 0, 1, 2, 1]).stages, '2');
});

test('Native records of the new plug-ins: settings by their places, switches and graphs; damaged ones are not read', () => {
  const dx = (words: number[], floats = false) => { const b = new Uint8Array(16 + 4 * words.length); const d = new DataView(b.buffer); words.forEach((w, i) => (floats ? d.setFloat32(16 + 4 * i, w, true) : d.setInt32(16 + 4 * i, w, true))); return b; };
  const map = (g: string, b: Uint8Array) => { const notes: MapNote[] = []; const e = mapAudioFx(g, b, false, notes); return e && { kind: e.kind, bypass: e.bypass, q: e.params as Params, notes: notes.map((x) => x.code) }; };
  const gate = map('B97C0F23-196D-11D1-B99B-00A0C9053912', dx([5, 250, -325]))!;
  assert.deepEqual([gate.kind, gate.q.threshold, gate.q.attack, gate.q.release, gate.notes], ['noise-gate', -32.5, 5, 250, ['audio-layout']]);
  const flange = map('F09F6980-7845-11D0-AEBC-00A0C9053912', dx([2, -800, 0, 500, 70, 3000, 50, 1, 13, 2000, 1]))!;
  assert.deepEqual([flange.q.effect, flange.q.dry, flange.q.rate, flange.q.depth, flange.q.center, flange.q.resonance, flange.q.note, flange.q.multiplier, flange.q.sync, flange.bypass], ['wah', -80, 0.5, 0.7, 3000, 0.5, 'n13', 2, true, true]);
  const taps = new Array(34).fill(0); taps[24] = 2; taps[0] = 17; taps[1] = 250; taps[8] = 91; taps[9] = -50; taps[16] = -100; taps[17] = 40; taps[31] = 30; taps[32] = 10;
  const mt = map('7298A3E0-78EE-11D0-AEBC-00A0C9053912', dx(taps))!;
  assert.deepEqual([mt.q.taps, mt.q.t1delay, mt.q.t1gain, mt.q.t1pan, mt.q.t2delay, mt.q.t2gain, mt.q.t2pan, mt.q.modDepth, mt.q.modRate], [2, 17, 0.91, -1, 250, -0.5, 0.4, 0.3, 1]);
  const gd = new Array(42).fill(0); [0, 50, 1000, 1, 1, -840, -840, -120, -120, 0, -120].forEach((v, i) => { gd[i] = v; }); gd[37] = 3;
  assert.deepEqual(map('F3B8E880-B4E0-11D0-AEBC-00A0C9053912', dx(gd))!.q.curve, [-84, -84, -12, -12, 0, -12]);
  const eq = new Array(151).fill(0); eq[0] = 2; eq[149] = 2; eq[150] = 15; eq[21] = 0; eq[22] = -500; eq[23] = 10000; eq[24] = 202;
  const ge = map('8B7226EE-4584-11D1-B4CB-00A0C9270A10', dx(eq))!;
  assert.deepEqual([ge.q.accuracy, ge.q.output, (ge.q.curve as number[]).map((v) => Math.round(v * 10) / 10)], ['high', 1.5, [20, -60, 20000, 6]]);
  const ts = new Uint8Array(16 + 12); const td = new DataView(ts.buffer); td.setFloat64(16, 11000, true); td.setInt32(24, 18, true);
  const st = map('B97C0F22-196D-11D1-B99B-00A0C9053912', ts)!;
  assert.deepEqual([st.q.mode, st.q.length], ['a19', 110]);
  const program = (v: number[]) => { const b = new Uint8Array(56 + 4 * v.length); const d = new DataView(b.buffer); b.set([...'CcnK'].map((c) => c.charCodeAt(0)), 0); b.set([...'FxCk'].map((c) => c.charCodeAt(0)), 8); d.setUint32(24, v.length); v.forEach((x, i) => d.setFloat32(56 + 4 * i, x)); return b; };
  const v = new Array(27).fill(0.5); v[0] = 1; v[3] = 0.5; v[10] = 0;
  const de = map('4D583238-1767-B5FF-024A-0007E95D36FA', program(v))!;
  assert.deepEqual([de.kind, de.bypass, de.q.input, de.q.frequency, de.q.reduction, de.q.listen], ['deesser', false, 0, 7000, 18, false]);
  near(Number(de.q.q), 0.1 + 1.9 * 0.1, 1e-6, 'its middle lies a tenth of the way');
  assert.equal(map('4D583238-1767-B5FF-024A-0007E95D36FA', program(v).fill(0, 0, 4)), null);
  assert.equal(map('F3B8E880-B4E0-11D0-AEBC-00A0C9053912', dx([1, 2, 3])), null);
  for (const kind of AUDIO_KINDS_026) if (kind !== 'pitch-shift-2') assert.ok(audioNames.includes(kind), `${kind} is read from VEGAS projects`);
});
