/**
 * Re-evaluate Native Compatibility (0.2.1): native effects a project kept
 * without rendering (native records, from an import by this or an earlier
 * SandBox) become SandBox components where SandBox now has them.
 *
 * Rules:
 * - Only records not carried yet (no `mapped`) are considered; a record that
 *   was carried keeps pointing at its effect even if the user removed that
 *   effect, so a removed effect never comes back (the user's edits win).
 * - The new effect goes to its native place: among the effects whose native
 *   position is known (records of carried effects, or — for projects
 *   imported by 0.2.0, which kept no records of carried effects — the
 *   positions no record holds, when their number still matches the chain),
 *   before or after Pan/Crop as the native chain had it. Where the chain was
 *   edited so that places cannot be matched, it goes to the end of its part
 *   of the chain, and the result says so.
 * - Existing effects are never changed, moved or removed; the record stays
 *   (marked `mapped`), so the native settings are still saved with the
 *   project. One undo step (the caller's edit).
 */

import type { AudioEvent, NativeMask, NativeRecord, Project, TimelineEvent, Track, VideoEvent } from '../model.ts';
import type { Effect } from '../effects.ts';
import { EVENT_ONLY_AUDIO_FX, type AudioEffect } from '../audioEffects.ts';
import { compositorIdentity, videoFxIdentity } from './catalog.ts';
import { GENERATED_SIZE } from '../model.ts';
import { mapGenerator } from './generated.ts';
import { audioFxKind, fromRecord, mapAudioFx, mapVideoFx, type MapNote } from './nativeFx.ts';
import { mapNativeMask } from './nativeMask.ts';
import { COMPARED, legacyKind } from './legacyFx.ts';
import { readingOf } from './summary.ts';
import { UNREAD_ITEM } from './import.ts';
import { maskList } from './read.ts';
import { Block } from './riff.ts';

export interface RecoveryResult {
  project: Project;
  /** Effects added, by name. */
  added: Map<string, number>;
  /** Where the native place could not be matched (appended instead). */
  appended: number;
  /** Effects left out because their native place could not be matched (when not appending them). */
  skipped: Map<string, number>;
  /** Records that name a SandBox component but could not be read (left as they were). */
  unreadable: Map<string, number>;
  notes: MapNote[];
  /**
   * Pan/Crop masks (0.2.3): applied now (kept native masks never mapped
   * before), and left alone because the event has a mask of its own (the
   * user's work is never replaced).
   */
  masks: { applied: number; partial: number; own: number };
  /**
   * Custom compositor classes whose mode SandBox now knows (0.2.4): applied to tracks still at
   * Source Alpha (what the import left), and left alone where the user chose another mode.
   */
  compositing: { applied: number; own: number };
  /**
   * Generated media SandBox now generates (0.2.4: Test Pattern; 0.2.5: OFX Solid Color): applied to events still showing
   * the import's empty stand-in, left alone where the event's media was changed since.
   */
  generators: { applied: number; own: number };
}

/**
 * The native positions of a chain's existing effects: from carried records where they point at
 * an effect still in the chain; else (0.2.0 imports) the positions no record holds, in order,
 * when their number matches; null where unknown.
 */
function knownPositions<T extends { id: string }>(chain: readonly T[], records: readonly NativeRecord[], free: number[]): (number | null)[] {
  const byId = new Map(records.filter((r) => r.mapped && r.position !== undefined).map((r) => [r.mapped!, r.position!]));
  const none: (number | null)[] = chain.map(() => null);
  if (byId.size) return chain.map((fx) => byId.get(fx.id) ?? null);
  return free.length === chain.length ? [...free] : none;
}

/** Whether an effect at native position `pos` has a place in `chain` (some position in a non-empty chain is known). */
const placeable = (chain: readonly unknown[], known: readonly (number | null)[]): boolean => !chain.length || known.some((k) => k !== null);

/**
 * Inserts `fx` (native position `pos`) into `chain`, right after the last effect known to come
 * before it natively; `known` is kept in step. When no position in a non-empty chain is known, the
 * effect is appended and false returned (its place could not be matched).
 */
