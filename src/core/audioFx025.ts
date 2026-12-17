/**
 * Audio effects of 0.2.5: Amplitude Modulation, Simple Delay, Parametric EQ and Gapper/Snipper.
 * Their controls, ranges, defaults and factory presets are VEGAS's as its plug-ins show them
 * (facts read from BananaV's description of them, revision b90f413; no code of it is used).
 * The processing is SandBox's own and has not been compared with VEGAS's plug-ins:
 *
 * - Amplitude Modulation: the sound's level follows a wave drawn on a graph, whose top is 0 dB
 *   and whose bottom is the amplitude; the right channel may run up to half a round behind.
 * - Simple Delay: an echo after the delay time or, with Multiple delays, a train of them that
 *   falls 30 dB in the decay time.
 * - Parametric EQ: one shelf, band-pass or notch/boost as a linear-phase filter: the response is
 *   laid out over the bins of an FFT (the accuracy is its size), made a windowed filter half as
 *   long and applied through FFTs. It needs a little of what follows (`ahead`), which the mixers
 *   read, so nothing comes late.
 * - Gapper/Snipper: each period of the sound, its edges faded, is followed by silence of the
 *   event length (Gapper) or loses the event length that follows it (Snipper). It moves sound in
 *   time, so it is an event effect (a stage of `audio/eventFx.ts`).
 *
 * All results are functions of project (or event) time alone, like the other effects with memory.
 */

import type { ParamDef, Params } from './params.ts';
import { dbShare, HISTORY_FLOOR, Line, type Stepper } from './delayFx.ts';
import { syncDefaults, syncDefs } from './tempo.ts';

export type AmplitudeModulationParams = { dry: number; wet: number; amplitude: number; frequency: number; graph: number[]; blend: boolean; pan: number; lowPass: boolean; lowFreq: number; sync: boolean; note: string; multiplier: number };
export type SimpleDelayParams = { dry: number; wet: number; time: number; multiple: boolean; decay: number; sync: boolean; note: string; multiplier: number; decaysync: boolean; decaynote: string; decaymultiplier: number };
export type ParametricEqParams = { style: string; frequency: number; width: number; amount: number; output: number; accuracy: string };
export type GapperParams = { effect: string; frequency: number; length: number; fade: number };

export const PEQ_STYLES: readonly (readonly [string, string])[] = [['low-shelf', 'Low-frequency shelf'], ['high-shelf', 'High-frequency shelf'], ['band-pass', 'Band-pass'], ['band', 'Band-notch/boost']];
/** The accuracies: an FFT of 256, 1024 or 4096 points. */
export const PEQ_ACCURACY: readonly (readonly [string, string, number])[] = [['low', 'Low', 256], ['medium', 'Medium', 1024], ['high', 'High', 4096]];

const LEVEL = (id: string, label: string, min: number, help: string): ParamDef => ({ id, label, type: 'number', min, max: 0, step: 0.1, digits: 1, unit: 'dB', help: `${help}; ${min} dB is none` });

