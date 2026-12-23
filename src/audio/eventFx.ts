/**
 * Audio Event FX processing (0.2.1), shared by playback and export.
 *
 * An audio event's chain processes the event's own sound — its source read
 * at its rate, direction, pitch and channels, before its gain and fades —
 * in order, then the mixer applies the event's gain and fades and passes
 * the result on to the track (Audio Track FX, volume) as before.
 *
 * Units. The members of a split chain (`timeline.chainOf`) that carry the
 * same effects are processed as one unit, so an untouched split sounds
 * exactly like the unsplit event (AGENTS: a split changes nothing). A unit
 * is indexed in project samples from its first member's first sample, and
 * its result depends only on the unit's content, never on where it sits:
 * moving an event moves its processed sound with it.
 *
 * Bounded processing. A unit is processed in fixed segments of
 * `FX_SEGMENT` seconds of its own index. Effects with memory (Parametric EQ,
 * Distortion) start from silence `FX_PREROLL` before the segment, and the
 * last `FX_CROSSFADE` of each segment crossfades into the next segment's
 * own run over the same samples — the scheme of the segment-mixed tracks.
 * Every sample is therefore a fixed function of the unit, whichever blocks
 * playback or export ask for, and a seek deep into a long event waits for
 * one segment.
 *
 * Pitch Shift. The plug-in changes the sound's timing, so the chain is cut
 * into stages at each Pitch Shift: without Preserve duration it reads its
 * input faster or slower like a tape (output sample i reads input i × ratio
 * through the band-limited interpolator; input past the unit's end is
 * silence: a raised sound ends early, a lowered one is cut at the event's
 * end); with Preserve duration it transposes through the same processor as
 * event pitch (`stretch.ts`, Signalsmith Stretch), in a worker, which is why
 * such segments are prepared ahead (`prepare`) and play silent until ready.
 * Automation of the effects before a Pitch Shift follows the sound the
 * Pitch Shift reads (its input index).
 *
 * Processed segments are cached by content (least recently used dropped
 * beyond a budget).
 */

import { stretchKey } from '../core/stretch.ts';
import { clipEnds, eventSoundLoop, type AudioEvent, type Id, type Loop, type Project, type Track } from '../core/model.ts';
import { activeChain, applyAudioChain, chainAhead, hasMemory, isPitchFx, longHistory, neutralEffect, pitchFxCents, stagedChain, type AudioEffect } from '../core/audioEffects.ts';
import { gapFade, gapPos, gapReach, gapStage, graphAt, type GapStage } from '../core/audioFx025.ts';
import { STRETCHES_026, isAudio026, stretchWindow } from '../core/audioFx026Info.ts';
import { runStretch, stretchBy, stretchReach, stretchStage, type StretchStage } from '../core/audioFx026.ts';
import { tempoOf, withTempo } from '../core/tempo.ts';
import { dbShare } from '../core/delayFx.ts';
import { audibleTracks, audioParts, chainOf, eventsInRange } from '../core/timeline.ts';
import { sampleTicks, type Ticks } from '../core/time.ts';
import { gapsReach, glideReach, isMoving, movingStages, runGaps, runGlide, type GapsStage, type GlideStage, type PartsStage, type StillStages } from './moving.ts';
import { GLIDE_STEP, type Voice } from './stretch.ts';
import type { Params } from '../core/params.ts';
import type { MediaLibrary } from '../media/library.ts';
import { interpolateArrays, mixDry, mixTrack, neededAudio } from './mixer.ts';
import { runTape, tapeOf, tapeReach, type Tape } from './tape.ts';
import type { PcmCache } from './pcm.ts';
import type { PitchBackend, PitchCache } from './pitch.ts';

/** Segment length, pre-roll and crossfade in seconds. */
export const FX_SEGMENT = 4;
export const FX_PREROLL = 1;
export const FX_CROSSFADE = 0.02;
/** Preserve-duration Pitch Shift: pre-roll and lookahead around what a segment needs (seconds). */
export const PITCH_PREROLL = 0.5;
export const PITCH_AHEAD = 0.25;
/** Taps the resampler reads on each side. */
const TAPS = 16;

/**
 * Vibrato (0.2.4): the sound read at a speed that follows its graph, cycle after cycle from
 * the unit's start. `prefix[k]` is the input read by the first k steps of a cycle (each step a
 * thousandth of the cycle, whole samples as `floor(i · 1000 / cycle)` assigns them).
 */
export interface VaryStage { kind: 'vary'; speeds: Float64Array; prefix: Float64Array; cycle: number; gain: number; fastest: number }

export type Stage =
  | { kind: 'fx'; chain: AudioEffect[]; memory: boolean; history: number; ahead: number }
  | GapStage
  | { kind: 'resample'; ratio: number }
  | { kind: 'tape'; tape: Tape }
  /** `glide`: the cents at a sample of the unit, where they change (0.3.4). */
  | { kind: 'preserve'; cents: number; glide?: (j: number) => number }
  | VaryStage
  | StretchStage
  | GlideStage
  | GapsStage
  | PartsStage<Stage>;

