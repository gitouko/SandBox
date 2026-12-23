/**
 * 0.3.4: every setting of every effect can be animated. The registry says what cannot and why
 * (nothing but settings that no picture and no sound has any part of), and each audio setting's
 * keyframes are heard: with a key that changes it, the sound is the one setting's before the key and
 * the other's once it has settled after it. (What video effects draw between keys is compared in a
 * browser: tests/browser/animation.ts, run by tests/e2e/check_animation.py.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EventFxCache, isMovingChain } from '../src/audio/eventFx.ts';
import { inThreadBackend } from '../src/audio/pitch.ts';
import { createStretchModule } from '../src/audio/stretch.ts';
import { mixInto } from '../src/audio/mixer.ts';
import { AUDIO_EFFECT_INFO, applyAudioChain, createAudioEffect, effectHistory, sanitizeAudioChannels, type AudioEffect, type AudioEffectKind } from '../src/core/audioEffects.ts';
import { componentById } from '../src/core/components.ts';
import { EFFECT_INFO, sanitizeChannels, type EffectKind } from '../src/core/effects.ts';
import { GENERATOR_INFO } from '../src/core/generators.ts';
import { COMPOSITOR_INFO } from '../src/core/compositors.ts';
import { TRANSITION_INFO } from '../src/core/transitions.ts';
import { DEFAULT_SETTINGS } from '../src/core/model.ts';
import { withTempo } from '../src/core/tempo.ts';
import { evaluate, mixLines } from '../src/core/anim.ts';
import { animatable, animateParam, holds, paramsAt, sanitizeKeys, stopParam, writeParamsAt, type Channels, type ParamDef, type ParamKey, type Params, type ParamValue } from '../src/core/params.ts';
import { oneEvent, pcmOf } from './audio024.ts';
import { apply026 } from '../src/core/effects026.ts';
import { insertMedia } from '../src/core/edit.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { S, sampleProject } from './helpers.ts';

const SR = 24000;
const tps = S / SR;

/** What has no keyframes, all of it: settings that nothing drawn or heard depends on. A new entry here is a decision to make, not a default. */
const STILL = [
  'video mesh-warp elasticity', 'video mesh-warp fixedBorder', 'video crop anchor',
  'audio pitch-shift-fx accuracy', 'audio pitch-shift-fx antiAlias', 'audio pitch-shift-fx mode', 'audio pitch-shift-2 accuracy', 'audio pitch-shift-2 antiAlias',
];

test('every setting of every effect, generator and compositor can be animated, but for those that change nothing', () => {
  const still: string[] = [];
  let n = 0;
  for (const [scope, info] of [['video', EFFECT_INFO], ['audio', AUDIO_EFFECT_INFO], ['generator', GENERATOR_INFO], ['compositor', COMPOSITOR_INFO]] as const) {
    for (const [kind, x] of Object.entries(info) as [string, { params: ParamDef[] }][]) for (const d of x.params) {
      n++;
      if (animatable(d)) continue;
      assert.ok(typeof d.fixed === 'string' && d.fixed.length > 20, `${kind} ${d.id} has to say why`);
      still.push(`${scope} ${kind} ${d.id}`);
    }
  }
  assert.deepEqual(still.sort(), STILL.slice().sort());
  assert.ok(n > 1300, `${n} settings looked at`);
  // Transitions have no clock of their own but their progress.
  assert.ok(Object.values(TRANSITION_INFO).every((t) => (t.params as ParamDef[]).every(animatable)));
});