export interface AudioInfo { name: string; params: ParamDef[]; defaults: Params }
export const AUDIO_INFO_025: Record<'amplitude-modulation' | 'simple-delay' | 'parametric-eq' | 'gapper-snipper', AudioInfo> = {
  'amplitude-modulation': {
    name: 'Amplitude Modulation',
    params: [
      LEVEL('dry', 'Dry out', -80, 'Level of the untouched sound'),
      LEVEL('wet', 'Wet out', -80, 'Level of the modulated sound'),
      { id: 'amplitude', label: 'Amplitude', type: 'number', min: -80, max: 0, step: 0.1, digits: 1, unit: 'dB', help: 'The level at the graph\'s bottom (its top is 0 dB); −80 dB is silence' },
      { id: 'frequency', label: 'Modulation freq.', type: 'number', min: 0.001, max: 1000, step: 0.1, digits: 3, unit: 'Hz', help: 'How many times a second the graph repeats' },
      { id: 'graph', label: 'Graph', type: 'curve', fixed: true, stride: 2, x: [0, 1000], y: [-100, 0], minPoints: 2, maxPoints: 32, pinned: true, xUnit: 'cycle', yUnit: '%', digits: 0, help: 'The level over one cycle: 0 is 0 dB, −100 the amplitude' },
      { id: 'blend', label: 'Blend graph edges', type: 'bool', fixed: true, help: 'Smooths the jump where the graph\'s end meets its start' },
      { id: 'pan', label: 'Stereo pan', type: 'number', min: 0, max: 1, step: 0.01, digits: 0, unit: '%', scale: 100, help: 'How far the right channel runs behind the left: half a cycle at 100 %' },
      { id: 'lowPass', label: 'Low-pass', type: 'bool', help: 'Softens the modulated sound above the start frequency' },
      { id: 'lowFreq', label: 'Low-pass start frequency', type: 'number', min: 100, max: 10000, step: 1, digits: 0, unit: 'Hz' },
      ...syncDefs('', 'frequency'),
    ],
    defaults: { dry: -80, wet: 0, amplitude: -48, frequency: 1, graph: [0, -50, 250, 0, 750, -100, 1000, -50], blend: false, pan: 0, lowPass: false, lowFreq: 400, ...syncDefaults('') },
  },
  'simple-delay': {
    name: 'Simple Delay',
    params: [
      LEVEL('dry', 'Dry out', -80, 'Level of the untouched sound'),
      LEVEL('wet', 'Delay out', -80, 'Level of the echoes'),
      { id: 'time', label: 'Delay time', type: 'number', min: 0.001, max: 5, step: 0.001, digits: 3, unit: 's', help: 'The time between the sound and its echo' },
      { id: 'multiple', label: 'Multiple delays (feedback)', type: 'bool', help: 'The echo echoes again and again, quieter each time' },
      { id: 'decay', label: 'Decay time', type: 'number', min: 0.1, max: 20, step: 0.1, digits: 1, unit: 's', help: 'Multiple delays: how long the echoes take to fall by 30 dB' },
      ...syncDefs('', 'delay time'), ...syncDefs('decay', 'decay time'),
    ],
    defaults: { dry: -6, wet: -6, time: 0.1, multiple: false, decay: 2, ...syncDefaults(''), ...syncDefaults('decay') },
  },
  'parametric-eq': {
    name: 'Parametric EQ',
    params: [
      { id: 'style', label: 'Filter style', type: 'choice', fixed: true, options: PEQ_STYLES.map(([value, label]) => ({ value, label })), help: 'A shelf changes everything below or above the frequency; Band-pass everything outside the band; Band-notch/boost the band itself' },
      { id: 'frequency', label: 'Center frequency', type: 'number', min: 20, max: 20000, step: 1, digits: 0, unit: 'Hz', help: 'The band\'s center, or where a shelf has half its gain' },
      { id: 'width', label: 'Band width', type: 'number', min: 0.1, max: 5, step: 0.1, digits: 1, unit: 'oct', help: 'The band\'s width, or how many octaves a shelf takes to rise' },
      { id: 'amount', label: 'Amount to boost/cut by', type: 'number', min: -60, max: 20, step: 0.1, digits: 1, unit: 'dB', help: '−60 dB removes it' },
      { id: 'output', label: 'Output gain', type: 'number', min: -60, max: 20, step: 0.1, digits: 1, unit: 'dB', help: '−60 dB is silence' },
      { id: 'accuracy', label: 'Accuracy', type: 'choice', fixed: true, options: PEQ_ACCURACY.map(([value, label]) => ({ value, label })), help: 'How finely the response is followed: low frequencies need High' },
    ],
    defaults: { style: 'band', frequency: 650, width: 1, amount: -4, output: 0, accuracy: 'medium' },
  },
  'gapper-snipper': {
    name: 'Gapper/Snipper',
    params: [
      { id: 'effect', label: 'Effect', type: 'choice', fixed: true, options: [{ value: 'gapper', label: 'Gapper (insert silence)' }, { value: 'snipper', label: 'Snipper (cut sound)' }], help: 'The event keeps its length: a longer result is cut at its end, a shorter one is followed by silence' },
      { id: 'frequency', label: 'Frequency', type: 'number', fixed: true, min: 0.0001, max: 1000, step: 1, digits: 4, unit: 'Hz', help: 'How many pieces of sound a second' },
      { id: 'length', label: 'Length of one event', type: 'number', fixed: true, min: 0.0001, max: 1, step: 0.001, digits: 4, unit: 's', help: 'The silence inserted, or the sound cut, after each piece' },
      { id: 'fade', label: 'Fade edges of each event', type: 'number', fixed: true, min: 0, max: 50, step: 1, digits: 0, unit: '%', help: 'The share of each piece faded in and out' },
    ],
    defaults: { effect: 'gapper', frequency: 20, length: 0.075, fade: 15 },
  },
};

