/**
 * The processing of 0.2.6's audio effects (their controls: `audioFx026Info.ts`).
 *
 * Adapted from BananaV's `bv_mixer` (GPL-3.0-or-later, `crates/mixer/src/fx`, revision
 * b90f41337eba58b8db03ee62f15e49c3faadf15e; see THIRD_PARTY_NOTICES.md), whose authors worked it
 * out from VEGAS's plug-ins. What is different here:
 *
 * - Every effect runs over a fixed stretch of the project's samples from silence, as all of
 *   SandBox's effects with memory do (`effectHistory`), so a sample never depends on how playback
 *   or export cut the sound into blocks: oscillators take their phase from the sample's place,
 *   random numbers from its number, and blocks of analysis lie on the project's sample grid.
 * - Effects that look ahead read the sound that follows (`ahead026`) instead of coming out late.
 * - Loops always fade: Chorus/Flanger's and Stereo Delay's rounding-off doubled quiet sounds each
 *   round in the original, so a feedback of 50 % never ended; here it leaves quiet sounds alone.
 * - Wave Hammer's maximizer stays down until the peak it saw ahead has passed, so nothing leaves
 *   above its output level; Audio Restoration compares each band's smoothed level with its noise,
 *   so steady noise comes down by about what is asked.
 * - Sound is stereo. Wave Hammer's other channels are not there.
 * - Time Stretch looks for the best join on both sides together, by the normalized likeness of the
 *   sounds, so the stereo picture stays, and no farther than VEGAS was measured to go.
 */

import { fft, graphAt } from './audioFx025.ts';
import { applyReverb, dbShare, loopHistory, reverbHistory, type Stepper } from './delayFx.ts';
import { DITHER_BITS, DITHERS, EXPRESS_BANDS, HOLDS, TAPS_026, type AudioKind026 } from './audioFx026Info.ts';
import type { Params } from './params.ts';

const TAU = 2 * Math.PI;
/** Added and taken away again where a sound goes round, so that it ends at 0. */
const DUST = 1e-18;
const n = (v: unknown): number => Number(v);
const db = (v: number): number => 10 ** (v / 20);
const unit = (v: unknown): number => Math.max(0, Math.min(1, Number(v)));
/** What is left of the way after a sample when a tenth is left after `ms`. */
const keep = (ms: number, sr: number): number => { const k = (sr * ms) / 1000; return k < 1 ? 0 : 0.1 ** (1 / k); };
/** What is left of the way after a sample of a follower with the time constant `ms`. */
const follow = (ms: number, sr: number): number => { const k = (sr * ms) / 1000; return k < 1 ? 0 : Math.exp(-1 / k); };
const onePole = (hz: number, sr: number): number => 1 - Math.exp((-TAU * Math.min(hz, sr * 0.49)) / sr);
/** A parabola that rounds off toward ±1, leaving quiet sounds as loud as they are. */
const rounded = (v: number): number => { const x = Math.max(-2, Math.min(2, v)); return x - (x * Math.abs(x)) / 4; };
/** The same curve twice as steep. */
const soft = (v: number): number => { const x = Math.max(-1, Math.min(1, v)); return (2 - Math.abs(x)) * x; };

/** A second-order filter for both sides. */
class Filter {
  private c = [0, 0, 0, 0, 0];
  private m = new Float64Array(8);
  set(b: readonly [number, number, number], a: readonly [number, number, number]): this {
    this.c = [b[0] / a[0], b[1] / a[0], b[2] / a[0], a[1] / a[0], a[2] / a[0]];
    return this;
  }
  run(x: number, ch: number): number {
    const { c, m } = this;
    const o = ch * 4;
    const y = c[0] * x + c[1] * m[o] + c[2] * m[o + 1] - c[3] * m[o + 2] - c[4] * m[o + 3] + DUST - DUST;
    m[o + 1] = m[o]; m[o] = x; m[o + 3] = m[o + 2]; m[o + 2] = y;
    return y;
  }
  /** A Butterworth low- or high-pass. */
  pass(hz: number, high: boolean, sr: number): this {
    const w = TAU * Math.min(hz / sr, 0.49);
    const c = Math.cos(w);
    const alpha = Math.sin(w) / Math.SQRT2;
    const s = high ? 1 + c : 1 - c;
    return this.set([s / 2, high ? -s : s, s / 2], [1 + alpha, -2 * c, 1 - alpha]);
  }
  /** A band-pass, 0 dB at its top. */
  band(hz: number, octaves: number, sr: number): this {
    const w = TAU * Math.min(hz / sr, 0.49);
    const s = Math.sin(w);
    const alpha = s * Math.sinh(((Math.LN2 / 2) * octaves * w) / s);
    return this.set([alpha, 0, -alpha], [1 + alpha, -2 * Math.cos(w), 1 - alpha]);
  }
  /** A first-order shelf, `gain` dB at the lows or the highs. */
  shelf(hz: number, gain: number, high: boolean, sr: number): this {
    const k = Math.tan(Math.PI * Math.min(hz / sr, 0.49));
    const v = db(gain);
    const [a, b] = v >= 1 ? [v, 1] : [1, 1 / v];
    return high ? this.set([a + k, k - a, 0], [b + k, k - b, 0]) : this.set([1 + a * k, a * k - 1, 0], [1 + b * k, b * k - 1, 0]);
  }
}
/** The filter of a side chain by its setting, or none. */
const sideFilter = (q: Params, sr: number, f: Filter): Filter | null =>
  (q.filterType === 'high' ? f.pass(n(q.filter), true, sr) : q.filterType === 'band' ? f.band(n(q.filter), 1, sr) : q.filterType === 'low' ? f.pass(n(q.filter), false, sr) : null);

/** A delay line read between its samples by straight lines. */
class Tape {
  private buf: Float32Array;
  private mask: number;
  private at = 0;
  constructor(samples: number) {
    let size = 4;
    while (size < samples + 4) size *= 2;
    this.buf = new Float32Array(size);
    this.mask = size - 1;
  }
  /** The sound `d` samples back (1: the newest). */
  read(d: number): number {
    const x = Math.max(1, Math.min(this.mask - 1, d));
    const i = Math.floor(x);
    const a = this.buf[(this.at - i + 1) & this.mask];
    return a + (this.buf[(this.at - i) & this.mask] - a) * (x - i);
  }
  write(x: number): void { this.at = (this.at + 1) & this.mask; this.buf[this.at] = x + DUST - DUST; }
}

/** The least of the last `room` values, each sample at the same cost however many they are (a queue of rising values). */
class Least {
  private v: Float64Array;
  private when: Float64Array;
  private head = 0;
  private size = 0;
  private readonly room: number;
  constructor(room: number) { this.room = room; this.v = new Float64Array(room); this.when = new Float64Array(room); }
  next(i: number, x: number): number {
    const { room, v, when } = this;
    while (this.size && v[(this.head + this.size - 1) % room] >= x) this.size--;
    if (this.size && when[this.head] <= i - room) { this.head = (this.head + 1) % room; this.size--; }
    const at = (this.head + this.size) % room;
    v[at] = x;
    when[at] = i;
    this.size++;
    return v[this.head];
  }
}