/** Two different values in range for any setting, the first its default where that serves. */
function two(d: ParamDef, start: ParamValue): [ParamValue, ParamValue] {
  switch (d.type) {
    case 'number': { const a = start as number; if (d.max - d.min < 1.5 && (a === d.min || a === d.max)) return [a, a === d.min ? d.min + (d.max - d.min) * 0.6 : d.min + (d.max - d.min) * 0.4]; const far = a - d.min > d.max - a ? d.min + (a - d.min) * 0.3 : a + (d.max - a) * 0.35; const b = d.steps || (d.digits === 0 && d.max - d.min < 40) ? Math.round(far) : far; return [a, b === a ? d.min : b]; }
    case 'vector': return [start, (start as number[]).map((v, i) => { const c = d.components[i]; return v - c.min > c.max - v ? c.min + (v - c.min) * 0.5 : v + (c.max - v) * 0.4; })];
    case 'color': return [start, (start as number[]).map((v, i) => (i === 3 ? 1 : 1 - v * 0.8))];
    case 'bool': return [start, !start];
    case 'choice': return [start, d.options.find((o) => o.value !== start)!.value];
    case 'text': return [start, /^#/.test(String(start)) ? '#12ab34' : `${String(start)}x`.slice(0, d.maxLength)];
    case 'curve': { const v = start as number[]; return [start, d.stride === 2 ? [d.x[0], d.y[0] + (d.y[1] - d.y[0]) * 0.3, (d.x[0] + d.x[1]) / 2, d.y[0] + (d.y[1] - d.y[0]) * 0.45, d.x[1], d.y[0] + (d.y[1] - d.y[0]) * 0.8] : v.map((x, i) => (i % 6 === 1 ? 1 - x * 0.6 : x))]; }
    case 'stops': return [[0, 0, 0, 0, 1, 1, 1, 1, 1, 1], [0, 1, 0, 0, 1, 0.5, 0, 1, 0, 1, 1, 0, 0, 1, 1]];
    case 'mesh': return [start, (start as number[]).map((v, i) => v + (i % 3) * 0.02)];
    case 'path': return [[-0.4, -0.4, 0, 0, 0, 0, 0.4, -0.4, 0, 0, 0, 0, 0.4, 0.4, 0, 0, 0, 0, -0.4, 0.4, 0, 0, 0, 0], [-0.3, -0.3, 0, 0, 0, 0, 0.3, -0.3, 0, 0, 0, 0, 0, 0.3, 0, 0, 0, 0]];
    case 'gradient': return ['', `x|${'A'.repeat(21846)}==`];
    case 'lut': return ['', ''];
  }
}

test('keys of every kind of value: the values at and between them, held where there is nothing between, kept in range', () => {
  for (const [scope, info] of [['video', EFFECT_INFO], ['audio', AUDIO_EFFECT_INFO]] as const) for (const [kind, x] of Object.entries(info) as [string, { params: ParamDef[]; defaults: Params }][]) for (const d of x.params) {
    if (!animatable(d) || d.type === 'lut') continue;
    const [a, b] = two(d, x.defaults[d.id]);
    const name = `${kind} ${d.id}`;
    const raw: Channels = { [d.id]: [{ time: S, interp: 'linear', value: a }, { time: 3 * S, interp: 'linear', value: b }] };
    const anim = (scope === 'video' ? sanitizeChannels(kind as EffectKind, raw) : sanitizeAudioChannels(kind as AudioEffectKind, raw))!;
    const at = (t: number) => paramsAt(x.defaults, anim, t)[d.id];
    const end = at(3 * S);
    // (A setting's limits may be narrower than its slider's.)
    assert.deepEqual([at(0), at(S), at(9 * S)], [a, a, end], name);
    assert.notDeepEqual(end, a, name);
    const mid = at(2 * S);
    if (holds(d) || (Array.isArray(a) && a.length !== (b as number[]).length && d.type !== 'curve')) assert.deepEqual(mid, a, `${name} holds`);
    else if (d.type === 'number') assert.ok(Math.abs((mid as number) - ((a as number) + (end as number)) / 2) < 1e-9, name);
    else assert.notDeepEqual(mid, a, name);
    if (Array.isArray(mid)) assert.ok(mid.every((v) => Number.isFinite(v)), name);
    // Damaged values become the setting's own; keyframes can be written, taken off again, and the value stays.
    const bad = d.type === 'number' ? 1e99 : d.type === 'bool' || d.type === 'choice' || d.type === 'text' || d.type === 'gradient' ? 17 : [NaN];
    const [fixed] = sanitizeKeys(d, [{ time: 0, interp: 'linear', value: bad as ParamValue }], x.defaults[d.id]);
    assert.deepEqual(fixed.value, d.type === 'number' ? d.max : x.defaults[d.id], name);
    let anim2 = animateParam({ ...x.defaults, [d.id]: a }, undefined, d.id, S, d);
    ({ anim: anim2 } = writeParamsAt(x.defaults, anim2, 3 * S, { [d.id]: b }) as { anim: Channels });
    assert.deepEqual(paramsAt(x.defaults, anim2, 5 * S)[d.id], b, name);
    assert.deepEqual(stopParam(x.defaults, anim2, d.id, 5 * S).params[d.id], b, name);
  }
});

test('polylines with different points meet each other\'s on their lines', () => {
  const [a, b] = [[-84, -84, 0, 0], [-84, -84, -40, -20, 0, -6]];
  assert.deepEqual(mixLines(a, b, 0.5), [-84, -84, -40, -30, 0, -3]);
  const keys: ParamKey[] = [{ time: 0, interp: 'linear', value: a, list: 'line' }, { time: 100, interp: 'linear', value: b, list: 'line' }];
  assert.equal(evaluate(keys, 0, (k) => k.value), a);
  assert.equal(evaluate(keys, 100, (k) => k.value), b);
  const oct = mixLines([20, 0, 20000, 0], [20, 0, 632.4555, 10, 20000, 0], 0.5, true);
  assert.ok(Math.abs(oct[3] - 5) < 1e-6);
});

/** Something for every kind of effect to work on: a gliding tone with overtones, sharp starts, noise and pauses, unlike on the two sides. */
function material(seconds: number): [Float32Array, Float32Array] {
  const n = Math.round(seconds * SR);
  const [l, r] = [new Float32Array(n), new Float32Array(n)];
  let seed = 7;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x3fffffff - 1; };
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const beat = t % 0.4;
    ph += (180 + 60 * Math.sin(t * 2)) / SR;
    const v = 0.25 * Math.sin(2 * Math.PI * ph) + 0.15 * Math.sin(2 * Math.PI * ph * 3) + 0.08 * Math.sin(2 * Math.PI * ph * 11) + 0.5 * Math.exp(-beat * 25) * Math.sin(2 * Math.PI * 900 * beat);
    const quiet = beat > 0.3 ? 0.03 : 1;
    l[i] = (v + 0.03 * noise()) * quiet;
    r[i] = (0.7 * v + 0.05 * noise()) * quiet;
  }
  return [l, r];
}

