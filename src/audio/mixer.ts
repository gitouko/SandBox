/**
 * The project mixer, shared by playback and export: sums every audible event
 * into stereo at the project sample rate with event gain, fades and
 * equal-power crossfades, runs each track with Audio Track FX through its
 * chain, applies track volume, then the output safety clipper. Pitched
 * events are read from their processed runs (`pitch.ts`) instead of the
 * decoded source; looping media is read at its wrapped position. Tracks
 * without Track FX are mixed straight into the master as before.
 *
 * Tracks whose chain has memory (Parametric EQ) are mixed in fixed segments
 * of project time (`EQ_SEGMENT` seconds from the project start): each segment
 * is processed from silence starting `EQ_PREROLL` earlier, so the filters
 * have settled when it begins, and its last `EQ_CROSSFADE` crossfades into
 * the next segment's run over the same samples. Every sample is therefore a
 * fixed function of the project, whatever blocks playback or export ask for;
 * processed segments are cached per track version.
 *
 * 0.2.4: a segment-mixed track's pre-roll is its chain's history
 * (`chainHistory`): one second for the effects with memory of earlier versions
 * (their tracks mix exactly as before), and as long as a Reverb's or a delay's
 * tail lasts (to −96 dB, at most `MAX_HISTORY`) for 0.2.4's effects, with
 * segments lengthened to at least the pre-roll (up to 16 s). A track's tail
 * therefore continues after its last event, and a region render hears what
 * came before it. The Master Bus (`core/master.ts`) then processes the
 * unclipped sum: faders, Master FX (in master segments of the same kind when
 * they have memory), mute; the safety clipper comes last.
 *
 * Sources are read at their native rate through a band-limited interpolator:
 * a 32-tap Kaiser-windowed sinc, tabulated at 4096 phases. When the rates
 * differ, its cutoff sits just below the lower Nyquist frequency, so the
 * images a 44.1 kHz source would otherwise fold into a 48 kHz mix (and the
 * aliases of downsampling) are suppressed. At equal rates, whole-sample
 * positions pass through unchanged.
 */

import type { AudioEvent, Id, Project, Track } from '../core/model.ts';
import { REVERSE_FRAME_BIAS, clipEnds, clipHeard, eventLevel, eventSoundLoop, isRetimed, sourceTime, wrapped } from '../core/model.ts';
import { audibleTracks, audioFadeGain, audioFadeWindows, audioParts, eventFades, eventsInRange, type Fades } from '../core/timeline.ts';
import { withTempo } from '../core/tempo.ts';
import { activeChain, applyAudioChain, chainAhead, chainHistory, panCenterIsIdentity, panInto, stagedChain, statefulChain as memoryChain, type AudioEffect } from '../core/audioEffects.ts';
import { activeEnvelope, envelopeRun } from '../core/envelopes.ts';
import { masterActive, masterChain, masterGain } from '../core/master.ts';
import { TICKS_PER_SECOND, sampleTicks, type Ticks } from '../core/time.ts';
import type { PcmCache } from './pcm.ts';
import { needsRun, runDone, runReady, runReadyEnd, type PitchCache } from './pitch.ts';
import { dryPast, fallbackFx, type EventFxCache } from './eventFx.ts';

/** Peaks above this level (−1 dBFS) are softly limited toward full scale. */
const CLIP_KNEE = 0.891;

/** Identity up to the knee, then a tanh curve approaching ±1. Continuous with slope 1 at the knee. */
export function softClip(x: number): number {
  const a = Math.abs(x);
  if (a <= CLIP_KNEE) return x;
  const range = 1 - CLIP_KNEE;
  return Math.sign(x) * (CLIP_KNEE + range * Math.tanh((a - CLIP_KNEE) / range));
}

/** Taps on each side of the interpolated position. */
export const HALF_TAPS = 16;
const TAPS = HALF_TAPS * 2;
const PHASES = 4096;
const KAISER_BETA = 8.6;
/** Passband edge as a fraction of the lower rate when converting. */
const CUTOFF = 0.46;

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 30; k++) {
    term *= (x / (2 * k)) ** 2;
    sum += term;
  }
  return sum;
}

const kernels = new Map<number, Float32Array>();

/**
 * Coefficients for every phase: row p holds the taps for fractional position
 * p / PHASES, applied to samples k − HALF_TAPS + 1 … k + HALF_TAPS. `cut` is the
 * cutoff in cycles per source sample. Each row sums to 1 (unity gain at DC).
 */
function kernel(cut: number): Float32Array {
  let t = kernels.get(cut);
  if (t) return t;
  t = new Float32Array((PHASES + 1) * TAPS);
  const norm = besselI0(KAISER_BETA);
  for (let p = 0; p <= PHASES; p++) {
    const frac = p / PHASES;
    let sum = 0;
    for (let j = 0; j < TAPS; j++) {
      const x = j - HALF_TAPS + 1 - frac;
      const w = Math.abs(x) >= HALF_TAPS ? 0 : besselI0(KAISER_BETA * Math.sqrt(1 - (x / HALF_TAPS) ** 2)) / norm;
      const v = x === 0 ? 2 * cut : Math.sin(2 * Math.PI * cut * x) / (Math.PI * x);
      t[p * TAPS + j] = v * w;
      sum += v * w;
    }
    for (let j = 0; j < TAPS; j++) t[p * TAPS + j] /= sum;
  }
  kernels.set(cut, t);
  return t;
}

export interface NeededRange { assetId: Id; i0: number; i1: number }

/**
 * Native sample ranges the mix of [t0, t1) reads, for prefetching. Pitched
 * events are left out: their runs load what they process (`PitchCache`).
 */
/**
 * The time range whose pitched runs and Audio Event FX must be prepared so
 * that [t0, t1) can be mixed: wider than it when a segment-mixed track (a
 * stateful Track FX chain) plays there, because its segments and pre-roll
 * read beyond the range (0.2.2: scan.veg's Track EQ made a render fail).
 */
export function prepareRange(p: Project, t0: Ticks, t1: Ticks): [Ticks, Ticks] {
  let a = t0;
  let b = t1;
  for (const [, [x, y]] of reaches(p, t0, t1)) { a = Math.min(a, x); b = Math.max(b, y); }
  return [Math.max(0, a), b];
}

