/**
 * Timeline evaluation: which events are active at a time, how overlapping
 * events crossfade and transition, and how tracks stack. Shared by preview,
 * playback and export so all three render the same thing.
 *
 * Crossfade lengths are derived from overlaps, never stored; whether an
 * overlap crossfades is one explicit relationship stored on the later event
 * (`crossfadeFrom` lists the earlier events it crossfades in from), set when
 * an edit creates the overlap (see `stampCrossfades`). On one track, with
 * events ordered by start:
 * - A later event B *partially* overlapping an earlier event A
 *   (A.start < B.start < A.end < B.end) crossfades over [B.start, A.end) when
 *   A is in B.crossfadeFrom: video fades in with B's transition (a linear
 *   dissolve unless set), audio uses equal-power gains (A cos, B sin).
 * - An event contained in another, or starting at the same time, does not
 *   crossfade; it simply draws on top. (Exception: the halves of a split at
 *   the exact start or end of a crossfade keep it; see `crossfades`.)
 * - With several overlaps, each event's fade-in is its longest crossfading
 *   overlap with an earlier event and its fade-out its longest with a later
 *   one; fades nest in start order. A video event's fade-in transition is
 *   between the track's picture below it (whatever earlier events show) and
 *   the event, so one event has exactly one fade-in, whatever its partners.
 * - Video events may also have explicit entrance (`fadeIn`) and exit
 *   (`fadeOut`) fades against what is below them on the track. The fade-in
 *   window is the longer of the entrance fade and the crossfades.
 * Overlaps that do not crossfade stack: later events draw over earlier ones
 * and overlapping audio is summed.
 *
 * Split chains (0.1.5): the right half of a split is marked `continues`. While
 * it still starts exactly where an event of the same source ends, continuing
 * its source time, the two (and further splits) form a chain that crossfades
 * and fades as the one event it was: the chain's fade-in window starts at its
 * first member with the first member's fade, transition and curve, its exit
 * window ends at its last member with the last member's. Each member applies
 * the part of those windows that falls inside it (`Fades.span`), so a split
 * inside a crossfade or a fade changes nothing in picture or sound. Moving or
 * trimming a half apart ends the chain; the flag then has no effect.
 */

import type { AudioEvent, FadeCurve, Id, Project, TimelineEvent, Track, VideoEvent } from './model.ts';
import { eventEnd, sourceBase, sourceDelta, velocityOf } from './model.ts';
import { stretchKey } from './stretch.ts';
import type { Ticks } from './time.ts';
import { ease } from './anim.ts';
import { compositeTree, playingVideoTracks, trackDepth } from './compositing.ts';
import { activeEnvelope, envelopeAt } from './envelopes.ts';
import { isDissolve, transitionProgress, type TransitionSpec } from './transitions.ts';

/** The chain a split event belongs to: its fade windows are anchored to the chain, not the event. */
export interface ChainSpan {
  start: Ticks;
  end: Ticks;
  first: TimelineEvent;
  last: TimelineEvent;
  /** The members in order. */
  members: TimelineEvent[];
}

/**
 * An event's fade windows. `fadeIn` and `fadeOut` are the crossfade lengths
 * from the event's start and to its end; for a member of a split chain they
 * are the chain's, anchored at `span.start` and `span.end`.
 */
export interface Fades { fadeIn: Ticks; fadeOut: Ticks; span?: ChainSpan }

const NO_FADE: Fades = { fadeIn: 0, fadeOut: 0 };

interface TrackIndex {
  fades: Map<Id, Fades>;
  /** Members of split chains (two or more events) and their chain. */
  chains: Map<Id, ChainSpan>;
  /** For each unit (an event, or a chain by its first member) with a crossfade in: the unit it comes from with the longest overlap. */
  partners: Map<Id, { id: Id; len: Ticks }>;
  /** prefixMaxEnd[i] = max end of events[0..i]. */
  prefixMaxEnd: Float64Array;
}

const indexCache = new WeakMap<Track, TrackIndex>();

