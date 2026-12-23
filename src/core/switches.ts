/**
 * Event switches, healing, closing gaps and event attributes (0.3.4). Pure edits on whole
 * selections, one undo step each; what is locked is kept by `locks.ts`, not here.
 */

import type { AudioEvent, Id, Project, TimelineEvent, VideoEvent } from './model.ts';
import { MAX_NORMALIZE, eventEnd, sortEvents, sourceBase, sourceDelta, sourceSize, withClock } from './model.ts';
import { continuesFrom } from './timeline.ts';
import type { Clipboard } from './edit.ts';
import { expandGroups, stampCrossfades } from './edit.ts';
import type { Ticks } from './time.ts';

const edit = (p: Project, ids: Iterable<Id>, fn: (e: TimelineEvent) => TimelineEvent): Project => {
  const set = new Set(ids);
  let any = false;
  const tracks = p.tracks.map((t) => {
    if (!t.events.some((e) => set.has(e.id))) return t;
    let hit = false;
    const events = t.events.map((e) => { if (!set.has(e.id)) return e; const n = fn(e); hit ||= n !== e; return n; });
    any ||= hit;
    return hit ? { ...t, events } : t;
  });
  return any ? { ...p, tracks } : p;
};

export interface SwitchValues {
  mute: boolean;
  locked: boolean;
  /** null: as the media entry says. */
  loop: boolean | null;
  invertPhase: boolean;
  /** The gain measured for each event, by its id; null turns Normalize off. */
  normalize: ReadonlyMap<Id, number> | null;
  reduceInterlace: boolean;
  keepAspect: boolean;
  /** 1: every source frame. */
  undersample: number;
}
/** Which events a switch is for. */
export const SWITCH_TYPE: Readonly<Record<keyof SwitchValues, 'audio' | 'video' | null>> = { mute: null, locked: null, loop: null, invertPhase: 'audio', normalize: 'audio', reduceInterlace: 'video', keepAspect: 'video', undersample: 'video' };

const without = <T extends object>(e: T, k: string): T => { if (!(k in e)) return e; const { [k]: _x, ...rest } = e as Record<string, unknown>; return rest as T; };
const flag = (e: TimelineEvent, k: string, on: boolean): TimelineEvent => (on ? ((e as unknown as Record<string, unknown>)[k] === true ? e : { ...e, [k]: true }) : without(e, k));

/** Sets one switch on the events of `ids` it is for; the others stay as they are. What is off is not stored. */
export function setSwitch<K extends keyof SwitchValues>(p: Project, ids: Iterable<Id>, key: K, value: SwitchValues[K]): Project {
  const type = SWITCH_TYPE[key];
  return edit(p, ids, (e) => {
    if (type && e.type !== type) return e;
    if (key === 'loop') {
      if (e.source.kind !== 'media' || p.assets[e.source.assetId]?.kind === 'image') return e;
      return value === null ? without(e, 'loop') : e.loop === value ? e : { ...e, loop: value as boolean };
    }
    if (key === 'normalize') {
      const g = (value as ReadonlyMap<Id, number> | null)?.get(e.id);
      if (value !== null && g === undefined) return e;
      return g === undefined ? without(e, 'normalize') : { ...(e as AudioEvent), normalize: Math.min(MAX_NORMALIZE, g) };
    }
    if (key === 'keepAspect') { const v = e as VideoEvent; return v.panCrop.keepAspect === value ? e : { ...v, panCrop: { ...v.panCrop, keepAspect: value as boolean } }; }
    if (key === 'undersample') {
      const v = value as number;
      if (e.source.kind !== 'media') return e;
      return v >= 1 || !(v > 0) ? without(e, 'undersample') : { ...(e as VideoEvent), undersample: v };
    }
    if (key === 'reduceInterlace' && e.source.kind !== 'media') return e;
    return flag(e, key, value as boolean);
  });
}

// Healing splits

/** What two halves of a split may differ in: where they are, what they read, and their outer edges. */
const HALVES = new Set(['id', 'start', 'length', 'offset', 'sourceStart', 'continues', 'crossfadeFrom', 'groupId', 'native', 'takes', 'fadeIn', 'fadeOut', 'fadeInCurve', 'fadeOutCurve', 'transition', 'transitionOut']);

