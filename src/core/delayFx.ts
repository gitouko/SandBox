/**
 * Processing of 0.2.4's audio effects with memory: Reverb, Chorus, ExpressFX
 * Chorus, ExpressFX Delay, ExpressFX Flange/Wah-Wah and Smooth/Enhance.
 *
 * Their parameters are VEGAS's (names, ranges, defaults and factory presets
 * as its plug-ins show them; see `audioEffects.ts`); the processing is
 * SandBox's own design for what each control does, not measured against
 * VEGAS's plug-ins, so no sample parity is claimed:
 *
 * - Reverb: the input's mono sum, optionally high-passed (bass attenuation)
 *   and low-passed (high attenuation), feeds three early reflections (their
 *   times from the style) and, after the pre-delay, eight parallel feedback
 *   combs per side (lengths scaled by the mode's room size, a low-pass in
 *   each loop for the mode's brightness, feedback set so each comb falls 60 dB
 *   in the decay time), then three all-pass diffusers per side. Dry, early and
 *   reverb levels mix the parts.
 * - Chorus: one to three voices (the size), each a delay line read at a
 *   sine-modulated time around the chorus delay (depth 1 swings it from 0 to
 *   twice the delay), its voices a third of a turn apart and the right
 *   channel a quarter turn after the left; feedback per voice, optional
 *   high-frequency attenuation of the chorus, levels and phase inversions.
 * - ExpressFX Chorus: the same voices around 20 ms, no feedback, mixed with
 *   the sound by its Chorus / Original share.
 * - ExpressFX Delay: a feedback comb (each echo the decay's share of the one
 *   before) mixed with the sound.
 * - ExpressFX Flange/Wah-Wah: a flange (a delay swinging from 0 to 2 ms by the
 *   depth, fed back by half) or a wah-wah (a resonant band-pass swept around
 *   500 Hz over ±3 octaves by the depth), mixed with the sound.
 * - Smooth/Enhance: a first-order low-pass (Smooth, −1 … −5: lower cutoffs)
 *   or high-frequency emphasis (Enhance, 1 … 5), per channel.
 *
 * Every processor starts from silence at the call's first sample, like the
 * other effects with memory: the mixer and the event renderer run them in
 * fixed segments of project (or event) time with a pre-roll as long as the
 * effect's history (`effectHistory`), so a sample never depends on how a mix
 * is split into blocks. Oscillators are anchored to that same time: their
 * phase at a sample is the integral of their rate from time 0 (`phase0`),
 * so seeking, region renders and loops never restart them.
 */

import type { Params } from './params.ts';

/** Params at each automation step: `each(q, from, to)` for consecutive ranges of the call. */
export type Stepper = (each: (q: Params, from: number, to: number) => void) => void;

/** The share of a level in dB (at or below `floor`: silence). */
export const dbShare = (db: number, floor: number): number => (db <= floor ? 0 : 10 ** (db / 20));

/** Feedback is held below 1 so every loop decays (and its history is finite). */
export const MAX_FEEDBACK = 0.99;

/** −96 dB: where a decaying memory counts as gone. */
export const HISTORY_FLOOR = 10 ** (-96 / 20);

/** Seconds until a loop with gain `g` per round of `round` seconds falls below −96 dB. */
export function loopHistory(g: number, round: number): number {
  const a = Math.min(MAX_FEEDBACK, Math.abs(g));
  if (a <= 1e-9) return round;
  return round * Math.ceil(Math.log(HISTORY_FLOOR) / Math.log(a) + 1);
}

/** A delay line read between samples by a 4-point cubic (Catmull-Rom). */
export class Line {
  private buf: Float32Array;
  private mask: number;
  private w = 0;
  constructor(samples: number) {
    let n = 4;
    while (n < samples + 4) n *= 2;
    this.buf = new Float32Array(n);
    this.mask = n - 1;
  }
  write(x: number): void {
    this.w = (this.w + 1) & this.mask;
    this.buf[this.w] = x;
  }
  /** The value `d` samples before the last one written (0: that one); between samples for d ≥ 1. */
  read(d: number): number {
    const p = this.w - d;
    const i = Math.floor(p);
    const t = p - i;
    const b = this.buf;
    const m = this.mask;
    const y0 = b[(i - 1) & m];
    const y1 = b[i & m];
    const y2 = b[(i + 1) & m];
    const y3 = b[(i + 2) & m];
    return y1 + 0.5 * t * (y2 - y0 + t * (2 * y0 - 5 * y1 + 4 * y2 - y3 + t * (3 * (y1 - y2) + y3 - y0)));
  }
  /** The value exactly `n` whole samples ago. */
  tap(n: number): number {
    return this.buf[(this.w - n) & this.mask];
  }
}

