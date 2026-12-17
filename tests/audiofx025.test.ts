/**
 * 0.2.5's audio effects measured with controlled signals: Amplitude Modulation (levels, rate,
 * the right channel's lag), Simple Delay (echo times, 30 dB in the decay time), Parametric EQ
 * (the response it shows is the one it has, no latency, linear phase), Gapper/Snipper (what is
 * inserted and cut); tempo sync; histories between keyframes; and that blocks, seeks and region
 * renders give the same samples.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAudioChain, chainAhead, createAudioEffect, effectHistory, neutralEffect, type AudioEffect } from '../src/core/audioEffects.ts';
import { AUDIO_PRESETS_025, fft, gapFade, gapPos, gapReach, gapStage, peqAhead, peqResponse } from '../src/core/audioFx025.ts';
import { setEventAudioEffects, setMasterEffects, setTrack } from '../src/core/edit.ts';
import { NOTES, noteSeconds, withTempo } from '../src/core/tempo.ts';
import { componentById } from '../src/core/components.ts';
import { createProject, type Project } from '../src/core/model.ts';
import type { Params } from '../src/core/params.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { sampleTicks } from '../src/core/time.ts';
import { mapAudioFx, AMPLITUDE_MODULATION, CHORUS, GAPPER_SNIPPER, PARAMETRIC_EQ, SIMPLE_DELAY, type MapNote } from '../src/core/veg/nativeFx.ts';
import { SR, maxDiff, mix, mixBlocks, oneEvent, pcmOf, peak, rms } from './audio024.ts';

const TPS = sampleTicks(SR);
const sine = (f: number, a = 0.5) => (i: number) => a * Math.sin((2 * Math.PI * f * i) / SR);
const db = (x: number) => 20 * Math.log10(x);
function run(chain: AudioEffect[], n: number, f: (i: number) => number, start = 0): [Float32Array, Float32Array] {
  const l = new Float32Array(n);
  for (let i = 0; i < n; i++) l[i] = f(i);
  const r = l.slice();
  applyAudioChain(chain, start, n, TPS, l, r);
  return [l, r];
}
const P = (fx: AudioEffect) => fx.params as Params;
const withRuler = (p: Project, ruler: Partial<NonNullable<Project['settings']['ruler']>>): Project => ({ ...p, settings: { ...p.settings, ruler: { format: 'time-frames', start: 0, bpm: 120, beatsPerMeasure: 4, beatNote: 4, ...ruler } } });

test('Amplitude Modulation: the level follows the graph from 0 dB to the amplitude, at the frequency', () => {
  const square = createAudioEffect('amplitude-modulation', { graph: [0, 0, 500, 0, 501, -100, 1000, -100], frequency: 5, amplitude: -20 });
  const [l, r] = run([square], SR, () => 0.5);
  // Five cycles of 0.2 s: 0.1 s at 0 dB, 0.1 s at −20 dB.
  for (let c = 0; c < 5; c++) {
    assert.ok(Math.abs(l[Math.round((c * 0.2 + 0.05) * SR)] - 0.5) < 1e-6);
    assert.ok(Math.abs(l[Math.round((c * 0.2 + 0.15) * SR)] - 0.05) < 1e-6);
  }
  assert.equal(maxDiff(l, r), 0, 'no lag at 0 %');
  // Halfway down the graph is half the amplitude in dB, and −80 dB at the bottom is silence.
  const flat = createAudioEffect('amplitude-modulation', { graph: [0, -50, 1000, -50], amplitude: -48 });
  assert.ok(Math.abs(db(run([flat], 100, () => 1)[0][50]) + 24) < 1e-3);
  const mute = createAudioEffect('amplitude-modulation', { graph: [0, -100, 1000, -100], amplitude: -80 });
  assert.equal(peak(run([mute], 100, () => 1)[0]), 0);
  // Stereo pan 100 %: the right channel is half a cycle behind.
  const apart = createAudioEffect('amplitude-modulation', { ...P(square), pan: 1 });
  const [al, ar] = run([apart], SR, () => 0.5);
  for (let i = 0; i < SR / 2; i += 997) if (i % (SR / 10) > 200) assert.ok(Math.abs(ar[i + SR / 10] - al[i]) < 0.01 || Math.abs((i % 4800) - 4800) < 60, `${i}`);
  assert.ok(Math.abs(ar[100] - 0.05) < 1e-6 && Math.abs(al[100] - 0.5) < 1e-6);
  // Dry and wet add; the low-pass softens only the modulated sound.
  const both = createAudioEffect('amplitude-modulation', { graph: [0, 0, 1000, 0], dry: 0, wet: -6 });
  assert.ok(Math.abs(run([both], 10, () => 0.25)[0][5] - 0.25 * (1 + 10 ** (-6 / 20))) < 1e-6);
  const soft = createAudioEffect('amplitude-modulation', { graph: [0, 0, 1000, 0], lowPass: true, lowFreq: 400 });
  assert.ok(Math.abs(db(rms(run([soft], SR, sine(400))[0], SR / 2) / rms(run([], SR, sine(400))[0], SR / 2)) + 3) < 0.1, '−3 dB at the start frequency');
  assert.ok(neutralEffect(createAudioEffect('amplitude-modulation', { dry: 0, wet: -80 })));
});

test('Simple Delay: one echo at the delay time, or many that fall 30 dB in the decay time', () => {
  const one = createAudioEffect('simple-delay', { dry: 0, wet: -6, time: 0.25, multiple: false });
  const [l] = run([one], SR, (i) => (i === 0 ? 1 : 0));
  const half = 10 ** (-6 / 20);
  assert.equal(l[0], 1);
  assert.ok(Math.abs(l[SR / 4] - half) < 1e-6);
  assert.equal(peak(l, SR / 4 + 1), 0, 'a single echo');
  const many = createAudioEffect('simple-delay', { dry: -80, wet: 0, time: 0.1, multiple: true, decay: 1 });
  const [m] = run([many], 2 * SR, (i) => (i === 0 ? 1 : 0));
  assert.equal(m[0], 0);
  for (let k = 1; k <= 15; k++) assert.ok(Math.abs(db(m[k * 4800]) - -3 * (k - 1)) < 0.01, `echo ${k}: ${db(m[k * 4800])} dB`);
  // Exact copies: nothing between the echoes, however often they go round.
  let between = 0;
  for (let i = 0; i < m.length; i++) if (i % 4800) between = Math.max(between, Math.abs(m[i]));
  assert.equal(between, 0);
  // Its history reaches to −96 dB: 3.2 decay times and one delay.
  assert.ok(Math.abs(effectHistory(many) - (0.1 + 3.2 + 0.03)) < 1e-6, `${effectHistory(many)}`);
  // A tiny delay time still needs its whole decay.
  assert.ok(effectHistory(createAudioEffect('simple-delay', { time: 0.001, multiple: true, decay: 10 })) > 31.9);
});

test('fft: forward and back is the same signal; a tone is one bin', () => {
  const re = new Float64Array(256).map((_, i) => Math.cos((2 * Math.PI * 9 * i) / 256));
  const im = new Float64Array(256);
  fft(re, im, -1);
  assert.ok(Math.abs(re[9] - 128) < 1e-9 && Math.abs(re[10]) < 1e-9);
  fft(re, im, 1);
  for (let i = 0; i < 256; i++) assert.ok(Math.abs(re[i] / 256 - Math.cos((2 * Math.PI * 9 * i) / 256)) < 1e-12);
});

test('Parametric EQ: tones come out at the levels its graph shows; no latency; linear phase', () => {
  const cases: Params[] = [...AUDIO_PRESETS_025['parametric-eq'].map((x) => x.params), { style: 'band', frequency: 1000, width: 1, amount: 12, output: -3, accuracy: 'low' }, { style: 'high-shelf', frequency: 3000, width: 2, amount: 6, output: 0, accuracy: 'medium' }];
  for (const params of cases) {
    const fx = createAudioEffect('parametric-eq', params);
    for (const hz of [60, 200, 500, 800, 1500, 3000, 6000, 12000]) {
      const shown = peqResponse(P(fx), SR, hz);
      const [l] = run([fx], SR, sine(hz));
      const got = db(rms(l, SR / 4, (3 * SR) / 4) / (0.5 / Math.SQRT2));
      assert.ok(Math.abs(got - shown) < (shown < -35 ? 1.5 : 0.35), `${JSON.stringify(params)} at ${hz} Hz: ${got.toFixed(2)} dB, shown ${shown.toFixed(2)}`);
    }
  }
  // The presets do what their names say.
  const at = (name: string, hz: number) => peqResponse(P(createAudioEffect('parametric-eq', AUDIO_PRESETS_025['parametric-eq'].find((x) => x.name === name)!.params)), SR, hz);
  assert.ok(Math.abs(at('200 Hz high-pass', 60) + 15) < 0.5 && Math.abs(at('200 Hz high-pass', 1000)) < 0.1);
  assert.ok(at('Hiss removal', 10000) < -38 && Math.abs(at('Hiss removal', 2000)) < 0.1);
  assert.ok(Math.abs(at('Phone line', 100) + 25) < 1 && Math.abs(at('Phone line', 800)) < 0.1 && Math.abs(at('Phone line', 5000) + 25) < 1);
  assert.ok(Math.abs(at('Remove 1500 Hz by 25 dB', 1500) + 25) < 0.5 && Math.abs(at('Remove 1500 Hz by 25 dB', 400)) < 0.1);
  // An impulse stays where it is, its ringing the same before and after.
  const [x] = run([createAudioEffect('parametric-eq', { amount: 12, frequency: 2000 })], 8192, (i) => (i === 4000 ? 1 : 0));
  let top = 0; for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > Math.abs(x[top])) top = i;
  assert.equal(top, 4000);
  for (let d = 1; d < 256; d++) assert.ok(Math.abs(x[4000 - d] - x[4000 + d]) < 1e-6);
  assert.ok(peak(x, 0, 4000 - 256) < 1e-12, 'no further than half the filter (rounding apart)');
  assert.ok(neutralEffect(createAudioEffect('parametric-eq', { amount: 0 })));
  assert.equal(chainAhead([createAudioEffect('parametric-eq', { accuracy: 'high' }), createAudioEffect('parametric-eq')]), peqAhead('high') + peqAhead('medium'));
  // −60 dB is silence.
  assert.equal(peak(run([createAudioEffect('parametric-eq', { amount: 1, output: -60 })], SR / 10, sine(500))[0]), 0);
});

test('Gapper/Snipper: silence after every piece, or sound cut after it; the pieces\' edges fade', () => {
  const gap = gapStage({ effect: 'gapper', frequency: 10, length: 0.05, fade: 0 }, SR);
  assert.deepEqual([gap.piece, gap.event], [4800, 2400]);
  assert.deepEqual([0, 4799, 4800, 7199, 7200, 11999, 12000].map((j) => gapPos(gap, j)), [0, 4799, -1, -1, 4800, 9599, -1]);
  const cut = gapStage({ effect: 'snipper', frequency: 10, length: 0.05, fade: 10 }, SR);
  assert.deepEqual([0, 4799, 4800, 9599, 9600].map((j) => gapPos(cut, j)), [0, 4799, 7200, 11999, 14400]);
  // 10 % of the piece at each edge.
  assert.ok(gapFade(cut, 0) < 0.01 && Math.abs(gapFade(cut, 240) - 0.5) < 0.01 && gapFade(cut, 480) === 1 && gapFade(cut, 4799) < 0.01);
  for (const st of [gap, cut]) for (const [a, b] of [[0, 100], [4000, 9000], [100000, 160000]]) {
    const [x, y] = gapReach(st, a, b);
    for (let j = a; j < b; j += 13) { const i = gapPos(st, j); assert.ok(i < 0 || (i >= x && i < y)); }
  }
  // Through an event: the sound arrives late by the gaps, and the event keeps its length.
  const base = oneEvent(1);
  const ev = base.tracks.find((t) => t.type === 'audio')!.events[0];
  const p = setEventAudioEffects(base, ev.id, [createAudioEffect('gapper-snipper', { effect: 'gapper', frequency: 10, length: 0.05, fade: 0 })]);
  const ramp = pcmOf({ a: { seconds: 1, f: (i) => i / SR / 2 } });
  const [l] = mix(p, ramp, 0, 2 * SR);
  assert.ok(Math.abs(l[7200 + 100] - (4800 + 100) / SR / 2) < 1e-6);
  assert.equal(peak(l, 4800, 7200), 0);
  assert.equal(peak(l, SR), 0, 'cut at the event\'s end');
  // In a chain with other effects, and from any starting point.
  const q = setEventAudioEffects(base, ev.id, [createAudioEffect('gain', { gain: -6 }), createAudioEffect('gapper-snipper'), createAudioEffect('simple-delay', { time: 0.05 })]);
  const tone = pcmOf({ a: { seconds: 1, f: sine(440) } });
  const whole = mix(q, tone, 0, SR)[0];
  assert.equal(maxDiff(whole.slice(20000, 30000), mix(q, tone, 20000, 10000)[0]), 0);
  assert.throws(() => parseProjectFile(serializeProject({ ...base, tracks: base.tracks.map((t) => (t.type === 'audio' ? { ...t, audioEffects: [createAudioEffect('gapper-snipper')] } : t)) }, 't')), /effect|kind/i, 'never on a track');
});

test('Blocks, seeks, regions and every scope give the same samples', () => {
  const chain = () => [
    createAudioEffect('amplitude-modulation', { frequency: 3.3, lowPass: true, dry: -20 }), createAudioEffect('simple-delay', { time: 0.13, multiple: true, decay: 0.6 }),
    createAudioEffect('parametric-eq', { amount: 9, frequency: 900, accuracy: 'high' }), createAudioEffect('parametric-eq', { amount: -9, frequency: 3000, accuracy: 'low' }),
  ];
  const pcm = pcmOf({ a: { seconds: 6, f: (i) => 0.4 * Math.sin(i * 0.05) + 0.2 * Math.sin(i * 0.31) } });
  const base = oneEvent(6, 0.5);
  const track = base.tracks.find((t) => t.type === 'audio')!;
  const scopes: [string, Project][] = [
    ['event', setEventAudioEffects(base, track.events[0].id, chain())], ['track', setTrack(base, track.id, { audioEffects: chain() })], ['master', setMasterEffects(base, chain())],
  ];
  for (const [name, p] of scopes) {
    const n = 5 * SR;
    const [l, r] = mix(p, pcm, SR, n);
    assert.ok(peak(l) > 0.05, name);
    const [bl, br] = mixBlocks(p, pcm, SR, n, [512, 733, 4096, 31]);
    assert.ok(maxDiff(l, bl) < 1e-6 && maxDiff(r, br) < 1e-6, `${name}: blocks`);
    // A fresh project object (nothing cached), a region from deep inside.
    const again = parseProjectFile(serializeProject(p, 'test')).project;
    assert.deepEqual(again, JSON.parse(JSON.stringify(p)));
    const [sl] = mix(again, pcm, SR + 3.7 * SR, SR);
    assert.ok(maxDiff(l.slice(3.7 * SR, 4.7 * SR), sl) < 2e-5, `${name}: seek ${maxDiff(l.slice(3.7 * SR, 4.7 * SR), sl)}`);
  }
  // The filter hears what follows: an impulse right after a segment boundary rings before it.
  const eq = setTrack(oneEvent(6), track.id, {});
  const t2 = eq.tracks.find((t) => t.type === 'audio')!;
  const p2 = setTrack(eq, t2.id, { audioEffects: [createAudioEffect('parametric-eq', { amount: 12, frequency: 500, accuracy: 'high' })] });
  const [x] = mix(p2, pcmOf({ a: { seconds: 6, f: (i) => (i === 4 * SR + 10 ? 0.5 : 0) } }), 4 * SR - 600, 1300);
  for (let d = 1; d < 600; d++) assert.ok(Math.abs(x[610 - d] - x[610 + d]) < 1e-6, `symmetric across the boundary at ${d}`);
});

test('Automation: a moving equalizer and modulation are functions of project time', () => {
  const eq = { ...createAudioEffect('parametric-eq', { amount: 0.1 }), anim: { amount: [{ time: 0, interp: 'linear', value: -20 }, { time: 2 * SR * TPS, interp: 'linear', value: 20 }], frequency: [{ time: 0, interp: 'linear', value: 1000 }] } } as AudioEffect;
  const [l] = run([eq], 2 * SR, sine(1000, 0.05));
  const level = (s: number) => db(rms(l, s * SR - 960, s * SR + 960) / (0.05 / Math.SQRT2));
  assert.ok(Math.abs(level(0.5) + 10) < 0.5 && Math.abs(level(1)) < 0.5 && Math.abs(level(1.5) - 10) < 0.5, `${level(0.5)} ${level(1)} ${level(1.5)}`);
  const am = { ...createAudioEffect('amplitude-modulation', { amplitude: -20 }), anim: { frequency: [{ time: 0, interp: 'linear', value: 2 }, { time: 2 * SR * TPS, interp: 'linear', value: 6 }] } } as AudioEffect;
  const whole = run([am], 2 * SR, () => 0.5)[0];
  const part = run([am], SR / 2, () => 0.5, SR)[0];
  assert.ok(maxDiff(whole.slice(SR, SR * 1.5), part) < 1e-6);
});

test('Histories look between keyframes: a delay that shortens while its feedback rises lasts longest halfway', () => {
  const base = createAudioEffect('chorus', { delay: 100, feedback: 0, depth: 1 });
  const keyed = { ...base, anim: { delay: [{ time: 0, interp: 'linear', value: 100 }, { time: SR * TPS, interp: 'linear', value: 1 }], feedback: [{ time: 0, interp: 'linear', value: 0 }, { time: SR * TPS, interp: 'linear', value: 0.8 }] } } as AudioEffect;
  const ends = Math.max(effectHistory(createAudioEffect('chorus', { delay: 100, feedback: 0, depth: 1 })), effectHistory(createAudioEffect('chorus', { delay: 1, feedback: 0.8, depth: 1 })));
  let longest = 0;
  for (let k = 0; k <= 1000; k++) longest = Math.max(longest, effectHistory(createAudioEffect('chorus', { delay: 100 - 99 * (k / 1000), feedback: 0.8 * (k / 1000), depth: 1 })));
  assert.ok(longest > 2 * ends, `halfway ${longest}, at the keys ${ends}`);
  assert.ok(effectHistory(keyed) >= longest * 0.995, `${effectHistory(keyed)} covers ${longest}`);
  assert.ok(effectHistory(keyed) < longest * 1.1);
});

test('Tempo sync: notes at the project\'s tempo and meter; the chorus swings at the note\'s period', () => {
  const p = withRuler(createProject(), { bpm: 150 });
  assert.equal(NOTES.length, 19);
  assert.ok(Math.abs(noteSeconds('n13', 1, p.settings) - 0.4) < 1e-12);
  assert.ok(Math.abs(noteSeconds('n10', 3, p.settings) - 0.6) < 1e-12);
  assert.ok(Math.abs(noteSeconds('n18', 2, withRuler(p, { bpm: 150, beatsPerMeasure: 3 }).settings) - 2.4) < 1e-12, 'two measures of three beats');
  assert.ok(Math.abs(noteSeconds('n13', 1, withRuler(p, { bpm: 150, beatNote: 8 }).settings) - 0.8) < 1e-12, 'the beat is an eighth: a quarter is two');
  // The measured swing: a tone through a fully wet, single-voice chorus; its delay's period is the note's.
  const period = (bpm: number, note: string, multiplier: number): number => {
    const q = withRuler(createProject(), { bpm });
    const fx = createAudioEffect('chorus', { dry: -60, wet: 0, size: 1, rate: 7.77, depth: 0.5, delay: 10, sync: true, note, multiplier });
    const chain = withTempo([fx], q.settings);
    assert.equal(withTempo([fx], q.settings) === chain, false);
    const keep = [fx];
    assert.equal(withTempo(keep, q.settings), withTempo(keep, q.settings), 'the same object while nothing changes');
    const [l] = run(chain, 6 * SR, sine(1000));
    // Local frequency from zero crossings; its slow swing by autocorrelation.
    const rate = 500;
    const f = new Float64Array(6 * rate);
    let last = -1; let cur = 1000;
    for (let i = 1; i < l.length; i++) {
      if (l[i - 1] <= 0 && l[i] > 0) { const c = i - l[i] / (l[i] - l[i - 1]); if (last >= 0) cur = SR / (c - last); last = c; }
      f[Math.floor((i * rate) / SR)] = cur - 1000;
    }
    // (Normalized, so that a window of a broken number of cycles does not shift the peak.)
    const corr = (lag: number) => { let s = 0; let e = 0; for (let i = rate; i < 3 * rate; i++) { s += f[i] * f[i + lag]; e += f[i + lag] * f[i + lag]; } return s / Math.sqrt(e); };
    let best = 0; let bestAt = 0;
    const want = 1 / Number((chain[0].params as Params).rate);
    for (let lag = Math.round(want * rate * 0.6); lag < want * rate * 1.4; lag++) { const v = corr(lag); if (v > best) { best = v; bestAt = lag; } }
    return bestAt / rate;
  };
  assert.ok(Math.abs(period(120, 'n13', 1) - 0.5) < 0.004);
  assert.ok(Math.abs(period(150, 'n13', 1) - 0.4) < 0.004);
  assert.ok(Math.abs(period(120, 'n11', 2) - 0.75) < 0.004, `two dotted eighths: ${period(120, 'n11', 2)}`);
});

test('Tempo sync through the mixer: changing the project\'s tempo changes the echo, in every scope, without a stale segment', () => {
  const pcm = pcmOf({ a: { seconds: 1, f: (i) => (i === 100 ? 0.5 : 0) } });
  const base = withRuler(oneEvent(1), { bpm: 120 });
  const track = base.tracks.find((t) => t.type === 'audio')!;
  const fx = () => [createAudioEffect('simple-delay', { dry: 0, wet: 0, time: 3, sync: true, note: 'n10', multiplier: 1 })];
  for (const p of [setEventAudioEffects(base, track.events[0].id, fx()), setTrack(base, track.id, { audioEffects: fx() }), setMasterEffects(base, fx())]) {
    const echo = (q: Project) => { const [l] = mix(q, pcm, 0, SR); let at = 0; for (let i = 200; i < SR; i++) if (Math.abs(l[i]) > Math.abs(l[at] * (at > 0 ? 1 : 0))) at = i; return (at - 100) / SR; };
    assert.equal(echo(p), 0.25);
    assert.equal(echo(withRuler(p, { bpm: 100 })), 0.3);
    assert.equal(echo(p), 0.25);
  }
});

test('Components: factory presets within range; projects keep every setting; older formats refuse the new kinds', () => {
  for (const [kind, presets] of Object.entries(AUDIO_PRESETS_025)) {
    const c = componentById(kind, 'audio-fx')!;
    assert.equal(c.presets.length, presets.length + 1);
    for (const x of presets) { const fx = createAudioEffect(kind as AudioEffect['kind'], x.params); for (const [k, v] of Object.entries(x.params)) assert.deepEqual(P(fx)[k], v, `${kind} ${x.name} ${k}`); }
  }
  assert.equal(componentById('eq', 'audio-fx')!.name, '4-Band EQ');
  assert.equal(componentById('parametric-eq', 'audio-fx')!.name, 'Parametric EQ');
  const p = setTrack(oneEvent(1), oneEvent(1).tracks[0].id, {});
  const t = p.tracks.find((x) => x.type === 'audio')!;
  const q = setTrack(p, t.id, { audioEffects: [createAudioEffect('parametric-eq')] });
  const doc = JSON.parse(serializeProject(q, 'test'));
  doc.version = 10;
  assert.throws(() => parseProjectFile(JSON.stringify(doc)));
});

test('Native records: the four plug-ins and tempo sync', () => {
  const rec = (words: Record<number, number>, n: number) => { const b = new Uint8Array(16 + n * 4); const d = new DataView(b.buffer); for (const [i, v] of Object.entries(words)) d.setInt32(16 + 4 * Number(i), v, true); return b; };
  const map = (id: string, words: Record<number, number>, n: number, notes: MapNote[] = []) => mapAudioFx(id, rec(words, n), false, notes)!;
  assert.deepEqual(P(map(GAPPER_SNIPPER, { 0: 200000, 1: 750, 2: 15, 3: 1 }, 5)), { effect: 'snipper', frequency: 20, length: 0.075, fade: 15 });
  assert.deepEqual(P(map(PARAMETRIC_EQ, { 0: 2, 1: 800, 2: 20, 3: -250, 4: 0, 5: 1 }, 7)), { style: 'band-pass', frequency: 800, width: 2, amount: -25, output: 0, accuracy: 'medium' });
  const notes: MapNote[] = [];
  const d = map(SIMPLE_DELAY, { 0: 1, 1: 400, 2: 20, 3: -30, 4: -90, 6: 10, 7: 2000, 8: 1, 9: 13, 10: 1000, 11: 0 }, 12, notes);
  assert.deepEqual([P(d).multiple, P(d).time, P(d).decay, P(d).wet, P(d).dry, P(d).sync, P(d).note, P(d).multiplier, P(d).decaysync], [true, 0.4, 2, -3, -9, true, 'n10', 2, false]);
  assert.ok(notes.some((n) => n.code === 'tempo-sync' && n.status === 'inferred'));
  const graph: Record<number, number> = {}; [0, 0, 500, 0, 501, -100, 1000, -100].forEach((v, i) => { graph[9 + i] = v; });
  const a = map(AMPLITUDE_MODULATION, { 0: 400, 1: 0, 2: 25, 3: 1, 4: -480, 5: 6500, 6: 0, 7: -800, 8: 4, ...graph, 73: 1 }, 77);
  assert.deepEqual([a.bypass, P(a).pan, P(a).blend, P(a).amplitude, P(a).frequency, P(a).wet, P(a).dry, P(a).graph], [true, 0.25, true, -48, 6.5, 0, -80, [0, 0, 500, 0, 501, -100, 1000, -100]]);
  const bad: MapNote[] = [];
  const c = map(CHORUS, { 1: -60, 2: -44, 3: 3, 6: 400, 7: 800, 8: 3, 10: 5000, 13: 77, 14: 1000, 15: 1 }, 17, bad);
  assert.equal(P(c).sync, false);
  assert.ok(bad.some((n) => n.status === 'partial'), 'an unknown note keeps the free rate, and says so');
});
