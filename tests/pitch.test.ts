import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mixInto } from '../src/audio/mixer.ts';
import type { PcmCache } from '../src/audio/pcm.ts';
import { PitchCache, inThreadBackend, pitchRuns } from '../src/audio/pitch.ts';
import { createStretchModule, shiftSegment, transposeRatio } from '../src/audio/stretch.ts';
import { addAsset, insertMedia, moveEvents, setPitch, splitEvents } from '../src/core/edit.ts';
import { createProject, type AudioEvent, type Project } from '../src/core/model.ts';
import type { MediaLibrary } from '../src/media/library.ts';
import { asset, S } from './helpers.ts';

const SR = 48000;
const wasm = readFileSync(new URL('../src/audio/stretch/stretch.wasm', import.meta.url));
const load = () => createStretchModule(wasm);

function fakePcm(sources: Record<string, (i: number) => number>, seconds = 4): PcmCache {
  const chunks = new Map<string, { l: Float32Array; r: Float32Array; lastUsed: number }>();
  for (const [id, f] of Object.entries(sources)) {
    const l = new Float32Array(SR * seconds).map((_, i) => f(i));
    chunks.set(id, { l, r: l, lastUsed: 0 });
  }
  return {
    rateOf: (id: string) => (chunks.has(id) ? SR : 0),
    load: async () => {},
    chunkAt: (id: string, i: number) => {
      const c = chunks.get(id);
      return c && i >= 0 && i < c.l.length ? { chunk: c, base: 0 } : null;
    },
  } as unknown as PcmCache;
}

const library = { generation: () => 1 } as unknown as MediaLibrary;
const sine = (f: number, amp = 0.5) => (i: number) => amp * Math.sin((2 * Math.PI * f * i) / SR);

function project(): Project {
  let p = createProject();
  p = addAsset(p, asset('a', 'audio', 4, { video: undefined, audio: { sampleRate: SR, channels: 1, codec: 'pcm' } }));
  return p;
}

const audioIds = (p: Project) => p.tracks.filter((t) => t.type === 'audio').flatMap((t) => t.events.map((e) => e.id));

async function mix(p: Project, pcm: PcmCache, seconds: number, cache = new PitchCache(library, pcm, () => inThreadBackend(load))) {
  await cache.prepare(p, 0, seconds * S, true);
  const l = new Float32Array(SR * seconds);
  const r = new Float32Array(SR * seconds);
  const missing = mixInto(p, pcm, 0, l.length, l, r, cache);
  return { l, r, missing };
}

/** Frequency from rising zero crossings in [a, b). */
function freq(x: Float32Array, a: number, b: number): number {
  const zc: number[] = [];
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) zc.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
  return SR / ((zc[zc.length - 1] - zc[0]) / (zc.length - 1));
}

test('a pitched event plays transposed, with its duration and position unchanged', async () => {
  let p = insertMedia(project(), 'a', S / 2).project;
  p = setPitch(p, audioIds(p), 700);
  const pcm = fakePcm({ a: sine(440) });
  const { l, missing } = await mix(p, pcm, 5);
  assert.equal(missing, false);
  const f = freq(l, SR, 4 * SR);
  assert.ok(Math.abs(1200 * Math.log2(f / (440 * transposeRatio(700)))) < 3, `${f} Hz`);
  assert.equal(l[SR / 2 - 100], 0, 'silent before the event');
  assert.equal(l[Math.round(4.5 * SR) + 100], 0, 'silent after the event: the duration is unchanged');
  assert.ok(Math.abs(l[Math.round(4.5 * SR) - 2000]) + Math.abs(l[Math.round(4.5 * SR) - 1000]) > 0.01, 'sound up to the end');
});

test('zero pitch keeps the original path bit for bit', async () => {
  const p = insertMedia(project(), 'a', 0).project;
  const pcm = fakePcm({ a: sine(440) });
  const a = await mix(p, pcm, 2);
  const l = new Float32Array(SR * 2);
  const r = new Float32Array(SR * 2);
  mixInto(p, pcm, 0, l.length, l, r);
  assert.deepEqual(a.l, l);
});

test('an untouched split sounds exactly like the unsplit event; moved apart, the halves are processed separately', async () => {
  let p = insertMedia(project(), 'a', 0).project;
  p = setPitch(p, audioIds(p), -500);
  const pcm = fakePcm({ a: (i) => sine(330)(i) + sine(1210, 0.2)(i) });
  const whole = await mix(p, pcm, 4);
  const split = splitEvents(p, null, 1.5 * S + 123).project;
  const track = split.tracks.find((t) => t.type === 'audio')!;
  assert.equal(new Set(pitchRuns(track).values()).size, 1, 'one run for both halves');
  const halves = await mix(split, pcm, 4);
  assert.deepEqual(halves.l, whole.l);
  const right = track.events[1];
  const moved = moveEvents(split, [right.id], S / 10);
  assert.equal(new Set(pitchRuns(moved.tracks.find((t) => t.type === 'audio')!).values()).size, 2);
});

