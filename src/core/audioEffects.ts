/**
 * Audio Track FX: an ordered chain on an audio track, applied to the sum of
 * its events (after event gain, pitch, fades and crossfades) and before the
 * track's volume, at project time. Parameters use the shared definitions and
 * independent channels of `params.ts`, so they are typed, preset and
 * keyframed like video effects.
 *
 * The chain is evaluated at fixed points of the project's sample grid (every
 * `AUTOMATION_STEP` samples, counted from the project's start) and the gains
 * are interpolated linearly in between: automation never steps from one mix
 * block to the next, and playback, region renders and full renders compute
 * the same samples however their blocks fall.
 *
 * Gain and Stereo Pan / Balance are linear per sample pair, so a chain of
 * them reduces to one 2×2 matrix per evaluation point.
 *
 * Pan laws follow the descriptions in the VEGAS Pro 18 manual (Audio panning
 * modes); SandBox has not measured VEGAS output, so no parity is claimed.
 * "Constant power (mono)" is SandBox's own definition: the input summed to
 * mono and panned with cos/sin gains (−3 dB each at the center).
 *
 * Parametric EQ (0.1.5) is four bands like VEGAS's Track EQ (a low shelf, two
 * peaks, a high shelf), each a second-order IIR filter with the coefficients
 * of R. Bristow-Johnson's Audio EQ Cookbook (the published formulas; the code
 * is SandBox's own). Filters remember past samples, so the chain is no longer
 * one matrix: `applyAudioChain` runs its stages in order, the filters starting
 * from silence at the call's first sample. The mixer makes that independent of
 * how playback or export splits the mix: it processes such tracks in fixed
 * segments of project time, each started early enough to settle and
 * crossfaded into the next (`mixer.ts`). Band settings follow automation at
 * each evaluation point of the project's sample grid.
 *
 * 0.2.1 adds VEGAS's Distortion, ExpressFX Distortion and Pitch Shift, and
 * chains on audio events (Audio Event FX; see `audio/eventFx.ts`). The first
 * two have memory (slew limiter, low-pass, a delay line) and run like the EQ:
 * from silence at the call's first sample. Pitch Shift changes the sound's
 * length (without Preserve duration), so it is an event effect only and is
 * processed by the event renderer, not here. Their parameters and processing
 * follow the descriptions of VEGAS's plug-ins in BananaV's research (revision
 * b90f413), implemented independently; VEGAS parity is not yet measured.
 */

import { newId } from './model.ts';
import { type Channels, type ParamDef, type Params, animatable, paramsAt, sanitizeParams, sanitizeValue } from './params.ts';
import { TICKS_PER_SECOND, type Ticks } from './time.ts';

export type GainParams = { gain: number };
export type PanParams = { pan: number; mode: PanMode };
export type PanMode = 'balance-0' | 'balance-3' | 'balance-6' | 'constant-power' | 'add-channels';
/** Four bands, each on/off, frequency (Hz), gain (dB) and width (octaves). */
export type EqParams = Record<`b${1 | 2 | 3 | 4}${'on' | 'freq' | 'gain' | 'width'}`, number | boolean>;

type Instance<K extends string, P extends Params> = { id: string; kind: K; bypass: boolean; params: P; anim?: Channels };
/** Distortion: a level curve for each half of the wave (input dB → output dB), slew limiting, a low-pass, dry and wet levels. */
export type DistortionParams = { dry: number; wet: number; positive: number[]; negative: number[]; slew: boolean; slewAmount: number; lowPass: boolean; lowFreq: number };
/** ExpressFX Distortion: distortion and slew (0–1), hard clipping, the wet share. */
export type ExpressDistortionParams = { distortion: number; slew: number; hard: boolean; mix: number };
/** Pitch Shift (the plug-in, not the event's own pitch): semitones and cents, optionally keeping the duration. */
export type PitchShiftParams = { semitones: number; cents: number; accuracy: number; antiAlias: boolean; preserve: boolean; mode: string };
export type AudioEffect = Instance<'gain', GainParams> | Instance<'pan', PanParams> | Instance<'eq', EqParams>
  | Instance<'distortion', DistortionParams> | Instance<'express-distortion', ExpressDistortionParams> | Instance<'pitch-shift-fx', PitchShiftParams>;
