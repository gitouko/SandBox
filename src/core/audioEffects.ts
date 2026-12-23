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
 * The 4-Band EQ (0.1.5; called Parametric EQ until 0.2.5, its stored kind is `eq`) is four bands like VEGAS's Track EQ (a low shelf, two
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
import { type Channels, type ParamDef, type Params, animatable, paramsAt, sanitizeKeys, sanitizeParams, type ParamValue } from './params.ts';
import { TICKS_PER_SECOND, type Ticks } from './time.ts';
import { AUDIO_INFO_025, applyAmplitudeModulation, applyLinearEq, applySimpleDelay, drawnFilter, peqAhead, peqFilter, simpleDelayHistory, type AmplitudeModulationParams, type GapperParams, type ParametricEqParams, type SimpleDelayParams } from './audioFx025.ts';
import { AUDIO_INFO_026, AUDIO_KINDS_026, STRETCHES_026, isAudio026, type AudioKind026, KEPT_FOR_VEGAS } from './audioFx026Info.ts';
import { NEUTRAL_026, ahead026, graphicTarget, history026, isGraphicEq, run026 } from './audioFx026.ts';
import { AUDIO_KINDS_027, CORRECTS_027, STAGE_PERIODS, applyChorus2, applyDistortion2, applyFlange2, history027, isAudio027, type AudioKind027, type Chorus2 } from './audioFx027.ts';
import { syncDefaults, syncDefs } from './tempo.ts';
import { REVERB_MODES, REVERB_STYLES, applyChorus, applyExpressDelay, applyExpressFlange, applyReverb, applySmoothEnhance, chorusHistory, dbShare, expressDelayHistory, reverbHistory, type ChorusSettings, type Stepper } from './delayFx.ts';

export type GainParams = { gain: number };
export type PanParams = { pan: number; mode: PanMode };
export type PanMode = 'balance-0' | 'balance-3' | 'balance-6' | 'constant-power' | 'add-channels';
export const PAN_MODES: readonly PanMode[] = ['balance-0', 'balance-3', 'balance-6', 'constant-power', 'add-channels'];
/** Four bands, each on/off, frequency (Hz), gain (dB) and width (octaves). */
export type EqParams = Record<`b${1 | 2 | 3 | 4}${'on' | 'freq' | 'gain' | 'width'}`, number | boolean>;

type Instance<K extends string, P extends Params> = { id: string; kind: K; bypass: boolean; params: P; anim?: Channels };
/** Distortion: a level curve for each half of the wave (input dB → output dB), slew limiting, a low-pass, dry and wet levels. */
export type DistortionParams = { dry: number; wet: number; positive: number[]; negative: number[]; slew: boolean; slewAmount: number; lowPass: boolean; lowFreq: number };
/** ExpressFX Distortion: distortion and slew (0–1), hard clipping, the wet share. */
export type ExpressDistortionParams = { distortion: number; slew: number; hard: boolean; mix: number };
/** Pitch Shift (the plug-in, not the event's own pitch): semitones and cents, optionally keeping the duration. */
export type PitchShiftParams = { semitones: number; cents: number; accuracy: number; antiAlias: boolean; preserve: boolean; mode: string };
/** Track Noise Gate: opens above the threshold (dB), opening over the attack and closing over the release (ms). */
export type GateParams = { threshold: number; attack: number; release: number };
/** Track Compressor: input and output gain (dB), threshold (dB), ratio (x:1), attack and release (ms), auto gain compensation, smooth saturation (a soft knee). */
export type CompressorParams = { input: number; output: number; threshold: number; ratio: number; attack: number; release: number; autoGain: boolean; smooth: boolean };
/** Track EQ: four bands, each on/off, a mode (low shelf, band, high shelf), frequency (Hz), gain (dB), bandwidth (octaves, bands) and rolloff (dB per octave, shelves). */
export type TrackEqParams = Record<`b${1 | 2 | 3 | 4}${'on' | 'mode' | 'freq' | 'gain' | 'width' | 'rolloff'}`, number | boolean | string>;

/** 0.2.4: VEGAS's Reverb, Smooth/Enhance, Chorus, Vibrato and the ExpressFX Delay, Chorus and Flange/Wah-Wah (`delayFx.ts`). */
export type ReverbParams = { mode: string; dry: number; wet: number; early: number; style: string; decay: number; predelay: number; bassCut: boolean; bassFreq: number; highCut: boolean; highFreq: number };
export type SmoothEnhanceParams = { operation: number };
export type ChorusParams = { input: number; dry: number; wet: number; invert: boolean; invertFeedback: boolean; size: number; rate: number; depth: number; feedback: number; delay: number; attenuate: boolean; cutoff: number; sync: boolean; note: string; multiplier: number };
export type VibratoParams = { semitones: number; frequency: number; output: number; graph: number[]; blend: boolean };
export type ExpressDelayParams = { delay: number; decay: number; mix: number };
export type ExpressChorusParams = { size: number; rate: number; depth: number; mix: number };
export type ExpressFlangeParams = { effect: string; rate: number; depth: number; mix: number };

export type AudioEffect = Instance<'gain', GainParams> | Instance<'pan', PanParams> | Instance<'eq', EqParams>
  | Instance<'reverb', ReverbParams> | Instance<'smooth-enhance', SmoothEnhanceParams> | Instance<'chorus', ChorusParams> | Instance<'vibrato', VibratoParams>
  | Instance<'express-delay', ExpressDelayParams> | Instance<'express-chorus', ExpressChorusParams> | Instance<'express-flange', ExpressFlangeParams>
  | Instance<'amplitude-modulation', AmplitudeModulationParams> | Instance<'simple-delay', SimpleDelayParams> | Instance<'parametric-eq', ParametricEqParams> | Instance<'gapper-snipper', GapperParams>
  | Instance<'distortion', DistortionParams> | Instance<'express-distortion', ExpressDistortionParams> | Instance<'pitch-shift-fx', PitchShiftParams>
  | Instance<'track-gate', GateParams> | Instance<'track-compressor', CompressorParams> | Instance<'track-eq', TrackEqParams>
  | { [K in AudioKind026]: Instance<K, Params> }[AudioKind026]
  | Instance<'express-distortion-2', ExpressDistortionParams> | Instance<'chorus-2', ChorusParams> | Instance<'express-chorus-2', ExpressChorusParams> | Instance<'express-flange-2', ExpressFlangeParams>;
export type AudioEffectKind = AudioEffect['kind'];

export interface AudioEffectInfo { name: string; params: ParamDef[]; defaults: Params }

/** The 4-Band EQ's bands (VEGAS's Track EQ layout). Named Parametric EQ before 0.2.5, which added VEGAS's plug-in of that name. */
export const EQ_BANDS: readonly { label: string; kind: 'low' | 'peak' | 'high'; freq: number }[] = [
  { label: 'Low shelf', kind: 'low', freq: 100 },
  { label: 'Low-mid', kind: 'peak', freq: 400 },
  { label: 'High-mid', kind: 'peak', freq: 2500 },
  { label: 'High shelf', kind: 'high', freq: 8000 },
];

/** Track EQ's bands at first (VEGAS's: a low shelf, two bands, a high shelf). */
export const TRACK_EQ_BANDS: readonly { mode: 'low' | 'band' | 'high'; freq: number; rolloff: string }[] = [
  { mode: 'low', freq: 100, rolloff: '12' },
  { mode: 'band', freq: 300, rolloff: '6' },
  { mode: 'band', freq: 1000, rolloff: '6' },
  { mode: 'high', freq: 5000, rolloff: '12' },
];

/** Level curves of Distortion: input level to output level in dB, −84 dB standing for silence. */
const LEVEL_CURVE = { type: 'curve' as const, stride: 2 as const, x: [-84, 0] as [number, number], y: [-84, 0] as [number, number], minPoints: 2, maxPoints: 32, pinned: true, xUnit: 'dB in', yUnit: 'dB out', digits: 1 };