/** VEGAS's factory presets, as its plug-ins list them. */
const AM = (name: string, graph: number[], o: Params = {}) => ({ name, params: { graph, ...o } });
const SINE = [0, -50, 125, -12, 188, -3, 250, 0, 313, -3, 375, -12, 625, -88, 688, -97, 750, -100, 813, -97, 875, -88, 1000, -50];
export const AUDIO_PRESETS_025: Record<keyof typeof AUDIO_INFO_025, { name: string; params: Params }[]> = {
  'amplitude-modulation': [
    AM('Triangle 1', [0, -50, 250, 0, 750, -100, 1000, -50]), AM('Sine', SINE), AM('Sine out of phase', SINE, { blend: true, frequency: 5, pan: 1 }),
    AM('Soft square', [0, -50, 50, 0, 450, 0, 550, -100, 950, -100, 1000, -50], { frequency: 5 }), AM('Hard square', [0, 0, 500, 0, 501, -100, 1000, -100], { frequency: 5 }),
    AM('Wacky', [0, -50, 90, -25, 125, -20, 160, -25, 340, -70, 375, -75, 410, -70, 590, -10, 625, -5, 660, -10, 840, -90, 875, -95, 910, -90, 1000, -50], { frequency: 6.5, pan: 0.25 }),
    AM('Sawtooth 1', [0, -50, 1000, 0]), AM('Sawtooth 2', [0, -100, 1000, 0]),
  ],
  'simple-delay': [
    { name: 'Echo chamber', params: { dry: -9, wet: -3, time: 0.4, multiple: true, decay: 2 } }, { name: 'Slap-back echo', params: { dry: -9, wet: -12, time: 0.4, multiple: false } },
    { name: 'Grand Canyon', params: { dry: -4, wet: -14, time: 1, multiple: true, decay: 3 } }, { name: 'Shift selection forwards', params: { dry: -80, wet: 0, time: 1, multiple: false } },
    { name: 'Pseudo-stereo', params: { dry: -80, wet: 0, time: 0.01, multiple: false } },
  ],
  'parametric-eq': [
    { name: '200 Hz high-pass', params: { output: 0, amount: -15, style: 'low-shelf', frequency: 200, width: 0.4, accuracy: 'high' } }, { name: 'Hiss removal', params: { output: 0, amount: -40, style: 'high-shelf', frequency: 6000, width: 0.5, accuracy: 'high' } },
    { name: 'Phone line', params: { output: 0, amount: -25, style: 'band-pass', frequency: 800, width: 2, accuracy: 'medium' } }, { name: 'Remove 1500 Hz by 25 dB', params: { output: 0, amount: -25, style: 'band', frequency: 1500, width: 1, accuracy: 'high' } },
  ],
  'gapper-snipper': [
    { name: 'Chopper 1', params: { effect: 'gapper', frequency: 20, length: 0.075, fade: 15 } }, { name: 'Chopper 2', params: { effect: 'gapper', frequency: 10, length: 0.05, fade: 15 } },
    { name: 'Distort 1', params: { effect: 'gapper', frequency: 1000, length: 0.001, fade: 15 } }, { name: 'Distort 2', params: { effect: 'gapper', frequency: 90, length: 0.01, fade: 15 } },
    { name: 'Fast & distorted 1', params: { effect: 'snipper', frequency: 200, length: 0.005, fade: 15 } }, { name: 'Fast & distorted 2', params: { effect: 'snipper', frequency: 1000, length: 0.001, fade: 30 } },
    { name: 'Very fast clipper', params: { effect: 'snipper', frequency: 350, length: 0.01, fade: 5 } },
  ],
};