export type AudioEffectKind = AudioEffect['kind'];

export interface AudioEffectInfo { name: string; params: ParamDef[]; defaults: Params }

/** The Parametric EQ's bands (VEGAS's Track EQ layout). */
export const EQ_BANDS: readonly { label: string; kind: 'low' | 'peak' | 'high'; freq: number }[] = [
  { label: 'Low shelf', kind: 'low', freq: 100 },
  { label: 'Low-mid', kind: 'peak', freq: 400 },
  { label: 'High-mid', kind: 'peak', freq: 2500 },
  { label: 'High shelf', kind: 'high', freq: 8000 },
];

/** Level curves of Distortion: input level to output level in dB, −84 dB standing for silence. */
const LEVEL_CURVE = { type: 'curve' as const, stride: 2 as const, x: [-84, 0] as [number, number], y: [-84, 0] as [number, number], minPoints: 2, maxPoints: 32, pinned: true, xUnit: 'dB in', yUnit: 'dB out', digits: 1 };

/** VEGAS Time Stretch's modes (Pitch Shift with Preserve duration names one); SandBox's stretch does not use them. */
const STRETCH_MODES = ['Music 1 (minimum flange, may echo)', 'Music 2', 'Music 3 (less echo)', 'Music 4 (fast, good for bass)', 'Music 5', 'Music 6', 'Speech 1', 'Speech 2', 'Speech 3 (fast)', 'Solo instruments 1', 'Solo instruments 2', 'Solo instruments 3', 'Solo instruments 4 (less echo)', 'Solo instruments 5', 'Solo instruments 6', 'Solo instruments 7 (fast)', 'Drums, unpitched (minimum echo)', 'Drums (better for toms)', 'Drums (tiny echo)'];