/** A well-mixed number in 0…1 from a sample's number and a stream's. */
function noiseAt(i: number, stream: number): number {
  let x = (i ^ Math.imul(stream + 1, 0x9e3779b9)) >>> 0;
  x ^= x >>> 16; x = Math.imul(x, 0x7feb352d); x ^= x >>> 15; x = Math.imul(x, 0x846ca68b); x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

export interface Call026 {
  sr: number;
  /** The project (or event) sample at index 0. */
  start: number;
  l: Float32Array;
  r: Float32Array;
  step: Stepper;
  /** The settings at index 0. */
  first: Params;
  /** An oscillator's phase (turns) at index 0, from its rate (Hz) by the settings. */
  phase: (rate: (q: Params) => number) => number;
}
type Run = (c: Call026) => void;

/** Brings an output that came `ahead` samples late back to its place. */
function advance(c: Call026, ahead: number): void {
  if (ahead <= 0) return;
  for (const b of [c.l, c.r]) { b.copyWithin(0, ahead); b.fill(0, Math.max(0, b.length - ahead)); }
}

/** The gain (dB) of a compressor `over` dB above its threshold, its corner rounded over ±3 dB; `slope` is 1/ratio − 1. */
const kneeCut = (over: number, slope: number): number => (over <= -3 ? 0 : over < 3 ? (slope * (over + 3) ** 2) / 12 : slope * over);
const level = (v: number): number => 20 * Math.log10(Math.max(1e-9, v));

/** Noise Gate: closed, waiting to open, open, waiting to close, moved on by the peak of each millisecond. */
const gate: Run = ({ sr, start, l, r, step }) => {
  const piece = Math.max(1, Math.round(sr / 1000));
  let phase = 0;
  let count = 0;
  let gain = 0;
  let k = 0;
  let target = 0;
  step((q, from, to) => {
    const thr = n(q.threshold);
    const openAt = thr <= -80 ? 3.0517e-5 : db(thr);
    const [attack, release] = [Math.max(0, n(q.attack)), Math.max(1, n(q.release))];
    const [up, rest, down] = [keep(attack, sr), keep(15, sr), keep(release, sr)];
    for (let i = from; i < to; i++) {
      const at = start + i;
      if (i === 0 || at % piece === 0) {
        const end = Math.min(l.length, i + piece - (((at % piece) + piece) % piece));
        let peak = 0;
        for (let j = i; j < end; j++) peak = Math.max(peak, Math.abs(l[j]), Math.abs(r[j]));
        const len = end - i;
        if (phase === 0) { if (peak >= openAt) { phase = 1; count = len; } } else if (phase === 1) {
          if (peak <= 0.85 * openAt) phase = 0;
          else { count += len; if (count >= (attack * sr) / 1000) phase = 2; }
        } else if (phase === 2) { if (peak <= 0.85 * openAt) { phase = 3; count = len; } } else if (peak >= openAt) phase = 2;
        else { count += len; if (count >= (release * sr) / 1000) phase = 0; }
      }
      target = phase === 0 ? 0 : 1;
      k = phase === 1 ? up : phase === 2 ? rest : down;
      gain = target + (gain - target) * k;
      if (gain < 0.0002 && target === 0) gain = 0;
      l[i] *= gain;
      r[i] *= gain;
    }
  });
};

/** Equal loudness contour's error feedback, the newest error first. */
const CONTOUR = [2.033, -2.165, 1.959, -1.59, 0.6149];
const dither: Run = ({ start, l, r, step }) => {
  const errors = [new Float64Array(5), new Float64Array(5)];
  step((q, from, to) => {
    const bits = DITHER_BITS.find((b) => `b${b}` === q.depth) ?? 16;
    const steps = 2 ** (bits - 1);
    const kind = DITHERS.findIndex(([v]) => v === q.noise);
    for (let i = from; i < to; i++) {
      const at = start + i;
      for (let ch = 0; ch < 2; ch++) {
        const b = ch ? r : l;
        const u = (s: number, k = at) => noiseAt(k, ch * 4 + s) - 0.5;
        const d = kind === 1 ? 0.5 * u(0) : kind === 2 ? u(0) : kind === 3 ? u(0) + u(1) : kind === 4 ? u(0) - u(0, at - 1) : kind === 5 ? (u(0) + u(1) + u(2) + u(3)) * 0.8660254 : 0;
        const e = errors[ch];
        const fed = q.shaping === 'loudness' ? CONTOUR[0] * e[0] + CONTOUR[1] * e[1] + CONTOUR[2] * e[2] + CONTOUR[3] * e[3] + CONTOUR[4] * e[4] : q.shaping === 'high-pass' ? e[0] : 0;
        const v = b[i] * steps - fed;
        const out = Math.round(v + d);
        if (q.shaping !== 'off') { e[4] = e[3]; e[3] = e[2]; e[2] = e[1]; e[1] = e[0]; e[0] = out - v; }
        b[i] = out / steps;
      }
    }
  });
};

/** A state-variable filter, three steps a sample. */
const resonant: Run = ({ sr, l, r, step }) => {
  const low = new Float64Array(4);
  const band = new Float64Array(4);
  let last: number[] | null = null;
  const coef = (hz: number) => 2 * Math.sin(Math.PI * Math.max(0, Math.min(0.1512, hz / (3 * sr))));
  step((q, from, to) => {
    const now = [n(q.frequency), 1 / (unit(q.resonance) * 24.2929 + Math.SQRT1_2), unit(q.mix)];
    const was = last ?? now;
    const moving = was.some((v, i) => v !== now[i]);
    const kind = q.type === 'band' ? 1 : q.type === 'high' ? 2 : 0;
    const passes = q.filterOrder === 'fourth' ? 2 : 1;
    let f = coef(now[0]);
    let [, d, w] = now;
    for (let i = from; i < to; i++) {
      if (moving) { const t = (i - from) / (to - from); f = coef(was[0] + (now[0] - was[0]) * t); d = was[1] + (now[1] - was[1]) * t; w = was[2] + (now[2] - was[2]) * t; }
      for (let ch = 0; ch < 2; ch++) {
        const b = ch ? r : l;
        let x = b[i];
        for (let p = 0; p < passes; p++) {
          const o = ch * 2 + p;
          let high = 0;
          for (let s = 0; s < 3; s++) { low[o] += f * band[o]; high = x - low[o] - d * band[o]; band[o] += f * high; }
          low[o] += DUST - DUST;
          band[o] += DUST - DUST;
          x = kind === 0 ? low[o] : kind === 1 ? band[o] : high;
        }
        b[i] = w * x + (1 - w) * b[i];
      }
    }
    last = now;
  });
};

/** Flange (a delay of about 1 ms that swings), phaser and wah-wah (a resonant all-pass that sweeps up and back). */
const flange: Run = ({ sr, l, r, step, phase }) => {
  const tapes = [new Tape(Math.ceil(0.005 * sr)), new Tape(Math.ceil(0.005 * sr))];
  const z = new Float64Array(4);
  let ph = phase((q) => n(q.rate));
  step((q, from, to) => {
    const [dry, wet, depth] = [dbShare(n(q.dry), -80), dbShare(n(q.wet), -80), n(q.depth)];
    const inc = n(q.rate) / sr;
    const pct = depth * 100;
    const wide = 1 + 0.002 * (pct - 50) ** 2;
    const k = 2 ** (1 / (pct > 50 ? 1 / wide : wide));
    const res = n(q.resonance) * 100;
    const narrow = 1 + 0.008 * (res - 50) ** 2;
    const Q = res < 50 ? 1 / narrow : narrow;
    const middle = n(q.center) / sr;
    const [lo, hi] = [middle / k, Math.min(0.49, middle * k)];
    for (let i = from; i < to; i++) {
      if (q.effect === 'flange') {
        const d = Math.max(1, (sr / 1000) * (1 + depth * Math.sin(TAU * ph)));
        for (let ch = 0; ch < 2; ch++) {
          const b = ch ? r : l;
          const late = tapes[ch].read(d);
          tapes[ch].write(b[i] + 0.5 * late);
          b[i] = dry * b[i] + (ch ? 0.855 : 0.81) * wet * late;
        }
      } else {
        const f = lo + (hi - lo) * (1 - Math.abs(2 * ph - 1));
        const rr = Math.exp((-Math.PI * f) / Q);
        const a1 = 2 * rr * Math.cos(TAU * f);
        const a2 = rr * rr;
        for (let ch = 0; ch < 2; ch++) {
          const b = ch ? r : l;
          const o = ch * 2;
          const x = b[i];
          const v = x + a1 * z[o] - a2 * z[o + 1] + DUST - DUST;
          const all = a2 * v - a1 * z[o] + z[o + 1];
          z[o + 1] = z[o];
          z[o] = v;
          b[i] = dry * x + wet * (q.effect === 'phaser' ? (x + all) / 2 : x - all);
        }
      }
      ph += inc;
      if (ph >= 1) ph -= Math.floor(ph);
    }
  });
};

/** Adds `more` of each filter's sound to the sound, one after the other. */
function addFilters(parts: { f: Filter; more: number }[], x: number, ch: number): number {
  let y = x;
  for (const p of parts) y += p.more * p.f.run(y, ch);
  return y;
}
const paragraphic: Run = ({ sr, l, r, step }) => {
  const f = Array.from({ length: 6 }, () => new Filter());
  step((q, from, to) => {
    const dry = dbShare(n(q.dry), -25);
    const wet = db(n(q.wet));
    const parts = [1, 2, 3, 4].map((b) => ({ f: f[b - 1].band(n(q[`b${b}freq`]), n(q[`b${b}width`]), sr), more: db(n(q[`b${b}gain`])) - 1 }));
    if (q.lowOn === true) parts.push({ f: f[4].pass(n(q.lowFreq), false, sr), more: db(n(q.lowGain)) - 1 });
    if (q.highOn === true) parts.push({ f: f[5].pass(n(q.highFreq), true, sr), more: db(n(q.highGain)) - 1 });
    for (let i = from; i < to; i++) { l[i] = dry * l[i] + wet * addFilters(parts, l[i], 0); r[i] = dry * r[i] + wet * addFilters(parts, r[i], 1); }
  });
};
const expressEq: Run = ({ sr, l, r, step }) => {
  const f = [new Filter().pass(300, false, sr), new Filter().band(400, 2.5, sr), new Filter().pass(500, true, sr)];
  step((q, from, to) => {
    const parts = (['bass', 'mid', 'treble'] as const).map((id, i) => ({ f: f[i], more: dbShare(n(q[id]), -25) - 1 }));
    const mix = unit(q.mix);
    for (let i = from; i < to; i++) { l[i] += mix * (addFilters(parts, l[i], 0) - l[i]); r[i] += mix * (addFilters(parts, r[i], 1) - r[i]); }
  });
};

/** Each tap's small fixed shift (ms) and share of the swing. */
const TAP_NUDGE = [0.123, 0.377, -0.411, 0.095, -0.301, -0.253, 0.457, 0.179];
const TAP_SWING = [0.7, 0.9, 0.4, 0.6, 0.8, 0.9, 0.1, 0.9];
const LOOP_LIMIT = 0.99;
interface Tap { delay: number; swing: number; left: number; right: number }
function tapsOf(q: Params, sr: number): { taps: Tap[]; feedback: number } {
  const depth = n(q.modDepth) * 3e-5 * sr;
  const taps = Array.from({ length: Math.max(1, Math.min(TAPS_026, Math.round(n(q.taps)))) }, (_, k): Tap => {
    const g = n(q[`t${k + 1}gain`]);
    const pan = n(q[`t${k + 1}pan`]);
    return { delay: ((n(q[`t${k + 1}delay`]) + TAP_NUDGE[k]) * sr) / 1000, swing: depth * TAP_SWING[k], left: pan <= 0 ? g : (1 - pan) * g, right: pan <= 0 ? (1 + pan) * g : g };
  });
  const total = taps.reduce((s, t) => s + Math.max(Math.abs(t.left), Math.abs(t.right)), 0);
  const round = taps.reduce((s, t) => s + Math.abs((t.left + t.right) / 2), 0);
  return { taps, feedback: Math.min(n(q.feedback) / Math.max(1, total), LOOP_LIMIT / Math.max(1e-9, round)) };
}
const multiTap: Run = ({ sr, l, r, step, phase }) => {
  const tape = new Tape(Math.ceil(2.6 * sr));
  let [inL, inR, outL, outR] = [0, 0, 0, 0];
  let ph = phase((q) => n(q.modRate));
  step((q, from, to) => {
    const [input, dry, wet] = [dbShare(n(q.input), -80), dbShare(n(q.dry), -80), dbShare(n(q.wet), -80)];
    const p = q.lowPass === true ? Math.exp((-TAU * n(q.lowFreq)) / sr) : 0;
    const { taps, feedback } = tapsOf(q, sr);
    const inc = n(q.modRate) / sr;
    for (let i = from; i < to; i++) {
      const swing = Math.sin(TAU * ph) + 1;
      ph = (ph + inc) % 1;
      let [a, b] = [0, 0];
      for (const t of taps) { const v = tape.read(t.delay - swing * t.swing); a += t.left * v; b += t.right * v; }
      const [x, y] = [l[i], r[i]];
      inL = (1 - p) * input * x + p * inL;
      inR = (1 - p) * input * y + p * inR;
      tape.write(((a + b) * feedback + inL + inR) / 2);
      outL = (1 - p) * a + p * outL + DUST - DUST;
      outR = (1 - p) * b + p * outR + DUST - DUST;
      l[i] = dry * input * x + wet * outL;
      r[i] = dry * input * y + wet * outR;
    }
  });
};

const multiBand: Run = ({ sr, l, r, step }) => {
  const f = Array.from({ length: 4 }, () => new Filter());
  const env = new Float64Array(8);
  step((q, from, to) => {
    const out = db(n(q.output));
    const sync = q.sync !== false;
    const bands = [1, 2, 3, 4].filter((b) => q[`b${b}bypass`] !== true).map((b) => {
      const at = (id: string) => q[`b${b}${id}`];
      const freq = n(at('freq'));
      return {
        i: b - 1, f: at('type') === 'low' ? f[b - 1].pass(freq, false, sr) : at('type') === 'high' ? f[b - 1].pass(freq, true, sr) : f[b - 1].band(freq, n(at('width')), sr),
        gain: db(n(at('gain'))), thr: Math.max(1 / 32768, db(n(at('threshold')))), slope: 1 / Math.max(1, n(at('ratio'))) - 1, up: keep(n(at('attack')), sr), down: keep(n(at('release')), sr), solo: at('solo') === true,
      };
    });
    const solo = bands.some((b) => b.solo);
    const heard = solo ? bands.filter((b) => b.solo) : bands;
    for (let i = from; i < to; i++) {
      let [a, b] = solo ? [0, 0] : [l[i], r[i]];
      for (const band of heard) {
        const x = band.f.run(l[i], 0);
        const y = band.f.run(r[i], 1);
        const loud = Math.max(Math.abs(x), Math.abs(y));
        for (let ch = 0; ch < 2; ch++) {
          const o = band.i * 2 + ch;
          const peak = sync ? loud : Math.abs(ch ? y : x);
          env[o] = peak + (env[o] - peak) * (peak > env[o] ? band.up : band.down);
          const g = band.gain * (band.slope && env[o] > band.thr ? (env[o] / band.thr) ** band.slope : 1);
          const add = (solo ? g : g - 1) * (ch ? y : x);
          if (ch) b += add; else a += add;
        }
      }
      l[i] = out * a;
      r[i] = out * b;
    }
  });
};

/** A level curve (dB in, dB out, −84 dB silence) as the gain for a level. */
export function dynamicsGain(points: readonly number[], a: number): number {
  const x = Math.max(-84, Math.min(0, a < 1 / 32768 ? -84 : 20 * Math.log10(a)));
  let k = 0;
  while (k < points.length && points[k] <= x) k += 2;
  if (k > 0 && k < points.length && points[k - 1] <= -84 && points[k + 1] <= -84) return 0;
  const y = graphAt(points, x);
  return y <= -84 && x <= -84 ? 0 : 10 ** ((y - x) / 20);
}
/** Blocks of 20 ms on the sample grid: each one's peak read on the curve, the gain moved toward it and laid on in a straight line. */
export const dynamicsBlock = (sr: number): number => Math.max(1, Math.floor(0.02 * sr));
const graphicDynamics: Run = ({ sr, start, l, r, step }) => {
  const size = dynamicsBlock(sr);
  const gain = [1, 1];
  const was = [1, 1];
  const at = [1, 1];
  let ramp = 0;
  let done = 0;
  step((q, from, to) => {
    const timing = (ms: number) => { const t = ms / 1000; return [t <= 0.02 ? 1 : 1 - 0.1 ** (0.02 / t), Math.min(size, Math.floor(t * sr))]; };
    const [down, up] = [timing(n(q.attack)), timing(n(q.release))];
    const out = db(n(q.output)) * (q.autoGain === true ? 0.98 : 1);
    const curve = q.curve as number[];
    for (let i = from; i < to; i++) {
      const place = (((start + i) % size) + size) % size;
      if (i === 0 || place === 0) {
        const end = Math.min(l.length, i + size - place);
        const peaks = [0, 0];
        for (let j = i; j < end; j++) { peaks[0] = Math.max(peaks[0], Math.abs(l[j])); peaks[1] = Math.max(peaks[1], Math.abs(r[j])); }
        if (q.sync !== false) peaks[0] = peaks[1] = Math.max(peaks[0], peaks[1]);
        for (let ch = 0; ch < 2; ch++) {
          const target = dynamicsGain(curve, peaks[ch]);
          const [share, len] = target < gain[ch] ? down : up;
          gain[ch] = Math.min(50, share * target + (1 - share) * gain[ch]);
          was[ch] = at[ch];
          at[ch] = gain[ch] * out < 0.0002 ? 0 : Math.min(5000, gain[ch] * out);
          ramp = len;
        }
        done = 0;
      }
      const t = done >= ramp ? 1 : done / ramp;
      done++;
      l[i] *= was[0] + (at[0] - was[0]) * t;
      r[i] *= was[1] + (at[1] - was[1]) * t;
    }
  });
};

/** Wave Hammer's look-ahead in samples: the longer of its two parts'. */
const hammerAhead = (q: Params, sr: number): number => {
  const ms = (off: unknown, longer: unknown) => (off === true ? 0 : longer === true ? 5 : 1.5);
  return Math.round((Math.max(ms(q.bypass, q.lookAhead), ms(q.maxBypass, q.maxLookAhead)) * sr) / 1000);
};
const waveHammer: Run = (c) => {
  const { sr, l, r, step, first } = c;
  const ahead = hammerAhead(first, sr);
  const lines = [new Float32Array(ahead + 1), new Float32Array(ahead + 1)];
  const least = new Least(ahead + 1);
  let [env, rising, held] = [0, 0, 1];
  let at = 0;
  step((q, from, to) => {
    const [compress, maximize] = [q.bypass !== true, q.maxBypass !== true];
    const thr = n(q.threshold);
    const slope = n(q.ratio) >= 50 ? -1 : 1 / Math.max(1, n(q.ratio)) - 1;
    // Auto gain gives back 70 % of what full scale loses.
    const out = db(n(q.output) + (q.autoGain === true ? -thr * -slope * 0.7 : 0));
    const [up, down] = [keep(n(q.attack), sr), keep(n(q.release), sr)];
    const smart = keep(n(q.release) * (1 - (0.75 * n(q.smart)) / 100), sr);
    const ceiling = db(n(q.maxThreshold));
    const lift = db(n(q.maxOutput)) / ceiling;
    const back = keep(n(q.maxRelease), sr);
    const steer = [q.controlL !== false, q.controlR !== false];
    const work = [q.affectL !== false, q.affectR !== false];
    const seen = Math.max(1, Number(steer[0]) + Number(steer[1]));
    for (let i = from; i < to; i++) {
      const [x, y] = [steer[0] ? l[i] : 0, steer[1] ? r[i] : 0];
      const peak = Math.max(Math.abs(x), Math.abs(y));
      const now = q.scan === 'rms' ? Math.sqrt((x * x + y * y) / seen) : peak;
      let k: number;
      if (now > env) { rising++; k = up; } else { k = rising > 0 && rising < 0.05 * sr ? smart : down; rising = 0; }
      env = now + (env - now) * k;
      const comp = compress ? db(kneeCut(level(env) - thr, slope)) * out : 1;
      // Held down while the peak it saw is still in the line.
      const want = least.next(i, maximize && peak * comp > ceiling ? ceiling / (peak * comp) : 1);
      held = want < held ? want : want + (held - want) * back;
      const g = comp * (maximize ? held * lift : 1);
      for (let ch = 0; ch < 2; ch++) {
        const b = ch ? r : l;
        lines[ch][at] = b[i];
        const late = lines[ch][(at + 1) % (ahead + 1)];
        let v = work[ch] ? late * g : late;
        // Past −0.9 dB, rounded off toward full scale.
        if (compress && q.smooth === true && Math.abs(v) > 0.9) v = Math.sign(v) * (0.9 + 0.1 * Math.tanh((Math.abs(v) - 0.9) / 0.1));
        b[i] = v;
      }
      at = (at + 1) % (ahead + 1);
    }
  });
  advance(c, ahead);
};

const expressDynamics: Run = ({ sr, l, r, step }) => {
  let env = 0;
  step((q, from, to) => {
    let thr = n(q.threshold);
    const slope = n(q.ratio) >= 50 ? -1 : 1 / Math.max(1, n(q.ratio)) - 1;
    // A threshold above −3 dB is worked 3 dB under full scale, the levels moved to match.
    const shift = thr > -3 ? -3 - thr : 0;
    thr = Math.max(-60, thr + shift);
    const out = db(-shift + (q.autoGain === true ? -thr * -slope * 0.7 : 0));
    const [up, down] = [keep(n(q.attack), sr), keep(n(q.release), sr)];
    const input = db(shift);
    for (let i = from; i < to; i++) {
      const peak = input * Math.max(Math.abs(l[i]), Math.abs(r[i]));
      env = peak + (env - peak) * (peak > env ? up : down);
      const over = level(env) - thr;
      const g = input * out * (over > 0 ? db(slope * over) : 1);
      l[i] *= g;
      r[i] *= g;
    }
  });
};

const stutter: Run = ({ sr, l, r, step, phase }) => {
  const round = (q: Params) => Math.max(2 / sr, (n(q.sound) + n(q.silence)) / 1000);
  let ph = phase((q) => 1 / round(q));
  step((q, from, to) => {
    const inc = 1 / (round(q) * sr);
    const sound = Math.max(1 / sr, n(q.sound) / 1000) / round(q);
    // The edges take an eighth of the sound (at least a sample).
    const edge = Math.max(inc, sound / 8);
    const mix = unit(q.mix);
    for (let i = from; i < to; i++) {
      for (let ch = 0; ch < 2; ch++) {
        const p = (ph + (ch && q.space === true ? 0.5 : 0)) % 1;
        const g = p >= sound ? 0 : Math.min(1, p / edge, (sound - p) / edge);
        const b = ch ? r : l;
        b[i] *= 1 - mix + mix * g;
      }
      ph = (ph + inc) % 1;
    }
  });
};

/** The wave of ExpressFX Amplitude Modulation, as its presets draw it. */
const AM_WAVE = [0, -50, 125, -12, 188, -3, 250, 0, 313, -3, 375, -12, 625, -88, 688, -97, 750, -100, 813, -97, 875, -88, 1000, -50];
const amTable = Float64Array.from({ length: 1002 }, (_, i) => -graphAt(AM_WAVE, i % 1000) / 100);
const expressAm: Run = ({ sr, l, r, step, phase }) => {
  let ph = phase((q) => n(q.rate));
  step((q, from, to) => {
    const inc = n(q.rate) / sr;
    const mix = unit(q.mix);
    // The wave's bottom lies at 1 − depth, its top at the sound itself.
    const bottom = Math.max(0, 1 - unit(q.depth));
    const log = bottom > 0 ? Math.log(bottom) : 0;
    for (let i = from; i < to; i++) {
      const pos = ph * 1000;
      const j = Math.floor(pos);
      const v = amTable[j] + (amTable[j + 1] - amTable[j]) * (pos - j);
      const g = 1 - mix + mix * (bottom > 0 ? Math.exp(log * v) : v < 1e-9 ? 1 : 0);
      l[i] *= g;
      r[i] *= g;
      ph = (ph + inc) % 1;
    }
  });
};

/** ExpressFX Reverb as settings of the Reverb. */
const roomSettings = (q: Params): Params => ({ mode: String(q.room), dry: -80, wet: -24, early: -16, style: '2', decay: 0.5 + 4.5 * unit(q.size), predelay: 200 * unit(q.liveliness), bassCut: true, bassFreq: 20, highCut: true, highFreq: 12000 });
const expressReverb: Run = ({ sr, l, r, step, first }) => {
  const [a, b] = [l.slice(), r.slice()];
  applyReverb((each) => step((q, from, to) => each(roomSettings(q), from, to)), sr, l, r, roomSettings(first));
  step((q, from, to) => { const mix = unit(q.mix); for (let i = from; i < to; i++) { l[i] = mix * l[i] + (1 - mix) * a[i]; r[i] = mix * r[i] + (1 - mix) * b[i]; } });
};

const studioGate: Run = (c) => {
  const { sr, l, r, step, first } = c;
  const ahead = Math.round((n(first.lookAhead) * sr) / 1000);
  const lines = [new Float32Array(ahead + 1), new Float32Array(ahead + 1)];
  const [side, high] = [new Filter(), new Filter()];
  let [env, held, g1, g2, at] = [0, 0, 1, 1, 0];
  step((q, from, to) => {
    const [input, output, thr, range] = [db(n(q.input)), db(n(q.output)), n(q.threshold), n(q.range)];
    const floor = range >= 90 ? 0 : db(-range);
    const [up, down] = [follow(n(q.attack), sr), follow(n(q.release), sr)];
    const hold = ([10, 50, 150][Math.max(0, HOLDS.findIndex(([v]) => v === q.hold))] * sr) / 1000;
    const listen = q.listen === true;
    const sf = sideFilter(q, sr, side);
    const hp = n(q.highPass) >= 1 ? high.pass(n(q.highPass), true, sr) : null;
    for (let i = from; i < to; i++) {
      let peak = 0;
      for (let ch = 0; ch < 2; ch++) {
        const b = ch ? r : l;
        const x = hp ? hp.run(b[i] * input, ch) : b[i] * input;
        const s = sf ? sf.run(x, ch) : x;
        b[i] = listen ? s : x;
        peak = Math.max(peak, Math.abs(s));
      }
      env = peak + (env - peak) * (peak > env ? up : down) + DUST - DUST;
      const dbNow = level(env);
      let target = 1;
      if (dbNow >= thr) held = hold;
      else if (held > 0) held--;
      else target = q.softKnee === true && dbNow > thr - 12 ? Math.max(floor, db((-range * (thr - dbNow)) / 12)) : floor;
      if (listen) target = 1;
      g1 = target + (g1 - target) * (target > g1 ? up : down);
      g2 = g1 + (g2 - g1) * (g1 > g2 ? up : down);
      for (let ch = 0; ch < 2; ch++) { const b = ch ? r : l; lines[ch][at] = b[i]; b[i] = lines[ch][(at + 1) % (ahead + 1)] * g2 * output; }
      at = (at + 1) % (ahead + 1);
    }
  });
  advance(c, ahead);
};

/** How much a band that holds `band` of a sound `whole` loud is turned down (its gain less 1), up to `most` dB. */
const hissCut = (band: number, whole: number, most: number): number => { const m = Math.min(1, 2 * Math.min(1, band / Math.max(1e-9, whole))); return db(-(2 - m) * m * most) - 1; };
const deesser: Run = ({ sr, l, r, step }) => {
  const f = new Filter();
  let [band, whole] = [0, 0];
  const [up, down] = [follow(1, sr), follow(60, sr)];
  step((q, from, to) => {
    f.band(n(q.frequency), (2 / Math.LN2) * Math.asinh(1 / (2 * n(q.q))), sr);
    const [input, output, most, listen] = [db(n(q.input)), db(n(q.output)), n(q.reduction), q.listen === true];
    for (let i = from; i < to; i++) {
      const [x, y] = [l[i] * input, r[i] * input];
      const [a, b] = [f.run(x, 0), f.run(y, 1)];
      const pb = Math.max(Math.abs(a), Math.abs(b));
      const pw = Math.max(Math.abs(x), Math.abs(y));
      band = pb + (band - pb) * (pb > band ? up : down) + DUST - DUST;
      whole = pw + (whole - pw) * (pw > whole ? up : down) + DUST - DUST;
      const cut = hissCut(band, whole, most);
      l[i] = output * (listen ? a : x + cut * a);
      r[i] = output * (listen ? b : y + cut * b);
    }
  });
};

const limiterAhead = (q: Params, sr: number): number => Math.round((n(q.attack) * sr) / 1000);
const limiter: Run = (c) => {
  const { sr, l, r, step, first } = c;
  const ahead = limiterAhead(first, sr);
  const room = ahead + 1;
  const lines = [new Float32Array(room), new Float32Array(room)];
  // The least gain the sound in the line asks for.
  const least = new Least(room);
  const [cut, side] = [new Filter(), new Filter()];
  let [gain, power, working, at] = [1, 0, 0, 0];
  const rms = follow(10, sr);
  step((q, from, to) => {
    const [input, output, thr] = [db(n(q.input)), db(n(q.output)), db(n(q.threshold))];
    const ceiling = 0.99 * thr;
    const push = db(n(q.clipGain)) * (q.makeup === true ? 1 / thr : 1);
    const [shape, mix, adaptive, release] = [unit(q.shape), unit(q.peakRms), unit(q.adaptive), n(q.release)];
    const fc = n(q.lowCut) >= 1 ? cut.pass(n(q.lowCut), true, sr) : null;
    const fs = n(q.sideLowCut) >= 1 ? side.pass(n(q.sideLowCut), true, sr) : null;
    for (let i = from; i < to; i++) {
      let [peak, p] = [0, 0];
      for (let ch = 0; ch < 2; ch++) {
        const b = ch ? r : l;
        const x = fc ? fc.run(b[i] * input, ch) : b[i] * input;
        b[i] = x;
        const s = fs ? fs.run(x, ch) : x;
        peak = Math.max(peak, Math.abs(s));
        p += (s * s) / 2;
      }
      power = p + (power - p) * rms + DUST - DUST;
      const now = peak * (1 - mix) + Math.sqrt(power) * Math.SQRT2 * mix;
      const target = least.next(i, now > ceiling ? ceiling / now : 1);
      if (target < gain) gain = target; else gain = target + (gain - target) * follow(release * (1 + 3 * adaptive * (working / sr)), sr);
      // How long it has been at work, a second at most: what Adaptive release goes by. Forgotten four times as fast.
      working = gain < 0.9 ? Math.min(sr, working + 1) : Math.max(0, working - 4);
      for (let ch = 0; ch < 2; ch++) {
        const b = ch ? r : l;
        lines[ch][at] = b[i];
        const v = Math.max(-1, Math.min(1, lines[ch][(at + 1) % room] * gain * push));
        b[i] = ((v - (v * v * v) / 3) * 1.5 * (1 - shape) + v * shape) * output;
      }
      at = (at + 1) % room;
    }
  });
  advance(c, ahead);
};

const tremolo: Run = ({ sr, l, r, step, phase }) => {
  const s = [0, 0];
  let ph = phase((q) => n(q.rate));
  step((q, from, to) => {
    const [gain, depth, offset] = [db(n(q.input) + n(q.output)), unit(q.depth), 0.5 * unit(q.phase)];
    const kappa = 1 - 1 / (0.49 * unit(q.shape) + 0.5);
    const inc = n(q.rate) / sr;
    const soften = 1 - Math.exp((-TAU * Math.min(n(q.rate) * 50, sr / 4)) / sr);
    for (let i = from; i < to; i++) {
      for (let ch = 0; ch < 2; ch++) {
        s[ch] += (Math.sin(TAU * (ph + (ch ? offset : 0))) - s[ch]) * soften;
        const a = Math.abs(s[ch]);
        const g = soft((0.87 * Math.sign(s[ch]) * a) / Math.max(1e-9, (a - 1) * kappa + a));
        const b = ch ? r : l;
        b[i] *= gain * (1 - depth + depth * g);
      }
      ph = (ph + inc) % 1;
    }
  });
};

/** The current of a tube at a grid voltage: none below 0, all of it past 1. */
const plate = (v: number): number => { const x = Math.max(0, Math.min(1, v)); const c = x * x * x; return c * (2 - c); };
const REST = 0.5;
const tube: Run = ({ sr, l, r, step }) => {
  const [pre, post] = [new Filter(), new Filter()];
  const m = new Float64Array(8);
  const last = [0, 0];
  step((q, from, to) => {
    pre.shelf(80, -6 * n(q.preEq), false, sr);
    post.shelf(350, 6 * n(q.postEq), true, sr);
    const [input, output, drive] = [db(n(q.input)), db(n(q.output)), db(n(q.drive))];
    const stages = q.stages === '2' ? 2 : 1;
    const straight = q.class === 'ab' ? 0.18 : 0;
    const over = q.oversample === true;
    const rate = over ? 2 * sr : sr;
    const [cathode, coupling] = [1 - Math.exp((-TAU * 20) / rate), 1 - Math.exp((-TAU * 10) / rate)];
    const curve = (v: number) => plate(v) * (1 - straight) + Math.max(0, Math.min(1, v)) * straight;
    const slope = 3 * REST * REST * (2 - 2 * REST ** 3) * (1 - straight) + straight;
    const run = (x: number, ch: number) => {
      let y = x;
      for (let s = 0; s < stages; s++) {
        const o = ch * 4 + s * 2;
        const v = (curve(REST + 0.5 * (y * (s ? 1 : drive) - m[o])) - curve(REST)) / (0.5 * slope);
        m[o] += (v * 0.05 - m[o]) * cathode;
        m[o + 1] += (v - m[o + 1]) * coupling;
        y = v - m[o + 1];
      }
      return y;
    };
    for (let i = from; i < to; i++) {
      for (let ch = 0; ch < 2; ch++) {
        const b = ch ? r : l;
        const v = pre.run(b[i] * input, ch);
        const y = over ? (run((last[ch] + v) / 2, ch) + run(v, ch)) / 2 : run(v, ch);
        last[ch] = v;
        b[i] = post.run(y, ch) * output;
      }
    }
  });
};

const vocal: Run = ({ sr, l, r, step }) => {
  const [high, hiss, lows, highs] = [new Filter(), new Filter(), new Filter(), new Filter()];
  let [env, open, band, whole, comp] = [0, 1, 0, 0, 0];
  const [fast, gateDown, bandDown] = [follow(1, sr), follow(100, sr), follow(60, sr)];
  step((q, from, to) => {
    const [input, output, amount, most] = [db(n(q.input)), db(n(q.output)), n(q.compression), n(q.deesser)];
    high.pass(n(q.highPass), true, sr);
    hiss.band(n(q.deessFreq), 1.5, sr);
    lows.shelf(1000, -3 * n(q.tone), false, sr);
    highs.shelf(1000, 3 * n(q.tone), true, sr);
    const gateAt = n(q.gate) <= -90 ? 0 : db(n(q.gate));
    const thr = db(-amount / 2);
    const makeup = q.makeup === true ? db((amount / 2) * 0.75 * 0.7) : 1;
    const [up, down] = [follow(n(q.attack), sr), follow(80 * (1 + n(q.adaptive) / 2), sr)];
    for (let i = from; i < to; i++) {
      const [x, y] = [high.run(l[i] * input, 0), high.run(r[i] * input, 1)];
      const [a, b] = [hiss.run(x, 0), hiss.run(y, 1)];
      const peak = Math.max(Math.abs(x), Math.abs(y));
      const pb = Math.max(Math.abs(a), Math.abs(b));
      env = peak + (env - peak) * (peak > env ? fast : gateDown) + DUST - DUST;
      const target = env >= gateAt ? 1 : 0.0630957;
      open = target + (open - target) * (target > open ? fast : gateDown);
      band = pb + (band - pb) * (pb > band ? fast : bandDown) + DUST - DUST;
      whole = peak + (whole - peak) * (peak > whole ? fast : bandDown) + DUST - DUST;
      const cut = hissCut(band, whole, most);
      const lv = peak * open;
      comp = lv + (comp - lv) * (lv > comp ? up : down) + DUST - DUST;
      // 4:1 above the threshold.
      const g = open * makeup * output * (amount > 0 && comp > thr ? (comp / thr) ** -0.75 : 1);
      l[i] = highs.run(lows.run((x + cut * a) * g, 0), 0);
      r[i] = highs.run(lows.run((y + cut * b) * g, 1), 1);
    }
  });
};

const studioCompressor: Run = ({ sr, l, r, step }) => {
  const side = new Filter();
  const env = [0, 0, 0];
  let gain = 1;
  step((q, from, to) => {
    const [input, output, thr, mix] = [unit(q.input), db(n(q.output)), n(q.threshold), unit(q.mix)];
    const slope = 1 / Math.max(1, n(q.ratio)) - 1;
    const makeup = q.makeup === true ? db((thr * slope) / 2) : 1;
    const up = follow(n(q.attack), sr);
    const spread = 1 + n(q.adaptive);
    const down = [n(q.release) / spread, n(q.release), n(q.release) * spread].map((v) => follow(v, sr));
    const sf = sideFilter(q, sr, side);
    const listen = q.listen === true;
    for (let i = from; i < to; i++) {
      const [x, y] = [l[i] * input, r[i] * input];
      const [a, b] = sf ? [sf.run(x, 0), sf.run(y, 1)] : [x, y];
      // It reads the sound after its own gain, as the classic designs do.
      const seen = Math.max(Math.abs(a), Math.abs(b)) * gain;
      for (let k = 0; k < 3; k++) env[k] = seen + (env[k] - seen) * (seen > env[k] ? up : down[k]) + DUST - DUST;
      gain = Math.min(1, db(kneeCut(level(Math.max(env[0], env[1], env[2])) - thr, slope)));
      if (listen) { l[i] = a; r[i] = b; continue; }
      for (let ch = 0; ch < 2; ch++) {
        const v = ch ? y : x;
        let o = mix * v * gain * makeup + (1 - mix) * v;
        if (q.softClip === true) { const t = Math.max(-1, Math.min(1, o)); o = 1.5 * (t - (t * t * t) / 3) * 0.98855; }
        (ch ? r : l)[i] = o * output;
      }
    }
  });
};

/** An oscillator with a straighter middle than a sine. */
const swing = (phase: number): number => { const s = Math.sin(TAU * phase); return 0.33 * s ** 7 + 0.67 * s; };
const phaserFx: Run = ({ sr, start, l, r, step, phase, first }) => {
  const stages = Number(first.stages) || 4;
  const z = new Float64Array(2 * 2 * stages);
  const f = new Float64Array(6);
  const last = [0, 0];
  const a = [0, 0];
  const [lp1, lp2, dc] = [onePole(5000, sr), onePole(50, sr), onePole(20, sr)];
  let ph = phase((q) => n(q.rate));
  step((q, from, to) => {
    const [input, output, depth, offset, feedback, middle, mix] = [unit(q.input), unit(q.output), unit(q.depth), 0.5 * unit(q.phase), unit(q.feedback), n(q.center), unit(q.mix)];
    const inc = n(q.rate) / sr;
    for (let i = from; i < to; i++) {
      for (let ch = 0; ch < 2; ch++) {
        // The sweep moves on every 16 samples of the project's grid.
        if (i === 0 || (start + i) % 16 === 0) {
          const v = swing(ph + (ch ? offset : 0));
          const e = 1 + 10 * depth * Math.abs(v);
          const t = Math.tan((Math.PI * Math.max(0.1, Math.min(sr * 0.49, v >= 0 ? middle * e : middle / e))) / sr);
          a[ch] = (t - 1) / (t + 1);
        }
        const b = ch ? r : l;
        const dry = b[i] * input;
        const o = ch * 3;
        f[o] += (last[ch] - f[o]) * lp1;
        f[o + 1] += (f[o] - f[o + 1]) * lp2 + DUST - DUST;
        let u = soft((feedback * (f[o] - f[o + 1]) + 0.25 * dry) / 2);
        for (let s = 0; s < stages; s++) {
          const k = ch * 2 * stages + s * 2;
          const y = a[ch] * u + z[k] - a[ch] * z[k + 1] + DUST - DUST;
          z[k] = u;
          z[k + 1] = y;
          u = y;
        }
        last[ch] = u;
        f[o + 2] += (u - f[o + 2]) * dc;
        b[i] = (mix * 4 * (u - f[o + 2]) + (1 - mix) * dry) * output;
      }
      ph = (ph + inc) % 1;
    }
  });
};

/** Each mode's middle delay and swing in milliseconds. */
const VOICE_MS: Record<string, [number, number]> = { chorus: [7, 5], flanger: [0.5, 4], ensemble: [10, 8] };
const chorusFlanger: Run = ({ sr, l, r, step, phase }) => {
  const lines = Array.from({ length: 6 }, () => new Tape(Math.ceil(0.02 * sr)));
  const d = new Float64Array(6);
  const low = [0, 0];
  const glide = onePole(30, sr);
  let ph = phase((q) => n(q.rate));
  step((q, from, to) => {
    const [base, width] = VOICE_MS[String(q.mode)] ?? VOICE_MS.chorus;
    const [input, output, depth, offset, feedback, mix] = [unit(q.input), unit(q.output), unit(q.depth), 0.5 * unit(q.phase), unit(q.feedback), unit(q.mix)];
    const cut = onePole(n(q.lowCut), sr);
    const [wetGain, dryGain] = [Math.sin((mix * Math.PI) / 2), Math.cos((mix * Math.PI) / 2)];
    const inc = n(q.rate) / sr;
    for (let i = from; i < to; i++) {
      for (let ch = 0; ch < 2; ch++) {
        const b = ch ? r : l;
        const dry = b[i] * input;
        let sum = 0;
        for (let k = 0; k < 3; k++) {
          const o = ch * 3 + k;
          const v = (swing(ph + k / 3 + (ch ? offset : 0)) + 1) / 2;
          const target = Math.max(1, (((v / (v - 2.0303 * (v - 1))) * depth * width + base) * sr) / 1000);
          // The first sample starts where the voice is.
          d[o] = d[o] ? d[o] + (target - d[o]) * glide : target;
          const late = lines[o].read(d[o]);
          lines[o].write(rounded(dry + Math.min(LOOP_LIMIT, feedback) * late));
          sum += late;
        }
        low[ch] += (sum / 3 - low[ch]) * cut + DUST - DUST;
        b[i] = (wetGain * (sum / 3 - low[ch]) + dryGain * dry) * output;
      }
      ph = (ph + inc) % 1;
    }
  });
};

/** The diffusers' and the two loops' lengths at 29.8 kHz: the published plate's proportions. */
const DIFFUSE = [142, 107, 379, 277];
const TANK = [672, 4453, 1800, 3720, 908, 4217, 2656, 3163];
const ROOM: Record<string, number> = { plate: 1, room: 0.6, hall: 1.6, vintage: 1.2 };
const roomScale = (q: Params): number => (ROOM[String(q.mode)] ?? 1) * (0.3 + 1.2 * unit(q.size));
const diffuse = (line: Tape, x: number, g: number, d: number): number => { const late = line.read(d); const v = x - g * late; line.write(v); return late + g * v; };
const studioReverb: Run = ({ sr, l, r, step, phase }) => {
  const most = (sr / 29800) * 1.6 * 1.5;
  const pre = new Tape(Math.ceil(0.26 * sr));
  const diffusers = DIFFUSE.map((v) => new Tape(Math.ceil(v * most) + 8));
  const tank = TANK.map((v) => new Tape(Math.ceil(v * most) + 100));
  let [low, damp0, damp1] = [0, 0, 0];
  let ph = phase(() => 1);
  step((q, from, to) => {
    const s = (sr / 29800) * roomScale(q);
    const [input, output, mix] = [unit(q.input), unit(q.output), unit(q.mix)];
    const decay = 0.2 + 0.78 * unit(q.time);
    const u = Math.max(0.0001, Math.min(0.99999, 1 - unit(q.damping)));
    const damp = onePole((20000 * u) / (u - 1.2222 * (u - 1)) + 500, sr);
    const g1 = 0.75 * n(q.diffusion);
    const g2 = 0.625 * n(q.diffusion);
    const width = 16 * unit(q.modulation) * s;
    const gap = Math.max(1, (n(q.predelay) * sr) / 1000);
    const cut = onePole(n(q.lowCut), sr);
    const t = (k: number, f: number) => tank[k].read(TANK[k] * s * f);
    for (let i = from; i < to; i++) {
      pre.write(((l[i] + r[i]) / 2) * input);
      let v = pre.read(gap);
      low += (v - low) * cut + DUST - DUST;
      v -= low;
      for (let k = 0; k < 4; k++) v = diffuse(diffusers[k], v, k < 2 ? g1 : g2, DIFFUSE[k] * s);
      const wobble = Math.sin(TAU * ph) * width;
      ph = (ph + 1 / sr) % 1;
      for (let side = 0; side < 2; side++) {
        const b = 4 * side;
        tank[b + 1].write(diffuse(tank[b], v + decay * t(side ? 3 : 7, 1), -0.7, TANK[b] * s + wobble));
        const x = t(b + 1, 1);
        const held = side ? (damp1 += (x - damp1) * damp + DUST - DUST) : (damp0 += (x - damp0) * damp + DUST - DUST);
        tank[b + 3].write(diffuse(tank[b + 2], held * decay, 0.5, TANK[b + 2] * s));
      }
      const left = 0.6 * (t(5, 0.06) + t(5, 0.68) - t(6, 0.48) + t(7, 0.47) - t(1, 0.47) - t(2, 0.04) - t(3, 0.27));
      const right = 0.6 * (t(1, 0.08) + t(1, 0.61) - t(2, 0.66) + t(3, 0.89) - t(5, 0.47) - t(6, 0.07) - t(7, 0.08));
      l[i] = (mix * left + (1 - mix) * l[i] * input) * output;
      r[i] = (mix * right + (1 - mix) * r[i] * input) * output;
    }
  });
};

const stereoDelay: Run = ({ sr, start, l, r, step, phase }) => {
  const lines = [new Tape(Math.ceil(4.2 * sr)), new Tape(Math.ceil(4.2 * sr))];
  const st = [new Float64Array(4), new Float64Array(4)];
  const glide = onePole(5, sr);
  let ph = phase(() => 0.7);
  step((q, from, to) => {
    const [input, output, mix, feedback] = [unit(q.input), unit(q.output), unit(q.mix), Math.min(LOOP_LIMIT, unit(q.feedback))];
    const mode = q.mode === 'bucket' ? 2 : q.mode === 'analog' ? 1 : 0;
    const times = [n(q.left), n(q.right)].map((v) => Math.max(1, Math.min(4.1 * sr, (v * sr) / 1000)));
    const damp = onePole(18000 * 0.0556 ** unit(q.damping), sr);
    const cut = onePole(n(q.lowCut), sr);
    const band = onePole(mode === 2 ? 12000 / Math.max(1, n(q.stages)) : 9000, sr);
    const squeeze = 1 + n(q.compander) / 5;
    const noise = mode === 2 ? dbShare(n(q.noise), -100) : 0;
    const drift = mode === 2 ? 0.01 * unit(q.drift) : 0;
    for (let i = from; i < to; i++) {
      const wobble = 1 + drift * Math.sin(TAU * ph);
      ph = (ph + 0.7 / sr) % 1;
      for (let ch = 0; ch < 2; ch++) {
        const b = ch ? r : l;
        const s = st[ch];
        s[0] = s[0] ? s[0] + (times[ch] - s[0]) * glide : times[ch];
        const dry = b[i] * input;
        let echo = lines[ch].read(s[0] * wobble);
        if (mode) { s[3] += (echo - s[3]) * band + DUST - DUST; echo = s[3]; }
        // What was squeezed going in opens out, pushing the line's noise down.
        if (mode === 2) echo = Math.sign(echo) * Math.min(1, Math.abs(echo)) ** squeeze;
        s[1] += (echo - s[1]) * damp + DUST - DUST;
        s[2] += (s[1] - s[2]) * cut + DUST - DUST;
        let into = dry + feedback * (s[1] - s[2]);
        if (mode) into = rounded(into);
        if (mode === 2) into = Math.sign(into) * Math.min(1, Math.abs(into)) ** (1 / squeeze) + noise * (noiseAt(start + i, 16 + ch) - 0.5);
        lines[ch].write(into);
        b[i] = (mix * echo + (1 - mix) * dry) * output;
      }
    }
  });
};

// ExpressFX Audio Restoration.

const FRAME = 2048;
const HOP = FRAME / 4;
/** The noise in a band is the least it held in the last stretches of windows. */
const STRETCH = 16;
const STRETCHES = 8;
/** Steady noise's smoothed level moves up to about this many times its least. */
const NOISE_OVER = 6;
const clickSpan = (sr: number): number => Math.max(2, Math.floor(0.002 * sr));
/** Clicks of up to 2 ms mended: where the sound bends far more than it usually does and settles at once. */
function mend(b: Float32Array, sr: number, amountAt: (i: number) => number): void {
  const span = clickSpan(sr);
  const fade = 1 - 1 / (0.05 * sr);
  const bend = (i: number) => (i < 2 || i >= b.length ? 0 : Math.abs(b[i] - 2 * b[i - 1] + b[i - 2]));
  const half = Math.max(1, Math.floor(span / 2));
  let usual = 0;
  for (let i = 0; i < b.length; i++) {
    const bar = 10 ** ((22 - amountAt(i)) / 18);
    const c = bend(i);
    // How much the sound bends from 1.5 to 2 ms later: as before for a click, not for a note that starts.
    let later = 0;
    if (usual > 0 && c > bar * usual * 4) {
      for (let k = 0; k < half; k++) later += bend(i + span - k);
      if (later / half < bar * usual) {
        const from = Math.max(0, i - span - 2);
        const to = Math.min(b.length - 1, i + span);
        for (let j = from + 1; j < to; j++) b[j] = b[from] + ((b[to] - b[from]) * (j - from)) / (to - from);
        i = to;
        continue;
      }
    }
    usual = c + (usual - c) * fade;
  }
}
const restoration: Run = ({ sr, start, l, r, step }) => {
  const frames = l.length;
  // The settings at each hop of the project's sample grid.
  const at: Params[] = [];
  step((q, from, to) => { for (let h = Math.ceil(from / HOP); h * HOP < to; h++) at[h] = q; });
  const set = (i: number): Params => at[Math.max(0, Math.min(at.length - 1, Math.floor(i / HOP)))];
  mend(l, sr, (i) => n(set(i).clicks));
  mend(r, sr, (i) => n(set(i).clicks));
  const win = new Float64Array(FRAME);
  for (let i = 0; i < FRAME; i++) win[i] = Math.sqrt(0.5 - 0.5 * Math.cos((TAU * i) / FRAME));
  const [inL, inR] = [l.slice(), r.slice()];
  l.fill(0);
  r.fill(0);
  const bins = FRAME / 2 + 1;
  const side = () => ({ level: new Float64Array(bins), least: new Float64Array(bins).fill(Infinity), past: Array.from({ length: STRETCHES }, () => new Float64Array(bins).fill(Infinity)), gain: new Float64Array(bins).fill(1) });
  const sides = [side(), side()];
  const re = new Float64Array(FRAME);
  const im = new Float64Array(FRAME);
  let [windows, stretch, seen] = [0, 0, 0];
  const first = Math.floor((start - FRAME) / HOP) * HOP - start + HOP;
  for (let a = first; a < frames; a += HOP) {
    const q = set(a + FRAME / 2);
    const reduce = n(q.reduction);
    const least = reduce >= 100 ? 0 : db(-reduce);
    const floor = n(q.floor) <= -96 ? 0 : ((0.25 * db(n(q.floor)) * FRAME) / 4) ** 2;
    const from = Math.floor((n(q.above) / sr) * FRAME);
    const [attack, release] = [(100 - n(q.attack)) / 100, (100 - n(q.release)) / 100];
    const whole = a >= 0;
    for (let ch = 0; ch < 2; ch++) {
      const s = sides[ch];
      const [input, out] = ch ? [inR, r] : [inL, l];
      for (let i = 0; i < FRAME; i++) { const j = a + i; re[i] = j >= 0 && j < frames ? input[j] * win[i] : 0; im[i] = 0; }
      fft(re, im, -1);
      for (let k = 0; k < bins; k++) {
        const power = re[k] * re[k] + im[k] * im[k];
        s.level[k] = s.level[k] === 0 ? power : 0.8 * s.level[k] + 0.2 * power;
        // The first windows, partly before the sound, say nothing of its noise.
        if (whole && seen >= FRAME / HOP) s.least[k] = Math.min(s.least[k], s.level[k]);
        let noise = s.least[k];
        for (const p of s.past) if (p[k] < noise) noise = p[k];
        const target = k < from || reduce <= 0 || (noise === Infinity && power > floor) ? 1 : power <= floor ? least : Math.max(least, Math.sqrt(Math.max(0, 1 - (NOISE_OVER * noise) / Math.max(1e-20, s.level[k]))));
        s.gain[k] = target + (s.gain[k] - target) * (target < s.gain[k] ? attack : release);
        const g = s.gain[k];
        re[k] *= g;
        im[k] *= g;
        if (k > 0 && k < FRAME / 2) { re[FRAME - k] *= g; im[FRAME - k] *= g; }
      }
      fft(re, im, 1);
      for (let i = Math.max(0, -a); i < FRAME && a + i < frames; i++) out[a + i] += (re[i] / FRAME) * win[i] * 0.5;
    }
    if (whole) seen++;
    if (++windows === STRETCH) {
      windows = 0;
      for (const s of sides) { s.past[stretch].set(s.least); s.least.fill(Infinity); }
      stretch = (stretch + 1) % STRETCHES;
    }
  }
};

// The drawn equalizers: one linear-phase filter each (`audioFx025.ts` runs it).

/** The gain (dB) Graphic EQ or ExpressFX Graphic EQ asks for at `hz`, the output gain apart. */
export function graphicTarget(kind: string, q: Params, hz: number): number {
  const x = Math.log2(Math.max(1, hz));
  if (kind === 'graphic-eq') {
    const c = q.curve as number[];
    return graphAt(c.map((v, i) => (i % 2 ? v : Math.log2(v))), x);
  }
  return graphAt(EXPRESS_BANDS.flatMap((f, i) => [Math.log2(f), n(q[`b${i + 1}`])]), x);
}
export const isGraphicEq = (kind: string): boolean => kind === 'graphic-eq' || kind === 'express-graphic-eq';

const RUNS: Partial<Record<AudioKind026, Run>> = {
  'noise-gate': gate, 'express-noise-gate': gate, dither, 'resonant-filter': resonant, 'flange-wah-wah': flange, 'paragraphic-eq': paragraphic, 'multi-tap-delay': multiTap, 'multi-band-dynamics': multiBand,
  'graphic-dynamics': graphicDynamics, 'wave-hammer': waveHammer, 'express-eq': expressEq, 'express-dynamics': expressDynamics, 'express-stutter': stutter, 'express-amplitude-modulation': expressAm, 'express-reverb': expressReverb,
  'express-audio-restoration': restoration, 'studio-gate': studioGate, deesser, 'studio-limiter': limiter, 'tremolo-pan': tremolo, 'tube-stage': tube, 'vocal-strip': vocal, 'studio-compressor': studioCompressor,
  phaser: phaserFx, 'chorus-flanger': chorusFlanger, 'studio-reverb': studioReverb, 'stereo-delay': stereoDelay,
};
export const run026 = (kind: AudioKind026, c: Call026): void => RUNS[kind]?.(c);

/** A follower's time (ms, a tenth left) as seconds of history: to −60 dB, where a gain's error no longer shows. */
const settle = (ms: number): number => (3 * ms) / 1000 + 0.05;
/** The same for a time constant. */
const settleTau = (ms: number): number => (7 * ms) / 1000 + 0.05;

/** Seconds of earlier sound an effect needs with settings `q`. */
export function history026(kind: AudioKind026, q: Params): number {
  switch (kind) {
    case 'noise-gate': case 'express-noise-gate': return settle(n(q.release)) + n(q.release) / 1000 + n(q.attack) / 1000;
    case 'dither': return 0.01;
    case 'resonant-filter': return 0.05 + (0.5 * unit(q.resonance)) / Math.max(0.02, n(q.frequency) / 1000);
    case 'flange-wah-wah': return 0.1;
    case 'paragraphic-eq': case 'express-eq': return 0.5;
    case 'multi-tap-delay': {
      const longest = Math.max(...Array.from({ length: Math.round(n(q.taps)) }, (_, k) => n(q[`t${k + 1}delay`]))) / 1000;
      const { taps, feedback } = tapsOf(q, 48000);
      return loopHistory(feedback * taps.reduce((s, t) => s + Math.abs((t.left + t.right) / 2), 0), longest) + 0.1;
    }
    case 'multi-band-dynamics': return 0.2 + Math.max(...[1, 2, 3, 4].map((b) => (q[`b${b}bypass`] === true ? 0 : settle(Math.max(n(q[`b${b}attack`]), n(q[`b${b}release`]))))));
    case 'graphic-dynamics': case 'express-dynamics': return settle(Math.max(n(q.attack), n(q.release)));
    case 'wave-hammer': return 0.05 + settle(Math.max(n(q.attack), n(q.release), n(q.maxRelease)));
    case 'express-stutter': case 'express-amplitude-modulation': return 0;
    case 'express-reverb': return reverbHistory(roomSettings(q));
    case 'express-audio-restoration': return 3;
    case 'studio-gate': return 0.2 + settleTau(Math.max(n(q.attack), n(q.release)) * 2);
    case 'deesser': return 0.5;
    case 'studio-limiter': return 0.3 + settleTau(n(q.release) * (1 + 3 * unit(q.adaptive))) + (unit(q.adaptive) > 0 ? 1 : 0);
    case 'tremolo-pan': return 0.05;
    case 'tube-stage': return 0.5;
    case 'vocal-strip': return 0.3 + settleTau(80 * (1 + n(q.adaptive) / 2));
    case 'studio-compressor': return 0.2 + settleTau(Math.max(n(q.attack), n(q.release) * (1 + n(q.adaptive))));
    // The stages ring longest where the sweep is lowest; a strong feedback keeps them ringing.
    case 'phaser': return 0.3 + 2 * unit(q.feedback);
    case 'chorus-flanger': return loopHistory(Math.min(LOOP_LIMIT, unit(q.feedback)), 0.02) + 0.3;
    // Each loop is a little under three quarters of a second at 29.8 kHz and passes the decay four times.
    case 'studio-reverb': return loopHistory((0.2 + 0.78 * unit(q.time)) ** 4, 0.725 * roomScale(q)) + n(q.predelay) / 1000 + 0.1;
    case 'stereo-delay': return loopHistory(Math.min(LOOP_LIMIT, unit(q.feedback)), Math.max(n(q.left), n(q.right)) / 1000) + 0.3;
    default: return 0;
  }
}

/** Samples after a moment an effect needs for it (its look-ahead, or the rest of a block). */
export function ahead026(kind: string, q: Params, sr: number): number {
  switch (kind) {
    case 'noise-gate': case 'express-noise-gate': return Math.round(sr / 1000);
    case 'graphic-dynamics': return dynamicsBlock(sr);
    case 'wave-hammer': return hammerAhead(q, sr);
    case 'studio-gate': return Math.round((n(q.lookAhead) * sr) / 1000);
    case 'studio-limiter': return limiterAhead(q, sr);
    case 'express-audio-restoration': return FRAME + 2 * clickSpan(sr);
    default: return 0;
  }
}

/** Parameters that decide whether an effect changes anything, and the values at which it does not. */
export const NEUTRAL_026: Partial<Record<AudioKind026, { ids: string[]; at: (q: Params) => boolean }>> = {
  'noise-gate': { ids: ['threshold'], at: (q) => n(q.threshold) <= -80 },
  'express-noise-gate': { ids: ['threshold'], at: (q) => n(q.threshold) <= -80 },
  'resonant-filter': { ids: ['mix'], at: (q) => q.mix === 0 },
  'flange-wah-wah': { ids: ['dry', 'wet'], at: (q) => q.dry === 0 && n(q.wet) <= -80 },
  'paragraphic-eq': { ids: ['dry', 'wet', ...[1, 2, 3, 4].map((b) => `b${b}gain`), 'lowOn', 'lowGain', 'highOn', 'highGain'], at: (q) => n(q.dry) <= -25 && q.wet === 0 && [1, 2, 3, 4].every((b) => q[`b${b}gain`] === 0) && (q.lowOn !== true || q.lowGain === 0) && (q.highOn !== true || q.highGain === 0) },
  'multi-band-dynamics': { ids: ['output', ...[1, 2, 3, 4].flatMap((b) => ['bypass', 'solo', 'ratio', 'gain'].map((id) => `b${b}${id}`))], at: (q) => q.output === 0 && [1, 2, 3, 4].every((b) => q[`b${b}bypass`] === true || (q[`b${b}solo`] !== true && q[`b${b}ratio`] === 1 && q[`b${b}gain`] === 0)) },
  'graphic-eq': { ids: ['output', 'curve'], at: (q) => q.output === 0 && (q.curve as number[]).every((v, i) => i % 2 === 0 || v === 0) },
  'express-graphic-eq': { ids: ['output', ...EXPRESS_BANDS.map((_, i) => `b${i + 1}`)], at: (q) => q.output === 0 && EXPRESS_BANDS.every((_, i) => q[`b${i + 1}`] === 0) },
  'express-eq': { ids: ['bass', 'mid', 'treble', 'mix'], at: (q) => q.mix === 0 || (q.bass === 0 && q.mid === 0 && q.treble === 0) },
  'express-dynamics': { ids: ['ratio'], at: (q) => q.ratio === 1 },
  'express-stutter': { ids: ['mix'], at: (q) => q.mix === 0 },
  'express-amplitude-modulation': { ids: ['mix', 'depth'], at: (q) => q.mix === 0 || q.depth === 0 },
  'express-reverb': { ids: ['mix'], at: (q) => q.mix === 0 },
  'tremolo-pan': { ids: ['input', 'output', 'depth'], at: (q) => q.depth === 0 && q.input === 0 && q.output === 0 },
};

// Time Stretch.

/**
 * The sound put together from pieces `window` long laid at half their length, each taken where it
 * best continues the one before; read `ratio` times as fast first (Pitch Shift with Preserve
 * duration: the sound as a tape would play it, brought back to its length).
 *
 * Measured on the owner's VEGAS render of THE EPICNESS OF FLIPPY, where 249 short events repeat a
 * sound once as it is and once pitched in mode A19: each pitched one is the tape-speed sound for
 * exactly 25 ms (half the mode's window), then fades to a next piece over 25 ms, and no piece lies
 * more than a quarter of that from its even place. Which place within that VEGAS takes is not known.
 */
export interface StretchStage { kind: 'stretch'; factor: number; window: number; hop: number; search: number; ratio: number }
export function stretchStage(q: Params, windowMs: number, sr: number): StretchStage | null {
  const factor = n(q.length) / 100;
  return factor === 1 ? null : stretchBy(factor, windowMs, sr);
}
export function stretchBy(factor: number, windowMs: number, sr: number, ratio = 1): StretchStage {
  const hop = Math.max(8, Math.floor((windowMs * sr) / 2000));
  return { kind: 'stretch', factor, window: 2 * hop, hop, search: Math.floor(hop / 4), ratio };
}
/** Pieces before the first one heard, so that the joins have settled. */
const LEAD = 4;
const firstPiece = (st: StretchStage, a: number): number => Math.max(0, Math.floor(a / st.hop) - 1 - LEAD);
/** The input (samples from the unit's start) that output [a, b) is put together from. */
export const stretchReach = (st: StretchStage, a: number, b: number): [number, number] => [Math.floor((firstPiece(st, a) * st.hop) / st.factor) - st.search, Math.ceil((Math.floor(b / st.hop) * st.hop) / st.factor) + st.search + st.window + 1];
/** Output [a, b) from an input that starts at sample `from` of the unit. */
export function runStretch(st: StretchStage, inL: Float32Array, inR: Float32Array, from: number, a: number, b: number): [Float32Array, Float32Array] {
  const out: [Float32Array, Float32Array] = [new Float32Array(b - a), new Float32Array(b - a)];
  const { hop, window, search } = st;
  const len = inL.length;
  const mono = new Float32Array(len);
  for (let i = 0; i < len; i++) mono[i] = inL[i] + inR[i];
  const span = Math.min(hop, 512);
  const likeness = (s: number, t: number): number => {
    let [dot, e] = [0, 1e-9];
    for (let j = 0; j < span; j += 2) { const x = s + j >= 0 && s + j < len ? mono[s + j] : 0; const y = t + j >= 0 && t + j < len ? mono[t + j] : 0; dot += x * y; e += x * x; }
    return dot / Math.sqrt(e);
  };
  const k0 = firstPiece(st, a);
  let tail = NaN;
  for (let k = k0; k * hop < b; k++) {
    const nominal = Math.round((k * hop) / st.factor) - from;
    let best = nominal;
    if (!Number.isNaN(tail)) {
      let score = -Infinity;
      const coarse = Math.max(1, Math.floor(search / 64));
      // The nearest of equally good places: silence keeps its time.
      for (let d = 0; d <= search; d += coarse) for (const s of d ? [nominal - d, nominal + d] : [nominal]) { const v = likeness(s, tail); if (v > score + 1e-12) { score = v; best = s; } }
      const middle = best;
      for (let s = middle - coarse + 1; s < middle + coarse; s++) { const v = likeness(s, tail); if (v > score + 1e-12) { score = v; best = s; } }
    }
    const o = k * hop - a;
    for (let j = Math.max(0, -o); j < window && o + j < b - a; j++) {
      const i = best + j;
      if (i < 0 || i >= len) continue;
      // Straight fades that add up to one; the first piece of all starts at once.
      const g = j < hop ? (k === 0 ? 1 : (j + 0.5) / hop) : (window - j - 0.5) / hop;
      out[0][o + j] += inL[i] * g;
      out[1][o + j] += inR[i] * g;
    }
    tail = best + hop;
  }
  return out;
}