/** How unlike two sounds (rows of `sides` channels of `seconds`) are from one time to another, as a share of their level. */
const difference = (a: Float32Array, b: Float32Array, from: number, to: number): number => {
  let [d, e] = [0, 1e-12];
  const side = a.length === b.length && a.length > SECONDS * SR ? a.length / 2 : a.length;
  for (let o = 0; o < a.length; o += side) for (let i = o + Math.round(from * SR); i < o + Math.min(side, Math.round(to * SR)); i++) { d += (a[i] - b[i]) ** 2; e += (a[i] ** 2 + b[i] ** 2) / 2; }
  return Math.sqrt(d / e);
};
const SECONDS = 6;

const wasm = readFileSync(new URL('../src/audio/stretch/stretch.wasm', import.meta.url));
const module = createStretchModule(wasm);
async function sound(fx: AudioEffect, source: [Float32Array, Float32Array], seconds: number): Promise<Float32Array> {
  if (!isMovingChain([fx])) {
    const [l, r] = [source[0].slice(), source[1].slice()];
    applyAudioChain(withTempo([fx], DEFAULT_SETTINGS), 0, l.length, tps, l, r);
    // Both sides as one row of numbers.
    return Float32Array.from({ length: l.length * 2 }, (_, i) => (i < l.length ? l[i] : r[i - l.length]));
  }
  let p = oneEvent(seconds);
  p = { ...p, settings: { ...p.settings, sampleRate: SR }, tracks: p.tracks.map((t) => (t.type === 'audio' ? { ...t, events: t.events.map((e) => ({ ...e, effects: [fx] }) as never) } : t)) };
  const pcm = Object.assign(pcmOf({ a: { seconds: seconds + 90, rate: SR, f: (i) => source[0][i] ?? 0 } }), { load: async () => {} });
  const cache = new EventFxCache(null, () => inThreadBackend(() => module));
  await cache.prepare(p, pcm, null, 0, seconds * S, true);
  const l = new Float32Array(Math.round(seconds * SR));
  assert.equal(mixInto(p, pcm, 0, l.length, l, new Float32Array(l.length), null, cache), false);
  return l;
}