const MOVING: StillStages<Stage> = { tape: (tape) => ({ kind: 'tape', tape }), preserve: (glide) => ({ kind: 'preserve', cents: 0, glide }), pieces: (g) => g, gaps: (g) => g, parts: (p) => p };
/** Whether a stage needs the pitch processor, itself or in one of its parts. */
const needsProcessor = (st: Stage): boolean => st.kind === 'preserve' || (st.kind === 'parts' && st.parts.some((p) => p.stages.some(needsProcessor)));

/** Where output sample `j` of a Vibrato stage reads its input (input samples, from the unit's start). */
export function varyPos(st: VaryStage, j: number): number {
  const c = st.cycle;
  const q = Math.floor(j / c);
  const i = j - q * c;
  const k = Math.floor((i * 1000) / c);
  return q * st.prefix[1000] + st.prefix[k] + st.speeds[k] * (i - Math.ceil((k * c) / 1000));
}

/** A Vibrato as a stage (null: it changes nothing). Blend graph edges ramps the first and last 5 % to meet halfway between the graph's ends. */
export function varyStage(p: { semitones: number; frequency: number; output: number; graph: number[]; blend: boolean }, sr: number): VaryStage | null {
  const g = p.graph;
  const ends = (g[1] + g[g.length - 1]) / 2;
  const at = (x: number): number => {
    if (!p.blend) return graphAt(g, x);
    if (x < 50) return ends + ((graphAt(g, 50) - ends) * x) / 50;
    if (x > 950) return graphAt(g, 950) + ((ends - graphAt(g, 950)) * (x - 950)) / 50;
    return graphAt(g, x);
  };
  const speeds = new Float64Array(1000);
  for (let k = 0; k < 1000; k++) speeds[k] = 2 ** ((Math.max(-100, Math.min(100, at(k + 0.5))) / 100) * (p.semitones / 12));
  const gain = dbShare(p.output, -80);
  if (gain === 1 && speeds.every((s) => s === 1)) return null;
  const cycle = Math.max(1, Math.round(sr / Math.max(1e-6, p.frequency)));
  const prefix = new Float64Array(1001);
  for (let k = 0; k < 1000; k++) prefix[k + 1] = prefix[k] + speeds[k] * (Math.ceil(((k + 1) * cycle) / 1000) - Math.ceil((k * cycle) / 1000));
  return { kind: 'vary', speeds, prefix, cycle, gain, fastest: Math.max(...speeds) };
}

/** The chain as processing stages: runs of ordinary effects, cut at each effect that moves sound in time: Pitch Shift, Vibrato, Gapper/Snipper, Time Stretch (one that changes nothing is left out). */
export function stagesOf(chain: readonly AudioEffect[], sr = 48000, track: { starts: ArrayLike<number> } | null = null, clock = 0): Stage[] {
  const out: Stage[] = [];
  let run: AudioEffect[] = [];
  const flush = () => {
    // Parametric EQ and Distortion settle in one second (as before 0.2.4); 0.2.4's effects add their own history.
    // (On a track, which has no start of its own to run from, every effect with memory gets that second.)
    const legacy = run.some((fx) => fx.kind === 'eq' || fx.kind === 'distortion' || (track && hasMemory(fx) && !neutralEffect(fx))) ? FX_PREROLL : 0;
    const history = legacy + longHistory(run);
    if (run.length) out.push({ kind: 'fx', chain: run, memory: history > 0, history, ahead: chainAhead(run, sr) });
    run = [];
  };
  for (const fx of chain) {
    if (fx.bypass) continue;
    if (isMoving(fx)) { flush(); out.push(...movingStages(fx, sr, sampleTicks(sr), clock, track?.starts ?? null, MOVING)); continue; }
    if (fx.kind === 'vibrato') {
      const st = varyStage(fx.params, sr);
      if (st) { flush(); out.push(st); }
      continue;
    }
    if (fx.kind === 'gapper-snipper') { flush(); out.push(gapStage(fx.params, sr)); continue; }
    if (fx.kind === 'time-stretch' || fx.kind === 'express-time-stretch') {
      const st = stretchStage(fx.params, stretchWindow(fx.params.mode), sr);
      if (st) { flush(); out.push(st); }
      continue;
    }
    if (!isPitchFx(fx.kind)) { run.push(fx); continue; }
    const cents = pitchFxCents(fx.params as Params);
    if (!cents) continue;
    flush();
    const ratio = 2 ** (cents / 1200);
    const q = fx.params as Params;
    if (track && !q.preserve) out.push({ kind: 'tape', tape: tapeOf(track.starts, ratio, { fastest: ratio }) });
    else if (fx.kind === 'pitch-shift-2' && q.preserve) out.push(stretchBy(ratio, stretchWindow(String(q.mode)), sr, ratio));
    else out.push(q.preserve ? { kind: 'preserve', cents } : { kind: 'resample', ratio });
  }
  flush();
  return out;
}

/** Whether a chain has an effect that moves sound in time, which only this renderer runs. */
export const isMovingChain = (chain: readonly AudioEffect[]): boolean => chain.some((fx) => isPitchFx(fx.kind) || fx.kind === 'vibrato' || fx.kind === 'gapper-snipper' || fx.kind === 'time-stretch' || fx.kind === 'express-time-stretch');

