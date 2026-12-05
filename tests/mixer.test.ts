import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixInto, softClip } from '../src/audio/mixer.ts';
import type { PcmCache } from '../src/audio/pcm.ts';
import { addAsset, insertMedia, setTrack } from '../src/core/edit.ts';
import { createProject, type Project } from '../src/core/model.ts';
import { asset, S } from './helpers.ts';

/** A PcmCache stand-in holding whole sine waves in one chunk per asset. */
function fakePcm(sources: Record<string, { rate: number; freq: number; amp: number; seconds: number }>): PcmCache {
  const chunks = new Map<string, { l: Float32Array; r: Float32Array; lastUsed: number }>();
  for (const [id, s] of Object.entries(sources)) {
    const n = s.rate * s.seconds;
    const l = new Float32Array(n);
    for (let i = 0; i < n; i++) l[i] = s.amp * Math.sin((2 * Math.PI * s.freq * i) / s.rate);
    chunks.set(id, { l, r: l, lastUsed: 0 });
  }
  return {
    rateOf: (id: string) => sources[id]?.rate ?? 0,
    chunkAt: (id: string, i: number) => {
      const c = chunks.get(id);
      return c && i >= 0 && i < c.l.length ? { chunk: c, base: 0 } : null;
    },
  } as unknown as PcmCache;
}

function audioProject(): Project {
  let p = createProject();
  p = addAsset(p, asset('a', 'audio', 4, { video: undefined, audio: { sampleRate: 48000, channels: 1, codec: 'pcm' } }));
  p = addAsset(p, asset('b', 'audio', 4, { video: undefined, audio: { sampleRate: 44100, channels: 1, codec: 'pcm' } }));
  return p;
}

const rms = (x: Float32Array, a: number, b: number) => Math.sqrt(x.subarray(a, b).reduce((s, v) => s + v * v, 0) / (b - a));

test('the safety clipper leaves normal levels untouched and bounds overs', () => {
  for (const v of [0, 0.3, -0.5, 0.891]) assert.equal(softClip(v), v);
  assert.ok(softClip(1.5) < 1 && softClip(1.5) > 0.95);
  assert.ok(softClip(-40) >= -1);
  assert.ok(softClip(0.95) > softClip(0.9));
});

test('a single event plays at unity gain and source alignment', () => {
  const p = insertMedia(audioProject(), 'a', S).project;
  const pcm = fakePcm({ a: { rate: 48000, freq: 1000, amp: 0.5, seconds: 4 } });
  const l = new Float32Array(48000 * 2);
  const r = new Float32Array(48000 * 2);
  assert.equal(mixInto(p, pcm, 0, l.length, l, r), false);
  assert.equal(l[48000 - 1], 0, 'silence before the event');
  for (const i of [48000, 48000 + 7, 48000 + 1234]) assert.ok(Math.abs(l[i] - 0.5 * Math.sin((2 * Math.PI * 1000 * (i - 48000)) / 48000)) < 1e-6);
});

test('44.1 kHz sources are resampled accurately for this test tone', () => {
  const p = insertMedia(audioProject(), 'b', 0).project;
  const pcm = fakePcm({ b: { rate: 44100, freq: 440, amp: 0.5, seconds: 4 } });
  const l = new Float32Array(48000);
  const r = new Float32Array(48000);
  mixInto(p, pcm, 0, l.length, l, r);
  let err = 0;
  for (let i = 10; i < l.length - 10; i++) err = Math.max(err, Math.abs(l[i] - 0.5 * Math.sin((2 * Math.PI * 440 * i) / 48000)));
  assert.ok(err < 1e-3, `max error ${err}`);
});

test('crossfades stay within +3 dB and return to unity afterwards', () => {
  let p = insertMedia(audioProject(), 'a', 0).project;
  p = insertMedia(p, 'a', 2 * S).project; // overlap 2..4 s
  const pcm = fakePcm({ a: { rate: 48000, freq: 997, amp: 0.25, seconds: 4 } });
  const n = 48000 * 6;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  mixInto(p, pcm, 0, n, l, r);
  const before = rms(l, 48000, 96000);
  // Two copies of one tone are correlated, so equal-power gains can add up to +3 dB at most.
  for (const s of [2.25, 2.5, 3, 3.5, 3.75]) {
    const i = Math.round(s * 48000);
    const w = rms(l, i - 480, i + 480);
    assert.ok(w <= before * Math.SQRT2 + 1e-3, `no more than +3 dB at ${s}s`);
  }
  const after = rms(l, 4.5 * 48000, 5.5 * 48000);
  assert.ok(Math.abs(after - before) < 1e-3);
});

