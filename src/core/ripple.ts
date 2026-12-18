/**
 * Post-edit ripple (Auto Ripple, Ctrl+L): after deleting, cutting, pasting,
 * inserting, trimming or moving events, the events downstream of the edit
 * move by the time the edit removed or added, so the timeline closes or opens
 * up around it. Event keyframes, fades and envelopes are stored relative to
 * their events and move with them; a rippling track's own project-time
 * automation (its envelope points, Track and Parent Motion keys) downstream
 * of the edit moves by the same time (0.2.2).
 *
 * Scopes, as VEGAS names them:
 * - 'tracks': Affected Tracks. Each track where the edit happened ripples by
 *   what the edit did on that track.
 * - 'tracks-markers': Affected Tracks, Bus Tracks, Markers, and Regions.
 *   The same, and markers after the edit move by what the whole edit did.
 * - 'all': All Tracks, Markers, and Regions. Every track and the markers
 *   ripple by what the whole edit did.
 */

import type { Id, Marker, Project, TimelineEvent, Track } from './model.ts';
import { eventEnd } from './model.ts';
import { deleteEvents, expandGroups, moveEvents, trimEvents } from './edit.ts';
import type { Ticks } from './time.ts';

export type RippleScope = 'tracks' | 'tracks-markers' | 'all';

export const RIPPLE_SCOPES: { value: RippleScope; label: string }[] = [
  { value: 'tracks', label: 'Affected Tracks' },
  { value: 'tracks-markers', label: 'Affected Tracks, Markers' },
  { value: 'all', label: 'All Tracks, Markers' },
];

/** A shift: events (and markers) at or after `at` move by `delta`. */
interface Shift { at: Ticks; delta: Ticks }

const sortByStart = (a: TimelineEvent, b: TimelineEvent) => a.start - b.start;

/** Applies `shifts` (in any order) to the events of `track` not in `exclude`. */
function shiftTrack(track: Track, shifts: readonly Shift[], exclude: ReadonlySet<Id>): Track {
  if (!shifts.length) return track;
  let changed = false;
  const events = track.events.map((e) => {
    if (exclude.has(e.id)) return e;
    let d = 0;
    for (const s of shifts) if (e.start >= s.at) d += s.delta;
    if (!d) return e;
    changed = true;
    return { ...e, start: Math.max(0, e.start + d) };
  });
  let out = changed ? { ...track, events: events.sort(sortByStart) } : track;
  // Project-time automation on the track ripples with its events (0.2.2): envelope points and Track and Parent Motion keys downstream of the edit.
  if (track.envelopes) {
    const envs = track.envelopes.map((e) => { const pts = rippleKeys(e.points, shifts); return pts ? { ...e, points: pts } : e; });
    if (envs.some((e, i) => e !== track.envelopes![i])) out = { ...out, envelopes: envs };
  }
  for (const which of ['motion', 'parentMotion'] as const) {
    const m = track[which];
    if (!m) continue;
    const keys = rippleKeys(m.keys, shifts);
    const halo = (h: typeof m.shadow) => { if (!h) return h; const k = rippleKeys(h.keys, shifts); return k ? { ...h, keys: k } : h; };
    const shadow = halo(m.shadow);
    const glow = halo(m.glow);
    if (keys || shadow !== m.shadow || glow !== m.glow) out = { ...out, [which]: { ...m, ...(keys ? { keys } : {}), ...(m.shadow ? { shadow } : {}), ...(m.glow ? { glow } : {}) } };
  }
  return out;
}

/**
 * Keys (or envelope points) at or after each shift's position moved by its
 * delta, as events are; keys inside time a shift closes are removed with it
 * (one key always stays). Null when nothing changes. Keys that land on one
 * time keep the later one.
 */
function rippleKeys<K extends { time: Ticks }>(keys: readonly K[], shifts: readonly Shift[]): K[] | null {
  let changed = false;
  // Time a shift closes takes its automation with it (one key always stays).
  const inGap = (t: Ticks) => shifts.some((s) => s.delta < 0 && t >= s.at + s.delta && t < s.at);
  let kept = keys.filter((k) => !inGap(k.time));
  if (!kept.length && keys.length) kept = [{ ...keys[keys.length - 1], time: Math.max(0, Math.min(...shifts.filter((s) => s.delta < 0).map((s) => s.at + s.delta))) }];
  if (kept.length !== keys.length) changed = true;
  const moved = kept.map((k) => {
    let d = 0;
    for (const s of shifts) if (k.time >= s.at) d += s.delta;
    if (!d) return k;
    changed = true;
    return { ...k, time: Math.max(0, k.time + d) };
  });
  if (!changed) return null;
  const out: K[] = [];
  for (const k of moved.sort((a, b) => a.time - b.time)) {
    if (out.length && out[out.length - 1].time === k.time) out[out.length - 1] = k;
    else out.push(k);
  }
  return out;
}

export function shiftMarkers(markers: readonly Marker[], shifts: readonly Shift[]): Marker[] {
  return markers.map((m) => {
    let d = 0;
    let end = 0;
    for (const s of shifts) {
      if (m.time >= s.at) d += s.delta;
      if (m.time + (m.length ?? 0) >= s.at) end += s.delta;
    }
    if (!m.length) return d ? { ...m, time: Math.max(0, m.time + d) } : m;
    // A region grows or shrinks with what is put in or taken out inside it; one whose whole time went stays as a marker.
    const time = Math.max(0, m.time + d);
    const length = m.time + m.length + end - time;
    if (!d && !end) return m;
    const { length: _l, ...rest } = m;
    return length > 0 ? { ...rest, time, length } : { ...rest, time };
  });
}