/** Settings that only matter beside others: what makes them heard. */
const SETTING: Partial<Record<string, Params>> = {
  'simple-delay decay': { multitap: true }, 'simple-delay decaysync': { multitap: true }, 'simple-delay decaynote': { multitap: true, decaysync: true }, 'simple-delay decaymultiplier': { multitap: true, decaysync: true },
};
Object.assign(SETTING, {
  'vibrato blend': { graph: [0, 100, 1000, -100], frequency: 3 }, 'chorus invertFeedback': { feedback: 0.6 }, 'chorus-2 invertFeedback': { feedback: 0.6 },
  'paragraphic-eq lowOn': { lowGain: 12 }, 'paragraphic-eq lowFreq': { lowOn: true, lowGain: 12 }, 'wave-hammer smooth': { output: 24 }, 'express-stutter space': { silence: 5, sound: 6, mix: 1 }, 'vocal-strip gate': { compression: 0 },
});
for (const id of ['attack', 'release']) SETTING[`track-gate ${id}`] = { threshold: -14 };
for (const id of ['threshold', 'attack', 'release', 'autoGain']) SETTING[`track-compressor ${id}`] = { threshold: -30, ratio: 6 };
SETTING['track-compressor ratio'] = { threshold: -30 };
SETTING['track-compressor smooth'] = { threshold: -12, ratio: 20 };
SETTING['studio-gate release'] = { threshold: -8, hold: 'short' };
SETTING['studio-limiter adaptive'] = { input: 24, threshold: -30, release: 1000 };
for (const b of [1, 2, 3, 4]) { for (const id of ['on', 'mode', 'freq']) SETTING[`track-eq b${b}${id}`] = { [`b${b}gain`]: 12, [`b${b}freq`]: 800 }; SETTING[`track-eq b${b}width`] = { [`b${b}gain`]: 12, [`b${b}freq`]: 800, [`b${b}mode`]: 'band' }; SETTING[`track-eq b${b}rolloff`] = { [`b${b}gain`]: 12, [`b${b}freq`]: 800, [`b${b}mode`]: 'low' }; }
for (const id of ['release', 'attack', 'peakRms', 'makeup', 'sideLowCut']) SETTING[`studio-limiter ${id}`] = { input: 18, threshold: -12 };
for (const kind of ['chorus', 'chorus-2', 'amplitude-modulation', 'simple-delay', 'flange-wah-wah', 'tremolo-pan']) for (const id of ['note', 'multiplier']) SETTING[`${kind} ${id}`] = { sync: true };
for (const id of ['leftNote', 'rightNote']) SETTING[`stereo-delay ${id}`] = { sync: true };

test('each audio setting\'s keyframe is heard: one sound before it, the other after', async (t) => {
  const T = 1.5;
  const seconds = SECONDS;
  const source = material(seconds);
  const deaf: string[] = [];
  const wrong: string[] = [];
  const loose: string[] = [];
  let heard = 0;
  let exact = 0;
  const only = process.env.ONLY_AUDIO_FX?.split(',');
  for (const [kind, info] of Object.entries(AUDIO_EFFECT_INFO) as [AudioEffectKind, { params: ParamDef[]; defaults: Params; presets?: { params: Params }[] }][]) {
    if (only && !only.includes(kind)) continue;
    for (const d of info.params) {
      if (!animatable(d)) continue;
      const name = `${kind} ${d.id}`;
      // Its own defaults, then its factory presets, then everything turned on: the first in which the setting can be heard at all.
      const on = Object.fromEntries(info.params.filter((x) => x.type === 'bool' && !/bypass|solo|mute/i.test(x.id)).map((x) => [x.id, true]));
      const contexts: Params[] = [{ ...info.defaults, ...SETTING[name] }, ...presetsOf(kind).slice(0, 6).map((q) => ({ ...info.defaults, ...q, ...SETTING[name] })), { ...info.defaults, ...on, ...SETTING[name] }];
      let done = false;
      for (const base of contexts) {
        for (const b of [two(d, base[d.id])[1], ...(d.type === 'number' ? [0.02, 0.2, 0.5, 0.8, 0.98].map((x) => d.min + (d.max - d.min) * x) : d.type === 'choice' ? d.options.map((o) => o.value) : [])]) {
        const a = base[d.id];
        const [still, other] = [await sound(createAudioEffect(kind, { ...base, [d.id]: a } as never), source, seconds), await sound(createAudioEffect(kind, { ...base, [d.id]: b } as never), source, seconds)];
        if (difference(still, other, T + 0.1, seconds - 0.3) < 0.003) continue;
        const anim = sanitizeAudioChannels(kind, { [d.id]: [{ time: 0, interp: 'hold', value: a }, { time: T * S, interp: 'hold', value: b }] });
        const fx = { ...createAudioEffect(kind, { ...base, [d.id]: a } as never), anim } as AudioEffect;
        const got = await sound(fx, source, seconds);
        assert.ok(got.every(Number.isFinite), `${name}: not numbers`);
        // (A linear-phase filter and a look-ahead hear a key a little before it.)
        const before = difference(got, still, 0, T - 0.4);
        // (Vibrato's places in the sound are added up in steps here and worked out per cycle there: a quarter sample apart at most.)
        if (before >= (kind === 'vibrato' ? 0.06 : 0.03)) wrong.push(`${name}: before its key it is another sound (${before.toFixed(4)})`);
        if (difference(got, still, T, seconds - 0.3) <= 0.001) wrong.push(`${name}: its key changes nothing`);
        const settled = Math.min(seconds - 1, T + 0.2 + effectHistory(fx));
        if (difference(got, other, settled, seconds - 0.3) < 0.02) exact++;
        else loose.push(name);
        heard++;
        done = true;
        break;
        }
        if (done) break;
      }
      if (!done) deaf.push(name);
    }
  }
  t.diagnostic(`${heard} settings heard, ${exact} of them exactly the still effect's sound once settled; not heard with any context tried: ${deaf.join(', ') || 'none'}`);
  t.diagnostic(`settle elsewhere (an oscillator or a place in the sound that went on from where it was): ${loose.join(', ')}`);
  assert.deepEqual(wrong, []);
  assert.deepEqual(deaf, []);
});
const presetsOf = (kind: AudioEffectKind): Params[] => (componentById(kind)?.presets ?? []).map((p) => p.params as Params);

