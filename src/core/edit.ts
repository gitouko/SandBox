/**
 * Non-destructive editing operations. Each takes a project and returns a new
 * one; unchanged tracks and events keep their identity. Operations on events
 * include every member of the events' groups, so linked audio and video stay
 * aligned.
 */

import type { Take } from './model.ts';
import { MAX_TAKES } from './model.ts';
import type { Asset, AudioEvent, FadeCurve, GeneratedSource, Id, Marker, MasterBus, PanCrop, Project, TextStyle, TimelineEvent, Track, TrackType, VideoEvent } from './model.ts';
import { withMaster } from './master.ts';
import { isIdentityBox, type TrackMotion } from './motion.ts';
import { MAX_VELOCITY_POINTS, VELOCITY_RANGE, type VelocityPoint } from './velocity.ts';
import { cleanStretch, type StretchSettings } from './stretch.ts';
import { advanceContent, createTrack, eventEnd, isRetimed, minEventLength, newId, sortEvents, sourceBase, sourceDelta, sourceBounds, sourceRange, sourceSize, withClock, MAX_RATE, MIN_RATE, MAX_LEAD, VEGAS_AAC_LEAD } from './model.ts';
import { addKey, defaultPanCrop, showsWhole } from './pancrop.ts';
import { addMaskKey } from './mask.ts';
import { createEffect, keyEffectAt, type Effect, type EffectKind, type EffectParams } from './effects.ts';
import type { AudioEffect, PanMode } from './audioEffects.ts';
import type { CompositeMode } from './compositing.ts';
import { compositingFamily, insertTrackAt, moveTrackFamily, normalizeCompositing, promoteChildren } from './compositing.ts';
import { createEnvelope, envelopeKindsFor, type EnvelopeKind, type TrackEnvelope } from './envelopes.ts';
import { GENERATOR_INFO, generatorDefaults, sanitizeGeneratorParams, type GeneratorKind } from './generators.ts';
import { keyAllAt, type Params } from './params.ts';
import { chainOf, eventsInRange, videoFades } from './timeline.ts';
import { isTransitionKind, sanitizeTransition, type TransitionSpec } from './transitions.ts';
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

/**
 * Options › Ignore Event Grouping (Ctrl+Shift+U): while set, every edit and
 * selection acts on the events themselves, as if they were not grouped; the
 * groups are kept. An editor-wide mode, not part of the project.
 */
export const grouping = { ignored: false };

