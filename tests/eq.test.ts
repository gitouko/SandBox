/**
 * 0.1.5 Parametric EQ: the band filters' responses, and the mixer's segment
 * processing, which makes the output independent of how a mix is split into
 * blocks (playback, region and full renders compute the same samples).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAudioChain, createAudioEffect, eqBand, type Biquad } from '../src/core/audioEffects.ts';
import { EQ_SEGMENT, mixInto } from '../src/audio/mixer.ts';
import type { PcmCache } from '../src/audio/pcm.ts';
import { addAsset, insertMedia, setTrack, splitEvents } from '../src/core/edit.ts';
import { createProject, type Project } from '../src/core/model.ts';
import { TICKS_PER_SECOND } from '../src/core/time.ts';
import { asset, S } from './helpers.ts';

const SR = 48000;
const TPS = TICKS_PER_SECOND / SR;

/** |H| in dB at `f` Hz. */
function responseDb(c: Biquad, f: number, sr = SR): number {
  const w = (2 * Math.PI * f) / sr;
  const [b0, b1, b2, a1, a2] = c;
  const re = (x0: number, x1: number, x2: number) => x0 + x1 * Math.cos(-w) + x2 * Math.cos(-2 * w);
  const im = (x1: number, x2: number) => x1 * Math.sin(-w) + x2 * Math.sin(-2 * w);
  const num = Math.hypot(re(b0, b1, b2), im(b1, b2));
  const den = Math.hypot(re(1, a1, a2), im(a1, a2));
  return 20 * Math.log10(num / den);
}

test('band filters: a peak has its gain at its center and none far away; shelves reach their gain on their side', () => {
  for (const g of [-12, -3, 6, 18]) {
    const peak = eqBand('peak', 1000, g, 1, SR)!;
    assert.ok(Math.abs(responseDb(peak, 1000) - g) < 1e-9, `peak ${g} dB at its center`);
    assert.ok(Math.abs(responseDb(peak, 20)) < 0.1 && Math.abs(responseDb(peak, 20000)) < 0.3, `peak ${g} dB far away`);
    const low = eqBand('low', 200, g, 1, SR)!;
    assert.ok(Math.abs(responseDb(low, 5) - g) < 0.05 && Math.abs(responseDb(low, 15000)) < 0.05, `low shelf ${g} dB`);
    assert.ok(Math.abs(responseDb(low, 200) - g / 2) < 1e-6, 'a shelf is half its gain at its frequency');
    const high = eqBand('high', 4000, g, 1, SR)!;
    assert.ok(Math.abs(responseDb(high, 23000) - g) < 0.2 && Math.abs(responseDb(high, 20)) < 0.05, `high shelf ${g} dB`);
  }
  assert.equal(eqBand('peak', 1000, 0, 1, SR), null, '0 dB changes nothing');
});

test('an EQ at 0 dB leaves the sound exactly as it was; a boost changes it', () => {
  const l = Float32Array.from({ length: 4800 }, (_, i) => Math.sin(i / 7) * 0.3);
  const r = l.map((x) => -x);
  const fx = createAudioEffect('eq');
  const l2 = l.slice();
  const r2 = r.slice();
  applyAudioChain([fx], 0, l.length, TPS, l2, r2);
  assert.deepEqual(l2, l);
  assert.deepEqual(r2, r);
  applyAudioChain([createAudioEffect('eq', { b2gain: 12 })], 0, l.length, TPS, l2, r2);
  assert.notDeepEqual(l2, l);
});

/** A PcmCache stand-in: one chunk holding a deterministic test signal (a chord with noise). */
function fakePcm(seconds: number): PcmCache {
  const n = SR * seconds;
  const l = new Float32Array(n);
  let seed = 7;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    l[i] = 0.2 * Math.sin((2 * Math.PI * 110 * i) / SR) + 0.15 * Math.sin((2 * Math.PI * 1500 * i) / SR) + 0.05 * (seed / 0x7fffffff - 0.5);
  }
  const chunk = { l, r: l.map((x, i) => x * (i % 2 ? 1 : 0.9)), lastUsed: 0 };
  return { rateOf: () => SR, chunkAt: (_id: string, i: number) => (i >= 0 && i < n ? { chunk, base: 0 } : null) } as unknown as PcmCache;
}