/** VEGAS Time Stretch's modes (Pitch Shift with Preserve duration names one); SandBox's stretch does not use them. */
const STRETCH_MODES = ['Music 1 (minimum flange, may echo)', 'Music 2', 'Music 3 (less echo)', 'Music 4 (fast, good for bass)', 'Music 5', 'Music 6', 'Speech 1', 'Speech 2', 'Speech 3 (fast)', 'Solo instruments 1', 'Solo instruments 2', 'Solo instruments 3', 'Solo instruments 4 (less echo)', 'Solo instruments 5', 'Solo instruments 6', 'Solo instruments 7 (fast)', 'Drums, unpitched (minimum echo)', 'Drums (better for toms)', 'Drums (tiny echo)'];

const DB_LEVEL = (id: string, label: string, min: number, help: string) => ({ id, label, type: 'number' as const, min, max: 0, step: 0.1, digits: 1, unit: 'dB', help: `${help}; ${min} dB is none` });
const SHARE = (id: string, label: string, help: string) => ({ id, label, type: 'number' as const, min: 0, max: 1, step: 0.001, digits: 1, unit: '%', scale: 100, help });
const RATE = (def: string) => ({ id: 'rate', label: 'Rate', type: 'number' as const, min: 0.001, max: 20, step: 0.01, digits: 3, unit: 'Hz', help: def });
const DEPTH = { id: 'depth', label: 'Depth', type: 'number' as const, min: 0.01, max: 1, step: 0.001, digits: 1, unit: '%', scale: 100 };

const BASE_INFO: Record<Exclude<AudioEffectKind, AudioKind027>, AudioEffectInfo> = {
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
    name: '4-Band EQ',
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
    name: 'Pitch Shift (0.2.5)',
    params: [
      { id: 'semitones', label: 'Semitones', type: 'number', min: -50, max: 50, step: 1, digits: 0, unit: 'st' },
      { id: 'cents', label: 'Cents', type: 'number', min: -100, max: 100, step: 0.1, digits: 1, unit: 'ct' },
      { id: 'accuracy', label: 'Accuracy', type: 'number', fixed: KEPT_FOR_VEGAS, min: 1, max: 3, step: 1, digits: 0, help: 'VEGAS\'s interpolation quality (1–3). SandBox always resamples with its band-limited filter; the value is kept' },
      { id: 'antiAlias', label: 'Apply an anti-alias filter during pitch shift', type: 'bool', fixed: KEPT_FOR_VEGAS, help: 'Raised sound is band-limited either way in SandBox; kept for VEGAS projects' },
      { id: 'preserve', label: 'Preserve duration', type: 'bool', help: 'On: the sound keeps its length. Off: it plays faster or slower like a tape, shorter or longer than before (the event keeps its length: silence after a shorter sound, the rest of a longer one cut)' },
      { id: 'mode', label: 'Stretch mode', type: 'choice', fixed: KEPT_FOR_VEGAS, options: STRETCH_MODES.map((label, i) => ({ value: `a${String(i + 1).padStart(2, '0')}`, label })), help: 'VEGAS\'s Time Stretch mode for Preserve duration; SandBox\'s stretch does not use it (kept for VEGAS projects)' },
    ],
    defaults: { semitones: 0, cents: 0, accuracy: 2, antiAlias: false, preserve: false, mode: 'a01' },
  },
  'track-gate': {
    name: 'Track Noise Gate',
    params: [
      { id: 'threshold', label: 'Threshold level', type: 'number', min: -80, max: 0, step: 0.1, digits: 1, unit: 'dB', help: 'Sound below this level is silenced; at −80 dB (the lowest) the gate stays open' },
      { id: 'attack', label: 'Attack time', type: 'number', min: 0, max: 500, step: 1, digits: 0, unit: 'ms', help: 'How long the gate takes to open' },
      { id: 'release', label: 'Release time', type: 'number', min: 1, max: 5000, step: 1, digits: 0, unit: 'ms', help: 'How long the gate takes to close' },
    ],
    defaults: { threshold: -80, attack: 3, release: 100 },
  },
  'track-compressor': {
    name: 'Track Compressor',
    params: [
      { id: 'input', label: 'Input gain', type: 'number', min: -60, max: 25, step: 0.1, digits: 1, unit: 'dB' },
      { id: 'output', label: 'Output gain', type: 'number', min: -60, max: 25, step: 0.1, digits: 1, unit: 'dB' },
      { id: 'threshold', label: 'Threshold', type: 'number', min: -60, max: 0, step: 0.1, digits: 1, unit: 'dB', help: 'Levels above this are reduced' },
      { id: 'ratio', label: 'Amount (x:1)', type: 'number', min: 1, max: 500, step: 0.1, digits: 1, help: 'Each this many dB above the threshold come out as 1 dB; 1 changes nothing' },
      { id: 'attack', label: 'Attack', type: 'number', min: 0, max: 500, step: 1, digits: 0, unit: 'ms', help: 'How fast the level detector follows rising sound' },
      { id: 'release', label: 'Release', type: 'number', min: 0, max: 5000, step: 1, digits: 0, unit: 'ms', help: 'How fast it follows falling sound' },
      { id: 'autoGain', label: 'Auto gain compensation', type: 'bool', help: 'Raises the output by what full-scale sound loses' },
      { id: 'smooth', label: 'Smooth saturation', type: 'bool', help: 'A soft knee (6 dB wide) instead of a hard one at the threshold' },
    ],
    defaults: { input: 0, output: 0, threshold: 0, ratio: 1, attack: 15, release: 250, autoGain: true, smooth: false },
  },
  'track-eq': {
    name: 'Track EQ',
    params: TRACK_EQ_BANDS.flatMap((_b, i): ParamDef[] => {
      const n = i + 1;
      return [
        { id: `b${n}on`, label: `Band ${n}`, type: 'bool', help: `Turns band ${n} on or off` },
        { id: `b${n}mode`, label: `Band ${n} mode`, type: 'choice', options: [{ value: 'low', label: 'Low Shelf' }, { value: 'band', label: 'Band' }, { value: 'high', label: 'High Shelf' }] },
        { id: `b${n}freq`, label: `Band ${n} frequency`, type: 'number', min: 20, max: 20000, step: 1, digits: 0, unit: 'Hz', help: 'A band\'s center; a shelf\'s middle (half its gain)' },
        { id: `b${n}gain`, label: `Band ${n} gain`, type: 'number', min: -25, max: 15, step: 0.1, digits: 1, unit: 'dB', help: '0 dB leaves it unchanged' },
        { id: `b${n}width`, label: `Band ${n} bandwidth`, type: 'number', min: 0.1, max: 4, step: 0.1, digits: 1, unit: 'oct', help: 'Bands only' },
        { id: `b${n}rolloff`, label: `Band ${n} rolloff`, type: 'choice', options: [{ value: '6', label: '6 dB/oct.' }, { value: '12', label: '12 dB/oct.' }, { value: '18', label: '18 dB/oct.' }, { value: '24', label: '24 dB/oct.' }], help: 'Shelves only' },
      ];
    }),
    defaults: Object.fromEntries(TRACK_EQ_BANDS.flatMap((b, i) => [[`b${i + 1}on`, true], [`b${i + 1}mode`, b.mode], [`b${i + 1}freq`, b.freq], [`b${i + 1}gain`, 0], [`b${i + 1}width`, 1], [`b${i + 1}rolloff`, b.rolloff]])),
  },
  reverb: {
    name: 'Reverb',
    params: [
      { id: 'mode', label: 'Reverberation mode', type: 'choice', options: REVERB_MODES.map((m, i) => ({ value: String(i), label: m.label })), help: 'The space: its size, brightness and density' },
      DB_LEVEL('dry', 'Dry out', -80, 'Level of the untouched sound'),
      DB_LEVEL('wet', 'Reverb out', -80, 'Level of the reverberation'),
      DB_LEVEL('early', 'Early out', -80, 'Level of the early reflections'),
      { id: 'style', label: 'Early reflection style', type: 'choice', options: REVERB_STYLES.map((s, i) => ({ value: String(i), label: s.label })), help: 'When the first reflections arrive, and from which side' },
      { id: 'decay', label: 'Decay time', type: 'number', min: 0.5, max: 5, step: 0.1, digits: 1, unit: 's', help: 'How long the reverberation takes to fall by 60 dB' },
      { id: 'predelay', label: 'Pre-delay', type: 'number', min: 0, max: 200, step: 1, digits: 0, unit: 'ms', help: 'The time before the reverberation begins' },
      { id: 'bassCut', label: 'Attenuate bass frequencies', type: 'bool' },
      { id: 'bassFreq', label: 'Bass attenuation frequency', type: 'number', min: 10, max: 5000, step: 1, digits: 0, unit: 'Hz', help: 'Sound below this reaches the reverberation weaker' },
      { id: 'highCut', label: 'Attenuate high frequencies', type: 'bool' },
      { id: 'highFreq', label: 'High attenuation frequency', type: 'number', min: 100, max: 15000, step: 1, digits: 0, unit: 'Hz', help: 'Sound above this reaches the reverberation weaker' },
    ],
    defaults: { mode: '0', dry: 0, wet: -35, early: -20, style: '3', decay: 2.5, predelay: 30, bassCut: true, bassFreq: 20, highCut: true, highFreq: 12000 },
  },
  'smooth-enhance': {
    name: 'Smooth/Enhance',
    params: [{ id: 'operation', label: 'Operation', type: 'number', min: -5, max: 5, step: 1, digits: 0, help: 'Below 0 smooths (softens the highs, more at −5); above 0 enhances them (more at 5); 0 changes nothing' }],
    defaults: { operation: 0 },
  },
  chorus: {
    name: 'Chorus',
    params: [
      DB_LEVEL('input', 'Input gain', -60, 'Level of the sound entering the chorus'),
      DB_LEVEL('dry', 'Dry out', -60, 'Level of the untouched sound'),
      DB_LEVEL('wet', 'Chorus out', -60, 'Level of the chorus voices'),
      { id: 'invert', label: 'Invert chorus phase', type: 'bool' },
      { id: 'invertFeedback', label: 'Invert feedback phase', type: 'bool' },
      { id: 'size', label: 'Chorus size', type: 'number', min: 1, max: 3, step: 1, digits: 0, help: 'How many voices' },
      RATE('How fast the voices\' delay swings'),
      { ...DEPTH, help: 'How far the voices\' delay swings: 100 % from none to twice the chorus delay' },
      { id: 'feedback', label: 'Feedback', type: 'number', min: 0, max: 1, step: 0.001, digits: 1, unit: '%', scale: 100, help: 'How much of each voice goes round again (held below 99 %)' },
      { id: 'delay', label: 'Chorus out delay', type: 'number', min: 0.1, max: 100, step: 0.1, digits: 1, unit: 'ms', help: 'The voices\' delay around which they swing' },
      { id: 'attenuate', label: 'Attenuate high frequencies', type: 'bool' },
      { id: 'cutoff', label: 'Attenuation frequency', type: 'number', min: 100, max: 10000, step: 1, digits: 0, unit: 'Hz', help: 'The voices are softened above this' },
      ...syncDefs('', 'rate'),
    ],
    defaults: { input: 0, dry: -6, wet: -4.4, invert: false, invertFeedback: false, size: 3, rate: 0.8, depth: 0.03, feedback: 0, delay: 40, attenuate: false, cutoff: 5000, ...syncDefaults('') },
  },
  vibrato: {
    name: 'Vibrato',
    params: [
      { id: 'semitones', label: 'Semitones', type: 'number', min: 0.01, max: 24, step: 0.01, digits: 2, unit: 'st', help: 'How far the pitch moves at the graph\'s top and bottom' },
      { id: 'frequency', label: 'Modulation freq.', type: 'number', min: 0.001, max: 1000, step: 0.1, digits: 3, unit: 'Hz', help: 'How many times a second the graph repeats' },
      { id: 'output', label: 'Output gain', type: 'number', min: -80, max: 24, step: 0.1, digits: 1, unit: 'dB', help: '−80 dB is silence' },
      { id: 'graph', label: 'Graph', type: 'curve', stride: 2, x: [0, 1000], y: [-100, 100], minPoints: 2, maxPoints: 32, pinned: true, xUnit: 'cycle', yUnit: '%', digits: 0, help: 'The pitch over one cycle: 100 is the semitones up, −100 down, 0 the sound\'s own pitch' },
      { id: 'blend', label: 'Blend graph edges', type: 'bool', help: 'Smooths the jump where the graph\'s end meets its start' },
    ],
    defaults: { semitones: 12, frequency: 1, output: 0, graph: [0, 0, 1000, 0], blend: false },
  },
  'express-delay': {
    name: 'ExpressFX Delay',
    params: [
      { id: 'delay', label: 'Delay', type: 'number', min: 0, max: 1000, step: 1, digits: 1, unit: 'ms', help: 'The time between echoes' },
      { id: 'decay', label: 'Decay', type: 'number', min: 0, max: 0.9, step: 0.001, digits: 1, unit: '%', scale: 100, help: 'Each echo\'s level as a share of the one before (0: a single echo)' },
      SHARE('mix', 'Delay / Original', 'Share of the echoes in the result'),
    ],
    defaults: { delay: 250, decay: 0, mix: 0.5 },
  },
  'express-chorus': {
    name: 'ExpressFX Chorus',
    params: [
      { id: 'size', label: 'Size', type: 'number', min: 1, max: 3, step: 1, digits: 0, help: 'How many voices' },
      RATE('How fast the voices\' delay swings'),
      { ...DEPTH, help: 'How far the voices\' delay swings' },
      SHARE('mix', 'Chorus / Original', 'Share of the chorus in the result'),
    ],
    defaults: { size: 1, rate: 0.1, depth: 0.5, mix: 0.5 },
  },
  'express-flange': {
    name: 'ExpressFX Flange/Wah-Wah',
    params: [
      { id: 'effect', label: 'Effect', type: 'choice', options: [{ value: 'flange', label: 'Flange' }, { value: 'wah', label: 'Wah-Wah' }] },
      RATE('How fast the effect sweeps'),
      { ...DEPTH, help: 'How far it sweeps' },
      SHARE('mix', 'Effect / Original', 'Share of the effect in the result'),
    ],
    defaults: { effect: 'flange', rate: 1, depth: 0.5, mix: 0.5 },
  },
  ...AUDIO_INFO_025,
  ...(AUDIO_INFO_026 as Record<AudioKind026, AudioEffectInfo>),
};