/** How a chain with memory is mixed (project samples): its segments' length, pre-roll, crossfade and what it needs after them. */
interface Lengths { seg: number; pre: number; xf: number; post: number }
/** The lengths for a chain with `history` seconds of memory that reads `ahead` samples forward. */
export function chainLengths(sr: number, history: number, ahead = 0): Lengths {
  const blocks = Math.min(4, Math.max(1, Math.ceil(history / EQ_SEGMENT)));
  return { seg: EQ_SEGMENT * blocks * sr, pre: Math.round(Math.max(EQ_PREROLL, history) * sr), xf: Math.round(EQ_CROSSFADE * sr), post: ahead };
}
const lengthsOf = (sr: number, chain: readonly AudioEffect[] | undefined): Lengths => chainLengths(sr, chainHistory(chain), chainAhead(chain, sr));

/** A track mixed in segments of its own (a chain with memory); one that changes the pitch is a unit of the event renderer instead (0.3.4). */
const statefulChain = (chain: readonly AudioEffect[] | undefined): boolean => memoryChain(chain) && !stagedChain(chain);

/** A track's chain with its tempo-synced settings at the project's tempo (0.2.5). */
const chainOfTrack = (p: Project, track: Track): AudioEffect[] | undefined => withTempo(track.audioEffects, p.settings);

/** A range widened to whole segments of `len`, their pre-roll and what they read forward (a range that reaches a segment's last moments needs the next one, which it fades into). */
function widen(len: Lengths, t0: Ticks, t1: Ticks, tps: number): [Ticks, Ticks] {
  return [(Math.floor(Math.floor(t0 / tps) / len.seg) * len.seg - len.pre) * tps, (Math.ceil((Math.ceil(t1 / tps) + len.xf) / len.seg) * len.seg + len.post) * tps];
}

/** The master's segments, when its chain has memory. */
function masterLengths(p: Project): Lengths | null {
  const chain = withTempo(masterChain(p.master) ?? undefined, p.settings);
  return chain && memoryChain(chain) ? lengthsOf(p.settings.sampleRate, chain) : null;
}

/**
 * What the mix of [t0, t1) reads, per audio track whose reach is wider than the range: the
 * master's segments and pre-roll (when its chain has memory), then each segment-mixed track's
 * own segments and pre-roll over that — only for tracks with sound there.
 */
function reaches(p: Project, t0: Ticks, t1: Ticks): Map<Track, [Ticks, Ticks]> {
  const sr = p.settings.sampleRate;
  const tps = sampleTicks(sr);
  const ml = masterLengths(p);
  const [a, b] = ml ? widen(ml, t0, t1, tps) : [t0, t1];
  const out = new Map<Track, [Ticks, Ticks]>();
  for (const track of audibleTracks(p, 'audio')) {
    const r: [Ticks, Ticks] = statefulChain(track.audioEffects) ? widen(lengthsOf(sr, chainOfTrack(p, track)), a, b, tps) : [a, b];
    if (r[0] === t0 && r[1] === t1) continue;
    if (eventsInRange(track, r[0], r[1]).length) out.set(track, r);
  }
  return out;
}

export function neededAudio(p: Project, pcm: PcmCache, t0: Ticks, t1: Ticks): NeededRange[] {
  const out: NeededRange[] = [];
  // Segment-mixed tracks (and everything under a master with memory) read their whole segments and pre-roll.
  const wide = reaches(p, t0, t1);
  let u0 = t0;
  let u1 = t1;
  for (const [x, y] of wide.values()) { u0 = Math.min(u0, x); u1 = Math.max(u1, y); }
  for (const { event: e, track } of audioParts(p, u0, u1)) {
    const [r0, r1] = wide.get(track) ?? [t0, t1];
    const r = eventReads(p, pcm, track, e, r0, r1);
    if (r) out.push(r);
  }
  return out;
}

/** What an event without a pitched run reads of its file for the mix of [r0, r1), or null. */
function eventReads(p: Project, pcm: PcmCache, track: Track, e: AudioEvent, r0: Ticks, r1: Ticks): NeededRange | null {
    const rate = pcm.rateOf(e.source.assetId);
    if (!rate || needsRun(e)) return null;
    const past = dryPast(p, track, e);
    if (e.start >= r1 || e.start + e.length + past <= r0) return null;
    const a = sourceTime(e, Math.max(r0, e.start));
    const b = sourceTime(e, Math.min(r1 + past, e.start + e.length + past));
    let [s0, s1] = a <= b ? [a, b] : [b, a + 1];
    const asset = p.assets[e.source.assetId];
    const loop = eventSoundLoop(asset, e);
    if (loop) {
      const w0 = wrapped(loop, s0);
      const end = loop.from + loop.period;
      // Within one pass through what repeats: that part; across a wrap: all of it.
      [s0, s1] = w0 + (s1 - s0) <= end ? [w0, w0 + (s1 - s0)] : [loop.from, end];
    }
    const lead = asset?.audio?.lead ?? 0;
    return { assetId: e.source.assetId, i0: Math.floor((s0 * rate) / TICKS_PER_SECOND) + lead - HALF_TAPS, i1: Math.ceil((s1 * rate) / TICKS_PER_SECOND) + lead + HALF_TAPS + 1 };
}

/**
 * The decoded source at fractional native sample position `pos`, through the
 * band-limited interpolator at the file's own rate (exact at whole samples).
 * Returns false when a needed chunk is not resident.
 */
export function sourceSampleAt(pcm: PcmCache, assetId: Id, rate: number, pos: number, out: [number, number], cutoff = 0.5): boolean {
  let k = Math.floor(pos);
  let phase = Math.round((pos - k) * PHASES);
  if (phase === PHASES) { k++; phase = 0; }
  const read = (i: number) => (i < 0 ? null : pcm.chunkAt(assetId, i, rate));
  if (phase === 0 && cutoff === 0.5) {
    const c = read(k);
    if (k >= 0 && !c) return false;
    out[0] = c ? c.chunk.l[k - c.base] : 0;
    out[1] = c ? c.chunk.r[k - c.base] : 0;
    return true;
  }
  const table = kernel(cutoff);
  let sl = 0;
  let sr = 0;
  // Every tap inside one chunk, as nearly always: it is looked up once.
  const first = k - HALF_TAPS + 1;
  const c0 = read(first);
  if (c0 && first + TAPS <= c0.base + c0.chunk.l.length) {
    const { l, r } = c0.chunk;
    for (let j = 0, i = first - c0.base, row = phase * TAPS; j < TAPS; j++, i++, row++) {
      const w = table[row];
      sl += l[i] * w;
      sr += r[i] * w;
    }
    out[0] = sl;
    out[1] = sr;
    return true;
  }
  for (let j = 0; j < TAPS; j++) {
    const i = k - HALF_TAPS + 1 + j;
    if (i < 0) continue;
    const c = read(i);
    if (!c) return false;
    const w = table[phase * TAPS + j];
    sl += c.chunk.l[i - c.base] * w;
    sr += c.chunk.r[i - c.base] * w;
  }
  out[0] = sl;
  out[1] = sr;
  return true;
}