export function expandGroups(p: Project, ids: Iterable<Id>): Set<Id> {
  const out = new Set(ids);
  if (grouping.ignored) return out;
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

/** A new track at `index`; a video track joins the compositing siblings of the track it is placed above. */
/**
 * Default Track Properties (0.2.2; VEGAS's Set Default Track Properties):
 * what new tracks start with, chosen from an existing track. Application
 * level, not part of any project; existing tracks never change.
 */
export interface TrackDefaults {
  audio?: { volume?: number; panType?: PanMode; audioEffects?: AudioEffect[] };
  video?: { compositeMode?: CompositeMode; videoEffects?: Effect[] };
}

let newTrackDefaults: TrackDefaults = {};

/** The defaults new tracks take (the application sets them from its stored preferences). */
export function setNewTrackDefaults(d: TrackDefaults): void {
  newTrackDefaults = structuredClone(d);
}
export const getNewTrackDefaults = (): TrackDefaults => structuredClone(newTrackDefaults);

/** A new track of `type` with the Default Track Properties (effect chains copied with their own ids). */
function newTrack(type: TrackType, name: string): Track {
  const t = createTrack(type, name);
  if (type === 'audio' && newTrackDefaults.audio) {
    const d = newTrackDefaults.audio;
    if (d.volume !== undefined) t.volume = d.volume;
    if (d.panType && d.panType !== 'balance-0') t.panType = d.panType;
    if (d.audioEffects?.length) t.audioEffects = d.audioEffects.map((fx) => ({ ...structuredClone(fx), id: newId() }));
  }
  if (type === 'video' && newTrackDefaults.video) {
    const d = newTrackDefaults.video;
    if (d.compositeMode && d.compositeMode !== 'source-alpha') t.compositeMode = d.compositeMode;
    if (d.videoEffects?.length) t.videoEffects = d.videoEffects.map((fx) => ({ ...structuredClone(fx), id: newId() }));
  }
  return t;
}

export function addTrack(p: Project, type: TrackType, index = p.tracks.length): { project: Project; trackId: Id } {
  const n = p.tracks.filter((t) => t.type === type).length + 1;
  const track = newTrack(type, `${type === 'video' ? 'Video' : 'Audio'} ${n}`);
  return { project: withTracks(p, insertTrackAt(p.tracks, track, index)), trackId: track.id };
}

/** Removes a track; its compositing children move one level out, staying one group under its own parent. */
export function removeTrack(p: Project, id: Id): Project {
  if (!p.tracks.some((t) => t.id === id)) return p;
  const out = withTracks(p, normalizeCompositing(promoteChildren(p.tracks, id).filter((t) => t.id !== id)));
  return out.trackGroups ? pruneTrackGroups(out) : out;
}

/**
 * Moves a track to `toIndex` (its index once taken out of the list); a
 * compositing parent moves with its children (`moveTrackFamily`).
 */
export function moveTrack(p: Project, id: Id, toIndex: number): Project {
  const tracks = moveTrackFamily(p.tracks, id, toIndex);
  return tracks === p.tracks ? p : withTracks(p, tracks);
}

export type TrackPatch = Partial<Pick<Track, 'name' | 'mute' | 'solo' | 'volume' | 'compositeMode' | 'parentMode' | 'compositor' | 'videoEffects' | 'postEffects' | 'audioEffects' | 'pan' | 'panType' | 'invertPhase' | 'envelopes' | 'color' | 'groupId'>>;

export function setTrack(p: Project, id: Id, patch: TrackPatch): Project {
  return setTracks(p, [id], patch);
}

/** The same change on several tracks (one edit). */
export function setTracks(p: Project, ids: readonly Id[], patch: TrackPatch): Project {
  const set = new Set(ids);
  return withTracks(p, p.tracks.map((t) => {
    if (!set.has(t.id)) return t;
    const next: Track = { ...t, ...patch };
    // Defaults are not stored: Source Alpha, empty chains, center pan, Balance 0 dB, no envelopes, no color or group.
    if (next.compositeMode === 'source-alpha') delete next.compositeMode;
    if (next.parentMode === 'source-alpha') delete next.parentMode;
    if (!next.compositor || next.type !== 'video') delete next.compositor;
    if (next.videoEffects && !next.videoEffects.length) delete next.videoEffects;
    if (!next.postEffects?.length) delete next.postEffects;
    if (next.audioEffects && !next.audioEffects.length) delete next.audioEffects;
    if (next.pan === 0 || next.type !== 'audio') delete next.pan;
    if (next.panType === 'balance-0' || next.type !== 'audio') delete next.panType;
    if (!next.invertPhase || next.type !== 'audio') delete next.invertPhase;
    if (next.envelopes && !next.envelopes.length) delete next.envelopes;
    if (!next.color) delete next.color;
    if (!next.groupId) delete next.groupId;
    return next;
  }));
}

// Track envelopes (0.2.2)

/** Inserts an envelope of `kind` (one neutral point at `at`), or removes it when the track has one. */
export function toggleTrackEnvelope(p: Project, id: Id, kind: EnvelopeKind, at: Ticks = 0): Project {
  const track = p.tracks.find((t) => t.id === id);
  if (!track || !envelopeKindsFor(track.type).includes(kind)) return p;
  const envs = track.envelopes ?? [];
  const has = envs.some((e) => e.kind === kind);
  return setTrack(p, id, { envelopes: has ? envs.filter((e) => e.kind !== kind) : [...envs, createEnvelope(kind, Math.max(0, at))] });
}

/** Replaces (or, with `fn` returning null, removes) a track's envelope of `kind`. */
export function updateTrackEnvelope(p: Project, id: Id, kind: EnvelopeKind, fn: (e: TrackEnvelope) => TrackEnvelope | null): Project {
  const track = p.tracks.find((t) => t.id === id);
  const env = track?.envelopes?.find((e) => e.kind === kind);
  if (!track || !env) return p;
  const next = fn(env);
  if (next === env) return p;
  return setTrack(p, id, { envelopes: next ? track.envelopes!.map((e) => (e.kind === kind ? next : e)) : track.envelopes!.filter((e) => e.kind !== kind) });
}

// Track duplication, groups and defaults (0.2.2)

/**
 * Duplicate Track: an independent copy placed below the original (a video
 * track below its whole compositing family, at its depth, so it never takes
 * the original's children; the copy has none of its own). Everything is
 * copied — properties, events, Event and Track FX, Track and Parent Motion,
 * envelopes, transitions, its organizational group, its native records —
 * with new identities: the track, every event, every effect instance (native
 * records follow their effect's new id). Event groups are copied within the
 * track: copies of one group form a new group of their own (a group member
 * elsewhere is not linked to the copies; a copy left alone has no group).
 * Crossfade references stay within the copy. Media files are shared, never
 * copied.
 */
export function duplicateTrack(p: Project, id: Id): { project: Project; trackId: Id } {
  const index = p.tracks.findIndex((t) => t.id === id);
  if (index < 0) return { project: p, trackId: id };
  const src = p.tracks[index];
  const fxIds = new Map<Id, Id>();
  const reFx = <T extends { id: Id }>(fx: T): T => { const nid = newId(); fxIds.set(fx.id, nid); return { ...structuredClone(fx), id: nid }; };
  const eventIds = new Map(src.events.map((e) => [e.id, newId()]));
  const groupCount = new Map<Id, number>();
  for (const e of src.events) if (e.groupId) groupCount.set(e.groupId, (groupCount.get(e.groupId) ?? 0) + 1);
  const groups = new Map<Id, Id>();
  const events = src.events.map((e): TimelineEvent => {
    const copy = structuredClone(e) as TimelineEvent;
    copy.id = eventIds.get(e.id)!;
    copy.groupId = e.groupId && (groupCount.get(e.groupId) ?? 0) > 1 ? (groups.get(e.groupId) ?? (groups.set(e.groupId, newId()), groups.get(e.groupId)!)) : null;
    if (copy.type === 'video') copy.effects = copy.effects.map(reFx);
    else if (copy.effects) copy.effects = copy.effects.map(reFx);
    const from = (e.crossfadeFrom ?? []).flatMap((x) => (eventIds.has(x) ? [eventIds.get(x)!] : []));
    if (from.length) copy.crossfadeFrom = from; else delete copy.crossfadeFrom;
    if (copy.native?.records) copy.native.records = copy.native.records.map((r) => (r.mapped && fxIds.has(r.mapped) ? { ...r, mapped: fxIds.get(r.mapped) } : r));
    return copy;
  });
  const n = p.tracks.filter((t) => t.type === src.type).length + 1;
  const copy: Track = { ...structuredClone({ ...src, events: [] }), id: newId(), name: src.name ? `${src.name} (copy)` : `${src.type === 'video' ? 'Video' : 'Audio'} ${n}`, events };
  if (copy.videoEffects) copy.videoEffects = copy.videoEffects.map(reFx);
  if (copy.postEffects) copy.postEffects = copy.postEffects.map(reFx);
  if (copy.compositor) copy.compositor = reFx(copy.compositor);
  if (copy.audioEffects) copy.audioEffects = copy.audioEffects.map(reFx);
  if (copy.native?.records) copy.native.records = copy.native.records.map((r) => (r.mapped && fxIds.has(r.mapped) ? { ...r, mapped: fxIds.get(r.mapped) } : r));
  // Below the original's family (a video track's compositing children; audio tracks between them come along).
  const fam = src.type === 'video' ? compositingFamily(p.tracks, id) : [index];
  const at = (fam.length ? fam[fam.length - 1] : index) + 1;
  const tracks = [...p.tracks.slice(0, at), copy, ...p.tracks.slice(at)];
  return { project: withTracks(p, normalizeCompositing(tracks)), trackId: copy.id };
}

/** Puts tracks into a new organizational group (moved together under the first one), or into `groupId`. */
export function groupTracks(p: Project, ids: readonly Id[], name: string): { project: Project; groupId: Id } {
  const set = new Set(ids);
  const members = p.tracks.filter((t) => set.has(t.id));
  if (!members.length) return { project: p, groupId: '' };
  const groupId = newId();
  // Members become adjacent, in their order, where the first one was (compositing families stay intact: only whole tracks move, and normalizeCompositing keeps depths valid).
  const first = p.tracks.indexOf(members[0]);
  const rest = p.tracks.filter((t) => !set.has(t.id));
  const before = p.tracks.slice(0, first).filter((t) => !set.has(t.id)).length;
  const moved = members.map((t) => ({ ...t, groupId }));
  const tracks = normalizeCompositing([...rest.slice(0, before), ...moved, ...rest.slice(before)]);
  const groupsList = [...(p.trackGroups ?? []).filter((g) => tracks.some((t) => t.groupId === g.id)), { id: groupId, name: name.trim() || 'Track Group' }];
  return { project: { ...withTracks(p, tracks), trackGroups: groupsList }, groupId };
}

/** Takes tracks out of their organizational groups; groups left empty are removed. */
export function ungroupTracks(p: Project, ids: readonly Id[]): Project {
  const set = new Set(ids);
  const tracks = p.tracks.map((t) => (set.has(t.id) && t.groupId ? (({ groupId: _g, ...rest }) => rest as Track)(t) : t));
  return pruneTrackGroups({ ...p, tracks });
}

export function setTrackGroup(p: Project, groupId: Id, patch: { name?: string; collapsed?: boolean }): Project {
  const groups = p.trackGroups ?? [];
  if (!groups.some((g) => g.id === groupId)) return p;
  return { ...p, trackGroups: groups.map((g) => {
    if (g.id !== groupId) return g;
    const next = { ...g, ...patch };
    if (patch.name !== undefined) next.name = patch.name.trim() || g.name;
    if (!next.collapsed) delete next.collapsed;
    return next;
  }) };
}

/** Removes groups no track refers to (and the project field when none is left). */
export function pruneTrackGroups(p: Project): Project {
  const used = new Set(p.tracks.map((t) => t.groupId).filter(Boolean));
  const groups = (p.trackGroups ?? []).filter((g) => used.has(g.id));
  const tracks = p.tracks.map((t) => (t.groupId && !groups.some((g) => g.id === t.groupId) ? (({ groupId: _g, ...rest }) => rest as Track)(t) : t));
  const out: Project = { ...p, tracks };
  if (groups.length) out.trackGroups = groups; else delete out.trackGroups;
  return out;
}

// Assets and insertion

export function addAsset(p: Project, asset: Asset): Project {
  return { ...p, assets: { ...p.assets, [asset.id]: asset } };
}

/** Removes an asset that no event uses; returns the project unchanged otherwise. */
export function removeAsset(p: Project, id: Id): Project {
  // An entry a take reads is in use too (0.2.7), and one a subclip is part of (0.3.4).
  if (!p.assets[id] || p.tracks.some((t) => t.events.some((e) => (e.source.kind === 'media' && e.source.assetId === id) || e.takes?.some((k) => k.assetId === id))) || p.subclips?.some((s) => s.assetId === id)) return p;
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
 * video and audio event pair. `part` (0.3.4): only this length of it, only one of its streams, and
 * what else its events are given (`subclips.ts`).
 */
export function insertMedia(p: Project, assetId: Id, at: Ticks, videoTrack?: Id | null, audioTrack?: Id | null, part?: { length: Ticks; stream?: 'video' | 'audio'; of: <E extends TimelineEvent>(e: E) => E }): { project: Project; ids: Id[] } {
  const asset = p.assets[assetId];
  if (!asset) throw new Error(`Unknown asset ${assetId}`);
  const length = part?.length ?? Math.max(minEventLength(p), asset.kind === 'image' ? DEFAULT_STILL_LENGTH : asset.duration);
  const of = part?.of ?? ((e) => e);
  const [picture, sound] = [!!asset.video && (part?.stream !== 'audio' || !asset.audio), !!asset.audio && (part?.stream !== 'video' || !asset.video)];
  const groupId = picture && sound ? newId() : null;
  const ids: Id[] = [];
  let project = p;
  if (picture) {
    const r = trackOfType(project, 'video', videoTrack);
    const e = of({ ...newVideoEvent(r.project, { kind: 'media', assetId }, at, length), groupId });
    project = insertInto(r.project, r.trackId, [e]);
    ids.push(e.id);
  }
  if (sound) {
    const r = trackOfType(project, 'audio', audioTrack);
    const e = of<AudioEvent>({ id: newId(), type: 'audio', start: at, length, offset: 0, groupId, source: { kind: 'media', assetId }, gain: 1, pitch: 0 });
    project = insertInto(r.project, r.trackId, [e]);
    ids.push(e.id);
  }
  return { project: stampCrossfades(p, project, ids), ids };
}

export const DEFAULT_TEXT: TextStyle = GENERATOR_INFO.text.defaults as unknown as TextStyle;

/**
 * Places generated media of `kind` at `at` (the default length is five
 * seconds; generated media can be trimmed and extended freely). `params`
 * override the generator's defaults.
 */
export function insertGenerator(p: Project, kind: GeneratorKind, at: Ticks, trackId?: Id | null, params?: Params, length: Ticks = DEFAULT_STILL_LENGTH): { project: Project; id: Id } {
  const r = trackOfType(p, 'video', trackId);
  const source: GeneratedSource = { kind: 'generated', generator: kind, params: sanitizeGeneratorParams(kind, { ...generatorDefaults(kind), ...structuredClone(params ?? {}) }) };
  const e = newVideoEvent(r.project, source, at, length);
  return { project: stampCrossfades(p, insertInto(r.project, r.trackId, [e]), [e.id]), id: e.id };
}

export function insertText(p: Project, at: Ticks, trackId?: Id | null, style: TextStyle = DEFAULT_TEXT): { project: Project; id: Id } {
  return insertGenerator(p, 'text', at, trackId, { ...style });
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

/**
 * Sets a video track's Track Motion (or, with `parent`, its Parent Motion).
 * A motion that is a single identity key with no halo stored is the same as
 * none and is not kept.
 */
export function setTrackMotion(p: Project, id: Id, parent: boolean, m: TrackMotion | undefined): Project {
  return withTracks(p, p.tracks.map((t) => {
    if (t.id !== id || t.type !== 'video') return t;
    const next: Track = { ...t };
    const key = parent ? 'parentMotion' : 'motion';
    const empty = !m || (m.keys.length === 1 && isIdentityBox(m.keys[0]) && !m.keys[0].smoothness && !m.shadow && !m.glow);
    if (empty) delete next[key];
    else next[key] = m;
    return next;
  }));
}

/**
 * How far (in timeline ticks) an event's start may move left and its end
 * right while it still reads inside its media: [maxLeft, maxRight], Infinity
 * where its media does not limit it (stills, generated and looping media).
 */
export function contentRoom(p: Project, e: TimelineEvent): [number, number] {
  const [first, limit] = sourceBounds(p, e);
  if (!Number.isFinite(limit)) return [Infinity, Infinity];
  if (!isRetimed(e)) {
    const room: [number, number] = [sourceBase(e) - first, limit - sourceBase(e) - e.length];
    // An event over a whole subclip ends on a frame, which can be up to a frame after the subclip does: it stays so.
    return e.clip ? [room[0] < 0 && room[0] > -minEventLength(p) ? 0 : room[0], room[1] < 0 && room[1] > -minEventLength(p) ? 0 : room[1]] : room;
  }
  const rate = e.rate ?? 1;
  const [lo, hi] = sourceRange(e);
  // Forward: the start reads the low end; reversed: the high end.
  const before = e.reverse ? limit - hi : lo - first;
  const after = e.reverse ? lo - first : limit - hi;
  return [Math.max(0, Math.floor(before / rate)), Math.max(0, Math.floor(after / rate))];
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
    const [left, right] = contentRoom(p, e);
    if (edge === 'start') {
      lo = Math.max(lo, -e.start, -left);
      hi = Math.min(hi, e.length - min);
    } else {
      lo = Math.max(lo, min - e.length);
      hi = Math.min(hi, right);
    }
  }
  if (lo > hi) return p;
  const d = Math.min(hi, Math.max(lo, delta));
  if (d === 0) return p;
  return stampCrossfades(p, mapEvents(p, set, (e) =>
    edge === 'start' ? { ...advanceContent(e, d), start: e.start + d, length: e.length - d } : { ...e, length: e.length + d }), set);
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
    const [left, right] = contentRoom(p, e);
    // A plain event never reads before its source's start, even from looping media (0.1.x behavior).
    lo = Math.max(lo, isRetimed(e) ? -left : Math.max(-left, -sourceBase(e)));
    hi = Math.min(hi, right);
  }
  if (lo > hi) return { project: p, applied: 0 };
  const d = Math.min(hi, Math.max(lo, delta));
  if (!d) return { project: p, applied: 0 };
  const media = new Set(events.map((e) => e.id));
  return { project: mapEvents(p, media, (e) => advanceContent(e, d)), applied: d };
}

// Playback rate, reverse and time stretch (0.2.1)

const clampRate = (r: number) => Math.min(MAX_RATE, Math.max(MIN_RATE, r));

/**
 * Sets the playback rate of events (and their groups), keeping their length:
 * the source clock keeps its place at the event's start, and the event reads
 * `length × rate` of its source from there (past the media's end a picture
 * holds its last frame and sound is silent, as in VEGAS). Invalid rates
 * (not finite, not positive) change nothing; others are limited to
 * `MIN_RATE`…`MAX_RATE`.
 */
export function setRate(p: Project, ids: Iterable<Id>, rate: number): Project {
  if (!Number.isFinite(rate) || rate <= 0) return p;
  const r = clampRate(rate);
  return mapEvents(p, expandGroups(p, ids), (e) => {
    if ((e.rate ?? 1) === r) return e;
    return withClock({ ...e, sourceStart: sourceBase(e), rate: r });
  });
}

/**
 * Plays events (and their groups) backward or forward again over the same
 * source interval: reversing starts the source clock at the other end of what
 * the event reads, so reversing twice restores it exactly. Keyframes are not
 * reversed (they belong to the event's time, not the source's).
 */
export function setReverse(p: Project, ids: Iterable<Id>, reverse: boolean): Project {
  return mapEvents(p, expandGroups(p, ids), (e) => {
    if (!!e.reverse === reverse) return e;
    const end = sourceBase(e) + sourceDelta(e, e.length);
    return withClock({ ...e, sourceStart: end, reverse });
  });
}

/**
 * A video event with this velocity envelope (animation times), or without one. The source position
 * at the event's start stays; what follows runs as the envelope says.
 */
export function withVelocity(e: VideoEvent, points: readonly VelocityPoint[] | null): VideoEvent {
  const { velocity: _v, ...rest } = e;
  if (!points?.length) return withClock({ ...rest, sourceStart: sourceBase(e) });
  const value = (v: number) => Math.min(VELOCITY_RANGE[1], Math.max(VELOCITY_RANGE[0], v));
  return { ...rest, sourceStart: sourceBase(e), velocity: points.slice(0, MAX_VELOCITY_POINTS).map((p) => ({ ...p, value: value(p.value) })) };
}

/** Whether rated audio events keep their pitch (true) or let it follow the rate (false). Video events are left alone. */
export function setPreservePitch(p: Project, ids: Iterable<Id>, preserve: boolean): Project {
  return mapEvents(p, new Set(ids), (e) => {
    if (e.type !== 'audio' || (e.preservePitch ?? true) === preserve) return e;
    const { preservePitch: _old, ...rest } = e;
    return preserve ? rest as AudioEvent : { ...rest, preservePitch: false };
  });
}

/** Sets the stretch method and its settings on audio events (0.3.4); `change` is laid over each event's own. */
export function setStretch(p: Project, ids: Iterable<Id>, change: Partial<StretchSettings>): Project {
  return mapEvents(p, new Set(ids), (e) => {
    if (e.type !== 'audio') return e;
    const next = cleanStretch({ ...e.stretch, ...change });
    if (JSON.stringify(next) === JSON.stringify(e.stretch)) return e;
    const { stretch: _old, ...rest } = e;
    return next ? { ...rest, stretch: next } : rest as AudioEvent;
  });
}

/**
 * Time stretch/compress: moves the start or end edge of events (and their
 * groups) by one common delta while each keeps reading the same source
 * interval, so its rate becomes (source span) / (new length). The delta is
 * clamped so every event keeps at least one frame and a rate within the
 * limits. Generated media has no source to keep and is simply trimmed.
 */
export function stretchEvents(p: Project, ids: Iterable<Id>, edge: 'start' | 'end', delta: Ticks): Project {
  const set = expandGroups(p, ids);
  const events = allEvents(p, set);
  if (!events.length || !delta) return p;
  const min = minEventLength(p);
  let lo = -Infinity;
  let hi = Infinity;
  for (const e of events) {
    // Length bounds: at least a frame, and the rate it implies within the limits.
    const span = Math.abs(sourceDelta(e, e.length));
    const media = e.source.kind === 'media';
    const shortest = Math.max(min, media ? Math.ceil(span / MAX_RATE) : min);
    const longest = media ? Math.floor(span / MIN_RATE) : Infinity;
    // `delta` grows the length at the end edge and shrinks it at the start edge.
    const grow = edge === 'end' ? 1 : -1;
    const a = (shortest - e.length) * grow;
    const b = (longest - e.length) * grow;
    lo = Math.max(lo, Math.min(a, b));
    hi = Math.min(hi, Math.max(a, b));
    if (edge === 'start') lo = Math.max(lo, -e.start);
  }
  if (lo > hi) return p;
  const d = Math.min(hi, Math.max(lo, delta));
  if (!d) return p;
  return stampCrossfades(p, mapEvents(p, set, (e) => {
    const length = edge === 'end' ? e.length + d : e.length - d;
    const start = edge === 'end' ? e.start : e.start + d;
    if (e.source.kind !== 'media') return edge === 'end' ? { ...e, length } : { ...advanceContent(e, d), start, length };
    const span = Math.abs(sourceDelta(e, e.length));
    return withClock({ ...e, start, length, sourceStart: sourceBase(e), rate: clampRate(span / length) });
  }), set);
}

// Splitting

/**
 * Gives a copied event its own effect instances (Video and Audio Event FX):
 * new ids, and its native records' `mapped` links follow their effect to the
 * copy's instance, so a copy's carried effects stay carried (not "removed")
 * and editing one copy never touches another.
 */
function cloneEffects(e: TimelineEvent): TimelineEvent {
  const list = e.type === 'video' ? e.effects : e.effects;
  if (!list?.length) return e;
  const ids = new Map<Id, Id>();
  const effects = list.map((fx) => { const id = newId(); ids.set(fx.id, id); return { ...structuredClone(fx), id }; });
  let out = { ...e, effects } as TimelineEvent;
  const records = out.native?.records;
  if (records?.some((r) => r.mapped && ids.has(r.mapped))) {
    out = { ...out, native: { ...out.native!, records: records.map((r) => (r.mapped && ids.has(r.mapped) ? { ...r, mapped: ids.get(r.mapped)! } : r)) } };
  }
  return out;
}

/**
 * Gives an event that starts at animation time `t` a keyframe there in every
 * animated value, holding exactly its animated value (a no-op for static
 * Pan/Crop, static parameters, and where a key already exists). The motion
 * does not change (`anim.ts`), and the keys before `t` stay as context, so
 * extending the event back to the left restores the original animation.
 */
function startKeys(e: VideoEvent, t: Ticks): VideoEvent {
  // A smooth path has no key between its keys that leaves it as it was; the keys before `t` carry it on their own.
  let panCrop: PanCrop = e.panCrop.keys.length > 1 && !e.panCrop.keys.some((k) => k.smoothness) ? addKey(e.panCrop, t) : e.panCrop;
  // The Mask lane (0.2.3) has its own keys: an animated mask gets its exact start key too.
  if (panCrop.mask && panCrop.mask.keys.length > 1) panCrop = { ...panCrop, mask: addMaskKey(panCrop.mask, t) };
  const effects = e.effects.map((fx) => keyEffectAt(fx, t));
  let source = e.source;
  if (source.kind === 'generated' && source.anim) {
    const anim = keyAllAt(source.anim, t);
    if (anim !== source.anim) source = { ...source, anim };
  }
  return { ...e, panCrop, effects, source };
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
    const halves = new Map<Id, Id>();
    for (const e of t.events) {
      if (!set.has(e.id)) { events.push(e); continue; }
      const cut = at - e.start;
      let groupId: Id | null = null;
      if (e.groupId) {
        groupId = groupMap.get(e.groupId) ?? newId();
        groupMap.set(e.groupId, groupId);
      }
      // The right half continues the left (0.1.5): while they stay joined they crossfade and
      // fade as the one event they were, so the split changes nothing (see `timeline.ts`).
      let right = cloneEffects({ ...advanceContent(e, cut), id: newId(), start: at, length: e.length - cut, groupId, continues: true });
      let left: TimelineEvent = { ...e, length: cut };
      if (right.type === 'video' && left.type === 'video') {
        // The entrance fade stays with the first half, the exit fade with the last (each may reach
        // past the cut: the chain's window); transition styles go to both halves.
        const { fadeIn: _in, ...r } = startKeys(right, right.offset);
        const { fadeOut: _out, ...l } = left;
        right = r;
        left = l;
      } else if (right.type === 'audio' && left.type === 'audio') {
        const { fadeIn: _in, fadeInCurve: _inc, ...r } = right;
        const { fadeOut: _out, fadeOutCurve: _outc, ...l } = left;
        right = r;
        left = l;
      }
      events.push(left, right);
      rightIds.push(right.id);
      halves.set(e.id, right.id);
    }
    // Crossfade relationships are copied to the right halves, as both halves carry the original's edges.
    const linked = events.map((x) => {
      const from = x.crossfadeFrom;
      if (!from?.some((id) => halves.has(id))) return x;
      return { ...x, crossfadeFrom: from.flatMap((id) => (halves.has(id) ? [id, halves.get(id)!] : [id])) };
    });
    return { ...t, events: sortEvents(linked) };
  });
  return { project: withTracks(p, tracks), rightIds };
}