export const AUDIO_EFFECT_INFO: Record<AudioEffectKind, AudioEffectInfo> = {
  gain: {
    name: 'Gain',
    params: [{ id: 'gain', label: 'Gain', type: 'number', min: -96, max: 24, step: 0.1, digits: 2, unit: 'dB', help: 'Amplification in decibels; −96 dB is effectively silence' }],
    defaults: { gain: 0 },
  },
  pan: {
    name: 'Stereo Pan / Balance',
    params: [
      { id: 'pan', label: 'Pan', type: 'number', min: -1, max: 1, step: 0.01, digits: 1, unit: '%', scale: 100, help: '−100 % is fully left, 0 the center, 100 % fully right' },
      { id: 'mode', label: 'Pan type', type: 'choice', options: [
        { value: 'balance-0', label: 'Balance (0 dB center)' },
        { value: 'balance-3', label: 'Balance (−3 dB center)' },
        { value: 'balance-6', label: 'Balance (−6 dB center)' },
        { value: 'constant-power', label: 'Constant power (mono)' },
        { value: 'add-channels', label: 'Add channels' },
      ], help: 'Balance attenuates the far channel (and both by the center value); Add channels moves the far channel into the near one; Constant power pans the mono sum' },
    ],
    defaults: { pan: 0, mode: 'balance-0' },
  },
  eq: {
    name: 'Parametric EQ',
    params: EQ_BANDS.flatMap((b, i): ParamDef[] => {
      const n = i + 1;
      return [
        { id: `b${n}on`, label: `${b.label}`, type: 'bool', help: `Turns band ${n} (${b.kind === 'peak' ? 'a peak' : b.kind === 'low' ? 'a low shelf' : 'a high shelf'}) on or off` },
        { id: `b${n}freq`, label: `${b.label} frequency`, type: 'number', min: 20, max: 20000, step: 1, digits: 0, unit: 'Hz', help: b.kind === 'peak' ? 'Center of the band' : 'Where the shelf is half its gain' },
        { id: `b${n}gain`, label: `${b.label} gain`, type: 'number', min: -24, max: 24, step: 0.1, digits: 1, unit: 'dB', help: 'Boost (positive) or cut (negative); 0 dB leaves the band unchanged' },
        { id: `b${n}width`, label: `${b.label} width`, type: 'number', min: 0.1, max: 4, step: 0.05, digits: 2, unit: 'oct', help: b.kind === 'peak' ? 'Bandwidth in octaves: narrower affects fewer frequencies' : 'Steepness of the shelf (in octaves; smaller is steeper)' },
      ];
    }),
    defaults: Object.fromEntries(EQ_BANDS.flatMap((b, i) => [[`b${i + 1}on`, true], [`b${i + 1}freq`, b.freq], [`b${i + 1}gain`, 0], [`b${i + 1}width`, 1]])),
  },
  distortion: {
    name: 'Distortion',
    params: [
      { id: 'dry', label: 'Dry out', type: 'number', min: -60, max: 0, step: 0.1, digits: 1, unit: 'dB', help: 'Level of the untouched sound mixed in; −60 dB is none' },
      { id: 'wet', label: 'Wet out', type: 'number', min: -60, max: 24, step: 0.1, digits: 1, unit: 'dB', help: 'Level of the distorted sound; −60 dB is none' },
      { ...LEVEL_CURVE, id: 'positive', label: 'Positive half', help: 'How each input level of the wave above zero comes out (straight lines between points); the diagonal changes nothing' },
      { ...LEVEL_CURVE, id: 'negative', label: 'Negative half', help: 'The same for the wave below zero' },
      { id: 'slew', label: 'Slew rate', type: 'bool', help: 'Limits how fast the distorted wave may bend' },
      { id: 'slewAmount', label: 'Slew amount', type: 'number', min: 1, max: 100, step: 1, digits: 0, help: 'Higher lets the wave bend faster' },
      { id: 'lowPass', label: 'Low-pass', type: 'bool', help: 'Softens the distorted sound above the start frequency' },
      { id: 'lowFreq', label: 'Low-pass start frequency', type: 'number', min: 100, max: 10000, step: 1, digits: 0, unit: 'Hz' },
    ],
    defaults: { dry: -60, wet: 0, positive: [-84, -84, 0, 0], negative: [-84, -84, 0, 0], slew: false, slewAmount: 100, lowPass: false, lowFreq: 400 },
  },
  'express-distortion': {
    name: 'ExpressFX Distortion',
    params: [
      { id: 'distortion', label: 'Distortion', type: 'number', min: 0, max: 1, step: 0.001, digits: 1, unit: '%', scale: 100 },
      { id: 'slew', label: 'Slew', type: 'number', min: 0, max: 1, step: 0.001, digits: 1, unit: '%', scale: 100, help: 'How hard the peaks are bent over' },
      { id: 'hard', label: 'Enable hard clipping', type: 'bool' },
      { id: 'mix', label: 'Distortion / Original', type: 'number', min: 0, max: 1, step: 0.001, digits: 1, unit: '%', scale: 100, help: 'Share of the distorted sound in the result' },
    ],
    defaults: { distortion: 0, slew: 0.5, hard: false, mix: 0.5 },
  },
  'pitch-shift-fx': {
    name: 'Pitch Shift',
    params: [
      { id: 'semitones', label: 'Semitones', type: 'number', fixed: true, min: -50, max: 50, step: 1, digits: 0, unit: 'st' },
      { id: 'cents', label: 'Cents', type: 'number', fixed: true, min: -100, max: 100, step: 0.1, digits: 1, unit: 'ct' },
      { id: 'accuracy', label: 'Accuracy', type: 'number', fixed: true, min: 1, max: 3, step: 1, digits: 0, help: 'VEGAS\'s interpolation quality (1–3). SandBox always resamples with its band-limited filter; the value is kept' },
      { id: 'antiAlias', label: 'Apply an anti-alias filter during pitch shift', type: 'bool', fixed: true, help: 'Raised sound is band-limited either way in SandBox; kept for VEGAS projects' },
      { id: 'preserve', label: 'Preserve duration', type: 'bool', fixed: true, help: 'On: the sound keeps its length. Off: it plays faster or slower like a tape, shorter or longer than before (the event keeps its length: silence after a shorter sound, the rest of a longer one cut)' },
      { id: 'mode', label: 'Stretch mode', type: 'choice', fixed: true, options: STRETCH_MODES.map((label, i) => ({ value: `a${String(i + 1).padStart(2, '0')}`, label })), help: 'VEGAS\'s Time Stretch mode for Preserve duration; SandBox\'s stretch does not use it (kept for VEGAS projects)' },
    ],
    defaults: { semitones: 0, cents: 0, accuracy: 2, antiAlias: false, preserve: false, mode: 'a01' },
  },
};



