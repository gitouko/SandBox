/**
 * Non-destructive editing operations. Each takes a project and returns a new
 * one; unchanged tracks and events keep their identity. Operations on events
 * include every member of the events' groups, so linked audio and video stay
 * aligned.
 */

import type { Asset, AudioEvent, Id, Project, TextStyle, TimelineEvent, Track, TrackType, VideoEvent } from './model.ts';
import { createTrack, eventEnd, minEventLength, newId, sortEvents, sourceLimit, sourceSize } from './model.ts';
import { defaultPanCrop } from './pancrop.ts';
import type { Ticks } from './time.ts';
import { TICKS_PER_SECOND } from './time.ts';

export const DEFAULT_STILL_LENGTH = 5 * TICKS_PER_SECOND;

function withTracks(p: Project, tracks: Track[]): Project {
  return { ...p, tracks };
}

/** Applies `fn` to every event in `ids`; returning null deletes the event. */
function mapEvents(p: Project, ids: ReadonlySet<Id>, fn: (e: TimelineEvent, track: Track) => TimelineEvent | null): Project {
  let changed = false;
  const tracks = p.tracks.map((track) => {
    if (!track.events.some((e) => ids.has(e.id))) return track;
    changed = true;
    const events: TimelineEvent[] = [];
    for (const e of track.events) {
      const next = ids.has(e.id) ? fn(e, track) : e;
      if (next) events.push(next);
    }
    return { ...track, events: sortEvents(events) };
  });
  return changed ? withTracks(p, tracks) : p;
}

export function expandGroups(p: Project, ids: Iterable<Id>): Set<Id> {
  const out = new Set(ids);
  const groups = new Set<Id>();
  for (const t of p.tracks) for (const e of t.events) if (out.has(e.id) && e.groupId) groups.add(e.groupId);
  if (groups.size) for (const t of p.tracks) for (const e of t.events) if (e.groupId && groups.has(e.groupId)) out.add(e.id);
  return out;
}

function allEvents(p: Project, ids: ReadonlySet<Id>): TimelineEvent[] {
  const out: TimelineEvent[] = [];
  for (const t of p.tracks) for (const e of t.events) if (ids.has(e.id)) out.push(e);
  return out;
}

// Tracks

export function addTrack(p: Project, type: TrackType, index = p.tracks.length): { project: Project; trackId: Id } {
  const n = p.tracks.filter((t) => t.type === type).length + 1;
  const track = createTrack(type, `${type === 'video' ? 'Video' : 'Audio'} ${n}`);
  const tracks = p.tracks.slice();
  tracks.splice(Math.max(0, Math.min(index, tracks.length)), 0, track);
  return { project: withTracks(p, tracks), trackId: track.id };
}

export function removeTrack(p: Project, id: Id): Project {
  const tracks = p.tracks.filter((t) => t.id !== id);
  return tracks.length === p.tracks.length ? p : withTracks(p, tracks);
}

export function moveTrack(p: Project, id: Id, toIndex: number): Project {
  const from = p.tracks.findIndex((t) => t.id === id);
  if (from < 0) return p;
  const tracks = p.tracks.slice();
  const [track] = tracks.splice(from, 1);
  tracks.splice(Math.max(0, Math.min(toIndex, tracks.length)), 0, track);
  return withTracks(p, tracks);
}

export function setTrack(p: Project, id: Id, patch: Partial<Pick<Track, 'name' | 'mute' | 'solo' | 'volume'>>): Project {
  return withTracks(p, p.tracks.map((t) => (t.id === id ? { ...t, ...patch } : t)));
}

// Assets and insertion

export function addAsset(p: Project, asset: Asset): Project {
  return { ...p, assets: { ...p.assets, [asset.id]: asset } };
}

/** Removes an asset that no event uses; returns the project unchanged otherwise. */
export function removeAsset(p: Project, id: Id): Project {
  if (!p.assets[id] || p.tracks.some((t) => t.events.some((e) => e.source.kind === 'media' && e.source.assetId === id))) return p;
  const { [id]: _removed, ...assets } = p.assets;
  return { ...p, assets };
}

function insertInto(p: Project, trackId: Id, events: TimelineEvent[]): Project {
  return withTracks(p, p.tracks.map((t) => (t.id === trackId ? { ...t, events: sortEvents([...t.events, ...events]) } : t)));
}

function trackOfType(p: Project, type: TrackType, preferred?: Id | null): { project: Project; trackId: Id } {
  const pref = p.tracks.find((t) => t.id === preferred && t.type === type);
  if (pref) return { project: p, trackId: pref.id };
  const first = p.tracks.find((t) => t.type === type);
  if (first) return { project: p, trackId: first.id };
  return addTrack(p, type, type === 'video' ? 0 : p.tracks.length);
}

export function newVideoEvent(p: Project, source: VideoEvent['source'], start: Ticks, length: Ticks, offset = 0): VideoEvent {
  const e: VideoEvent = {
    id: newId(), type: 'video', start, length, offset, groupId: null, source,
    panCrop: { keepAspect: true, keys: [] }, effects: [], opacity: 1,
  };
  e.panCrop = defaultPanCrop(sourceSize(p, e), [p.settings.width, p.settings.height]);
  return e;
}

