/**
 * Re-evaluate Native Compatibility, the second half (0.2.6): corrections of what an earlier
 * SandBox already made of a VEGAS project. Opening a project never makes them; the person chooses
 * which, sees them first, and gets them as one undo step.
 *
 * Every correction is made only where the project still has exactly what the import put there.
 * What was edited since, moved to other settings or removed stays as it is and is counted
 * (`edited`); an event that was split, trimmed or moved is still the import's as long as its
 * pieces read the media where the import placed it.
 *
 * Three sources, from what the project itself keeps to what it does not:
 * - the project: effects whose processor was corrected (from their native records), and framing
 *   of replaced media whose aspect is not maintained;
 * - its located media: how long a looping file repeats, and how far into an AAC file VEGAS starts;
 * - the original .veg file, chosen again by the person and only read: source positions of events
 *   with a playback rate, velocity envelopes, resampling, keyframes of Color Curves the earlier
 *   versions could not read, and the native values behind them. Its events are matched by their native
 *   numbers; a number that two events share is not used, and a file that is not this project's
 *   is refused.
 *
 * 0.2.7 adds: how pictures get into the frame (Project Properties' Placement), framing of replaced
 * media with Maintain aspect ratio too, loops whose sound repeats by whole samples, the corrected
 * ExpressFX Distortion, Chorus, ExpressFX Chorus and Flange (under Corrected effects), and from the
 * file: Pan/Crop rotation centers, smoothness and Stretch to fill frame, Track FX after the
 * Composite point, transitions SandBox now draws (with their progress envelopes), regions'
 * lengths, alternative takes, and generated media SandBox now makes. The Missing plug-ins policy
 * is never changed here: it stays the person's choice in Project Properties.
 *
 * 0.2.8 adds: places in the media pictures start from that lie a fraction of a microsecond before
 * the frame they stand for (from the project itself), and events that play a subclip (from the file).
 * 0.3.4 adds the subclips themselves, with the range each event is held to.
 */

import { VEGAS_AAC_LEAD, isRetimed, newId, sourceBase, sourceRange, sourceTime, withClock, type Asset, type Subclip, type Marker, type Take, type AudioEvent, type Id, type NativeRecord, type Project, type TimelineEvent, type Track, type VideoEvent } from '../model.ts';
import { currentKind, isRetired } from '../effects.ts';
import { REVISED_AUDIO, isRevisedAudio, type AudioEffect } from '../audioEffects.ts';
import type { Channels, Params, ParamValue } from '../params.ts';
import { TICKS_PER_SECOND, snapToFrame, type Ticks } from '../time.ts';
import { videoFxIdentity } from './catalog.ts';
import { EDGE_UNITS, frameAligned, unitsToTicks } from './import.ts';
import { fromRecord, mapAudioFx, mapVideoFx, type MapNote } from './nativeFx.ts';
import { readingOf } from './summary.ts';
import { TRANSITION_INFO } from '../transitions.ts';

const TRANSITION_NAMES: Record<string, string> = Object.fromEntries(Object.entries(TRANSITION_INFO).map(([k, v]) => [k, v.name]));

export type RevisionPart = 'effects' | 'levels' | 'framing' | 'edges' | 'places' | 'sound' | 'subclips' | 'timing' | 'velocity' | 'resample' | 'curves'
  | 'placement' | 'pancrop' | 'trackfx' | 'audiotrackfx' | 'transitions' | 'regions' | 'takes' | 'generators';