export const AUDIO_EFFECT_KINDS = Object.keys(AUDIO_EFFECT_INFO) as AudioEffectKind[];
/** Effects that change the sound's length: Audio Event FX only (processed by the event renderer). */
export const EVENT_ONLY_AUDIO_FX: readonly AudioEffectKind[] = ['pitch-shift-fx'];
/** Audio Track FX kinds. */
export const TRACK_AUDIO_FX = AUDIO_EFFECT_KINDS.filter((k) => !EVENT_ONLY_AUDIO_FX.includes(k));
export const isAudioEffectKind = (k: unknown): k is AudioEffectKind => typeof k === 'string' && Object.hasOwn(AUDIO_EFFECT_INFO, k);

export function createAudioEffect(kind: AudioEffectKind, params?: Partial<Params>): AudioEffect {
  const info = AUDIO_EFFECT_INFO[kind];
  const base = structuredClone(info.defaults);
  return { id: newId(), kind, bypass: false, params: params ? sanitizeParams(info.params, base, { ...base, ...structuredClone(params) }) : base } as AudioEffect;
}

export function sanitizeAudioEffectParams(kind: AudioEffectKind, input: unknown): Params {
  const info = AUDIO_EFFECT_INFO[kind];
  return sanitizeParams(info.params, info.defaults, input);
}

export function sanitizeAudioChannels(kind: AudioEffectKind, anim: Channels): Channels | undefined {
  const info = AUDIO_EFFECT_INFO[kind];
  const out: Channels = {};
  for (const d of info.params) {
    const keys = anim[d.id];
    if (!keys?.length || !animatable(d)) continue;
    out[d.id] = keys.map((k) => ({ ...k, value: sanitizeValue(d, k.value, structuredClone(info.defaults[d.id])) }));
  }
  return Object.keys(out).length ? out : undefined;
}

/** Project samples between automation evaluation points. */
export const AUTOMATION_STEP = 64;

/** A stereo gain matrix: [l←l, l←r, r←l, r←r]. */
export type Matrix = [number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1];

const mul = (a: Matrix, b: Matrix): Matrix => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3]];

export const dbToGain = (db: number): number => (db <= -96 ? 0 : 10 ** (db / 20));

/** The matrix of one pan setting. */
export function panMatrix(pan: number, mode: PanMode): Matrix {
  const p = Math.max(-1, Math.min(1, pan));
  if (mode === 'constant-power') {
    const th = ((p + 1) * Math.PI) / 4;
    const l = Math.cos(th) / 2;
    const r = Math.sin(th) / 2;
    return [l, l, r, r];
  }
  if (mode === 'add-channels') {
    // Toward the right, the left channel moves into the right one; fully right both play there.
    return p >= 0 ? [1 - p, 0, p, 1] : [1, -p, 0, 1 + p];
  }
  const c = mode === 'balance-3' ? 10 ** (-3 / 20) : mode === 'balance-6' ? 10 ** (-6 / 20) : 1;
  // The near channel rises from the center value to 0 dB, the far one decays from it to silence (linear).
  const near = c + (1 - c) * Math.abs(p);
  const far = c * (1 - Math.abs(p));
  return p >= 0 ? [far, 0, 0, near] : [near, 0, 0, far];
}

/** The chain's matrix at project time `t` (bypassed effects skipped; later effects apply after earlier ones). */
export function chainMatrix(chain: readonly AudioEffect[], t: Ticks): Matrix {
  let m = IDENTITY;
  for (const fx of chain) {
    if (fx.bypass) continue;
    const q = fx.anim ? paramsAt(fx.params as Params, fx.anim, t) : (fx.params as Params);
    if (fx.kind === 'gain') {
      const g = dbToGain(Number(q.gain));
      m = [m[0] * g, m[1] * g, m[2] * g, m[3] * g];
    } else if (fx.kind === 'pan') {
      m = mul(panMatrix(Number(q.pan), q.mode as PanMode), m);
    }
  }
  return m;
}