export interface FxUnit {
  /** Content key: equal keys sound the same wherever they sit. */
  key: string;
  track: Track;
  members: AudioEvent[];
  /** Project sample of unit index 0. */
  u0: number;
  /** Length in samples. */
  n: number;
  stages: Stage[];
  /**
   * Chains with one of 0.2.6's effects that change the length read and pass on sound as VEGAS does:
   * what one effect makes longer than the event reaches the next one whole, and a sound read
   * faster than it lasts goes on in its media after the event's end (both found on the owner's
   * VEGAS render of New MAD VEG 3 Remake: the sound that followed is the media's, 0.99 alike).
   * Earlier chains keep being cut at the event's end.
   */
  whole?: boolean;
  /** The chain's automation sample index at unit index 0 (the first member's own time). */
  clock: number;
  /** The unit is the whole track (0.3.4): its events' sum, polarity included, through its Track FX. */
  bus?: true;
}

const chainKeys = new WeakMap<object, string>();
/** An Audio Event FX chain's content as a key, without the instances' ids. */
function chainKey(effects: readonly { id: Id }[]): string {
  let k = chainKeys.get(effects);
  if (k === undefined) { k = JSON.stringify(effects.map(({ id: _id, ...fx }) => fx)); chainKeys.set(effects, k); }
  return k;
}

const units = new WeakMap<Track, { assets: Project['assets']; sr: number; gens: string; tempo: string; map: Map<Id, FxUnit | null> }>();

/** Whether an audio event's sound goes through its Audio Event FX. */
export const hasEventFx = (e: AudioEvent): boolean => activeChain(e.effects) && stagesOf(e.effects!).length > 0;

/** Whether a chain reads and passes on sound past the event's end (`FxUnit.whole`). */
const readsWhole = (chain: readonly AudioEffect[]): boolean => chain.some((fx) => !fx.bypass && isAudio026(fx.kind) && STRETCHES_026.includes(fx.kind));

/** The members of an event's split chain around it with the same effects: by a chain's content, not its instances' ids, so the halves of a split (each with its own instances) stay one unit. */
function membersOf(track: Track, e: AudioEvent): AudioEvent[] {
  const fxKey = chainKey(e.effects!);
  const span = chainOf(track, e.id);
  if (!span) return [e];
  const list = span.members as AudioEvent[];
  const at = list.findIndex((m) => m.id === e.id);
  let a = at;
  let b = at;
  while (a > 0 && list[a - 1].effects && chainKey(list[a - 1].effects!) === fxKey) a--;
  while (b < list.length - 1 && list[b + 1].effects && chainKey(list[b + 1].effects!) === fxKey) b++;
  return list.slice(a, b + 1);
}

/** A loop as text (the plain number it was before 0.3.4 for one of the whole file). */
const loopKey = (l: Loop | null): string => (l ? `${l.period}${l.from ? `+${l.from}` : ''}` : '0');

/** The unit an audio event with Audio Event FX belongs to (cached per track object and sample rate). */
export function unitOf(p: Project, track: Track, e: AudioEvent, generation: (id: Id) => number = () => 0): FxUnit | null {
  const sr = p.settings.sampleRate;
  // Cached per track version, media table, sample rate and media generations (relinked media is new content).
  const gens = track.events.filter((x): x is AudioEvent => x.type === 'audio' && !!x.effects?.length).map((x) => generation(x.source.assetId)).join();
  const tempo = track.events.reduce((t, x) => t || (x.type === 'audio' ? tempoOf(x.effects, p.settings) : ''), '');
  let entry = units.get(track);
  if (!entry || entry.assets !== p.assets || entry.sr !== sr || entry.gens !== gens || entry.tempo !== tempo) {
    entry = { assets: p.assets, sr, gens, tempo, map: new Map() };
    units.set(track, entry);
  }
  const map = entry.map;
  if (map.has(e.id)) return map.get(e.id)!;
  if (!hasEventFx(e)) { map.set(e.id, null); return null; }
  const fxKey = chainKey(e.effects!);
  const members = membersOf(track, e);
  const tps = sampleTicks(sr);
  const first = members[0];
  const last = members[members.length - 1];
  const u0 = Math.ceil(first.start / tps);
  const n = Math.max(0, Math.ceil((last.start + last.length) / tps) - u0);
  // The automation clock: the first member's own time at unit index 0.
  const clock = Math.round((u0 * tps - first.start + first.offset) / tps);
  const content = members.map((m) => {
    const asset = p.assets[m.source.assetId];
    return [m.source.assetId, generation(m.source.assetId), loopKey(eventSoundLoop(asset, m)), asset?.audio?.lead ?? 0, m.start - first.start, m.length, m.offset - first.offset, m.sourceStart ?? '', m.rate ?? 1, m.reverse ? 1 : 0, m.pitch, m.preservePitch === false ? 0 : 1, m.channels ?? '', stretchKey(m), m.invertPhase ? 'i' : '', clipEnds(m)?.join('-') ?? ''].join(',');
  }).join(';');
  const unit: FxUnit = { key: `${sr}|${u0 * tps - first.start}|${n}|${clock}|${content}|${fxKey}|${tempoOf(e.effects, p.settings)}`, track, members, u0, n, stages: stagesOf(withTempo(e.effects!, p.settings), sr, null, clock), ...(readsWhole(e.effects!) ? { whole: true } : {}), clock };
  for (const m of members) map.set(m.id, unit);
  return unit;
}