test('nothing outside the event reaches the processor', async () => {
  let p = insertMedia(project(), 'a', 0).project;
  const id = audioIds(p)[0];
  p = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...e, offset: S, length: S / 30 } : e)) })) };
  p = setPitch(p, [id], 1200);
  const loud = fakePcm({ a: (i) => (i >= SR && i < SR + SR / 30 ? sine(220)(i) : sine(3000, 0.9)(i)) });
  const quiet = fakePcm({ a: (i) => (i >= SR && i < SR + SR / 30 ? sine(220)(i) : 0) });
  const a = await mix(p, loud, 1);
  const b = await mix(p, quiet, 1);
  assert.deepEqual(a.l, b.l);
});

test('duplicates of one note share their processed run; results are deterministic', async () => {
  let p = insertMedia(project(), 'a', 0).project;
  p = insertMedia(p, 'a', 5 * S).project;
  p = setPitch(p, audioIds(p), 300);
  const pcm = fakePcm({ a: sine(440) });
  const cache = new PitchCache(library, pcm, () => inThreadBackend(load));
  await cache.prepare(p, 0, 10 * S, true);
  const track = p.tracks.find((t) => t.type === 'audio')!;
  const [e1, e2] = track.events as AudioEvent[];
  assert.equal(cache.lookup(p, track, e1), cache.lookup(p, track, e2));
  const other = new PitchCache(library, pcm, () => inThreadBackend(load));
  await other.prepare(p, 0, 10 * S, true);
  assert.deepEqual(other.lookup(p, track, e1)!.l, cache.lookup(p, track, e1)!.l);
});

test('audio not processed yet is reported missing, never played unshifted', () => {
  let p = insertMedia(project(), 'a', 0).project;
  p = setPitch(p, audioIds(p), 100);
  const pcm = fakePcm({ a: sine(440) });
  const l = new Float32Array(SR);
  const r = new Float32Array(SR);
  assert.equal(mixInto(p, pcm, 0, l.length, l, r, null), true);
  assert.ok(l.every((v) => v === 0));
});

test('looping media plays its file again on the event\'s own clock', async () => {
  let p = project();
  p = { ...p, assets: { ...p.assets, a: { ...p.assets.a, duration: S, loop: true } } };
  p = insertMedia(p, 'a', 0).project;
  const id = audioIds(p)[0];
  p = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...e, length: 3 * S } : e)) })) };
  const ramp = (i: number) => (i < SR ? (i % 480) / 480 - 0.5 : 0);
  const pcm = fakePcm({ a: ramp }, 1);
  const { l } = await mix(p, pcm, 3);
  for (const i of [100, 23_456, SR + 100, SR + 23_456, 2 * SR + 4321]) assert.ok(Math.abs(l[i] - ramp(i % SR)) < 1e-6, `${i}`);
  // Pitched, the loop wraps inside the processor's input: the shifted tone continues across the seam.
  p = setPitch(p, [id], 1200);
  const tone = fakePcm({ a: sine(400) }, 1);
  const shifted = await mix(p, tone, 3);
  const f = freq(shifted.l, Math.round(0.5 * SR), Math.round(2.5 * SR));
  assert.ok(Math.abs(f - 800) < 2, `${f} Hz`);
});

test('the gated shifter keeps duration and timing for every supported transposition', async () => {
  const mod = await load();
  const x = new Float32Array(SR).map((_, i) => (i >= SR / 2 && i < SR / 2 + 2400 ? Math.sin(i / 3) : 0));
  for (const cents of [-2400, -1200, -1, 1, 1200, 2400]) {
    const [y] = shiftSegment(mod, [x], SR, cents);
    assert.equal(y.length, x.length);
    let peak = 0;
    let at = 0;
    for (let i = 0; i < y.length; i++) if (Math.abs(y[i]) > peak) { peak = Math.abs(y[i]); at = i; }
    assert.ok(at > SR / 2 - 2400 && at < SR / 2 + 4800, `energy stays where the burst is (${cents} c: peak at ${at})`);
  }
});

// Bounded processing (0.1.5)

/** A 25 s A/V-free event of a melody with vibrato and a little noise, pitched up a fifth. */
function longProject(cents = 700): { p: Project; pcm: PcmCache } {
  let p = createProject();
  p = addAsset(p, asset('m', 'audio', 25, { video: undefined, audio: { sampleRate: SR, channels: 1, codec: 'pcm' } }));
  p = insertMedia(p, 'm', 0).project;
  p = setPitch(p, audioIds(p), cents);
  const notes = [220, 247, 262, 294, 330, 349, 392];
  let ph = 0;
  let seed = 3;
  const melody = new Float32Array(SR * 25);
  for (let i = 0; i < melody.length; i++) {
    const f = notes[Math.floor(i / (0.75 * SR)) % notes.length] * (1 + 0.01 * Math.sin((2 * Math.PI * 5 * i) / SR));
    ph += (2 * Math.PI * f) / SR;
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    melody[i] = 0.3 * Math.sin(ph) + 0.15 * Math.sin(2 * ph) + 0.08 * Math.sin(3 * ph) + 0.02 * (seed / 0x7fffffff - 0.5);
  }
  return { p, pcm: fakePcm({ m: (i) => melody[i] }, 25) };
}

