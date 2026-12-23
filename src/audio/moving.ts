/**
 * Effects that move sound in time, with keyframes (0.3.4): Pitch Shift, Time Stretch, Vibrato and
 * Gapper/Snipper. `eventFx.ts` runs each as a stage of its own, and one whose settings stand still
 * is processed there as it always was. What is here is for settings that change:
 *
 * - **where the sound is read** follows the setting added up over time, so that a pitch, a length or
 *   a vibrato glides and nothing jumps;
 * - **pieces** (Preserve duration, Time Stretch) are each cut at the pitch and place of their own
 *   moment and joined to the one before by the same search as ever;
 * - **a switch or a choice** (Preserve duration, the stretch mode) goes from one way of processing to
 *   the other at its key, over 10 ms, both reading the same sound. After a change to a tape-like
 *   pitch, reading starts at the place that is due just then.
 *
 * Times are the unit's own samples; a setting is read at the unit's clock, like every other effect's.
 */

import { pitchFxCents, type AudioEffect } from '../core/audioEffects.ts';
import { graphAt } from '../core/audioFx025.ts';
import { dbShare } from '../core/delayFx.ts';
import { stretchWindow } from '../core/audioFx026Info.ts';
import { paramsAt, type Params } from '../core/params.ts';
import { interpolateArrays } from './mixer.ts';
import { tapeOf, type Tape } from './tape.ts';

type Sound = [Float32Array, Float32Array];

/** Pieces whose pitch or place in the sound changes: `place(j)` is where output sample j is due in the input, `ratio(j)` how much faster the piece there is read. */
export interface GlideStage { kind: 'glide'; hop: number; search: number; place: (j: number) => number; ratio: (j: number) => number; fastest: number }
/** One round of a Gapper/Snipper: where it starts in the result and in the sound, and its settings then. */
interface Round { out: number; from: number; piece: number; event: number; fade: number; cut: boolean }
export interface GapsStage { kind: 'gaps'; at: (j: number) => Round }
/** Ways of processing that take turns: each from sample `a` on, over `fade` samples from the one before. An empty list passes the sound on. */
export interface PartsStage<S> { kind: 'parts'; fade: number; parts: { a: number; stages: S[] }[] }

/** A value added up over the samples since `start`, at any sample, looked at every `step` samples. */
export function added(value: (j: number) => number, start = 0, step = 64): (j: number) => number {
  let sums = new Float64Array(256);
  let made = 1;
  return (j) => {
    const x = Math.max(0, j - start) / step;
    const k = Math.floor(x);
    if (k + 2 > sums.length) { const more = new Float64Array(Math.max(k + 2, sums.length * 2)); more.set(sums); sums = more; }
    while (made < k + 2) { sums[made] = sums[made - 1] + step * value(start + (made - 0.5) * step); made++; }
    return sums[k] + (sums[k + 1] - sums[k]) * (x - k);
  };
}

/** The settings of an effect at a unit's sample. */
const settings = (fx: AudioEffect, clock: number, tps: number) => (j: number): Params => paramsAt(fx.params as Params, fx.anim, Math.round((clock + j) * tps));

/** The most and the least a value has while the effect's keys are on their way (and at rest). */
function bounds(fx: AudioEffect, ids: readonly string[], value: (q: Params) => number): [number, number] {
  const times = [...new Set(ids.flatMap((id) => fx.anim?.[id]?.map((k) => k.time) ?? []))].sort((a, b) => a - b);
  let [lo, hi] = [Infinity, -Infinity];
  const look = (t: number) => { const v = value(paramsAt(fx.params as Params, fx.anim, t)); lo = Math.min(lo, v); hi = Math.max(hi, v); };
  if (!times.length) look(0);
  times.forEach((t, i) => { look(t); if (i + 1 < times.length) for (let k = 1; k < 16; k++) look(t + ((times[i + 1] - t) * k) / 16); });
  return [lo, hi];
}

/** The samples at which one of these choices changes, with its values from there on; the first is the unit's start. */
function turns(fx: AudioEffect, ids: readonly string[], clock: number, tps: number): { a: number; q: Params }[] {
  const at = settings(fx, clock, tps);
  const cuts = [0, ...new Set(ids.flatMap((id) => fx.anim?.[id]?.map((k) => Math.ceil(k.time / tps) - clock) ?? []).filter((x) => x > 0))].sort((a, b) => a - b);
  const out: { a: number; q: Params }[] = [];
  for (const a of cuts) { const q = at(a); const last = out[out.length - 1]?.q; if (!last || ids.some((id) => last[id] !== q[id])) out.push({ a, q }); }
  return out;
}

const speedOf = (cents: number): number => 2 ** (cents / 1200);