const DIFFERENCES: Readonly<Record<string, string>> = { effects: 'effects', panCrop: 'Pan/Crop', opacity: 'opacity', gain: 'gain', normalize: 'Normalize', pitch: 'pitch', stretch: 'stretch method', channels: 'channels', mute: 'Mute', locked: 'Lock', loop: 'Loop', invertPhase: 'Invert phase', resample: 'resample mode', undersample: 'Undersample rate', reduceInterlace: 'Reduce interlace flicker', clip: 'subclips' };

/** Why `b` cannot be joined to `a` before it, or null when the two are pieces of one event. */
export function healProblem(a: TimelineEvent, b: TimelineEvent): string | null {
  if (a.type !== b.type || eventEnd(a) !== b.start) return 'they do not touch';
  if (!continuesFrom(a, b)) return 'the second does not go on where the first stops in its source';
  const [x, y] = [a as unknown as Record<string, unknown>, b as unknown as Record<string, unknown>];
  // A split gives the effects of the second piece ids of their own.
  const text = (k: string, v: unknown) => (k === 'effects' && Array.isArray(v) ? JSON.stringify(v.map(({ id: _id, ...fx }) => fx)) : JSON.stringify(v));
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!HALVES.has(k) && x[k] !== y[k] && text(k, x[k]) !== text(k, y[k])) return `their settings differ (${DIFFERENCES[k] ?? k})`;
  if (a.fadeOut || b.fadeIn) return 'there is a fade between them';
  if (JSON.stringify((a.takes ?? []).map((t) => t.assetId)) !== JSON.stringify((b.takes ?? []).map((t) => t.assetId))) return 'their takes differ';
  return null;
}

/** Joins the selected pieces that touch and continue each other on their track. `why`: for a pair that could not be joined. */
export function healEvents(p: Project, ids: Iterable<Id>): { project: Project; joined: number; why: string | null } {
  const set = expandGroups(p, ids);
  let joined = 0;
  let why: string | null = null;
  const gone = new Map<Id, Id>();
  const tracks = p.tracks.map((t) => {
    const mine = t.events.filter((e) => set.has(e.id));
    if (mine.length < 2) return t;
    const out = new Map<Id, TimelineEvent | null>();
    let run = mine[0];
    for (const b of mine.slice(1)) {
      const no = healProblem(run, b);
      if (no) { why ??= no; run = b; continue; }
      // The first piece's start and the second's end.
      const whole = take(b, { ...run, length: run.length + b.length }, ['fadeOut', b.type === 'audio' ? 'fadeOutCurve' : 'transitionOut'], 0);
      out.set(run.id, whole);
      out.set(b.id, null);
      gone.set(b.id, run.id);
      joined++;
      run = whole;
    }
    if (!out.size) return t;
    return { ...t, events: t.events.flatMap((e) => { const n = out.get(e.id); return n === undefined ? [e] : n ? [n] : []; }) };
  });
  if (!joined) return { project: p, joined, why };
  const root = (id: Id): Id => { let x = id; while (gone.has(x)) x = gone.get(x)!; return x; };
  // Events that crossfaded in from a piece now do from the whole.
  const project = { ...p, tracks: tracks.map((t) => (t.events.some((e) => e.crossfadeFrom?.some((x) => gone.has(x))) ? { ...t, events: t.events.map((e) => (e.crossfadeFrom?.some((x) => gone.has(x)) ? { ...e, crossfadeFrom: [...new Set(e.crossfadeFrom.map(root))] } : e)) } : t)) };
  return { project, joined, why };
}

/**
 * Closes the gaps among the selected events: where none of them plays on any track, everything
 * selected after it moves back by as much, all tracks together, so that what is in sync stays so.
 * With events of one track selected that is that track's own gaps. Nothing unselected moves.
 */