function insertAt<T>(chain: T[], known: (number | null)[], fx: T, pos: number): boolean {
  if (!placeable(chain, known)) {
    chain.push(fx);
    known.push(pos);
    return false;
  }
  let at = -1;
  for (let i = 0; i < chain.length; i++) if (known[i] !== null && known[i]! < pos) at = i;
  chain.splice(at + 1, 0, fx);
  known.splice(at + 1, 0, pos);
  return true;
}

/**
 * The native position of Pan/Crop in an event chain: the first place no record holds where the
 * effects before Pan/Crop (`panCropIndex`, the carried ones) plus the kept, uncarried records
 * before it add up to it — the slot the import left between them. Where the chain was edited so
 * that no place fits, the records' own before-Pan/Crop flags (0.2.1) decide.
 */
function panCropPosition(e: VideoEvent, records: readonly NativeRecord[]): number {
  const fx = records.filter((r) => r.kind === 'video-fx' && r.position !== undefined);
  const taken = new Set(fx.map((r) => r.position!));
  const pci = e.panCropIndex ?? 0;
  for (let x = 0; x <= 4096; x++) {
    if (taken.has(x)) continue;
    const below = fx.filter((r) => !r.mapped && r.position! < x).length;
    if (x === pci + below) return x;
  }
  const flagged = fx.filter((r) => r.beforePanCrop);
  return flagged.length ? Math.max(...flagged.map((r) => r.position!)) + 1 : pci;
}

export interface RecoveryOptions {
  /** Effects whose native place cannot be matched (their chain was edited) go to the end of their chain; otherwise they are left as kept records. Default true. */
  appendUnmatched?: boolean;
}

/**
 * The project with the kept native records SandBox can carry now carried, and what that
 * changes. Pure: the caller previews it, then commits it as one undo step or discards it.
 */