const TAU = 2 * Math.PI;
/** Keeps fed-back state from lingering as denormal numbers. */
const FLUSH = 1e-20;

// Reverb.

/** Reverb's modes: room size (comb lengths), loop damping (0 bright … 0.5 dark) and diffusion. */
export const REVERB_MODES: readonly { label: string; size: number; damp: number; diffuse: number }[] = [
  { label: 'Rich Hall', size: 1.15, damp: 0.25, diffuse: 0.62 },
  { label: 'Wide Open Hall', size: 1.3, damp: 0.2, diffuse: 0.6 },
  { label: 'Concert Hall', size: 1.4, damp: 0.25, diffuse: 0.65 },
  { label: 'Deep Hall', size: 1.5, damp: 0.32, diffuse: 0.65 },
  { label: 'Long Hall', size: 1.6, damp: 0.25, diffuse: 0.62 },
  { label: 'Medium Hall 1', size: 1.0, damp: 0.25, diffuse: 0.6 },
  { label: 'Medium Hall 2', size: 1.05, damp: 0.3, diffuse: 0.6 },
  { label: 'Warm Space', size: 1.2, damp: 0.45, diffuse: 0.6 },
  { label: 'Cavernous Space', size: 1.8, damp: 0.3, diffuse: 0.7 },
  { label: 'Bright Corridor', size: 0.8, damp: 0.08, diffuse: 0.5 },
  { label: 'Bright Small Room', size: 0.45, damp: 0.1, diffuse: 0.55 },
  { label: 'Bright Medium Room', size: 0.65, damp: 0.1, diffuse: 0.55 },
  { label: 'Medium Room', size: 0.6, damp: 0.25, diffuse: 0.55 },
  { label: 'Subtle Ambience', size: 0.35, damp: 0.3, diffuse: 0.5 },
  { label: 'Live Ambience', size: 0.4, damp: 0.12, diffuse: 0.5 },
  { label: 'Warm Ambience', size: 0.4, damp: 0.45, diffuse: 0.5 },
  { label: 'Plate 1', size: 0.5, damp: 0.05, diffuse: 0.72 },
  { label: 'Plate 2 Ringy', size: 0.55, damp: 0.03, diffuse: 0.4 },
  { label: 'Metal Tank', size: 0.3, damp: 0.02, diffuse: 0.35 },
];

/** Early reflection styles: the first reflection's time (ms) and where they come from (−1 left … 1 right, 0 spread). */
export const REVERB_STYLES: readonly { label: string; ms: number; side: number }[] = [
  { label: 'Mode 1 - 6 ms', ms: 6, side: 0 }, { label: 'Mode 2 - 8 ms', ms: 8, side: 0 }, { label: 'Mode 3 - 10 ms', ms: 10, side: 0 },
  { label: 'Mode 4 - 16 ms', ms: 16, side: 0 }, { label: 'Mode 5 - 20 ms', ms: 20, side: 0 }, { label: 'Mode 6 - 36 ms', ms: 36, side: 0 },
  { label: 'Mode 7 - 8 ms pan right', ms: 8, side: 1 }, { label: 'Mode 8 - 8 ms pan left', ms: 8, side: -1 },
  { label: 'Mode 9 - 16 ms pan right', ms: 16, side: 1 }, { label: 'Mode 10 - 16 ms pan left', ms: 16, side: -1 },
];

/** Comb lengths (ms) of a size-1 room; the right side's are a little longer. */
const COMBS_MS = [25.3, 26.9, 28.9, 30.7, 32.2, 33.8, 35.3, 36.7];
const SPREAD = 1.017;
const ALLPASS_MS = [5.0, 1.7, 0.6];
/** Early reflections: times as multiples of the style's first, and their levels. */
const ER_TIMES = [1, 1.7, 2.6];
const ER_LEVELS = [0.7, 0.5, 0.35];
/** The late part's level for a sum of eight combs. */
const LATE_GAIN = 0.28;

const index = (v: unknown, n: number): number => Math.max(0, Math.min(n - 1, Math.round(Number(v)) || 0));

/** Seconds of input a Reverb's output depends on (to −96 dB). */
export function reverbHistory(q: Params): number {
  const mode = REVERB_MODES[index(q.mode, REVERB_MODES.length)];
  const style = REVERB_STYLES[index(q.style, REVERB_STYLES.length)];
  const comb = (COMBS_MS[7] * SPREAD * mode.size) / 1000;
  return Number(q.predelay) / 1000 + (style.ms * ER_TIMES[2]) / 1000 + 1.6 * Number(q.decay) + comb + 0.05;
}