/** Every audio effect; a corrected one has the controls of the one it replaces, which says which version it is from. */
export const AUDIO_EFFECT_INFO = Object.fromEntries(Object.entries(BASE_INFO).flatMap(([k, info]) => {
  const now = AUDIO_KINDS_027.find((n) => CORRECTS_027[n] === k);
  return now ? [[now, info], [k, { ...info, name: `${info.name} (0.2.6)` }]] : [[k, info]];
})) as Record<AudioEffectKind, AudioEffectInfo>;

/** Effects a corrected one replaced: they still open and sound as they did, and are changed only on request. */
export const REVISED_AUDIO: Partial<Record<AudioEffectKind, AudioEffectKind>> = { 'pitch-shift-fx': 'pitch-shift-2', ...(Object.fromEntries(AUDIO_KINDS_027.map((k) => [CORRECTS_027[k], k])) as Partial<Record<AudioEffectKind, AudioEffectKind>>) };
export const isRevisedAudio = (kind: string): boolean => Object.hasOwn(REVISED_AUDIO, kind);
/** A replaced effect as the current one, with its settings (the same controls). */
export function upgradeAudioEffect(fx: AudioEffect): AudioEffect {
  const kind = REVISED_AUDIO[fx.kind];
  return kind ? ({ ...fx, kind, params: sanitizeAudioEffectParams(kind, fx.params) } as AudioEffect) : fx;
}
/** The effects there are to add. */
export const AUDIO_EFFECT_KINDS = (Object.keys(AUDIO_EFFECT_INFO) as AudioEffectKind[]).filter((k) => !isRevisedAudio(k));
/** Pitch Shift: on events, and since 0.3.4 on tracks (`audio/eventFx.ts` runs both). */
export const PITCH_AUDIO_FX: readonly AudioEffectKind[] = ['pitch-shift-fx', 'pitch-shift-2'];
export const isPitchFx = (k: string): k is 'pitch-shift-fx' | 'pitch-shift-2' => k === 'pitch-shift-fx' || k === 'pitch-shift-2';
/** Effects that put time into the sound or take it out: Audio Event FX only (on a track they would move everything after them away from the picture). */
export const EVENT_ONLY_AUDIO_FX: readonly AudioEffectKind[] = ['vibrato', 'gapper-snipper', ...STRETCHES_026.filter((k) => !isPitchFx(k))];
/** Master Audio FX kinds (0.2.4): the track kinds that work on one continuous stream (no pitch: that takes the track renderer). */
export const MASTER_AUDIO_FX = AUDIO_EFFECT_KINDS.filter((k) => !EVENT_ONLY_AUDIO_FX.includes(k) && !isPitchFx(k));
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
    out[d.id] = sanitizeKeys(d, keys, info.defaults[d.id]);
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

