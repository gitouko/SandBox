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
 */

import type { AudioEvent, Id, Project, TimelineEvent, Track, VideoEvent } from './model.ts';
import { eventEnd } from './model.ts';
import type { Ticks } from './time.ts';
import { isDissolve, transitionProgress, type TransitionSpec } from './transitions.ts';

export interface Fades { fadeIn: Ticks; fadeOut: Ticks }

const NO_FADE: Fades = { fadeIn: 0, fadeOut: 0 };

interface TrackIndex {
  fades: Map<Id, Fades>;
  /** prefixMaxEnd[i] = max end of events[0..i]. */
  prefixMaxEnd: Float64Array;
}

const indexCache = new WeakMap<Track, TrackIndex>();

function trackIndex(track: Track): TrackIndex {
  let ix = indexCache.get(track);
  if (ix) return ix;
  const ev = track.events;
  const fades = new Map<Id, Fades>();
  for (let i = 0; i < ev.length; i++) {
    const a = ev[i];
    const aEnd = eventEnd(a);
    for (let j = i + 1; j < ev.length && ev[j].start < aEnd; j++) {
      const b = ev[j];
      if (crossfades(a, aEnd, b)) {
        const overlap = aEnd - b.start;
        const fa = fades.get(a.id) ?? { ...NO_FADE };
        const fb = fades.get(b.id) ?? { ...NO_FADE };
        fa.fadeOut = Math.max(fa.fadeOut, overlap);
        fb.fadeIn = Math.max(fb.fadeIn, overlap);
        fades.set(a.id, fa);
        fades.set(b.id, fb);
      }
    }
  }
  const prefixMaxEnd = new Float64Array(ev.length);
  let m = -Infinity;
  for (let i = 0; i < ev.length; i++) prefixMaxEnd[i] = m = Math.max(m, eventEnd(ev[i]));
  ix = { fades, prefixMaxEnd };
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
  const { prefixMaxEnd } = trackIndex(track);
  const out: TimelineEvent[] = [];
  for (let i = lo - 1; i >= 0 && prefixMaxEnd[i] > t; i--) if (eventEnd(ev[i]) > t) out.push(ev[i]);
  return out.reverse();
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
  const { prefixMaxEnd } = trackIndex(track);
  const out: TimelineEvent[] = [];
  for (let i = lo - 1; i >= 0 && prefixMaxEnd[i] > t0; i--) if (eventEnd(ev[i]) > t0) out.push(ev[i]);
  return out.reverse();
}

/** Linear fade-in progress (0..1) of an event at t; 1 outside its fade. */
export function fadeInProgress(e: TimelineEvent, f: Fades, t: Ticks): number {
  return f.fadeIn > 0 && t < e.start + f.fadeIn ? Math.max(0, (t - e.start) / f.fadeIn) : 1;
}

/** Linear fade-out progress (0 at fade start .. 1 at the event end); 0 outside its fade. */
export function fadeOutProgress(e: TimelineEvent, f: Fades, t: Ticks): number {
  const s = eventEnd(e) - f.fadeOut;
  return f.fadeOut > 0 && t >= s ? Math.min(1, (t - s) / f.fadeOut) : 0;
}

/** Equal-power gain from crossfades: sin on the way in, cos on the way out. */
export function crossfadeGain(e: TimelineEvent, f: Fades, t: Ticks): number {
  return Math.sin((Math.PI / 2) * fadeInProgress(e, f, t)) * Math.cos((Math.PI / 2) * fadeOutProgress(e, f, t));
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
  return { fadeIn: Math.min(e.length, Math.max(d.fadeIn, e.fadeIn ?? 0)), fadeOut: Math.min(e.length, e.fadeOut ?? 0) };
}

/** How a video event combines with what is below it at time t. */
export function videoLayer(track: Track, e: VideoEvent, t: Ticks): VideoLayer {
  const f = videoFades(track, e);
  const u = fadeInProgress(e, f, t);
  const out = fadeOutProgress(e, f, t);
  if (u >= 1 && out <= 0) return { event: e, track, mode: 'over', weight: 1 };
  const steps: TransitionStep[] = [];
  if (u < 1) steps.push({ spec: e.transition ?? { kind: 'dissolve', interp: 'linear', params: {} }, p: transitionProgress(e.transition, u), exit: false });
  if (out > 0) steps.push({ spec: e.transitionOut ?? { kind: 'dissolve', interp: 'linear', params: {} }, p: transitionProgress(e.transitionOut, out), exit: true });
  // A dissolving fade-in alone is the constant-weight blend 0.1.2 used (identical pixels).
  if (steps.length === 1 && !steps[0].exit && isDissolve(steps[0].spec)) return { event: e, track, mode: 'dissolve', weight: steps[0].p };
  return { event: e, track, mode: 'transition', weight: 1, steps };
}

/** Tracks that contribute output: solo wins over mute within each track type. */
export function audibleTracks(p: Project, type: Track['type']): Track[] {
  const tracks = p.tracks.filter((t) => t.type === type);
  const solo = tracks.some((t) => t.solo);
  return tracks.filter((t) => (solo ? t.solo : !t.mute));
}

/**
 * Video layers at time t, grouped per track, bottom track first. Each track
 * is flattened by the renderer and then drawn over the tracks below with the
 * track's opacity.
 */
export function videoLayers(p: Project, t: Ticks): { track: Track; layers: VideoLayer[] }[] {
  const out: { track: Track; layers: VideoLayer[] }[] = [];
  const tracks = audibleTracks(p, 'video');
  for (let i = tracks.length - 1; i >= 0; i--) {
    const track = tracks[i];
    if (track.volume <= 0) continue;
    const layers: VideoLayer[] = [];
    for (const e of activeEvents(track, t)) layers.push(videoLayer(track, e as VideoEvent, t));
    if (layers.length) out.push({ track, layers });
  }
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
    for (const e of eventsInRange(track, t0, t1)) out.push({ event: e as AudioEvent, track, fades: eventFades(track, e.id) });
  }
  return out;
}