export const MOVING_PARAMS: Readonly<Record<string, readonly string[]>> = {
  'pitch-shift-fx': ['semitones', 'cents', 'preserve'], 'pitch-shift-2': ['semitones', 'cents', 'preserve', 'mode'],
  'time-stretch': ['length', 'mode'], 'express-time-stretch': ['length', 'mode'],
  vibrato: ['semitones', 'frequency', 'output', 'graph', 'blend'], 'gapper-snipper': ['effect', 'frequency', 'length', 'fade'],
};
/** Whether an effect that moves sound has keyframes on what moves it. */
export const isMoving = (fx: AudioEffect): boolean => !!fx.anim && !!MOVING_PARAMS[fx.kind]?.some((id) => fx.anim![id]?.length);

/** What `eventFx.ts` makes of its own stages for settings that stand still. */
export interface StillStages<S> { tape: (t: Tape) => S; preserve: (glide: (j: number) => number) => S; pieces: (g: GlideStage) => S; gaps: (g: GapsStage) => S; parts: (p: PartsStage<S>) => S }

/** The stages of an effect whose settings change (`isMoving`). `track`: where the track's stretches of sound begin, for its Track FX. */
export function movingStages<S>(fx: AudioEffect, sr: number, tps: number, clock: number, track: ArrayLike<number> | null, make: StillStages<S>): S[] {
  const at = settings(fx, clock, tps);
  const join = (list: { a: number; stages: S[] }[]): S[] => (list.length === 1 ? list[0].stages : [make.parts({ kind: 'parts', fade: Math.round(0.01 * sr), parts: list })]);
  if (fx.kind === 'vibrato') {
    const [, most] = bounds(fx, ['semitones', 'graph'], (q) => Number(q.semitones));
    // A cycle is a whole number of samples, as where nothing changes.
    const phase = added((j) => 1 / Math.max(1, Math.round(sr / Math.max(1e-6, Number(at(j).frequency)))));
    const speedAt = (j: number): number => {
      const q = at(j);
      const p = phase(j);
      return 2 ** ((Math.max(-100, Math.min(100, edged(q.graph as number[], (p - Math.floor(p)) * 1000, q.blend === true))) / 100) * (Number(q.semitones) / 12));
    };
    return [make.tape(tapeOf([0], null, { speedAt, gainAt: (j) => dbShare(Number(at(j).output), -80), fastest: 2 ** (most / 12), slowest: 2 ** (-most / 12), step: 8 }))];
  }
  if (fx.kind === 'gapper-snipper') return [make.gaps({ kind: 'gaps', at: rounds(at, sr) })];
  if (fx.kind === 'time-stretch' || fx.kind === 'express-time-stretch') {
    const place = added((j) => 100 / Math.max(1, Number(at(j).length)));
    return join(turns(fx, ['mode'], clock, tps).map(({ a, q }) => ({ a, stages: [make.pieces(glide(stretchWindow(q.mode), sr, place, () => 1, 1))] })));
  }
  // Pitch Shift.
  const cents = (j: number) => pitchFxCents(at(j));
  const [low, high] = bounds(fx, ['semitones', 'cents'], pitchFxCents);
  const [fastest, slowest] = [speedOf(Math.max(0, high)) * 1.01, speedOf(Math.min(0, low)) / 1.01];
  const ways = turns(fx, fx.kind === 'pitch-shift-2' ? ['preserve', 'mode'] : ['preserve'], clock, tps);
  return join(ways.map(({ a, q }) => {
    if (q.preserve !== true) {
      // Read like a tape, from the place due at `a`; on a track again from where each stretch of sound begins.
      const starts = track ? [a, ...Array.from(track).filter((x) => x > a)] : [a];
      if (track && a === 0) starts.shift();
      return { a, stages: [make.tape(tapeOf(track && a === 0 ? Array.from(track) : starts, null, { speedAt: (j) => speedOf(cents(j)), fastest, slowest }))] };
    }
    if (fx.kind === 'pitch-shift-2') return { a, stages: [make.pieces(glide(stretchWindow(String(q.mode)), sr, (j) => j, (j) => speedOf(cents(j)), fastest))] };
    return { a, stages: [make.preserve(cents)] };
  }));
}

/** Vibrato's graph with its edges blended, as `eventFx.ts`'s `varyStage` does. */
function edged(g: readonly number[], x: number, blend: boolean): number {
  if (!blend) return graphAt(g, x);
  const ends = (g[1] + g[g.length - 1]) / 2;
  if (x < 50) return ends + ((graphAt(g, 50) - ends) * x) / 50;
  if (x > 950) return graphAt(g, 950) + ((ends - graphAt(g, 950)) * (x - 950)) / 50;
  return graphAt(g, x);
}

