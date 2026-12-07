/**
 * 0.2.1 retiming: rate and reverse as editing operations (setRate, setReverse, stretchEvents),
 * the source anchor that a rate reset must not lose, and Preserve Pitch.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mixInto } from '../src/audio/mixer.ts';
import type { PcmCache } from '../src/audio/pcm.ts';
import { PitchCache, inThreadBackend, needsRun, runCents } from '../src/audio/pitch.ts';
import { createStretchModule } from '../src/audio/stretch.ts';
import { addAsset, insertMedia, setPreservePitch, setRate, setReverse, slipEvents, splitEvents, stretchEvents, trimEvents } from '../src/core/edit.ts';
import { createProject, eventEnd, sourceRange, sourceTime, MAX_RATE, MIN_RATE, type AudioEvent, type Project, type TimelineEvent } from '../src/core/model.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import type { MediaLibrary } from '../src/media/library.ts';
import { asset, events, S } from './helpers.ts';

const SR = 48000;

/** An A/V clip of `seconds` at 0, grouped, its events `length` long. */
function clip(length = 2 * S, seconds = 20): Project {
  let p = addAsset(createProject(), asset('av', 'video', seconds));
  p = insertMedia(p, 'av', 0).project;
  const ids = events(p).map((e) => e.id);
  return slipEvents(trimEvents(p, ids, 'end', length - events(p)[0].length), ids, 3 * S).project;
}
const video = (p: Project) => events(p).find((e) => e.type === 'video')!;
const audio = (p: Project) => events(p).find((e) => e.type === 'audio')! as AudioEvent;
const ids = (p: Project) => events(p).map((e) => e.id);

test('a rate change keeps the length and the source anchor; resetting it reads the same source again', () => {
  const p = clip();
  const v0 = video(p);
  assert.deepEqual(sourceRange(v0), [3 * S, 5 * S]);
  const fast = setRate(p, [v0.id], 2);
  // Linked: both events of the group change.
  assert.equal(audio(fast).rate, 2);
  const v1 = video(fast);
  assert.equal(v1.length, v0.length);
  assert.deepEqual(sourceRange(v1), [3 * S, 7 * S]);
  // The source keeps its place after a split and a trim at the new rate, and a reset does not jump.
  const split = splitEvents(fast, null, S).project;
  const right = events(split).filter((e) => e.type === 'video' && e.start === S)[0];
  assert.equal(sourceTime(right, S), 5 * S);
  const back = setRate(split, [right.id], 1);
  const r1 = events(back).find((e) => e.id === right.id)!;
  assert.equal(r1.rate, undefined);
  assert.equal(sourceTime(r1, S), 5 * S, 'returning to normal speed keeps the source position');
  assert.equal(sourceTime(r1, S + 1000), 5 * S + 1000);
  // Resetting an event whose clocks agree stores nothing extra (plain events save as before).
  const plain = setRate(fast, [v0.id], 1);
  assert.equal(video(plain).sourceStart, undefined);
  assert.deepEqual(video(plain), { ...v0 });
});

test('reverse reads the same interval backward, and twice restores the event exactly', () => {
  for (const rate of [1, 0.37, 2.5]) {
    const p = setRate(clip(), [video(clip()).id], rate);
    const v0 = video(p);
    const rev = setReverse(p, [v0.id], true);
    const v1 = video(rev);
    assert.equal(v1.reverse, true);
    assert.deepEqual(sourceRange(v1), sourceRange(v0), `rate ${rate}`);
    assert.equal(sourceTime(v1, 0), sourceTime(v0, v0.length) , 'the reversed event starts where the forward one ended');
    const again = setReverse(rev, [v0.id], false);
    assert.deepEqual(video(again), v0, `rate ${rate}: reversing twice`);
  }
});

test('time stretch keeps the source interval and sets the rate from the new length, at either edge', () => {
  const p = clip(2 * S);
  const v0 = video(p);
  const longer = stretchEvents(p, [v0.id], 'end', 2 * S);
  const v1 = video(longer);
  assert.equal(v1.length, 4 * S);
  assert.equal(v1.rate, 0.5);
  assert.deepEqual(sourceRange(v1), sourceRange(v0));
  assert.equal(audio(longer).rate, 0.5, 'linked audio stretches too');
  const fromStart = stretchEvents(p, [v0.id], 'start', S);
  const v2 = video(fromStart);
  assert.equal(v2.start, S);
  assert.equal(eventEnd(v2), eventEnd(v0));
  assert.equal(v2.rate, 2);
  assert.deepEqual(sourceRange(v2), sourceRange(v0));
  // Limits: at least a frame, and rates within MIN_RATE…MAX_RATE.
  const squashed = video(stretchEvents(p, [v0.id], 'end', -10 * S));
  assert.ok(squashed.length >= Math.ceil((2 * S) / MAX_RATE));
  assert.ok((squashed.rate ?? 1) <= MAX_RATE);
  const huge = video(stretchEvents(p, [v0.id], 'end', 1e6 * S));
  assert.ok((huge.rate ?? 1) >= MIN_RATE);
  // A stretched reversed event keeps its interval too.
  const rev = setReverse(p, [v0.id], true);
  const v3 = video(stretchEvents(rev, [v0.id], 'end', 3 * S));
  assert.deepEqual(sourceRange(v3), sourceRange(v0));
  assert.equal(v3.reverse, true);
});

