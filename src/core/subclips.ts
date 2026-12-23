/**
 * Reusable subclips (0.3.4): named parts of a media entry in Project Media (`model.ts`, `Subclip`).
 * A subclip holds no file, no effect and no timing of an event: it is a range of the entry's own
 * source time, and which way it is read. An event made from it reads the entry itself from there on,
 * so everything decoded for the file is shared and nothing has to be rendered.
 */

import type { Asset, ClipRef, Id, Project, Subclip, Take, TimelineEvent, VideoEvent } from './model.ts';
import { MAX_SUBCLIPS, MAX_TAKES, clipEnds, eventLoop, minEventLength, newId, sourceBase, sourceRange, sourceTime, velocityOf, wrapped } from './model.ts';
import { insertMedia, newVideoEvent, updateEvent } from './edit.ts';
import { TICKS_PER_SECOND, type Ticks } from './time.ts';

const NONE: readonly Subclip[] = [];
export const subclipsOf = (p: Project): readonly Subclip[] => p.subclips ?? NONE;
export const subclipById = (p: Project, id: Id | undefined): Subclip | undefined => (id ? p.subclips?.find((s) => s.id === id) : undefined);
export const clipRef = (s: Subclip): ClipRef => ({ id: s.id, start: s.start, length: s.length });

/** The shortest subclip: one sample of 48 kHz sound. */
export const MIN_SUBCLIP: Ticks = TICKS_PER_SECOND / 48000;

/** A range brought inside the entry's file (from its start, up to its end where that is known), or null when nothing is left of it. */
export function boundedRange(a: Asset, start: Ticks, length: Ticks): { start: Ticks; length: Ticks } | null {
  if (a.kind === 'image' || !Number.isFinite(start) || !Number.isFinite(length)) return null;
  const s0 = Math.max(0, Math.round(start));
  const s1 = Math.min(a.duration > 0 ? a.duration : Infinity, Math.round(start + length));
  return s1 - s0 >= MIN_SUBCLIP ? { start: s0, length: s1 - s0 } : null;
}

/** A name nobody in the project has yet: "Clip", "Clip (2)", … */
export function freeName(p: Project, name: string): string {
  const taken = new Set(subclipsOf(p).map((s) => s.name));
  const base = name.trim().slice(0, 180) || 'Subclip';
  if (!taken.has(base)) return base;
  for (let n = 2; ; n++) if (!taken.has(`${base} (${n})`)) return `${base} (${n})`;
}

export function addSubclip(p: Project, s: Omit<Subclip, 'id'>, id: Id = newId()): { project: Project; id: Id } | null {
  const a = p.assets[s.assetId];
  if (!a || subclipsOf(p).length >= MAX_SUBCLIPS) return null;
  const r = boundedRange(a, s.start, s.length);
  if (!r) return null;
  return { project: { ...p, subclips: [...subclipsOf(p), { ...s, ...r, name: s.name.slice(0, 200), id }] }, id };
}

/**
 * The part of its file an event plays, as a subclip of it: what is read from its first moment to its
 * last, backward when it plays backward. Its rate, pitch, effects, fades and level are not part of
 * it. With a velocity envelope that turns round, the whole stretch it passes through is taken, once.
 * Looping media is taken from the repeat the event begins in, or whole when the event plays more
 * than one. Null: nothing in the file, or a still.
 */
export function rangeOfEvent(p: Project, e: TimelineEvent): Omit<Subclip, 'id' | 'name'> | null {
  if (e.source.kind !== 'media') return null;
  const a = p.assets[e.source.assetId];
  if (!a) return null;
  let [lo, hi] = sourceRange(e);
  const loop = eventLoop(a, e);
  if (loop) {
    const w = wrapped(loop, lo);
    if (hi - lo >= loop.period || w + (hi - lo) > loop.from + loop.period) [lo, hi] = [loop.from, loop.from + loop.period];
    else [lo, hi] = [w, w + (hi - lo)];
  }
  const own = clipEnds(e);
  if (own) [lo, hi] = [Math.max(lo, own[0]), Math.min(hi, own[1])];
  const r = boundedRange(a, lo, hi - lo);
  if (!r) return null;
  // Which way it runs: an envelope may turn, so by where it ends.
  const back = velocityOf(e) ? sourceTime(e, e.start + e.length) < sourceBase(e) : !!e.reverse;
  return { assetId: a.id, ...r, ...(back ? { reverse: true as const } : {}), stream: e.type };
}

