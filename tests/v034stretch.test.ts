/**
 * 0.3.4: the stretch methods of an audio event's own rate and pitch (`core/stretch.ts`): each one is
 * a different process with its own sound, all keep the event's place in the file and its length, and
 * an event without a choice is processed exactly as before.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mixInto } from '../src/audio/mixer.ts';
import { PitchCache, inThreadBackend, needsRun, runVoice } from '../src/audio/pitch.ts';
import { createStretchModule, shiftSegment } from '../src/audio/stretch.ts';
import { addAsset, insertMedia, setPitch, setStretch, splitEvents, MAX_PITCH } from '../src/core/edit.ts';
import { createProject, type AudioEvent, type Project, type TimelineEvent } from '../src/core/model.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { chainOf } from '../src/core/timeline.ts';
import type { StretchSettings } from '../src/core/stretch.ts';
import type { MediaLibrary } from '../src/media/library.ts';
import { pcmOf } from './audio024.ts';
import { asset, events, S } from './helpers.ts';

const wasm = readFileSync(new URL('../src/audio/stretch/stretch.wasm', import.meta.url));
const library = { generation: () => 1 } as unknown as MediaLibrary;

function clip(change: Partial<AudioEvent>, rate = 48000): Project {
  let p = createProject();
  p = { ...p, settings: { ...p.settings, sampleRate: rate } };
  p = addAsset(p, asset('a', 'audio', 30, { video: undefined, audio: { sampleRate: rate, channels: 2, codec: 'pcm' } }));
  p = insertMedia(p, 'a', 0).project;
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, ...change }) as TimelineEvent) })) };
}
const audio = (p: Project) => events(p).find((e) => e.type === 'audio')! as AudioEvent;
async function heard(p: Project, f: (i: number) => number, seconds: number, cache?: PitchCache, rate = 48000): Promise<Float32Array> {
  const pcm = Object.assign(pcmOf({ a: { seconds: 30, rate, f } }), { load: async () => {} });
  const c = cache ?? new PitchCache(library, pcm, () => inThreadBackend(() => createStretchModule(wasm)));
  await c.prepare(p, 0, seconds * S, true);
  const l = new Float32Array(Math.round(seconds * rate));
  assert.equal(mixInto(p, pcm, 0, l.length, l, new Float32Array(l.length), c), false);
  return l;
}
const amount = (x: Float32Array, hz: number, a: number, b: number, rate = 48000) => { let [c, s] = [0, 0]; for (let i = a; i < b; i++) { const w = 0.5 - 0.5 * Math.cos((2 * Math.PI * (i - a)) / (b - a)); c += x[i] * w * Math.cos((2 * Math.PI * hz * i) / rate); s += x[i] * w * Math.sin((2 * Math.PI * hz * i) / rate); } return (4 * Math.hypot(c, s)) / (b - a); };
/** The strongest frequency within a semitone of `near`, to about a cent. */
function pitchOf(x: Float32Array, near: number, a: number, b: number, rate = 48000): number {
  let [best, at] = [0, near];
  for (const step of [10, 1]) { const mid = at; for (let k = -12; k <= 12; k++) { const hz = mid * 2 ** ((k * step) / 1200); const v = amount(x, hz, a, b, rate); if (v > best) { best = v; at = hz; } } }
  return at;
}
const METHODS: StretchSettings[] = [{}, { method: 'deep' }, { method: 'quick' }, { method: 'pieces' }, { method: 'pieces', mode: 'a01' }, { method: 'pieces', mode: 'a19' }];
const name = (s: StretchSettings) => `${s.method ?? 'smooth'} ${s.mode ?? ''}`.trim();

test('every method gives the asked pitch and keeps the duration, at 44.1 and 48 kHz', async () => {
  for (const rate of [44100, 48000]) for (const stretch of METHODS) {
    for (const [change, hz] of [[{ pitch: 700 }, 440 * 2 ** (7 / 12)], [{ pitch: -550 }, 440 * 2 ** (-5.5 / 12)], [{ rate: 1.5, sourceStart: 0 }, 440], [{ rate: 0.6, sourceStart: 0, pitch: 300 }, 440 * 2 ** (3 / 12)]] as [Partial<AudioEvent>, number][]) {
      const p = clip({ length: 4 * S, ...change, stretch }, rate);
      const x = await heard(p, (i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / rate), 3, undefined, rate);
      const got = 1200 * Math.log2(pitchOf(x, hz, rate / 2, 2.5 * rate, rate) / hz);
      assert.ok(Math.abs(got) <= 8, `${name(stretch)} ${JSON.stringify(change)} at ${rate}: ${got.toFixed(1)} cents off`);
    }
  }
});