/** Deletes events (and their groups); crossfade relationships to them are dropped. */
export function deleteEvents(p: Project, ids: Iterable<Id>): Project {
  const set = expandGroups(p, ids);
  const deleted = mapEvents(p, set, () => null);
  if (deleted === p) return p;
  return withTracks(deleted, deleted.tracks.map((t) => {
    if (!t.events.some((e) => e.crossfadeFrom?.some((id) => set.has(id)))) return t;
    return { ...t, events: t.events.map((e) => (e.crossfadeFrom?.some((id) => set.has(id)) ? withFrom(e, e.crossfadeFrom.filter((id) => !set.has(id))) : e)) };
  }));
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
  return pasteCopies(p, clip, [at]);
}

/** Length of the clipboard's arrangement: from its first start to its last end. */
export function clipSpan(clip: Clipboard): Ticks {
  return Math.max(...clip.items.map((i) => eventEnd(i.event))) - clip.base;
}

/** Most events one paste may create (Paste Repeat counts all repetitions). */
export const MAX_PASTED_EVENTS = 50_000;

/**
 * One copy of the clipboard at each start in `starts`, in one edit. Each copy
 * is independent (new ids; each copy's linked groups get new group ids of
 * their own) and keeps everything else of its events: source offsets,
 * lengths, pitch, Pan/Crop, effects and their keys, generator parameters,
 * gain, opacity, fades and transitions. Crossfades inside the copied
 * arrangement are carried over to the copies' own events; references to
 * events outside it are not. Overlaps the copies create with other events
 * (other copies included) follow the automatic crossfade setting.
 */