/** Whether a chain changes the sound at all (a bypassed or empty chain does not). */
export const activeChain = (chain: readonly AudioEffect[] | undefined): chain is readonly AudioEffect[] => !!chain && chain.some((fx) => !fx.bypass);

/** Effects with memory: their output depends on earlier samples. */
const hasMemory = (fx: AudioEffect): boolean => fx.kind === 'eq' || fx.kind === 'distortion';

/** Whether a chain has an active effect with memory (Parametric EQ, Distortion): such tracks are mixed in fixed segments. */
export const statefulChain = (chain: readonly AudioEffect[] | undefined): boolean => !!chain && chain.some((fx) => !fx.bypass && hasMemory(fx));

/**
 * Applies the chain in place to `frames` samples starting at project sample
 * `start` (ticks per sample `tps`): runs of gain and pan as the matrix at each
 * automation point of the project's sample grid, linearly interpolated
 * between points; each Parametric EQ as filters starting from silence at
 * `start`.
 */
export function applyAudioChain(chain: readonly AudioEffect[], start: number, frames: number, tps: number, l: Float32Array, r: Float32Array): void {
  if (chain.every((fx) => fx.bypass || fx.kind === 'gain' || fx.kind === 'pan')) { applyMatrices(chain, start, frames, tps, l, r); return; }
  let run: AudioEffect[] = [];
  for (const fx of chain) {
    if (fx.bypass) continue;
    if (fx.kind === 'gain' || fx.kind === 'pan') { run.push(fx); continue; }
    if (run.length) applyMatrices(run, start, frames, tps, l, r);
    run = [];
    if (fx.kind === 'eq') applyEq(fx, start, frames, tps, l, r);
    else if (fx.kind === 'distortion') applyDistortion(fx, start, frames, tps, l, r);
    else if (fx.kind === 'express-distortion') applyExpressDistortion(fx, start, frames, tps, l, r);
    // Pitch Shift changes the sound's timing: the event renderer runs it (`audio/eventFx.ts`).
  }
  if (run.length) applyMatrices(run, start, frames, tps, l, r);
}

/** A parameter's values at each automation point of the project's sample grid (held for `AUTOMATION_STEP` samples). */
function stepParams(fx: AudioEffect, start: number, tps: number, each: (q: Params, from: number, to: number) => void, frames: number): void {
  if (!fx.anim) { each(fx.params as Params, 0, frames); return; }
  let i = 0;
  while (i < frames) {
    const s = start + i;
    const point = Math.floor(s / AUTOMATION_STEP) * AUTOMATION_STEP;
    const to = Math.min(frames, point + AUTOMATION_STEP - start);
    each(paramsAt(fx.params as Params, fx.anim, point * tps), i, to);
    i = to;
  }
}

/** Level curves at 1/8 dB from −84 dB to 0 dB: output level in dB for each input level. */
const LEVEL_STEPS = 84 * 8;
const SILENT_DB = -84;
const curveCache = new WeakMap<readonly number[], Float32Array>();
function levelTable(points: readonly number[]): Float32Array {
  let t = curveCache.get(points);
  if (t) return t;
  t = new Float32Array(LEVEL_STEPS + 1);
  const pts = [];
  for (let i = 0; i + 1 < points.length; i += 2) pts.push({ x: points[i], y: points[i + 1] });
  for (let k = 0; k <= LEVEL_STEPS; k++) {
    const x = SILENT_DB + k / 8;
    let y = pts.length ? pts[0].y : x;
    if (pts.length && x >= pts[pts.length - 1].x) y = pts[pts.length - 1].y;
    else for (let j = 0; j + 1 < pts.length; j++) {
      const a = pts[j];
      const b = pts[j + 1];
      if (x >= a.x && x <= b.x) { y = b.x - a.x > 1e-9 ? a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x) : b.y; break; }
    }
    t[k] = y;
  }
  curveCache.set(points, t);
  return t;
}