/**
 * Places an asset at `at`. Media with picture and sound creates a linked
 * video and audio event pair.
 */
export function insertMedia(p: Project, assetId: Id, at: Ticks, videoTrack?: Id | null, audioTrack?: Id | null): { project: Project; ids: Id[] } {
  const asset = p.assets[assetId];
  if (!asset) throw new Error(`Unknown asset ${assetId}`);
  const length = Math.max(minEventLength(p), asset.kind === 'image' ? DEFAULT_STILL_LENGTH : asset.duration);
  const groupId = asset.video && asset.audio ? newId() : null;
  const ids: Id[] = [];
  let project = p;
  if (asset.video) {
    const r = trackOfType(project, 'video', videoTrack);
    const e = { ...newVideoEvent(r.project, { kind: 'media', assetId }, at, length), groupId };
    project = insertInto(r.project, r.trackId, [e]);
    ids.push(e.id);
  }
  if (asset.audio) {
    const r = trackOfType(project, 'audio', audioTrack);
    const e: AudioEvent = { id: newId(), type: 'audio', start: at, length, offset: 0, groupId, source: { kind: 'media', assetId }, gain: 1 };
    project = insertInto(r.project, r.trackId, [e]);
    ids.push(e.id);
  }
  return { project, ids };
}

export const DEFAULT_TEXT: TextStyle = {
  text: 'Sample Text', font: 'sans-serif', size: 96, color: '#ffffff', bold: true, italic: false, align: 'center',
};

export function insertText(p: Project, at: Ticks, trackId?: Id | null, style: TextStyle = DEFAULT_TEXT): { project: Project; id: Id } {
  const r = trackOfType(p, 'video', trackId);
  const e = newVideoEvent(r.project, { kind: 'text', ...style }, at, DEFAULT_STILL_LENGTH);
  return { project: insertInto(r.project, r.trackId, [e]), id: e.id };
}

// Moving

/**
 * Moves events (and their groups) by `delta`. Events of `shiftType` also move
 * `trackShift` tracks of their type; the shift is clamped so every moved
 * event stays on an existing compatible track.
 */
export function moveEvents(p: Project, ids: Iterable<Id>, delta: Ticks, trackShift = 0, shiftType: TrackType | null = null): Project {
  const set = expandGroups(p, ids);
  const events = allEvents(p, set);
  if (!events.length) return p;
  const d = Math.max(delta, -Math.min(...events.map((e) => e.start)));
  let shift = 0;
  if (trackShift && shiftType) {
    const typed = p.tracks.map((t, i) => ({ t, i })).filter(({ t }) => t.type === shiftType);
    const pos = typed.flatMap(({ t }, k) => (t.events.some((e) => set.has(e.id)) ? [k] : []));
    if (pos.length) shift = Math.max(-Math.min(...pos), Math.min(trackShift, typed.length - 1 - Math.max(...pos)));
  }
  if (d === 0 && shift === 0) return p;
  if (shift === 0) return mapEvents(p, set, (e) => ({ ...e, start: e.start + d }));

  const typedIds = p.tracks.filter((t) => t.type === shiftType).map((t) => t.id);
  const kept = new Map<Id, TimelineEvent[]>();
  const arriving = new Map<Id, TimelineEvent[]>();
  for (const t of p.tracks) {
    if (!t.events.some((e) => set.has(e.id))) continue;
    kept.set(t.id, t.events.filter((e) => !set.has(e.id)));
    for (const e of t.events) {
      if (!set.has(e.id)) continue;
      const target = t.type === shiftType ? typedIds[typedIds.indexOf(t.id) + shift] : t.id;
      arriving.set(target, [...(arriving.get(target) ?? []), { ...e, start: e.start + d }]);
    }
  }
  return withTracks(p, p.tracks.map((t) => {
    if (!kept.has(t.id) && !arriving.has(t.id)) return t;
    return { ...t, events: sortEvents([...(kept.get(t.id) ?? t.events), ...(arriving.get(t.id) ?? [])]) };
  }));
}

// Trimming

/**
 * Moves the start or end edge of events (and their groups) by one common
 * delta, clamped so every event keeps at least one frame and stays inside its
 * source media. The content under the remaining part does not move.
 */
export function trimEvents(p: Project, ids: Iterable<Id>, edge: 'start' | 'end', delta: Ticks): Project {
  const set = expandGroups(p, ids);
  const events = allEvents(p, set);
  if (!events.length) return p;
  const min = minEventLength(p);
  let lo = -Infinity;
  let hi = Infinity;
  for (const e of events) {
    const limit = sourceLimit(p, e);
    if (edge === 'start') {
      lo = Math.max(lo, -e.start);
      if (Number.isFinite(limit)) lo = Math.max(lo, -e.offset);
      hi = Math.min(hi, e.length - min);
    } else {
      lo = Math.max(lo, min - e.length);
      hi = Math.min(hi, limit - e.offset - e.length);
    }
  }
  if (lo > hi) return p;
  const d = Math.min(hi, Math.max(lo, delta));
  if (d === 0) return p;
  return mapEvents(p, set, (e) =>
    edge === 'start' ? { ...e, start: e.start + d, offset: e.offset + d, length: e.length - d } : { ...e, length: e.length + d });
}