test('sounds stay where they are: clicks 0.7 s apart come at the same moments whatever the method, also far into an event', async () => {
  const at = (i: number) => (i % 33600 < 48 ? Math.sin((Math.PI * (i % 33600)) / 48) : 0);
  for (const stretch of METHODS) for (const rate of [1, 1.25]) {
    const p = clip({ length: 20 * S, pitch: 200, stretch, ...(rate !== 1 ? { rate, sourceStart: 0 } : {}) });
    const x = await heard(p, at, 19);
    const gap = 33600 / rate;
    for (const k of [2, 9, 13, 17, 21]) {
      const mid = k * gap;
      let [e, m] = [0, 0];
      for (let i = Math.round(mid - gap / 2); i < mid + gap / 2; i++) { const v = (x[i] ?? 0) ** 2; e += v; m += v * (i - mid); }
      // The middle of the click's energy, within half a longest piece.
      assert.ok(Math.abs(m / e) < 48 * 40, `${name(stretch)} ×${rate}, click ${k}: ${(m / e / 48).toFixed(1)} ms off`);
    }
  }
});

test('the methods are not one process under several names', async () => {
  const f = (i: number) => { const t = i / 48000; const beat = t % 0.5; return 0.25 * Math.sin(2 * Math.PI * 55 * t) + 0.25 * Math.sin(2 * Math.PI * 61.7 * t) + 0.4 * Math.exp(-beat * 60) * Math.sin(2 * Math.PI * 1800 * t); };
  const out: Float32Array[] = [];
  for (const stretch of METHODS) out.push(await heard(clip({ length: 6 * S, pitch: 400, stretch }), f, 5));
  for (let a = 0; a < out.length; a++) for (let b = a + 1; b < out.length; b++) {
    let [d, e] = [0, 0];
    for (let i = 48000; i < 4 * 48000; i++) { d += (out[a][i] - out[b][i]) ** 2; e += out[a][i] ** 2; }
    assert.ok(d / e > 0.02, `${name(METHODS[a])} and ${name(METHODS[b])} sound alike (${(d / e).toFixed(4)})`);
  }
  // What each is for. Over many attacks, the energy more than 10 ms ahead of them grows with the block.
  const mod = await createStretchModule(wasm);
  const ahead = [0.06, 0.15, 0.3].map((block) => {
    let sum = 0;
    for (const hz of [500, 2000]) for (const cents of [-1200, -700, -300, 400, 700, 1200]) {
      const x = new Float32Array(120000).map((_, i) => (i >= 60000 && i < 60480 ? Math.sin((2 * Math.PI * hz * i) / 48000) : 0));
      const y = shiftSegment(mod, [x], 48000, { cents, block })[0];
      let [pre, all] = [0, 0];
      for (let i = 0; i < y.length; i++) { const v = y[i] ** 2; all += v; if (i < 60000 - 480) pre += v; }
      sum += pre / all;
    }
    return sum / 12;
  });
  assert.ok(ahead[0] < ahead[1] / 5 && ahead[1] < ahead[2], JSON.stringify(ahead));
  // A minor third on a low A, an octave up: Deep moves each note by its own interval; the shorter blocks move the two as
  // one sound, whose notes then stay as far apart in hertz as they were.
  const both = (i: number) => 0.3 * Math.sin((2 * Math.PI * 110 * i) / 48000) + 0.3 * Math.sin((2 * Math.PI * 130.8 * i) / 48000);
  const kept: Record<string, number> = {};
  for (const stretch of METHODS.slice(0, 3)) { const x = await heard(clip({ length: 9 * S, pitch: 1200, stretch }), both, 7); const near = (hz: number) => { let m = 0; for (let d = -2; d <= 2; d += 0.25) m = Math.max(m, amount(x, hz + d, 96000, 240000)); return m; }; kept[name(stretch)] = Math.min(near(220), near(261.6)); }
  assert.ok(kept.deep > 0.2 && kept.deep > 2 * kept.smooth && kept.deep > 2 * kept.quick, JSON.stringify(kept));
});

test('None plays like a tape and leaves the pitch setting without effect', async () => {
  const p = clip({ length: 4 * S, rate: 1.5, sourceStart: 0, pitch: 500, stretch: { method: 'none' } });
  assert.equal(needsRun(audio(p)), false);
  const x = await heard(p, (i) => 0.4 * Math.sin((2 * Math.PI * 440 * i) / 48000), 2);
  assert.ok(Math.abs(1200 * Math.log2(pitchOf(x, 660, 12000, 84000) / 660)) < 1);
});