/**
 * One half-wave's level curve applied to a sample's magnitude `a` (> 0): the output level in dB
 * for its level, interpolated in the table. At −84 dB or below (on either side) the output is
 * silence. Above full scale the curve's end continues at one dB per dB, so loud input is not
 * clipped by the curve itself.
 */
function shapeLevel(t: Float32Array, a: number): number {
  const db = 20 * Math.log10(a);
  if (db <= SILENT_DB) return 0;
  let out: number;
  if (db >= 0) out = t[LEVEL_STEPS] + db;
  else {
    const pos = (db - SILENT_DB) * 8;
    const k = Math.floor(pos);
    out = t[k] + (t[Math.min(LEVEL_STEPS, k + 1)] - t[k]) * (pos - k);
  }
  return out <= SILENT_DB ? 0 : 10 ** (out / 20);
}

/**
 * A level curve as an amplitude table for |x| ≤ 1, indexed by |x|^¼ (8192 steps: about 0.005 dB
 * apart at −80 dBFS, finer above), so the per-sample cost is two square roots and a lookup.
 */
const AMP_STEPS = 8192;
const ampCache = new WeakMap<Float32Array, Float32Array>();
function amplitudeTable(t: Float32Array): Float32Array {
  let a = ampCache.get(t);
  if (a) return a;
  a = new Float32Array(AMP_STEPS + 1);
  for (let k = 1; k <= AMP_STEPS; k++) a[k] = shapeLevel(t, (k / AMP_STEPS) ** 4);
  ampCache.set(t, a);
  return a;
}

function shapeFast(t: Float32Array, a: Float32Array, x: number): number {
  if (x > 1) return shapeLevel(t, x);
  const pos = Math.sqrt(Math.sqrt(x)) * AMP_STEPS;
  const k = Math.min(AMP_STEPS - 1, Math.floor(pos));
  return a[k] + (a[k + 1] - a[k]) * (pos - k);
}

/**
 * Distortion (SandBox's own processing, after the parameters of VEGAS's plug-in): each half of
 * the wave through its level curve, then optionally slew-limited (the wave may change by at most
 * a step per sample that grows with Slew amount: at 100 it is unlimited in practice) and
 * low-passed (a two-pole Butterworth filter at the start frequency), at the wet level, plus the
 * untouched sound at the dry level (−60 dB on either is none). Memory (slew, filter) starts from
 * silence at `start`.
 */
function applyDistortion(fx: AudioEffect, start: number, frames: number, tps: number, l: Float32Array, r: Float32Array): void {
  const sr = Math.round(TICKS_PER_SECOND / tps);
  const last = [0, 0];
  const lp = new Float64Array(8);
  stepParams(fx, start, tps, (q, from, to) => {
    const pos = levelTable(q.positive as number[]);
    const neg = levelTable(q.negative as number[]);
    const posA = amplitudeTable(pos);
    const negA = amplitudeTable(neg);
    const dry = Number(q.dry) <= -60 ? 0 : 10 ** (Number(q.dry) / 20);
    const wet = Number(q.wet) <= -60 ? 0 : 10 ** (Number(q.wet) / 20);
    const slew = q.slew === true;
    const amount = Math.min(100, Math.max(1, Number(q.slewAmount))) / 100;
    const maxStep = 2 * amount * amount * (44100 / sr);
    const f = q.lowPass === true ? lowPass(Math.min(Number(q.lowFreq), sr * 0.45), sr) : null;
    for (let i = from; i < to; i++) {
      for (let c = 0; c < 2; c++) {
        const ch = c === 0 ? l : r;
        const x = ch[i];
        let y = x > 0 ? shapeFast(pos, posA, x) : x < 0 ? -shapeFast(neg, negA, -x) : 0;
        if (slew) { y = Math.min(last[c] + maxStep, Math.max(last[c] - maxStep, y)); last[c] = y; }
        if (f) {
          const o = c * 4;
          const z = f[0] * y + f[1] * lp[o] + f[2] * lp[o + 1] - f[3] * lp[o + 2] - f[4] * lp[o + 3];
          lp[o + 1] = lp[o]; lp[o] = y; lp[o + 3] = lp[o + 2]; lp[o + 2] = z;
          y = z;
        }
        ch[i] = x * dry + y * wet;
      }
    }
  }, frames);
}