const pasts = new WeakMap<AudioEvent, { track: Track; sr: number; past: Ticks }>();
/** How far past an event's end its Audio Event FX read its media (ticks). */
export function dryPast(p: Project, track: Track, e: AudioEvent): Ticks {
  if (!e.effects?.length || !readsWhole(e.effects)) return 0;
  const sr = p.settings.sampleRate;
  const known = pasts.get(e);
  if (known?.track === track && known.sr === sr) return known.past;
  const members = membersOf(track, e);
  const last = members[members.length - 1];
  let past = 0;
  if (last.id === e.id) {
    const tps = sampleTicks(sr);
    const first = members[0];
    const n = Math.ceil((last.start + last.length - first.start) / tps);
    const clock = Math.round((Math.ceil(first.start / tps) * tps - first.start + first.offset) / tps);
    past = Math.max(0, stageRanges({ n, stages: stagesOf(withTempo(e.effects, p.settings), sr, null, clock), whole: true }, { a: 0, b: n }, sr)[0].b - n) * sampleTicks(sr);
  }
  pasts.set(e, { track, sr, past });
  return past;
}

interface Range { a: number; b: number }

/** The input range each stage reads for segment output `out` (index 0: the dry sound), clipped to the unit. */
export function stageRanges(unit: Pick<FxUnit, 'n' | 'stages' | 'whole'>, out: Range, sr: number): Range[] {
  const ranges: Range[] = [out];
  let r = out;
  for (let s = unit.stages.length - 1; s >= 0; s--) {
    let [a, b] = reachOf(unit.stages[s], r, sr);
    const most = unit.whole ? Infinity : unit.n;
    a = Math.max(0, Math.min(most, a));
    b = Math.max(a, Math.min(most, b));
    r = { a, b };
    ranges.unshift(r);
  }
  return ranges;
}

/** The input one stage reads for its output `r`, not yet cut at the unit's ends. */
function reachOf(st: Stage, r: Range, sr: number): [number, number] {
  let a = r.a;
  let b = r.b;
  if (st.kind === 'fx' && st.memory) { a = r.a - Math.round(st.history * sr); b = r.b + st.ahead; }
  else if (st.kind === 'gap') [a, b] = gapReach(st, r.a, r.b);
  else if (st.kind === 'stretch') {
    [a, b] = stretchReach(st, r.a, r.b);
    if (st.ratio !== 1) { const reach = TAPS * Math.ceil(Math.max(1, st.ratio)); a = Math.floor(a * st.ratio) - reach; b = Math.ceil(b * st.ratio) + reach + 1; }
  }
  else if (st.kind === 'tape') [a, b] = tapeReach(st.tape, r.a, r.b);
  else if (st.kind === 'vary') {
    const reach = TAPS * Math.ceil(Math.max(1, st.fastest));
    a = Math.floor(varyPos(st, r.a)) - reach;
    b = Math.ceil(varyPos(st, Math.max(r.a, r.b - 1))) + reach + 1;
  }
  else if (st.kind === 'resample') { a = Math.floor(r.a * st.ratio) - TAPS * Math.ceil(Math.max(1, st.ratio)); b = Math.ceil(r.b * st.ratio) + TAPS * Math.ceil(Math.max(1, st.ratio)) + 1; }
  else if (st.kind === 'preserve') { a = r.a - Math.round(PITCH_PREROLL * sr); b = r.b + Math.round(PITCH_AHEAD * sr); }
  else if (st.kind === 'glide') [a, b] = glideReach(st, r.a, r.b);
  else if (st.kind === 'gaps') [a, b] = gapsReach(st, r.a, r.b);
  else if (st.kind === 'parts') {
    [a, b] = [Infinity, -Infinity];
    for (const x of partsIn(st, r)) { let q = x.r; for (let k = x.stages.length - 1; k >= 0; k--) { const [u, v] = reachOf(x.stages[k], q, sr); q = { a: u, b: v }; } a = Math.min(a, q.a); b = Math.max(b, q.b); }
    if (b < a) [a, b] = [r.a, r.a];
  }
  return [a, b];
}

/** The parts heard in [r.a, r.b), each with the range it is heard in: up to the end of the fade into the next. */
function partsIn(st: PartsStage<Stage>, r: Range): { stages: Stage[]; r: Range; a: number }[] {
  return st.parts.flatMap((p, i) => {
    const end = i + 1 < st.parts.length ? st.parts[i + 1].a + st.fade : Infinity;
    const x = { a: Math.max(r.a, p.a), b: Math.min(r.b, end) };
    return x.b > x.a ? [{ stages: p.stages, r: x, a: p.a }] : [];
  });
}

interface Seg { l: Float32Array; r: Float32Array; a: number; missing: boolean; at: number; /** What making it here took, in ms. */ cost: number }

/** Segment `k`'s own output range: from `FX_CROSSFADE` before its start (the join with segment k − 1) to its end. */
export function segmentRange(n: number, k: number, sr: number): Range {
  const seg = FX_SEGMENT * sr;
  const xf = Math.round(FX_CROSSFADE * sr);
  return { a: Math.max(0, k * seg - (k > 0 ? xf : 0)), b: Math.min(n, (k + 1) * seg) };
}