// Amplitude Modulation.

/** A graph (x 0–1000) at `x`, straight between points, flat past the ends. */
export function graphAt(points: readonly number[], x: number): number {
  const n = points.length / 2;
  if (n < 1) return 0;
  if (x <= points[0]) return points[1];
  for (let i = 0; i + 1 < n; i++) {
    const x0 = points[2 * i];
    const x1 = points[2 * i + 2];
    if (x >= x0 && x <= x1) return x1 - x0 > 1e-9 ? points[2 * i + 1] + ((points[2 * i + 3] - points[2 * i + 1]) * (x - x0)) / (x1 - x0) : points[2 * i + 3];
  }
  return points[2 * n - 1];
}

/** The graph with its seam blended: the first and last 5 % ramp to meet halfway between its ends. */
export function blendedGraphAt(points: readonly number[], x: number, blend: boolean): number {
  if (!blend) return graphAt(points, x);
  const ends = (points[1] + points[points.length - 1]) / 2;
  if (x < 50) return ends + ((graphAt(points, 50) - ends) * x) / 50;
  if (x > 950) return graphAt(points, 950) + ((ends - graphAt(points, 950)) * (x - 950)) / 50;
  return graphAt(points, x);
}

const MOD_STEPS = 1000;
const shapes = new WeakMap<readonly number[], { blend: boolean; y: Float64Array }>();
/** The graph's heights, 0 at the top to 1 at the bottom, every thousandth of a cycle. */
function modShape(points: readonly number[], blend: boolean): Float64Array {
  const hit = shapes.get(points);
  if (hit && hit.blend === blend) return hit.y;
  const y = new Float64Array(MOD_STEPS + 2);
  for (let k = 0; k <= MOD_STEPS; k++) y[k] = Math.min(1, Math.max(0, -blendedGraphAt(points, k, blend) / 100));
  y[MOD_STEPS + 1] = y[0];
  shapes.set(points, { blend, y });
  return y;
}

/** `phaseAt(i)`: the oscillator's phase (turns) at sample i of the call, at each step's start. */
export function applyAmplitudeModulation(step: Stepper, sr: number, l: Float32Array, r: Float32Array, phase0: number): void {
  const z = new Float64Array(8);
  let phase = phase0;
  step((q, from, to) => {
    const y = modShape(q.graph as number[], q.blend === true);
    const dry = dbShare(Number(q.dry), -80);
    const wet = dbShare(Number(q.wet), -80);
    const floor = Number(q.amplitude);
    const silent = floor <= -80;
    const k = (floor * Math.LN10) / 20;
    const lag = Math.min(1, Math.max(0, Number(q.pan))) / 2;
    const inc = Number(q.frequency) / sr;
    const on = q.lowPass === true;
    const c = on ? butter(Math.min(Number(q.lowFreq), sr * 0.45), sr) : null;
    for (let i = from; i < to; i++) {
      const at = phase + (i - from) * inc;
      for (let ch = 0; ch < 2; ch++) {
        const b = ch === 0 ? l : r;
        let p = ch === 0 ? at : at - lag;
        p -= Math.floor(p);
        const pos = p * MOD_STEPS;
        const j = Math.floor(pos);
        const d = y[j] + (y[j + 1] - y[j]) * (pos - j);
        const x = b[i];
        let w = silent && d >= 1 ? 0 : x * Math.exp(d * k);
        if (c) {
          const o = ch * 4;
          const v = c[0] * w + c[1] * z[o] + c[2] * z[o + 1] - c[3] * z[o + 2] - c[4] * z[o + 3];
          z[o + 1] = z[o]; z[o] = w; z[o + 3] = z[o + 2]; z[o + 2] = Math.abs(v) < 1e-20 ? 0 : v;
          w = v;
        }
        b[i] = dry * x + wet * w;
      }
    }
    phase += (to - from) * inc;
    phase -= Math.floor(phase);
  });
}