/** Samples a Reverb works through at a time. */
const REVERB_BLOCK = 512;

/**
 * A feedback comb or an all-pass: a delay of `n` samples in a ring. (0.2.5 runs each over a
 * block on its own instead of all of them sample by sample: the same arithmetic in the same
 * order for every filter, so the same samples, in a third of the time.)
 */
interface Ring { buf: Float32Array; mask: number; w: number; n: number; low: number }
function ring(n: number): Ring {
  let size = 4;
  while (size < n + 6) size *= 2;
  return { buf: new Float32Array(size), mask: size - 1, w: 0, n, low: 0 };
}

export function applyReverb(step: Stepper, sr: number, l: Float32Array, r: Float32Array, first: Params): void {
  const mode = REVERB_MODES[index(first.mode, REVERB_MODES.length)];
  const style = REVERB_STYLES[index(first.style, REVERB_STYLES.length)];
  const lens = [0, 1].map((side) => COMBS_MS.map((ms) => Math.max(2, Math.round((ms * (side ? SPREAD : 1) * mode.size * sr) / 1000))));
  const combs = lens.map((ls) => ls.map(ring));
  const aps = [0, 1].map((side) => ALLPASS_MS.map((ms) => ring(Math.max(1, Math.round((ms * mode.size * (side ? SPREAD : 1) * sr) / 1000)))));
  const pre = new Line(Math.ceil(0.2 * sr) + 4);
  const er = new Line(Math.ceil((style.ms * ER_TIMES[2] * sr) / 1000) + 4);
  const erTaps = ER_TIMES.map((k) => Math.max(1, Math.round((style.ms * k * sr) / 1000)));
  // Where each reflection comes from: alternating sides, or all from one side.
  const erPan = ER_TIMES.map((_, i) => (style.side !== 0 ? style.side : i === 1 ? -1 : i === 2 ? 1 : 0));
  let hp = 0;
  let hpIn = 0;
  let lp = 0;
  let preSmooth = -1;
  const damp = mode.damp;
  const keep = 1 - damp;
  const g = mode.diffuse;
  const into = new Float64Array(REVERB_BLOCK);
  const early0 = new Float64Array(REVERB_BLOCK);
  const early1 = new Float64Array(REVERB_BLOCK);
  const sums = [new Float64Array(REVERB_BLOCK), new Float64Array(REVERB_BLOCK)];
  step((q, from, to) => {
    const dry = dbShare(Number(q.dry), -80);
    const wet = dbShare(Number(q.wet), -80) * LATE_GAIN;
    const early = dbShare(Number(q.early), -80);
    const decay = Math.max(0.05, Number(q.decay));
    const fb = lens.map((ls) => ls.map((n) => 10 ** ((-3 * n) / (decay * sr))));
    const bassOn = q.bassCut === true;
    const highOn = q.highCut === true;
    const hpA = bassOn ? Math.exp((-TAU * Number(q.bassFreq)) / sr) : 0;
    const lpA = highOn ? Math.exp((-TAU * Math.min(0.45 * sr, Number(q.highFreq))) / sr) : 0;
    const preTarget = Math.max(1, (Number(q.predelay) / 1000) * sr);
    if (preSmooth < 0) preSmooth = preTarget;
    const glide = 1 - Math.exp(-1 / (0.02 * sr));
    for (let at = from; at < to; at += REVERB_BLOCK) {
      const n = Math.min(REVERB_BLOCK, to - at);
      for (let i = 0; i < n; i++) {
        let x = 0.5 * (l[at + i] + r[at + i]);
        if (bassOn) { const y = hpA * (hp + x - hpIn); hpIn = x; hp = y; x = y; }
        if (highOn) { lp = (1 - lpA) * x + lpA * lp; x = lp; }
        er.write(x);
        pre.write(x);
        preSmooth += (preTarget - preSmooth) * glide;
        into[i] = pre.read(preSmooth);
        let el = 0;
        let erR = 0;
        for (let k = 0; k < 3; k++) {
          const v = er.tap(erTaps[k]) * ER_LEVELS[k];
          const p = erPan[k];
          el += v * (p > 0 ? 1 - p : 1);
          erR += v * (p < 0 ? 1 + p : 1);
        }
        early0[i] = el;
        early1[i] = erR;
      }
      for (let side = 0; side < 2; side++) {
        const sum = sums[side];
        sum.fill(0, 0, n);
        for (let c = 0; c < 8; c++) {
          const cb = combs[side][c];
          const { buf, mask } = cb;
          const gain = fb[side][c];
          let { w, low } = cb;
          for (let i = 0, rd = w - (cb.n - 1); i < n; i++, rd++) {
            const y = buf[rd & mask];
            low = y * keep + low * damp;
            w = (w + 1) & mask;
            buf[w] = into[i] + low * gain + FLUSH - FLUSH;
            sum[i] += y;
          }
          cb.w = w;
          cb.low = low;
        }
        for (const ap of aps[side]) {
          const { buf, mask } = ap;
          let w = ap.w;
          for (let i = 0, rd = w - (ap.n - 1); i < n; i++, rd++) {
            const d = buf[rd & mask];
            const v = sum[i] + g * d;
            w = (w + 1) & mask;
            buf[w] = v + FLUSH - FLUSH;
            sum[i] = d - g * v;
          }
          ap.w = w;
        }
      }
      const [s0, s1] = sums;
      for (let i = 0; i < n; i++) {
        l[at + i] = dry * l[at + i] + wet * s0[i] + early * early0[i];
        r[at + i] = dry * r[at + i] + wet * s1[i] + early * early1[i];
      }
    }
  });
}