/**
 * The interpolated value of two sample arrays at fractional index `pos` (zero outside them),
 * through the band-limited interpolator with cutoff `cut` (exact at whole indices when 0.5).
 */
export function interpolateArrays(l: Float32Array, r: Float32Array, pos: number, cut: number, out: [number, number]): void {
  let k = Math.floor(pos);
  let phase = Math.round((pos - k) * PHASES);
  if (phase === PHASES) { k++; phase = 0; }
  const n = l.length;
  if (phase === 0 && cut === 0.5) {
    out[0] = k >= 0 && k < n ? l[k] : 0;
    out[1] = k >= 0 && k < n ? r[k] : 0;
    return;
  }
  const table = kernel(cut);
  let sl = 0;
  let sr = 0;
  for (let j = 0; j < TAPS; j++) {
    const i = k - HALF_TAPS + 1 + j;
    if (i < 0 || i >= n) continue;
    const w = table[phase * TAPS + j];
    sl += l[i] * w;
    sr += r[i] * w;
  }
  out[0] = sl;
  out[1] = sr;
}

const NO_FADES: Fades = { fadeIn: 0, fadeOut: 0 };

/**
 * An event's dry sound for Audio Event FX: its source as read by the mix (rate, direction, pitch,
 * channels) at gain 1 and without fades, added to `L`/`R` for `frames` project samples from
 * project sample `start`. Returns true if needed audio was not ready.
 */
export function mixDry(p: Project, pcm: PcmCache, pitch: PitchCache | null, track: Track, e: AudioEvent, start: number, frames: number, L: Float32Array, R: Float32Array): boolean {
  const tps = sampleTicks(p.settings.sampleRate);
  return mixEvent(p, pcm, pitch, null, track, e, NO_FADES, 1, start * tps, tps, frames, L, R, true);
}

/** An event with Audio Event FX: its processed unit at `gain` with its fades. */
function mixFxEvent(p: Project, pcm: PcmCache, pitch: PitchCache | null, fx: EventFxCache, track: Track, e: AudioEvent, fades: Fades, gain: number, t0: Ticks, tps: number, frames: number, L: Float32Array, R: Float32Array): boolean | null {
  const unit = fx.unit(p, track, e);
  if (!unit) return null;
  const end = e.start + e.length;
  const i0 = Math.max(0, Math.ceil((e.start - t0) / tps));
  const i1 = Math.min(frames, Math.ceil((end - t0) / tps));
  if (i1 <= i0) return false;
  const windows = audioFadeWindows(e, fades);
  const fadeInEnd = e.start + windows.fadeIn;
  const fadeOutStart = end - windows.fadeOut;
  const s0 = Math.round(t0 / tps);
  return fx.read(p, pcm, pitch, unit, s0 + i0 - unit.u0, i1 - i0, (j, l, r) => {
    const i = i0 + j;
    const t = t0 + i * tps;
    let g = gain;
    if (t < fadeInEnd || t >= fadeOutStart) g *= audioFadeGain(e, fades, t);
    L[i] += l * g;
    R[i] += r * g;
  });
}

/**
 * Adds one event (at `gain`, with its fades) to `L`/`R` for `frames` project samples from tick
 * `t0`. Returns true if needed audio was not yet decoded or processed (that part is silent).
 * An event with Audio Event FX is read from its processed unit (`eventFx.ts`); `dry` reads the
 * source itself (gain as given, no fades) for that processing.
 */
function mixEvent(p: Project, pcm: PcmCache, pitch: PitchCache | null, fx: EventFxCache | null, track: Track, e: AudioEvent, fades: Fades, gain: number, t0: Ticks, tps: number, frames: number, L: Float32Array, R: Float32Array, dry = false): boolean {
  if (gain === 0) return false;
  if (!dry && e.effects?.length) {
    const done = mixFxEvent(p, pcm, pitch, fx ?? fallbackFx, track, e, fades, gain, t0, tps, frames, L, R);
    if (done !== null) return done;
  }
  const sr = p.settings.sampleRate;
  const assetId = e.source.assetId;
  const rate = pcm.rateOf(assetId);
  if (!rate) return false;
  let missing = false;
  const end = e.start + e.length;
  // Nothing is heard outside the subclip an event plays, whatever its file has there.
  const [heard, over] = clipHeard(e);
  const i0 = Math.max(0, Math.ceil((Math.max(heard, e.start) - t0) / tps));
  const i1 = Math.min(frames, Math.ceil((Math.min(over, end) - t0) / tps));
  const nativeTicks = TICKS_PER_SECOND / rate;
  const windows = audioFadeWindows(e, fades);
  const fadeInEnd = dry ? -Infinity : e.start + windows.fadeIn;
  const fadeOutStart = dry ? Infinity : end - windows.fadeOut;
  const sameRate = rate === sr;
  // A pitched event reads its processed run: one buffer indexed from the run's first
  // sample, zero outside the run and missing where processing has not arrived yet.
  const processed = needsRun(e);
  const run = processed ? pitch?.lookup(p, track, e) ?? null : null;
  if (processed && !run) return true;
  // A run of a retimed event is indexed in timeline time; other retimed events read their source line directly.
  const retimed = isRetimed(e);
  // Read faster than its rate (a tape-like rate above 1), the source is band-limited below the
  // project's Nyquist frequency as it would be at that speed.
  const speed = retimed && !run ? Math.max(1, e.rate ?? 1) : 1;
  const cut = sameRate && speed === 1 ? 0.5 : (CUTOFF * Math.min(1, sr / rate)) / speed;
  const table = kernel(cut);
  const asset = p.assets[assetId];
  const loop = run ? null : eventSoundLoop(asset, e);
  const [from, period] = loop ? [loop.from, loop.period] : [0, 0];
  // A run starts at its own first sample; the file's sound starts after its encoder's silence.
  const shift = run ? run.i0 : -(asset?.audio?.lead ?? 0);
  // The samples of the subclip an event is held to: the interpolator reads none beside them.
  const own = run ? null : clipEnds(e);
  const [tap0, tap1] = own ? own.map((s) => Math.ceil((s - REVERSE_FRAME_BIAS / 2) / nativeTicks) - shift) : [-Infinity, Infinity];
  let cached: ReturnType<PcmCache['chunkAt']> = null;
  const whole = run ? { chunk: { l: run.l, r: run.r, lastUsed: 0 }, base: 0 } : null;
  const chunkFor = (i: number): ReturnType<PcmCache['chunkAt']> => {
    if (whole) return runReady(run!, i) ? whole : null;
    if (!cached || i < cached.base || i >= cached.base + cached.chunk.l.length) cached = pcm.chunkAt(assetId, i, rate);
    return cached;
  };
  const at = (ch: 0 | 1, i: number): number => {
    if (i < 0 || (run && i >= run.n) || i < tap0 || i >= tap1) return 0;
    const c = chunkFor(i);
    if (!c) { missing = true; return 0; }
    return (ch === 0 ? c.chunk.l : c.chunk.r)[i - c.base];
  };
  // Event › Channels: 0 both, 1 left only, 2 right only, 3 combine, 4 swap.
  const route = e.channels === 'left' ? 1 : e.channels === 'right' ? 2 : e.channels === 'combine' ? 3 : e.channels === 'swap' ? 4 : 0;
  // Invert phase (0.3.4): as the source is read, so before the event's own FX (which are read through here too).
  const invert = !!e.invertPhase;
  const put = (i: number, a: number, b: number, g: number) => {
    if (invert) { a = -a; b = -b; }
    if (route === 1) b = a;
    else if (route === 2) a = b;
    else if (route === 3) a = b = (a + b) / 2;
    else if (route === 4) { const x = a; a = b; b = x; }
    L[i] += a * g;
    R[i] += b * g;
  };
  for (let i = i0; i < i1; i++) {
    const t = t0 + i * tps;
    let s = run && retimed ? t : sourceTime(e, t);
    if (loop) s = from + ((((s - from) % period) + period) % period);
    const pos = s / nativeTicks - shift;
    let k = Math.floor(pos);
    let phase = Math.round((pos - k) * PHASES);
    if (phase === PHASES) { k++; phase = 0; }
    let g = gain;
    if (t < fadeInEnd || t >= fadeOutStart) g *= audioFadeGain(e, fades, t);
    if (cut === 0.5 && phase === 0) {
      if (route || invert) put(i, at(0, k), at(1, k), g);
      else { L[i] += at(0, k) * g; R[i] += at(1, k) * g; }
      continue;
    }
    const first = k - HALF_TAPS + 1;
    const row = phase * TAPS;
    let sl = 0;
    let sr2 = 0;
    // Fast path: every tap inside the current chunk (for a run: inside its processed part).
    const c0 = first >= 0 && first >= tap0 && first + TAPS <= tap1 ? chunkFor(first) : null;
    if (c0 && first + TAPS <= (run ? runReadyEnd(run, first) : c0.base + c0.chunk.l.length)) {
      const cl = c0.chunk.l;
      const cr = c0.chunk.r;
      const o = first - c0.base;
      for (let j = 0; j < TAPS; j++) {
        const c = table[row + j];
        sl += cl[o + j] * c;
        sr2 += cr[o + j] * c;
      }
    } else {
      for (let j = 0; j < TAPS; j++) {
        const c = table[row + j];
        sl += at(0, first + j) * c;
        sr2 += at(1, first + j) * c;
      }
    }
    if (route || invert) put(i, sl, sr2, g);
    else { L[i] += sl * g; R[i] += sr2 * g; }
  }
  return missing;
}