export const REVISION_PARTS: readonly { id: RevisionPart; label: string; help: string; file?: boolean }[] = [
  { id: 'effects', label: 'Corrected effects', help: 'TV Simulator, Newsprint, Film Effects, Pitch Shift and the other effects whose processing was corrected, with the settings the native project gives them' },
  { id: 'levels', label: 'Video levels', help: 'Effects work on video whose black is 16 and white 235, as in VEGAS\'s legacy 8-bit projects; pictures without effects look the same. A setting in Project Properties', file: true },
  { id: 'framing', label: 'Framing of replaced media', help: 'Pan/Crop follows the shape of the media now in its place, as VEGAS\'s does, with Maintain aspect ratio and without' },
  { id: 'placement', label: 'How pictures get into the frame', help: 'Edges on the pixels VEGAS\'s scaler puts them on, nearly matching media filling the frame (Adjust source media), effects after Pan/Crop on its box\'s area. A setting in Project Properties' },
  { id: 'edges', label: 'Pictures a few microseconds off their frame', help: 'Events placed one after another add up the rounding of their lengths; VEGAS shows them on the frame they stand for, earlier versions one frame later' },
  { id: 'places', label: 'Places in the media a fraction of a microsecond off their frame', help: 'Where a picture starts reading its media, stored a little before a frame after splits and slips: VEGAS reads the frame from that boundary on, earlier versions the frame before it (seen with media of the project\'s own frame rate, such as a render of the project put back in)' },
  { id: 'sound', label: 'Loops and the start of AAC sound', help: 'Looping media repeats by its picture\'s length (its sound by whole samples, as VEGAS repeats it), and AAC sound starts as far into its file as VEGAS starts it' },
  { id: 'subclips', label: 'Subclips', help: 'The project\'s subclips in Project Media, and events that play one held to its range, as long as it was in VEGAS: they never run on into the rest of the file, and repeat the subclip where VEGAS repeated it. Past the end of a shorter replacement they show and play nothing', file: true },
  { id: 'timing', label: 'Source positions of events with a playback rate', help: 'The place in the media where VEGAS starts them', file: true },
  { id: 'velocity', label: 'Velocity envelopes', help: 'Events whose speed follows an envelope', file: true },
  { id: 'resample', label: 'Smart resample', help: 'Frames mixed as VEGAS mixes them, with each event\'s own switch; events that did not come from the file stay as they are', file: true },
  { id: 'curves', label: 'Color Curves', help: 'Steep handles, which earlier versions shortened; with the .veg file also their keyframes, which they could not read' },
  { id: 'pancrop', label: 'Pan/Crop centers, smoothness and fill', help: 'Rotation centers, smooth paths and Stretch to fill frame off, which earlier versions read as the box\'s middle, straight lines and on', file: true },
  { id: 'trackfx', label: 'Track FX after the Composite point', help: 'Effects on the picture a track and everything below it make, which earlier versions did not read', file: true },
  { id: 'audiotrackfx', label: 'Audio Track FX of older VEGAS projects', help: 'The Noise Gate, EQ, Compressor and other effects on audio tracks of VEGAS 5 projects, which earlier versions did not find. Effects added since stay, after them', file: true },
  { id: 'transitions', label: 'Transitions', help: 'The transitions SandBox now draws, with their settings and progress envelopes, where earlier versions played a dissolve', file: true },
  { id: 'regions', label: 'Regions', help: 'Lengths of regions, which earlier versions made markers at their start', file: true },
  { id: 'takes', label: 'Alternative takes', help: 'The takes an event can switch to, which earlier versions only kept', file: true },
  { id: 'generators', label: 'Generated media', help: 'Noise Texture, Color Gradient and Checkerboard generated media, which earlier versions showed as nothing', file: true },
];

export interface RevisionOptions {
  parts: ReadonlySet<RevisionPart>;
  /** The project's .veg file, imported again by this version. */
  original?: Project;
  /** What the located media say of themselves, by asset. */
  media?: ReadonlyMap<Id, { videoDuration?: Ticks; unstatedLead?: boolean }>;
}

export interface RevisionResult {
  project: Project;
  /** Changes made, by part and then by name. */
  changed: Map<RevisionPart, Map<string, number>>;
  /** Left alone because they were edited since the import. */
  edited: Map<RevisionPart, number>;
  notes: MapNote[];
  /** With the original file: how many native events were found in it, could not be, or share their number. */
  matched?: { events: number; missing: number; ambiguous: number };
}

/** `EDGE_UNITS` in ticks. */
const EDGE = unitsToTicks(EDGE_UNITS);

/** Why a chosen .veg file cannot serve a project; null when it can. */
export function originalProblem(p: Project, original: Project): string | null {
  const numbers = new Set(original.tracks.flatMap((t) => t.events.map((e) => e.native?.id)).filter(Boolean));
  const own = p.tracks.flatMap((t) => t.events).filter((e) => e.native?.id);
  if (!own.length) return 'This project holds no event that came from a VEGAS project.';
  const found = own.filter((e) => numbers.has(e.native!.id)).length;
  return found * 2 < own.length ? `This is not the VEGAS project this one came from: it holds ${found} of its ${own.length} events.` : null;
}

/** Equal within what saving and reading keep. */
function same(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((v, i) => same(v, b[i]));
  return a === b;
}

/** What a control of a corrected effect was in the version before it: its name there and its value. The rest are the same. */
const BEFORE: Record<string, Record<string, (v: ParamValue) => [string, ParamValue]>> = {
  // The size itself (1 for none) was read as if it were the control's 0 to 100 %.
  'tv-simulator-2': { detailZoom: (v) => ['detailZoom', Math.min(1, 1 + 3 * Number(v))] },
  // A moved center was read as up from the middle; it counts down.
  swirl: { center: (v) => ['center', [(v as number[])[0], 1 - (v as number[])[1]]] },
  'pinch-punch': { center: (v) => ['center', [(v as number[])[0], 1 - (v as number[])[1]]] },
  // The center's 0 to 1 reaches half a frame past each edge; a light's place counts from the middle; a legacy border's color is blue first.
  spherize: { center: (v) => ['center', (v as number[]).map((x) => (x + 0.5) / 2)] },
  'lens-flare': { lightPosition: (v) => ['lightPosition', [2 * (v as number[])[0] - 1, 2 * (v as number[])[1]]] },
  border: { color: (v) => ['color', [(v as number[])[2], (v as number[])[1], (v as number[])[0], (v as number[])[3]]] },
  'film-effects': { tint: (v) => ['tintAmount', v], color: (v) => ['tint', v] },
};
type AnyFx = { kind: string; params: object; anim?: Channels };
type ChainFx = AnyFx & { id: Id; bypass: boolean };