/**
 * Ripples `p` by per-track shifts (positions as they were before the edit,
 * applied all at once), leaving `exclude` (the edited events) in place.
 */
function applyShifts(p: Project, perTrack: Map<Id, Shift[]>, scope: RippleScope, exclude: ReadonlySet<Id>, wholeEdit?: Shift[]): Project {
  // What the whole edit did (for all tracks and markers): given, or one shift per distinct position, the largest change there.
  const merged = new Map<Ticks, Ticks>();
  for (const s of [...perTrack.values()].flat()) {
    const prev = merged.get(s.at);
    if (prev === undefined || Math.abs(s.delta) > Math.abs(prev)) merged.set(s.at, s.delta);
  }
  const whole = wholeEdit ?? [...merged].map(([at, delta]) => ({ at, delta }));
  if (!whole.length) return p;
  const tracks = p.tracks.map((t) => shiftTrack(t, scope === 'all' ? whole : perTrack.get(t.id) ?? [], exclude));
  const markers = scope === 'tracks' || !p.markers ? p.markers : shiftMarkers(p.markers, whole);
  return { ...p, tracks, markers };
}

/** Removed time spans of `events`, merged: the gaps a delete leaves. */
function spans(events: readonly TimelineEvent[]): [Ticks, Ticks][] {
  const s = events.map((e) => [e.start, eventEnd(e)] as [Ticks, Ticks]).sort((a, b) => a[0] - b[0]);
  const out: [Ticks, Ticks][] = [];
  for (const [a, b] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1]) last[1] = Math.max(last[1], b);
    else out.push([a, b]);
  }
  return out;
}

/** Shifts that close `gaps` (later events move left by each gap they follow). */
const closing = (gaps: readonly [Ticks, Ticks][]): Shift[] => gaps.map(([a, b]) => ({ at: b, delta: a - b }));

/** Delete (or cut) with ripple: the time the deleted events took is closed up. */
export function rippleDelete(p: Project, ids: Iterable<Id>, scope: RippleScope): Project {
  const set = expandGroups(p, ids);
  const perTrack = new Map<Id, Shift[]>();
  const removed: TimelineEvent[] = [];
  for (const t of p.tracks) {
    const gone = t.events.filter((e) => set.has(e.id));
    if (!gone.length) continue;
    removed.push(...gone);
    perTrack.set(t.id, closing(spans(gone)));
  }
  const deleted = deleteEvents(p, set);
  if (deleted === p) return p;
  // Across tracks, the edit removed the union of the deleted spans.
  return applyShifts(deleted, perTrack, scope, new Set(), closing(spans(removed)));
}

/**
 * Inserted events (a paste, a drop, inserted media) with ripple: the events
 * at or after the insertion point on the tracks that received them move right
 * by the inserted length. `ids` are the new events in `p`.
 */
export function rippleInsert(p: Project, ids: Iterable<Id>, scope: RippleScope): Project {
  const set = new Set(ids);
  const perTrack = new Map<Id, Shift[]>();
  const inserted: TimelineEvent[] = [];
  for (const t of p.tracks) {
    const added = t.events.filter((e) => set.has(e.id));
    if (!added.length) continue;
    inserted.push(...added);
  }
  if (!inserted.length) return p;
  const at = Math.min(...inserted.map((e) => e.start));
  const length = Math.max(...inserted.map(eventEnd)) - at;
  for (const t of p.tracks) if (t.events.some((e) => set.has(e.id))) perTrack.set(t.id, [{ at, delta: length }]);
  return applyShifts(p, perTrack, scope, set);
}

/**
 * Trim with ripple. Trimming an end moves what follows by the change in
 * length; trimming a start keeps the event where it began (its content still
 * trimmed) and moves what follows by the change in length.
 */
export function rippleTrim(p: Project, ids: Iterable<Id>, edge: 'start' | 'end', delta: Ticks, scope: RippleScope): Project {
  const set = expandGroups(p, ids);
  const before = new Map<Id, TimelineEvent>();
  for (const t of p.tracks) for (const e of t.events) if (set.has(e.id)) before.set(e.id, e);
  let q = trimEvents(p, set, edge, delta);
  if (q === p) return p;
  const perTrack = new Map<Id, Shift[]>();
  q = {
    ...q,
    tracks: q.tracks.map((t) => {
      let changed = false;
      const events = t.events.map((e) => {
        const old = before.get(e.id);
        if (!old) return e;
        const change = e.length - old.length;
        if (!change) return e;
        perTrack.set(t.id, [...(perTrack.get(t.id) ?? []), { at: eventEnd(old), delta: change }]);
        if (edge !== 'start' || e.start === old.start) return e;
        changed = true;
        return { ...e, start: old.start };
      });
      return changed ? { ...t, events: events.sort(sortByStart) } : t;
    }),
  };
  return applyShifts(q, perTrack, scope, set);
}

/**
 * Move with ripple: the events from the moved events' first start onward,
 * on the tracks they came from, move with them by the same time.
 */
export function rippleMove(p: Project, ids: Iterable<Id>, delta: Ticks, scope: RippleScope, trackShift = 0, shiftType: Track['type'] | null = null): Project {
  const set = expandGroups(p, ids);
  const moved = p.tracks.flatMap((t) => t.events.filter((e) => set.has(e.id)));
  if (!moved.length) return p;
  const first = Math.min(...moved.map((e) => e.start));
  const d = Math.max(delta, -first);
  const perTrack = new Map<Id, Shift[]>();
  if (d) for (const t of p.tracks) if (t.events.some((e) => set.has(e.id))) perTrack.set(t.id, [{ at: first, delta: d }]);
  const rippled = applyShifts(p, perTrack, scope, set);
  return moveEvents(rippled, set, d, trackShift, shiftType);
}