/** Effects that silence leaves exactly as they start (no oscillator, no level detector), while their settings stand still. */
const QUIET = new Set<AudioEffect['kind']>(['gain', 'pan', 'eq', 'track-eq', 'distortion', 'express-distortion', 'express-distortion-2', 'reverb', 'smooth-enhance', 'express-delay', 'simple-delay']);

/** Segment-mixed tracks: segment length, pre-roll and crossfade in seconds (the shortest; longer histories lengthen them: `chainLengths`). */
export const EQ_SEGMENT = 4;
export const EQ_PREROLL = 1;
export const EQ_CROSSFADE = 0.02;

/**
 * One segment of a chain with memory: its samples, and the end of its pre-roll (`leadL`, `leadR`),
 * which the segment before fades into. `joined`: its own end is already faded into the next one.
 */
interface Segment { l: Float32Array; r: Float32Array; leadL: Float32Array; leadR: Float32Array; joined: boolean; missing: boolean; at: number; /** What making it took, in ms. */ cost: number; /** Master segments: the tracks' levels, when they were metered. */ tape?: TrackTape }
/**
 * Processed segments per track version (tracks are immutable: an edit makes a new one) and media
 * table (looping, replaced or relinked media changes it) and the chain as processed (the
 * project's tempo changes it where a setting is synced).
 */
const segments = new WeakMap<Track, { assets: Project['assets']; chain: readonly AudioEffect[]; map: Map<string, Segment> }>();
/** Seconds of processed segments kept per track (at least two segments). */
const KEEP_SECONDS = 24;

/** A track's events summed (event gain, fades; before its chain and volume) over `frames` samples from project sample `start`. */
export function mixTrack(p: Project, pcm: PcmCache, pitch: PitchCache | null, fx: EventFxCache | null, track: Track, start: number, frames: number, l: Float32Array, r: Float32Array): boolean {
  const tps = sampleTicks(p.settings.sampleRate);
  const t0 = start * tps;
  let missing = false;
  for (const e of eventsInRange(track, t0, t0 + frames * tps)) missing = mixEvent(p, pcm, pitch, fx, track, e as AudioEvent, eventFades(track, e.id), eventLevel(e as AudioEvent), t0, tps, frames, l, r) || missing;
  return missing;
}

/** Segment `k` of a segment-mixed track (after its chain, before its volume), good up to sample `upTo` of it. */
function trackSegment(p: Project, pcm: PcmCache, pitch: PitchCache | null, fx: EventFxCache | null, track: Track, k: number, upTo: number): Segment {
  const sr = p.settings.sampleRate;
  const key = `${sr}:${k}`;
  const chain = chainOfTrack(p, track)!;
  let entry = segments.get(track);
  if (entry && (entry.assets !== p.assets || entry.chain !== chain)) entry = undefined;
  let cache = entry?.map;
  const len = lengthsOf(sr, chain);
  let sg = cache?.get(key);
  const tps = sampleTicks(sr);
  if (sg && again(sg, () => trackReady(p, pcm, pitch, fx, track, k * len.seg - len.pre, (k + 1) * len.seg + len.post))) sg = undefined;
  if (!sg) {
    sg = segmentRun(len, k, chain, tps, (a, n, inL, inR) => {
      const missing = mixTrack(p, pcm, pitch, fx, track, a, n, inL, inR);
      // Polarity comes before the Track FX.
      if (track.invertPhase) for (let i = 0; i < n; i++) { inL[i] = -inL[i]; inR[i] = -inR[i]; }
      return missing;
    });
    if (!cache) { cache = new Map(); segments.set(track, { assets: p.assets, chain, map: cache }); }
  }
  cache!.delete(key);
  cache!.set(key, sg);
  while (cache!.size > Math.max(2, Math.floor((KEEP_SECONDS * sr) / len.seg))) cache!.delete(cache!.keys().next().value!);
  if (!sg.joined && upTo > len.seg - len.xf) join(sg, trackSegment(p, pcm, pitch, fx, track, k + 1, 0), len);
  return sg;
}