/** Whether an effect of an earlier version still has what its import read from the record that now reads as `now`. */
function untouched(old: AnyFx, now: AnyFx): boolean {
  const rename = (id: string, v: ParamValue): [string, ParamValue] => BEFORE[old.kind]?.[id]?.(v) ?? [id, v];
  const have = old.params as Params;
  for (const [id, v] of Object.entries(now.params as Params)) {
    const [was, value] = rename(id, v);
    if (was in have && !(old.anim?.[was]?.length) && !same(have[was], value)) return false;
  }
  const expected = new Map(Object.entries(now.anim ?? {}).filter(([, k]) => k?.length).map(([id, keys]) => [rename(id, keys![0].value)[0], keys!.map((k) => ({ ...k, value: rename(id, k.value)[1] }))]));
  const own = Object.entries(old.anim ?? {}).filter(([, k]) => k?.length);
  if (own.length !== [...expected.keys()].filter((id) => id in have).length) return false;
  return own.every(([id, keys]) => {
    const want = expected.get(id);
    return !!want && want.length === keys!.length && keys!.every((k, i) => k.time === want[i].time && k.interp === want[i].interp && same(k.value, want[i].value));
  });
}

/** Settings and keyframes alike. */
const alike = (a: AnyFx, b: AnyFx): boolean => untouched(a, b) && Object.keys(a.anim ?? {}).length === Object.keys(b.anim ?? {}).length;
/** The effect held at each of its keyframes. */
function heldKeys(x: AnyFx): AnyFx[] {
  const times = [...new Set(Object.values(x.anim ?? {}).flatMap((keys) => keys!.map((k) => k.time)))];
  return times.map((t) => ({ kind: x.kind, params: { ...x.params, ...Object.fromEntries(Object.entries(x.anim!).map(([id, keys]) => [id, (keys!.find((k) => k.time === t) ?? keys![0]).value])) } }));
}
/** A curve's handles cut to the graph's height, as every version before 0.2.6 read them. */
const short = (v: ParamValue): ParamValue => (Array.isArray(v) && v.length % 6 === 0 ? (v as number[]).map((x, i) => (i % 6 > 1 ? Math.max(-1, Math.min(1, x)) : x)) : v);
const shortHandles = (x: AnyFx): AnyFx => ({
  ...x, params: Object.fromEntries(Object.entries(x.params).map(([id, v]) => [id, short(v as ParamValue)])),
  ...(x.anim ? { anim: Object.fromEntries(Object.entries(x.anim).map(([id, keys]) => [id, keys!.map((k) => ({ ...k, value: short(k.value) }))])) } : {}),
});