export function closeGaps(p: Project, ids: Iterable<Id>): { project: Project; closed: number } {
  const set = expandGroups(p, ids);
  const list = p.tracks.flatMap((t) => t.events).filter((e) => set.has(e.id)).sort((a, b) => a.start - b.start);
  let project = p;
  let closed = 0;
  let end = -1;
  let back: Ticks = 0;
  const moves = new Map<Ticks, Id[]>();
  for (const e of list) {
    if (end >= 0 && e.start > end) { back += e.start - end; closed++; }
    if (back) moves.set(back, [...(moves.get(back) ?? []), e.id]);
    end = Math.max(end, eventEnd(e));
  }
  if (!closed) return { project: p, closed };
  const by = new Map<Id, Ticks>();
  for (const [d, list] of moves) for (const id of list) by.set(id, d);
  project = { ...p, tracks: p.tracks.map((t) => (t.events.some((e) => by.has(e.id)) ? { ...t, events: sortEvents(t.events.map((e) => (by.has(e.id) ? { ...e, start: e.start - by.get(e.id)! } : e))) } : t)) };
  return { project: stampCrossfades(p, project, by.keys()), closed };
}

/** The events of the tracks `ids` are on that start with or after the first of them there. */
export function eventsToEnd(p: Project, ids: Iterable<Id>): Id[] {
  const set = new Set(ids);
  return p.tracks.flatMap((t) => { const first = t.events.find((e) => set.has(e.id)); return first ? t.events.filter((e) => e.start >= first.start).map((e) => e.id) : []; });
}

/** Every event that starts at or after `at`, on every track; what the cursor is inside of is not after it. */
export const eventsAfter = (p: Project, at: Ticks): Id[] => p.tracks.flatMap((t) => t.events.filter((e) => e.start >= at).map((e) => e.id));

// Event attributes

export const ATTRIBUTES = [
  { id: 'fx', label: 'Event FX', help: 'The whole effect chain with its animation (video or audio)' },
  { id: 'panCrop', label: 'Pan/Crop and masks', help: 'Position, size, rotation, crop and masks with their keyframes' },
  { id: 'level', label: 'Opacity / gain', help: 'Opacity of video events, gain and Normalize of audio events' },
  { id: 'fades', label: 'Fades', help: 'Fade lengths and curves, and the transitions they use' },
  { id: 'pitch', label: 'Pitch and stretch method', help: 'Audio events: pitch, Preserve pitch, method, formants' },
  { id: 'rate', label: 'Playback rate, reverse, velocity', help: 'How fast and which way the source plays; each event keeps its length and where it starts in its source' },
  { id: 'resample', label: 'Resample and undersample', help: 'Video events: resample mode and Undersample rate' },
  { id: 'channels', label: 'Channels', help: 'Audio events: Both, Left Only, Right Only, Combine or Swap' },
  { id: 'switches', label: 'Switches', help: 'Mute, Loop, Invert phase, Reduce interlace flicker, Maintain aspect ratio (Lock is never pasted)' },
] as const;
export type AttributeId = (typeof ATTRIBUTES)[number]['id'];

const shiftAll = <T>(v: T, d: Ticks): T => {
  // Keys anywhere in a chain (`anim` channels) or a Pan/Crop, by their animation time.
  if (!d || v === null || typeof v !== 'object') return v;
  if (Array.isArray(v)) return v.map((x) => shiftAll(x, d)) as T;
  const o = v as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) out[k] = k === 'time' && typeof x === 'number' && 'interp' in o ? x + d : shiftAll(x, d);
  return out as T;
};
const take = (from: TimelineEvent, to: TimelineEvent, keys: readonly string[], d: Ticks): TimelineEvent => {
  let out = to as unknown as Record<string, unknown>;
  for (const k of keys) {
    const v = (from as unknown as Record<string, unknown>)[k];
    if (v === undefined) out = without(out, k);
    else out = { ...out, [k]: shiftAll(structuredClone(v), d) };
  }
  return out as unknown as TimelineEvent;
};
const FIELDS: Readonly<Record<Exclude<AttributeId, 'panCrop' | 'switches' | 'rate'>, { video: readonly string[]; audio: readonly string[] }>> = {
  fx: { video: ['effects', 'panCropIndex'], audio: ['effects'] },
  level: { video: ['opacity'], audio: ['gain'] },
  fades: { video: ['fadeIn', 'fadeOut', 'transition', 'transitionOut'], audio: ['fadeIn', 'fadeOut', 'fadeInCurve', 'fadeOutCurve'] },
  pitch: { video: [], audio: ['pitch', 'preservePitch', 'stretch'] },
  resample: { video: ['resample', 'undersample'], audio: [] },
  channels: { video: [], audio: ['channels'] },
};