/** Same source, continuing: `b` could be the right half of a split of `a` (source time continues across the cut). */
export function continuesFrom(a: TimelineEvent, b: TimelineEvent): boolean {
  if (a.type !== b.type || eventEnd(a) !== b.start || a.offset + a.length !== b.offset) return false;
  // Both clocks continue: the source at the same rate and direction (within the rounding of one split).
  if ((a.rate ?? 1) !== (b.rate ?? 1) || !!a.reverse !== !!b.reverse) return false;
  const [va, vb] = [velocityOf(a), velocityOf(b)];
  if (va !== vb && JSON.stringify(va) !== JSON.stringify(vb)) return false;
  if (Math.abs(sourceBase(a) + sourceDelta(a, a.length) - sourceBase(b)) > 1) return false;
  if (a.type === 'audio' && b.type === 'audio' && ((a.preservePitch ?? true) !== (b.preservePitch ?? true) || stretchKey(a) !== stretchKey(b))) return false;
  const sa = a.source;
  const sb = b.source;
  if (sa.kind !== sb.kind) return false;
  if (sa.kind === 'media') return sa.assetId === (sb as typeof sa).assetId;
  return JSON.stringify(sa) === JSON.stringify(sb);
}

/** Split chains on a track: each `continues` event joined to the event it continues (events sorted by start). */
function findChains(ev: readonly TimelineEvent[]): Map<Id, ChainSpan> {
  const chains = new Map<Id, ChainSpan>();
  if (!ev.some((e) => e.continues)) return chains;
  const endingAt = new Map<Ticks, TimelineEvent[]>();
  const next = new Map<Id, TimelineEvent>();
  const prev = new Map<Id, TimelineEvent>();
  for (const e of ev) {
    if (e.continues) {
      const a = endingAt.get(e.start)?.find((x) => !next.has(x.id) && continuesFrom(x, e));
      if (a) { next.set(a.id, e); prev.set(e.id, a); }
    }
    const end = eventEnd(e);
    endingAt.set(end, [...(endingAt.get(end) ?? []), e]);
  }
  for (const e of ev) {
    if (prev.has(e.id) || !next.has(e.id)) continue;
    const members = [e];
    for (let x = next.get(e.id); x; x = next.get(x.id)) members.push(x);
    const span: ChainSpan = { start: e.start, end: eventEnd(members[members.length - 1]), first: e, last: members[members.length - 1], members };
    for (const m of members) chains.set(m.id, span);
  }
  return chains;
}

function trackIndex(track: Track): TrackIndex {
  let ix = indexCache.get(track);
  if (ix) return ix;
  const ev = track.events;
  const chains = findChains(ev);
  // Crossfades are found between whole chains: each chain stands in as one
  // event (keyed by its first member), carrying every member's relationships.
  let units: readonly TimelineEvent[] = ev;
  const unitOf = (id: Id): Id => chains.get(id)?.first.id ?? id;
  if (chains.size) {
    const from = new Map<Id, Set<Id>>();
    for (const e of ev) {
      if (!e.crossfadeFrom?.length) continue;
      const u = unitOf(e.id);
      const set = from.get(u) ?? new Set<Id>();
      for (const id of e.crossfadeFrom) set.add(unitOf(id));
      from.set(u, set);
    }
    units = ev.flatMap((e) => {
      const c = chains.get(e.id);
      if (c && c.first !== e) return [];
      const f = from.get(e.id);
      const relations = f ? [...f] : undefined;
      return [c ? { ...e, length: c.end - c.start, crossfadeFrom: relations } : (relations ? { ...e, crossfadeFrom: relations } : e)];
    });
  }
  const fades = new Map<Id, Fades>();
  const partners = new Map<Id, { id: Id; len: Ticks }>();
  for (let i = 0; i < units.length; i++) {
    const a = units[i];
    const aEnd = eventEnd(a);
    for (let j = i + 1; j < units.length && units[j].start < aEnd; j++) {
      const b = units[j];
      if (crossfades(a, aEnd, b)) {
        const overlap = aEnd - b.start;
        const fa = fades.get(a.id) ?? { ...NO_FADE };
        const fb = fades.get(b.id) ?? { ...NO_FADE };
        fa.fadeOut = Math.max(fa.fadeOut, overlap);
        if (overlap > fb.fadeIn) partners.set(b.id, { id: a.id, len: overlap });
        fb.fadeIn = Math.max(fb.fadeIn, overlap);
        fades.set(a.id, fa);
        fades.set(b.id, fb);
      }
    }
  }
  // Every member of a chain shares the chain's windows.
  for (const [id, span] of chains) {
    const f = fades.get(span.first.id) ?? NO_FADE;
    fades.set(id, { fadeIn: f.fadeIn, fadeOut: f.fadeOut, span });
  }
  const prefixMaxEnd = new Float64Array(ev.length);
  let m = -Infinity;
  for (let i = 0; i < ev.length; i++) prefixMaxEnd[i] = m = Math.max(m, eventEnd(ev[i]));
  ix = { fades, chains, partners, prefixMaxEnd };
  indexCache.set(track, ix);
  return ix;
}