test('settings that nothing read before format 16: at work now, as they sounded and looked in older projects', () => {
  // Color Grading's HSL curves, Chorus's tempo switch and Studio Limiter's Adaptive release.
  const bent = (EFFECT_INFO['color-grading'].defaults as unknown as Record<string, number[]>).hueSat.map((v, i) => (i % 6 === 1 ? 0.9 : v));
  const red = { width: 1, height: 1, data: new Uint8ClampedArray([200, 90, 60, 255]) };
  const drawn = (q: object) => [...apply026({ w: 1, h: 1, px: Float64Array.from(red.data, (v) => v / 255) } as never, 'color-grading', { ...EFFECT_INFO['color-grading'].defaults, ...q } as unknown as Params).px].slice(0, 3);
  assert.notDeepEqual(drawn({ hueSat: bent }), drawn({}), 'a curve changes the picture');
  const p = insertMedia(sampleProject(), 'av', 0).project;
  const file = JSON.parse(serializeProject(p, 'test'));
  const video = file.project.tracks.flatMap((t: { events: { type: string }[] }) => t.events).find((e: { type: string }) => e.type === 'video');
  video.effects = [{ id: 'g', kind: 'color-grading', params: { ...EFFECT_INFO['color-grading'].defaults, hueSat: bent, exposure: 0.5 }, anim: { hueSat: [{ time: 0, interp: 'linear', value: bent }] } }];
  file.project.tracks.find((t: { type: string }) => t.type === 'audio').audioEffects = [
    { id: 'c', kind: 'chorus-2', params: { ...AUDIO_EFFECT_INFO['chorus-2'].defaults, sync: true } }, { id: 'l', kind: 'studio-limiter', params: { ...AUDIO_EFFECT_INFO['studio-limiter'].defaults, adaptive: 0.8, release: 300 } }];
  const read = (version: number) => {
    const got = parseProject(JSON.stringify({ ...file, version }));
    const [c, l] = got.tracks.find((t) => t.type === 'audio')!.audioEffects as unknown as { params: Params }[];
    const g = (got.tracks.flatMap((t) => t.events as { type: string; effects?: unknown[] }[]).find((e) => e.type === 'video')!.effects as unknown as { params: Params; anim?: object }[])[0];
    return [g.params.hueSat, g.params.exposure, g.anim === undefined, c.params.sync, l.params.adaptive, l.params.release];
  };
  assert.deepEqual(read(16), [bent, 0.5, false, true, 0.8, 300]);
  assert.deepEqual(read(15), [EFFECT_INFO['color-grading'].defaults.hueSat, 0.5, true, false, 0, 300]);
});