/** Changes a subclip's name, range or direction. Events already made from it keep what they play. */
export function updateSubclip(p: Project, id: Id, patch: Partial<Pick<Subclip, 'name' | 'start' | 'length'>> & { reverse?: boolean; stream?: Subclip['stream'] | null }): Project {
  const s = subclipById(p, id);
  const a = s && p.assets[s.assetId];
  if (!s || !a) return p;
  const r = boundedRange(a, patch.start ?? s.start, patch.length ?? s.length);
  if (!r) return p;
  const next: Subclip = { ...s, ...r, name: (patch.name ?? s.name).trim().slice(0, 200) || s.name };
  if (patch.reverse !== undefined) { if (patch.reverse) next.reverse = true; else delete next.reverse; }
  if (patch.stream !== undefined) { if (patch.stream) next.stream = patch.stream; else delete next.stream; }
  if (JSON.stringify(next) === JSON.stringify(s)) return p;
  return { ...p, subclips: subclipsOf(p).map((x) => (x.id === id ? next : x)) };
}

/** The events and takes that say they were made from a subclip. */
export const subclipUses = (p: Project, id: Id): Id[] => p.tracks.flatMap((t) => t.events.filter((e) => e.clip?.id === id || e.takes?.some((x) => x.clip?.id === id)).map((e) => e.id));

/**
 * Takes subclips off the list. Their events go on playing what they play: each keeps its range,
 * so nothing on the timeline changes; the entry and its file stay too.
 */
export function removeSubclips(p: Project, ids: readonly Id[]): Project {
  const gone = new Set(ids);
  const left = subclipsOf(p).filter((s) => !gone.has(s.id));
  if (left.length === subclipsOf(p).length) return p;
  if (left.length) return { ...p, subclips: left };
  const { subclips: _s, ...rest } = p;
  return rest;
}

export function duplicateSubclip(p: Project, id: Id): { project: Project; id: Id } | null {
  const s = subclipById(p, id);
  if (!s) return null;
  const { id: _id, native: _n, ...rest } = s;
  return addSubclip(p, { ...rest, name: freeName(p, s.name) });
}

/** An event made to read subclip `s`, from its beginning (its end when it is reversed). */
function reading<E extends TimelineEvent>(e: E, s: Subclip): E {
  // Like VEGAS's, it is never repeated with its file unless its own Loop is on (`EventBase.subclip`).
  return { ...e, offset: s.start, subclip: true, clip: clipRef(s), ...(s.reverse ? { reverse: true, sourceStart: s.start + s.length } : {}) } as E;
}

/** Puts a subclip on the timeline at `at` (snapped by the caller), picture and sound linked, its own length long. */
export function insertSubclip(p: Project, id: Id, at: Ticks, videoTrack?: Id | null, audioTrack?: Id | null, length?: Ticks): { project: Project; ids: Id[] } {
  const s = subclipById(p, id);
  if (!s) return { project: p, ids: [] };
  const own = Math.max(minEventLength(p), Math.round(length ?? s.length));
  return insertMedia(p, s.assetId, at, videoTrack, audioTrack, { length: own, ...(s.stream ? { stream: s.stream } : {}), of: (e) => reading(e, s) });
}

/** Adds a subclip to events as a take (0.3.4); `activate` plays it. */
export function addSubclipTake(p: Project, ids: readonly Id[], id: Id, activate: boolean, choose: (p: Project, event: Id, index: number) => Project): Project {
  const s = subclipById(p, id);
  const a = s && p.assets[s.assetId];
  if (!s || !a) return p;
  return ids.reduce((q, eventId) => {
    const e = q.tracks.flatMap((t) => t.events).find((x) => x.id === eventId);
    if (!e || e.source.kind !== 'media' || (e.type === 'audio' ? !a.audio : a.kind === 'audio') || (e.takes?.length ?? 0) >= MAX_TAKES) return q;
    const t: Take = { assetId: s.assetId, start: s.reverse ? s.start + s.length : s.start, name: s.name, subclip: true, clip: clipRef(s), reverse: !!s.reverse };
    const next = updateEvent(q, eventId, (x) => ({ ...x, takes: [...(x.takes ?? []), t] }));
    return activate ? choose(next, eventId, (e.takes?.length ?? 0)) : next;
  }, p);
}

/** An event for the file's other stream that plays exactly what `e` plays, when it plays it (`switches.ts`, `addStream`). */
export function counterpart(p: Project, type: 'video' | 'audio', e: TimelineEvent): TimelineEvent {
  const shared = {
    id: newId(), start: e.start, length: e.length, offset: e.offset, groupId: e.groupId, source: { kind: 'media' as const, assetId: (e.source as { assetId: Id }).assetId },
    ...(e.rate !== undefined ? { rate: e.rate } : {}), ...(e.reverse ? { reverse: true } : {}), ...(e.sourceStart !== undefined ? { sourceStart: e.sourceStart } : {}),
    ...(e.subclip ? { subclip: true as const } : {}), ...(e.clip ? { clip: e.clip } : {}), ...(e.loop !== undefined ? { loop: e.loop } : {}),
  };
  if (type === 'audio') return { ...shared, type, gain: 1, pitch: 0 };
  return { ...newVideoEvent(p, shared.source, e.start, e.length, e.offset), ...shared, type } as VideoEvent;
}