/** A two-pole Butterworth low-pass: [b0, b1, b2, a1, a2]. */
function butter(freq: number, sr: number): number[] {
  const t = Math.tan((Math.PI * Math.max(10, freq)) / sr);
  const n = 1 / (1 + Math.SQRT2 * t + t * t);
  return [t * t * n, 2 * t * t * n, t * t * n, 2 * (t * t - 1) * n, (1 - Math.SQRT2 * t + t * t) * n];
}

// Simple Delay.

/** Each echo's level as a share of the one before: 30 dB over the decay time. */
export const echoShare = (time: number, decay: number): number => 10 ** ((-1.5 * time) / Math.max(0.01, decay));

/** Seconds of input Simple Delay depends on, to −96 dB. */
export function simpleDelayHistory(q: Params): number {
  const time = Number(q.time);
  return (q.multiple === true ? time + (Math.log10(HISTORY_FLOOR) / -1.5) * Number(q.decay) : time) + 0.03;
}

export function applySimpleDelay(step: Stepper, sr: number, l: Float32Array, r: Float32Array): void {
  const lines = [new Line(Math.ceil(5 * sr) + 8), new Line(Math.ceil(5 * sr) + 8)];
  let d = -1;
  const glide = 1 - Math.exp(-1 / (0.02 * sr));
  step((q, from, to) => {
    // Whole samples where it rests: the echoes are exact copies, however often they go round.
    const target = Math.max(1, Math.round(Number(q.time) * sr));
    if (d < 0) d = target;
    const dry = dbShare(Number(q.dry), -80);
    const wet = dbShare(Number(q.wet), -80);
    const fb = q.multiple === true ? echoShare(target / sr, Number(q.decay)) : 0;
    for (let i = from; i < to; i++) {
      if (d !== target) { d += (target - d) * glide; if (Math.abs(target - d) < 1e-3) d = target; }
      const whole = d === target;
      for (let ch = 0; ch < 2; ch++) {
        const b = ch === 0 ? l : r;
        const line = lines[ch];
        const echo = whole || d < 3 ? line.tap(Math.round(d) - 1) : line.read(d - 1);
        const x = b[i];
        const into = x + fb * echo;
        line.write(Math.abs(into) < 1e-20 ? 0 : into);
        b[i] = dry * x + wet * echo;
      }
    }
  });
}

// Parametric EQ.

export const peqSize = (accuracy: unknown): number => (PEQ_ACCURACY.find(([v]) => v === accuracy) ?? PEQ_ACCURACY[1])[2];
/** Samples after a moment that Parametric EQ needs for it (half its filter). */
export const peqAhead = (accuracy: unknown): number => peqSize(accuracy) / 4;

/** The gain in dB the settings ask for at `hz` (before the filter's finite length), the output gain apart. */
export function peqTarget(q: Params, hz: number): number {
  const amount = Number(q.amount);
  const w = Math.max(0.1, Number(q.width));
  const oct = Math.log2(Math.max(1e-3, hz) / Number(q.frequency));
  // A raised cosine in octaves: 1 to 0 over `span` around `at`.
  const fall = (x: number, at: number, span: number) => (x <= at - span / 2 ? 1 : x >= at + span / 2 ? 0 : 0.5 + 0.5 * Math.cos((Math.PI * (x - at + span / 2)) / span));
  const band = fall(Math.abs(oct), w / 2, Math.min(w, 1 / 3));
  const share = q.style === 'low-shelf' ? fall(oct, 0, w) : q.style === 'high-shelf' ? 1 - fall(oct, 0, w) : q.style === 'band-pass' ? 1 - band : band;
  return amount * share;
}
const gainOf = (db: number) => (db <= -60 ? 0 : 10 ** (db / 20));