/**
 * Whether the later-listed `b` crossfades in from `a` (which ends at `aEnd`):
 * `b` has the relationship and partially overlaps `a`. Partial includes
 * sharing one edge with `a` (the same start, or the same end) but not both,
 * which only a split at the exact start or end of a crossfade produces: the
 * relationship carries over to the halves, and the crossfade keeps its window
 * and look. Overlaps created by editing get relationships only when strictly
 * partial (`stampCrossfades`).
 */
function crossfades(a: TimelineEvent, aEnd: Ticks, b: TimelineEvent): boolean {
  const bEnd = eventEnd(b);
  return b.start >= a.start && bEnd >= aEnd && (b.start > a.start || bEnd > aEnd) && b.start < aEnd && !!b.crossfadeFrom?.includes(a.id);
}

export function eventFades(track: Track, id: Id): Fades {
  return trackIndex(track).fades.get(id) ?? NO_FADE;
}

/** The split chain an event belongs to (two or more joined halves), or null. */
export function chainOf(track: Track, id: Id): ChainSpan | null {
  return trackIndex(track).chains.get(id) ?? null;
}

/**
 * The crossfade an event (or its split chain) fades in with, if any: the earlier event (a chain's
 * last member) it crossfades from with the longest overlap, and that overlap.
 */
export function crossfadePartner(track: Track, id: Id): { id: Id; len: Ticks } | null {
  const ix = trackIndex(track);
  const unit = ix.chains.get(id)?.first.id ?? id;
  const pr = ix.partners.get(unit);
  if (!pr) return null;
  return { id: ix.chains.get(pr.id)?.last.id ?? pr.id, len: pr.len };
}

/** Where an event's fade windows are anchored: its own edges, or its chain's. */
function anchors(e: TimelineEvent, f: Fades): [Ticks, Ticks] {
  return f.span ? [f.span.start, f.span.end] : [e.start, eventEnd(e)];
}

/** Events with start <= t < end, in stacking order (bottom first). */
export function activeEvents(track: Track, t: Ticks): TimelineEvent[] {
  const ev = track.events;
  let lo = 0;
  let hi = ev.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ev[mid].start <= t) lo = mid + 1;
    else hi = mid;
  }
  const ix = trackIndex(track);
  const out: TimelineEvent[] = [];
  for (let i = lo - 1; i >= 0 && ix.prefixMaxEnd[i] > t; i--) if (eventEnd(ev[i]) > t) out.push(ev[i]);
  return stacked(ix, out.reverse());
}

/**
 * Stacking order: by start, a split chain's members at their chain's start (the event they were
 * split from), so a half stacks where the original did.
 */