test('track volume, mute and solo shape the mix', () => {
  let p = insertMedia(audioProject(), 'a', 0).project;
  const id = p.tracks[1].id;
  const pcm = fakePcm({ a: { rate: 48000, freq: 500, amp: 0.4, seconds: 4 } });
  const level = (proj: Project) => {
    const l = new Float32Array(4800);
    const r = new Float32Array(4800);
    mixInto(proj, pcm, 0, 4800, l, r);
    return rms(l, 0, 4800);
  };
  const unity = level(p);
  assert.ok(Math.abs(level(setTrack(p, id, { volume: 0.5 })) - unity / 2) < 1e-6);
  assert.equal(level(setTrack(p, id, { mute: true })), 0);
  p = { ...p, tracks: [...p.tracks, { ...p.tracks[1], id: 'other', solo: true, events: [] }] };
  assert.equal(level(p), 0, 'solo on another track silences this one');
});

test('summed overs are softly limited, not wrapped', () => {
  let p = insertMedia(audioProject(), 'a', 0).project;
  p = insertMedia(p, 'a', 0).project;
  p = insertMedia(p, 'a', 0).project;
  const pcm = fakePcm({ a: { rate: 48000, freq: 100, amp: 0.9, seconds: 4 } });
  const l = new Float32Array(48000);
  const r = new Float32Array(48000);
  mixInto(p, pcm, 0, l.length, l, r);
  assert.ok(Math.max(...l) <= 1 && Math.min(...l) >= -1);
  assert.ok(Math.max(...l) > 0.95);
});

test('missing decoded audio is reported and plays as silence', () => {
  const p = insertMedia(audioProject(), 'a', 0).project;
  const empty = { rateOf: () => 48000, chunkAt: () => null } as unknown as PcmCache;
  const l = new Float32Array(100);
  const r = new Float32Array(100);
  assert.equal(mixInto(p, empty, 0, 100, l, r), true);
  assert.ok(l.every((v) => v === 0));
});

test('44.1 kHz high frequencies convert to 48 kHz without audible images', () => {
  // 4-point Hermite left an image of a 15 kHz tone at 18.9 kHz only 14 dB down.
  const p = insertMedia(audioProject(), 'b', 0).project;
  const pcm = fakePcm({ b: { rate: 44100, freq: 15000, amp: 0.5, seconds: 4 } });
  const n = 9600;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  mixInto(p, pcm, 48000, n, l, r);
  // Least-squares fit of the 15 kHz tone; whatever remains is distortion.
  let ss = 0, cc = 0, sc = 0, ys = 0, yc = 0;
  for (let i = 0; i < n; i++) {
    const w = (2 * Math.PI * 15000 * (i + 48000)) / 48000;
    const s = Math.sin(w), c = Math.cos(w);
    ss += s * s; cc += c * c; sc += s * c; ys += l[i] * s; yc += l[i] * c;
  }
  const det = ss * cc - sc * sc;
  const a = (ys * cc - yc * sc) / det;
  const b = (yc * ss - ys * sc) / det;
  let res = 0, sig = 0;
  for (let i = 0; i < n; i++) {
    const w = (2 * Math.PI * 15000 * (i + 48000)) / 48000;
    const fit = a * Math.sin(w) + b * Math.cos(w);
    res += (l[i] - fit) ** 2;
    sig += fit * fit;
  }
  const db = 10 * Math.log10(res / sig);
  assert.ok(db < -60, `residual ${db.toFixed(1)} dB`);
  assert.ok(Math.abs(Math.hypot(a, b) - 0.5) < 0.5 * 0.03, `passband gain ${Math.hypot(a, b)}`);
});