/** Runs one stage over `input` (covering `from`), giving its output over `to`. */
async function runStage(st: Stage, input: [Float32Array, Float32Array], from: Range, to: Range, clock: number, tps: number, sr: number, preserve: ((input: Float32Array[], voice: number | Voice) => Promise<Float32Array[]>) | null): Promise<[Float32Array, Float32Array] | null> {
  if (st.kind === 'preserve') {
    if (!preserve) return null;
    const { glide } = st;
    const out = await preserve([input[0].slice(), input[1].slice()], glide ? { cents: 0, glide: Float32Array.from({ length: Math.ceil(input[0].length / GLIDE_STEP) + 2 }, (_, k) => glide(from.a + k * GLIDE_STEP)) } : st.cents);
    return [out[0].subarray(to.a - from.a, to.b - from.a), (out[1] ?? out[0]).subarray(to.a - from.a, to.b - from.a)];
  }
  if (st.kind === 'parts' && needsProcessor(st)) {
    const made: Part[] = [];
    for (const x of partsIn(st, to)) {
      const ranges = partRanges(x.stages, x.r, from, sr);
      let buf: [Float32Array, Float32Array] | null = cut(input, from, ranges[0]);
      for (let k = 0; k < x.stages.length && buf; k++) buf = await runStage(x.stages[k], buf, ranges[k], ranges[k + 1], clock, tps, sr, preserve);
      if (!buf) return null;
      made.push({ a: x.a, r: x.r, sound: buf });
    }
    return joined(made, st.fade, to);
  }
  return runSyncStage(st, input, from, to, clock, tps, sr);
}

interface Part { a: number; r: Range; sound: [Float32Array, Float32Array] }
/** The ranges a part's stages work over, within what there is of the input. */
function partRanges(stages: readonly Stage[], out: Range, input: Range, sr: number): Range[] {
  const ranges: Range[] = [out];
  for (let k = stages.length - 1; k >= 0; k--) { const [a, b] = reachOf(stages[k], ranges[0], sr); const u = Math.max(input.a, Math.min(input.b, a)); ranges.unshift({ a: u, b: Math.max(u, Math.min(input.b, b)) }); }
  return ranges;
}
const cut = (s: [Float32Array, Float32Array], have: Range, want: Range): [Float32Array, Float32Array] => [s[0].slice(want.a - have.a, want.b - have.a), s[1].slice(want.a - have.a, want.b - have.a)];
/** Parts one after the other, each faded in over the one before. */
function joined(list: readonly Part[], fade: number, to: Range): [Float32Array, Float32Array] {
  const out: [Float32Array, Float32Array] = [new Float32Array(to.b - to.a), new Float32Array(to.b - to.a)];
  list.forEach((p, i) => {
    for (let c = 0; c < 2; c++) for (let j = p.r.a; j < p.r.b; j++) {
      const v = p.sound[c][j - p.r.a];
      const w = i > 0 && j - p.a < fade ? (j - p.a + 0.5) / fade : 1;
      const o = j - to.a;
      out[c][o] = w >= 1 ? v : out[c][o] * (1 - w) + v * w;
    }
  });
  return out;
}

function runSyncStage(st: Stage, input: [Float32Array, Float32Array], from: Range, to: Range, clock: number, tps: number, sr: number): [Float32Array, Float32Array] {
  if (st.kind === 'fx') {
    applyAudioChain(st.chain, clock + from.a, from.b - from.a, tps, input[0], input[1], clock);
    return [input[0].subarray(to.a - from.a, to.b - from.a), input[1].subarray(to.a - from.a, to.b - from.a)];
  }
  if (st.kind === 'gap') {
    const n = to.b - to.a;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const i = gapPos(st, to.a + j) - from.a;
      if (i < 0 || i >= input[0].length) continue;
      const g = gapFade(st, to.a + j);
      l[j] = input[0][i] * g;
      r[j] = input[1][i] * g;
    }
    return [l, r];
  }
  if (st.kind === 'stretch') {
    if (st.ratio === 1) return runStretch(st, input[0], input[1], from.a, to.a, to.b);
    // First as a tape would play it: that sound's samples a … b, of which the pieces are cut.
    const [a, b] = stretchReach(st, to.a, to.b);
    const at0 = Math.max(0, a);
    const tape = readFaster(input, st.ratio, at0, Math.max(at0, b), from.a);
    return runStretch(st, tape[0], tape[1], at0, to.a, to.b);
  }
  if (st.kind === 'vary') {
    const n = to.b - to.a;
    const l = new Float32Array(n);
    const r = new Float32Array(n);
    const cut = st.fastest > 1 ? 0.46 / st.fastest : 0.5;
    const at: [number, number] = [0, 0];
    for (let j = 0; j < n; j++) {
      interpolateArrays(input[0], input[1], varyPos(st, to.a + j) - from.a, cut, at);
      l[j] = at[0] * st.gain;
      r[j] = at[1] * st.gain;
    }
    return [l, r];
  }
  if (st.kind === 'glide') return runGlide(st, input, from.a, to.a, to.b);
  if (st.kind === 'gaps') return runGaps(st, input, from.a, to.a, to.b);
  if (st.kind === 'parts') return joined(partsIn(st, to).map((x) => {
    const ranges = partRanges(x.stages, x.r, from, sr);
    let buf = cut(input, from, ranges[0]);
    for (let k = 0; k < x.stages.length; k++) buf = runSyncStage(x.stages[k], buf, ranges[k], ranges[k + 1], clock, tps, sr);
    return { a: x.a, r: x.r, sound: buf };
  }), st.fade, to);
  if (st.kind === 'tape') return runTape(st.tape, input, from.a, to.a, to.b);
  if (st.kind === 'resample') return readFaster(input, st.ratio, to.a, to.b, from.a);
  throw new Error('a preserve-duration stage needs the pitch processor');
}