/** The events of a clipboard attributes are taken from: its first of each type. */
export const attributeSources = (clip: Clipboard | null): { video?: VideoEvent; audio?: AudioEvent } => ({
  video: clip?.items.find((i) => i.event.type === 'video')?.event as VideoEvent | undefined,
  audio: clip?.items.find((i) => i.event.type === 'audio')?.event as AudioEvent | undefined,
});

/**
 * Pastes the chosen attributes of the copied events onto `ids`: video onto video, audio onto audio.
 * Source, place, length, takes, groups and names stay. Keyframes keep their distance from the
 * event's start; effects get ids of their own; a Pan/Crop made for a picture of another size is
 * fitted to the new one as after replacing media.
 */
export function pasteAttributes(p: Project, clip: Clipboard | null, ids: Iterable<Id>, which: ReadonlySet<AttributeId>, newId: () => Id): Project {
  const src = attributeSources(clip);
  return edit(p, ids, (e) => {
    const from = src[e.type];
    if (!from) return e;
    const d = e.offset - from.offset;
    let out: TimelineEvent = e;
    for (const [id, f] of Object.entries(FIELDS) as [keyof typeof FIELDS, { video: readonly string[]; audio: readonly string[] }][]) if (which.has(id) && f[e.type].length) out = take(from, out, f[e.type], d);
    if (which.has('fx')) out = { ...out, effects: ((out as VideoEvent).effects ?? []).map((fx) => ({ ...fx, id: newId() })) } as TimelineEvent;
    if (which.has('fx') && e.type === 'audio' && !(out as AudioEvent).effects?.length) out = without(out, 'effects');
    if (which.has('level') && e.type === 'audio') { const n = (from as AudioEvent).normalize; const { normalize: _n, ...rest } = out as AudioEvent; out = n === undefined || from.source.kind !== 'media' || (e.source as { assetId: Id }).assetId !== (from.source as { assetId: Id }).assetId ? rest as AudioEvent : { ...rest, normalize: n } as AudioEvent; }
    if (which.has('fades')) for (const k of ['fadeIn', 'fadeOut'] as const) { const len = (out as VideoEvent)[k]; if (len && len > out.length) out = { ...out, [k]: out.length }; }
    if (e.type === 'video' && which.has('panCrop')) {
      const [a, b] = [from as VideoEvent, out as VideoEvent];
      const ref = a.panCrop.ref ?? sourceSize(p, a);
      const size = sourceSize(p, b);
      const { ref: _r, ...pc } = shiftAll(structuredClone(a.panCrop), d);
      out = { ...b, panCrop: { ...pc, ...(ref[0] === size[0] && ref[1] === size[1] ? {} : { ref: [ref[0], ref[1]] as [number, number] }) } };
    }
    if (which.has('rate') && e.source.kind === 'media' && from.source.kind === 'media') {
      // Played the other way round, it starts at the other end of what it plays now.
      const at = !!from.reverse === !!e.reverse ? sourceBase(e) : sourceBase(e) + sourceDelta(e, e.length);
      out = withClock(take(from, { ...out, sourceStart: at }, e.type === 'video' ? ['rate', 'reverse', 'velocity'] : ['rate', 'reverse'], d));
    }
    if (which.has('switches')) {
      for (const k of ['mute', 'loop', 'invertPhase', 'reduceInterlace'] as const) { const v = (from as unknown as Record<string, unknown>)[k]; out = v === undefined ? without(out, k) : { ...out, [k]: v } as TimelineEvent; }
      if (out.type === 'video') out = { ...out, panCrop: { ...out.panCrop, keepAspect: (from as VideoEvent).panCrop.keepAspect } };
    }
    return out;
  });
}

// Streams and sync of linked events

/** Whether `e` can be given its file's other stream: the file has it and no linked event of `e` plays it. */
export function missingStream(p: Project, e: TimelineEvent): 'video' | 'audio' | null {
  if (e.source.kind !== 'media') return null;
  const id = e.source.assetId;
  const a = p.assets[id];
  const other = e.type === 'video' ? 'audio' : 'video';
  if (!a || a.kind === 'image' || (other === 'audio' ? !a.audio : !a.video || a.kind === 'audio')) return null;
  const has = !!e.groupId && p.tracks.some((t) => t.type === other && t.events.some((o) => o.groupId === e.groupId && o.source.kind === 'media' && o.source.assetId === id));
  return has ? null : other;
}