function eqProject(): Project {
  let p = createProject();
  p = addAsset(p, asset('a', 'audio', 20, { video: undefined, audio: { sampleRate: SR, channels: 2, codec: 'pcm' } }));
  p = insertMedia(p, 'a', 1.3 * S).project;
  const track = p.tracks.find((t) => t.type === 'audio')!;
  const eq = createAudioEffect('eq', { b1gain: 9, b1freq: 60, b1width: 0.6, b3gain: -10, b3freq: 1500, b3width: 0.3, b4gain: 4 });
  // Animated: the low-mid sweeps from 300 Hz to 3 kHz.
  (eq as { anim?: unknown }).anim = { b2gain: [{ time: 0, interp: 'linear', value: 0 }, { time: 12 * S, interp: 'linear', value: 15 }], b2freq: [{ time: 0, interp: 'linear', value: 300 }, { time: 12 * S, interp: 'linear', value: 3000 }] };
  return setTrack(p, track.id, { audioEffects: [createAudioEffect('gain', { gain: -3 }), eq, createAudioEffect('pan', { pan: 0.3 })] });
}

function mixIn(p: Project, pcm: PcmCache, start: number, total: number, blocks: number[]): Float32Array[] {
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  let at = 0;
  let k = 0;
  while (at < total) {
    const n = Math.min(total - at, blocks[k++ % blocks.length]);
    assert.equal(mixInto(p, pcm, start + at, n, L.subarray(at, at + n), R.subarray(at, at + n)), false);
    at += n;
  }
  return [L, R];
}

test('segment processing: any block partition and any starting point give exactly the same samples', () => {
  const p = eqProject();
  const pcm = fakePcm(25);
  const total = SR * 14;
  const whole = mixIn(p, pcm, 0, total, [total]);
  for (const blocks of [[128], [4096], [441, 1000, 77, 9000], [SR * EQ_SEGMENT - 1, 3]]) {
    const parts = mixIn(eqProject(), pcm, 0, total, blocks);
    assert.deepEqual(parts, whole, `blocks ${blocks.join(',')}`);
  }
  // A region starting mid-segment (a seek, a region render) is the same as the full mix there.
  const start = Math.round(SR * 6.37);
  const region = mixIn(eqProject(), pcm, start, SR * 3, [1024]);
  assert.deepEqual(region[0], whole[0].subarray(start, start + SR * 3));
  // The EQ is doing something, and nothing is heard before the event's pre-roll reaches it.
  const plain = mixIn(setTrack(p, p.tracks.find((t) => t.type === 'audio')!.id, { audioEffects: [] }), pcm, 0, total, [total]);
  let diff = 0;
  for (let i = 0; i < total; i++) diff = Math.max(diff, Math.abs(plain[0][i] - whole[0][i]));
  assert.ok(diff > 0.05);
  assert.ok(whole[0].subarray(0, Math.round(1.3 * SR)).every((x) => x === 0));
});

test('the segment joins match the continuous filter closely (no clicks)', () => {
  // Continuous reference: the chain run once from long before the event.
  const p = eqProject();
  const pcm = fakePcm(25);
  const total = SR * 14;
  const [L] = mixIn(p, pcm, 0, total, [total]);
  const track = p.tracks.find((t) => t.type === 'audio')!;
  const ref = setTrack(p, track.id, { audioEffects: [] });
  const [rl, rr] = mixIn(ref, pcm, 0, total, [total]);
  applyAudioChain(track.audioEffects!, 0, total, TPS, rl, rr);
  // (The reference skips the safety clipper; these levels stay below its knee.)
  let worst = 0;
  for (let i = 0; i < total; i++) worst = Math.max(worst, Math.abs(L[i] - rl[i]));
  assert.ok(worst < 1e-4, `largest difference from a continuous run ${worst}`);
});

test('splitting the event (a split chain) changes nothing in an EQ\'d track', () => {
  const p = eqProject();
  const pcm = fakePcm(25);
  const id = p.tracks.find((t) => t.type === 'audio')!.events[0].id;
  const q = splitEvents(p, [id], 5.55 * S).project;
  const total = SR * 12;
  assert.deepEqual(mixIn(q, pcm, 0, total, [5000]), mixIn(p, pcm, 0, total, [total]));
});