/**
 * Whether a segment that lacked audio is to be made again: once all of it is there, and before that
 * only now and then, for the part that came meanwhile (0.3.4). It was every quarter of a second: with
 * hundreds of pitched events still being processed, making the same seconds over and over took the
 * very thread their sound arrives on, and playback went silent and stood still.
 */
function again(sg: Segment, ready: () => boolean): boolean {
  if (!sg.missing) return false;
  const since = performance.now() - sg.at;
  if (since < 250) return false;
  if (since >= Math.max(1000, 10 * sg.cost)) return true;
  const last = asked.get(sg) ?? 0;
  if (performance.now() - last < 250) return false;
  asked.set(sg, performance.now());
  return ready();
}
/** When each waiting segment (or, before it exists, its track's version) was last asked about: asking costs a look at every event in it. */
const asked = new WeakMap<object, number>();

/** Whether everything a track's events read over project samples [s0, s1) is decoded and processed. */
function trackReady(p: Project, pcm: PcmCache, pitch: PitchCache | null, fx: EventFxCache | null, track: Track, s0: number, s1: number): boolean {
  const tps = sampleTicks(p.settings.sampleRate);
  for (const x of eventsInRange(track, s0 * tps, s1 * tps)) {
    const e = x as AudioEvent;
    if (eventLevel(e) === 0 || !pcm.rateOf(e.source.assetId)) continue;
    if (e.effects?.length && fx) { if (!fx.ready(p, track, e, s0, s1)) return false; continue; }
    if (needsRun(e)) {
      const run = pitch?.lookup(p, track, e);
      if (pitch && (!run || !runDone(run))) return false;
      continue;
    }
    const r = eventReads(p, pcm, track, e, s0 * tps, s1 * tps);
    // (Tests' stand-ins for the cache do not say: theirs is all there.)
    if (r && !(pcm.resident?.(r.assetId, r.i0, r.i1) ?? true)) return false;
  }
  return true;
}

/** The same for every audible track, those mixed in segments by the segments they have. */
function tracksReady(p: Project, pcm: PcmCache, pitch: PitchCache | null, fx: EventFxCache | null, s0: number, s1: number): boolean {
  const sr = p.settings.sampleRate;
  for (const track of audibleTracks(p, 'audio')) {
    if (track.volume <= 0) continue;
    if (stagedChain(track.audioEffects)) { if (fx && !fx.ready(p, track, null, s0, s1)) return false; continue; }
    if (!statefulChain(track.audioEffects)) { if (!trackReady(p, pcm, pitch, fx, track, s0, s1)) return false; continue; }
    const chain = chainOfTrack(p, track)!;
    const len = lengthsOf(sr, chain);
    const entry = segments.get(track);
    for (let k = Math.floor(s0 / len.seg); k * len.seg < s1; k++) {
      if (!eventsInRange(track, (k * len.seg - len.pre) * sampleTicks(sr), ((k + 1) * len.seg + len.post) * sampleTicks(sr)).length) continue;
      const sg = entry && entry.assets === p.assets && entry.chain === chain ? entry.map.get(`${sr}:${k}`) : undefined;
      if (sg?.missing || (!sg && !trackReady(p, pcm, pitch, fx, track, k * len.seg - len.pre, (k + 1) * len.seg + len.post))) return false;
    }
  }
  return true;
}

/**
 * Makes one processed segment that the mix of [t0, t1) will read and that is not there yet: a
 * segment-mixed track's, or the master's (0.3.4). Playback calls it ahead of time, one segment a
 * turn; until then each was made when its first sample was due, up to 16 seconds of a track (and all
 * such tracks at once) while the sound ran out. The segments are the same ones, by the same code:
 * only when they are made changes. 'waiting': what is left still waits for audio.
 */
export function warmSegment(p: Project, pcm: PcmCache, pitch: PitchCache | null, fx: EventFxCache | null, t0: Ticks, t1: Ticks, metered = false): 'made' | 'waiting' | 'done' {
  const sr = p.settings.sampleRate;
  const tps = sampleTicks(sr);
  const [s0, s1] = [Math.max(0, Math.floor(t0 / tps)), Math.ceil(t1 / tps)];
  const ml = p.master && masterActive(p) ? masterLengths(p) : null;
  // What the master's segments read of the tracks is wider than what is heard.
  const [a, b] = ml ? [Math.floor(s0 / ml.seg) * ml.seg - ml.pre, Math.ceil((s1 + ml.xf) / ml.seg) * ml.seg + ml.post] : [s0, s1];
  let waiting = false;
  for (const track of audibleTracks(p, 'audio')) {
    if (track.volume <= 0 || !statefulChain(track.audioEffects)) continue;
    const chain = chainOfTrack(p, track)!;
    const len = lengthsOf(sr, chain);
    const entry = segments.get(track);
    const have = entry && entry.assets === p.assets && entry.chain === chain ? entry.map : null;
    // More than are kept at once would push each other out for ever: those are made when due.
    if (Math.ceil((b + len.xf) / len.seg) - Math.floor(a / len.seg) > Math.max(2, Math.floor((KEEP_SECONDS * sr) / len.seg))) continue;
    for (let k = Math.floor(a / len.seg); k * len.seg < b + len.xf; k++) {
      const sg = have?.get(`${sr}:${k}`);
      if (sg && !sg.missing) continue;
      if (!eventsInRange(track, (k * len.seg - len.pre) * tps, ((k + 1) * len.seg + len.post) * tps).length) continue;
      const now = performance.now();
      if (now - (asked.get(sg ?? track) ?? 0) < 250) { waiting = true; continue; }
      asked.set(sg ?? track, now);
      if (!trackReady(p, pcm, pitch, fx, track, k * len.seg - len.pre, (k + 1) * len.seg + len.post)) { waiting = true; continue; }
      have?.delete(`${sr}:${k}`);
      asked.delete(track);
      trackSegment(p, pcm, pitch, fx, track, k, 0);
      return 'made';
    }
  }
  if (ml && !waiting) {
    const one = new Float32Array(1);
    for (let k = Math.floor(s0 / ml.seg); k * ml.seg < s1 + ml.xf; k++) {
      const entry = masterSegments.get(p.tracks);
      const sg = entry?.assets === p.assets ? entry.map.get(k) : undefined;
      if (sg && !sg.missing && (!metered || sg.tape)) continue;
      const now = performance.now();
      if (now - (asked.get(sg ?? p.tracks) ?? 0) < 250) { waiting = true; continue; }
      asked.set(sg ?? p.tracks, now);
      if (!tracksReady(p, pcm, pitch, fx, k * ml.seg - ml.pre, (k + 1) * ml.seg + ml.post)) { waiting = true; continue; }
      if (sg) entry!.map.delete(k);
      asked.delete(p.tracks);
      const at = Math.max(0, k * ml.seg);
      mixMaster(p, pcm, at, 1, one, new Float32Array(1), pitch, fx, metered ? new TrackTape(at, 1) : null);
      return 'made';
    }
  }
  return waiting ? 'waiting' : 'done';
}