export function reevaluateNative(p: Project, opts: RecoveryOptions = {}): RecoveryResult {
  const appendUnmatched = opts.appendUnmatched ?? true;
  const added = new Map<string, number>();
  const skipped = new Map<string, number>();
  const unreadable = new Map<string, number>();
  const notes: MapNote[] = [];
  let appended = 0;
  const count = (m: Map<string, number>, k: string) => m.set(k, (m.get(k) ?? 0) + 1);
  const masks = { applied: 0, partial: 0, own: 0 };
  const compositing = { applied: 0, own: 0 };
  const generators = { applied: 0, own: 0 };

  /** Carries a record list into a chain (no Pan/Crop): video or audio, track or output. */
  const carry = <F extends { id: string }>(chain: readonly F[] | undefined, records: readonly NativeRecord[] | undefined, kind: 'video-fx' | 'audio-fx', map: (r: NativeRecord) => F | null, allowed: (r: NativeRecord) => boolean): { chain: F[]; records: NativeRecord[] } | null => {
    if (!records?.length) return null;
    const todo = records.filter((r) => r.kind === kind && !r.mapped && allowed(r));
    if (!todo.length) return null;
    const out = [...(chain ?? [])];
    const positions = records.filter((r) => r.kind === kind && r.position !== undefined);
    const taken = new Set(positions.filter((r) => !r.mapped).map((r) => r.position!));
    const max = Math.max(-1, ...positions.map((r) => r.position!));
    const free = Array.from({ length: max + 1 + out.length }, (_, i) => i).filter((i) => !taken.has(i)).slice(0, out.length);
    const known = knownPositions(out, records, free);
    const next = records.map((r) => ({ ...r }));
    let changed = false;
    for (const r of [...todo].sort((a, b) => (a.position ?? 0) - (b.position ?? 0))) {
      const at = notes.length;
      const fx = map(r);
      if (!fx) { count(unreadable, r.name); continue; }
      if (!appendUnmatched && !placeable(out, known)) { count(skipped, r.name); continue; }
      if (!insertAt(out, known, fx, r.position ?? Number.MAX_SAFE_INTEGER)) appended++;
      carried(next[records.indexOf(r)], fx.id, at);
      count(added, r.name);
      changed = true;
    }
    return changed ? { chain: out, records: next } : null;
  };

  /** Marks a record as carried by effect `id`, with how far it was understood (the notes from `at` on are its own). */
  const carried = (r: NativeRecord, id: string, at: number): void => {
    r.mapped = id;
    r.recovered = true;
    const ident = r.kind === 'video-fx' ? videoFxIdentity(r.layout ?? '', r.plugin) : null;
    const read = readingOf(notes.slice(at), !!ident && (ident.source === 'inferred' || (r.layout !== 'ofx' && !!legacyKind(r.plugin) && !COMPARED.has(ident.sandbox ?? ''))));
    if (read) r.read = read; else delete r.read;
  };

  const mapVideo = (r: NativeRecord): Effect | null => {
    const ident = videoFxIdentity(r.layout ?? '', r.plugin);
    if (!ident.sandbox) return null;
    return mapVideoFx(fromRecord(r), ident.sandbox, notes);
  };
  const videoKnown = (r: NativeRecord) => !!videoFxIdentity(r.layout ?? '', r.plugin).sandbox;
  const mapAudio = (r: NativeRecord): AudioEffect | null => {
    if (r.layout === UNREAD_ITEM) return null; // its data is the item as stored, not settings
    const n = fromRecord(r);
    return n.data ? mapAudioFx(r.plugin, n.data, !!r.bypass, notes) : null;
  };

  const tracks = p.tracks.map((t): Track => {
    let track = t;
    if (t.type === 'video') {
      const r = carry(t.videoEffects, t.native?.records, 'video-fx', mapVideo, videoKnown);
      if (r) track = { ...track, videoEffects: r.chain, native: { ...track.native, records: r.records } };
      track = carryCompositor(track);
    } else {
      const r = carry(t.audioEffects, t.native?.records, 'audio-fx', mapAudio, (x) => { const k = audioFxKind(x.plugin); return !!k && !EVENT_ONLY_AUDIO_FX.includes(k); });
      if (r) track = { ...track, audioEffects: r.chain, native: { ...track.native, records: r.records } };
    }
    const events = track.events.map((e): TimelineEvent => {
      if (e.type === 'audio') {
        if (!e.native?.records?.length) return e;
        const r = carry((e as AudioEvent).effects, e.native.records, 'audio-fx', mapAudio, (x) => !!audioFxKind(x.plugin));
        return r ? { ...e, effects: r.chain, native: { ...e.native, records: r.records } } : e;
      }
      // A masked event may have no effect records at all: masks are recovered on their own.
      const v = e.native?.records?.length ? carryEvent(carryGenerator(e as VideoEvent)) : (e as VideoEvent);
      return carryMask(v);
    });
    return events.some((e, i) => e !== track.events[i]) ? { ...track, events } : track;
  });

  /**
   * A kept custom compositor class whose mode is now established (0.2.4): the track composites
   * by it when it is still at Source Alpha, as the import left it; a mode the user chose is kept.
   * The level, the hierarchy and the parent mode are not touched.
   */
  function carryCompositor(t: Track): Track {
    const records = t.native?.records;
    const at = records?.findIndex((r) => r.kind === 'compositor' && !r.mapped && compositorIdentity(r.plugin)?.mode) ?? -1;
    if (at < 0) return t;
    if ((t.compositeMode ?? 'source-alpha') !== 'source-alpha') { compositing.own++; return t; }
    const mode = compositorIdentity(records![at].plugin)!.mode!;
    compositing.applied++;
    const next = records!.map((r, i) => (i === at ? { ...r, mapped: mode, recovered: true } : r));
    return { ...t, compositeMode: mode, native: { ...t.native, records: next } };
  }

  /**
   * A kept generator SandBox now generates (0.2.4: Test Pattern with an established pattern
   * number; 0.2.5: VEGAS's OFX Solid Color): the event's source becomes it while the event still
   * shows the import's stand-in (transparent Solid Color). Only the source changes: timing,
   * Pan/Crop, effects and ids stay. The picture gets its native size where Pan/Crop recorded one.
   */
  function carryGenerator(e: VideoEvent): VideoEvent {
    const records = e.native!.records!;
    const at = records.findIndex((r) => r.kind === 'generator' && !r.mapped && recoverableGenerator(r));
    if (at < 0) return e;
    if (!isStandIn(e)) { generators.own++; return e; }
    const made = mapGenerator(fromRecord(records[at]), records[at].name, notes)!;
    generators.applied++;
    const next = records.map((r, i) => (i === at ? { ...r, mapped: made.generator, recovered: true } : r));
    const left = (e.native!.notes ?? []).filter((n) => n !== 'generator-unsupported');
    const native = { ...e.native!, records: next };
    if (left.length) native.notes = left; else delete native.notes;
    const size = e.source.kind === 'generated' && e.source.size ? e.source.size : e.panCrop.ref;
    const keeps = size && size.every((v) => Number.isInteger(v) && v >= GENERATED_SIZE[0] && v <= GENERATED_SIZE[1]);
    const { ref: _ref, ...pan } = e.panCrop;
    return { ...e, source: { ...made, ...(keeps ? { size: [size[0], size[1]] as [number, number] } : {}) }, ...(keeps && e.panCrop.ref ? { panCrop: pan } : {}), native };
  }

  /** A video event's chain, before and after Pan/Crop. */
  function carryEvent(e: VideoEvent): VideoEvent {
    const records = e.native!.records!;
    const todo = records.filter((r) => r.kind === 'video-fx' && !r.mapped && videoKnown(r));
    if (!todo.length) return e;
    const b = panCropPosition(e, records);
    const pci = e.panCropIndex ?? 0;
    const pre = e.effects.slice(0, pci);
    const post = e.effects.slice(pci);
    const fxRecords = records.filter((r) => r.kind === 'video-fx' && r.position !== undefined);
    const taken = new Set(fxRecords.filter((r) => !r.mapped).map((r) => r.position!));
    const freeBelow = Array.from({ length: b }, (_, i) => i).filter((i) => !taken.has(i));
    const max = Math.max(b, ...fxRecords.map((r) => r.position!));
    const freeAbove = Array.from({ length: max + 1 + post.length - b }, (_, i) => b + 1 + i).filter((i) => !taken.has(i)).slice(0, post.length);
    const knownPre = knownPositions(pre, records, freeBelow);
    const knownPost = knownPositions(post, records, freeAbove);
    const next = records.map((r) => ({ ...r }));
    for (const r of [...todo].sort((x, y) => (x.position ?? 0) - (y.position ?? 0))) {
      const at = notes.length;
      const fx = mapVideo(r);
      if (!fx) { count(unreadable, r.name); continue; }
      const pos = r.position ?? Number.MAX_SAFE_INTEGER;
      const before = r.beforePanCrop ?? pos < b;
      if (!appendUnmatched && !placeable(before ? pre : post, before ? knownPre : knownPost)) { count(skipped, r.name); continue; }
      if (!insertAt(before ? pre : post, before ? knownPre : knownPost, fx, pos)) appended++;
      carried(next[records.indexOf(r)], fx.id, at);
      count(added, r.name);
    }
    // What was found out about the native chain is kept on the records.
    for (const r of next) if (r.kind === 'video-fx' && r.position !== undefined && r.position < b) r.beforePanCrop = true;
    const out: VideoEvent = { ...e, effects: [...pre, ...post], native: { ...e.native!, records: next } };
    if (pre.length) out.panCropIndex = pre.length;
    else delete out.panCropIndex;
    return out;
  }

  /**
   * A kept native mask never mapped before (a 0.2.2 import) becomes the
   * event's editable mask: read again from its raw bytes when they were kept
   * (exact 64-bit ids, and anything the decoded fields left out), else from
   * the decoded fields. Never when the event has a mask of its own, and never
   * again once mapped (a mapped mask the user removed stays removed).
   */
  function carryMask(e: VideoEvent): VideoEvent {
    const kept = e.native?.mask;
    if (!kept || kept.mapped || !kept.keys.some((k) => k.paths.length)) return e;
    if (e.panCrop.mask) { masks.own++; return e; }
    const native = reread(kept);
    // The keys' origin: recorded by 0.2.3 imports; before, the first Pan/Crop key (the import put it at native time 0).
    const base = kept.base ?? e.panCrop.keys[0]?.time ?? e.offset;
    const r = mapNativeMask(native, base);
    if (!r) return e;
    const notes = kept.base === undefined && r.mask.keys.length > 1 ? [...r.notes, 'timing-inferred'].sort() : r.notes;
    if (notes.some((n) => n !== 'timing-inferred' && n !== 'older-layout')) masks.partial++;
    masks.applied++;
    const mask: NativeMask = { ...native, mapped: 'recovered', ...(notes.length ? { mappedNotes: notes } : {}), ...(kept.base !== undefined ? { base: kept.base } : {}) };
    return { ...e, panCrop: { ...e.panCrop, mask: r.mask }, native: { ...e.native!, mask } };
  }

  let project: Project = { ...p, tracks };
  const out = carry(p.outputEffects, p.native?.records, 'video-fx', mapVideo, videoKnown);
  if (out) project = { ...project, outputEffects: out.chain, native: { ...project.native!, records: out.records } };
  return { project, added, appended, skipped, unreadable, notes, masks, compositing, generators };
}