function stacked(ix: TrackIndex, list: TimelineEvent[]): TimelineEvent[] {
  if (!ix.chains.size || list.length < 2) return list;
  const key = (e: TimelineEvent) => ix.chains.get(e.id)?.start ?? e.start;
  return list.map((e, i) => ({ e, i, k: key(e) })).sort((a, b) => a.k - b.k || a.i - b.i).map((x) => x.e);
}

/** Events overlapping [t0, t1), in stacking order, found without scanning the whole track. */
export function eventsInRange(track: Track, t0: Ticks, t1: Ticks): TimelineEvent[] {
  const ev = track.events;
  let lo = 0;
  let hi = ev.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ev[mid].start < t1) lo = mid + 1;
    else hi = mid;
  }
  const ix = trackIndex(track);
  const out: TimelineEvent[] = [];
  for (let i = lo - 1; i >= 0 && ix.prefixMaxEnd[i] > t0; i--) if (eventEnd(ev[i]) > t0) out.push(ev[i]);
  return stacked(ix, out.reverse());
}

/** Linear fade-in progress (0..1) of an event at t; 1 outside its fade. */
export function fadeInProgress(e: TimelineEvent, f: Fades, t: Ticks): number {
  const s = f.span ? f.span.start : e.start;
  return f.fadeIn > 0 && t < s + f.fadeIn ? Math.max(0, (t - s) / f.fadeIn) : 1;
}

/** Linear fade-out progress (0 at fade start .. 1 at the event end); 0 outside its fade. */
export function fadeOutProgress(e: TimelineEvent, f: Fades, t: Ticks): number {
  const s = (f.span ? f.span.end : eventEnd(e)) - f.fadeOut;
  return f.fadeOut > 0 && t >= s ? Math.min(1, (t - s) / f.fadeOut) : 0;
}

/** Equal-power gain from crossfades: sin on the way in, cos on the way out. */
export function crossfadeGain(e: TimelineEvent, f: Fades, t: Ticks): number {
  return Math.sin((Math.PI / 2) * fadeInProgress(e, f, t)) * Math.cos((Math.PI / 2) * fadeOutProgress(e, f, t));
}

/**
 * An audio event's gain from its fades and crossfades at time t. Each edge
 * has one window: its crossfade (equal power) or its explicit fade (its
 * curve), whichever is longer, so a fade on a crossfaded edge only changes
 * the sound once it reaches past the overlap. Without explicit fades this is
 * exactly `crossfadeGain`.
 */
export function audioFadeGain(e: AudioEvent, f: Fades, t: Ticks): number {
  const [start, end] = anchors(e, f);
  const { fin, fout, inCurve, outCurve } = explicitFades(e, f);
  let g = 1;
  if (fin > f.fadeIn) {
    if (t < start + fin) g *= fadeShape(inCurve, Math.max(0, (t - start) / fin));
  } else if (f.fadeIn > 0) g *= Math.sin((Math.PI / 2) * fadeInProgress(e, f, t));
  if (fout > f.fadeOut) {
    if (t >= end - fout) g *= fadeShape(outCurve, Math.max(0, (end - t) / fout));
  } else if (f.fadeOut > 0) g *= Math.cos((Math.PI / 2) * fadeOutProgress(e, f, t));
  return g;
}

/**
 * An event's own (explicit) fades, limited to its length, or for a chain
 * member the chain's: the first member's fade-in and the last member's
 * fade-out, limited to the chain.
 */
export function explicitFades(e: TimelineEvent, f: Fades): { fin: Ticks; fout: Ticks; inCurve: FadeCurve; outCurve: FadeCurve } {
  const first = (f.span?.first ?? e) as AudioEvent;
  const last = (f.span?.last ?? e) as AudioEvent;
  const len = f.span ? f.span.end - f.span.start : e.length;
  return {
    fin: Math.min(len, first.fadeIn ?? 0),
    fout: Math.min(len, last.fadeOut ?? 0),
    inCurve: (first.type === 'audio' ? first.fadeInCurve : undefined) ?? 'linear',
    outCurve: (last.type === 'audio' ? last.fadeOutCurve : undefined) ?? 'linear',
  };
}