/**
 * `panMatrix` without allocating, into `m` (the track pan runs it per sample
 * under a pan envelope).
 */
export function panInto(pan: number, mode: PanMode, m: Float64Array): void {
  const p = pan < -1 ? -1 : pan > 1 ? 1 : pan;
  if (mode === 'constant-power') {
    const th = ((p + 1) * Math.PI) / 4;
    const l = Math.cos(th) / 2;
    const r = Math.sin(th) / 2;
    m[0] = l; m[1] = l; m[2] = r; m[3] = r;
    return;
  }
  if (mode === 'add-channels') {
    if (p >= 0) { m[0] = 1 - p; m[1] = 0; m[2] = p; m[3] = 1; } else { m[0] = 1; m[1] = -p; m[2] = 0; m[3] = 1 + p; }
    return;
  }
  const c = mode === 'balance-3' ? BALANCE_3 : mode === 'balance-6' ? BALANCE_6 : 1;
  const near = c + (1 - c) * Math.abs(p);
  const far = c * (1 - Math.abs(p));
  if (p >= 0) { m[0] = far; m[1] = 0; m[2] = 0; m[3] = near; } else { m[0] = near; m[1] = 0; m[2] = 0; m[3] = far; }
}
const BALANCE_3 = 10 ** (-3 / 20);
const BALANCE_6 = 10 ** (-6 / 20);

/** Whether a pan of 0 in `mode` leaves the sound as it is (Balance 0 dB and Add Channels do; the others lower the center). */
export const panCenterIsIdentity = (mode: PanMode): boolean => mode === 'balance-0' || mode === 'add-channels';

export const PAN_MODE_LABELS: Record<PanMode, string> = {
  'balance-0': 'Balance [0 dB]',
  'balance-3': 'Balance [-3 dB]',
  'balance-6': 'Balance [-6 dB]',
  'constant-power': 'Constant Power',
  'add-channels': 'Add Channels',
};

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

/** Whether a chain changes the sound at all (a bypassed, neutral or empty chain does not). */
export const activeChain = (chain: readonly AudioEffect[] | undefined): chain is readonly AudioEffect[] => !!chain && chain.some((fx) => !fx.bypass && !neutralEffect(fx));

/**
 * An effect that changes nothing at any time (0.2.2): Track Noise Gate at the
 * lowest threshold (−80 dB, VEGAS's default: open), Track Compressor at 1:1
 * with no gain, Track EQ with every band off or at 0 dB. Such instances keep
 * their identity and settings but are skipped, so VEGAS's default track
 * plug-ins cost nothing.
 */
export function neutralEffect(fx: AudioEffect): boolean {
  const animated = (ids: string[]) => !!fx.anim && ids.some((id) => (fx.anim![id]?.length ?? 0) > 0);
  if (fx.kind === 'track-gate') return fx.params.threshold <= -80 && !animated(['threshold']);
  if (fx.kind === 'track-compressor') return fx.params.ratio <= 1 && fx.params.input === 0 && fx.params.output === 0 && !animated(['ratio', 'input', 'output']);
  if (fx.kind === 'track-eq') return [1, 2, 3, 4].every((n) => !fx.params[`b${n}on` as 'b1on'] || fx.params[`b${n}gain` as 'b1gain'] === 0) && !animated([1, 2, 3, 4].flatMap((n) => [`b${n}on`, `b${n}gain`]));
  // 0.2.4: Smooth/Enhance at 0; the ExpressFX mixes at 0 % of the effect; a Reverb with only the dry sound at 0 dB.
  if (fx.kind === 'smooth-enhance') return Math.round(fx.params.operation) === 0 && !animated(['operation']);
  if (fx.kind === 'express-delay' || fx.kind === 'express-chorus' || fx.kind === 'express-flange' || fx.kind === 'express-chorus-2' || fx.kind === 'express-flange-2') return fx.params.mix === 0 && !animated(['mix']);
  // 0.2.5: an equalizer that changes nothing, a delay or a modulation whose own sound is off.
  if (fx.kind === 'parametric-eq') return fx.params.amount === 0 && fx.params.output === 0 && !animated(['amount', 'output']);
  if (fx.kind === 'simple-delay' || fx.kind === 'amplitude-modulation') return fx.params.dry === 0 && fx.params.wet <= -80 && !animated(['dry', 'wet']);
  if (isAudio026(fx.kind)) { const rest = NEUTRAL_026[fx.kind]; return !!rest && rest.at(fx.params as Params) && !animated(rest.ids); }
  if (fx.kind === 'reverb') return fx.params.dry === 0 && fx.params.wet <= -80 && fx.params.early <= -80 && !animated(['dry', 'wet', 'early']);
  return false;
}

/** The transposition of a Pitch Shift with settings `q`, in cents. */
export const pitchFxCents = (q: Params): number => Number(q.semitones) * 100 + Number(q.cents);
/** A chain a track renderer has to run in stages (0.3.4): one with a Pitch Shift that transposes. */
export const stagedChain = (chain: readonly AudioEffect[] | undefined): boolean =>
  !!chain && chain.some((fx) => !fx.bypass && isPitchFx(fx.kind) && (pitchFxCents(fx.params as Params) !== 0 || !!fx.anim?.semitones?.length || !!fx.anim?.cents?.length));

/** Effects with memory: their output depends on earlier samples. */
export const hasMemory = (fx: AudioEffect): boolean => LEGACY_MEMORY.has(fx.kind) || LONG_MEMORY.has(fx.kind);
/** The effects with memory before 0.2.4: a fixed pre-roll of `LEGACY_HISTORY` seconds settles them (as it always did). */
const LEGACY_MEMORY = new Set<AudioEffectKind>(['eq', 'distortion', 'track-gate', 'track-compressor', 'track-eq']);
/** 0.2.4's effects with memory: each states how long its memory lasts (`effectHistory`). */
const LONG_MEMORY = new Set<AudioEffectKind>(['chorus-2', 'express-chorus-2', 'express-flange-2', 'reverb', 'smooth-enhance', 'chorus', 'express-delay', 'express-chorus', 'express-flange', 'amplitude-modulation', 'simple-delay', 'parametric-eq',
  // 0.2.6: all but the two that only follow the clock.
  ...AUDIO_KINDS_026.filter((k) => k !== 'express-stutter' && k !== 'express-amplitude-modulation' && !STRETCHES_026.includes(k))]);
export const LEGACY_HISTORY = 1;
/** The longest history a chain is given (seconds): memory older than this is treated as gone. */
export const MAX_HISTORY = 60;

