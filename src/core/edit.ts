/**
 * Non-destructive editing operations. Each takes a project and returns a new
 * one; unchanged tracks and events keep their identity. Operations on events
 * include every member of the events' groups, so linked audio and video stay
 * aligned.
 */

import type { Asset, AudioEvent, Id, PanCrop, Project, TextStyle, TimelineEvent, Track, TrackType, VideoEvent } from './model.ts';
import { createTrack, eventEnd, minEventLength, newId, sortEvents, sourceLimit, sourceSize } from './model.ts';
import { addKey, defaultPanCrop } from './pancrop.ts';
import { createEffect, effectParams, isAnimated, setEffectParamsAt, type Effect, type EffectKind } from './effects.ts';
import { eventsInRange } from './timeline.ts';
import type { Ticks } from './time.ts';
import { TICKS_PER_SECOND } from './time.ts';

export const DEFAULT_STILL_LENGTH = 5 * TICKS_PER_SECOND;

function withTracks(p: Project, tracks: Track[]): Project {
  return { ...p, tracks };
}

/**
 * Applies `fn` to every event in `ids`; returning null deletes the event.
 * Tracks whose events all come back unchanged keep their identity, and so
 * does the project when nothing changed.
 */
function mapEvents(p: Project, ids: ReadonlySet<Id>, fn: (e: TimelineEvent, track: Track) => TimelineEvent | null): Project {
  let changed = false;
  const tracks = p.tracks.map((track) => {
    if (!track.events.some((e) => ids.has(e.id))) return track;
    let differs = false;
    const events: TimelineEvent[] = [];
    for (const e of track.events) {
      const next = ids.has(e.id) ? fn(e, track) : e;
      if (next !== e) differs = true;
      if (next) events.push(next);
    }
    if (!differs) return track;
    changed = true;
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

const crossfades = (p: Project) => ({ crossfadeIn: p.settings.autoCrossfade, crossfadeOut: p.settings.autoCrossfade });

export function newVideoEvent(p: Project, source: VideoEvent['source'], start: Ticks, length: Ticks, offset = 0): VideoEvent {
  const e: VideoEvent = {
    id: newId(), type: 'video', start, length, offset, groupId: null, ...crossfades(p), source,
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
    const e: AudioEvent = { id: newId(), type: 'audio', start: at, length, offset: 0, groupId, ...crossfades(project), source: { kind: 'media', assetId }, gain: 1, pitch: 0 };
    project = insertInto(r.project, r.trackId, [e]);
    ids.push(e.id);
  }
  return { project: stampCrossfades(p, project, ids), ids };
}

export const DEFAULT_TEXT: TextStyle = {
  text: 'Sample Text', font: 'sans-serif', size: 96, color: '#ffffff', bold: true, italic: false, align: 'center',
};

export function insertText(p: Project, at: Ticks, trackId?: Id | null, style: TextStyle = DEFAULT_TEXT): { project: Project; id: Id } {
  const r = trackOfType(p, 'video', trackId);
  const e = newVideoEvent(r.project, { kind: 'text', ...style }, at, DEFAULT_STILL_LENGTH);
  return { project: stampCrossfades(p, insertInto(r.project, r.trackId, [e]), [e.id]), id: e.id };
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
  if (shift === 0) return stampCrossfades(p, mapEvents(p, set, (e) => ({ ...e, start: e.start + d })), set);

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
  return stampCrossfades(p, withTracks(p, p.tracks.map((t) => {
    if (!kept.has(t.id) && !arriving.has(t.id)) return t;
    return { ...t, events: sortEvents([...(kept.get(t.id) ?? t.events), ...(arriving.get(t.id) ?? [])]) };
  })), set);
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
  return stampCrossfades(p, mapEvents(p, set, (e) =>
    edge === 'start' ? { ...e, start: e.start + d, offset: e.offset + d, length: e.length - d } : { ...e, length: e.length + d }), set);
}

/**
 * Slips events (and their groups): their content moves under them by
 * `delta` (source offset += delta) while position and length stay, with one
 * common delta clamped so every event stays inside its source media. Keyframes
 * stay with the content they were set on. Returns the delta applied.
 */
export function slipEvents(p: Project, ids: Iterable<Id>, delta: Ticks): { project: Project; applied: Ticks } {
  const set = expandGroups(p, ids);
  const events = allEvents(p, set).filter((e) => e.source.kind === 'media');
  if (!events.length) return { project: p, applied: 0 };
  let lo = -Infinity;
  let hi = Infinity;
  for (const e of events) {
    const limit = sourceLimit(p, e);
    lo = Math.max(lo, -e.offset);
    if (Number.isFinite(limit)) hi = Math.min(hi, limit - e.offset - e.length);
  }
  if (lo > hi) return { project: p, applied: 0 };
  const d = Math.min(hi, Math.max(lo, delta));
  if (!d) return { project: p, applied: 0 };
  const media = new Set(events.map((e) => e.id));
  return { project: mapEvents(p, media, (e) => ({ ...e, offset: e.offset + d })), applied: d };
}

// Splitting

function cloneEffects(e: TimelineEvent): TimelineEvent {
  return e.type === 'video' ? { ...e, effects: e.effects.map((fx) => ({ ...structuredClone(fx), id: newId() })) } : e;
}

/**
 * Gives an event that starts at animation time `t` a keyframe there, holding
 * exactly the animated value (a no-op for static Pan/Crop and effects, and
 * where a key already exists). The motion does not change (`anim.ts`), and the
 * keys before `t` stay as context, so extending the event back to the left
 * restores the original animation.
 */
function startKeys(e: VideoEvent, t: Ticks): VideoEvent {
  const panCrop: PanCrop = e.panCrop.keys.length > 1 ? addKey(e.panCrop, t) : e.panCrop;
  const effects = e.effects.map((fx) => (isAnimated(fx) && !fx.keys!.some((k) => k.time === t) ? setEffectParamsAt(fx, t, effectParams(fx, t)) : fx));
  return { ...e, panCrop, effects };
}

/**
 * Splits events at `at`. With no ids, every event under `at` is split. The
 * right halves of a group form a new group; both halves keep the source
 * alignment and the animation, which is anchored to source time. Animated
 * right halves get a keyframe at their first frame (`startKeys`).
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
      let right = cloneEffects({ ...e, id: newId(), start: at, length: e.length - cut, offset: e.offset + cut, groupId });
      if (right.type === 'video') right = startKeys(right, right.offset);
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
  return { project: stampCrossfades(p, project, ids), ids };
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

// Crossfades

/** Partially overlapping pairs [earlier, later] on `track` that involve an event in `ids`. */
function overlapsOf(track: Track, ids: ReadonlySet<Id>): [TimelineEvent, TimelineEvent][] {
  const out: [TimelineEvent, TimelineEvent][] = [];
  const seen = new Set<string>();
  for (const e of track.events) {
    if (!ids.has(e.id)) continue;
    for (const o of eventsInRange(track, e.start, eventEnd(e))) {
      if (o === e) continue;
      const [a, b] = o.start < e.start || (o.start === e.start && track.events.indexOf(o) < track.events.indexOf(e)) ? [o, e] : [e, o];
      if (!(b.start > a.start && eventEnd(b) > eventEnd(a) && b.start < eventEnd(a))) continue;
      const key = `${a.id}|${b.id}`;
      if (!seen.has(key)) { seen.add(key); out.push([a, b]); }
    }
  }
  return out;
}

/**
 * After an edit that placed, moved or resized the events `ids`, the partial
 * overlaps they have in `after` and did not have in `before` (on the same
 * track) take the automatic crossfade setting: the earlier event's
 * `crossfadeOut` and the later event's `crossfadeIn` are set to it. Overlaps
 * that already existed keep their state even when their length changed, so
 * turning the setting off never removes established crossfades.
 */
export function stampCrossfades(before: Project, after: Project, ids: Iterable<Id>): Project {
  const set = new Set(ids);
  if (!set.size) return after;
  const on = after.settings.autoCrossfade;
  const patch = new Map<Id, Partial<Pick<TimelineEvent, 'crossfadeIn' | 'crossfadeOut'>>>();
  for (const track of after.tracks) {
    if (!track.events.some((e) => set.has(e.id))) continue;
    const old = before.tracks.find((t) => t.id === track.id);
    const existed = new Set(old ? overlapsOf(old, set).map(([a, b]) => `${a.id}|${b.id}`) : []);
    for (const [a, b] of overlapsOf(track, set)) {
      if (existed.has(`${a.id}|${b.id}`)) continue;
      if (a.crossfadeOut !== on) patch.set(a.id, { ...patch.get(a.id), crossfadeOut: on });
      if (b.crossfadeIn !== on) patch.set(b.id, { ...patch.get(b.id), crossfadeIn: on });
    }
  }
  return patch.size ? mapEvents(after, new Set(patch.keys()), (e) => ({ ...e, ...patch.get(e.id) })) : after;
}

// Effects

/**
 * Adds a new effect of `kind` to the end of the chain of every video event in
 * `ids` (audio events are skipped). Each event gets its own instance with its
 * own id, parameters and keys. Returns the new effect id per event.
 */
export function addEffect(p: Project, ids: Iterable<Id>, kind: EffectKind): { project: Project; added: Map<Id, Id> } {
  const added = new Map<Id, Id>();
  const project = mapEvents(p, new Set(ids), (e) => {
    if (e.type !== 'video') return e;
    const fx = createEffect(kind);
    added.set(e.id, fx.id);
    return { ...e, effects: [...e.effects, fx] };
  });
  return { project, added };
}

/** Replaces the effect `fxId` of event `id`. */
export function updateEffect(p: Project, id: Id, fxId: Id, fn: (fx: Effect) => Effect): Project {
  return updateEvent<VideoEvent>(p, id, (e) => ({ ...e, effects: e.effects.map((fx) => (fx.id === fxId ? fn(fx) : fx)) }));
}

// Pitch

export const MIN_PITCH = -2400;
export const MAX_PITCH = 2400;

const clampPitch = (c: number) => Math.min(MAX_PITCH, Math.max(MIN_PITCH, Math.round(c)));

/**
 * Transposes the audio events in `ids` by `cents`, each from its own current
 * pitch and clamped on its own to ±2400. Video events (linked or not) are
 * untouched.
 */
export function adjustPitch(p: Project, ids: Iterable<Id>, cents: number): Project {
  return mapEvents(p, new Set(ids), (e) => {
    if (e.type !== 'audio') return e;
    const pitch = clampPitch(e.pitch + cents);
    return pitch === e.pitch ? e : { ...e, pitch };
  });
}

/** Sets the pitch of the audio events in `ids` to `cents`. */
export function setPitch(p: Project, ids: Iterable<Id>, cents: number): Project {
  const pitch = clampPitch(cents);
  return mapEvents(p, new Set(ids), (e) => (e.type !== 'audio' || e.pitch === pitch ? e : { ...e, pitch }));
}

// Replacing media

export interface ReplacementPlan {
  /** Events that use the asset. */
  events: number;
  /** Reasons the file cannot replace the asset. */
  errors: string[];
  /** What changes for the picture or sound. */
  notes: string[];
  /** Set when the file is shorter than the source times the events read: it can only replace the asset looping. */
  tooShort: string | null;
}

const seconds = (t: Ticks) => `${(t / TICKS_PER_SECOND).toFixed(3)} s`;

/** Whether `found` can replace asset `id`, and what that means for its events. */
export function replacementPlan(p: Project, id: Id, found: Asset): ReplacementPlan {
  const old = p.assets[id];
  const using = p.tracks.flatMap((t) => t.events).filter((e) => e.source.kind === 'media' && e.source.assetId === id);
  const videos = using.filter((e) => e.type === 'video').length;
  const audios = using.length - videos;
  const errors: string[] = [];
  const notes: string[] = [];
  if (videos && !found.video) errors.push(`${videos} video event${videos === 1 ? ' needs' : 's need'} a picture, and ${found.name} has none this browser can decode.`);
  if (audios && !found.audio) errors.push(`${audios} audio event${audios === 1 ? ' needs' : 's need'} sound, and ${found.name} has none this browser can decode.`);
  if (old && found.size === old.size && found.fingerprint === old.fingerprint) notes.push(`${found.name} has the same content as ${old.name}.`);
  const ov = old?.video;
  const nv = found.video;
  if (videos && ov && nv && (ov.width !== nv.width || ov.height !== nv.height)) {
    if (Math.abs(ov.width / ov.height - nv.width / nv.height) < 0.005 * (ov.width / ov.height)) {
      notes.push(`The picture is ${nv.width}×${nv.height} instead of ${ov.width}×${ov.height}, with the same aspect ratio: Pan/Crop framing stays the same.`);
    } else {
      notes.push(`The picture's shape differs (${nv.width}×${nv.height} instead of ${ov.width}×${ov.height}). It is fitted inside the area the old picture covered, without stretching, so it shows with bars on two sides there. Pan/Crop keyframes keep their values; adjust or reset the box to frame it differently.`);
    }
  }
  if (videos && nv?.rotation) notes.push(`${found.name} is turned ${nv.rotation}° by its metadata; Pan/Crop works on the upright picture.`);
  let tooShort: string | null = null;
  if (found.kind !== 'image' && using.length) {
    const needs = Math.max(...using.map((e) => e.offset + e.length));
    // Container durations may differ from the stream ends by parser rounding; allow a millisecond.
    if (needs > found.duration + TICKS_PER_SECOND / 1000) {
      tooShort = `The events read the source up to ${seconds(needs)}, but ${found.name} is ${seconds(found.duration)} long. It can replace this media only by looping: each repeat lasts the file's full length, a stream that ends earlier holds its last frame or is silent until the next repeat.`;
    }
  }
  return { events: using.length, errors, notes, tooShort };
}

/**
 * Replaces asset `id` by `found` (a new asset with its own id) in every event
 * using it, as one edit. Timing, offsets, keyframes, effects, gain, pitch,
 * groups and crossfades stay. Pan/Crop keys keep the coordinates of the
 * source they were made for (`PanCrop.ref`), which the renderer maps onto the
 * new picture; replacing back to that size drops the reference again. The
 * old asset leaves the project (undo brings it back).
 */
export function replaceAsset(p: Project, id: Id, found: Asset, loop: boolean): Project {
  const old = p.assets[id];
  if (!old) return p;
  const asset: Asset = { ...found };
  if (loop) asset.loop = true;
  else delete asset.loop;
  const { [id]: _old, ...rest } = p.assets;
  const assets = { ...rest, [asset.id]: asset };
  const oldSize: [number, number] | null = old.video ? [old.video.width, old.video.height] : null;
  const newSize: [number, number] | null = asset.video ? [asset.video.width, asset.video.height] : null;
  const ids = new Set(p.tracks.flatMap((t) => t.events.filter((e) => e.source.kind === 'media' && e.source.assetId === id).map((e) => e.id)));
  const project = mapEvents({ ...p, assets }, ids, (e) => {
    if (e.type === 'audio') return { ...e, source: { kind: 'media', assetId: asset.id } };
    let panCrop = e.panCrop;
    const ref = panCrop.ref ?? oldSize;
    if (ref && newSize) {
      const { ref: _r, ...pc } = panCrop;
      panCrop = ref[0] === newSize[0] && ref[1] === newSize[1] ? pc : { ...pc, ref: [ref[0], ref[1]] };
    }
    return { ...e, source: { kind: 'media', assetId: asset.id }, panCrop };
  });
  return project;
}

/** Turns looping on or off; off is refused (null) while events read past the end of the file. */
export function setAssetLoop(p: Project, id: Id, loop: boolean): Project | null {
  const a = p.assets[id];
  if (!a || a.kind === 'image' || !!a.loop === loop) return p;
  if (!loop) {
    const needs = Math.max(0, ...p.tracks.flatMap((t) => t.events).filter((e) => e.source.kind === 'media' && e.source.assetId === id).map((e) => e.offset + e.length));
    if (needs > a.duration + TICKS_PER_SECOND / 1000) return null;
  }
  const next: Asset = { ...a };
  if (loop) next.loop = true;
  else delete next.loop;
  return { ...p, assets: { ...p.assets, [id]: next } };
}