// Splitting

function cloneEffects(e: TimelineEvent): TimelineEvent {
  return e.type === 'video' ? { ...e, effects: e.effects.map((fx) => ({ ...fx, id: newId() })) } : e;
}

/**
 * Splits events at `at`. With no ids, every event under `at` is split. The
 * right halves of a group form a new group; both halves keep the source
 * alignment and the animation, which is anchored to source time.
 */
export function splitEvents(p: Project, ids: Iterable<Id> | null, at: Ticks): { project: Project; rightIds: Id[] } {
  const all = new Set<Id>();
  for (const t of p.tracks) for (const e of t.events) if (e.start < at && at < eventEnd(e)) all.add(e.id);
  const set = ids ? new Set([...expandGroups(p, ids)].filter((id) => all.has(id))) : all;
  if (!set.size) return { project: p, rightIds: [] };
  const groupMap = new Map<Id, Id>();
  const rightIds: Id[] = [];
  const tracks = p.tracks.map((t) => {
    if (!t.events.some((e) => set.has(e.id))) return t;
    const events: TimelineEvent[] = [];
    for (const e of t.events) {
      if (!set.has(e.id)) { events.push(e); continue; }
      const cut = at - e.start;
      let groupId: Id | null = null;
      if (e.groupId) {
        groupId = groupMap.get(e.groupId) ?? newId();
        groupMap.set(e.groupId, groupId);
      }
      const right = cloneEffects({ ...e, id: newId(), start: at, length: e.length - cut, offset: e.offset + cut, groupId });
      events.push({ ...e, length: cut }, right);
      rightIds.push(right.id);
    }
    return { ...t, events: sortEvents(events) };
  });
  return { project: withTracks(p, tracks), rightIds };
}

export function deleteEvents(p: Project, ids: Iterable<Id>): Project {
  return mapEvents(p, expandGroups(p, ids), () => null);
}

// Clipboard

export interface Clipboard {
  base: Ticks;
  items: { trackIndex: number; trackType: TrackType; event: TimelineEvent }[];
}

export function copyEvents(p: Project, ids: Iterable<Id>): Clipboard | null {
  const set = expandGroups(p, ids);
  const items: Clipboard['items'] = [];
  p.tracks.forEach((t, trackIndex) => {
    for (const e of t.events) if (set.has(e.id)) items.push({ trackIndex, trackType: t.type, event: structuredClone(e) });
  });
  if (!items.length) return null;
  return { base: Math.min(...items.map((i) => i.event.start)), items };
}

/**
 * Inserts copies at `at`, on the tracks they were copied from when those
 * still exist with the same type, else on the first track of that type.
 * Copies are independent: new ids, new groups.
 */
export function pasteEvents(p: Project, clip: Clipboard, at: Ticks): { project: Project; ids: Id[] } {
  const groupMap = new Map<Id, Id>();
  const byTrack = new Map<Id, TimelineEvent[]>();
  let project = p;
  const ids: Id[] = [];
  for (const item of clip.items) {
    const src = item.event;
    if (src.source.kind === 'media' && !project.assets[src.source.assetId]) continue;
    const same = project.tracks[item.trackIndex];
    const r = same?.type === item.trackType ? { project, trackId: same.id } : trackOfType(project, item.trackType);
    project = r.project;
    let groupId: Id | null = null;
    if (src.groupId) {
      groupId = groupMap.get(src.groupId) ?? newId();
      groupMap.set(src.groupId, groupId);
    }
    const copy = cloneEffects({ ...structuredClone(src), id: newId(), start: at + (src.start - clip.base), groupId });
    byTrack.set(r.trackId, [...(byTrack.get(r.trackId) ?? []), copy]);
    ids.push(copy.id);
  }
  for (const [trackId, events] of byTrack) project = insertInto(project, trackId, events);
  return { project, ids };
}

/** Copies the events (and their groups) to just after the end of the selection. */
export function duplicateEvents(p: Project, ids: Iterable<Id>): { project: Project; ids: Id[] } {
  const clip = copyEvents(p, ids);
  if (!clip) return { project: p, ids: [] };
  const end = Math.max(...clip.items.map((i) => eventEnd(i.event)));
  return pasteEvents(p, clip, end);
}

// Grouping

export function groupEvents(p: Project, ids: Iterable<Id>): Project {
  const set = new Set(ids);
  if (set.size < 2) return p;
  const groupId = newId();
  return mapEvents(p, set, (e) => ({ ...e, groupId }));
}

export function ungroupEvents(p: Project, ids: Iterable<Id>): Project {
  return mapEvents(p, new Set(ids), (e) => (e.groupId ? { ...e, groupId: null } : e));
}

// Event properties

export function updateEvent<T extends TimelineEvent>(p: Project, id: Id, fn: (e: T) => T): Project {
  return mapEvents(p, new Set([id]), (e) => fn(e as T));
}