interface Fft { n: number; cos: Float64Array; sin: Float64Array; rev: Uint32Array }
const ffts = new Map<number, Fft>();
function fftOf(n: number): Fft {
  let f = ffts.get(n);
  if (f) return f;
  f = { n, cos: new Float64Array(n / 2), sin: new Float64Array(n / 2), rev: new Uint32Array(n) };
  for (let i = 0; i < n / 2; i++) { f.cos[i] = Math.cos((2 * Math.PI * i) / n); f.sin[i] = Math.sin((2 * Math.PI * i) / n); }
  for (let i = 1; i < n; i++) f.rev[i] = (f.rev[i >> 1] >> 1) | (i & 1 ? n >> 1 : 0);
  ffts.set(n, f);
  return f;
}
/** An in-place complex FFT (radix 2; `sign` −1 forward, 1 inverse without the 1/n). */
export function fft(re: Float64Array, im: Float64Array, sign: 1 | -1): void {
  const n = re.length;
  const { cos, sin, rev } = fftOf(n);
  for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len *= 2) {
    const half = len / 2;
    const stride = n / len;
    for (let i = 0; i < n; i += len) {
      for (let k = 0, w = 0; k < half; k++, w += stride) {
        const c = cos[w];
        const s = sign * sin[w];
        const a = i + k;
        const b = a + half;
        const x = re[b] * c - im[b] * s;
        const y = re[b] * s + im[b] * c;
        re[b] = re[a] - x; im[b] = im[a] - y;
        re[a] += x; im[a] += y;
      }
    }
  }
}

const filters = new Map<string, Float64Array>();
/** The filter's response (real: its phase is zero around each sample) at the FFT's bins, output gain included. */
export function peqFilter(q: Params, sr: number): Float64Array {
  const n = peqSize(q.accuracy);
  const key = `${sr}|${n}|${q.style}|${q.frequency}|${q.width}|${q.amount}|${q.output}`;
  const hit = filters.get(key);
  if (hit) return hit;
  return storeFilter(key, linearFilter(n, (k) => gainOf(peqTarget(q, (k * sr) / n)), gainOf(Number(q.output))));
}
const storeFilter = (key: string, h: Float64Array): Float64Array => { if (filters.size > 256) filters.clear(); filters.set(key, h); return h; };

/** The filter of a drawn equalizer (0.2.6): `target` is its gain in dB at a frequency, kept under `key`. */
export function drawnFilter(key: string, accuracy: unknown, target: (hz: number) => number, output: number, sr: number): Float64Array {
  const n = peqSize(accuracy);
  const id = `${sr}|${n}|${output}|${key}`;
  return filters.get(id) ?? storeFilter(id, linearFilter(n, (k) => gainOf(target((k * sr) / n)), gainOf(output)));
}

/** A linear-phase filter `n` bins long from the gain wanted at each bin (0 to n / 2). */
function linearFilter(n: number, gainAt: (bin: number) => number, out: number): Float64Array {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let k = 0; k <= n / 2; k++) re[k] = re[(n - k) % n] = gainAt(k);
  fft(re, im, 1);
  // Half the FFT long, around 0, under a Blackman window: what is cut off would ring.
  const half = n / 4;
  for (let i = 0; i < n; i++) {
    const t = i <= n / 2 ? i : n - i;
    const w = t < half ? 0.42 + 0.5 * Math.cos((Math.PI * t) / half) + 0.08 * Math.cos((2 * Math.PI * t) / half) : 0;
    re[i] = (re[i] / n) * w * out;
    im[i] = 0;
  }
  fft(re, im, -1);
  return re;
}

/** The response in dB (as processed, not as asked) at `hz`, for the graph. */
export const peqResponse = (q: Params, sr: number, hz: number): number => filterResponse(peqFilter(q, sr), sr, hz);
/** A filter's response in dB at `hz`. */
export function filterResponse(h: Float64Array, sr: number, hz: number): number {
  const n = h.length;
  const pos = Math.min(n / 2, (hz * n) / sr);
  const k = Math.min(n / 2 - 1, Math.floor(pos));
  return 20 * Math.log10(Math.max(1e-6, Math.abs(h[k] + (h[k + 1] - h[k]) * (pos - k))));
}