/** A fade's gain at `u` (0 silent, 1 full), shaped by one of the keyframe curves. */
export function fadeShape(curve: FadeCurve, u: number): number {
  return ease(curve, Math.min(1, Math.max(0, u)));
}

/** The window over which an audio event's gain is below 1 at each edge: where the mixer must apply `audioFadeGain`. */
export function audioFadeWindows(e: AudioEvent, f: Fades): Fades {
  const [start, end] = anchors(e, f);
  const { fin, fout } = explicitFades(e, f);
  // From the event's own edges: a chain's windows may begin before it or end after it.
  const inEnd = start + Math.max(f.fadeIn, fin);
  const outStart = end - Math.max(f.fadeOut, fout);
  return { fadeIn: Math.min(e.length, Math.max(0, inEnd - e.start)), fadeOut: Math.min(e.length, Math.max(0, eventEnd(e) - outStart)) };
}

/** One transition applied to a layer at a time: its fade-in (entrance) or its exit fade. */
export interface TransitionStep {
  spec: TransitionSpec;
  /** Progress through the curve, 0..1. */
  p: number;
  exit: boolean;
}

export interface VideoLayer {
  event: VideoEvent;
  track: Track;
  /**
   * 'over': drawn over what is below. 'dissolve': below·(1−weight) + this·weight,
   * a dissolving fade-in (the legacy crossfade). 'transition': `steps` combine
   * the event with what is below (fade-in first, then the exit fade).
   */
  mode: 'over' | 'dissolve' | 'transition';
  weight: number;
  steps?: TransitionStep[];
}

/** A video event's fade windows: fade-in from its crossfades and entrance fade, exit from its exit fade; both within the event. */
export function videoFades(track: Track, e: VideoEvent): Fades {
  const d = eventFades(track, e.id);
  if (d.span) {
    // A chain member: the chain's windows, from its first member's entrance fade and its last member's exit fade.
    const { fin, fout } = explicitFades(e, d);
    const len = d.span.end - d.span.start;
    return { fadeIn: Math.min(len, Math.max(d.fadeIn, fin)), fadeOut: Math.min(len, fout), span: d.span };
  }
  return { fadeIn: Math.min(e.length, Math.max(d.fadeIn, e.fadeIn ?? 0)), fadeOut: Math.min(e.length, e.fadeOut ?? 0) };
}

/** The transition styles of an event's fade-in and exit fade: its own, or its chain's (first member in, last member out). */
export function fadeSpecs(e: VideoEvent, f: Fades): { inSpec?: TransitionSpec; outSpec?: TransitionSpec } {
  const first = (f.span?.first ?? e) as VideoEvent;
  const last = (f.span?.last ?? e) as VideoEvent;
  return { inSpec: first.transition, outSpec: last.transitionOut };
}

/** How a video event combines with what is below it at time t. */
export function videoLayer(track: Track, e: VideoEvent, t: Ticks): VideoLayer {
  const f = videoFades(track, e);
  const u = fadeInProgress(e, f, t);
  const out = fadeOutProgress(e, f, t);
  if (u >= 1 && out <= 0) return { event: e, track, mode: 'over', weight: 1 };
  const { inSpec, outSpec } = fadeSpecs(e, f);
  const steps: TransitionStep[] = [];
  if (u < 1) steps.push({ spec: inSpec ?? { kind: 'dissolve', interp: 'linear', params: {} }, p: transitionProgress(inSpec, u), exit: false });
  if (out > 0) steps.push({ spec: outSpec ?? { kind: 'dissolve', interp: 'linear', params: {} }, p: transitionProgress(outSpec, out), exit: true });
  // A dissolving fade-in alone is the constant-weight blend 0.1.2 used (identical pixels).
  if (steps.length === 1 && !steps[0].exit && isDissolve(steps[0].spec)) return { event: e, track, mode: 'dissolve', weight: steps[0].p };
  return { event: e, track, mode: 'transition', weight: 1, steps };
}