/** One effect's history in seconds for parameters `q` (0.2.4 effects only). */
function historyOf(fx: AudioEffect, q: Params): number {
  switch (fx.kind) {
    case 'reverb': return reverbHistory(q);
    case 'smooth-enhance': return 0.05;
    case 'chorus': return chorusHistory({ delayMs: Number(q.delay), depth: Number(q.depth), feedback: Number(q.feedback) });
    case 'express-chorus': return chorusHistory({ delayMs: EXPRESS_CHORUS_MS, depth: Number(q.depth), feedback: 0 });
    case 'express-delay': return expressDelayHistory(q);
    case 'express-flange': return q.effect === 'wah' ? 0.05 : chorusHistory({ delayMs: 1, depth: 1, feedback: 0.5 });
    case 'amplitude-modulation': return 0.05;
    case 'simple-delay': return simpleDelayHistory(q);
    // Half of its filter, at the lowest sample rate a project has (8 kHz).
    case 'parametric-eq': case 'graphic-eq': case 'express-graphic-eq': return peqAhead(q.accuracy) / 8000;
    default: return isAudio027(fx.kind) ? history027(fx.kind, q) : isAudio026(fx.kind) ? history026(fx.kind, q) : 0;
  }
}

const histories = new WeakMap<AudioEffect, number>();
/** Points looked at between two keyframe times, at most. */
const HISTORY_POINTS = 16;

/**
 * How many seconds of earlier input an effect's output depends on, to −96 dB (0: none): the
 * longest over its static settings, every keyframe and (0.2.5) the times between them, so
 * automation never cuts a tail short. Between keyframes it can be longer than at any of them:
 * a delay that shortens while its feedback rises lasts longest halfway.
 */
export function effectHistory(fx: AudioEffect): number {
  if (fx.bypass || neutralEffect(fx) || !LONG_MEMORY.has(fx.kind)) return 0;
  const known = histories.get(fx);
  if (known !== undefined) return known;
  let h = historyOf(fx, fx.params as Params);
  const times = [...new Set(Object.values(fx.anim ?? {}).flatMap((keys) => keys.map((k) => k.time)))].sort((a, b) => a - b);
  const at = (t: number) => historyOf(fx, paramsAt(fx.params as Params, fx.anim, t));
  for (const t of times) h = Math.max(h, at(t));
  const points = Math.max(3, Math.min(HISTORY_POINTS, Math.floor(4096 / Math.max(1, times.length))));
  for (let i = 0; i + 1 < times.length; i++) {
    for (let k = 1; k < points; k++) {
      // Slightly more than what was found: the longest may lie between two of the points.
      const x = at(times[i] + ((times[i + 1] - times[i]) * k) / points);
      if (x > h) h = x * 1.03;
    }
  }
  h = Math.min(MAX_HISTORY, h);
  histories.set(fx, h);
  return h;
}

/** Samples after a moment that a chain needs for it (0.2.5: Parametric EQ's filters reach forward; 0.2.6: look-aheads; effects in a row add up). */
export function chainAhead(chain: readonly AudioEffect[] | undefined, sr = 48000): number {
  return (chain ?? []).reduce((n, fx) => n + (fx.bypass || neutralEffect(fx) ? 0 : effectAhead(fx, sr)), 0);
}

const aheadOf = (kind: AudioEffectKind, q: Params, sr: number): number => (kind === 'parametric-eq' || isGraphicEq(kind) ? peqAhead(q.accuracy) : ahead026(kind, q, sr));
/** One effect's look-ahead: the longest any of its keyframes gives it (0.3.4). */
function effectAhead(fx: AudioEffect, sr: number): number {
  const own = aheadOf(fx.kind, fx.params as Params, sr);
  const ids = branchIds(fx);
  if (!ids) return own;
  // A look-ahead that glides from one key to the next is never longer than at both.
  return ids.flatMap((id) => fx.anim![id]).reduce((n, k) => Math.max(n, aheadOf(fx.kind, paramsAt(fx.params as Params, fx.anim, k.time), sr)), own);
}

// Settings that make an effect another one (0.3.4)

/**
 * Settings an effect takes once, when it starts, because its structure follows from them: a filter's
 * order, a room, a number of stages, how far it looks ahead. Their keyframes run the effect once for
 * each value, all fed the same sound from far enough back to have settled, and go from one to the next
 * over 10 ms from the key on; a number that glides goes from one value's sound to the next one's all
 * the time. Everything else an effect reads as it runs, every `AUTOMATION_STEP` samples.
 */
const BRANCHES: Partial<Record<AudioEffectKind, readonly string[]>> = {
  reverb: ['mode', 'style'], 'express-reverb': ['room'], 'express-flange': ['effect'], 'express-flange-2': ['effect'], 'flange-wah-wah': ['effect'],
  'parametric-eq': ['style', 'accuracy'], 'graphic-eq': ['accuracy'], 'express-graphic-eq': ['accuracy'], dither: ['depth', 'noise', 'shaping'], 'resonant-filter': ['type', 'filterOrder'],
  'multi-band-dynamics': ['b1type', 'b2type', 'b3type', 'b4type'], 'wave-hammer': ['scan', 'lookAhead', 'maxLookAhead'], 'studio-gate': ['hold', 'lookAhead', 'filterType'], 'studio-limiter': ['attack'],
  'tube-stage': ['stages', 'class'], 'studio-compressor': ['filterType'], phaser: ['stages'], 'chorus-flanger': ['mode'], 'studio-reverb': ['mode'], 'stereo-delay': ['mode'],
};
const BRANCH_FADE = 0.01;
/** A gliding number's values are taken this many samples apart, on the project's sample grid. */
const BRANCH_GRID = 4096;

/** The settings of `fx` with keyframes that need branches, or null. */
export function branchIds(fx: AudioEffect): string[] | null {
  const ids = fx.anim ? BRANCHES[fx.kind]?.filter((id) => fx.anim![id]?.length) : undefined;
  return ids?.length ? ids : null;
}

const branches = new WeakMap<AudioEffect, Map<string, AudioEffect>>();
/** `fx` with these settings standing still; the same object for the same values, so that what is remembered of its other keyframes is. */
function branchOf(fx: AudioEffect, ids: readonly string[], values: readonly ParamValue[]): { sig: string; fx: AudioEffect } {
  const sig = JSON.stringify(values);
  let own = branches.get(fx);
  if (!own) branches.set(fx, (own = new Map()));
  let b = own.get(sig);
  if (!b) {
    const anim = { ...fx.anim };
    for (const id of ids) delete anim[id];
    const { anim: _a, ...rest } = fx;
    b = { ...rest, params: { ...(fx.params as Params), ...Object.fromEntries(ids.map((id, i) => [id, values[i]])) }, ...(Object.keys(anim).length ? { anim } : {}) } as AudioEffect;
    if (own.size > 512) own.clear();
    own.set(sig, b);
  }
  return { sig, fx: b };
}

interface BranchSpan { a: number; b: number; from: AudioEffect; to: AudioEffect; xf: number }

/** What plays when over project samples [start, end): from one branch to another over `xf` samples from `a` on. */
function branchSpans(fx: AudioEffect, ids: readonly string[], start: number, end: number, tps: number): BranchSpan[] {
  const sr = TICKS_PER_SECOND / tps;
  const at = (s: number) => { const q = paramsAt(fx.params as Params, fx.anim, Math.round(s * tps)); return branchOf(fx, ids, ids.map((id) => (typeof q[id] === 'number' ? Math.round((q[id] as number) * 1e4) / 1e4 : q[id]))); };
  const keys = [...new Set(ids.flatMap((id) => fx.anim![id].map((k) => Math.ceil(k.time / tps))))].sort((x, y) => x - y);
  const cuts = [start, ...keys.filter((k) => k > start && k < end), end];
  const out: BranchSpan[] = [];
  const fade = Math.round(BRANCH_FADE * sr);
  // The branch before the first span, for a key that lies on it.
  let was = at(start - 1);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const [a, b] = [cuts[i], cuts[i + 1]];
    const here = at(a);
    if (at(b - 1).sig === here.sig) { out.push({ a, b, from: was.fx, to: here.fx, xf: was.sig === here.sig ? 0 : fade }); was = here; continue; }
    // A number on its way: one value's sound into the next one's.
    let from = here;
    for (let x = a; x < b;) {
      const y = Math.min(b, (Math.floor(x / BRANCH_GRID) + 1) * BRANCH_GRID);
      const to = at(y === b ? b - 1 : y);
      out.push({ a: x, b: y, from: from.fx, to: to.fx, xf: from.sig === to.sig ? 0 : y - x });
      from = to;
      x = y;
    }
    was = from;
  }
  return out;
}