/**
 * Adds the sound of a picture's file (or the picture of a sound's) under it: the same part of the
 * file at the same time and speed, linked with it, on the nearest track of its type (`target`, or a
 * new one). Null when there is none to add.
 */
export function addStream(p: Project, id: Id, make: (type: 'video' | 'audio', e: TimelineEvent) => TimelineEvent, newId: () => Id, target?: Id): { project: Project; id: Id } | null {
  const at = p.tracks.findIndex((t) => t.events.some((e) => e.id === id));
  const e = p.tracks[at]?.events.find((x) => x.id === id);
  const type = e && missingStream(p, e);
  if (!e || !type) return null;
  const near = p.tracks.map((t, i) => ({ t, d: Math.abs(i - at) })).filter((x) => x.t.type === type).sort((a, b) => a.d - b.d)[0]?.t;
  const track = p.tracks.find((t) => t.id === target && t.type === type) ?? near;
  if (!track) return null;
  const groupId = e.groupId ?? newId();
  const added = { ...make(type, e), groupId } as TimelineEvent;
  const project = { ...p, tracks: p.tracks.map((t) => (t.id !== track.id && t.id !== p.tracks[at].id ? t : { ...t, events: sortEvents([...t.events.map((x) => (x.id === id ? { ...x, groupId } : x)), ...(t.id === track.id ? [added] : [])]) })) };
  return { project: stampCrossfades(p, project, [added.id]), id: added.id };
}

/**
 * How far a linked event is from its partner's place in their common file, in timeline ticks (more
 * than 0: it plays its file later than the partner does), or null when it has no partner that reads
 * the same file at the same speed and direction. The partner is of the other type.
 */
export function syncOffset(p: Project, e: TimelineEvent): { partner: Id; offset: Ticks } | null {
  if (!e.groupId || e.source.kind !== 'media' || (e.type === 'video' && e.velocity?.length)) return null;
  const id = e.source.assetId;
  let best: { partner: Id; offset: Ticks } | null = null;
  for (const t of p.tracks) for (const o of t.events) {
    if (o.type === e.type || o.groupId !== e.groupId || o.source.kind !== 'media' || o.source.assetId !== id) continue;
    if ((o.rate ?? 1) !== (e.rate ?? 1) || !!o.reverse !== !!e.reverse || (o.type === 'video' && o.velocity?.length)) continue;
    const way = (e.rate ?? 1) * (e.reverse ? -1 : 1);
    // Where each would read source time 0.
    const offset = Math.round((e.start - sourceBase(e) / way) - (o.start - sourceBase(o) / way));
    if (!best || Math.abs(offset) < Math.abs(best.offset)) best = { partner: o.id, offset };
  }
  return best;
}

/** Brings events back in step with their linked partners, by moving them or (`slip`) by moving what they play inside them. */
export function synchronize(p: Project, ids: Iterable<Id>, slip: boolean): Project {
  const plan = new Map<Id, Ticks>();
  const set = new Set(ids);
  // Of a pair with both selected, the sound follows the picture.
  for (const t of p.tracks) for (const e of t.events) { if (!set.has(e.id)) continue; const s = syncOffset(p, e); if (s?.offset && !(e.type === 'video' && set.has(s.partner))) plan.set(e.id, s.offset); }
  if (!plan.size) return p;
  const next = edit(p, plan.keys(), (e) => {
    const d = plan.get(e.id)!;
    if (slip) return withClock({ ...e, sourceStart: sourceBase(e) + Math.round(d * (e.rate ?? 1) * (e.reverse ? -1 : 1)) } as TimelineEvent);
    return e.start - d < 0 ? e : { ...e, start: e.start - d };
  });
  const sorted = { ...next, tracks: next.tracks.map((t, i) => (t === p.tracks[i] ? t : { ...t, events: sortEvents(t.events) })) };
  return stampCrossfades(p, sorted, plan.keys());
}