/**
 * Runs the filter over the call (what is before and after it counts as silence; the mixers give
 * it enough of both). Sound is taken in blocks of half the FFT on the project's sample grid; with
 * automation each block goes from its start's filter to the next block's, sample by sample.
 */
export function applyLinearEq(filterAt: (sample: number) => Float64Array, animated: boolean, start: number, l: Float32Array, r: Float32Array): void {
  const frames = l.length;
  const n = filterAt(start).length;
  const block = n / 2;
  const half = n / 4;
  const inL = l.slice();
  const inR = r.slice();
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const re2 = animated ? new Float64Array(n) : re;
  const im2 = animated ? new Float64Array(n) : im;
  for (let k = Math.floor(start / block); k * block < start + frames; k++) {
    const a = k * block - start;
    let any = false;
    for (let i = 0; i < n; i++) {
      const j = a - half + i;
      const inside = j >= 0 && j < frames;
      re[i] = inside ? inL[j] : 0;
      im[i] = inside ? inR[j] : 0;
      if (re[i] !== 0 || im[i] !== 0) any = true;
    }
    const from = Math.max(0, -a);
    const to = Math.min(block, frames - a);
    if (!any) { for (let i = from; i < to; i++) { l[a + i] = 0; r[a + i] = 0; } continue; }
    const h = filterAt(k * block);
    const next = animated ? filterAt((k + 1) * block) : h;
    fft(re, im, -1);
    if (next !== h) {
      for (let i = 0; i < n; i++) { re2[i] = re[i] * next[i]; im2[i] = im[i] * next[i]; }
      fft(re2, im2, 1);
    }
    // Both channels go through as one complex signal: the filter is the same for both and real.
    for (let i = 0; i < n; i++) { re[i] *= h[i]; im[i] *= h[i]; }
    fft(re, im, 1);
    for (let i = from; i < to; i++) {
      let x = re[half + i] / n;
      let y = im[half + i] / n;
      if (next !== h) { const w = i / block; x += (re2[half + i] / n - x) * w; y += (im2[half + i] / n - y) * w; }
      l[a + i] = x;
      r[a + i] = y;
    }
  }
}

// Gapper/Snipper.

/** A Gapper/Snipper in samples: pieces of `piece`, `event` of silence after each (or cut after each), `fade` at each edge. */
export interface GapStage { kind: 'gap'; cut: boolean; piece: number; event: number; fade: number }
export function gapStage(q: Params, sr: number): GapStage {
  const piece = Math.max(1, Math.round(sr / Math.max(1e-4, Number(q.frequency))));
  return { kind: 'gap', cut: q.effect === 'snipper', piece, event: Math.max(1, Math.round(Number(q.length) * sr)), fade: Math.min(0.5, Math.max(0, Number(q.fade) / 100)) * piece };
}
/** Where output sample `j` reads the sound (−1: silence). */
export function gapPos(st: GapStage, j: number): number {
  if (st.cut) { const k = Math.floor(j / st.piece); return j + k * st.event; }
  const round = st.piece + st.event;
  const k = Math.floor(j / round);
  const i = j - k * round;
  return i < st.piece ? k * st.piece + i : -1;
}
/** The fade at output sample `j` (1 inside a piece). */
export function gapFade(st: GapStage, j: number): number {
  if (st.fade <= 0) return 1;
  const round = st.cut ? st.piece : st.piece + st.event;
  const i = j - Math.floor(j / round) * round;
  return i >= st.piece ? 0 : Math.min(1, (i + 0.5) / st.fade, (st.piece - i - 0.5) / st.fade);
}
/** The input that output [a, b) reads, as a range. */
export function gapReach(st: GapStage, a: number, b: number): [number, number] {
  const round = st.piece + st.event;
  if (st.cut) return [gapPos(st, a), gapPos(st, Math.max(a, b - 1)) + 1];
  return [Math.floor(a / round) * st.piece, Math.ceil(b / round) * st.piece + 1];
}
