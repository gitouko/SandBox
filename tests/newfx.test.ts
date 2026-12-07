/**
 * 0.2.2 effects: Gaussian Blur, Linear Blur and Deform (CPU reference, which the GPU check page
 * compares with the shaders), Track Noise Gate, Track Compressor and Track EQ (DSP and the
 * neutral fast path), and their native mappings.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyImage, blurSigma, createEffect, deformSource, gaussianSigmas, type Effect } from '../src/core/effects.ts';
import { activeChain, applyAudioChain, createAudioEffect, neutralEffect, statefulChain, type AudioEffect } from '../src/core/audioEffects.ts';
import { mapAudioFx, mapVideoFx, TRACK_COMPRESSOR, TRACK_EQ, TRACK_NOISE_GATE, type MapNote, type NativeFx } from '../src/core/veg/nativeFx.ts';
import { TICKS_PER_SECOND } from '../src/core/time.ts';

type Picture = { w: number; h: number; px: Float64Array };
function picture(w: number, h: number, f: (x: number, y: number) => [number, number, number, number]): Picture {
  const px = new Float64Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(f(x, y), (y * w + x) * 4);
  return { w, h, px };
}
const at = (p: Picture, x: number, y: number) => [...p.px.subarray((y * p.w + x) * 4, (y * p.w + x) * 4 + 4)];
const fx = (kind: Effect['kind'], params: Record<string, unknown>) => createEffect(kind, params as never);

test('Gaussian Blur: VEGAS\'s reach-to-sigma relation, symmetric spread, constant pictures unchanged, channels kept', () => {
  // A reach of 120.96 px (the default range on a 1920 frame) is a sigma of about 36.79 (BananaV's measurement).
  assert.ok(Math.abs(blurSigma(120.96) - 36.79) < 0.01);
  assert.equal(gaussianSigmas({ horizontal: 0, vertical: 0, red: true, green: true, blue: true, alpha: true }, 100, 50), null, 'no range: changes nothing');
  const dot = picture(21, 21, (x, y) => (x === 10 && y === 10 ? [1, 1, 1, 1] : [0, 0, 0, 1]));
  const out = applyImage(dot, fx('gaussian-blur', { horizontal: 0.1, vertical: 0.1 }));
  assert.ok(at(out, 10, 10)[0] < 1 && at(out, 12, 10)[0] > 0, 'the dot spreads');
  assert.ok(Math.abs(at(out, 12, 10)[0] - at(out, 8, 10)[0]) < 1e-9 && Math.abs(at(out, 10, 12)[0] - at(out, 10, 8)[0]) < 1e-9, 'symmetric');
  const flat = picture(9, 7, () => [0.3, 0.5, 0.7, 1]);
  const same = applyImage(flat, fx('gaussian-blur', { horizontal: 0.3, vertical: 0.2 }));
  assert.ok(Array.from(same.px).every((v, i) => Math.abs(v - flat.px[i]) < 1e-9), 'a constant picture (edges held) stays');
  const red = applyImage(dot, fx('gaussian-blur', { horizontal: 0.1, vertical: 0.1, green: false, blue: false }));
  assert.equal(at(red, 12, 10)[1], 0, 'green is not blurred');
  assert.ok(at(red, 12, 10)[0] > 0, 'red is');
});

test('Linear Blur: spreads along its angle only; no amount changes nothing', () => {
  const dot = picture(31, 31, (x, y) => (x === 15 && y === 15 ? [1, 1, 1, 1] : [0, 0, 0, 1]));
  const across = applyImage(dot, fx('linear-blur', { angle: 0, amount: 0.1 }));
  assert.ok(at(across, 18, 15)[0] > 1e-3, 'along the row');
  assert.ok(at(across, 15, 18)[0] < 1e-9, 'not across it');
  const down = applyImage(dot, fx('linear-blur', { angle: 90, amount: 0.1 }));
  assert.ok(at(down, 15, 18)[0] > 1e-3 && at(down, 18, 15)[0] < 1e-9, '90°: up and down');
  const none = applyImage(dot, fx('linear-blur', { angle: 30, amount: 0 }));
  assert.deepEqual(Array.from(none.px), Array.from(dot.px));
});

test('Deform: neutral at amount 0, shears slant, squeezes narrow an edge, the background shows outside', () => {
  const base = { amount: 1, centerImage: false, background: [0, 0, 0, 0], squeezeLeft: 0, squeezeRight: 0, squeezeTop: 0, squeezeBottom: 0, shearHorizontal: 0, shearVertical: 0, curveLeft: 0, curveRight: 0, curveTop: 0, curveBottom: 0 } as const;
  assert.deepEqual(deformSource(30, 40, 100, 80, { ...base, amount: 0, shearHorizontal: 1 } as never), [30, 40]);
  assert.deepEqual(deformSource(30, 40, 100, 80, base as never), [30, 40], 'nothing set: the picture as it is');
  // Shear horizontal 0.3: the bottom row reads from further left than the top row.
  const top = deformSource(50, 0.5, 100, 80, { ...base, shearHorizontal: 0.3 } as never)!;
  const bottom = deformSource(50, 79.5, 100, 80, { ...base, shearHorizontal: 0.3 } as never)!;
  assert.ok(bottom[0] < top[0] - 25, `${top} ${bottom}`);
  // Squeeze top: the top row narrows, so its edge pixels show nothing (background) while the bottom row is whole.
  assert.equal(deformSource(2, 1, 100, 80, { ...base, squeezeTop: 0.8 } as never), null);
  assert.ok(deformSource(2, 79, 100, 80, { ...base, squeezeTop: 0.8 } as never));
  const img = picture(20, 16, () => [0.5, 0.5, 0.5, 1]);
  const out = applyImage(img, fx('deform', { ...base, squeezeTop: 0.8, background: [1, 0, 0, 1] }));
  assert.deepEqual(at(out, 0, 0), [1, 0, 0, 1], 'background where the picture no longer reaches');
  // Center image keeps the deformed middle in the middle.
  const c = deformSource(50, 40, 100, 80, { ...base, shearHorizontal: 0.6, centerImage: true } as never)!;
  assert.ok(Math.hypot(c[0] - 50, c[1] - 40) < 1e-6, `${c}`);
});

const SR = 48000;
const TPS = TICKS_PER_SECOND / SR;
function run(chain: AudioEffect[], input: (i: number) => number, n: number): Float32Array {
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let i = 0; i < n; i++) { l[i] = input(i); r[i] = input(i); }
  applyAudioChain(chain, 0, n, TPS, l, r);
  return l;
}
const peak = (a: Float32Array, from: number, to: number) => { let m = 0; for (let i = from; i < to; i++) m = Math.max(m, Math.abs(a[i])); return m; };
const sine = (amp: number, hz = 1000) => (i: number) => amp * Math.sin((2 * Math.PI * hz * i) / SR);

test('Track Noise Gate: silences sound below the threshold, passes sound above, opens and closes over time', () => {
  const gate = createAudioEffect('track-gate', { threshold: -30, attack: 1, release: 50 });
  const quiet = run([gate], sine(0.01), SR / 2);
  assert.ok(peak(quiet, SR / 4, SR / 2) < 1e-4, 'below −30 dB: closed');
  const loud = run([gate], sine(0.5), SR / 2);
  assert.ok(peak(loud, SR / 4, SR / 2) > 0.49, 'above: open');
  // A loud burst then silence: the gate closes over the release, not at once.
  const burst = run([gate], (i) => (i < SR / 4 ? sine(0.5)(i) : sine(0.01)(i)), SR);
  assert.ok(peak(burst, SR / 4, SR / 4 + 100) > 0.009, 'still open just after the burst (the 20 ms hold)');
  const mid = peak(burst, SR / 4 + SR / 10, SR / 4 + SR / 10 + 100);
  assert.ok(mid > 1e-4 && mid < 0.005, `closing over the release: ${mid}`);
  assert.ok(peak(burst, SR / 4 + (2 * SR) / 5, SR) < 1e-5, 'closed after several release times');
  // A tone just above the threshold does not flutter: the gain stays open through its zero crossings.
  const near = run([gate], sine(0.04, 100), SR / 2);
  assert.ok(Math.abs(peak(near, SR / 4, SR / 2) - 0.04) < 1e-3);
  assert.ok(neutralEffect(createAudioEffect('track-gate')), 'VEGAS\'s default (−80 dB) changes nothing');
});

test('Track Compressor: static curve after settling, ratio 1 neutral, auto gain, smooth knee', () => {
  const comp = createAudioEffect('track-compressor', { threshold: -20, ratio: 4, attack: 1, release: 50, autoGain: false });
  const out = run([comp], sine(1), SR);
  // 0 dBFS peaks, 20 dB over: 15 dB of reduction → about −15 dBFS peaks.
  const db = 20 * Math.log10(peak(out, SR / 2, SR));
  assert.ok(Math.abs(db + 15) < 0.5, `${db}`);
  const quiet = run([comp], sine(0.05), SR);
  assert.ok(Math.abs(peak(quiet, SR / 2, SR) - 0.05) < 1e-3, 'below the threshold: unchanged');
  const made = run([createAudioEffect('track-compressor', { threshold: -20, ratio: 4, attack: 1, release: 50, autoGain: true })], sine(1), SR);
  assert.ok(Math.abs(20 * Math.log10(peak(made, SR / 2, SR))) < 0.5, 'auto gain brings full scale back');
  assert.ok(neutralEffect(createAudioEffect('track-compressor')), '1:1 changes nothing');
  const soft = run([createAudioEffect('track-compressor', { threshold: -20, ratio: 4, attack: 1, release: 50, autoGain: false, smooth: true })], sine(0.1), SR);
  assert.ok(peak(soft, SR / 2, SR) < 0.1, 'the soft knee reduces just at the threshold');
});

test('Track EQ: bands and shelves at their gains; defaults neutral; neutral chains skip the mixer\'s segments', () => {
  const eq = createAudioEffect('track-eq', { b1gain: 0, b2gain: 6, b2freq: 1000, b3gain: 0, b4gain: 0 });
  const tone = run([eq], sine(0.1, 1000), SR);
  assert.ok(Math.abs(20 * Math.log10(peak(tone, SR / 2, SR) / 0.1) - 6) < 0.3, 'a 6 dB band at its center');
  for (const roll of ['6', '12', '18', '24']) {
    const low = createAudioEffect('track-eq', { b1gain: -12, b1freq: 1000, b1rolloff: roll, b2on: false, b3on: false, b4on: false });
    const bass = run([low], sine(0.1, 40), SR);
    assert.ok(Math.abs(20 * Math.log10(peak(bass, SR / 2, SR) / 0.1) + 12) < 1, `low shelf ${roll} dB/oct: −12 dB well below its frequency`);
    const treble = run([low], sine(0.1, 15000), SR);
    assert.ok(Math.abs(20 * Math.log10(peak(treble, SR / 2, SR) / 0.1)) < 1, `low shelf ${roll}: highs untouched`);
  }
  const defaults = [createAudioEffect('track-gate'), createAudioEffect('track-eq'), createAudioEffect('track-compressor')];
  assert.ok(defaults.every(neutralEffect));
  assert.equal(statefulChain(defaults), false, 'VEGAS\'s default track chain costs nothing');
  assert.equal(activeChain(defaults), false);
});

test('native track plug-ins: settings read by their layout; the bypass word only where the record has it', () => {
  const rec = (words: number[], floats?: number[]) => {
    const b = new Uint8Array(16 + 4 * words.length);
    const dv = new DataView(b.buffer);
    words.forEach((w, i) => dv.setInt32(16 + 4 * i, w, true));
    floats?.forEach((f, i) => dv.setFloat32(16 + 4 * i, f, true));
    return b;
  };
  const notes: MapNote[] = [];
  const gate = mapAudioFx(TRACK_NOISE_GATE, rec([3, 100, -800, 0, -1]), false, notes)!;
  assert.deepEqual(gate.params, { threshold: -80, attack: 3, release: 100 });
  assert.equal(gate.bypass, false);
  assert.equal(mapAudioFx(TRACK_NOISE_GATE, rec([3, 100, -300, -1]), false, notes)!.bypass, false, 'VEGAS 8: the last word is the end mark, not a bypass');
  const comp: { params: Record<string, unknown> } = mapAudioFx(TRACK_COMPRESSOR, rec([0, 0, 0, 0, 0, 0, 1, 0, 0, 0, -1], [0, 0, -18, 2, 15, 250]), false, notes)!;
  assert.deepEqual([comp.params.threshold, comp.params.ratio, comp.params.attack, comp.params.release, comp.params.autoGain], [-18, 2, 15, 250, true]);
  // scan.veg's Track EQ: a −15 dB low shelf at 80 Hz, the other bands off (VEGAS 8 layout).
  const eq: { params: Record<string, unknown>; bypass: boolean } = mapAudioFx(TRACK_EQ, rec([-150, 0, 0, 0, 10, 10, 10, 10, 80, 300, 1000, 5000, 1, 2, 2, 3, 1, 1, 1, 1, 1, 0, 0, 0, 0, -1]), false, notes)!;
  assert.deepEqual([eq.params.b1gain, eq.params.b1freq, eq.params.b1mode, eq.params.b1on, eq.params.b2on], [-15, 80, 'low', true, false]);
  assert.equal(eq.bypass, false);
  assert.ok(notes.some((n) => n.code === 'track-eq-legacy'));
});

test('native Gaussian and Linear Blur: OFX parameters and the legacy Linear Blur candidate', () => {
  const ofx = (plugin: string, params: NativeFx['params']): NativeFx => ({ plugin: `com.sonycreativesoftware:${plugin}`, layout: 'ofx', bypass: false, params, keys: {}, nativeKeys: [] });
  const notes: MapNote[] = [];
  const g: { params: Record<string, unknown> } = mapVideoFx(ofx('gaussianblur', { HorizontalRange: 0.17, VerticalRange: 0.01, Channels: 0, R: 1, G: 1, B: 0, A: 1 }), 'gaussian-blur', notes)!;
  assert.deepEqual([g.params.horizontal, g.params.vertical, g.params.blue], [0.17, 0.01, false]);
  const l = mapVideoFx(ofx('linearblur', { Angle: 60, Amount: 0.2 }), 'linear-blur', notes)!;
  assert.deepEqual(l.params, { angle: 60, amount: 0.2 });
  assert.deepEqual(notes.filter((n) => n.code === 'fx-param-unmapped'), []);
  const two = (a: number, b: number) => { const d = new Uint8Array(16); const v = new DataView(d.buffer); v.setFloat64(0, a, true); v.setFloat64(8, b, true); return d; };
  const legacy = mapVideoFx({ plugin: '8DBE8301-D9A5-4FD5-8901-1D8BF4D3A6C0', layout: 'native-legacy', bypass: false, params: {}, keys: {}, data: two(0, 0.05), nativeKeys: [{ time: 0, curve: 0, data: two(0, 0.05) }, { time: 1000, curve: 0, data: two(0, 0) }] }, 'linear-blur', notes)!;
  assert.deepEqual(legacy.params, { angle: 0, amount: 0.05 });
  assert.deepEqual(legacy.anim?.amount?.map((k) => [k.time, k.value]), [[0, 0.05], [1000, 0]]);
  assert.equal(legacy.anim?.angle, undefined, 'a value that does not change is not animated');
});