/** An effect whose structure is animated, in place (`BRANCHES`). */
function applyBranches(fx: AudioEffect, ids: readonly string[], start: number, frames: number, tps: number, l: Float32Array, r: Float32Array, origin: number): void {
  const sr = Math.round(TICKS_PER_SECOND / tps);
  const spans = branchSpans(fx, ids, start, start + frames, tps);
  const reach = new Map<AudioEffect, [number, number]>();
  const need = (b: AudioEffect, x: number, y: number) => { const r0 = reach.get(b); reach.set(b, r0 ? [Math.min(r0[0], x), Math.max(r0[1], y)] : [x, y]); };
  for (const s of spans) { need(s.to, s.a, s.b); if (s.xf) need(s.from, s.a, Math.min(s.b, s.a + s.xf)); }
  if (reach.size === 1) { applyOne([...reach.keys()][0], start, frames, tps, l, r, origin); return; }
  const back = Math.ceil(effectHistory(fx) * sr);
  const ahead = effectAhead(fx, sr);
  const made = new Map<AudioEffect, { at: number; l: Float32Array; r: Float32Array }>();
  for (const [b, [x, y]] of reach) {
    const from = Math.max(start, x - back);
    const to = Math.min(start + frames, y + ahead);
    const [bl, br] = [l.slice(from - start, to - start), r.slice(from - start, to - start)];
    applyOne(b, from, to - from, tps, bl, br, origin);
    made.set(b, { at: from, l: bl, r: br });
  }
  for (const s of spans) {
    const to = made.get(s.to)!;
    const from = made.get(s.from);
    for (let x = s.a; x < s.b; x++) {
      const i = x - to.at;
      let [a, b] = [to.l[i], to.r[i]];
      if (from && x - s.a < s.xf) { const w = (x - s.a + 0.5) / s.xf; const j = x - from.at; a = from.l[j] + (a - from.l[j]) * w; b = from.r[j] + (b - from.r[j]) * w; }
      l[x - start] = a;
      r[x - start] = b;
    }
  }
}

/**
 * A chain's history (0.2.4): the pre-roll its fixed segments need so that every sample is
 * settled. Effects in a row add up (a delay feeding a reverb reaches back through both); the
 * effects with memory before 0.2.4 keep their one second, so chains of them only are mixed
 * exactly as before. At most `MAX_HISTORY` (beyond it the result is an approximation).
 */
export function chainHistory(chain: readonly AudioEffect[] | undefined): number {
  if (!chain) return 0;
  let legacy = false;
  let sum = 0;
  for (const fx of chain) {
    if (fx.bypass || neutralEffect(fx)) continue;
    if (LEGACY_MEMORY.has(fx.kind)) legacy = true;
    else sum += effectHistory(fx);
  }
  if (sum <= 0) return legacy ? LEGACY_HISTORY : 0;
  return Math.min(MAX_HISTORY, sum + (legacy ? LEGACY_HISTORY : 0));
}

/** The history of a chain's 0.2.4 effects alone (Audio Event FX add it to their own pre-roll). */
export function longHistory(chain: readonly AudioEffect[]): number {
  return Math.min(MAX_HISTORY, chain.reduce((s, fx) => s + effectHistory(fx), 0));
}

/** ExpressFX Chorus's voices swing around this delay. */
export const EXPRESS_CHORUS_MS = 20;

const frac = (x: number) => x - Math.floor(x);
/** Automation steps between cached oscillator phases (about 5.5 s at 48 kHz). */
const PHASE_MARK = 4096;
const phaseMarks = new WeakMap<AudioEffect, Map<string, { sr: number; marks: number[] }>>();

/**
 * An oscillator's phase (turns) at sample `s` of its clock: the integral of its rate parameter
 * `id` (Hz) from sample 0, the rate held over each automation step as the processing holds it,
 * so it never restarts at a segment, a seek or a loop. Before 0 the first value holds. `name`
 * tells an effect's several oscillators apart.
 */
export function lfoPhase(fx: AudioEffect, id: string, s: number, tps: number, rate: (q: Params) => number = (q) => Number(q[id]), name = id): number {
  const sr = Math.round(TICKS_PER_SECOND / tps);
  const q = fx.params as Params;
  // (An id of '' stands for a rate that several settings make, 0.2.6.)
  if (id ? !fx.anim?.[id]?.length : !fx.anim) return frac((rate(q) * s) / sr);
  const rateAt = (point: number) => rate(paramsAt(q, fx.anim, Math.max(0, point) * tps));
  if (s < 0) return frac((rateAt(0) * s) / sr);
  let own = phaseMarks.get(fx);
  if (!own) phaseMarks.set(fx, (own = new Map()));
  let entry = own.get(name);
  if (!entry || entry.sr !== sr) { entry = { sr, marks: [0] }; own.set(name, entry); }
  const stepIdx = Math.floor(s / AUTOMATION_STEP);
  const k = Math.floor(stepIdx / PHASE_MARK);
  const marks = entry.marks;
  while (marks.length <= k) {
    const m = marks.length - 1;
    let ph = marks[m];
    for (let j = m * PHASE_MARK; j < (m + 1) * PHASE_MARK; j++) ph = frac(ph + (rateAt(j * AUTOMATION_STEP) * AUTOMATION_STEP) / sr);
    marks.push(ph);
  }
  let ph = marks[k];
  for (let j = k * PHASE_MARK; j < stepIdx; j++) ph = frac(ph + (rateAt(j * AUTOMATION_STEP) * AUTOMATION_STEP) / sr);
  return frac(ph + (rateAt(stepIdx * AUTOMATION_STEP) * (s - stepIdx * AUTOMATION_STEP)) / sr);
}

const chorusSettings = (q: Params): ChorusSettings => ({
  input: dbShare(Number(q.input), -60), dry: dbShare(Number(q.dry), -60), wet: dbShare(Number(q.wet), -60) * (q.invert === true ? -1 : 1),
  voices: Number(q.size), rate: Number(q.rate), depth: Number(q.depth), feedback: Number(q.feedback) * (q.invertFeedback === true ? -1 : 1),
  delayMs: Number(q.delay), cutoff: q.attenuate === true ? Number(q.cutoff) : null,
});
const expressChorusSettings = (q: Params): ChorusSettings => ({
  input: 1, dry: 1, wet: Math.max(0, Math.min(1, Number(q.mix))), voices: Number(q.size), rate: Number(q.rate), depth: Number(q.depth), feedback: 0, delayMs: EXPRESS_CHORUS_MS, cutoff: null,
});

const chorus2Settings = (q: Params): Chorus2 => {
  const s = chorusSettings(q);
  return { input: s.input, dry: s.dry, wet: s.wet, stages: s.voices, rate: s.rate, depth: s.depth, feedback: s.feedback, delayMs: s.delayMs, cutoff: s.cutoff, mix: 1 };
};
/** Wet only, its share set by the mix: measured (`audioFx027.ts`). */
const expressChorus2Settings = (q: Params): Chorus2 => ({
  input: 1, dry: 0, wet: 1, stages: Number(q.size), rate: Number(q.rate), depth: Number(q.depth), feedback: 0, delayMs: EXPRESS_CHORUS_MS, cutoff: null, mix: Math.max(0, Math.min(1, Number(q.mix))),
});