export function reviseNative(p: Project, opts: RevisionOptions): RevisionResult {
  const changed: RevisionResult['changed'] = new Map();
  const edited: RevisionResult['edited'] = new Map();
  const notes: MapNote[] = [];
  const did = (part: RevisionPart, name: string, n = 1) => { const m = changed.get(part) ?? new Map<string, number>(); m.set(name, (m.get(name) ?? 0) + n); changed.set(part, m); };
  const left = (part: RevisionPart) => edited.set(part, (edited.get(part) ?? 0) + 1);
  const on = (part: RevisionPart) => opts.parts.has(part);

  // The original's events and tracks by native number; a number used twice is no key.
  const natives = new Map<string, TimelineEvent | null>();
  for (const t of opts.original?.tracks ?? []) for (const e of t.events) if (e.native?.id) natives.set(e.native.id, natives.has(e.native.id) ? null : e);
  const matched = { events: 0, missing: 0, ambiguous: 0 };

  /** The effects of one chain whose processor was corrected, or whose keyframes can be read now. */
  const reviseChain = <F extends { id: Id }>(effects: readonly F[], records: readonly NativeRecord[], audio: boolean, others: readonly NativeRecord[] | undefined): { chain: F[]; records: NativeRecord[] } | null => {
    const next = records.map((r) => ({ ...r }));
    let any = false;
    const read = (r: NativeRecord, out: MapNote[]): AnyFx | null => {
      const n = fromRecord(r);
      if (audio) return n.data ? (mapAudioFx(r.plugin, n.data, !!r.bypass, out) as AnyFx | null) : null;
      const ident = videoFxIdentity(r.layout ?? '', r.plugin);
      return ident.sandbox ? (mapVideoFx(n, ident.sandbox, out) as unknown as AnyFx | null) : null;
    };
    const out = (effects as unknown as readonly ChainFx[]).map((fx): ChainFx => {
      const at = next.findIndex((r) => r.mapped === fx.id);
      if (at < 0) return fx;
      const record = next[at];
      const twin = others?.find((r) => r.kind === record.kind && r.position === record.position && r.plugin === record.plugin);
      const old = audio ? isRevisedAudio(fx.kind) : isRetired(fx.kind);
      if (old && on('effects')) {
        const found: MapNote[] = [];
        const now = read(record, found);
        if (!now || now.kind !== (audio ? REVISED_AUDIO[fx.kind as AudioEffect['kind']] : currentKind(fx.kind))) return fx;
        // 0.2.4's Secondary had other settings: an untouched one has exactly what 0.2.4's rules read from the record.
        const then = fx.kind === 'color-corrector-secondary' ? (mapVideoFx(fromRecord(record), 'color-corrector-secondary', []) as unknown as AnyFx | null) : null;
        if (fx.kind === 'color-corrector-secondary' ? !then || !alike(fx, then) : !untouched(fx, now)) { left('effects'); return fx; }
        notes.push(...found);
        did('effects', record.name);
        any = true;
        const reading = readingOf(found, true);
        if (reading) record.read = reading; else delete record.read;
        return { ...now, id: fx.id, bypass: fx.bypass };
      }
      if (fx.kind === 'color-curves' && on('curves')) {
        const found: MapNote[] = [];
        const source = twin ?? record;
        const now = read(source, found);
        if (!now || now.kind !== fx.kind || alike(fx, now)) return fx;
        // What it was: one of its keyframes held throughout (the rest could not be read), and handles no longer than the graph is high.
        const still = read({ ...source, ofxKeys: undefined }, []);
        if (![now, ...(still ? [still] : []), ...heldKeys(now)].some((x) => untouched(fx, shortHandles(x)))) { if (now.anim || !fx.anim) left('curves'); return fx; }
        notes.push(...found);
        did('curves', record.name);
        any = true;
        if (twin) next[at] = { ...twin, mapped: fx.id };
        return { ...now, id: fx.id, bypass: fx.bypass };
      }
      return fx;
    });
    return any ? { chain: out as unknown as F[], records: next } : null;
  };

  const frame = (TICKS_PER_SECOND * p.settings.rate.den) / p.settings.rate.num;
  /** Where an earlier import made this event's source start: a take's offset was not scaled by its rate. */
  const firstStart = (q: TimelineEvent): Ticks => {
    const rate = q.rate ?? 1;
    if (rate === 1 || !q.native?.take) return q.sourceStart ?? q.offset;
    if (!q.reverse) return q.offset;
    return (q.sourceStart ?? q.offset) + Math.round(unitsToTicks(BigInt(q.native.take.offset)) * (rate - 1));
  };

  /**
   * How far 0.2.8's import moves a picture's take offset onto its frame (`EDGE_UNITS`) beyond what
   * earlier imports did (one unit): its animation clock moves so much, and an event's source at normal
   * speed with it. Null where the project does not keep the take (imports before 0.2.6).
   */
  const placeShift = (e: TimelineEvent): Ticks | null => {
    const raw = e.type === 'video' ? e.native?.take?.offset : undefined;
    if (raw === undefined) return null;
    const u = BigInt(raw);
    return frameAligned(u, p.settings.rate, EDGE_UNITS) - frameAligned(u, p.settings.rate);
  };
  /**
   * The shift the `places` part still owes this event's source clock: a picture at rate 1, forward, that
   * an earlier version imported (the source start its import recorded is the one-unit reading), whose
   * source clock is still the one the import made (the animation clock; with a velocity envelope, equal
   * to it as imported). Every piece of a split gets the same shift, so a split chain stays one; an event
   * that 0.2.8 imported owes nothing.
   */
  const sourceShift = (e: TimelineEvent): Ticks => {
    if (e.type !== 'video' || e.source.kind !== 'media' || (e.rate ?? 1) !== 1 || e.reverse) return 0;
    if (e.sourceStart !== undefined && !(e.velocity?.length && e.sourceStart === e.offset)) return 0;
    const d = placeShift(e);
    if (!d) return 0;
    return e.native!.take!.start === frameAligned(BigInt(e.native!.take!.offset), p.settings.rate) ? d : 0;
  };

  const reviseEvent = (e: TimelineEvent, track: Track): TimelineEvent => {
    let out = e;
    const q = e.native?.id ? natives.get(e.native.id) : undefined;
    if (opts.original && e.native?.id) { if (q) matched.events++; else if (q === null) matched.ambiguous++; else matched.missing++; }
    if (q && q.type === e.type) out = reviseTiming(out, q);
    if (q && q.type === e.type) out = reviseFromFile(out, q);
    const records = out.native?.records;
    const chain = out.type === 'video' ? out.effects : (out as AudioEvent).effects;
    if (records?.length && chain?.length) {
      const r = reviseChain(chain as readonly { id: Id }[], records, out.type === 'audio', q?.native?.records);
      if (r) out = { ...out, effects: r.chain, native: { ...out.native!, records: r.records } } as TimelineEvent;
    }
    if (out.type === 'video' && out.native?.id && on('edges')) {
      const near = (t: Ticks) => { const f = snapToFrame(t, p.settings.rate); return Math.abs(f - t) <= EDGE ? f : t; };
      const [start, end] = [near(out.start), near(out.start + out.length)];
      // The fade such an overlap was read as goes with it: at the event's first frame it would hide the picture.
      const tiny = (f: Ticks | undefined) => f !== undefined && f > 0 && f <= EDGE;
      if ((start !== out.start || end !== out.start + out.length || tiny(out.fadeIn) || tiny(out.fadeOut)) && end > start) {
        did('edges', 'Events');
        const { fadeIn, fadeOut, ...rest } = out;
        out = { ...rest, start, length: end - start, ...(fadeIn === undefined || tiny(fadeIn) ? {} : { fadeIn }), ...(fadeOut === undefined || tiny(fadeOut) ? {} : { fadeOut }) } as VideoEvent;
      }
    }
    // 0.2.8: the place a picture starts from, as the import now reads it (`EDGE_UNITS`). Only the source
    // clock moves, so keyframes stay exactly where they were.
    if (out.type === 'video' && out.native?.id && out.source.kind === 'media' && on('places')) {
      const shift = sourceShift(out);
      // Projects that do not keep the take (before 0.2.6): by the place itself, for an event no split joins.
      const unkept = placeShift(out) === null && !isRetimed(out) && out.sourceStart === undefined && !out.continues && !track.events.some((x) => x.continues && x.start === out.start + out.length);
      const s = sourceBase(out);
      const f = snapToFrame(s, p.settings.rate);
      const to = shift ? s + shift : unkept && f !== s && Math.abs(f - s) <= EDGE ? f : s;
      // Other takes of an event at normal speed are read from their own places the same way.
      const takes = !isRetimed(out) && out.takes?.some((t) => { const g = snapToFrame(t.start, p.settings.rate); return g !== t.start && Math.abs(g - t.start) <= EDGE; })
        ? out.takes.map((t) => { const g = snapToFrame(t.start, p.settings.rate); return g !== t.start && Math.abs(g - t.start) <= EDGE ? { ...t, start: g } : t; }) : null;
      if (to !== s || takes) {
        did('places', 'Events');
        out = withClock({ ...out, ...(to !== s ? { sourceStart: to } : {}), ...(takes ? { takes } : {}) });
      }
    }
    // 0.2.8: events that play a subclip, from the file (the project does not say which they are), where
    // the event still plays what it was imported with (no take was switched).
    if (q?.subclip && on('subclips') && out.source.kind === 'media' && q.source.kind === 'media' && !!out.reverse === !!q.reverse
      && p.assets[out.source.assetId]?.origin !== undefined && p.assets[out.source.assetId]?.origin === opts.original?.assets[q.source.assetId]?.origin) {
      const was = out;
      if (!out.subclip && !out.takes?.length) out = { ...out, subclip: true };
      // 0.3.4: its range, where the event still reads inside it; one that was since extended into the rest of the file stays as it was made.
      if (q.clip && out.subclip) {
        const [lo, hi] = sourceRange(out);
        const over = Math.max(q.clip.start - lo, hi - q.clip.start - q.clip.length) > frame * (out.rate ?? 1);
        if (!out.clip) {
          const id = clipIds().get(q.clip.id);
          if (over && !q.loop) left('subclips');
          else if (id) out = { ...out, clip: { ...q.clip, id }, ...(over && out.loop === undefined ? { loop: true } : {}) };
        } else if (over && q.loop && out.loop === undefined) out = { ...out, loop: true };
      }
      if (out !== was) did('subclips', 'Events');
    }
    if (out.type === 'video' && on('framing')) {
      const pc = out.panCrop;
      if (pc.ref && !pc.fit && out.native?.id) {
        const v = out.source.kind === 'media' ? p.assets[out.source.assetId]?.video : undefined;
        if (v && Math.abs(v.width / v.height - pc.ref[0] / pc.ref[1]) > 1e-3) { did('framing', out.source.kind === 'media' ? p.assets[out.source.assetId].name : 'Events'); out = { ...out, panCrop: { ...pc, fit: 'stretch' } }; }
      }
    }
    return out;
  };

  function reviseTiming(e: TimelineEvent, q: TimelineEvent): TimelineEvent {
    const curve = q.type === 'video' && on('velocity') ? q.velocity : undefined;
    const moves = on('timing') && (q.rate ?? 1) !== 1;
    const has = e.type === 'video' ? e.velocity : undefined;
    let out = e;
    if (moves || curve) {
      const { velocity: _v, ...flat } = q as VideoEvent;
      const first = { ...flat, sourceStart: firstStart(q) } as TimelineEvent;
      const want = (curve || has ? q : { ...flat, sourceStart: q.sourceStart }) as TimelineEvent;
      const own = sourceTime(e, e.start);
      // The source the shift of the places part (0.2.8) brings this event to, which is that part's to make.
      const shift = sourceShift(e);
      const reading = (at: Ticks) => {
        // Without the timing part an envelope starts where the event is read now.
        const now = sourceTime(moves || (q.rate ?? 1) === 1 ? want : ({ ...want, sourceStart: firstStart(q) } as TimelineEvent), q.start + at);
        return { at, now, off: Math.min(Math.abs(own - now), shift ? Math.abs(own + shift - now) : Infinity) };
      };
      // 0.2.8's import may put a picture's animation clock up to 20 µs from where an earlier one did: the
      // event lies at the place of whichever of the two imports made it.
      const a = reading(e.offset - q.offset);
      const d = placeShift(e) ?? 0;
      const { at, now, off } = d ? [a, reading(e.offset + d - q.offset)].reduce((x, y) => (y.off < x.off ? y : x)) : a;
      const was = sourceTime(first, q.start + at);
      const alike = (e.rate ?? 1) === (q.rate ?? 1) && !!e.reverse === !!q.reverse && (!has || same(has.map((k) => [k.time, k.value]), q.type === 'video' ? q.velocity?.map((k) => [k.time, k.value]) : undefined));
      const placed = off <= 2 && (!curve || !!has);
      if (!placed) {
        if (!alike || Math.abs(own - was) > frame) left(curve && !has ? 'velocity' : 'timing');
        else {
          if (curve && !has) did('velocity', 'Events');
          if (Math.abs(own - now) > 2 && moves) did('timing', 'Events');
          out = { ...e, sourceStart: now, ...(curve ? { velocity: curve } : {}) } as TimelineEvent;
        }
      }
    }
    if (out === e) return e;
    // What the file says is kept with the event.
    return { ...out, native: { ...out.native!, ...(q.native?.take ? { take: q.native.take } : {}), ...(q.native?.envelopes ? { envelopes: q.native.envelopes } : {}), ...(curve && out.native?.notes ? { notes: out.native.notes.filter((n) => n !== 'envelope-202') } : {}) } };
  }

  /** Asset entries the original's takes need, by their original id: this project's own entry for the same file, or a copy of the original's. */
  const takeAssets = new Map<Id, Asset>();
  const assetFor = (id: Id): Id | null => {
    const a = opts.original?.assets[id];
    if (!a) return null;
    const own = Object.values(p.assets).find((x) => a.origin ? x.origin === a.origin : x.name === a.name && x.kind === a.kind);
    if (own) return own.id;
    if (!takeAssets.has(id)) takeAssets.set(id, a);
    return id;
  };
  const kept = (x: unknown): string => JSON.stringify(x ?? null);

  /**
   * The file's subclips as this project has them, by the file's id (0.3.4). A project from before 0.3.4
   * has none and gets them all; one that has some keeps its own list, so that none removed comes back.
   */
  let clips: { ids: Map<Id, Id>; list: Subclip[] } | null = null;
  function clipIds(): Map<Id, Id> {
    if (clips) return clips.ids;
    const [ids, list] = [new Map<Id, Id>(), [] as Subclip[]];
    const has = p.subclips?.length || p.tracks.some((t) => t.events.some((e) => e.clip));
    for (const s of opts.original?.subclips ?? []) {
      const own = p.subclips?.find((x) => x.native?.path === s.native?.path);
      if (own) { ids.set(s.id, own.id); continue; }
      const assetId = has ? null : assetFor(s.assetId);
      if (assetId) { ids.set(s.id, s.id); list.push({ ...s, assetId }); }
    }
    clips = { ids, list };
    return ids;
  }

  /** The 0.2.7 parts read from the file, each only where the event still has what an earlier import made. */
  function reviseFromFile(e: TimelineEvent, q: TimelineEvent): TimelineEvent {
    let out = e;
    if (out.type === 'video' && q.type === 'video') {
      // Pan/Crop: the file's centers, smoothness and fill, where the keys are the file's without them.
      if (on('pancrop')) {
        // Keys in animation time, which splitting and trimming leave as they are.
        const fields = (k: VideoEvent['panCrop']['keys'][number]) => [k.time, k.x, k.y, k.w, k.h, k.rotation, k.flipH ? 1 : 0, k.flipV ? 1 : 0, ...k.crop, k.interp];
        const want = q.panCrop;
        const extra = want.fill === false || want.keys.some((k) => k.px !== undefined || k.smoothness);
        const has = out.panCrop.fill === false || out.panCrop.keys.some((k) => k.px !== undefined || k.smoothness);
        if (extra && !has) {
          const own = out.panCrop.keys;
          if (own.length === want.keys.length && own.every((k, i) => same(fields(k), fields(want.keys[i])))) {
            did('pancrop', 'Events');
            out = { ...out, panCrop: { ...out.panCrop, ...(want.fill === false ? { fill: false as const } : {}), keys: own.map((k, i) => ({ ...k, ...(want.keys[i].px !== undefined ? { px: want.keys[i].px, py: want.keys[i].py } : {}), ...(want.keys[i].smoothness ? { smoothness: want.keys[i].smoothness } : {}) })) } };
          } else left('pancrop');
        }
      }
      // Transitions: where an earlier version played a dissolve over the same fade.
      if (on('transitions')) {
        for (const key of ['transition', 'transitionOut'] as const) {
          const want = q[key];
          const have = out[key];
          if (!want || !have || kept(want) === kept(have)) continue;
          // An earlier version's fade: a dissolve with no settings of its own.
          const plainFade = have.kind === 'dissolve' && !Object.keys(have.params ?? {}).length && !have.progress;
          if (!plainFade || (want.kind === 'dissolve' && !want.progress)) { if (!plainFade) left('transitions'); continue; }
          if (have.interp !== want.interp) { left('transitions'); continue; }
          did('transitions', TRANSITION_NAMES[want.kind] ?? want.kind);
          out = { ...out, [key]: want } as VideoEvent;
        }
        // The file's transition records, now marked with what they became.
        if (out !== e && (out as VideoEvent).transition !== (e as VideoEvent).transition || (out as VideoEvent).transitionOut !== (e as VideoEvent).transitionOut) {
          const theirs = q.native?.records?.filter((r) => r.kind === 'transition') ?? [];
          if (theirs.length && out.native) out = { ...out, native: { ...out.native, records: [...(out.native.records ?? []).filter((r) => r.kind !== 'transition'), ...theirs] } };
        }
      }
      // Generated media an earlier version could not make.
      if (on('generators') && out.native?.notes?.includes('generator-unsupported') && out.source.kind === 'generated' && q.source.kind === 'generated' && !q.native?.notes?.includes('generator-unsupported')) {
        const was = out.source;
        if (was.generator === 'solid-color' && kept(was.params) === kept({ color: [0, 0, 0, 0] })) {
          did('generators', q.source.generator);
          out = { ...out, source: { ...q.source, ...(was.size ? { size: was.size } : {}) }, native: { ...out.native, notes: out.native.notes.filter((n) => n !== 'generator-unsupported'), ...(q.native?.records ? { records: q.native.records } : {}) } } as VideoEvent;
        } else left('generators');
      }
    }
    // Takes: an event with none gets the file's, each with its media entry.
    if (on('takes') && q.takes?.length && !out.takes?.length && out.source.kind === 'media' && q.source.kind === 'media') {
      const takes = q.takes.flatMap((t): Take[] => { const id = assetFor(t.assetId); return id ? [{ ...t, assetId: id }] : []; });
      if (takes.length) { did('takes', 'Events'); out = { ...out, takes } as TimelineEvent; }
    }
    return out;
  }

  const mapList = <T>(list: T[], f: (x: T) => T): T[] => { const next = list.map(f); return next.some((x, i) => x !== list[i]) ? next : list; };
  let tracks = mapList(p.tracks, (t): Track => {
    const events = mapList(t.events, (e) => reviseEvent(e, t));
    let out = events === t.events ? t : { ...t, events };
    const chain = t.type === 'video' ? t.videoEffects : t.audioEffects;
    if (chain?.length && t.native?.records?.length) {
      const r = reviseChain(chain as readonly { id: Id }[], t.native.records, t.type === 'audio', undefined);
      if (r) out = { ...out, [t.type === 'video' ? 'videoEffects' : 'audioEffects']: r.chain, native: { ...t.native, records: r.records } };
    }
    return out;
  });
  let project: Project = p;

  // Track FX after the Composite point: a track whose events are an original track's gets that track's, if it has none.
  if (on('trackfx') && opts.original) {
    const owner = new Map<string, Track>();
    for (const t of opts.original.tracks) for (const e of t.events) if (e.native?.id) owner.set(e.native.id, t);
    tracks = mapList(tracks, (t) => {
      if (t.type !== 'video') return t;
      const found = new Set(t.events.map((e) => (e.native?.id ? owner.get(e.native.id) : undefined)));
      const [q] = [...found];
      if (found.size !== 1 || !q || q.type !== 'video' || !q.postEffects?.length) return t;
      if (t.postEffects?.length) return t;
      did('trackfx', t.name || 'Tracks', q.postEffects.length);
      const records = q.native?.records?.filter((r) => r.afterComposite) ?? [];
      return { ...t, postEffects: q.postEffects, ...(records.length ? { native: { ...t.native, records: [...(t.native?.records ?? []), ...records] } } : {}) };
    });
  }

  // Audio Track FX an earlier version did not see in the file at all (0.3.4): it kept no record of them, so a track with
  // any audio record is not one of these, and what the person removed or changed there is never put back.
  if (on('audiotrackfx') && opts.original) {
    const owner = new Map<string, Track>();
    for (const t of opts.original.tracks) for (const e of t.events) if (e.native?.id && natives.get(e.native.id)) owner.set(e.native.id, t);
    tracks = mapList(tracks, (t) => {
      if (t.type !== 'audio' || t.native?.records?.some((r) => r.kind === 'audio-fx')) return t;
      const found = new Set(t.events.flatMap((e) => (e.native?.id && owner.has(e.native.id) ? [owner.get(e.native.id)!] : [])));
      const [q] = [...found];
      if (found.size !== 1 || q.type !== 'audio') return t;
      const theirs = q.native?.records?.filter((r) => r.kind === 'audio-fx') ?? [];
      if (!theirs.length) return t;
      const own = t.audioEffects ?? [];
      const taken = new Set<Id>();
      // An effect the person already rebuilt by hand, with the file's own settings, is that effect.
      const records = theirs.map((r): NativeRecord => {
        const fx = q.audioEffects?.find((f) => f.id === r.mapped);
        const twin = fx && own.find((f) => !taken.has(f.id) && f.kind === fx.kind && f.bypass === fx.bypass && alike(f, fx));
        if (twin) { taken.add(twin.id); return { ...r, mapped: twin.id, recovered: true }; }
        return fx ? { ...r, recovered: true } : { ...r };
      });
      // New ids: two tracks can be copies of the one the file has.
      const ids = new Map<Id, Id>();
      const added = (q.audioEffects ?? []).filter((f) => records.some((r) => r.mapped === f.id)).map((f) => { const id = newId(); ids.set(f.id, id); return { ...f, id }; });
      for (const r of records) if (r.mapped && ids.has(r.mapped)) r.mapped = ids.get(r.mapped)!;
      did('audiotrackfx', t.name || 'Tracks', added.length || theirs.length);
      return { ...t, ...(added.length || own.length ? { audioEffects: [...added, ...own] } : {}), native: { ...t.native, records: [...(t.native?.records ?? []), ...records] } };
    });
  }

  // Regions: a marker at a region's start, with its name and no length, gets the region's length.
  if (on('regions') && opts.original?.markers?.some((m) => m.length)) {
    const regions = opts.original.markers.filter((m) => m.length);
    let n = 0;
    const markers = (p.markers ?? []).map((m): Marker => {
      if (m.length) return m;
      const r = regions.find((x) => x.time === m.time && x.name === m.name);
      if (!r) return m;
      n++;
      return { ...m, length: r.length };
    });
    if (n) { did('regions', 'Regions', n); project = { ...project, markers }; }
  }

  if (on('placement') && !p.settings.placement && p.tracks.some((t) => t.events.some((e) => e.native?.id))) { did('placement', 'Project'); project = { ...project, settings: { ...project.settings, placement: 'vegas' } }; }

  if (on('levels') && opts.original?.settings.videoLevels && !p.settings.videoLevels) { did('levels', 'Project'); project = { ...project, settings: { ...project.settings, videoLevels: opts.original.settings.videoLevels } }; }

  // Resampling: the project takes the file's mode; what did not come from the file keeps holding its frames.
  if (on('resample') && opts.original?.settings.resample && !p.settings.resample) {
    let n = 0;
    tracks = mapList(tracks, (t) => {
      const events = mapList(t.events, (e) => {
        if (e.type !== 'video' || e.resample || e.source.kind !== 'media' || p.assets[e.source.assetId]?.kind === 'image') return e;
        const q = e.native?.id ? natives.get(e.native.id) : undefined;
        const mode = q?.type === 'video' ? q.resample : 'disable';
        if (mode !== 'disable') n++;
        return mode ? { ...e, resample: mode } : e;
      });
      return events === t.events ? t : { ...t, events };
    });
    if (n) { did('resample', 'Events', n); project = { ...project, settings: { ...project.settings, resample: opts.original.settings.resample } }; } else tracks = mapList(tracks, (t) => t);
  }

  if (p.outputEffects?.length && p.native?.records?.length) {
    const r = reviseChain(p.outputEffects, p.native.records, false, undefined);
    if (r) project = { ...project, outputEffects: r.chain, native: { ...p.native, records: r.records } };
  }

  if (on('sound') && opts.media) {
    const assets: Record<Id, Asset> = {};
    for (const [id, m] of opts.media) {
      const a = p.assets[id];
      if (!a?.origin) continue;
      let next = a;
      if (a.loop && a.kind === 'video' && a.video && !a.video.duration && m.videoDuration && Math.abs(m.videoDuration - a.duration) > 2) next = { ...next, video: { ...a.video, duration: m.videoDuration } };
      if (a.audio && a.audio.lead === undefined && m.unstatedLead) next = { ...next, audio: { ...a.audio, lead: VEGAS_AAC_LEAD } };
      if (a.loop && next.audio && !next.audio.wholeLoop) next = { ...next, audio: { ...next.audio, wholeLoop: true } };
      if (next !== a) { assets[id] = next; did('sound', a.name); }
    }
    if (Object.keys(assets).length) project = { ...project, assets: { ...project.assets, ...assets } };
  }
  if (on('subclips') && opts.original?.subclips?.length) {
    clipIds();
    const list = clips!.list;
    if (list.length) { did('subclips', 'Project Media', list.length); project = { ...project, subclips: list }; }
  }
  if (tracks !== p.tracks) project = { ...project, tracks };
  if (takeAssets.size) project = { ...project, assets: { ...project.assets, ...Object.fromEntries(takeAssets) } };
  return { project, changed, edited, notes, ...(opts.original ? { matched } : {}) };
}

/** Whether a project came from VEGAS and may hold something to correct without its file. */
export function mayRevise(p: Project): boolean {
  if (!p.native) return false;
  return p.tracks.some((t) => t.events.some((e) => e.native?.id));
}