export function pasteCopies(p: Project, clip: Clipboard, starts: readonly Ticks[]): { project: Project; ids: Id[] } {
  const byTrack = new Map<Id, TimelineEvent[]>();
  let project = p;
  const ids: Id[] = [];
  const internal: { id: Id; from: Id[] }[] = [];
  const targets = clip.items.map((item) => {
    const same = project.tracks[item.trackIndex];
    const r = same?.type === item.trackType ? { project, trackId: same.id } : trackOfType(project, item.trackType);
    project = r.project;
    return r.trackId;
  });
  for (const at of starts) {
    const groupMap = new Map<Id, Id>();
    const idMap = new Map<Id, Id>();
    for (const item of clip.items) idMap.set(item.event.id, newId());
    clip.items.forEach((item, i) => {
      const src = item.event;
      if (src.source.kind === 'media' && !project.assets[src.source.assetId]) return;
      let groupId: Id | null = null;
      if (src.groupId) {
        groupId = groupMap.get(src.groupId) ?? newId();
        groupMap.set(src.groupId, groupId);
      }
      const copy = withFrom(cloneEffects({ ...structuredClone(src), id: idMap.get(src.id)!, start: at + (src.start - clip.base), groupId }), []);
      const from = (src.crossfadeFrom ?? []).flatMap((x) => (idMap.has(x) ? [idMap.get(x)!] : []));
      if (from.length) internal.push({ id: copy.id, from });
      byTrack.set(targets[i], [...(byTrack.get(targets[i]) ?? []), copy]);
      ids.push(copy.id);
    });
  }
  for (const [trackId, events] of byTrack) project = insertInto(project, trackId, events);
  project = stampCrossfades(p, project, ids);
  if (internal.length) {
    const add = new Map(internal.map((x) => [x.id, x.from]));
    project = mapEvents(project, new Set(add.keys()), (e) => withFrom(e, [...new Set([...(e.crossfadeFrom ?? []), ...add.get(e.id)!])]));
  }
  return { project, ids };
}

/**
 * Paste Repeat: `count` copies of the clipboard, the k-th starting at
 * `place(at + k × interval)` (k from 0). `interval` is the spacing between
 * the starts of successive copies (End to End: the clipboard's span) and may
 * be a fraction of a tick (musical values); each start is computed from the
 * anchor, never accumulated, then placed by `place` (frame or sample
 * quantization), so many repetitions never drift. A smaller interval than the
 * span overlaps copies; a larger one leaves gaps.
 */
export function pasteRepeat(p: Project, clip: Clipboard, at: Ticks, count: number, interval: number, place: (t: Ticks) => Ticks = (t) => t): { project: Project; ids: Id[]; starts: Ticks[] } {
  const n = Math.max(0, Math.floor(count));
  if (!n || n * clip.items.length > MAX_PASTED_EVENTS) return { project: p, ids: [], starts: [] };
  const starts: Ticks[] = [];
  for (let k = 0; k < n; k++) starts.push(Math.max(0, place(at + Math.round(k * interval))));
  return { ...pasteCopies(p, clip, starts), starts };
}

/** Copies the events (and their groups) to just after the end of the selection. */
export function duplicateEvents(p: Project, ids: Iterable<Id>): { project: Project; ids: Id[] } {
  const clip = copyEvents(p, ids);
  if (!clip) return { project: p, ids: [] };
  const end = Math.max(...clip.items.map((i) => eventEnd(i.event)));
  return pasteEvents(p, clip, end);
}

/**
 * The event opacity and gain lines (0.2.2): video events' opacity moves by
 * `delta` (clamped to 0–1); audio events' gain is multiplied by `factor`
 * (clamped to 0–16, +24 dB) — or set to `absolute` when given (from
 * silence, where a factor means nothing). Only events of the line's type
 * change.
 */