test('the new fields survive saving and reopening exactly', () => {
  let p = clip();
  p = setRate(p, ids(p), 0.75);
  p = setReverse(p, ids(p), true);
  p = setPreservePitch(p, [audio(p).id], false);
  p = setRate(splitEvents(p, null, S).project, [video(p).id], 1);
  const again = parseProject(serializeProject(p, 'test'));
  assert.deepEqual(again, JSON.parse(JSON.stringify(p)));
  assert.equal(audio(again).preservePitch, false);
});

// Preserve Pitch through the real mixer and pitch processing.
const wasm = readFileSync(new URL('../src/audio/stretch/stretch.wasm', import.meta.url));
const library = { generation: () => 1 } as unknown as MediaLibrary;
function fakePcm(f: (i: number) => number, seconds: number): PcmCache {
  const l = new Float32Array(SR * seconds).map((_, i) => f(i));
  const chunk = { l, r: l, lastUsed: 0 };
  return { rateOf: () => SR, load: async () => {}, chunkAt: (_: string, i: number) => (i >= 0 && i < l.length ? { chunk, base: 0 } : null) } as unknown as PcmCache;
}
function freq(x: Float32Array, a: number, b: number): number {
  const zc: number[] = [];
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) zc.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
  return SR / ((zc[zc.length - 1] - zc[0]) / (zc.length - 1));
}
function tone(change: Partial<AudioEvent>): Project {
  let p = addAsset(createProject(), asset('a', 'audio', 8, { video: undefined, audio: { sampleRate: SR, channels: 1, codec: 'pcm' } }));
  p = insertMedia(p, 'a', 0).project;
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, ...change }) as TimelineEvent) })) };
}

test('Preserve Pitch off lets the pitch follow the rate; on keeps it; event pitch adds on top', async () => {
  const pcm = fakePcm((i) => 0.5 * Math.sin((2 * Math.PI * 440 * i) / SR), 8);
  const cases: [Partial<AudioEvent>, number][] = [
    [{ rate: 2, sourceStart: 0, preservePitch: false }, 880],
    [{ rate: 0.5, sourceStart: 0, preservePitch: false }, 220],
    [{ rate: 2, sourceStart: 0 }, 440],
    [{ rate: 0.5, sourceStart: 0, preservePitch: false, pitch: 1200 }, 440],
    [{ rate: 2, sourceStart: 0, pitch: -1200 }, 220],
  ];
  for (const [change, hz] of cases) {
    const p = tone({ length: 3 * S, ...change });
    const e = audio(p);
    assert.equal(needsRun(e), !!e.pitch || e.preservePitch !== false, JSON.stringify(change));
    if (needsRun(e)) assert.equal(runCents(e), e.pitch - (e.preservePitch === false ? 0 : 1200 * Math.log2(e.rate!)));
    const cache = new PitchCache(library, pcm, () => inThreadBackend(() => createStretchModule(wasm)));
    await cache.prepare(p, 0, 3 * S, true);
    const l = new Float32Array(SR * 2);
    const r = new Float32Array(SR * 2);
    assert.equal(mixInto(p, pcm, 0, l.length, l, r, cache), false);
    const f = freq(l, SR / 4, (3 * SR) / 2);
    assert.ok(Math.abs(1200 * Math.log2(f / hz)) < 6, `${JSON.stringify(change)}: ${f.toFixed(1)} Hz, expected ${hz}`);
  }
});

test('tape-speed reading above 1 is band-limited (no aliasing of content above the new Nyquist frequency)', () => {
  // 15 kHz read at 2× would be 30 kHz: above 24 kHz it must be filtered, not folded to 18 kHz.
  const pcm = fakePcm((i) => 0.5 * Math.sin((2 * Math.PI * 15000 * i) / SR), 8);
  const p = tone({ length: 2 * S, rate: 2, sourceStart: 0, preservePitch: false });
  const l = new Float32Array(SR);
  const r = new Float32Array(SR);
  mixInto(p, pcm, 0, l.length, l, r, null);
  const rms = Math.sqrt(l.slice(1000, SR - 1000).reduce((s, x) => s + x * x, 0) / (SR - 2000));
  assert.ok(rms < 0.01, `aliased energy ${rms}`);
});