/**
 * Tracks that contribute output: for audio, solo wins over mute; for video,
 * the same within each set of compositing siblings, a bypassed parent taking
 * its children with it (`playingVideoTracks`).
 */
export function audibleTracks(p: Project, type: Track['type']): Track[] {
  if (type === 'video') {
    const playing = playingVideoTracks(p);
    return p.tracks.filter((t) => playing.has(t.id));
  }
  const tracks = p.tracks.filter((t) => t.type === type);
  const solo = tracks.some((t) => t.solo);
  return tracks.filter((t) => (solo ? t.solo : !t.mute));
}

/** A video track's composite level at `t`: its Level (the trim) times its Composite Level envelope. */
export function trackLevelAt(track: Track, t: Ticks): number {
  const env = activeEnvelope(track.envelopes, 'level');
  return env ? track.volume * envelopeAt(env, t) : track.volume;
}

/** Whether the track's mute envelope mutes it at `t` (the static mute is separate: `audibleTracks`, `playingVideoTracks`). */
export function envelopeMuted(track: Track, t: Ticks): boolean {
  const env = activeEnvelope(track.envelopes, 'mute');
  return !!env && envelopeAt(env, t) < 0.5;
}

/** A video track's layers at one time, and its compositing children (bottom first, as they are drawn). */
export interface TrackLayers {
  track: Track;
  layers: VideoLayer[];
  children: TrackLayers[];
}

/**
 * The picture at time t as a compositing tree: the playing video tracks
 * (`playingVideoTracks`), bottom first, each with its active layers and its
 * compositing children. A track with nothing to show is left out unless it
 * is a parent whose children show something: its group still composites
 * through it (its own picture is then transparent), or has effects after its
 * Composite point, which work on what is below it. A track at Level 0 shows
 * nothing of its own in any mode.
 */
export function videoTree(p: Project, t: Ticks): TrackLayers[] {
  const playing = playingVideoTracks(p);
  const video = p.tracks.filter((tr) => tr.type === 'video');
  const build = (nodes: ReturnType<typeof compositeTree<Track>>): TrackLayers[] => {
    const out: TrackLayers[] = [];
    for (const n of nodes) {
      const track = n.item;
      // A mute envelope at 0 takes the track out here, with its children, as the static mute does.
      if (!playing.has(track.id) || envelopeMuted(track, t)) continue;
      const children = build(n.children);
      const layers: VideoLayer[] = [];
      if (trackLevelAt(track, t) > 0) for (const e of activeEvents(track, t)) if (!e.mute) layers.push(videoLayer(track, e as VideoEvent, t));
      if (layers.length || children.length || track.postEffects?.some((fx) => !fx.bypass)) out.push({ track, layers, children });
    }
    return out;
  };
  return build(compositeTree(video, trackDepth));
}

/**
 * Video layers at time t, per track, bottom first, with compositing children
 * flattened in drawing order (children before their parent). For callers that
 * need the events in view, not how they composite.
 */
export function videoLayers(p: Project, t: Ticks): { track: Track; layers: VideoLayer[] }[] {
  const out: { track: Track; layers: VideoLayer[] }[] = [];
  const walk = (nodes: TrackLayers[]) => {
    for (const n of nodes) {
      walk(n.children);
      if (n.layers.length) out.push({ track: n.track, layers: n.layers });
    }
  };
  walk(videoTree(p, t));
  return out;
}

export interface AudioPart {
  event: AudioEvent;
  track: Track;
  fades: Fades;
}

/** Audio events overlapping [t0, t1) on audible tracks, with their crossfades. */
export function audioParts(p: Project, t0: Ticks, t1: Ticks): AudioPart[] {
  const out: AudioPart[] = [];
  for (const track of audibleTracks(p, 'audio')) {
    if (track.volume <= 0) continue;
    for (const e of eventsInRange(track, t0, t1)) if (!e.mute) out.push({ event: e as AudioEvent, track, fades: eventFades(track, e.id) });
  }
  return out;
}