/** Runs one of 0.2.4's effects with memory over the call (from silence at `start`). */
function applyLong(fx: AudioEffect, start: number, frames: number, tps: number, l: Float32Array, r: Float32Array, origin = 0): void {
  const sr = Math.round(TICKS_PER_SECOND / tps);
  const step: Stepper = (each) => stepParams(fx, start, tps, each, frames);
  /** 0.2.7's oscillators start with the event (`origin`), as VEGAS's do. */
  const phaseFrom = (phase: (s: number) => number) => frac(phase(start) - phase(origin));
  const at = (s: number): Params => (fx.anim ? paramsAt(fx.params as Params, fx.anim, s * tps) : (fx.params as Params));
  switch (fx.kind) {
    case 'reverb': applyReverb(step, sr, l, r, fx.anim ? paramsAt(fx.params as Params, fx.anim, start * tps) : (fx.params as Params)); return;
    case 'smooth-enhance': applySmoothEnhance(step, sr, l, r); return;
    case 'chorus': applyChorus(step, sr, l, r, chorusSettings, lfoPhase(fx, 'rate', start, tps)); return;
    case 'express-chorus': applyChorus(step, sr, l, r, expressChorusSettings, lfoPhase(fx, 'rate', start, tps), true); return;
    case 'express-delay': applyExpressDelay(step, sr, l, r); return;
    case 'chorus-2': case 'express-chorus-2': {
      const phases = STAGE_PERIODS.map((k) => phaseFrom((s) => lfoPhase(fx, 'rate', s, tps, (q) => Number(q.rate) / k, `rate/${k}`)));
      applyChorus2(step, sr, l, r, fx.kind === 'chorus-2' ? chorus2Settings : expressChorus2Settings, phases);
      return;
    }
    case 'express-flange-2': applyFlange2(step, sr, l, r, phaseFrom((s) => lfoPhase(fx, 'rate', s, tps))); return;
    case 'express-flange': applyExpressFlange(step, sr, l, r, lfoPhase(fx, 'rate', start, tps)); return;
    case 'amplitude-modulation': applyAmplitudeModulation(step, sr, l, r, lfoPhase(fx, 'frequency', start, tps)); return;
    case 'simple-delay': applySimpleDelay(step, sr, l, r); return;
    case 'parametric-eq': applyLinearEq((s) => peqFilter(at(s), sr), !!fx.anim, start, l, r); return;
    case 'graphic-eq': case 'express-graphic-eq': applyLinearEq((s) => graphicFilter(fx.kind, at(s), sr), !!fx.anim, start, l, r); return;
    default:
      if (isAudio026(fx.kind)) run026(fx.kind, { sr, start, l, r, step, first: at(start), phase: (rate) => lfoPhase(fx, '', start, tps, rate) });
  }
}

/** The filter of Graphic EQ and ExpressFX Graphic EQ. */
export function graphicFilter(kind: string, q: Params, sr: number): Float64Array {
  const shape = kind === 'graphic-eq' ? (q.curve as number[]).join() : Array.from({ length: 10 }, (_, i) => q[`b${i + 1}`]).join();
  return drawnFilter(`${kind}|${shape}`, q.accuracy, (hz) => graphicTarget(kind, q, hz), Number(q.output), sr);
}

/** Whether a chain has an active effect with memory (Parametric EQ, Distortion, the dynamics and Track EQ): such tracks are mixed in fixed segments. */
export const statefulChain = (chain: readonly AudioEffect[] | undefined): boolean => !!chain && chain.some((fx) => !fx.bypass && hasMemory(fx) && !neutralEffect(fx));

/**
 * Applies the chain in place to `frames` samples starting at project sample
 * `start` (ticks per sample `tps`): runs of gain and pan as the matrix at each
 * automation point of the project's sample grid, linearly interpolated
 * between points; each Parametric EQ as filters starting from silence at
 * `start`.
 */
export function applyAudioChain(chain: readonly AudioEffect[], start: number, frames: number, tps: number, l: Float32Array, r: Float32Array, origin = 0): void {
  if (chain.every((fx) => fx.bypass || fx.kind === 'gain' || fx.kind === 'pan')) { applyMatrices(chain, start, frames, tps, l, r); return; }
  let run: AudioEffect[] = [];
  for (const fx of chain) {
    if (fx.bypass) continue;
    if (fx.kind === 'gain' || fx.kind === 'pan') { run.push(fx); continue; }
    if (run.length) applyMatrices(run, start, frames, tps, l, r);
    run = [];
    if (neutralEffect(fx)) continue;
    const ids = branchIds(fx);
    if (ids) applyBranches(fx, ids, start, frames, tps, l, r, origin);
    else applyOne(fx, start, frames, tps, l, r, origin);
  }
  if (run.length) applyMatrices(run, start, frames, tps, l, r);
}