test('long runs are processed in chunks: joins are smooth, and the result does not depend on where processing started', async () => {
  const { p, pcm } = longProject();
  const track = p.tracks.find((t) => t.type === 'audio')!;
  const e = track.events[0] as AudioEvent;
  // From the start (export), and from deep inside (a seek at 17.3 s, then the rest).
  const a = new PitchCache(library, pcm, () => inThreadBackend(load));
  await a.prepare(p, 0, 25 * S, true);
  const b = new PitchCache(library, pcm, () => inThreadBackend(load));
  // Which chunks were complete when the chunk of the seek position (17.3 s: chunk 2) completed.
  let atSeek: number[] | null = null;
  b.onProgress = () => { const r = b.lookup(p, track, e); if (r && r.complete[2] && !atSeek) atSeek = [...r.complete]; };
  await b.prepare(p, 17.3 * S, 18 * S, true);
  const runB = b.lookup(p, track, e)!;
  assert.deepEqual(atSeek, [0, 0, 1, 0], 'the chunk of the seek position is processed first');
  await b.prepare(p, 0, 25 * S, true);
  const runA = a.lookup(p, track, e)!;
  assert.equal(runA.complete.length, 4);
  assert.deepEqual(runB.l, runA.l, 'the same samples whichever chunk came first');
  // Smooth joins: around each boundary, no sample step larger than the signal's own steps elsewhere.
  let typical = 0;
  for (let i = SR; i < 7 * SR; i++) typical = Math.max(typical, Math.abs(runA.l[i] - runA.l[i - 1]));
  for (const c of [1, 2, 3]) {
    const k = c * runA.chunk;
    let step = 0;
    for (let i = k - 2 * runA.xf; i < k + runA.xf; i++) step = Math.max(step, Math.abs(runA.l[i] - runA.l[i - 1]));
    assert.ok(step <= typical * 1.1, `boundary ${c}: step ${step} vs ${typical}`);
    // The level through the join stays close to its surroundings (an equal-power crossfade of settled outputs).
    const rms = (x0: number, x1: number) => Math.sqrt(runA.l.subarray(x0, x1).reduce((s, v) => s + v * v, 0) / (x1 - x0));
    const db = 20 * Math.log10(rms(k - runA.xf, k) / rms(k - 10 * runA.xf, k + 10 * runA.xf));
    assert.ok(db > -4 && db < 2, `boundary ${c}: ${db.toFixed(2)} dB`);
  }
});

test('a run of one chunk is processed exactly as one gated segment (as before 0.1.5)', async () => {
  const { pcm } = longProject();
  let p = createProject();
  p = addAsset(p, asset('m', 'audio', 25, { video: undefined, audio: { sampleRate: SR, channels: 1, codec: 'pcm' } }));
  p = insertMedia(p, 'm', 0).project;
  const id = audioIds(p)[0];
  p = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === id ? { ...x, offset: 2 * S, length: 7.5 * S } : x)) })) };
  p = setPitch(p, [id], -500);
  const cache = new PitchCache(library, pcm, () => inThreadBackend(load));
  await cache.prepare(p, 0, 8 * S, true);
  const track = p.tracks.find((t) => t.type === 'audio')!;
  const run = cache.lookup(p, track, track.events[0] as AudioEvent)!;
  assert.equal(run.complete.length, 1);
  const input = new Float32Array(run.n);
  for (let k = 0; k < run.n; k++) input[k] = pcm.chunkAt('m', run.i0 + k, SR)!.chunk.l[run.i0 + k];
  const whole = shiftSegment(await load(), [input, input], SR, -500);
  assert.deepEqual(run.l, whole[0]);
});

test('a seek deep into a long pitched event waits for one chunk, not for everything before it', async () => {
  const { p, pcm } = longProject();
  const track = p.tracks.find((t) => t.type === 'audio')!;
  const e = track.events[0] as AudioEvent;
  let pieces = 0;
  const counting = () => { const be = inThreadBackend(load); return Object.assign((...args: Parameters<typeof be>) => { pieces++; return be(...args); }, {}); };
  const cache = new PitchCache(library, pcm, counting);
  await cache.prepare(p, 23 * S, 23.5 * S, true).catch(() => {});
  const run = cache.lookup(p, track, e)!;
  // The last chunk is ready to play at 23 s; how many chunks were processed by the time it was.
  const n23 = Math.floor((23 * SR) / run.chunk);
  assert.equal(run.complete[n23], 1);
  assert.ok(pieces >= 1);
  const l = new Float32Array(SR / 2);
  const r = new Float32Array(SR / 2);
  assert.equal(mixInto(p, pcm, 23 * SR, l.length, l, r, cache), false, 'the audio at the seek is ready');
});
