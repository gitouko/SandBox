/**
 * 0.2.7's corrected audio effects: ExpressFX Distortion, Chorus, ExpressFX Chorus and ExpressFX
 * Flange/Wah-Wah. The ones they replace (`delayFx.ts`, `audioEffects.ts`) stay for saved projects.
 *
 * What was measured, on the owner's VEGAS render of CoolVEGReplace:
 * - ExpressFX Distortion with hard clipping and Slew at 1000: the output is the sign of the input,
 *   ±full scale for sound at −26 dB (a share of 0.0012 of the samples lies below 0.2; a gain of 20
 *   leaves 0.21). The clipping level falls to nothing as Slew reaches its end.
 * - ExpressFX Chorus: with Chorus / Original at 1000 nothing is heard for 1345 samples of 48 kHz and
 *   then the delayed sound, which is when a delay of 20 ms swinging by the depth × 20 ms from its
 *   middle upwards first reaches the event's start (28.02 ms). So the mix keeps no original, the
 *   delay swings as 20 ms × (1 + depth × sin), and both channels swing together. The agreement falls
 *   from 0.43 to 0.06 for a base 0.5 ms off.
 * - ExpressFX Flange: 1 ms × (1 + depth × sin), from its middle upwards, both channels together,
 *   fed back by half, no original at 1000, the right 5 % louder than the left (0.83 alike).
 *
 * The stages' rates and levels, the order of a chorus's further stages (one after another) and the
 * wah-wah's all-pass are BananaV's (crates/mixer/src/fx/modulation.rs, GPL-3.0-or-later; see
 * THIRD_PARTY_NOTICES.md). How a Size above 1 adds its further stages was not confirmed: the one
 * measured event (Size 3) goes through a hard clipper that hides them.
 */

import type { Params } from './params.ts';
import { HISTORY_FLOOR, Line, MAX_FEEDBACK, loopHistory, type Stepper } from './delayFx.ts';

export const AUDIO_KINDS_027 = ['express-distortion-2', 'chorus-2', 'express-chorus-2', 'express-flange-2'] as const;
export type AudioKind027 = (typeof AUDIO_KINDS_027)[number];
export const isAudio027 = (k: string): k is AudioKind027 => (AUDIO_KINDS_027 as readonly string[]).includes(k);
/** The effect each one corrects. */
export const CORRECTS_027: Record<AudioKind027, 'express-distortion' | 'chorus' | 'express-chorus' | 'express-flange'> = {
  'express-distortion-2': 'express-distortion', 'chorus-2': 'chorus', 'express-chorus-2': 'express-chorus', 'express-flange-2': 'express-flange',
};

const TAU = 2 * Math.PI;
const FLUSH = 1e-18;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
const frac = (x: number) => x - Math.floor(x);

/** Each chorus stage's period, as a part of the modulation's. */
export const STAGE_PERIODS = [1, 0.8117, 1.1323] as const;
/** The first stage's level left and right, and the later ones'. */
const FIRST = [0.81, 0.855];
const LATER = [0.9, 0.95];
/** The lowest level hard clipping cuts at. */
const FLOOR = 1e-5;

export interface Chorus2 { input: number; dry: number; wet: number; stages: number; rate: number; depth: number; feedback: number; delayMs: number; cutoff: number | null; mix: number }

/** The shape of ExpressFX Distortion. */
export function distortion2(q: Params): (x: number) => number {
  const drive = 10 ** ((clamp(Number(q.distortion), 0, 1) * 30) / 20);
  const s = clamp(Number(q.slew), 0, 1);
  if (q.hard === true) {
    const level = Math.max(FLOOR, 1 - s);
    return (x) => clamp(x * drive, -level, level) / level;
  }
  const k = 0.1 + 2.9 * s;
  const norm = 1 / Math.tanh(k * drive);
  return (x) => Math.tanh(k * drive * x) * norm;
}

export function applyDistortion2(step: Stepper, l: Float32Array, r: Float32Array): void {
  step((q, from, to) => {
    const mix = clamp(Number(q.mix), 0, 1);
    const shape = distortion2(q);
    for (let i = from; i < to; i++) {
      l[i] = mix * shape(l[i]) + (1 - mix) * l[i];
      r[i] = mix * shape(r[i]) + (1 - mix) * r[i];
    }
  });
}