/** A kept native mask read again from its raw bytes when it has them (lossless); as kept otherwise or when they do not read. */
function reread(kept: NativeMask): NativeMask {
  if (!kept.raw) return kept;
  try {
    const bin = atob(kept.raw);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const fresh = maskList(new Block(bytes, 0, bytes.length), kept.enabled, kept.applyToFx);
    return fresh ? { ...fresh, raw: kept.raw } : kept;
  } catch {
    return kept;
  }
}


/** A kept generator record SandBox can now generate. */
function recoverableGenerator(r: NativeRecord): boolean {
  return !!mapGenerator(fromRecord(r), r.name, []);
}

/** The import's stand-in for generated media it could not generate: a transparent Solid Color. */
function isStandIn(e: VideoEvent): boolean {
  if (e.source.kind !== 'generated' || e.source.generator !== 'solid-color') return false;
  const c = e.source.params.color as number[] | undefined;
  return !!c && c[3] === 0 && c[0] === 0 && c[1] === 0 && c[2] === 0;
}

/** How many kept native records and masks SandBox could carry now (what Re-evaluate would add at most). */
export function recoverableCount(p: Project): number {
  let n = 0;
  const check = (records: readonly NativeRecord[] | undefined, audioTrack = false) => {
    for (const r of records ?? []) {
      if (r.mapped) continue;
      if (r.kind === 'video-fx' && videoFxIdentity(r.layout ?? '', r.plugin).sandbox) n++;
      else if (r.kind === 'audio-fx' && r.layout !== UNREAD_ITEM) { const k = audioFxKind(r.plugin); if (k && !(audioTrack && EVENT_ONLY_AUDIO_FX.includes(k))) n++; }
    }
  };
  check(p.native?.records);
  for (const t of p.tracks) {
    check(t.native?.records, t.type === 'audio');
    if (t.type === 'video' && (t.compositeMode ?? 'source-alpha') === 'source-alpha' && t.native?.records?.some((r) => r.kind === 'compositor' && !r.mapped && compositorIdentity(r.plugin)?.mode)) n++;
    for (const e of t.events) {
      check(e.native?.records);
      if (e.type === 'video' && isStandIn(e) && e.native?.records?.some((r) => r.kind === 'generator' && !r.mapped && recoverableGenerator(r))) n++;
      const m = e.native?.mask;
      if (e.type === 'video' && m && !m.mapped && !e.panCrop.mask && m.keys.some((k) => k.paths.length)) n++;
    }
  }
  return n;
}
