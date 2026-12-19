/**
 * Anchored range selection (Shift+click, and the Select tool's Range): pure functions of the project,
 * shared by the mouse and touch paths so both select exactly the same events.
 */

import type { Id, Project, TimelineEvent, Track } from './model.ts';
import { eventEnd } from './model.ts';
import type { Ticks } from './time.ts';
import { eventsInRange } from './timeline.ts';

/**
 * Where a range starts: the track and time span of the event last clicked or tapped (or a time on a
 * track). Selection-only state, never saved. The track is kept by id, so moving tracks keeps the
 * anchor on its track and deleting that track ends it; `trackIndex` is where the track was last seen.
 */
export interface SelectionAnchor {
  trackId: Id;
  trackIndex: number;
  start: Ticks;
  end: Ticks;
}

export function anchorAt(p: Project, track: Track, e: TimelineEvent): SelectionAnchor {
  return { trackId: track.id, trackIndex: p.tracks.findIndex((t) => t.id === track.id), start: e.start, end: eventEnd(e) };
}

/** The anchor with its track's current place, or null when its track is gone. */
export function resolveAnchor(p: Project, a: SelectionAnchor | null): SelectionAnchor | null {
  if (!a) return null;
  if (p.tracks[a.trackIndex]?.id === a.trackId) return a;
  const i = p.tracks.findIndex((t) => t.id === a.trackId);
  return i < 0 ? null : { ...a, trackIndex: i };
}

/**
 * The events intersecting the time from the anchor's start to `t1` (or from `t0` to the anchor's end,
 * whichever way round they are), on the tracks from the anchor's to `trackIndex`. Without an anchor,
 * the span `t0`–`t1` on that track alone.
 */
export function anchoredRange(p: Project, anchor: SelectionAnchor | null, trackIndex: number, t0: Ticks, t1: Ticks): Id[] {
  const a = anchor ?? { trackIndex, start: t0, end: t1 };
  const i0 = Math.max(0, Math.min(a.trackIndex, trackIndex));
  const i1 = Math.min(p.tracks.length - 1, Math.max(a.trackIndex, trackIndex));
  const [s0, s1] = [Math.min(a.start, t0), Math.max(a.end, t1)];
  const ids: Id[] = [];
  for (let i = i0; i <= i1; i++) for (const e of eventsInRange(p.tracks[i], s0, s1)) if (e.start < s1 && eventEnd(e) > s0) ids.push(e.id);
  return ids;
}