/** `phases`: each stage's own place in its turn at the call's first sample. */
export function applyChorus2(step: Stepper, sr: number, l: Float32Array, r: Float32Array, settings: (q: Params) => Chorus2, phases: readonly number[]): void {
  const lines = STAGE_PERIODS.map(() => [new Line(Math.ceil(0.2 * sr) + 8), new Line(Math.ceil(0.2 * sr) + 8)]);
  const lows = STAGE_PERIODS.map(() => [0, 0]);
  const at = [...phases];
  step((q, from, to) => {
    const s = settings(q);
    const stages = clamp(Math.round(s.stages), 1, 3);
    const fb = clamp(s.feedback, -MAX_FEEDBACK, MAX_FEEDBACK);
    const base = (s.delayMs / 1000) * sr;
    const a = s.cutoff === null || s.cutoff >= sr / 2 ? null : Math.exp((-TAU * s.cutoff) / sr);
    for (let i = from; i < to; i++) {
      const dry = [l[i], r[i]];
      const x = [l[i] * s.input, r[i] * s.input];
      for (let k = 0; k < stages; k++) {
        const d = Math.max(1, base * (1 + s.depth * Math.sin(TAU * at[k])));
        for (let ch = 0; ch < 2; ch++) {
          const line = lines[k][ch];
          let y = d < 3 ? line.tap(Math.round(d) - 1) : line.read(d - 1);
          if (a !== null) { lows[k][ch] = (1 - a) * y + a * lows[k][ch]; y = lows[k][ch]; }
          line.write(x[ch] + fb * y + FLUSH - FLUSH);
          x[ch] = k === 0 ? s.dry * x[ch] + FIRST[ch] * s.wet * Math.abs(s.wet) * y : x[ch] + LATER[ch] * s.wet * y;
        }
      }
      l[i] = s.mix * x[0] + (1 - s.mix) * dry[0];
      r[i] = s.mix * x[1] + (1 - s.mix) * dry[1];
      for (let k = 0; k < stages; k++) at[k] = frac(at[k] + s.rate / STAGE_PERIODS[k] / sr);
    }
  });
}

/** The wah-wah's centre (Hz) and Q (VEGAS's resonance at 75 %), and how far it sweeps at a depth. */
const WAH_HZ = 500;
const WAH_Q = 1 + 0.008 * 25 ** 2;
function wahSpan(depth: number): number {
  const pct = depth * 100;
  let spread = 1 + 0.002 * (pct - 50) ** 2;
  if (pct > 50) spread = 1 / spread;
  return 2 ** (1 / spread);
}

export function applyFlange2(step: Stepper, sr: number, l: Float32Array, r: Float32Array, phase0: number): void {
  const lines = [new Line(Math.ceil(0.005 * sr) + 8), new Line(Math.ceil(0.005 * sr) + 8)];
  const st = [[0, 0], [0, 0]];
  let phase = phase0;
  step((q, from, to) => {
    const depth = clamp(Number(q.depth), 0.01, 1);
    const mix = clamp(Number(q.mix), 0, 1);
    const inc = Number(q.rate) / sr;
    const wah = q.effect === 'wah';
    const span = wahSpan(depth);
    const lo = WAH_HZ / sr / span;
    const hi = Math.min(0.5, (WAH_HZ / sr) * span);
    for (let i = from; i < to; i++) {
      if (!wah) {
        // Read between samples by straight lines: near 1 sample there is nothing later to lean on.
        const d = Math.max(1, (sr / 1000) * (1 + depth * Math.sin(TAU * phase)));
        const n = Math.floor(d);
        const u = d - n;
        for (let ch = 0; ch < 2; ch++) {
          const x = ch ? r[i] : l[i];
          const late = lines[ch].tap(n - 1) * (1 - u) + lines[ch].tap(n) * u;
          lines[ch].write(x + 0.5 * late + FLUSH - FLUSH);
          const y = mix * FIRST[ch] * late + (1 - mix) * x;
          if (ch) r[i] = y; else l[i] = y;
        }
      } else {
        // The sound less an all-pass of it: a band-pass, swept up and back in a straight line.
        const f = lo + (hi - lo) * (1 - Math.abs(2 * phase - 1));
        const pole = Math.exp((-Math.PI * f) / WAH_Q);
        const a1 = 2 * pole * Math.cos(TAU * f);
        const a2 = pole * pole;
        for (let ch = 0; ch < 2; ch++) {
          const x = ch ? r[i] : l[i];
          const m = st[ch];
          const v = x + a1 * m[0] - a2 * m[1] + FLUSH - FLUSH;
          const all = a2 * v - a1 * m[0] + m[1];
          m[1] = m[0];
          m[0] = v;
          const y = mix * (x - all) + (1 - mix) * x;
          if (ch) r[i] = y; else l[i] = y;
        }
      }
      phase = frac(phase + inc);
    }
  });
}

/** Seconds of input an output depends on, to −96 dB. */
export function history027(kind: AudioKind027, q: Params): number {
  if (kind === 'express-distortion-2') return 0;
  if (kind === 'express-flange-2') return q.effect === 'wah' ? -Math.log(HISTORY_FLOOR) * 0.02 : loopHistory(0.5, 0.002);
  const delay = kind === 'chorus-2' ? Number(q.delay) : 20;
  const stages = clamp(Math.round(Number(q.size)), 1, 3);
  return stages * loopHistory(kind === 'chorus-2' ? Number(q.feedback) : 0, (delay * 2) / 1000) + 0.02;
}