/** Samples [a, b) of the sound read `ratio` times as fast; its input starts at sample `from`. */
function readFaster(input: [Float32Array, Float32Array], ratio: number, a: number, b: number, from: number): [Float32Array, Float32Array] {
  const n = b - a;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  // Read faster than its rate, the sound is band-limited as it would be at that speed.
  const cut = ratio > 1 ? 0.46 / ratio : 0.5;
  const at: [number, number] = [0, 0];
  for (let j = 0; j < n; j++) {
    interpolateArrays(input[0], input[1], (a + j) * ratio - from, cut, at);
    l[j] = at[0];
    r[j] = at[1];
  }
  return [l, r];
}

/** About two minutes of 48 kHz stereo. */
const BUDGET_SAMPLES = 48000 * 120;

/** The segments a mix of unit samples [i0, i1) reads (the one after, for the join at a segment's end). */
function segmentsOf(unit: FxUnit, i0: number, i1: number, sr: number): number[] {
  const seg = FX_SEGMENT * sr;
  const out: number[] = [];
  for (let k = Math.floor(Math.max(0, i0) / seg); k * seg < Math.min(unit.n, i1) + Math.round(FX_CROSSFADE * sr) && k * seg < unit.n; k++) out.push(k);
  return out;
}

const ids = new WeakMap<object, number>();
let nextId = 1;
const idOf = (o: object): number => { let n = ids.get(o); if (!n) { n = nextId++; ids.set(o, n); } return n; };

/** The lowest speed a tape runs at. */
const slowest = (t: Tape): number => Math.max(1e-3, t.ratio ?? t.slowest ?? 1);

export class EventFxCache {
  private segs = new Map<string, Seg>();
  private resident = 0;
  private pending = new Map<string, Promise<void>>();
  private queue: Promise<void> = Promise.resolve();
  private readonly library: MediaLibrary | null;
  private readonly makeBackend: (() => PitchBackend) | null;
  private backendInstance: PitchBackend | null = null;
  /** Called when processed audio arrives. */
  onProgress: (() => void) | null = null;

  constructor(library: MediaLibrary | null = null, backend: (() => PitchBackend) | null = null) {
    this.library = library;
    this.makeBackend = backend;
  }

  readonly generation = (id: Id): number => this.library?.generation(id) ?? 0;

  unit(p: Project, track: Track, e: AudioEvent): FxUnit | null {
    return unitOf(p, track, e, this.generation);
  }

  private store(key: string, seg: Seg): void {
    const old = this.segs.get(key);
    if (old) this.resident -= old.l.length;
    this.segs.delete(key);
    this.segs.set(key, seg);
    this.resident += seg.l.length;
    for (const [k, s] of this.segs) {
      if (this.resident <= BUDGET_SAMPLES) break;
      if (k === key) continue;
      this.segs.delete(k);
      this.resident -= s.l.length;
    }
  }

  private dryRange(p: Project, pcm: PcmCache, pitch: PitchCache | null, unit: FxUnit, r: Range): { l: Float32Array; r: Float32Array; missing: boolean } {
    const n = r.b - r.a;
    const l = new Float32Array(n);
    const rr = new Float32Array(n);
    let missing = false;
    const tps = sampleTicks(p.settings.sampleRate);
    if (unit.bus) {
      missing = mixTrack(p, pcm, pitch, this, unit.track, r.a, n, l, rr);
      // Polarity comes before the Track FX.
      if (unit.track.invertPhase) for (let i = 0; i < n; i++) { l[i] = -l[i]; rr[i] = -rr[i]; }
      return { l, r: rr, missing };
    }
    unit.members.forEach((m, i) => {
      // The last member's sound goes on past its end where the chain asks for it.
      const past = unit.whole && i === unit.members.length - 1 && r.b > unit.n ? { ...m, length: m.length + (r.b - unit.n) * tps } : m;
      missing = mixDry(p, pcm, pitch, unit.track, past, unit.u0 + r.a, n, l, rr) || missing;
    });
    return { l, r: rr, missing };
  }