/** Each round takes the settings of its first moment. */
function rounds(at: (j: number) => Params, sr: number): GapsStage['at'] {
  const list: Round[] = [];
  const make = (out: number, from: number): Round => {
    const q = at(out);
    const piece = Math.max(1, Math.round(sr / Math.max(1e-4, Number(q.frequency))));
    return { out, from, piece, event: Math.max(1, Math.round(Number(q.length) * sr)), fade: Math.min(0.5, Math.max(0, Number(q.fade) / 100)) * piece, cut: q.effect === 'snipper' };
  };
  return (j) => {
    if (!list.length) list.push(make(0, 0));
    let last = list[list.length - 1];
    const end = (r: Round) => r.out + r.piece + (r.cut ? 0 : r.event);
    while (end(last) <= j) { last = make(end(last), last.from + last.piece + (last.cut ? last.event : 0)); list.push(last); }
    let [lo, hi] = [0, list.length];
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (list[m].out <= j) lo = m; else hi = m; }
    return list[lo];
  };
}
export const gapsReach = (st: GapsStage, a: number, b: number): [number, number] => { const [x, y] = [st.at(Math.max(0, a)), st.at(Math.max(0, b - 1))]; return [x.from, y.from + y.piece + 1]; };
export function runGaps(st: GapsStage, input: Sound, from: number, a: number, b: number): Sound {
  const out: Sound = [new Float32Array(b - a), new Float32Array(b - a)];
  let r = st.at(Math.max(0, a));
  for (let j = Math.max(0, a); j < b; j++) {
    if (j >= r.out + r.piece + (r.cut ? 0 : r.event)) r = st.at(j);
    const i = j - r.out;
    if (i >= r.piece) continue;
    const g = r.fade <= 0 ? 1 : Math.min(1, (i + 0.5) / r.fade, (r.piece - i - 0.5) / r.fade);
    const k = r.from + i - from;
    if (k < 0 || k >= input[0].length) continue;
    out[0][j - a] = input[0][k] * g;
    out[1][j - a] = input[1][k] * g;
  }
  return out;
}

const TAPS = 16;
/** Pieces before the first one heard, so that the joins have settled (as in `audioFx026.ts`). */
const LEAD = 4;
function glide(windowMs: number, sr: number, place: (j: number) => number, ratio: (j: number) => number, fastest: number): GlideStage {
  const hop = Math.max(8, Math.floor((windowMs * sr) / 2000));
  return { kind: 'glide', hop, search: Math.floor(hop / 4), place, ratio, fastest };
}
const firstPiece = (st: GlideStage, a: number): number => Math.max(0, Math.floor(a / st.hop) - 1 - LEAD);
export function glideReach(st: GlideStage, a: number, b: number): [number, number] {
  const far = TAPS * Math.ceil(Math.max(1, st.fastest));
  const [k0, k1] = [firstPiece(st, a), Math.floor(b / st.hop)];
  return [Math.floor(st.place(k0 * st.hop) - st.search * st.fastest) - far, Math.ceil(st.place(k1 * st.hop) + (st.search + 2 * st.hop) * st.fastest) + far + 1];
}
/** Output [a, b) put together from pieces, each read at its own moment's speed (compare `runStretch`). */
export function runGlide(st: GlideStage, input: Sound, from: number, a: number, b: number): Sound {
  const out: Sound = [new Float32Array(b - a), new Float32Array(b - a)];
  const { hop, search } = st;
  const window = 2 * hop;
  const span = Math.min(hop, 512);
  const size = window + 2 * search + 1;
  const at: [number, number] = [0, 0];
  let tail: Float32Array | null = null;
  for (let k = firstPiece(st, a); k * hop < b; k++) {
    const r = st.ratio(k * hop);
    // At the sound's own speed a piece lies on its samples.
    const due = r === 1 ? Math.round(st.place(k * hop)) - from : st.place(k * hop) - from;
    const cut = r > 1 ? 0.46 / r : 0.5;
    // The sound round the place that is due, at this piece's speed: sample `search` is that place.
    const [l, rr, mono] = [new Float32Array(size), new Float32Array(size), new Float32Array(size)];
    for (let i = 0; i < size; i++) { interpolateArrays(input[0], input[1], due + (i - search) * r, cut, at); l[i] = at[0]; rr[i] = at[1]; mono[i] = at[0] + at[1]; }
    let best = search;
    if (tail) {
      const likeness = (s: number): number => { let [dot, e] = [0, 1e-9]; for (let j = 0; j < span; j += 2) { const x = mono[s + j]; dot += x * tail![j]; e += x * x; } return dot / Math.sqrt(e); };
      let score = -Infinity;
      const coarse = Math.max(1, Math.floor(search / 64));
      for (let d = 0; d <= search; d += coarse) for (const s of d ? [search - d, search + d] : [search]) { const v = likeness(s); if (v > score + 1e-12) { score = v; best = s; } }
      const middle = best;
      for (let s = Math.max(0, middle - coarse + 1); s < Math.min(2 * search + 1, middle + coarse); s++) { const v = likeness(s); if (v > score + 1e-12) { score = v; best = s; } }
    }
    const o = k * hop - a;
    for (let j = Math.max(0, -o); j < window && o + j < b - a; j++) {
      const g = j < hop ? (k === 0 ? 1 : (j + 0.5) / hop) : (window - j - 0.5) / hop;
      out[0][o + j] += l[best + j] * g;
      out[1][o + j] += rr[best + j] * g;
    }
    tail = mono.slice(best + hop, best + hop + span);
  }
  return out;
}