/**
 * Segment `k` of a chain with memory: its input over the segment, its pre-roll and what it reads
 * forward (`input` fills it and says whether audio was missing), the chain run from silence at the
 * pre-roll's start. Its last `xf` samples are still to be faded into the next segment (`join`).
 */
function segmentRun(len: Lengths, k: number, chain: readonly AudioEffect[], tps: number, input: (a: number, n: number, l: Float32Array, r: Float32Array) => boolean): Segment {
  const began = performance.now();
  const { seg, pre, xf, post } = len;
  const n = pre + seg + post;
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  const missing = input(k * seg - pre, n, l, r);
  // Silence before the first sound leaves these effects as they start (0.2.5): the run begins there (on the automation grid).
  let from = 0;
  if (chain.every((fx) => fx.bypass || (!fx.anim && QUIET.has(fx.kind)))) {
    let i = 0;
    while (i < n && l[i] === 0 && r[i] === 0) i++;
    const a = k * seg - pre;
    from = Math.max(0, Math.floor((a + i) / 4096) * 4096 - a);
    if (i === n) from = n;
  }
  if (from < n) applyAudioChain(chain, k * seg - pre + from, n - from, tps, l.subarray(from), r.subarray(from));
  return { l: l.slice(pre, pre + seg), r: r.slice(pre, pre + seg), leadL: l.slice(pre - xf, pre), leadR: r.slice(pre - xf, pre), joined: false, missing, at: performance.now(), cost: performance.now() - began };
}

/**
 * Fades a segment's end into the next segment's own run over the same samples, so every sample is
 * a fixed function of project time. Done when the end is first read (0.2.5): a seek waits for one
 * run instead of one and the next one's pre-roll, and the next segment is then already there.
 */
function join(sg: Segment, next: Segment, len: Lengths): void {
  const { seg, xf } = len;
  for (let j = 0, i = seg - xf; j < xf; i++, j++) {
    const w = (j + 0.5) / xf;
    sg.l[i] = sg.l[i] * (1 - w) + next.leadL[j] * w;
    sg.r[i] = sg.r[i] * (1 - w) + next.leadR[j] * w;
  }
  sg.joined = true;
  sg.missing ||= next.missing;
}

/**
 * Whether a track's sound needs its own bus for what comes after its events:
 * polarity, an active volume, pan or mute envelope, or a pan that changes
 * the sound (0.2.2).
 */
export function trackNeedsPost(track: Track): boolean {
  if (track.invertPhase) return true;
  const env = track.envelopes;
  if (env && (activeEnvelope(env, 'volume') || activeEnvelope(env, 'pan') || activeEnvelope(env, 'mute'))) return true;
  const mode = track.panType ?? 'balance-0';
  return (track.pan ?? 0) !== 0 || !panCenterIsIdentity(mode);
}

const postScratch: { vol: Float32Array; pan: Float32Array; mute: Float32Array } = { vol: new Float32Array(0), pan: new Float32Array(0), mute: new Float32Array(0) };
const grow = (a: Float32Array, n: number): Float32Array => (a.length >= n ? a : new Float32Array(n));
const panM = new Float64Array(4);

/**
 * A track bus after its Track FX, added into `l`/`r`: the volume (trim ×
 * envelope), the mute envelope, then the pan (trim + envelope, clamped) by
 * the track's pan type — every sample evaluated, so automation never steps
 * (`envelopes.ts` for how trims and envelopes combine).
 */
function addTrackOut(track: Track, start: number, frames: number, tps: number, inL: Float32Array, inR: Float32Array, inOffset: number, l: Float32Array, r: Float32Array, at: number, tape: TrackTape | null = null): void {
  if (!tape) { sendTrack(track, start, frames, tps, inL, inR, inOffset, l, r, at); return; }
  // Metered (0.2.5): the same run in the tape's windows, each with its peaks.
  for (let i = 0; i < frames;) {
    const s = start + i;
    const n = Math.min(frames - i, tape.next(s) - s);
    sent[0] = sent[1] = 0;
    sendTrack(track, s, n, tps, inL, inR, inOffset + i, l, r, at + i);
    tape.put(track.id, s, sent[0], sent[1]);
    i += n;
  }
}

/** The highest |sample| `sendTrack` added to each channel since it was last cleared. */
const sent = new Float64Array(2);

/**
 * What each audio track sends to the Master Bus, as peaks over windows of project time (0.2.5):
 * measured where the mix adds it, after its Track FX, volume, mute envelope and pan, so metering
 * mixes nothing twice. Mixes made ahead (the Master FX's segments) keep theirs with them, so a
 * meter shows what is heard, not what was mixed last.
 */
export class TrackTape {
  static readonly WINDOW = 2048;
  readonly start: number;
  readonly frames: number;
  readonly tracks = new Map<Id, Float32Array>();
  constructor(start: number, frames: number) { this.start = start; this.frames = frames; }
  /** The sample after `s` where its window ends (or the tape's start, before it). */
  next(s: number): number { return s < this.start ? this.start : s >= this.start + this.frames ? Infinity : Math.min(this.start + this.frames, this.start + (Math.floor((s - this.start) / TrackTape.WINDOW) + 1) * TrackTape.WINDOW); }
  put(id: Id, s: number, l: number, r: number): void {
    if (s < this.start || s >= this.start + this.frames) return;
    let a = this.tracks.get(id);
    if (!a) { a = new Float32Array(2 * Math.ceil(this.frames / TrackTape.WINDOW)); this.tracks.set(id, a); }
    const k = 2 * Math.floor((s - this.start) / TrackTape.WINDOW);
    if (l > a[k]) a[k] = l;
    if (r > a[k + 1]) a[k + 1] = r;
  }
  /** Adds the peaks of the windows touching [from, to) to `out` (the highest wins). */
  read(from: number, to: number, out: Map<Id, [number, number]>): void {
    const k0 = Math.max(0, Math.floor((from - this.start) / TrackTape.WINDOW));
    const k1 = Math.min(Math.ceil(this.frames / TrackTape.WINDOW), Math.ceil((to - this.start) / TrackTape.WINDOW));
    for (const [id, a] of this.tracks) {
      let [l, r] = out.get(id) ?? [0, 0];
      for (let k = k0; k < k1; k++) { if (a[2 * k] > l) l = a[2 * k]; if (a[2 * k + 1] > r) r = a[2 * k + 1]; }
      out.set(id, [l, r]);
    }
  }
}