/** One effect that is not a gain or a pan, in place. */
function applyOne(fx: AudioEffect, start: number, frames: number, tps: number, l: Float32Array, r: Float32Array, origin: number): void {
  if (fx.kind === 'eq') applyEq(fx, start, frames, tps, l, r);
  else if (fx.kind === 'track-eq') applyTrackEq(fx, start, frames, tps, l, r);
  else if (fx.kind === 'track-gate' || fx.kind === 'track-compressor') applyDynamics(fx, start, frames, tps, l, r);
  else if (fx.kind === 'distortion') applyDistortion(fx, start, frames, tps, l, r);
  else if (fx.kind === 'express-distortion') applyExpressDistortion(fx, start, frames, tps, l, r);
  else if (fx.kind === 'express-distortion-2') applyDistortion2((each) => stepParams(fx, start, tps, each, frames), l, r);
  else if (LONG_MEMORY.has(fx.kind) || fx.kind === 'express-stutter' || fx.kind === 'express-amplitude-modulation') applyLong(fx, start, frames, tps, l, r, origin);
  // Pitch Shift changes the sound's timing: the event renderer runs it (`audio/eventFx.ts`).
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

/** Samples between two drawings of a level curve that is on its way between keys. */
const CURVE_GRID = 512;
const QUICK_STEPS = 1024;
const quickCache = new WeakMap<readonly number[], { level: Float32Array; amp: Float32Array }>();
/** `amplitudeTable` with an eighth of its steps (0.04 dB apart at −80 dBFS), for curves used for a moment. */
function quickShape(points: readonly number[]): { level: Float32Array; amp: Float32Array } {
  let q = quickCache.get(points);
  if (!q) {
    const level = levelTable(points);
    const amp = new Float32Array(QUICK_STEPS + 1);
    for (let k = 1; k <= QUICK_STEPS; k++) amp[k] = shapeLevel(level, (k / QUICK_STEPS) ** 4);
    quickCache.set(points, (q = { level, amp }));
  }
  return q;
}
const quick = (s: { level: Float32Array; amp: Float32Array }, x: number): number => {
  if (x > 1) return shapeLevel(s.level, x);
  const pos = Math.sqrt(Math.sqrt(x)) * QUICK_STEPS;
  const k = Math.min(QUICK_STEPS - 1, Math.floor(pos));
  return s.amp[k] + (s.amp[k + 1] - s.amp[k]) * (pos - k);
};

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
  const drawn = !!(fx.anim?.positive?.length || fx.anim?.negative?.length);
  stepParams(fx, start, tps, (q, from, to) => {
    // Curves on their way from one key to the next (0.3.4) are drawn every `CURVE_GRID` samples and gone between in a straight line.
    const slot = drawn ? Math.floor((start + from) / CURVE_GRID) : 0;
    const [q0, q1] = drawn ? [paramsAt(fx.params as Params, fx.anim, slot * CURVE_GRID * tps), paramsAt(fx.params as Params, fx.anim, (slot + 1) * CURVE_GRID * tps)] : [q, q];
    const moving = drawn && (q0.positive !== q1.positive || q0.negative !== q1.negative);
    const near = moving ? [quickShape(q0.positive as number[]), quickShape(q0.negative as number[]), quickShape(q1.positive as number[]), quickShape(q1.negative as number[])] : null;
    const pos = near ? near[0].level : levelTable(q.positive as number[]);
    const neg = near ? near[1].level : levelTable(q.negative as number[]);
    const posA = near ? pos : amplitudeTable(pos);
    const negA = near ? neg : amplitudeTable(neg);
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
        let y: number;
        if (near && x !== 0) {
          const w = (start + i - slot * CURVE_GRID) / CURVE_GRID;
          const [f, g] = x > 0 ? [near[0], near[2]] : [near[1], near[3]];
          const m = Math.abs(x);
          const v = (1 - w) * quick(f, m) + w * quick(g, m);
          y = x > 0 ? v : -v;
        } else y = x > 0 ? shapeFast(pos, posA, x) : x < 0 ? -shapeFast(neg, negA, -x) : 0;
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

/**
 * Track EQ (0.2.2): each active band a filter section chain, from silence at
 * `start`. Bands are R. Bristow-Johnson's peaking filter (bandwidth in
 * octaves); shelves are his second-order shelf at 12 dB/octave, a
 * first-order shelf at 6, a first- and a second-order shelf sharing the
 * gain at 18, two second-order shelves sharing it at 24. The shelf
 * frequency is where it reaches half its gain (dB). This is SandBox's
 * design for VEGAS's controls; VEGAS's own filters are not measured.
 */
function trackEqSections(fx: Extract<AudioEffect, { kind: 'track-eq' }>, t: Ticks, sr: number): Biquad[] {
  const q = fx.anim ? paramsAt(fx.params as Params, fx.anim, t) : (fx.params as Params);
  const out: Biquad[] = [];
  const push = (...b: (Biquad | null)[]) => { for (const x of b) if (x) out.push(x); };
  for (let n = 1; n <= 4; n++) {
    if (!q[`b${n}on`]) continue;
    const gain = Number(q[`b${n}gain`]);
    if (gain === 0) continue;
    const freq = Math.min(sr * 0.49, Math.max(1, Number(q[`b${n}freq`])));
    const mode = String(q[`b${n}mode`]);
    if (mode === 'band') { push(eqBand('peak', freq, gain, Number(q[`b${n}width`]), sr)); continue; }
    const kind = mode === 'high' ? 'high' : 'low';
    const roll = String(q[`b${n}rolloff`]);
    if (roll === '6') push(firstOrderShelf(kind, freq, gain, sr));
    else if (roll === '18') push(firstOrderShelf(kind, freq, gain / 3, sr), eqBand(kind, freq, (2 * gain) / 3, 1, sr));
    else if (roll === '24') push(eqBand(kind, freq, gain / 2, 1, sr), eqBand(kind, freq, gain / 2, 1, sr));
    else push(eqBand(kind, freq, gain, 1, sr));
  }
  return out;
}

/** A first-order shelf (bilinear transform of (s + w·g)/(s + w) and its high counterpart), as a biquad with zero second-order terms. */
function firstOrderShelf(kind: 'low' | 'high', freq: number, gainDb: number, sr: number): Biquad {
  const A = 10 ** (gainDb / 40);
  const k = Math.tan((Math.PI * freq) / sr);
  // The corner placed so the shelf is at half its gain (in dB) at `freq`.
  // Pole and zero a factor A² apart, their geometric middle at the warped frequency.
  const w = kind === 'low' ? k / A : k * A;
  const g = A * A;
  let b0: number, b1: number, a0: number, a1: number;
  if (kind === 'low') { b0 = w * g + 1; b1 = w * g - 1; a0 = w + 1; a1 = w - 1; } else { b0 = g + w; b1 = w - g; a0 = 1 + w; a1 = w - 1; }
  return [b0 / a0, b1 / a0, 0, a1 / a0, 0];
}

function applyTrackEq(fx: Extract<AudioEffect, { kind: 'track-eq' }>, start: number, frames: number, tps: number, l: Float32Array, r: Float32Array): void {
  const sr = Math.round(TICKS_PER_SECOND / tps);
  let sections = trackEqSections(fx, start * tps, sr);
  const state = new Float64Array(16 * 8);
  let next = fx.anim ? Math.floor(start / AUTOMATION_STEP) * AUTOMATION_STEP + AUTOMATION_STEP : Infinity;
  for (let i = 0; i < frames; i++) {
    const s = start + i;
    if (s >= next) {
      const at = Math.floor(s / AUTOMATION_STEP) * AUTOMATION_STEP;
      const nextSections = trackEqSections(fx, at * tps, sr);
      // A section that comes or goes starts from silence; the others keep their memory.
      if (nextSections.length !== sections.length) state.fill(0);
      sections = nextSections;
      next = at + AUTOMATION_STEP;
    }
    let a = l[i];
    let b = r[i];
    for (let k = 0; k < sections.length && k < 16; k++) {
      const f = sections[k];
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

/** A one-pole smoothing coefficient for a time constant of `ms` at `sr` (0 ms: instant). */
const pole = (ms: number, sr: number): number => (ms > 0 ? Math.exp(-1000 / (ms * sr)) : 0);

/**
 * Track Noise Gate and Track Compressor (0.2.2), from silence at `start`:
 * a peak detector on both channels together (one gain for both, so the
 * stereo image stays). The gate's detector holds peaks for 20 ms; its gain
 * moves toward open (1) or closed (0)
 * with one-pole smoothing at the attack or release time; the compressor's
 * detector follows the input's peaks at those times, and above the threshold
 * every `ratio` dB come out as one (a 6 dB soft knee with Smooth
 * saturation); auto gain adds back what a full-scale input loses. SandBox's
 * own design for VEGAS's controls, not measured against VEGAS.
 */
/** How long the Track Noise Gate's detector holds a peak (seconds): one period of 50 Hz. */
const GATE_HOLD = 0.02;

function applyDynamics(fx: Extract<AudioEffect, { kind: 'track-gate' | 'track-compressor' }>, start: number, frames: number, tps: number, l: Float32Array, r: Float32Array): void {
  const sr = Math.round(TICKS_PER_SECOND / tps);
  let q = fx.anim ? paramsAt(fx.params as Params, fx.anim, start * tps) : (fx.params as Params);
  let next = fx.anim ? Math.floor(start / AUTOMATION_STEP) * AUTOMATION_STEP + AUTOMATION_STEP : Infinity;
  let gain = fx.kind === 'track-gate' ? 0 : 1;
  let env = 0;
  // The gate's detector holds a peak for GATE_HOLD before it falls (fast), so it
  // does not flutter at every zero crossing of a tone above about 50 Hz.
  const hold = Math.round(GATE_HOLD * sr);
  const fall = pole(1, sr);
  let held = 0;
  for (let i = 0; i < frames; i++) {
    const s = start + i;
    if (s >= next) {
      const at = Math.floor(s / AUTOMATION_STEP) * AUTOMATION_STEP;
      q = paramsAt(fx.params as Params, fx.anim, at * tps);
      next = at + AUTOMATION_STEP;
    }
    if (fx.kind === 'track-gate') {
      const thr = Number(q.threshold);
      if (thr <= -80) { gain = 1; continue; }
      const level = Math.max(Math.abs(l[i]), Math.abs(r[i]));
      if (level >= env) { env = level; held = hold; }
      else if (held > 0) held--;
      else env *= fall;
      const open = env >= dbToGain(thr);
      const c = pole(Number(open ? q.attack : q.release), sr);
      gain = (open ? 1 : 0) + (gain - (open ? 1 : 0)) * c;
      l[i] *= gain;
      r[i] *= gain;
      continue;
    }
    const inG = dbToGain(Number(q.input));
    const a = l[i] * inG;
    const b = r[i] * inG;
    const level = Math.max(Math.abs(a), Math.abs(b));
    const c = pole(Number(level > env ? q.attack : q.release), sr);
    env = level + (env - level) * c;
    const ratio = Math.max(1, Number(q.ratio));
    const thr = Number(q.threshold);
    const over = (env > 1e-9 ? 20 * Math.log10(env) : -200) - thr;
    let reduce = 0;
    if (q.smooth) {
      const knee = 6;
      if (over > knee / 2) reduce = over * (1 / ratio - 1);
      else if (over > -knee / 2) reduce = ((over + knee / 2) ** 2 / (2 * knee)) * (1 / ratio - 1);
    } else if (over > 0) reduce = over * (1 / ratio - 1);
    const makeup = q.autoGain ? -thr * (1 - 1 / ratio) : 0;
    const g = 10 ** ((reduce + makeup + Number(q.output)) / 20);
    l[i] = a * g;
    r[i] = b * g;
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