  /**
   * Segment `k` of a unit, computed here if it needs no worker. Null when it is not ready (its
   * preserve-duration stage is still being processed, or nobody asked for it yet).
   */
  segment(p: Project, pcm: PcmCache, pitch: PitchCache | null, unit: FxUnit, k: number): Seg | null {
    const key = `${unit.key}#${k}`;
    const hit = this.segs.get(key);
    // A segment that lacked audio is reused only briefly (the audio is probably on its way).
    if (hit && (!hit.missing || performance.now() - hit.at < Math.max(250, 10 * hit.cost))) { this.segs.delete(key); this.segs.set(key, hit); return hit; }
    if (unit.stages.some(needsProcessor)) return null;
    const began = performance.now();
    const sr = p.settings.sampleRate;
    const tps = sampleTicks(sr);
    const ranges = stageRanges(unit, segmentRange(unit.n, k, sr), sr);
    const dry = this.dryRange(p, pcm, pitch, unit, ranges[0]);
    let buf: [Float32Array, Float32Array] = [dry.l, dry.r];
    for (let s = 0; s < unit.stages.length; s++) buf = runSyncStage(unit.stages[s], buf, ranges[s], ranges[s + 1], unit.clock, tps, sr);
    const seg: Seg = { l: buf[0], r: buf[1], a: ranges[ranges.length - 1].a, missing: dry.missing, at: performance.now(), cost: performance.now() - began };
    this.store(key, seg);
    return seg;
  }

  /** Computes segment `k` with the worker where needed; settles when stored. */
  private async compute(p: Project, pcm: PcmCache, pitch: PitchCache | null, unit: FxUnit, k: number, awaited: boolean): Promise<void> {
    const sr = p.settings.sampleRate;
    const tps = sampleTicks(sr);
    const ranges = stageRanges(unit, segmentRange(unit.n, k, sr), sr);
    const ta = (unit.u0 + ranges[0].a) * tps;
    const tb = (unit.u0 + ranges[0].b) * tps;
    await Promise.all(neededAudio(p, pcm, ta, tb).map((r) => pcm.load(r.assetId, r.i0, r.i1)));
    if (pitch) await pitch.prepare(p, ta, tb, awaited);
    // A track's events come with their own FX: those first (here, not queued behind this very job).
    if (unit.bus) for (const e of eventsInRange(unit.track, ta, tb)) {
      if (e.mute) continue;
      const own = this.unit(p, unit.track, e as AudioEvent);
      if (!own) continue;
      for (const j of segmentsOf(own, unit.u0 + ranges[0].a - own.u0, unit.u0 + ranges[0].b - own.u0, sr)) {
        const hit = this.segs.get(`${own.key}#${j}`);
        if (!hit || (hit.missing && awaited)) await this.compute(p, pcm, pitch, own, j, awaited);
      }
    }
    const dry = this.dryRange(p, pcm, pitch, unit, ranges[0]);
    if (dry.missing && awaited) throw new Error(unit.bus ? 'Some audio of a track with Pitch Shift could not be decoded.' : 'Some audio of an event with Audio Event FX could not be decoded.');
    const backend = this.makeBackend ? (this.backendInstance ??= this.makeBackend()) : null;
    const preserve = backend ? (input: Float32Array[], voice: number | Voice) => new Promise<Float32Array[]>((resolve, reject) => {
      const out = input.map((c) => new Float32Array(c.length));
      backend(input, sr, voice, (offset, data) => data.forEach((d, c) => out[c]?.set(d.subarray(0, Math.max(0, out[c].length - offset)), offset)), new AbortController().signal).then(() => resolve(out), reject);
    }) : null;
    let buf: [Float32Array, Float32Array] | null = [dry.l, dry.r];
    for (let s = 0; s < unit.stages.length && buf; s++) buf = await runStage(unit.stages[s], buf, ranges[s], ranges[s + 1], unit.clock, tps, sr, preserve);
    if (!buf) throw new Error('Pitch Shift with Preserve duration needs the pitch processor, which is not available here.');
    this.store(`${unit.key}#${k}`, { l: buf[0], r: buf[1], a: ranges[ranges.length - 1].a, missing: dry.missing, at: performance.now(), cost: 0 });
    this.onProgress?.();
  }

  /**
   * Prepares every segment the mix of [t0, t1) reads from units with Audio Event FX (one at a
   * time). Export awaits it (`awaited`: failures reject); playback asks ahead.
   */
  prepare(p: Project, pcm: PcmCache, pitch: PitchCache | null, t0: Ticks, t1: Ticks, awaited = false): Promise<void> {
    const sr = p.settings.sampleRate;
    const tps = sampleTicks(sr);
    const seg = FX_SEGMENT * sr;
    const jobs: Promise<void>[] = [];
    const seen = new Set<FxUnit>();
    const asked: (FxUnit | null)[] = audioParts(p, t0, t1).map(({ event: e, track }) => this.unit(p, track, e));
    for (const track of audibleTracks(p, 'audio')) if (track.volume > 0 && stagedChain(track.audioEffects)) asked.push(this.trackUnit(p, track));
    for (const unit of asked) {
      if (!unit || seen.has(unit)) continue;
      seen.add(unit);
      const i0 = Math.max(0, Math.floor(t0 / tps) - unit.u0);
      const i1 = Math.min(unit.n, Math.ceil(t1 / tps) - unit.u0);
      for (let k = Math.floor(i0 / seg); k * seg < i1 + Math.round(FX_CROSSFADE * sr) && k * seg < unit.n; k++) {
        const key = `${unit.key}#${k}`;
        const hit = this.segs.get(key);
        if (hit && (!hit.missing || (!awaited && performance.now() - hit.at < 250))) continue;
        let job = this.pending.get(key);
        if (!job) {
          job = this.queue.then(() => this.compute(p, pcm, pitch, unit, k, awaited)).finally(() => this.pending.delete(key));
          this.queue = job.catch(() => {});
          this.pending.set(key, job);
        }
        jobs.push(job);
      }
    }
    return Promise.all(jobs).then(() => {});
  }