test('formants stay in place, or move on their own, while the pitch moves', async () => {
  // A voice-like sound: harmonics of 130 Hz under a resonance at 700 Hz.
  const res = (f: number) => Math.exp(-(((f - 700) / 130) ** 2) / 2) + 0.002;
  const voice = (i: number) => { let v = 0; for (let h = 1; h < 24; h++) v += 0.1 * res(h * 130) * Math.sin((2 * Math.PI * h * 130 * i) / 48000 + h * h); return v; };
  const center = async (change: Partial<AudioEvent>, f0: number) => { const x = await heard(clip({ length: 4 * S, ...change }), voice, 3); let [s, w] = [0, 0]; for (let h = 1; h * f0 < 2200; h++) { const m = amount(x, h * f0, 24000, 120000) ** 2; s += h * f0 * m; w += m; } return s / w; };
  const up = 2 ** (5 / 12);
  const natural = await center({}, 130);
  assert.ok(Math.abs(await center({ pitch: 500 }, 130 * up) / natural / up - 1) < 0.04, 'by default they move with the pitch');
  for (const pitch of [500, -500]) assert.ok(Math.abs(await center({ pitch, stretch: { keepFormants: true } }, 130 * 2 ** (pitch / 1200)) / natural - 1) < 0.08, `kept at ${pitch}`);
  const moved = await center({ stretch: { formantShift: 500 } }, 130) / natural;
  assert.ok(moved > 1.2 && moved < 1.45, `moved up a fourth: ${moved}`);
  // Played like a tape at half speed, the voice keeps its formants where they are in the file.
  assert.ok(Math.abs(await center({ rate: 0.75, sourceStart: 0, preservePitch: false, stretch: { keepFormants: true } }, 97.5) / natural - 1) < 0.08);
  // A choice that changes nothing is not processed.
  assert.equal(needsRun(audio(clip({ stretch: { keepFormants: true } }))), false);
  assert.equal(needsRun(audio(clip({ rate: 2, stretch: { method: 'deep' } }))), true);
});

test('a segment sounds the same whatever was processed before it, formants included', async () => {
  const x = new Float32Array(48000).map((_, i) => 0.3 * Math.sin(i / 17) + 0.2 * Math.sin(i / 5));
  const y = new Float32Array(48000).map((_, i) => 0.5 * Math.sin(i / 60));
  const [fresh, used] = [await createStretchModule(wasm), await createStretchModule(wasm)];
  shiftSegment(used, [y, y], 48000, { cents: 300, formant: 1.2, keep: true });
  shiftSegment(used, [y, y], 48000, 300);
  for (const v of [500, { cents: 500, formant: 1, keep: true }, { cents: -300, block: 0.06 }]) assert.deepEqual(shiftSegment(used, [x, x], 48000, v), shiftSegment(fresh, [x, x], 48000, v));
});

test('settings are kept with the project, joined across a split, and dropped when they say nothing', () => {
  const p0 = clip({ length: 4 * S, pitch: 300 });
  const id = audio(p0).id;
  let p = setStretch(p0, [id], { method: 'pieces', mode: 'a07' });
  assert.deepEqual(audio(p).stretch, { method: 'pieces', mode: 'a07' });
  assert.deepEqual(runVoice(audio(p)), { pieces: 90 });
  assert.deepEqual(parseProject(serializeProject(p, 'test')), JSON.parse(JSON.stringify(p)));
  assert.equal(chainOf(splitEvents(p, null, 2 * S).project.tracks.find((t) => t.type === 'audio')!, id)?.members.length, 2, 'both halves have the same method and stay one event');
  p = setStretch(p, [id], { method: 'smooth', mode: undefined });
  assert.equal('stretch' in audio(p), false, 'the usual method is not stored');
  assert.equal(audio(setPitch(p, [id], 99999)).pitch, MAX_PITCH);
  // A file from an earlier format has none, and cannot bring one in.
  const file = JSON.parse(serializeProject(setStretch(p0, [id], { method: 'quick' }), 'test'));
  file.version = 15;
  assert.equal(audio(parseProject(JSON.stringify(file))).stretch, undefined);
  file.version = 16;
  file.project.tracks.find((t: { type: string }) => t.type === 'audio').events[0].stretch.method = 'elastique';
  assert.throws(() => parseProject(JSON.stringify(file)), /stretch\.method/);
});