function sendTrack(track: Track, start: number, frames: number, tps: number, inL: Float32Array, inR: Float32Array, inOffset: number, l: Float32Array, r: Float32Array, at: number): void {
  let pl = sent[0];
  let pr = sent[1];
  const t0 = start * tps;
  const env = track.envelopes;
  const vol = activeEnvelope(env, 'volume');
  const pan = activeEnvelope(env, 'pan');
  const mute = activeEnvelope(env, 'mute');
  const trim = track.volume;
  const panTrim = track.pan ?? 0;
  const mode = track.panType ?? 'balance-0';
  if (vol) { postScratch.vol = grow(postScratch.vol, frames); envelopeRun(vol, t0, tps, postScratch.vol, frames); }
  if (mute) { postScratch.mute = grow(postScratch.mute, frames); envelopeRun(mute, t0, tps, postScratch.mute, frames); }
  if (pan) { postScratch.pan = grow(postScratch.pan, frames); envelopeRun(pan, t0, tps, postScratch.pan, frames); }
  const V = postScratch.vol;
  const M = postScratch.mute;
  const P = postScratch.pan;
  const panning = !!pan || panTrim !== 0 || !panCenterIsIdentity(mode);
  if (panning && !pan) panInto(panTrim, mode, panM);
  for (let i = 0; i < frames; i++) {
    let g = trim;
    if (vol) g *= V[i];
    if (mute) g *= M[i];
    const a = inL[inOffset + i] * g;
    const b = inR[inOffset + i] * g;
    let x = a;
    let y = b;
    if (panning) {
      if (pan) panInto(panTrim + P[i], mode, panM);
      x = panM[0] * a + panM[1] * b;
      y = panM[2] * a + panM[3] * b;
    }
    l[at + i] += x;
    r[at + i] += y;
    const ax = x < 0 ? -x : x;
    const ay = y < 0 ? -y : y;
    if (ax > pl) pl = ax;
    if (ay > pr) pr = ay;
  }
  sent[0] = pl;
  sent[1] = pr;
}

/** What a mix measured before the safety stage (0.2.4): for meters and overload indication, never applied. */
export interface MixMeter {
  /** The highest |sample| of each channel. */
  peak: [number, number];
  /** Samples above full scale (|x| > 1). */
  over: number;
  /** Samples the safety stage changed (above its knee, −1 dBFS). */
  limited: number;
  /** The highest |sample| each audio track sent to the Master Bus (0.2.5); absent when tracks are not metered. */
  tracks?: Map<Id, [number, number]>;
}

export const newMeter = (tracks = false): MixMeter => ({ peak: [0, 0], over: 0, limited: 0, ...(tracks ? { tracks: new Map<Id, [number, number]>() } : {}) });

/**
 * Mixes `frames` project samples starting at project sample `start` into
 * `l` and `r` (overwritten): the tracks' unclipped sum, the Master Bus, then
 * the safety clipper. Returns true if any needed audio was not yet decoded or
 * processed (that part is silent). `meter`, when given, gathers the levels
 * before the safety stage.
 */
export function mixInto(p: Project, pcm: PcmCache, start: number, frames: number, l: Float32Array, r: Float32Array, pitch: PitchCache | null = null, fx: EventFxCache | null = null, meter: MixMeter | null = null): boolean {
  const tape = meter?.tracks ? new TrackTape(start, frames) : null;
  const missing = p.master && masterActive(p) ? mixMaster(p, pcm, start, frames, l, r, pitch, fx, tape) : mixTracks(p, pcm, start, frames, l, r, pitch, fx, tape);
  if (tape) tape.read(start, start + frames, meter!.tracks!);
  if (meter) {
    let pl = meter.peak[0];
    let pr = meter.peak[1];
    let over = 0;
    let limited = 0;
    for (let i = 0; i < frames; i++) {
      const a = Math.abs(l[i]);
      const b = Math.abs(r[i]);
      if (a > pl) pl = a;
      if (b > pr) pr = b;
      if (a > 1 || b > 1) over++;
      if (a > CLIP_KNEE || b > CLIP_KNEE) limited++;
    }
    meter.peak = [pl, pr];
    meter.over += over;
    meter.limited += limited;
  }
  for (let i = 0; i < frames; i++) {
    l[i] = softClip(l[i]);
    r[i] = softClip(r[i]);
  }
  return missing;
}

/** The faders (static gains times the master volume automation, per sample) on a run from project sample `start`. */
function faders(p: Project, start: number, frames: number, tps: number, l: Float32Array, r: Float32Array): void {
  const m = p.master!;
  const [gl, gr] = masterGain(m);
  const env = activeEnvelope(m.volume ? [m.volume] : undefined, 'volume');
  if (env) {
    postScratch.vol = grow(postScratch.vol, frames);
    envelopeRun(env, start * tps, tps, postScratch.vol, frames);
    const V = postScratch.vol;
    for (let i = 0; i < frames; i++) { l[i] *= gl * V[i]; r[i] *= gr * V[i]; }
  } else if (gl !== 1 || gr !== 1) {
    for (let i = 0; i < frames; i++) { l[i] *= gl; r[i] *= gr; }
  }
}

/** Master segments with memory, per tracks list and the master's settings that shape them. */
const masterSegments = new WeakMap<Track[], { key: string; assets: Project['assets']; map: Map<number, Segment> }>();
const ids = new WeakMap<object, number>();
let nextId = 1;
const idOf = (o: object | undefined): number => { if (!o) return 0; let n = ids.get(o); if (!n) { n = nextId++; ids.set(o, n); } return n; };

/**
 * The Master Bus over a run (0.2.4): Pre-FX faders, the Master FX (in fixed master segments
 * when they have memory, from the tracks' unclipped sum over each segment and its pre-roll),
 * Post-FX faders, then mute. The result is still unclipped.
 */