  /**
   * A track whose Track FX change its pitch, as one unit from the project's start to where its last
   * sound has died away (0.3.4). Its content is the events, the chain, the polarity and the media: moving
   * the track's fader or renaming it makes nothing again.
   */
  trackUnit(p: Project, track: Track): FxUnit {
    const known = this.tracks.get(track);
    const epoch = this.library?.epoch ?? 0;
    const sr = p.settings.sampleRate;
    const tempo = tempoOf(track.audioEffects, p.settings);
    if (known && known.assets === p.assets && known.epoch === epoch && known.sr === sr && known.tempo === tempo) return known.unit;
    const tps = sampleTicks(sr);
    const events = track.events as AudioEvent[];
    const chain = withTempo(track.audioEffects!, p.settings);
    // Where stretches of sound begin: events that touch or overlap are one.
    const starts: number[] = [];
    let end = -Infinity;
    for (const e of events) { if (e.start > end) starts.push(Math.ceil(e.start / tps)); end = Math.max(end, e.start + e.length); }
    const stages = stagesOf(chain, sr, { starts });
    const tail = stages.reduce((s, st) => s + (st.kind === 'fx' ? st.history : 0), 0);
    const last = Math.ceil(Math.max(0, end) / tps);
    // Read slowly, the last stretch goes on after its events.
    const lag = (st: Stage): number => (st.kind === 'tape' ? Math.min(1, slowest(st.tape)) : st.kind === 'parts' ? Math.min(...st.parts.map((x) => x.stages.reduce((s, y) => s * lag(y), 1))) : 1);
    const slow = stages.reduce((s, st) => s * lag(st), 1);
    const more = starts.length ? Math.min(600 * sr, (last - starts[starts.length - 1]) * (1 / slow - 1)) : 0;
    const gens = [...new Set(events.map((e) => e.source.assetId))].map((a) => this.generation(a)).join();
    const unit: FxUnit = { key: `track|${idOf(track.events)}|${idOf(track.audioEffects!)}|${track.invertPhase ? 1 : 0}|${idOf(p.assets)}|${sr}|${tempo}|${gens}`, track, members: [], u0: 0, n: last + Math.ceil(more + tail * sr), stages, clock: 0, bus: true };
    this.tracks.set(track, { assets: p.assets, epoch, sr, tempo, unit });
    return unit;
  }
  private tracks = new WeakMap<Track, { assets: Project['assets']; epoch: number; sr: number; tempo: string; unit: FxUnit }>();

  /** Whether the segments project samples [s0, s1) read of an event's unit (or, without one, of the track's) are made and whole (0.3.4). */
  ready(p: Project, track: Track, e: AudioEvent | null, s0: number, s1: number): boolean {
    const unit = e ? this.unit(p, track, e) : this.trackUnit(p, track);
    if (!unit) return true;
    for (const k of segmentsOf(unit, s0 - unit.u0, s1 - unit.u0, p.settings.sampleRate)) {
      const hit = this.segs.get(`${unit.key}#${k}`);
      if (!hit || hit.missing) return false;
    }
    return true;
  }

  /** The processed unit's samples for unit indices [i0, i0 + n) added into L/R at `g(i)`; true when some were not ready. */
  read(p: Project, pcm: PcmCache, pitch: PitchCache | null, unit: FxUnit, i0: number, n: number, out: (j: number, l: number, r: number) => void): boolean {
    const sr = p.settings.sampleRate;
    const seg = FX_SEGMENT * sr;
    const xf = Math.round(FX_CROSSFADE * sr);
    let missing = false;
    let k = -1;
    let cur: Seg | null = null;
    let next: Seg | null | undefined;
    for (let j = 0; j < n; j++) {
      const i = i0 + j;
      if (i < 0 || i >= unit.n) continue;
      const kk = Math.floor(i / seg);
      if (kk !== k) { k = kk; cur = this.segment(p, pcm, pitch, unit, k); next = undefined; }
      if (!cur) { missing = true; continue; }
      missing ||= cur.missing;
      let l = cur.l[i - cur.a];
      let r = cur.r[i - cur.a];
      const edge = (k + 1) * seg;
      if (edge < unit.n && i >= edge - xf) {
        if (next === undefined) next = this.segment(p, pcm, pitch, unit, k + 1);
        if (!next) { missing = true; continue; }
        const w = (i - (edge - xf) + 0.5) / xf;
        l = l * (1 - w) + next.l[i - next.a] * w;
        r = r * (1 - w) + next.r[i - next.a] * w;
      }
      out(j, l, r);
    }
    return missing;
  }

  /** Drops segments of an asset's media (relinked, replaced or removed): keys hold its generation, so this only frees memory. */
  clear(): void {
    this.segs.clear();
    this.resident = 0;
  }

  dispose(): void {
    this.clear();
    this.backendInstance?.dispose?.();
    this.backendInstance = null;
  }
}

/** Used by mixes that were given no cache (tests, previews): sync stages only. */
export const fallbackFx = new EventFxCache();