// Chorus, ExpressFX Chorus, ExpressFX Delay, ExpressFX Flange/Wah-Wah.

export interface ChorusSettings {
  input: number; dry: number; wet: number; voices: number; rate: number; depth: number;
  feedback: number; delayMs: number; cutoff: number | null;
}

/** Seconds of input a chorus's output depends on: its longest delay, times the rounds its feedback lasts. */
export function chorusHistory(s: Pick<ChorusSettings, 'delayMs' | 'depth' | 'feedback'>): number {
  const longest = (2 * s.delayMs) / 1000 + 0.002;
  return loopHistory(s.feedback, longest) + 0.02;
}

/**
 * The chorus engine (Chorus and ExpressFX Chorus): `settings(q)` reads one automation step's
 * values; `phase0` is the oscillator's phase (turns) at the call's first sample.
 */
export function applyChorus(step: Stepper, sr: number, l: Float32Array, r: Float32Array, settings: (q: Params) => ChorusSettings, phase0: number, mixWithDry = false): void {
  const room = Math.ceil(0.2 * sr) + 8;
  const lines = [0, 1, 2].map(() => [new Line(room), new Line(room)]);
  const lows = [0, 1, 2].map(() => [0, 0]);
  const last = [0, 1, 2].map(() => [0, 0]);
  let phase = phase0;
  let base = -1;
  const glide = 1 - Math.exp(-1 / (0.02 * sr));
  step((q, from, to) => {
    const s = settings(q);
    const voices = Math.max(1, Math.min(3, Math.round(s.voices)));
    const fb = Math.max(-MAX_FEEDBACK, Math.min(MAX_FEEDBACK, s.feedback));
    const target = (s.delayMs / 1000) * sr;
    if (base < 0) base = target;
    const inc = s.rate / sr;
    const a = s.cutoff === null ? 0 : Math.exp((-TAU * Math.min(0.45 * sr, s.cutoff)) / sr);
    const share = 1 / voices;
    for (let i = from; i < to; i++) {
      base += (target - base) * glide;
      const swing = s.depth * base;
      const xs = [l[i] * s.input, r[i] * s.input];
      for (let ch = 0; ch < 2; ch++) {
        let wet = 0;
        for (let v = 0; v < voices; v++) {
          const d = Math.max(3, base + swing * Math.sin(TAU * (phase + v / 3 + ch * 0.25)));
          const line = lines[v][ch];
          let y = line.read(d - 1);
          if (s.cutoff !== null) { lows[v][ch] = (1 - a) * y + a * lows[v][ch]; y = lows[v][ch]; }
          line.write(xs[ch] + fb * y + FLUSH - FLUSH);
          last[v][ch] = y;
          wet += y;
        }
        const out = mixWithDry ? (1 - s.wet) * xs[ch] + s.wet * wet * share : s.dry * xs[ch] + s.wet * wet * share;
        if (ch === 0) l[i] = out; else r[i] = out;
      }
      phase += inc;
      if (phase >= 1) phase -= Math.floor(phase);
    }
  });
}