/** A two-pole Butterworth low-pass at `freq` Hz (Audio EQ Cookbook). */
function lowPass(freq: number, sr: number): Biquad {
  const w0 = (2 * Math.PI * Math.max(10, freq)) / sr;
  const cs = Math.cos(w0);
  const alpha = Math.sin(w0) / (2 * Math.SQRT1_2);
  const a0 = 1 + alpha;
  return [((1 - cs) / 2) / a0, (1 - cs) / a0, ((1 - cs) / 2) / a0, (-2 * cs) / a0, (1 - alpha) / a0];
}

/**
 * ExpressFX Distortion (SandBox's own processing, after the parameters of VEGAS's plug-in; no
 * memory): Distortion drives the sound up to 30 dB into a curve whose bend Slew sets — a tanh
 * curve scaled so full scale stays full scale, or with hard clipping a flat ceiling that comes
 * lower as Slew rises — and Distortion / Original mixes it with the untouched sound.
 */
function applyExpressDistortion(fx: AudioEffect, start: number, frames: number, tps: number, l: Float32Array, r: Float32Array): void {
  stepParams(fx, start, tps, (q, from, to) => {
    const d = Math.min(1, Math.max(0, Number(q.distortion)));
    const s = Math.min(1, Math.max(0, Number(q.slew)));
    const mix = Math.min(1, Math.max(0, Number(q.mix)));
    const drive = 10 ** ((d * 30) / 20);
    const hard = q.hard === true;
    const k = 0.1 + 2.9 * s;
    const norm = 1 / Math.tanh(k * drive);
    const ceiling = 1 - 0.75 * s;
    const shape = hard
      ? (x: number) => Math.min(ceiling, Math.max(-ceiling, x * drive)) / ceiling
      : (x: number) => Math.tanh(k * drive * x) * norm;
    for (let i = from; i < to; i++) {
      l[i] = mix * shape(l[i]) + (1 - mix) * l[i];
      r[i] = mix * shape(r[i]) + (1 - mix) * r[i];
    }
  }, frames);
}

/** Biquad coefficients, normalized: [b0, b1, b2, a1, a2]. */
export type Biquad = [number, number, number, number, number];

/**
 * One band's filter (Audio EQ Cookbook formulas): a peak, or a low or high shelf, at `freq` Hz
 * with `gain` dB and a width in octaves, at sample rate `sr`. Null when it changes nothing.
 */
export function eqBand(kind: 'low' | 'peak' | 'high', freq: number, gain: number, width: number, sr: number): Biquad | null {
  if (Math.abs(gain) < 1e-6) return null;
  const f0 = Math.min(Math.max(10, freq), sr * 0.45);
  const w0 = (2 * Math.PI * f0) / sr;
  const cs = Math.cos(w0);
  const sn = Math.sin(w0);
  const bw = Math.min(4, Math.max(0.05, width));
  const alpha = sn * Math.sinh(((Math.LN2 / 2) * bw * w0) / sn);
  const A = 10 ** (gain / 40);
  let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
  if (kind === 'peak') {
    b0 = 1 + alpha * A; b1 = -2 * cs; b2 = 1 - alpha * A;
    a0 = 1 + alpha / A; a1 = -2 * cs; a2 = 1 - alpha / A;
  } else {
    const sq = 2 * Math.sqrt(A) * alpha;
    if (kind === 'low') {
      b0 = A * ((A + 1) - (A - 1) * cs + sq); b1 = 2 * A * ((A - 1) - (A + 1) * cs); b2 = A * ((A + 1) - (A - 1) * cs - sq);
      a0 = (A + 1) + (A - 1) * cs + sq; a1 = -2 * ((A - 1) + (A + 1) * cs); a2 = (A + 1) + (A - 1) * cs - sq;
    } else {
      b0 = A * ((A + 1) + (A - 1) * cs + sq); b1 = -2 * A * ((A - 1) + (A + 1) * cs); b2 = A * ((A + 1) + (A - 1) * cs - sq);
      a0 = (A + 1) - (A - 1) * cs + sq; a1 = 2 * ((A - 1) - (A + 1) * cs); a2 = (A + 1) - (A - 1) * cs - sq;
    }
  }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0];
}