export function setEventLevels(p: Project, ids: Iterable<Id>, change: { video: true; delta: number } | { video: false; factor: number; absolute?: number }): Project {
  return mapEvents(p, new Set(ids), (e) => {
    if (change.video) {
      if (e.type !== 'video') return e;
      const opacity = Math.min(1, Math.max(0, e.opacity + change.delta));
      return opacity === e.opacity ? e : { ...e, opacity };
    }
    if (e.type !== 'audio') return e;
    const raw = change.absolute !== undefined ? change.absolute : e.gain * change.factor;
    const gain = Math.min(16, Math.max(0, raw));
    return gain === e.gain ? e : { ...e, gain };
  });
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

function withFrom<T extends TimelineEvent>(e: T, from: Id[]): T {
  if (from.length) return { ...e, crossfadeFrom: from };
  const { crossfadeFrom: _f, ...rest } = e;
  return rest as T;
}

/**
 * After an edit that placed, moved or resized the events `ids`, the partial
 * overlaps they have in `after` and did not have in `before` (on the same
 * track) take the automatic crossfade setting: the later event's
 * `crossfadeFrom` gains or loses the earlier one. Overlaps that already
 * existed keep their state even when their length changed, so turning the
 * setting off never removes established crossfades, and no other overlap is
 * touched. Relationships of the edited events to events they no longer
 * partially overlap are dropped.
 */
export function stampCrossfades(before: Project, after: Project, ids: Iterable<Id>): Project {
  const set = new Set(ids);
  if (!set.size) return after;
  const on = after.settings.autoCrossfade;
  const next = new Map<Id, { e: TimelineEvent; from: Id[] }>();
  for (const track of after.tracks) {
    if (!track.events.some((e) => set.has(e.id))) continue;
    const old = before.tracks.find((t) => t.id === track.id);
    const existed = new Set(old ? overlapsOf(old, set).map(([a, b]) => `${a.id}|${b.id}`) : []);
    const pairs = overlapsOf(track, set);
    const entry = (e: TimelineEvent) => {
      let x = next.get(e.id);
      if (!x) {
        // Edited events keep only partners they still partially overlap.
        const current = new Set(pairs.filter(([, b]) => b.id === e.id).map(([a]) => a.id));
        x = { e, from: (e.crossfadeFrom ?? []).filter((id) => !set.has(e.id) || current.has(id)) };
        next.set(e.id, x);
      }
      return x;
    };
    for (const e of track.events) if (set.has(e.id)) entry(e);
    for (const [a, b] of pairs) {
      if (existed.has(`${a.id}|${b.id}`)) continue;
      const x = entry(b);
      const has = x.from.includes(a.id);
      if (on && !has) x.from.push(a.id);
      if (!on && has) x.from = x.from.filter((id) => id !== a.id);
    }
  }
  const patch = new Map<Id, Id[]>();
  for (const [id, { e, from }] of next) {
    const old = e.crossfadeFrom ?? [];
    if (old.length !== from.length || old.some((x, i) => x !== from[i])) patch.set(id, from);
  }
  return patch.size ? mapEvents(after, new Set(patch.keys()), (e) => withFrom(e, patch.get(e.id)!)) : after;
}

// Effects

/**
 * Adds a new effect of `kind` (with `params` over its defaults) to the end of
 * the chain of every video event in `ids` (audio events are skipped). Each
 * event gets its own instance with its own id, parameters and keys. Returns
 * the new effect id per event.
 */
export function addEffect(p: Project, ids: Iterable<Id>, kind: EffectKind, params?: Partial<EffectParams>): { project: Project; added: Map<Id, Id> } {
  const added = new Map<Id, Id>();
  const project = mapEvents(p, new Set(ids), (e) => {
    if (e.type !== 'video') return e;
    const fx = createEffect(kind, params);
    added.set(e.id, fx.id);
    return { ...e, effects: [...e.effects, fx] };
  });
  return { project, added };
}

/** Replaces the effect `fxId` of event `id`. */
export function updateEffect(p: Project, id: Id, fxId: Id, fn: (fx: Effect) => Effect): Project {
  return updateEvent<VideoEvent>(p, id, (e) => ({ ...e, effects: e.effects.map((fx) => (fx.id === fxId ? fn(fx) : fx)) }));
}

/** Chain item id standing for Pan/Crop in `chainOrder`. */
export const PAN_CROP = 'pancrop';

/** The event's processing chain as ids, Pan/Crop included at its position. */
export function chainOrder(e: VideoEvent): Id[] {
  const ids = e.effects.map((fx) => fx.id);
  ids.splice(Math.min(ids.length, e.panCropIndex ?? 0), 0, PAN_CROP);
  return ids;
}

/** The event with its chain in `order` (a permutation of `chainOrder(e)`); anything else leaves it unchanged. */
export function withChainOrder(e: VideoEvent, order: readonly Id[]): VideoEvent {
  const current = chainOrder(e);
  if (order.length !== current.length || current.some((id) => !order.includes(id))) return e;
  if (order.every((id, i) => id === current[i])) return e;
  const byId = new Map(e.effects.map((fx) => [fx.id, fx]));
  const effects = order.filter((id) => id !== PAN_CROP).map((id) => byId.get(id)!);
  const index = order.indexOf(PAN_CROP);
  const { panCropIndex: _old, ...rest } = e;
  return index ? { ...rest, effects, panCropIndex: index } : { ...rest, effects };
}

/** Moves chain item `itemId` (an effect or Pan/Crop) to position `to` of the chain. */
export function moveChainItem(p: Project, id: Id, itemId: Id, to: number): Project {
  return updateEvent<VideoEvent>(p, id, (e) => {
    const order = chainOrder(e).filter((x) => x !== itemId);
    if (order.length === chainOrder(e).length) return e;
    order.splice(Math.max(0, Math.min(order.length, to)), 0, itemId);
    return withChainOrder(e, order);
  });
}

/** Removes effect `fxId`; Pan/Crop keeps its place relative to the other effects. */
export function removeEffect(p: Project, id: Id, fxId: Id): Project {
  return updateEvent<VideoEvent>(p, id, (e) => {
    const order = chainOrder(e);
    if (!order.includes(fxId)) return e;
    const { panCropIndex: _i, ...rest } = e;
    const index = order.filter((x) => x !== fxId).indexOf(PAN_CROP);
    const effects = e.effects.filter((fx) => fx.id !== fxId);
    return index ? { ...rest, effects, panCropIndex: index } : { ...rest, effects };
  });
}

// Transitions

/** Sets (or with null resets to a linear dissolve) the transition of an event's fade-in or exit fade. */
export function setTransition(p: Project, id: Id, edge: 'in' | 'out', spec: TransitionSpec | null): Project {
  const key = edge === 'in' ? 'transition' : 'transitionOut';
  // Within a split chain the fade-in belongs to its first member and the exit fade to its last.
  const chain = chainOfEvent(p, id);
  if (chain) id = edge === 'in' ? chain.first.id : chain.last.id;
  return updateEvent<VideoEvent>(p, id, (e) => {
    if (e.type !== 'video') return e;
    const { [key]: _old, ...rest } = e;
    if (spec && !isTransitionKind(spec.kind)) return e;
    // Every parameter present and in range, whatever the caller passed (a drop, a preset, a script of the future).
    return spec ? { ...rest, [key]: sanitizeTransition(spec.kind, spec.interp, structuredClone(spec.params), structuredClone(spec.progress)) } : (rest as VideoEvent);
  });
}

/**
 * Sets the length of an event's entrance (`in`) or exit (`out`) fade; 0 removes it. Clamped to the
 * event (for the first or last member of a split chain, to the chain). A fade set at a cut inside a
 * split chain separates the halves there.
 */
export function setFade(p: Project, id: Id, edge: 'in' | 'out', length: Ticks): Project {
  const key = edge === 'in' ? 'fadeIn' : 'fadeOut';
  if (length > 0) p = breakChainAt(p, id, edge);
  return updateEvent<VideoEvent>(p, id, (e) => {
    if (e.type !== 'video') return e;
    const v = Math.max(0, Math.min(fadeLimit(p, e, edge), Math.round(length)));
    if ((e[key] ?? 0) === v) return e;
    const { [key]: _old, ...rest } = e;
    return v ? { ...rest, [key]: v } : (rest as VideoEvent);
  });
}

/**
 * Turns the crossfade of one overlap on or off: `laterId` crossfades in from `earlierId` (one
 * relationship, nothing else changes). For split chains the relationship is between the chains:
 * turning it off removes it from every member.
 */
export function setCrossfade(p: Project, earlierId: Id, laterId: Id, on: boolean): Project {
  const earlier = chainOfEvent(p, earlierId)?.members.map((e) => e.id) ?? [earlierId];
  const later = chainOfEvent(p, laterId)?.members.map((e) => e.id) ?? [laterId];
  if (!on) {
    const drop = new Set(earlier);
    return mapEvents(p, new Set(later), (e) => (e.crossfadeFrom?.some((x) => drop.has(x)) ? withFrom(e, e.crossfadeFrom.filter((x) => !drop.has(x))) : e));
  }
  const linked = later.some((id) => findEventIn(p, id)?.crossfadeFrom?.some((x) => earlier.includes(x)));
  if (linked) return p;
  return updateEvent(p, laterId, (e) => withFrom(e, [...(e.crossfadeFrom ?? []), earlierId]));
}

function findEventIn(p: Project, id: Id): TimelineEvent | undefined {
  for (const t of p.tracks) for (const e of t.events) if (e.id === id) return e;
  return undefined;
}

/** The overlap between two events on one track, when `b` partially overlaps `a` from the right. */
export function partialOverlap(a: TimelineEvent, b: TimelineEvent): Ticks {
  return b.start > a.start && eventEnd(b) > eventEnd(a) && b.start < eventEnd(a) ? eventEnd(a) - b.start : 0;
}

export interface OverlapResult {
  project: Project;
  /** The overlap actually made, which may be shorter than asked for where the media ends. */
  length: Ticks;
  /** Why it is shorter, or why nothing changed. */
  note: string | null;
}

/**
 * Makes events `a` (earlier) and `b` (later) on one track overlap by
 * `length`, keeping their meeting point centered: `a`'s end and `b`'s start
 * move by half each (with their groups, so linked audio stays in sync), as
 * far as their media allows; the rest goes to the other side. Content never
 * moves on the timeline, and the overlap is set to crossfade with the event's
 * transition. Used for turning a cut into a transition and for typed
 * transition durations.
 */
export function setOverlap(p: Project, aId: Id, bId: Id, length: Ticks): OverlapResult {
  // Split chains overlap as wholes: the earlier chain's last member and the later chain's first member move.
  const ca = chainOfEvent(p, aId);
  const cb = chainOfEvent(p, bId);
  if (ca) aId = ca.last.id;
  if (cb) bId = cb.first.id;
  const a = allEvents(p, new Set([aId]))[0];
  const b = allEvents(p, new Set([bId]))[0];
  if (!a || !b || (ca?.start ?? a.start) >= b.start) return { project: p, length: 0, note: 'The events are not in order on one track.' };
  const current = eventEnd(a) - b.start;
  const want = Math.max(minEventLength(p), Math.round(length));
  if ((cb?.end ?? eventEnd(b)) <= eventEnd(a)) return { project: p, length: 0, note: 'One event contains the other, so they cannot transition.' };
  // How far a's end may move right (its media) and b's start may move left (its media), for both groups.
  const room = (e: TimelineEvent, edge: 'start' | 'end') => {
    let r = Infinity;
    for (const x of allEvents(p, expandGroups(p, [e.id]))) {
      const [left, right] = contentRoom(p, x);
      if (edge === 'end') r = Math.min(r, right);
      else r = Math.min(r, left, x.start);
    }
    return Math.max(0, r);
  };
  // Shrinking can never pass the events' own minimum length.
  const delta = want - current;
  let da: number;
  let db: number;
  if (delta >= 0) {
    const ra = room(a, 'end');
    const rb = room(b, 'start');
    da = Math.min(ra, Math.ceil(delta / 2));
    db = Math.min(rb, delta - da);
    da = Math.min(ra, delta - db);
  } else {
    const shrink = Math.min(-delta, current);
    da = -Math.ceil(shrink / 2);
    db = -(shrink + da);
  }
  let project = trimEvents(p, [aId], 'end', da);
  const aAfter = allEvents(project, new Set([aId]))[0];
  project = trimEvents(project, [bId], 'start', -db);
  const bAfter = allEvents(project, new Set([bId]))[0];
  const made = Math.max(0, eventEnd(aAfter) - bAfter.start);
  const span = (q: Project, id: Id, e: TimelineEvent): TimelineEvent => { const c = chainOfEvent(q, id); return c ? { ...e, start: c.start, length: c.end - c.start } : e; };
  if (made > 0 && partialOverlap(span(project, aId, aAfter), span(project, bId, bAfter))) project = setCrossfade(project, aId, bId, true);
  const short = made < want ? (made === current ? 'The media has no more frames beyond these events, so the overlap could not change.' : 'The media ends before the full length, so the overlap is shorter.')
    : made > want ? 'The events (or the halves of a split inside the transition) are too short for it to become that short.' : null;
  return { project, length: made, note: short };
}

/** An event edge a transition belongs to: its fade-in (`in`) or its exit fade (`out`). */
export interface TransitionTarget { id: Id; edge: 'in' | 'out' }

export interface DropResult {
  project: Project;
  target: TransitionTarget | null;
  /** Why nothing changed, or what was limited. */
  note: string | null;
}

/**
 * Applies `spec` where it is dropped at timeline time `t` on video event
 * `id`, following VEGAS's rules for where a dropped transition goes:
 * - inside the event's fade-in (a crossfade or an entrance fade): that
 *   fade-in's transition; inside its exit fade: that transition;
 * - inside a partial overlap that does not crossfade yet: the overlap starts
 *   crossfading with the transition;
 * - otherwise on the half of the event nearer the edge: at a cut (an event
 *   ending exactly where this one starts, or starting where it ends) the cut
 *   becomes an overlap of `length` centered on it, as far as the media allows
 *   (`setOverlap`); at a free edge an entrance or exit fade of `length`
 *   (at most half the event) against what is below.
 * Linked events are trimmed with their group, so linked audio stays in sync.
 */
export function dropTransition(p: Project, id: Id, t: Ticks, spec: TransitionSpec, length: Ticks): DropResult {
  const track = p.tracks.find((tr) => tr.type === 'video' && tr.events.some((e) => e.id === id));
  const e = track?.events.find((x) => x.id === id) as VideoEvent | undefined;
  if (!track || !e) return { project: p, target: null, note: 'Drop transitions on video events.' };
  const f = videoFades(track, e);
  // A split chain's windows are anchored to the chain; its fade-in belongs to its first member, its exit fade to its last.
  const [s0, s1] = f.span ? [f.span.start, f.span.end] : [e.start, eventEnd(e)];
  if (t < s0 + f.fadeIn) { const tid = f.span?.first.id ?? id; return { project: setTransition(p, tid, 'in', spec), target: { id: tid, edge: 'in' }, note: null }; }
  if (f.fadeOut && t >= s1 - f.fadeOut) { const tid = f.span?.last.id ?? id; return { project: setTransition(p, tid, 'out', spec), target: { id: tid, edge: 'out' }, note: null }; }
  // A partial overlap that does not crossfade yet.
  for (const o of eventsInRange(track, t, t + 1)) {
    if (o === e) continue;
    const [a, b] = o.start < e.start ? [o, e] : [e, o];
    if (partialOverlap(a, b) && t >= b.start && t < eventEnd(a)) {
      const project = setTransition(setCrossfade(p, a.id, b.id, true), b.id, 'in', spec);
      return { project, target: { id: b.id, edge: 'in' }, note: null };
    }
  }
  const edge: 'in' | 'out' = t < e.start + e.length / 2 ? 'in' : 'out';
  const neighbor = track.events.find((x) => x !== e && (edge === 'in' ? eventEnd(x) === e.start : x.start === eventEnd(e)));
  if (neighbor) {
    const [a, b] = edge === 'in' ? [neighbor, e] : [e, neighbor];
    const r = setOverlap(p, a.id, b.id, length);
    if (!r.length) return { project: p, target: null, note: `This cut cannot become a transition: ${r.note ?? 'there is no media beyond the events to overlap.'}` };
    return { project: setTransition(r.project, b.id, 'in', spec), target: { id: b.id, edge: 'in' }, note: r.note };
  }
  const fade = Math.max(minEventLength(p), Math.min(length, Math.floor(e.length / 2)));
  return { project: setTransition(setFade(p, id, edge, fade), id, edge, spec), target: { id, edge }, note: null };
}

/**
 * Sets `spec` on every existing fade (crossfades in, entrance and exit
 * fades) of the video events in `ids`, as VEGAS does when a transition is
 * applied to a selection. Cuts and edges without fades are left alone.
 */
export function transitionSelection(p: Project, ids: Iterable<Id>, spec: TransitionSpec): { project: Project; count: number } {
  let project = p;
  let count = 0;
  const done = new Set<string>();
  for (const track of p.tracks) {
    if (track.type !== 'video') continue;
    for (const e of track.events as VideoEvent[]) {
      if (![...ids].includes(e.id)) continue;
      const f = videoFades(track, e);
      // Members of a split chain share its fades: each fade is counted once.
      const inId = f.span?.first.id ?? e.id;
      const outId = f.span?.last.id ?? e.id;
      if (f.fadeIn && !done.has(`${inId}:in`)) { done.add(`${inId}:in`); project = setTransition(project, inId, 'in', spec); count++; }
      if (f.fadeOut && !done.has(`${outId}:out`)) { done.add(`${outId}:out`); project = setTransition(project, outId, 'out', spec); count++; }
    }
  }
  return { project, count };
}

// Pitch

/** Three octaves either way (0.3.4; two before): as far as the processor stays within 10 cents from 55 Hz up. */
export const MIN_PITCH = -3600;
export const MAX_PITCH = 3600;

const clampPitch = (c: number) => Math.min(MAX_PITCH, Math.max(MIN_PITCH, Math.round(c)));

/**
 * Transposes the audio events in `ids` by `cents`, each from its own current
 * pitch and clamped on its own to ±3600. Video events (linked or not) are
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
      notes.push(`The picture's shape differs (${nv.width}×${nv.height} instead of ${ov.width}×${ov.height}). Events that maintain the aspect ratio show it fitted inside the area the old picture covered, with bars on two sides there; events that do not are framed by the new picture's shape, as VEGAS does. Pan/Crop keyframes keep their values; adjust or reset the box to frame it differently.`);
    }
  }
  if (videos && nv?.rotation) notes.push(`${found.name} is turned ${nv.rotation}° by its metadata; Pan/Crop works on the upright picture.`);
  let tooShort: string | null = null;
  if (found.kind !== 'image' && using.length) {
    // A subclip's events never loop (0.2.8): past the file's end they show nothing, as in VEGAS.
    const needs = Math.max(0, ...using.filter((e) => !e.subclip && e.loop === undefined).map((e) => sourceRange(e)[1]));
    // Container durations may differ from the stream ends by parser rounding; allow a millisecond.
    if (needs > found.duration + TICKS_PER_SECOND / 1000) {
      tooShort = `The events read the source up to ${seconds(needs)}, but ${found.name} is ${seconds(found.duration)} long. It can replace this media only by looping: each repeat lasts as long as its ${found.kind === 'video' ? 'picture' : 'sound'}${found.video?.duration && Math.abs(found.video.duration - found.duration) > TICKS_PER_SECOND / 1000 ? ` (${seconds(found.video.duration)})` : ''}.`;
    }
  }
  return { events: using.length, errors, notes, tooShort };
}

/**
 * Binds the logical media entry `id` to another file (`found`, a probe of
 * it), as one edit (0.2.1: the entry keeps its id). Its events keep timing,
 * offsets, rates, keyframes, effects, gain, pitch, groups and crossfades; the
 * entry keeps its own Media FX, its native origin and its original name.
 * Pan/Crop keys keep the coordinates of the source they were made for
 * (`PanCrop.ref`), which the renderer maps onto the new picture; replacing
 * back to that size drops the reference again. An event that only shows its
 * whole picture shows the new one whole (0.2.7, as in VEGAS). Other entries, even ones
 * reading the same file, are untouched.
 */
export function replaceAsset(p: Project, id: Id, found: Asset, loop: boolean, unstatedLead = false): Project {
  const old = p.assets[id];
  if (!old) return p;
  const asset = bindAsset(old, found, unstatedLead);
  if (loop && asset.kind !== 'image' && asset.duration > 0) asset.loop = true;
  else delete asset.loop;
  return rebind(p, old, asset);
}

/** Replaces several entries by one file (each keeps its own id and settings); one edit. */
export function replaceAssets(p: Project, ids: readonly Id[], found: Asset, loop: boolean, unstatedLead = false): Project {
  return ids.reduce((q, id) => replaceAsset(q, id, found, loop, unstatedLead), p);
}

/**
 * `old` (a logical entry) bound to the file `found` describes: identity from the file, the rest
 * from the entry. An entry of an imported VEGAS project reads AAC sound as far in as VEGAS does
 * (`VEGAS_AAC_LEAD`) when the file does not state its encoder's silence (`unstatedLead`).
 */
function bindAsset(old: Asset, found: Asset, unstatedLead: boolean): Asset {
  const asset: Asset = { ...found, id: old.id };
  if (asset.audio) {
    const { lead: _l, ...audio } = asset.audio;
    asset.audio = old.origin === undefined ? audio : { ...audio, ...(unstatedLead ? { lead: VEGAS_AAC_LEAD } : {}), wholeLoop: true };
  }
  delete asset.unresolved;
  delete asset.loop;
  delete asset.original;
  delete asset.origin;
  delete asset.effects;
  if (old.origin) asset.origin = old.origin;
  const original = old.original ?? (old.origin ? undefined : old.name);
  if (original !== undefined && original !== asset.name) asset.original = original;
  if (old.effects?.length && asset.video) asset.effects = old.effects;
  return asset;
}

/** The project with entry `old` replaced by `asset` (same id), Pan/Crop references kept in the old picture size. */
function rebind(p: Project, old: Asset, asset: Asset): Project {
  const id = old.id;
  const oldSize: [number, number] | null = old.video ? [old.video.width, old.video.height] : null;
  const newSize: [number, number] | null = asset.video ? [asset.video.width, asset.video.height] : null;
  const project = { ...p, assets: { ...p.assets, [id]: asset } };
  if (!oldSize || !newSize) return project;
  const frame: [number, number] = [p.settings.width, p.settings.height];
  const ids = new Set(p.tracks.flatMap((t) => t.events.filter((e) => e.type === 'video' && e.source.kind === 'media' && e.source.assetId === id).map((e) => e.id)));
  return mapEvents(project, ids, (e) => {
    if (e.type !== 'video') return e;
    const ref = e.panCrop.ref ?? oldSize;
    const { ref: _r, fit, ...pc } = e.panCrop;
    // An event from VEGAS keeps following its media's shape, whatever it reads.
    const declared = fit && pc.keepAspect ? { fit } : {};
    if (ref[0] === newSize[0] && ref[1] === newSize[1]) return { ...e, panCrop: { ...pc, ...declared } };
    if (!e.panCrop.ref && !fit && pc.keepAspect && showsWhole(e.panCrop, oldSize, frame)) {
      const whole = defaultPanCrop(newSize, frame).keys[0];
      return { ...e, panCrop: { ...pc, keys: [{ ...whole, time: pc.keys[0].time, interp: pc.keys[0].interp }] } };
    }
    // Without Maintain aspect ratio the framing follows the new picture's shape, as VEGAS's does (`PanCrop.fit`);
    // framing already kept for another size stays the way it is mapped.
    const stretch = e.panCrop.ref || fit ? fit : pc.keepAspect ? undefined : 'stretch';
    return { ...e, panCrop: { ...pc, ref: [ref[0], ref[1]], ...(stretch ? { fit: stretch } : {}) } };
  });
}

/**
 * Gives an unresolved asset (from an imported native project) the identity
 * of the file located for it, in place: every event keeps its asset, timing
 * and settings. Pan/Crop keys stay in the native media size they were made
 * in (`PanCrop.ref`) when the located picture has another size.
 */
export function resolveAsset(p: Project, id: Id, found: Asset, unstatedLead = false): Project {
  const old = p.assets[id];
  if (!old) return p;
  const asset = bindAsset(old, found, unstatedLead);
  if (old.loop && asset.kind !== 'image' && asset.duration > 0) asset.loop = true;
  return rebind(p, old, asset);
}

/** Sets how many samples of an entry's sound are skipped at its start (`AudioInfo.lead`). */
export function setAssetLead(p: Project, id: Id, lead: number): Project {
  const a = p.assets[id];
  const n = Math.max(0, Math.min(MAX_LEAD, Math.round(lead)));
  if (!a?.audio || (a.audio.lead ?? 0) === n) return p;
  const { lead: _l, ...audio } = a.audio;
  return { ...p, assets: { ...p.assets, [id]: { ...a, audio: n ? { ...audio, lead: n } : audio } } };
}

/** Turns looping on or off; off is refused (null) while events read past the end of the file. */
export function setAssetLoop(p: Project, id: Id, loop: boolean): Project | null {
  const a = p.assets[id];
  if (!a || a.kind === 'image' || !!a.loop === loop) return p;
  if (!loop) {
    const needs = Math.max(0, ...p.tracks.flatMap((t) => t.events).filter((e) => e.source.kind === 'media' && e.source.assetId === id && e.loop === undefined && !e.clip).map((e) => sourceRange(e)[1]));
    if (needs > a.duration + TICKS_PER_SECOND / 1000) return null;
  }
  const next: Asset = { ...a };
  if (loop) next.loop = true;
  else delete next.loop;
  return { ...p, assets: { ...p.assets, [id]: next } };
}

/** Looping for several entries at once; null (with the entries refused) when one cannot stop looping. */
export function setAssetsLoop(p: Project, ids: readonly Id[], loop: boolean): { project: Project; refused: Id[] } {
  let next = p;
  const refused: Id[] = [];
  for (const id of ids) {
    const r = setAssetLoop(next, id, loop);
    if (r) next = r; else refused.push(id);
  }
  return { project: refused.length ? p : next, refused };
}

/** Removes the entries no event reads; entries in use stay. */
export function removeAssets(p: Project, ids: readonly Id[]): Project {
  return ids.reduce(removeAsset, p);
}

/** Gives entries fresh copies (new ids) of one entry's Media FX in place of their own chains. */
export function copyAssetEffects(p: Project, from: Id, to: readonly Id[]): Project {
  const src = p.assets[from]?.effects ?? [];
  return to.filter((id) => id !== from).reduce((q, id) => setAssetEffects(q, id, src.map((fx) => ({ ...structuredClone(fx), id: newId() }))), p);
}

// Audio fades

/**
 * Sets the fade-in or fade-out of audio events (length 0 removes it; lengths
 * are limited to each event), and optionally its curve. Video events are
 * left alone: their fades are transitions (`setFade`).
 */
export function setAudioFade(p: Project, ids: Iterable<Id>, edge: 'in' | 'out', length: Ticks | null, curve?: FadeCurve): Project {
  const set = new Set(ids);
  // A fade set at a cut inside a split chain separates the halves there.
  if (length !== null && length > 0) for (const id of set) p = breakChainAt(p, id, edge);
  const base = p;
  return mapEvents(p, set, (e) => {
    if (e.type !== 'audio') return e;
    const lenKey = edge === 'in' ? 'fadeIn' : 'fadeOut';
    const curveKey = edge === 'in' ? 'fadeInCurve' : 'fadeOutCurve';
    const next: AudioEvent = { ...e };
    if (length !== null) {
      const len = Math.max(0, Math.min(fadeLimit(base, e, edge), Math.round(length)));
      if (len) next[lenKey] = len; else delete next[lenKey];
    }
    if (curve !== undefined) {
      if (curve === 'linear') delete next[curveKey]; else next[curveKey] = curve;
    }
    return next[lenKey] === e[lenKey] && next[curveKey] === e[curveKey] ? e : next;
  });
}

// Split chains

/** The split chain `id` belongs to, or null. */
function chainOfEvent(p: Project, id: Id) {
  const track = p.tracks.find((t) => t.events.some((e) => e.id === id));
  return track ? chainOf(track, id) : null;
}

/**
 * The longest fade an edge can have: the event, or for the fade-in of a split chain's first member
 * (the fade-out of its last) the whole chain.
 */
function fadeLimit(p: Project, e: TimelineEvent, edge: 'in' | 'out'): Ticks {
  const c = chainOfEvent(p, e.id);
  if (c && edge === 'in' && c.first.id === e.id) return c.end - e.start;
  if (c && edge === 'out' && c.last.id === e.id) return eventEnd(e) - c.start;
  return e.length;
}

/** Separates a split chain at `id`'s `edge` when that edge is a cut inside the chain (a fade is being set there). */
function breakChainAt(p: Project, id: Id, edge: 'in' | 'out'): Project {
  const track = p.tracks.find((t) => t.events.some((e) => e.id === id));
  const c = track ? chainOf(track, id) : null;
  if (!track || !c) return p;
  const e = track.events.find((x) => x.id === id)!;
  const right = edge === 'in'
    ? (c.first.id === id ? null : e)
    : (c.last.id === id ? null : track.events.find((x) => x.continues && x.start === eventEnd(e) && chainOf(track, x.id) === c) ?? null);
  if (!right?.continues) return p;
  return updateEvent(p, right.id, (x) => { const { continues: _c, ...rest } = x; return rest as typeof x; });
}

// Markers

/** Markers sorted by time; markers at the same time keep their order (a newly placed one goes last among them). */
function sortMarkers(markers: Marker[]): Marker[] {
  return markers.slice().sort((a, b) => a.time - b.time);
}

function withMarkers(p: Project, markers: Marker[]): Project {
  if (markers.length) return { ...p, markers };
  const { markers: _m, ...rest } = p;
  return rest;
}

/** Places a marker, or with a length a region. */
export function addMarker(p: Project, time: Ticks, name = '', length = 0): { project: Project; id: Id } {
  const m: Marker = { id: newId(), time: Math.max(0, Math.round(time)), name, ...(length > 0 ? { length: Math.round(length) } : {}) };
  const before = (p.markers ?? []).filter((x) => x.time <= m.time);
  const after = (p.markers ?? []).filter((x) => x.time > m.time);
  return { project: withMarkers(p, [...before, m, ...after]), id: m.id };
}

/** Renames or moves markers, and resizes regions (a length of 0 makes one a marker); a moved marker goes after others already at its new time. */
export function updateMarkers(p: Project, patch: ReadonlyMap<Id, Partial<Pick<Marker, 'time' | 'name' | 'length'>>>): Project {
  const list = p.markers ?? [];
  if (!list.some((m) => patch.has(m.id))) return p;
  const moved: Marker[] = [];
  const kept: Marker[] = [];
  for (const m of list) {
    const q = patch.get(m.id);
    if (!q) { kept.push(m); continue; }
    const { length: _l, ...rest } = m;
    const { length: _q, ...change } = q;
    const length = Math.max(0, Math.round(q.length ?? m.length ?? 0));
    const next: Marker = { ...rest, ...change, time: Math.max(0, Math.round(q.time ?? m.time)), ...(length ? { length } : {}) };
    if (next.time !== m.time) moved.push(next); else kept.push(next);
  }
  return withMarkers(p, sortMarkers([...kept, ...moved]));
}

export function deleteMarkers(p: Project, ids: Iterable<Id>): Project {
  const set = new Set(ids);
  const list = p.markers ?? [];
  if (!list.some((m) => set.has(m.id))) return p;
  return withMarkers(p, list.filter((m) => !set.has(m.id)));
}

// Track and Output FX

/** Replaces a video track's effect chain (an empty chain is not stored). */
export function setTrackVideoEffects(p: Project, trackId: Id, effects: Effect[]): Project {
  return setTrack(p, trackId, { videoEffects: effects });
}

/** Changes the Master Bus (0.2.4); neutral values are not stored (`withMaster`). */
export function setMaster(p: Project, patch: Partial<MasterBus>): Project {
  return withMaster(p, { ...p.master, ...patch });
}

/** Replaces the Master Audio FX (an empty chain is not stored). */
export function setMasterEffects(p: Project, effects: AudioEffect[]): Project {
  return setMaster(p, { effects: effects.length ? effects : undefined });
}

export function setOutputEffects(p: Project, effects: Effect[]): Project {
  if (effects.length) return { ...p, outputEffects: effects };
  const { outputEffects: _o, ...rest } = p;
  return rest;
}

/** Replaces an audio event's Audio Event FX (an empty chain is not stored). */
export function setEventAudioEffects(p: Project, eventId: Id, effects: AudioEffect[]): Project {
  return updateEvent<TimelineEvent>(p, eventId, (e) => {
    if (e.type !== 'audio') return e;
    if (effects.length) return { ...e, effects };
    const { effects: _e, ...rest } = e;
    return rest;
  });
}

/** Adds effects (fresh copies, new ids) to the end of each audio event's chain. */
export function addEventAudioEffects(p: Project, ids: readonly Id[], effects: readonly AudioEffect[]): Project {
  const set = new Set(ids);
  return mapEvents(p, set, (e) => (e.type === 'audio' ? { ...e, effects: [...(e.effects ?? []), ...effects.map((fx) => ({ ...structuredClone(fx), id: newId() }))] } : e));
}

/** Replaces a media entry's Media FX (video; an empty chain is not stored). Every event of the entry shows them. */
export function setAssetEffects(p: Project, assetId: Id, effects: Effect[]): Project {
  const a = p.assets[assetId];
  if (!a) return p;
  let next: Asset;
  if (effects.length) next = { ...a, effects };
  else { const { effects: _e, ...rest } = a; next = rest; }
  return { ...p, assets: { ...p.assets, [assetId]: next } };
}

// Takes (0.2.7)

/** The take an event plays, as a take. */
const ownTake = (e: TimelineEvent, name?: string, other?: Take): Take | null => (e.source.kind === 'media' ? {
  assetId: e.source.assetId, start: sourceBase(e), ...(name ? { name } : {}), ...(e.subclip ? { subclip: true as const } : {}), ...(e.clip ? { clip: e.clip } : {}),
  // Beside a take that says which way it is played, this one does too, so that it comes back as it was.
  ...(other?.reverse !== undefined ? { reverse: !!e.reverse } : {}),
} : null);

/** An event playing take `t` instead: its media, its source position and whether that is a subclip change; its keys, effects and timing do not. */
function playing<E extends TimelineEvent>(e: E, t: Take): E {
  if (e.source.kind !== 'media') return e;
  const { subclip: _s, clip: _c, reverse: way, ...rest } = e;
  return { ...rest, source: { ...e.source, assetId: t.assetId }, sourceStart: t.start, ...(t.subclip ? { subclip: true } : {}), ...(t.clip ? { clip: t.clip } : {}), ...(t.reverse ?? way ? { reverse: true } : {}) } as E;
}

/** Adds media as a take of each event (where its type fits), read from `start` (the event's own place when absent); `activate` plays it. */
export function addTake(p: Project, ids: readonly Id[], assetId: Id, activate: boolean, start?: Ticks, name?: string): Project {
  const asset = p.assets[assetId];
  if (!asset) return p;
  return ids.reduce((q, id) => updateEvent(q, id, (e) => {
    // A video event takes pictures, an audio event sound.
    if (e.source.kind !== 'media' || (e.type === 'audio' ? !asset.audio : asset.kind === 'audio')) return e;
    const t: Take = { assetId, start: start ?? sourceBase(e), ...(name ? { name } : {}) };
    const list = [...(e.takes ?? [])];
    if (list.length >= MAX_TAKES) return e;
    if (!activate) return { ...e, takes: [...list, t] };
    const mine = ownTake(e, e.native?.name);
    return { ...playing(e, t), takes: mine ? [...list, mine] : list };
  }), p);
}

/** Plays the event's take `index` (of its alternatives); its own goes among them in that place. */
export function switchTake(p: Project, id: Id, index: number): Project {
  return updateEvent(p, id, (e) => {
    const list = e.takes ?? [];
    const t = list[index];
    const mine = ownTake(e, undefined, t);
    if (!t || !mine) return e;
    return { ...playing(e, t), takes: list.map((x, i) => (i === index ? mine : x)) };
  });
}

/** Steps each event to its next (or previous) take, round its list. */
export function cycleTakes(p: Project, ids: readonly Id[], dir: 1 | -1): Project {
  return ids.reduce((q, id) => {
    const e = q.tracks.flatMap((t) => t.events).find((x) => x.id === id);
    const n = e?.takes?.length ?? 0;
    if (!e || !n) return q;
    // The alternatives in order, the playing one before the first: next is the first, previous the last.
    if (dir > 0) {
      const t = e.takes![0];
      const mine = ownTake(e, undefined, t);
      return mine ? updateEvent(q, id, (x) => ({ ...playing(x, t), takes: [...x.takes!.slice(1), mine] })) : q;
    }
    const t = e.takes![n - 1];
    const mine = ownTake(e, undefined, t);
    return mine ? updateEvent(q, id, (x) => ({ ...playing(x, t), takes: [mine, ...x.takes!.slice(0, n - 1)] })) : q;
  }, p);
}

/** Takes out an alternative take, or with 'active' the one playing (the next one plays instead). */
export function deleteTake(p: Project, id: Id, index: number | 'active'): Project {
  return updateEvent(p, id, (e) => {
    const list = e.takes ?? [];
    if (index === 'active') {
      if (!list.length) return e;
      const rest = list.slice(1);
      const next = playing(e, list[0]);
      if (rest.length) return { ...next, takes: rest };
      const { takes: _t, ...plain } = next;
      return plain as typeof e;
    }
    const rest = list.filter((_, i) => i !== index);
    if (rest.length) return { ...e, takes: rest };
    const { takes: _t, ...plain } = e;
    return plain as typeof e;
  });
}

/** Renames an alternative take. */
export function renameTake(p: Project, id: Id, index: number, name: string): Project {
  return updateEvent(p, id, (e) => (e.takes?.[index] ? { ...e, takes: e.takes.map((t, i) => (i === index ? { ...t, name: name.slice(0, 200) } : t)) } : e));
}