/** ExpressFX Delay: echoes `delay` ms apart, each `decay` of the one before, mixed with the sound. */
export function applyExpressDelay(step: Stepper, sr: number, l: Float32Array, r: Float32Array): void {
  const lines = [new Line(Math.ceil(1.0 * sr) + 8), new Line(Math.ceil(1.0 * sr) + 8)];
  let d = -1;
  const glide = 1 - Math.exp(-1 / (0.02 * sr));
  step((q, from, to) => {
    const target = Math.max(1, (Number(q.delay) / 1000) * sr);
    if (d < 0) d = target;
    const decay = Math.max(0, Math.min(0.9, Number(q.decay)));
    const mix = Math.max(0, Math.min(1, Number(q.mix)));
    for (let i = from; i < to; i++) {
      d += (target - d) * glide;
      const xs = [l[i], r[i]];
      for (let ch = 0; ch < 2; ch++) {
        const line = lines[ch];
        // The line holds the echo train: each echo the input `d` ago plus the decay's share of the echo before.
        const echo = d < 3 ? line.tap(Math.round(d) - 1) : line.read(d - 1);
        line.write(xs[ch] + decay * echo + FLUSH - FLUSH);
        const out = (1 - mix) * xs[ch] + mix * echo;
        if (ch === 0) l[i] = out; else r[i] = out;
      }
    }
  });
}

/** ExpressFX Delay's history: its delay times the echoes until −96 dB. */
export function expressDelayHistory(q: Params): number {
  const d = Math.max(1 / 48000, Number(q.delay) / 1000);
  return loopHistory(Number(q.decay), d) + 0.02;
}

/** ExpressFX Flange/Wah-Wah. */
export function applyExpressFlange(step: Stepper, sr: number, l: Float32Array, r: Float32Array, phase0: number): void {
  const lines = [new Line(Math.ceil(0.004 * sr) + 8), new Line(Math.ceil(0.004 * sr) + 8)];
  const z = [[0, 0], [0, 0]];
  let phase = phase0;
  step((q, from, to) => {
    const wah = q.effect === 'wah';
    const depth = Math.max(0.01, Math.min(1, Number(q.depth)));
    const mix = Math.max(0, Math.min(1, Number(q.mix)));
    const inc = Number(q.rate) / sr;
    const mid = 0.001 * sr;
    for (let i = from; i < to; i++) {
      const xs = [l[i], r[i]];
      for (let ch = 0; ch < 2; ch++) {
        const s = Math.sin(TAU * (phase + ch * 0.25));
        let y: number;
        if (!wah) {
          const line = lines[ch];
          y = line.read(Math.max(3, mid * (1 + depth * s)) - 1);
          line.write(xs[ch] + 0.5 * y + FLUSH - FLUSH);
        } else {
          // A band-pass (0 dB peak, Q 3) whose center sweeps ±3 octaves around 500 Hz.
          const f = Math.min(0.45 * sr, 500 * 2 ** (3 * depth * s));
          const w = (TAU * f) / sr;
          const alpha = Math.sin(w) / 6;
          const a0 = 1 + alpha;
          const b0 = alpha / a0;
          const a1 = (-2 * Math.cos(w)) / a0;
          const a2 = (1 - alpha) / a0;
          // Transposed direct form II.
          const zz = z[ch];
          y = b0 * xs[ch] + zz[0];
          zz[0] = -a1 * y + zz[1];
          zz[1] = -b0 * xs[ch] - a2 * y + FLUSH - FLUSH;
        }
        const out = (1 - mix) * xs[ch] + mix * y;
        if (ch === 0) l[i] = out; else r[i] = out;
      }
      phase += inc;
      if (phase >= 1) phase -= Math.floor(phase);
    }
  });
}

// Smooth/Enhance.

/** Smooth's low-pass cutoff (Hz) for operation −1 … −5, Enhance's emphasis (dB above its corner) for 1 … 5. */
export const smoothCutoff = (k: number): number => 22000 * 2 ** (-0.85 * Math.abs(k));
export const ENHANCE_CORNER = 3000;
export const enhanceDb = (k: number): number => 1.2 * k;

export function applySmoothEnhance(step: Stepper, sr: number, l: Float32Array, r: Float32Array): void {
  const mem = [0, 0];
  step((q, from, to) => {
    const k = Math.max(-5, Math.min(5, Math.round(Number(q.operation))));
    if (k === 0) return;
    const a = Math.exp((-TAU * Math.min(0.45 * sr, k < 0 ? smoothCutoff(k) : ENHANCE_CORNER)) / sr);
    const boost = k > 0 ? 10 ** (enhanceDb(k) / 20) - 1 : 0;
    for (let i = from; i < to; i++) {
      for (let ch = 0; ch < 2; ch++) {
        const x = ch === 0 ? l[i] : r[i];
        mem[ch] = (1 - a) * x + a * mem[ch] + FLUSH - FLUSH;
        // Smooth: the low-passed sound. Enhance: the sound plus its part above the corner, raised.
        const y = k < 0 ? mem[ch] : x + boost * (x - mem[ch]);
        if (ch === 0) l[i] = y; else r[i] = y;
      }
    }
  });
}