/** The EQ's active bands at project time `t`. */
function eqFilters(fx: AudioEffect, t: Ticks, sr: number): (Biquad | null)[] {
  const q = fx.anim ? paramsAt(fx.params as Params, fx.anim, t) : (fx.params as Params);
  return EQ_BANDS.map((b, i) => (q[`b${i + 1}on`] ? eqBand(b.kind, Number(q[`b${i + 1}freq`]), Number(q[`b${i + 1}gain`]), Number(q[`b${i + 1}width`]), sr) : null));
}

/**
 * The EQ in place over `frames` samples from project sample `start`, every filter starting from
 * silence there. Automated settings change the filters at each evaluation point (they hold for
 * `AUTOMATION_STEP` samples).
 */
function applyEq(fx: AudioEffect, start: number, frames: number, tps: number, l: Float32Array, r: Float32Array): void {
  const sr = Math.round(TICKS_PER_SECOND / tps);
  // Per band and channel: x1, x2, y1, y2 (double precision).
  const state = new Float64Array(EQ_BANDS.length * 2 * 4);
  let filters = eqFilters(fx, start * tps, sr);
  let next = fx.anim ? Math.floor(start / AUTOMATION_STEP) * AUTOMATION_STEP + AUTOMATION_STEP : Infinity;
  for (let i = 0; i < frames; i++) {
    const s = start + i;
    if (s >= next) {
      filters = eqFilters(fx, Math.floor(s / AUTOMATION_STEP) * AUTOMATION_STEP * tps, sr);
      next = Math.floor(s / AUTOMATION_STEP) * AUTOMATION_STEP + AUTOMATION_STEP;
    }
    let a = l[i];
    let b = r[i];
    for (let k = 0; k < filters.length; k++) {
      const f = filters[k];
      if (!f) continue;
      const o = k * 8;
      const ya = f[0] * a + f[1] * state[o] + f[2] * state[o + 1] - f[3] * state[o + 2] - f[4] * state[o + 3];
      state[o + 1] = state[o]; state[o] = a; state[o + 3] = state[o + 2]; state[o + 2] = ya;
      const yb = f[0] * b + f[1] * state[o + 4] + f[2] * state[o + 5] - f[3] * state[o + 6] - f[4] * state[o + 7];
      state[o + 5] = state[o + 4]; state[o + 4] = b; state[o + 7] = state[o + 6]; state[o + 6] = yb;
      a = ya;
      b = yb;
    }
    l[i] = a;
    r[i] = b;
  }
}

/** Gain and pan effects (and nothing else) as matrices; see `applyAudioChain`. */
function applyMatrices(chain: readonly AudioEffect[], start: number, frames: number, tps: number, l: Float32Array, r: Float32Array): void {
  const animated = chain.some((fx) => !fx.bypass && fx.anim);
  if (!animated) {
    const m = chainMatrix(chain, start * tps);
    for (let i = 0; i < frames; i++) {
      const a = l[i];
      const b = r[i];
      l[i] = m[0] * a + m[1] * b;
      r[i] = m[2] * a + m[3] * b;
    }
    return;
  }
  let point = Math.floor(start / AUTOMATION_STEP) * AUTOMATION_STEP;
  let m0 = chainMatrix(chain, point * tps);
  let m1 = chainMatrix(chain, (point + AUTOMATION_STEP) * tps);
  for (let i = 0; i < frames; i++) {
    const s = start + i;
    while (s >= point + AUTOMATION_STEP) {
      point += AUTOMATION_STEP;
      m0 = m1;
      m1 = chainMatrix(chain, (point + AUTOMATION_STEP) * tps);
    }
    const u = (s - point) / AUTOMATION_STEP;
    const a = l[i];
    const b = r[i];
    l[i] = (m0[0] + (m1[0] - m0[0]) * u) * a + (m0[1] + (m1[1] - m0[1]) * u) * b;
    r[i] = (m0[2] + (m1[2] - m0[2]) * u) * a + (m0[3] + (m1[3] - m0[3]) * u) * b;
  }
}