function mixMaster(p: Project, pcm: PcmCache, start: number, frames: number, l: Float32Array, r: Float32Array, pitch: PitchCache | null, fx: EventFxCache | null, tape: TrackTape | null): boolean {
  const m = p.master!;
  const sr = p.settings.sampleRate;
  const tps = sampleTicks(sr);
  const chain = withTempo(masterChain(m) ?? undefined, p.settings);
  const pre = m.fader === 'pre';
  let missing = false;
  const len = masterLengths(p);
  if (chain && len) {
    // The segments read the sum themselves: nothing is mixed twice.
    const key = `${sr}|${idOf(chain)}|${pre ? `${masterGain(m).join()}|${idOf(m.volume)}` : ''}`;
    let entry = masterSegments.get(p.tracks);
    if (!entry || entry.key !== key || entry.assets !== p.assets) { entry = { key, assets: p.assets, map: new Map() }; masterSegments.set(p.tracks, entry); }
    const segs = entry.map;
    const segment = (k: number): Segment => {
      let sg = segs.get(k);
      // Metering asks for the tracks' levels of a segment mixed without them: it is mixed again, once.
      if (!sg || (tape && !sg.tape) || again(sg, () => tracksReady(p, pcm, pitch, fx, k * len.seg - len.pre, (k + 1) * len.seg + len.post))) {
        const own = tape ? new TrackTape(k * len.seg, len.seg) : null;
        sg = segmentRun(len, k, chain, tps, (a, n, inL, inR) => {
          const miss = mixTracks(p, pcm, a, n, inL, inR, pitch, fx, own);
          if (pre) faders(p, a, n, tps, inL, inR);
          return miss;
        });
        if (own) sg.tape = own;
      }
      segs.delete(k);
      segs.set(k, sg);
      while (segs.size > Math.max(2, Math.floor((KEEP_SECONDS * sr) / len.seg))) segs.delete(segs.keys().next().value!);
      return sg;
    };
    for (let k = Math.floor(start / len.seg); k * len.seg < start + frames; k++) {
      const sg = segment(k);
      const from = Math.max(start, k * len.seg);
      const to = Math.min(start + frames, (k + 1) * len.seg);
      if (!sg.joined && to - k * len.seg > len.seg - len.xf) join(sg, segment(k + 1), len);
      missing = sg.missing || missing;
      if (tape && sg.tape) { const got = new Map<Id, [number, number]>(); sg.tape.read(from, to, got); for (const [id, [a, b]] of got) tape.put(id, from, a, b); }
      l.set(sg.l.subarray(from - k * len.seg, to - k * len.seg), from - start);
      r.set(sg.r.subarray(from - k * len.seg, to - k * len.seg), from - start);
    }
  } else {
    missing = mixTracks(p, pcm, start, frames, l, r, pitch, fx, tape);
    if (pre) faders(p, start, frames, tps, l, r);
    if (chain) applyAudioChain(chain, start, frames, tps, l, r);
  }
  if (!pre) faders(p, start, frames, tps, l, r);
  if (m.mute) { l.fill(0, 0, frames); r.fill(0, 0, frames); }
  return missing;
}

/**
 * The tracks' sum over `frames` project samples from `start`, overwriting `l`/`r`: unclipped
 * floating point (before the Master Bus and the safety stage).
 */
export function mixTracks(p: Project, pcm: PcmCache, start: number, frames: number, l: Float32Array, r: Float32Array, pitch: PitchCache | null = null, fx: EventFxCache | null = null, tape: TrackTape | null = null): boolean {
  l.fill(0, 0, frames);
  r.fill(0, 0, frames);
  const sr = p.settings.sampleRate;
  const tps = sampleTicks(sr);
  const t0 = start * tps;
  const t1 = t0 + frames * tps;
  let missing = false;
  // Tracks with Track FX sum their events here first (event gain only), then go through their chain.
  const buses = new Map<string, { l: Float32Array; r: Float32Array }>();
  for (const { event: e, track, fades } of audioParts(p, t0, t1)) {
    if (statefulChain(track.audioEffects) || stagedChain(track.audioEffects)) continue;
    // (A metered track is summed on its own first, like one with Track FX: the same samples, added in another order.)
    const chain = !!tape || activeChain(track.audioEffects) || trackNeedsPost(track);
    let L = l;
    let R = r;
    if (chain) {
      let bus = buses.get(track.id);
      if (!bus) { bus = { l: new Float32Array(frames), r: new Float32Array(frames) }; buses.set(track.id, bus); }
      L = bus.l;
      R = bus.r;
    }
    missing = mixEvent(p, pcm, pitch, fx, track, e, fades, chain ? eventLevel(e) : eventLevel(e) * track.volume, t0, tps, frames, L, R) || missing;
  }
  for (const [id, bus] of buses) {
    const track = p.tracks.find((x) => x.id === id)!;
    if (track.invertPhase) for (let i = 0; i < frames; i++) { bus.l[i] = -bus.l[i]; bus.r[i] = -bus.r[i]; }
    if (activeChain(track.audioEffects)) applyAudioChain(track.audioEffects, start, frames, tps, bus.l, bus.r);
    addTrackOut(track, start, frames, tps, bus.l, bus.r, 0, l, r, 0, tape);
  }
  // Tracks whose Track FX change the pitch (0.3.4): read from the unit the event renderer makes of the whole track.
  for (const track of audibleTracks(p, 'audio')) {
    if (track.volume <= 0 || !stagedChain(track.audioEffects)) continue;
    const cache = fx ?? fallbackFx;
    const unit = cache.trackUnit(p, track);
    if (start >= unit.n) continue;
    const L = new Float32Array(frames);
    const R = new Float32Array(frames);
    missing = cache.read(p, pcm, pitch, unit, start, frames, (j, a, b) => { L[j] = a; R[j] = b; }) || missing;
    addTrackOut(track, start, frames, tps, L, R, 0, l, r, 0, tape);
  }
  // Segment-mixed tracks: silent exactly when nothing plays from the first segment's pre-roll on
  // (so a tail continues after the last event for as long as the chain's history).
  for (const track of audibleTracks(p, 'audio')) {
    if (track.volume <= 0 || !statefulChain(track.audioEffects)) continue;
    const { seg, pre, post } = lengthsOf(sr, chainOfTrack(p, track));
    const k0 = Math.floor(start / seg);
    if (!eventsInRange(track, (k0 * seg - pre) * tps, t1 + post * tps).length) continue;
    for (let k = k0; k * seg < start + frames; k++) {
      const from = Math.max(start, k * seg);
      const to = Math.min(start + frames, (k + 1) * seg);
      const sg = trackSegment(p, pcm, pitch, fx, track, k, to - k * seg);
      missing = sg.missing || missing;
      if (to > from) addTrackOut(track, from, to - from, tps, sg.l, sg.r, from - k * seg, l, r, from - start, tape);
    }
  }
  return missing;
}
