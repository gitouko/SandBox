/**
 * A VEGAS document (`read.ts`) as a SandBox project, with a compatibility
 * report of everything that was not carried over exactly.
 *
 * Principles:
 * - Nothing is dropped silently. What SandBox can represent is mapped; what
 *   it cannot is kept on its owner as a native record (`model.ts`,
 *   `NativeRecord`) and listed in the report with where it occurs.
 * - Times keep the file's precision. VEGAS counts 100 ns units; SandBox
 *   ticks are 14.112 of them. A time within one unit of a project frame
 *   boundary is that boundary exactly (VEGAS rounds frame times to its unit),
 *   and so are a picture's edges and the place in its media it starts from
 *   within 20 µs (`EDGE_UNITS`); any other time converts to the nearest tick.
 *   Imported times are never snapped to the editing grid.
 * - Media are descriptions of another computer's files: each distinct file
 *   becomes one unresolved asset, located (or replaced) once for all its
 *   events. Nothing is opened from the paths the project names.
 */

import type { Asset, AudioEvent, FadeCurve, Id, Interp, Marker, NativeRecord, PanCrop, PanKey, ProcessingCounts, Project, ProjectSettings, RulerFormat, TimelineEvent, Track, VideoEvent } from '../model.ts';
import { MAX_NORMALIZE, MAX_SUBCLIPS, MAX_TAKES, clipEnds, sourceRange, type Subclip, type Take } from '../model.ts';
import { clipRef } from '../subclips.ts';
import { DEFAULT_SETTINGS, MAX_OFX_NUMBERS, newId, sortEvents, type NativeEnvelope } from '../model.ts';
import { MAX_VELOCITY_POINTS, VELOCITY_RANGE, type VelocityPoint } from '../velocity.ts';
import { frameStart, framesToTicks, longestFrame, PROJECT_RATES, rateProblem, reduceRate, type Rate, type Ticks } from '../time.ts';
import { EFFECT_INFO, type Effect } from '../effects.ts';
import { AUDIO_EFFECT_INFO, EVENT_ONLY_AUDIO_FX, isPitchFx, neutralEffect, type AudioEffect } from '../audioEffects.ts';
import { TRANSITION_INFO } from '../transitions.ts';
import { mapTransition, progressOf } from './nativeTransitions.ts';
import { COMPOSITE_LABELS, normalizeCompositing, type CompositeMode } from '../compositing.ts';
import { COMPOSITOR_INFO } from '../compositors.ts';
import { defaultPanState } from '../pancrop.ts';
import type { VegAudioFx, VegDocument, VegEffect, VegEvent, VegMedia, VegMotion, VegMotionKey, VegPanCrop, VegTrack } from './document.ts';
import { DEFAULT_GLOW, DEFAULT_SHADOW, IDENTITY_BOX, createHalo, isIdentityBox, type Halo, type HaloKey, type HaloLook, type MotionKey, type TrackMotion } from '../motion.ts';
import { ENVELOPE_INFO, type EnvelopeKind, type EnvelopePoint, type TrackEnvelope } from '../envelopes.ts';
import { versionLabel } from './document.ts';
import { curveInterp } from './curves.ts';
import { unitsToTicks } from './units.ts';
import { mapNativeMask, maskFindings, maskShape } from './nativeMask.ts';
import { MASTER_MAX_GAIN } from '../master.ts';
import { DEFAULT_TRACK_AUDIO_FX, audioClassesIn, audioFxName, compositorIdentity, generatorIdentity, videoFxIdentity } from './catalog.ts';
import { mapGenerator, ownSize } from './generated.ts';
import { mapCompositor } from './compositorFx.ts';
import { COMPARED, legacyKind } from './legacyFx.ts';
import { processingCounts, readingOf } from './summary.ts';
import { MAX_MOTION_KEYS, MAX_NATIVE_DATA, MAX_NATIVE_POINTS, MAX_NATIVE_RECORDS, MAX_NATIVE_TEXT, MAX_RATE, MIN_RATE } from '../projectFile.ts';
import { MAX_OFX_KEYS } from '../model.ts';
import { MAX_PITCH, MIN_PITCH } from '../edit.ts';
import { audioFxKind, mapAudioFx, mapVideoFx, type MapNote, type NativeFx, type NativeParamKey, type NativeValue } from './nativeFx.ts';

export type CompatStatus = 'verified' | 'implemented' | 'partial' | 'inferred' | 'preserved' | 'unsupported' | 'unreadable';
export type CompatArea = 'binary' | 'structure' | 'timing' | 'processing' | 'media';

export interface CompatLocation {
  /** Track index (0-based) in the imported project. */
  track: number;
  event?: Id;
  time?: Ticks;
}

/** One kind of finding, aggregated: how often and (up to a limit) where. */
export interface CompatItem {
  code: string;
  status: CompatStatus;
  area: CompatArea;
  title: string;
  detail?: string;
  /** Native identity (plug-in id, class GUID, field). */
  native?: string;
  count: number;
  /**
   * How `count` is known (current report only; absent = exact). `imported`:
   * the import's count, every place it recorded still exists but not every
   * place was recorded, so later deletions of unrecorded places cannot be
   * seen. `at-most`: some recorded places are gone; `count` is an upper bound
   * and `known` places certainly remain.
   */
  basis?: 'imported' | 'at-most';
  /** With `basis: 'at-most'`: how many places certainly remain. */
  known?: number;
  where: CompatLocation[];
}

export interface ImportReport {
  file: string;
  version: number;
  label: string;
  tracks: number;
  events: number;
  /** Events that could not be represented at all (no take, unknown media). */
  skipped: number;
  media: { assetId: Id; name: string; path: string; uses: number; generated: boolean }[];
  items: CompatItem[];
  /** What became of every effect, generator and custom compositor, each counted once (0.2.5). */
  summary: ProcessingCounts;
}

const WHERE_LIMIT = 200;
/** 100 ns units per second. */
const UNITS = 10_000_000n;
/**
 * Event channel values (audio event structure, +0x04). 1000 (Both) is in
 * every corpus project; the others are as the BananaV research names them,
 * not yet seen in a project here.
 */
const NATIVE_CHANNELS: Record<number, AudioEvent['channels']> = { 1001: 'right', 1002: 'left', 1005: 'combine', 1006: 'swap' };

export { unitsToTicks };

/**
 * How far from a frame boundary the edge of a picture may lie and still be on it (0.2.6), in VEGAS's
 * 100 ns units: 20 µs, less than one audio sample. Events of one frame each, placed one after
 * another, add up the rounding of their lengths (333,667 units for 333,666.67): in the owner's
 * projects up to 11 µs. VEGAS shows such an event at the frame it stands for, although it starts just
 * after that frame's time: in its render of TEOX the 55 one-frame events 0.1 to 0.4 µs late that can be
 * told apart are on their frame 46 times, and one frame later only where neighbours look alike.
 *
 * The place in its media a picture starts from (its take's offset) adds up the same rounding when
 * events are split or slipped by frames (0.2.8): in the owner's projects 0.1 to 0.33 µs either side of
 * a frame, never between 0.4 µs and a frame's middle. VEGAS reads such a place as the frame it stands
 * for: with media of the project's own rate (a render of the project put back in, as in the TEOX²
 * workflow) VEGAS's render shows the frame from that boundary on, where reading 0.17 µs before it
 * showed the frame before (46 frames of TEOX² agree once the place is on its frame, none disagree).
 * Sound keeps its place to the tick: there it is a fraction of a sample.
 */
export const EDGE_UNITS = 200n;

/**
 * Whether a project works at video levels: 8 bits (28), saved before VEGAS Pro 18, which brought
 * "8-bit (full range)" and opens older projects as "Legacy 8-bit (video levels)". Where a Pro 18
 * project says which it is, is not known: the two in the corpus render at full range.
 */
export const videoLevelsOf = (doc: Pick<VegDocument, 'version' | 'settings'>): boolean => doc.version < 0x120000 && doc.settings.pixelFormat === 28;

/** A time that VEGAS stored for a frame boundary of `rate` (within `near` units) as that boundary exactly; else the nearest tick. */
export function frameAligned(u: bigint, rate: Rate, near = 1n): Ticks {
  const num = BigInt(rate.num);
  const den = BigInt(rate.den);
  const scaled = u * num; // frames × (UNITS × den)
  const unit = UNITS * den;
  const k = scaled >= 0n ? (2n * scaled + unit) / (2n * unit) : -((-2n * scaled + unit) / (2n * unit));
  const err = k * unit - scaled;
  if ((err < 0n ? -err : err) <= num * near) return frameStart(Number(k), rate);
  return unitsToTicks(u);
}

/** The project rate a file's frames per second stands for: NTSC's 1000/1001 rates exactly, whole rates as they are. */
export function rateOf(fps: number): Rate | null {
  if (!(Number.isFinite(fps) && fps > 0.5 && fps < 1000)) return null;
  const ntsc = Math.round(fps * 1.001);
  if (Math.abs((ntsc * 1000) / 1001 - fps) < 1e-4 && Math.abs(fps - Math.round(fps)) > 1e-3) return { num: ntsc * 1000, den: 1001 };
  if (Math.abs(fps - Math.round(fps)) < 1e-6) return { num: Math.round(fps), den: 1 };
  return { num: Math.round(fps * 1000), den: 1000 };
}

const toBase64 = (b: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};

const fileName = (path: string): string => path.split(/[\\/]/).pop() || path;
const extension = (path: string): string => (/\.([A-Za-z0-9]+)$/.exec(path)?.[1] ?? '').toLowerCase();
const IMAGE_EXT = new Set(['jpg', 'jpeg', 'png', 'bmp', 'gif', 'tif', 'tiff', 'tga', 'webp', 'psd', 'dib']);
const AUDIO_EXT = new Set(['wav', 'mp3', 'ogg', 'flac', 'aac', 'm4a', 'wma', 'aif', 'aiff', 'w64', 'opus']);

/** VEGAS fade curve numbers (1 linear, 2 fast, −2 slow, 4 smooth, −4 sharp). */
function fadeIn(n: number): FadeCurve { return n === 2 ? 'fast' : n === -2 ? 'slow' : n === 4 ? 'smooth' : n === -4 ? 'sharp' : 'linear'; }
/**
 * A fade-out: VEGAS names it by how it begins (a Fast fade-out drops at
 * once), while SandBox shapes the gain by the part still to go, so Fast and
 * Slow trade places.
 */
function fadeOutAudio(n: number): FadeCurve { return n === 2 ? 'slow' : n === -2 ? 'fast' : n === 4 ? 'smooth' : n === -4 ? 'sharp' : 'linear'; }
/** A video exit's progress curve: a Fast fade-out progresses fast at first. */
function fadeOutVideo(n: number): Interp { return n === 2 ? 'fast' : n === -2 ? 'slow' : n === 4 ? 'smooth' : n === -4 ? 'sharp' : 'linear'; }

const nativeInterp = (n: number): Interp => curveInterp(n).interp;

const COMPOSITE: Record<number, { mode: CompositeMode; inferred: boolean }> = {
  4: { mode: 'source-alpha', inferred: false },
  1: { mode: 'add', inferred: false },
  2: { mode: 'subtract', inferred: true },
  3: { mode: 'multiply', inferred: true },
};

class Report {
  readonly items = new Map<string, CompatItem>();
  add(code: string, status: CompatStatus, area: CompatArea, title: string, where?: CompatLocation, extra: { detail?: string; native?: string } = {}): void {
    const key = `${code}|${extra.native ?? ''}`;
    let item = this.items.get(key);
    if (!item) { item = { code, status, area, title, ...extra, count: 0, where: [] }; this.items.set(key, item); }
    item.count++;
    if (where && item.where.length < WHERE_LIMIT) item.where.push(where);
  }
}

interface Context {
  doc: VegDocument;
  rate: Rate;
  frame: [number, number];
  report: Report;
  media: Map<number, VegMedia>;
  /** Asset per real file path (case-insensitive). */
  assets: Map<string, Asset>;
  uses: Map<Id, number>;
  /** Native media size of each asset's Pan/Crop records (the most common wins). */
  sizes: Map<Id, Map<string, number>>;
  groups: Map<bigint, Id>;
  /** Media events without a native Pan/Crop: their default box is made once their asset's size is known. */
  defaults: Set<Id>;
  /** Some event resamples its frames. */
  smart?: boolean;
  /** The project's subclips by the media entry of the file they come from (0.3.4). */
  subclips: Map<number, Subclip>;
}

function noteOn(e: TimelineEvent, code: string): void {
  const native = e.native ?? { id: '' };
  e.native = { ...native, notes: [...new Set([...(native.notes ?? []), code])] };
}

/**
 * A native effect kept on its owner: its identity, settings, named OFX parameters and their
 * keyframes (animation time from `base`, with the native frame and rate), so that a later
 * SandBox can carry it over (Re-evaluate Native Compatibility). Bounded; anything left out is
 * reported.
 */
function record(ctx: Context, fx: VegEffect, kind: string, name: string, position: number | undefined, base: Ticks, where?: CompatLocation, extra: Partial<NativeRecord> = {}): NativeRecord {
  const r: NativeRecord = { kind, plugin: fx.plugin, name, layout: fx.layout };
  if (fx.preset) r.preset = fx.preset;
  if (fx.bypass) r.bypass = true;
  if (position !== undefined) r.position = position;
  if (fx.beforePanCrop) r.beforePanCrop = true;
  if (fx.raw.instance !== undefined) r.instance = fx.raw.instance;
  Object.assign(r, extra);
  let cut = false;
  if (fx.data && fx.data.length) {
    const d = toBase64(fx.data);
    if (d.length <= MAX_NATIVE_DATA) r.data = d;
    else cut = true;
  }
  if (fx.nativeKeys.length) {
    const keys = fx.nativeKeys.slice(0, 4096).map((k) => ({ time: base + unitsToTicks(k.time), curve: k.curve, data: toBase64(k.data) })).filter((k) => k.data.length <= MAX_NATIVE_DATA);
    if (keys.length) r.keys = keys;
    if (keys.length < fx.nativeKeys.length) cut = true;
  }
  if (fx.params.length) {
    const params: Record<string, number | string | number[]> = {};
    for (const [n, v] of fx.params.slice(0, 512)) {
      if (v.kind === 'text' && v.value.length > MAX_NATIVE_TEXT) { cut = true; continue; }
      if (v.kind === 'numbers' && v.value.length > 64) cut = true;
      params[n.slice(0, 128)] = v.kind === 'numbers' ? v.value.slice(0, 64) : v.value;
    }
    if (fx.params.length > 512) cut = true;
    r.params = params;
  }
  if (fx.keys.length) {
    const out: NonNullable<NativeRecord['ofxKeys']> = {};
    let total = 0;
    for (const [n, keys] of fx.keys.slice(0, 512)) {
      const room = MAX_OFX_KEYS - total;
      if (room <= 0) { cut = true; break; }
      const list = keys.slice(0, room).map((k) => ({ time: base + framesToTicks(k.frame, ctx.rate), frame: k.frame, interp: k.interpolation, value: k.value.slice(0, MAX_OFX_NUMBERS), ...(k.text !== undefined ? { text: k.text.slice(0, MAX_NATIVE_TEXT) } : {}) }));
      if (list.length < keys.length || keys.some((k) => k.value.length > MAX_OFX_NUMBERS || (k.text?.length ?? 0) > MAX_NATIVE_TEXT)) cut = true;
      total += list.length;
      if (list.length) out[n.slice(0, 128)] = list;
    }
    if (Object.keys(out).length) { r.ofxKeys = out; r.rate = [ctx.rate.num, ctx.rate.den]; }
  }
  for (const [n, bytes] of fx.unread ?? []) {
    const d = toBase64(bytes);
    if (d.length <= MAX_NATIVE_DATA && Object.keys(r.ofxRaw ?? {}).length < 64) (r.ofxRaw ??= {})[n.slice(0, 128)] = d;
    else cut = true;
    ctx.report.add('fx-param-unread', 'partial', 'binary', 'Effect parameters whose stored form SandBox cannot read are kept as they are, not applied', where, { native: `${fx.plugin}: ${n}` });
  }
  if (cut) r.cut = true;
  if (cut) ctx.report.add('native-record-bounded', 'partial', 'binary', 'Part of a kept native effect was too large to keep (its settings, keyframes or parameters were shortened)', where, { native: fx.plugin });
  return r;
}

/** A parsed native effect as the mapper's input: parameters by name, OFX keyframes at animation time from `base`. */
function nativeOf(ctx: Context, fx: VegEffect, base: Ticks): NativeFx {
  const params: Record<string, NativeValue> = {};
  for (const [n, v] of fx.params) params[n] = v.value;
  const keys: Record<string, NativeParamKey[]> = {};
  for (const [n, list] of fx.keys) keys[n] = list.map((k) => ({ time: base + framesToTicks(k.frame, ctx.rate), interp: k.interpolation, value: k.value, ...(k.text !== undefined ? { text: k.text } : {}) }));
  return { plugin: fx.plugin, layout: fx.layout, bypass: fx.bypass, preset: fx.preset, params, keys, data: fx.data, nativeKeys: fx.nativeKeys.map((k) => ({ time: base + unitsToTicks(k.time), curve: k.curve, data: k.data })) };
}

/** Adds the mapper's notes to the report. */
function noteAll(ctx: Context, notes: MapNote[], where: CompatLocation): void {
  for (const n of notes) ctx.report.add(n.code, n.status, 'processing', n.title, where, n.native ? { native: n.native } : undefined);
}

/** A native video effect SandBox has, as its component (null: not readable), and what its record says of it: the effect it became and how far it was understood. */
function mapEffect(ctx: Context, fx: VegEffect, ident: ReturnType<typeof videoFxIdentity>, base: Ticks, where: CompatLocation): { e: Effect | null; mark: Partial<NativeRecord> } {
  const notes: MapNote[] = [];
  const e = mapVideoFx(nativeOf(ctx, fx, base), ident.sandbox!, notes);
  noteAll(ctx, notes, where);
  // An effect whose parameters have names SandBox cannot place is kept like any other; a record that does not fit its layout is unreadable.
  if (!e) return { e, mark: notes.some((n) => n.code === 'fx-names-unknown') ? {} : { read: 'unread' } };
  const inferred = ident.source === 'inferred' || (e.kind === 'deform-2' ? !!e.anim : fx.layout !== 'ofx' && !!legacyKind(fx.plugin) && !COMPARED.has(e.kind));
  const read = readingOf(notes, inferred);
  return { e, mark: { mapped: e.id, ...(read ? { read } : {}) } };
}
const mappedRecord = (ctx: Context, fx: VegEffect, name: string, position: number, base: Ticks, where: CompatLocation, mark: Partial<NativeRecord>): NativeRecord => record(ctx, fx, 'video-fx', name, position, base, where, mark);

/**
 * A carried video effect in the report: what its reading rests on (0.2.5). Deform's controls and
 * drawing were checked against a VEGAS render of controlled settings, so an instance is reported
 * by whether that render covers its kind of setting (`deformCase`), its keyframes and background
 * apart; the other legacy records are read by their layout (inferred).
 */
function reportMapped(ctx: Context, ident: ReturnType<typeof videoFxIdentity>, fx: VegEffect, e: Effect, where: CompatLocation | undefined, scope: 'event' | 'track' | 'output'): void {
  const prefix = scope === 'track' ? 'Video Track FX ' : scope === 'output' ? 'Video Output FX ' : '';
  const code = scope === 'track' ? 'track-fx-mapped' : scope === 'output' ? 'output-fx-mapped' : 'fx-mapped';
  const name = EFFECT_INFO[ident.sandbox!].name;
  const native = { native: fx.plugin };
  if (e.kind === 'deform-2') {
    const kind = deformCase(e);
    const [status, what] = DEFORM_CASES[kind];
    ctx.report.add(`deform-${kind}${scope === 'event' ? '' : `-${scope}`}`, status, 'processing', `${prefix}${ident.name}, ${what}`, where, native);
    if (e.anim) ctx.report.add('deform-animated', 'inferred', 'processing', 'Deform keyframes: times, curves and every setting read and followed (a VEGAS render of a moving shape was not available to compare)', where, native);
  } else if (ident.source === 'inferred') ctx.report.add(scope === 'event' ? 'fx-inferred' : code, 'inferred', 'processing', `${prefix}${ident.name} applied as SandBox's ${name} (identity inferred: ${ident.evidence})`, where, native);
  else if (fx.layout !== 'ofx' && legacyKind(fx.plugin)) {
    const seen = COMPARED.has(e.kind);
    ctx.report.add(scope === 'event' ? 'fx-legacy-read' : code, seen ? 'implemented' : 'inferred', 'processing', `${prefix}${ident.name} applied as SandBox's ${name}, its settings read from the record: ${ident.evidence}; ${seen ? 'compared with the owner\'s VEGAS renders of other events' : 'not compared with VEGAS renders'}`, where, native);
  }
  else ctx.report.add(code, 'implemented', 'processing', `${prefix}${ident.name} (SandBox's own version; ${COMPARED.has(e.kind) ? 'compared with the owner\'s VEGAS renders' : 'VEGAS parity not yet compared'})`, where, native);
}

/** Which kind of settings a Deform has: none that show, kinds the owner's reference render has, or others. */
export function deformCase(e: Effect): 'none' | 'compared' | 'combined' {
  const sets = [e.params as unknown as Record<string, number>, ...Object.entries(e.anim ?? {}).flatMap(([id, keys]) => keys.map((k) => ({ ...(e.params as unknown as Record<string, number>), [id]: k.value as number })))];
  const shape = (q: Record<string, number>) => ['shearHorizontal', 'shearVertical', 'squeezeTop', 'squeezeBottom', 'squeezeLeft', 'squeezeRight', 'curveTop', 'curveBottom', 'curveLeft', 'curveRight'].filter((k) => q[k] !== 0);
  const seen = sets.map((q) => {
    const on = shape(q);
    if (!on.length || q.amount === 0) return 'none';
    if (q.amount < 0 || on.some((k) => q[k] < 0)) return 'combined';
    if (on.length === 1) return 'compared';
    const pair = on.length === 2 && q[on[0]] === q[on[1]] && (on.join() === 'squeezeLeft,squeezeRight' || on.join() === 'squeezeTop,squeezeBottom' || on.join() === 'squeezeRight,squeezeLeft');
    return pair ? 'compared' : 'combined';
  });
  return seen.includes('combined') ? 'combined' : seen.includes('compared') ? 'compared' : 'none';
}
const DEFORM_CASES: Record<ReturnType<typeof deformCase>, [CompatStatus, string]> = {
  none: ['implemented', 'set to change nothing (no amount or no shape): read and carried over'],
  compared: ['implemented', 'one shape setting or a pair of equal squeezes: read, and drawn like the controlled settings of that kind compared with a VEGAS Pro 18 render (this project\'s own frames not compared)'],
  combined: ['implemented', 'several shape settings together, or a negative one: read, and drawn by the same rules, which the owner\'s VEGAS render of twelve such events bears out (0.2.6)'],
};

/** Layout of a kept audio record whose data is the whole item as the file holds it, because it could not be read. */
export const UNREAD_ITEM = 'item-unread';

function audioRecord(a: VegAudioFx, position: number, mapped?: string, read?: NativeRecord['read']): NativeRecord {
  const r: NativeRecord = { kind: 'audio-fx', plugin: a.plugin, name: audioFxName(a.plugin, a.name), layout: a.unread ? UNREAD_ITEM : a.item ? 'item' : 'chain', position };
  if (a.item?.words.some((w) => w)) r.params = { word08: a.item.words[0], word10: a.item.words[1] };
  if (mapped) r.mapped = mapped;
  if (read) r.read = read;
  if (a.bypass) r.bypass = true;
  const d = toBase64(a.settings);
  if (d.length <= MAX_NATIVE_DATA) r.data = d;
  else r.cut = true;
  return r;
}


/**
 * VEGAS Pan/Crop keys as SandBox's (source pixels, clockwise degrees, flips as flags). A pivot and a
 * smoothness are kept where they have a say: the pivot where the box turns or is turned, the
 * smoothness between keyframes.
 */
function mapPanCrop(ctx: Context, pc: VegPanCrop | undefined, keepAspect: boolean, src: [number, number], base: Ticks, where: CompatLocation): PanCrop {
  const off = pc && !pc.fill ? { fill: false as const } : {};
  if (off.fill === false) ctx.report.add('pan-no-fill', 'implemented', 'processing', 'Pan/Crop with "Stretch to fill frame" off: the picture stays where it is and the box crops it (as the manual describes and BananaV measured it; not compared with a render here)', where);
  if (!pc || !pc.keys.length) return { keepAspect, ...off, keys: [{ time: base, interp: 'linear', ...defaultPanState(src, ctx.frame) }] };
  const keys: PanKey[] = [];
  const turning = pc.keys.some((k) => k.angle !== pc.keys[0].angle);
  let signs = '';
  for (const k of [...pc.keys].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0))) {
    const time = base + unitsToTicks(k.time);
    if (keys.length && keys[keys.length - 1].time === time) continue;
    keys.push({
      time, interp: nativeInterp(k.curve), x: k.cx, y: k.cy,
      w: Math.max(1e-3, Math.abs(k.width)), h: Math.max(1e-3, Math.abs(k.height)),
      rotation: (k.angle * 180) / Math.PI, flipH: k.width < 0, flipV: k.height < 0, crop: [0, 0, 0, 0],
      ...(pc.keys.length > 1 && (Math.abs(k.px - k.cx) > 1e-6 || Math.abs(k.py - k.cy) > 1e-6) && [k.px, k.py].every((v) => Number.isFinite(v) && Math.abs(v) <= 1e7) ? { px: k.px, py: k.py } : {}),
      ...(pc.keys.length > 1 && k.smoothness > 0 ? { smoothness: Math.min(1, k.smoothness) } : {}),
    });
    signs += `${k.width < 0 ? 1 : 0}${k.height < 0 ? 1 : 0}`;
  }
  if (keys.length > 1) {
    if (new Set(signs.match(/../g)).size > 1) ctx.report.add('pan-flip-animated', 'inferred', 'processing', 'Pan/Crop flips that animate: the size is interpolated signed (as the native keys store it), so the picture flips where it passes through zero (not yet compared with a VEGAS render)', where);
    if (turning && keys.some((k) => k.px !== undefined)) ctx.report.add('pan-pivot', 'implemented', 'processing', 'Pan/Crop turning about a rotation center other than the middle of the box', where);
    if (keys.some((k) => k.smoothness)) ctx.report.add('pan-smoothness', 'implemented', 'processing', 'Pan/Crop paths smoothed through their keyframes (the spline as BananaV measured it; not compared with a render here)', where);
  }
  // The box follows the shape of whatever media is read (measured: X Goes Crazy, events with and without Maintain aspect ratio).
  const out: PanCrop = { keepAspect, fit: 'stretch', ...off, keys };
  if (pc.size[0] > 0 && pc.size[1] > 0 && (pc.size[0] !== src[0] || pc.size[1] !== src[1])) out.ref = [pc.size[0], pc.size[1]];
  return out;
}

function assetFor(ctx: Context, path: string, type: 'video' | 'audio'): Asset {
  const key = path.toLowerCase();
  let a = ctx.assets.get(key);
  if (!a) {
    const ext = extension(path);
    const kind = IMAGE_EXT.has(ext) ? 'image' : AUDIO_EXT.has(ext) && type === 'audio' ? 'audio' : 'video';
    a = { id: newId(), kind, name: fileName(path), size: 0, lastModified: 0, fingerprint: '', duration: 0, origin: path, unresolved: true };
    ctx.assets.set(key, a);
  }
  if (type === 'video' && !a.video) {
    if (a.kind === 'audio') a.kind = 'video';
    a.video = { width: ctx.frame[0], height: ctx.frame[1], codec: '', fps: 0, rotation: 0 };
  }
  if (type === 'audio' && !a.audio) a.audio = { sampleRate: ctx.doc.settings.sampleRate || 48000, channels: 2, codec: '' };
  return a;
}

/**
 * The project's media with each subclip's length as VEGAS had it (0.3.4). The entry's second field is
 * the length (VEGAS's own scripting interface makes a subclip of a start, a length and a direction),
 * and every take says how long its media is, as the time before and after its place at the event's
 * rate: exactly the subclip's length in the corpus. That subclip starts at 0, where a length and an
 * end are the same number, so the takes decide: where all of them say the field is an end, it is.
 */
function rangedMedia(doc: VegDocument): VegMedia[] {
  const said = new Map<number, number[]>();
  for (const t of doc.tracks) for (const e of t.events) for (const k of e.takes) if (k.remain > 0n) said.set(k.mediaId, [...(said.get(k.mediaId) ?? []), Number(k.offset + k.remain) * (e.rate || 1)]);
  const near = (a: number, b: bigint) => Math.abs(a - Number(b)) <= 10_000;
  return doc.media.map((m) => {
    const sc = m.subclip;
    const all = said.get(m.id);
    if (!sc || !all || sc.start <= 0n || sc.length <= sc.start || !all.every((x) => near(x, sc.length - sc.start))) return m;
    return { ...m, subclip: { ...sc, length: sc.length - sc.start } };
  });
}

/**
 * A native subclip entry as a subclip of Project Media (0.3.4), or null when it states no range. Each
 * entry stays one of its own, also where several are parts of one file or the same part of it; the
 * name is the first take's that plays it, since the entry itself has none.
 */
function subclipFor(ctx: Context, m: VegMedia, type: 'video' | 'audio', name = ''): Subclip | null {
  const sc = m.subclip;
  if (!sc || sc.length <= 0n || sc.start < 0n) return null;
  const parent = assetFor(ctx, sc.path, type);
  if (parent.kind === 'image') return null;
  let s = ctx.subclips.get(m.id);
  if (!s) {
    if (ctx.subclips.size >= MAX_SUBCLIPS) return null;
    // Its ends lie on frames as a picture's places do, so that an event over all of it ends exactly with it.
    const [from, to] = [frameAligned(sc.start, ctx.rate, EDGE_UNITS), frameAligned(sc.start + sc.length, ctx.rate, EDGE_UNITS)];
    s = { id: newId(), name: '', assetId: parent.id, start: from, length: Math.max(1, to - from), ...(sc.reverse ? { reverse: true as const } : {}), native: { path: m.path.slice(0, 4096) } };
    ctx.subclips.set(m.id, s);
  }
  if (!s.name && name) s.name = name.slice(0, 200);
  return s;
}

/** Event envelope kinds (BananaV's numbers; 202 confirmed on the owner's VEGAS render of New MAD VEG 3 Remake). */
export const NATIVE_VELOCITY = 202;
const NATIVE_PROGRESS = 200;

/**
 * Where in its file a take's native offset is, in ticks. VEGAS counts a take in the time it plays
 * at the event's rate: for every event of the corpus, VEGAS 8 to Pro 15, (offset + the rest of the
 * take) × rate is the length of the media, and the owner's render shows the frames this gives. The
 * result keeps its own precision: it is a place in the media, not a project frame.
 */
export function placeInFile(offset: bigint, rate: number): Ticks {
  return rate === 1 ? unitsToTicks(offset) : Math.round((Number(offset) * rate * 1764) / 125);
}

/** A video event's velocity envelope at animation times from `base`, or undefined without one that changes anything. */
export function velocityPoints(points: readonly { time: bigint; value: number; curve: number }[], base: Ticks): { points: VelocityPoint[]; limited: boolean } | null {
  const out: VelocityPoint[] = [];
  let limited = points.length > MAX_VELOCITY_POINTS;
  for (const p of points.slice(0, MAX_VELOCITY_POINTS)) {
    if (!Number.isFinite(p.value)) { limited = true; continue; }
    const value = Math.min(VELOCITY_RANGE[1], Math.max(VELOCITY_RANGE[0], p.value));
    if (value !== p.value) limited = true;
    out.push({ time: base + unitsToTicks(p.time), interp: envelopeCurve(p.curve), value });
  }
  out.sort((a, b) => a.time - b.time);
  const kept = out.filter((p, i) => i === out.length - 1 || out[i + 1].time !== p.time);
  return kept.length ? { points: kept, limited } : null;
}

function velocityFrom(ctx: Context, v: VegEvent, base: Ticks, where: CompatLocation): VelocityPoint[] | undefined {
  const env = v.envelopes.find((e) => e.kind === NATIVE_VELOCITY);
  const r = env ? velocityPoints(env.points, base) : null;
  if (!r) return undefined;
  ctx.report.add('event-velocity', 'implemented', 'timing', 'Velocity envelopes: the source runs at the playback rate times the envelope (kind 202; its steady part compared with the owner\'s VEGAS render of New MAD VEG 3 Remake)', where, { native: `envelope kind ${NATIVE_VELOCITY}` });
  if (r.limited) ctx.report.add('event-velocity-limited', 'partial', 'timing', `Velocity values outside ${VELOCITY_RANGE[0]}–${VELOCITY_RANGE[1]} (or unreadable points) were limited`, where);
  return r.points;
}

/**
 * How VEGAS resamples the event's frames, from its video flags (bit numbers as BananaV reads them):
 * 0x200 Smart (or the project's mode, which newer releases call Smart), 0x400 Force, 0x80 frame
 * blending, 0x800 optical flow, none of them Disable. The project takes Smart when any event has it
 * and the events that differ say so themselves.
 */
function resampleOf(ctx: Context, e: VideoEvent, flags: number, where: CompatLocation): void {
  if (!(flags & 0xe80)) { e.resample = 'disable'; return; }
  ctx.smart = true;
  if (flags & 0x800) ctx.report.add('resample-flow', 'partial', 'processing', 'Optical flow resampling is drawn as a mix of the two neighbouring frames', where);
}

/** What the flags of nearly every event of every project here are; no meaning is claimed for its bits. */
const USUAL_FLAGS = 0x30010100;
/** The bits of a video event's flags that are read: Maintain aspect ratio and the resample modes. */
const READ_PICTURE_FLAGS = 0xe81;

/** One VEGAS event as a SandBox event (null when it cannot be represented at all). */
function mapEvent(ctx: Context, v: VegEvent, type: 'video' | 'audio', trackIndex: number): TimelineEvent | null {
  const rate = ctx.rate;
  const near = type === 'video' ? EDGE_UNITS : 1n;
  const start = frameAligned(v.start, rate, near);
  const end = frameAligned(v.start + v.length, rate, near);
  const where: CompatLocation = { track: trackIndex, time: start };
  if (end <= start) { ctx.report.add('event-empty', 'unreadable', 'structure', 'Events without length were skipped', where); return null; }
  const active = v.activeTake >= 0 && v.activeTake < v.takes.length ? v.activeTake : 0;
  const take = v.takes[active];
  if (!take) { ctx.report.add('event-no-take', 'unreadable', 'structure', 'Events without a take (no media) were skipped', where); return null; }
  const media = ctx.media.get(take.mediaId);
  if (!media) { ctx.report.add('event-unknown-media', 'unreadable', 'structure', 'Events referring to media the project does not list were skipped', where, { native: `media id ${take.mediaId}` }); return null; }
  const id = newId();
  where.event = id;
  // Animation runs from the take's offset at the timeline's pace (VEGAS keys count from the event start).
  let offset = frameAligned(take.offset, rate, near);
  let retime: { rate?: number; reverse?: boolean; sourceStart: Ticks } | null = null;
  let speed = v.rate;
  if (speed !== 1) {
    if (speed < MIN_RATE || speed > MAX_RATE) {
      ctx.report.add('rate-range', 'unsupported', 'timing', `Playback rates outside ${MIN_RATE}–${MAX_RATE} were limited`, where, { native: String(speed) });
      speed = Math.min(MAX_RATE, Math.max(MIN_RATE, speed));
    }
    retime = { rate: speed, sourceStart: placeInFile(take.offset, v.rate) };
    ctx.report.add('rate', 'implemented', 'timing', 'Playback rates (source read faster or slower; audio keeps its pitch)', where);
  }
  let path = media.path;
  if (media.subclip) {
    // A subclip [S, S + L) of a file; reversed, its time t reads the file at S + L − t.
    const sc = media.subclip;
    path = sc.path;
    if (sc.reverse) {
      const s = speed === 1 ? frameAligned(sc.start + sc.length - take.offset, rate, near) : unitsToTicks(sc.start + sc.length) - placeInFile(take.offset, v.rate);
      retime = { ...(retime ?? {}), reverse: true, sourceStart: s };
      ctx.report.add('reverse', 'implemented', 'timing', 'Reversed subclips play their file backward; looping media is not repeated for them, so past the end of a shorter file they show and play nothing, as in VEGAS', where, { native: media.path });
    } else {
      offset = frameAligned(sc.start + take.offset, rate, near);
      if (retime) retime.sourceStart = unitsToTicks(sc.start) + placeInFile(take.offset, v.rate);
      ctx.report.add('subclip', 'implemented', 'timing', 'Subclips read their file directly; looping media is not repeated for them (as for reversed subclips in VEGAS; not compared for forward ones)', where);
    }
  }
  const clip = subclipFor(ctx, media, type, take.name || v.name);
  const velocity = type === 'video' ? velocityFrom(ctx, v, offset, where) : undefined;
  if (velocity) retime ??= { sourceStart: offset };
  const base = {
    id, start, length: end - start, offset, groupId: ctx.groups.get(v.id) ?? null,
    // A subclip's file is not repeated for it (0.2.8, `EventBase.subclip`).
    ...(media.subclip ? { subclip: true as const } : {}),
    ...(clip ? { clip: clipRef(clip) } : {}),
    native: {
      id: v.id.toString(), ...(v.name ? { name: v.name } : {}),
      take: { offset: take.offset.toString(), ...(v.rate !== 1 ? { rate: v.rate } : {}), start: retime?.sourceStart ?? offset },
      ...((v.flags >>> 0) !== USUAL_FLAGS ? { flags: v.flags >>> 0 } : {}),
      ...(v.audio && type === 'audio' ? { sound: { method: v.audio.method, flags: v.audio.flags, ...(v.audio.lockToStretch !== undefined ? { lock: v.audio.lockToStretch } : {}), ...(v.audio.rest && /[1-9a-f]/.test(v.audio.rest) && v.audio.rest.length <= 512 ? { rest: v.audio.rest } : {}) } } : {}),
      ...(v.video && type === 'video' && (v.video.flags & ~READ_PICTURE_FLAGS || v.video.undersample !== 1) ? { picture: { flags: v.video.flags >>> 0, ...(v.video.undersample !== 1 ? { undersample: v.video.undersample } : {}) } } : {}),
    } as NonNullable<TimelineEvent['native']>,
    ...(retime ?? {}),
  };
  if (v.envelopes.length) base.native.envelopes = v.envelopes.slice(0, 64).map((env): NativeEnvelope => ({
    kind: env.kind,
    points: env.points.slice(0, MAX_NATIVE_POINTS).map((p) => [p.time.toString(), Number.isFinite(p.value) ? p.value : 0, p.curve]),
    ...(env.kind === NATIVE_VELOCITY && velocity ? { mapped: 'velocity' } : {}),
    ...(env.points.length > MAX_NATIVE_POINTS ? { cut: true } : {}),
  }));
  if (v.takes.length > 1) {
    // 0.2.7: the others are takes the event can switch to, each its own media entry.
    // Where one of them plays backward, each says which way it goes.
    const ways = v.takes.some((t) => ctx.media.get(t.mediaId)?.subclip?.reverse);
    const takes = v.takes.flatMap((t, i): Take[] => {
      if (i === active) return [];
      const m = ctx.media.get(t.mediaId);
      if (!m || (m.generated && !m.subclip)) return [];
      const sc = m.subclip;
      const a = assetFor(ctx, sc?.path ?? m.path, type);
      // A subclip's take (0.3.4) starts within its range, at the range's end when it is reversed.
      const place = (u: bigint) => (v.rate !== 1 ? placeInFile(u, v.rate) : frameAligned(u, rate, near));
      const start = !sc ? place(t.offset) : v.rate !== 1 ? unitsToTicks(sc.reverse ? sc.start + sc.length : sc.start) + (sc.reverse ? -1 : 1) * placeInFile(t.offset, v.rate) : frameAligned(sc.reverse ? sc.start + sc.length - t.offset : sc.start + t.offset, rate, near);
      const own = subclipFor(ctx, m, type, t.name);
      return [{ assetId: a.id, start, ...(t.name ? { name: t.name.slice(0, 200) } : {}), ...(sc ? { subclip: true as const } : {}), ...(own ? { clip: clipRef(own) } : {}), ...(ways ? { reverse: !!sc?.reverse } : {}) }];
    }).slice(0, MAX_TAKES);
    if (takes.length) (base as { takes?: Take[] }).takes = takes;
    base.native.takes = v.takes.map((t) => ({ path: ctx.media.get(t.mediaId)?.path ?? `media ${t.mediaId}`, offset: unitsToTicks(t.offset), ...(t.name ? { name: t.name } : {}) }));
    base.native.activeTake = active;
    ctx.report.add('takes', 'implemented', 'structure', 'Alternative takes: the active take plays, the others can be chosen (Takes in the event\'s menu)', where);
  }
  if (v.flags & 0x10) noteOn(base as TimelineEvent, 'flag-0x10');
  for (const env of v.envelopes) {
    if (env.kind === NATIVE_VELOCITY && velocity) continue;
    if (env.kind === NATIVE_PROGRESS && type === 'video' && (env.exit ? v.fadeOut : v.fadeIn) > 0n) continue;
    ctx.report.add('event-envelope', 'preserved', 'processing', `Event envelopes SandBox does not apply${env.kind === NATIVE_PROGRESS ? ' (transition progress)' : ''}: every point is kept with the event`, where, { native: `envelope kind ${env.kind}` });
    noteOn(base as TimelineEvent, `envelope-${env.kind}`);
  }
  // A fade no longer than an edge may be off is none (0.2.6): rounding left neighbours overlapping by it, and at the event's first frame it would hide the picture.
  const fin = v.fadeIn > near ? frameAligned(v.fadeIn, rate) : 0;
  const fout = v.fadeOut > near ? frameAligned(v.fadeOut, rate) : 0;
  const records: NativeRecord[] = [];

  if (type === 'audio') {
    if (media.generated && !media.subclip) { ctx.report.add('audio-generated', 'unsupported', 'media', 'Generated audio media is not supported', where, { native: media.path }); return null; }
    const asset = assetFor(ctx, path, 'audio');
    ctx.uses.set(asset.id, (ctx.uses.get(asset.id) ?? 0) + 1);
    let gain = v.level;
    const normalize = v.normalize ? Math.min(MAX_NORMALIZE, v.normalize) : undefined;
    if (normalize) ctx.report.add('normalize', 'implemented', 'processing', 'Normalized events keep the gain VEGAS measured, as the event\'s Normalize switch', where);
    if (gain > 16) { ctx.report.add('gain-range', 'partial', 'processing', 'Event gains above +24 dB were limited', where); gain = 16; }
    const cents = Math.round((v.audio?.pitch ?? 0) * 100);
    if (Math.abs(cents) > MAX_PITCH) ctx.report.add('pitch-range', 'partial', 'processing', 'Pitch changes beyond three octaves were limited', where);
    if (v.audio && Math.abs(v.audio.pitch * 100 - cents) > 1e-6) ctx.report.add('pitch-cents', 'partial', 'processing', 'Pitch changes were rounded to whole cents', where);
    const e: AudioEvent = { ...base, type: 'audio', source: { kind: 'media', assetId: asset.id }, gain, ...(normalize ? { normalize } : {}), pitch: Math.max(MIN_PITCH, Math.min(MAX_PITCH, cents)) };
    if (fin) { e.fadeIn = fin; e.fadeInCurve = fadeIn(v.curves[0]); }
    if (fout) { e.fadeOut = fout; e.fadeOutCurve = fadeOutAudio(v.curves[1]); }
    if ((fin && v.curves[0] === 4) || (fout && v.curves[1] === 4)) ctx.report.add('fade-smooth-audio', 'partial', 'processing', 'Smooth audio fades use SandBox\'s S curve (VEGAS: constant-power sine)', where);
    if (fin || fout) ctx.report.add('fades', 'implemented', 'processing', 'Event fades and crossfades (each event\'s own fade over the overlap)', where);
    if (v.audio && v.audio.channels !== 1000) {
      const mode = NATIVE_CHANNELS[v.audio.channels];
      if (mode) { e.channels = mode; ctx.report.add('channels', 'inferred', 'processing', 'Event channel settings (Left Only, Right Only, Combine, Swap): the native values are read as format research names them, not yet confirmed with a VEGAS project', where, { native: `channels ${v.audio.channels} → ${mode}` }); }
      else ctx.report.add('channels-unknown', 'unsupported', 'processing', 'An unknown event channel setting was played as Both', where, { native: `channels ${v.audio.channels}` });
    }
    if (v.audio && v.audio.flags & 1 && v.audio.structSize >= 0x1c) noteOn(e, 'invert-phase?');
    // Audio Event FX: the plug-ins SandBox has become the event's chain, in order; every plug-in is kept as a record.
    const chainFx: AudioEffect[] = [];
    v.audioFx.forEach((a, i) => {
      const name = audioFxName(a.plugin, a.name);
      const notes: MapNote[] = [];
      const fx = audioFxKind(a.plugin) ? mapAudioFx(a.plugin, a.settings, a.bypass, notes) : null;
      records.push(audioRecord(a, i, fx?.id, fx ? readingOf(notes) : audioFxKind(a.plugin) ? 'unread' : undefined));
      if (fx) {
        chainFx.push(fx);
        noteAll(ctx, notes, where);
        ctx.report.add('audio-event-fx-mapped', 'implemented', 'processing', `Audio Event FX ${name} (SandBox's own processing; VEGAS parity not yet compared)`, where, { native: name });
      } else ctx.report.add('audio-event-fx', 'preserved', 'processing', 'Audio Event FX SandBox does not have yet are kept but not processed', where, { native: name });
    });
    if (chainFx.length) {
      e.effects = chainFx;
      if (chainFx.length < v.audioFx.length) ctx.report.add('audio-event-fx-gaps', 'partial', 'processing', 'Some Audio Event FX chains mix plug-ins SandBox has with ones it does not: the ones it has run in their order, the others are skipped', where);
    }
    if (v.audioFxUnread) ctx.report.add('audio-event-fx-unread', 'unreadable', 'binary', 'An Audio Event FX chain could not be read', where);
    if (retime?.rate && retime.rate !== 1) ctx.report.add('rate-audio-method', v.audio?.method === 2 ? 'implemented' : 'inferred', 'processing', v.audio?.method === 2 ? 'Rated audio keeps its pitch, as it does in VEGAS\'s render of such events; the stretch is SandBox\'s own, so it does not sound quite the same' : 'Rated audio keeps its pitch (VEGAS\'s stretch method field read as a pitch-preserving method; not compared with a render)', where, { native: `method ${v.audio?.method}` });
    if (records.length) e.native = { ...e.native!, records: records.slice(0, MAX_NATIVE_RECORDS) };
    return e;
  }

  // Video.
  let source: VideoEvent['source'];
  let src: [number, number];
  let asset: Asset | null = null;
  if (media.generated && !media.subclip) {
    const g = media.generator;
    const fx = g?.effect;
    const ident = fx ? generatorIdentity(fx.plugin, g!.name) : { name: 'Unreadable generator' };
    // Generated media keep their own size (0.2.5): their Pan/Crop, masks and effects before it are in its pixels.
    const size = ownSize(g?.width, g?.height, ctx.frame);
    src = size ?? [ctx.frame[0], ctx.frame[1]];
    if (size) ctx.report.add('gen-size', 'implemented', 'media', 'Generated media keep their own size where it is not the project\'s', where, { native: `${size[0]}×${size[1]}` });
    const genNotes: MapNote[] = [];
    const generated = fx ? mapGenerator(nativeOf(ctx, fx, offset), g!.name, genNotes) : null;
    if (fx && generated) {
      source = generated;
      const read = readingOf(genNotes);
      records.push(record(ctx, fx, 'generator', ident.name, undefined, offset, where, { mapped: generated.generator, ...(read ? { read } : {}) }));
      for (const n of genNotes) ctx.report.add(n.code, n.status, 'media', n.title, where, n.native ? { native: n.native } : undefined);
    } else if (fx && ident.sandbox === 'text' && fx.data) {
      source = { kind: 'generated', generator: 'text', params: textOf(fx.data, src) };
      records.push(record(ctx, fx, 'generator', ident.name, undefined, offset, where, { mapped: 'text', read: 'partial' }));
      ctx.report.add('gen-text', 'partial', 'media', 'Text generated media: text, font, size, bold, italic and alignment carried over; position, color, effects and layout approximated', where, { native: ident.name });
    } else {
      source = { kind: 'generated', generator: 'solid-color', params: { color: [0, 0, 0, 0] } };
      if (fx) records.push(record(ctx, fx, 'generator', ident.name, undefined, offset, where));
      if (ident.sandbox === 'test-pattern') ctx.report.add('gen-unsupported', 'unsupported', 'media', `Test Pattern with a pattern number SandBox cannot read yet${fx?.data?.length === 4 ? ` (${new DataView(fx.data.buffer, fx.data.byteOffset, 4).getInt32(0, true)})` : ''} shows nothing (its settings are kept)`, where, { native: ident.name });
      else ctx.report.add('gen-unsupported', 'unsupported', 'media', 'Generated media SandBox does not have shows nothing (its settings are kept)', where, { native: ident.name });
      noteOn(base as TimelineEvent, 'generator-unsupported');
    }
    if (size) source = { ...source, size };
  } else {
    asset = assetFor(ctx, path, 'video');
    ctx.uses.set(asset.id, (ctx.uses.get(asset.id) ?? 0) + 1);
    source = { kind: 'media', assetId: asset.id };
    if (v.panCrop && v.panCrop.size[0] > 0) {
      const sizes = ctx.sizes.get(asset.id) ?? new Map<string, number>();
      const k = v.panCrop.size.join('x');
      sizes.set(k, (sizes.get(k) ?? 0) + 1);
      ctx.sizes.set(asset.id, sizes);
    }
    src = [asset.video!.width, asset.video!.height];
  }
  const keepAspect = v.video ? v.video.keepAspect : true;
  const panCrop = mapPanCrop(ctx, v.panCrop, keepAspect, src, offset, where);
  if (asset && !v.panCrop?.keys.length) ctx.defaults.add(id);
  if (v.panCrop) ctx.report.add('pancrop', 'implemented', 'processing', 'Pan/Crop (position, size, rotation, flips, keyframes and their curves)', where);
  // The chain: Pan/Crop sits after the effects marked to run before it.
  const effects: Effect[] = [];
  let panCropIndex = 0;
  let position = 0;
  const before = v.effects.filter((fx) => fx.beforePanCrop);
  const after = v.effects.filter((fx) => !fx.beforePanCrop);
  for (const [list, isBefore] of [[before, true], [after, false]] as const) {
    for (const fx of list) {
      const ident = videoFxIdentity(fx.layout, fx.plugin);
      const pos = position++;
      let mark: Partial<NativeRecord> = {};
      if (ident.sandbox) {
        const { e: mapped, mark: m } = mapEffect(ctx, fx, ident, offset, where);
        mark = m;
        if (mapped) {
          effects.push(mapped);
          if (isBefore) panCropIndex++;
          // The native effect stays on the event too (its full settings), marked as carried.
          records.push(mappedRecord(ctx, fx, ident.name, pos, offset, where, m));
          reportMapped(ctx, ident, fx, mapped, where, 'event');
          continue;
        }
      }
      records.push(record(ctx, fx, 'video-fx', ident.name, pos, offset, where, mark));
      const hint = ident.source === 'unknown' && fx.preset ? ` — preset "${fx.preset}"` : '';
      ctx.report.add('fx-unsupported', 'preserved', 'processing', `${ident.name}${ident.source === 'list' ? ' (named by a VEGAS plug-in list; its settings are not read yet)' : ''}: kept, not rendered`, where, { native: `${fx.plugin}${hint}` });
    }
    if (isBefore) position++; // Pan/Crop's place
  }
  const e: VideoEvent = { ...base, type: 'video', source, panCrop, effects, opacity: Math.max(0, Math.min(1, v.level)) };
  if (velocity) e.velocity = velocity;
  if (asset && asset.kind !== 'image' && v.video) resampleOf(ctx, e, v.video.flags, where);
  if (asset && asset.kind !== 'image' && v.video && v.video.undersample < 1) {
    e.undersample = v.video.undersample;
    ctx.report.add('undersample', 'inferred', 'timing', 'Undersample rate: only that share of the source\'s frames is shown, each held until the next (which frames VEGAS picks has not been compared)', where, { native: String(v.video.undersample) });
  }
  if (panCropIndex) e.panCropIndex = panCropIndex;
  if (fin) { e.fadeIn = fin; e.transition = { kind: 'dissolve', interp: fadeIn(v.curves[0]) as Interp, params: {} }; }
  if (fout) { e.fadeOut = fout; e.transitionOut = { kind: 'dissolve', interp: fadeOutVideo(v.curves[1]), params: {} }; }
  if (fin || fout) ctx.report.add('fades', 'implemented', 'processing', 'Event fades and crossfades (each event\'s own fade over the overlap)', where);
  for (const exit of [false, true]) {
    const key = exit ? 'transitionOut' : 'transition';
    const t = exit ? v.video?.transitionOut : v.video?.transitionIn;
    if (t) {
      // 0.2.7: the transitions SandBox has, with the settings whose names it knows.
      const m = e[key] && !t.bypass ? mapTransition(t, e[key]!.interp) : null;
      records.push(record(ctx, t, 'transition', m ? TRANSITION_INFO[m.spec.kind].name : t.plugin, undefined, offset, where, { layout: exit ? 'out' : 'in', ...(m ? { mapped: m.spec.kind, read: m.left.length || m.by !== 'names' ? 'partial' : 'inferred' } : {}) }));
      if (m) {
        e[key] = m.spec;
        const name = TRANSITION_INFO[m.spec.kind].name;
        ctx.report.add(`transition-${m.spec.kind}`, m.by === 'defaults' || m.left.length ? 'partial' : 'inferred', 'processing', `${name} transition: ${m.by === 'names' ? 'its settings by their names' : m.by === 'preset' ? `the factory preset it names (its record is VEGAS's own)` : 'with SandBox\'s defaults, since its record is VEGAS\'s own and names no factory preset'}; SandBox\'s drawing, not compared with VEGAS`, where, { native: t.plugin, ...(m.left.length ? { detail: `kept, not used: ${m.left.slice(0, 12).join(', ')}` } : {}) });
      } else ctx.report.add('transition', 'preserved', 'processing', t.bypass ? 'Bypassed transitions are kept; the fade plays as a dissolve' : 'Transition plug-ins SandBox does not have are kept; the fade plays as a dissolve', where, { native: t.plugin });
    }
    const progress = e[key] ? progressOf(v.envelopes.find((x) => x.kind === NATIVE_PROGRESS && !!x.exit === exit), envelopeCurve) : undefined;
    if (progress) {
      e[key] = { ...e[key]!, progress };
      ctx.report.add('transition-progress', 'inferred', 'processing', 'Transition progress envelopes, as the transition\'s drawn progress (points counted in millionths of the fade, as BananaV reads them)', where, { native: `envelope kind ${NATIVE_PROGRESS}, ${progress.length} points` });
    }
  }
  // An edge can hold more than one record; every one is kept.
  for (const x of v.video?.moreTransitions ?? []) {
    records.push(record(ctx, x.fx, 'transition', x.fx.plugin, undefined, offset, where, { layout: x.exit ? 'out' : 'in' }));
    ctx.report.add('transition-more', 'preserved', 'structure', 'More than one transition on one edge: the first is used, the others are kept', where, { native: x.fx.plugin });
  }
  if (v.video && v.video.undersample < 1) ctx.report.add('undersample', 'unsupported', 'processing', 'Undersample rates are not supported', where, { native: String(v.video.undersample) });
  if (records.length) e.native = { ...e.native!, records: records.slice(0, MAX_NATIVE_RECORDS) };
  // 0.2.3: masks SandBox can represent are applied (editable, on the Pan/Crop); the native record stays as provenance.
  const nm = v.panCrop?.mask;
  if (nm) {
    const mapped = mapNativeMask(nm, offset);
    const kept = { ...nm, base: offset, ...(mapped ? { mapped: 'import' as const, ...(mapped.notes.length ? { mappedNotes: mapped.notes } : {}) } : {}) };
    if (mapped) e.panCrop = { ...e.panCrop, mask: mapped.mask };
    e.native = { ...e.native!, mask: kept };
    for (const f of maskFindings(kept, e.panCrop.mask)) ctx.report.add(f.code, f.status, f.area, f.title, where, { native: maskShape(kept) });
  }
  return e;
}

/** The text and look of a VEGAS 8 Text generator record (its RTF), approximated. */
function textOf(data: Uint8Array, frame: [number, number]): Record<string, string | number | boolean> {
  const bytes = [...data];
  const at = bytes.findIndex((_, i) => data[i] === 0x7b && String.fromCharCode(...data.subarray(i, i + 5)) === '{\\rtf');
  const rtf = at >= 0 ? new TextDecoder('windows-1252').decode(data.subarray(at)).replace(/\0[\s\S]*$/, '') : '';
  const font = /\\fonttbl\{\\f0[^ ;]* ([^;}]+);/.exec(rtf)?.[1]?.trim() || 'sans-serif';
  const fs = Number(/\\fs(\d+)/.exec(rtf)?.[1] ?? 48) / 2;
  const align = /\\qc/.test(rtf) ? 'center' : /\\qr/.test(rtf) ? 'right' : 'left';
  // The text: what is left after removing groups of the header and control words.
  const body = rtf.replace(/\{\\fonttbl[^}]*\}\}?/g, '').replace(/\{\\colortbl[^}]*\}/g, '').replace(/\\par[d]?\b/g, '\n').replace(/\\'([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '').replace(/\r?\n/g, '\n').trim();
  return {
    text: body.slice(0, 10_000) || ' ', font: font.slice(0, 200),
    // Points at VEGAS's reference height of 480 lines, as pixels of this frame.
    size: Math.max(1, Math.min(2000, Math.round(((fs * 4) / 3) * (frame[1] / 480)))),
    color: '#ffffff', bold: /\\b(?![a-z0-9])/.test(rtf), italic: /\\i(?![a-z0-9])/.test(rtf), align,
  };
}

function settingsOf(doc: VegDocument, report: Report): ProjectSettings {
  const s = doc.settings;
  let rate = rateOf(s.fps) ?? DEFAULT_SETTINGS.rate;
  if (rateProblem(rate)) {
    // A rate SandBox cannot keep exactly (frames of a fractional number of ticks, or beyond 240 fps): the nearest one it can.
    const fps = rate.num / rate.den;
    const near = [...PROJECT_RATES].sort((a, b) => Math.abs(a.num / a.den - fps) - Math.abs(b.num / b.den - fps))[0];
    report.add('rate-project', 'unsupported', 'timing', `The project frame rate ${fps.toFixed(3)} fps is not one SandBox supports yet; ${(near.num / near.den).toFixed(3)} fps is used`);
    rate = near;
  } else rate = reduceRate(rate);
  const width = s.width >= 16 && s.width <= 8192 ? s.width : DEFAULT_SETTINGS.width;
  const height = s.height >= 16 && s.height <= 8192 ? s.height : DEFAULT_SETTINGS.height;
  if (width !== s.width || height !== s.height) report.add('size-project', 'unreadable', 'structure', `The project's frame size could not be read; ${width}×${height} is used`);
  if (Math.abs(s.pixelAspect - 1) > 1e-6) report.add('pixel-aspect', 'unsupported', 'processing', `Non-square project pixels (${s.pixelAspect.toFixed(4)}) are treated as square`);
  const sampleRate = s.sampleRate === 44100 || s.sampleRate === 48000 ? s.sampleRate : 48000;
  if (sampleRate !== s.sampleRate) report.add('sample-rate', 'unsupported', 'processing', `The project sample rate ${s.sampleRate} Hz is not supported; 48000 Hz is used`);
  const out: ProjectSettings = { width, height, rate, sampleRate, autoCrossfade: true };
  const bpm = Number.isFinite(s.bpm) && s.bpm >= 1 && s.bpm <= 1000 ? s.bpm : 120;
  const beatNote = ([1, 2, 4, 8, 16, 32] as const).find((n) => n === s.beatNote) ?? 4;
  const beatsPerMeasure = s.beatsPerMeasure >= 1 && s.beatsPerMeasure <= 64 ? s.beatsPerMeasure : 4;
  const format: RulerFormat = s.timecode === 8 && rate.den === 1001 ? 'smpte-drop' : 'time-frames';
  if (bpm !== 120 || beatNote !== 4 || beatsPerMeasure !== 4 || format !== 'time-frames') out.ruler = { format, start: 0, bpm, beatsPerMeasure, beatNote };
  return out;
}

/** The chunk class of Track Motion records (kept on the track as a native record). */
const NATIVE_MOTION = 'CD6915D8-117A-45D6-8CCD-BE37A6C3BC9D';

/**
 * A native Track Motion as SandBox's (`motion.ts`). The file measures in
 * units of half the frame's height, x across the project aspect, y up; sizes
 * are half extents; angles are radians (the 2D angle is the third
 * component). These units and directions come from the file layout and
 * BananaV's notes and are not yet compared with VEGAS renders: the report
 * says so. Values SandBox does not interpret (depth, the 3D angles, the
 * vector at 0x90) are reported when they differ from what a 2D motion holds,
 * and the whole record stays kept on the track.
 */
function motionFromNative(ctx: Context, vm: VegMotion, index: number, label: string): TrackMotion | null {
  const a = Number.isFinite(vm.aspect) && vm.aspect > 1e-6 ? vm.aspect : ctx.frame[0] / ctx.frame[1];
  const fin = (v: number, d = 0) => (Number.isFinite(v) ? v : d);
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, fin(v)));
  const deg = (r: number) => clamp((fin(r) * 180) / Math.PI, -1e6, 1e6);
  const where = { track: index };
  let others = false;
  const timeOf = (k: VegMotionKey) => Math.max(0, unitsToTicks(k.time));
  const dedupe = <K extends { time: Ticks }>(keys: K[]) => keys.sort((x, y) => x.time - y.time).filter((k, i, all) => i === 0 || k.time !== all[i - 1].time);
  const [moves = [], shadows = [], glows = []] = vm.lists;
  const keys: MotionKey[] = dedupe(moves.map((k): MotionKey => {
    if (Math.abs(fin(k.rotation[0])) > 1e-9 || Math.abs(fin(k.rotation[1])) > 1e-9 || Math.abs(fin(k.position[2])) > 1e-9 || Math.abs(fin(k.extra[0], 1) - 1) > 1e-9 || k.extra.slice(1, 3).some((v) => Math.abs(fin(v)) > 1e-9)) others = true;
    const key: MotionKey = {
      time: timeOf(k), interp: nativeInterp(k.curve),
      x: clamp(k.position[0] / (2 * a), -1e4, 1e4), y: clamp(k.position[1] / 2, -1e4, 1e4),
      w: clamp(k.scale[0] / a, -1e4, 1e4), h: clamp(k.scale[1], -1e4, 1e4),
      orientation: 0, rotation: deg(k.rotation[2]),
      px: clamp(k.pivot[0] / (2 * a), -1e4, 1e4), py: clamp(k.pivot[1] / 2, -1e4, 1e4),
    };
    const smooth = clamp(k.smoothness * 100, 0, 100);
    if (smooth) key.smoothness = smooth;
    return key;
  })).slice(0, MAX_MOTION_KEYS);
  if (!keys.length) keys.push({ time: 0, interp: 'linear', ...IDENTITY_BOX });
  const halo = (list: VegMotionKey[], on: boolean, look: HaloLook): Halo | undefined => {
    if (!list.length) return on ? { ...createHalo(look), on } : undefined;
    const hk = dedupe(list.map((k): HaloKey => {
      const [b, g, r, al] = k.color ?? [look.color[2], look.color[1], look.color[0], look.color[3]];
      return {
        time: timeOf(k), interp: nativeInterp(k.curve),
        x: clamp(k.position[0] / (2 * a), -1e4, 1e4), y: clamp(k.position[1] / 2, -1e4, 1e4),
        sx: clamp(k.scale[0], -1e4, 1e4), sy: clamp(k.scale[1], -1e4, 1e4), rotation: deg(k.rotation[2]),
        color: [clamp(r, 0, 1), clamp(g, 0, 1), clamp(b, 0, 1), clamp(al, 0, 1)],
        blur: clamp(k.blur ?? look.blur, 0, 1), intensity: clamp(k.intensity ?? look.intensity, 0, 1),
      };
    })).slice(0, MAX_MOTION_KEYS);
    return { on, law: 'edge', keys: hk };
  };
  const shadowOn = (vm.flags & 0x08) !== 0;
  const glowOn = (vm.flags & 0x10) !== 0;
  const m: TrackMotion = { keys };
  const shadow = halo(shadows, shadowOn, DEFAULT_SHADOW);
  const glow = halo(glows, glowOn, DEFAULT_GLOW);
  if (shadow) m.shadow = shadow;
  if (glow) m.glow = glow;
  const moving = !keys.every(isIdentityBox);
  ctx.report.add('track-motion', 'inferred', 'processing', `${label} carried over: position, size, flips, rotation and its center, keyframes and their curves (units and directions read from the file layout; not yet compared with VEGAS renders)`, where, { native: `${moves.length} position key${moves.length === 1 ? '' : 's'}${moving ? '' : ', the picture where it is'}` });
  const hard = [shadowOn ? shadows : [], glowOn ? glows : []].flat().some((k) => (k.intensity ?? 0) !== 0);
  if (shadowOn || glowOn) ctx.report.add('track-motion-halo', hard ? 'inferred' : 'implemented', 'processing', `2D Shadow and 2D Glow carried over: offset, scale, color, blur and intensity (compared with the owner's VEGAS render of scan: an opaque shape with a Gaussian edge, on what is below before the track's own compositing${hard ? '; an Intensity above 0 was not in it' : ''})`, where, { native: [shadowOn ? '2D Shadow' : '', glowOn ? '2D Glow' : ''].filter(Boolean).join(', ') });
  if (keys.some((k) => k.smoothness)) ctx.report.add('track-motion-smoothness', 'partial', 'processing', `${label} smoothness is kept but not applied (motion follows the keyframe curves)`, where);
  if (others) ctx.report.add('track-motion-3d', 'partial', 'processing', `${label} values SandBox does not interpret (depth, 3D angles or orientation) are kept, not applied`, where);
  if (vm.flags & ~0x19) ctx.report.add('track-motion-flags', 'preserved', 'structure', `${label} switches SandBox does not interpret were kept`, where, { native: `0x${vm.flags.toString(16)}` });
  return m;
}

/**
 * Native track envelope numbers (BananaV b90f413's reader and its VEGAS
 * samples): 0 volume and 1 pan on audio tracks, 29 composite level on video
 * tracks, 31 mute on either. Point values are VEGAS's own units, which
 * SandBox's envelopes keep (`envelopes.ts`); curves are the fade numbers
 * (0 hold, ±2 fast/slow, ±4 smooth/sharp, others linear).
 */
const NATIVE_ENVELOPES: Record<number, { kind: EnvelopeKind; type: 'audio' | 'video' | 'both' }> = {
  0: { kind: 'volume', type: 'audio' },
  1: { kind: 'pan', type: 'audio' },
  29: { kind: 'level', type: 'video' },
  31: { kind: 'mute', type: 'both' },
};
const envelopeCurve = (n: number): Interp => (n === 0 ? 'hold' : n === 2 ? 'fast' : n === -2 ? 'slow' : n === 4 ? 'smooth' : n === -4 ? 'sharp' : 'linear');

function mapEnvelopes(ctx: Context, t: VegTrack, type: 'audio' | 'video', index: number, unread: string[]): TrackEnvelope[] {
  const out: TrackEnvelope[] = [];
  for (const env of t.envelopes) {
    const known = NATIVE_ENVELOPES[env.kind];
    const name = known ? ENVELOPE_INFO[known.kind].label : `kind ${env.kind}`;
    if (!known || (known.type !== 'both' && known.type !== type)) {
      ctx.report.add('track-envelope', 'unsupported', 'processing', 'Track envelopes of kinds SandBox does not have are not applied', { track: index }, { native: `envelope ${name}` });
      // Noted on the track, so the current report still lists it after saving and reopening.
      unread.push(`envelope ${env.kind} (${env.points.length} points)`);
      continue;
    }
    if (out.some((e) => e.kind === known.kind)) {
      ctx.report.add('track-envelope-twice', 'unsupported', 'processing', 'A second envelope of one kind on a track is not applied', { track: index }, { native: `envelope ${name}` });
      continue;
    }
    const info = ENVELOPE_INFO[known.kind];
    let clamped = false;
    const points: EnvelopePoint[] = [];
    for (const p of env.points) {
      if (!Number.isFinite(p.value)) continue;
      const time = Math.max(0, unitsToTicks(p.time));
      let value = info.discrete ? (p.value >= 0.5 ? 1 : 0) : Math.min(info.max, Math.max(info.min, p.value));
      if (!info.discrete && value !== p.value) clamped = true;
      value = Math.round(value * 1e6) / 1e6;
      const point: EnvelopePoint = { time, value, interp: info.discrete ? 'hold' : envelopeCurve(p.curve) };
      if (points.length && points[points.length - 1].time === time) points[points.length - 1] = point;
      else points.push(point);
    }
    points.sort((a, b) => a.time - b.time);
    if (!points.length) { ctx.report.add('track-envelope-empty', 'unreadable', 'binary', 'An envelope with no readable points was skipped', { track: index }, { native: `envelope ${name}` }); continue; }
    out.push({ kind: known.kind, points });
    const neutral = points.every((p) => p.value === info.initial);
    ctx.report.add(neutral ? 'track-envelope-neutral' : 'track-envelope-mapped', 'inferred', 'processing',
      neutral
        ? `Track ${name} envelope carried over (it changes nothing: every point at ${known.kind === 'pan' ? 'the center' : known.kind === 'volume' ? '0 dB' : known.kind === 'level' ? '100 %' : 'unmuted'})`
        : `Track ${name} envelope carried over: points, values and curves (units and curve numbers as BananaV's VEGAS samples show them; not yet compared with VEGAS renders)`,
      { track: index }, { native: `envelope ${env.kind}, ${points.length} point${points.length === 1 ? '' : 's'}` });
    if (clamped) ctx.report.add('track-envelope-clamped', 'partial', 'processing', `Track ${name} envelope values outside SandBox's range were limited to it`, { track: index }, { native: `envelope ${env.kind}` });
  }
  return out;
}

function mapTrack(ctx: Context, t: VegTrack, index: number): Track | null {
  const type = t.kind === 3 ? 'video' : t.kind === 2 ? 'audio' : null;
  if (!type) { ctx.report.add('track-kind', 'unreadable', 'structure', 'Tracks of an unknown kind were skipped', { track: index }, { native: `kind ${t.kind}` }); return null; }
  const track: Track = { id: newId(), type, name: t.name || `${type === 'video' ? 'Video' : 'Audio'} ${index + 1}`, mute: false, solo: false, volume: 1, events: [] };
  const records: NativeRecord[] = [];
  if (type === 'video') {
    const mode = t.compositeMode === undefined ? COMPOSITE[4] : COMPOSITE[t.compositeMode];
    if (mode) {
      if (mode.mode !== 'source-alpha') track.compositeMode = mode.mode;
      if (mode.inferred) ctx.report.add('composite-inferred', 'inferred', 'processing', `Compositing mode number ${t.compositeMode} read as ${mode.mode}`, { track: index });
    } else {
      const known = t.compositeMode === 0xffffffff && t.compositor ? compositorIdentity(t.compositor) : null;
      if (known?.mode) {
        // 0.2.4: a custom compositor class whose effective mode the VEGAS host reported (catalog.ts).
        track.compositeMode = known.mode;
        records.push({ kind: 'compositor', plugin: t.compositor!, name: known.name, layout: 'track', mapped: known.mode });
        ctx.report.add('composite-custom-mapped', 'implemented', 'processing', `Custom compositor class composited as ${COMPOSITE_LABELS[known.mode]} (${known.evidence}; SandBox's ${COMPOSITE_LABELS[known.mode]}, not yet compared with VEGAS renders)`, { track: index }, { native: `mode -1, compositor {${t.compositor}}` });
      } else if (known?.compositor) {
        // 0.2.4: a known compositor whose settings SandBox cannot read: identified, kept, not applied.
        records.push({ kind: 'compositor', plugin: t.compositor!, name: known.name, layout: 'track' });
        ctx.report.add('composite-custom-known', 'preserved', 'processing', `Custom track compositing by ${known.name}: identified, but its settings layout is not established, so Source Alpha is used and the class is kept (SandBox's own ${COMPOSITOR_INFO[known.compositor].name} can be chosen as the track's Custom compositing mode)`, { track: index }, { native: `mode -1, compositor {${t.compositor}}` });
      } else if (t.compositeMode === 0xffffffff && t.compositor) {
        // Custom compositing: a compositor plug-in (its class is kept on the track).
        records.push({ kind: 'compositor', plugin: t.compositor, name: `Custom compositor {${t.compositor}}`, layout: 'track' });
        // 0.2.2 research (THE EPICNESS OF FLIPPY): the track block names the class and nothing else (no
        // settings, no separate compositor chunk), and no public source names this class, so it stays unidentified.
        // 0.2.3: the VegTips Video FX list (catalog.ts) names VEGAS's legacy Displacement Map and Height Map
        // compositor classes and the OFX Bump Map; this class is none of them, and the list does not name it.
        ctx.report.add('composite-custom', 'unsupported', 'processing', 'Custom track compositing by a compositor plug-in SandBox cannot identify (the file names its class and stores no settings for it): Source Alpha is used, the class is kept', { track: index }, { native: `mode -1, compositor {${t.compositor}}` });
      } else ctx.report.add('composite-unknown', 'unsupported', 'processing', 'Track compositing modes SandBox could not identify use Source Alpha', { track: index }, { native: `mode ${t.compositeMode === 0xffffffff ? -1 : t.compositeMode}` });
    }
    if (t.compositeLevel !== undefined) track.volume = t.compositeLevel;
    if (t.compositeDepth) track.compositeDepth = t.compositeDepth;
    // Positions count the Composite point between the two lists, as an event's count Pan/Crop.
    const chain = [...t.effects.map((fx, i) => ({ fx, i, after: false })), ...t.postEffects.map((fx, i) => ({ fx, i: t.effects.length + 1 + i, after: true }))];
    chain.forEach(({ fx, i, after }) => {
      const ident = videoFxIdentity(fx.layout, fx.plugin);
      let mark: Partial<NativeRecord> = after ? { afterComposite: true } : {};
      const two = after ? compositorIdentity(fx.plugin)?.compositor : undefined;
      if (two && !track.compositor) {
        const notes: MapNote[] = [];
        const c = mapCompositor(two, nativeOf(ctx, fx, 0), notes);
        if (c) {
          const { anim, ...made } = c;
          track.compositor = { id: newId(), bypass: fx.bypass, ...made, ...(anim ? { anim } : {}) };
          records.push(mappedRecord(ctx, fx, ident.name, i, 0, { track: index }, { ...mark, mapped: track.compositor.id }));
          for (const n of notes) ctx.report.add(n.code, n.status, 'processing', n.title, { track: index }, { native: fx.preset ? `${fx.plugin} — preset "${fx.preset}"` : fx.plugin });
          return;
        }
      }
      if (ident.sandbox) {
        const { e, mark: own } = mapEffect(ctx, fx, ident, 0, { track: index });
        const m = { ...own, ...mark };
        mark = m;
        if (e) {
          (after ? (track.postEffects ??= []) : (track.videoEffects ??= [])).push(e);
          if (after) ctx.report.add('track-fx-after', 'inferred', 'processing', 'Video Track FX after the Composite point work on the picture the track and everything below it make (the file\'s second list of Track FX; a plain effect there has not been compared with a render)', { track: index }, { native: fx.plugin });
          records.push(mappedRecord(ctx, fx, ident.name, i, 0, { track: index }, m));
          reportMapped(ctx, ident, fx, e, { track: index }, 'track');
          return;
        }
      }
      records.push(record(ctx, fx, 'video-fx', ident.name, i, 0, { track: index }, mark));
      // 0.2.4: a compositor plug-in class in a Track FX chain stays where it is (never moved into compositing).
      const asCompositor = compositorIdentity(fx.plugin);
      ctx.report.add('track-fx-unsupported', 'preserved', 'processing', asCompositor?.compositor
        ? `Video Track FX ${ident.name}: a compositor plug-in${after ? ' after the Composite point' : ' found before the Composite point'}; kept in its place, not rendered (${after ? 'its switches are a combination no render has shown, or it is a second one' : 'it takes two pictures, which are not there yet'})`
        : `Video Track FX ${ident.name}: kept, not rendered`, { track: index }, { native: fx.preset ? `${fx.plugin} — preset "${fx.preset}"` : fx.plugin });
    });
    for (const [vm, parent] of [[t.motion, false], [t.parentMotion, true]] as const) {
      if (!vm) continue;
      const label = parent ? 'Parent Motion' : 'Track Motion';
      const data = toBase64(vm.bytes);
      const kept = data.length <= MAX_NATIVE_DATA;
      const m = vm.exact ? motionFromNative(ctx, vm, index, label) : null;
      if (m) {
        if (parent) track.parentMotion = m; else track.motion = m;
        records.push({ kind: 'track-motion', plugin: NATIVE_MOTION, name: label, layout: parent ? 'parent-motion' : 'motion', ...(kept ? { data } : {}), mapped: parent ? 'parentMotion' : 'motion' });
      } else {
        records.push({ kind: 'track-motion', plugin: NATIVE_MOTION, name: label, layout: parent ? 'parent-motion' : 'motion', ...(kept ? { data } : {}) });
        ctx.report.add('track-motion-unread', 'unsupported', 'processing', `${label} records SandBox could not read completely are kept, not applied`, { track: index });
      }
      if (!kept) ctx.report.add('native-record-bounded', 'partial', 'binary', 'Part of a kept native effect was too large to keep (its settings, keyframes or parameters were shortened)', { track: index }, { native: label });
    }
  } else {
    if (t.volume !== undefined) track.volume = Math.min(16, t.volume);
    if (t.pan) {
      // 0.2.2: the track's own pan (0.2.1 carried it as a Stereo Pan effect in the Track FX chain).
      track.pan = t.pan;
      ctx.report.add('track-pan', 'inferred', 'processing', 'Track pan carried over as the track\'s pan, as Balance [0 dB] (the file\'s pan type is not read yet)', { track: index });
    }
    if (t.invertPhase) {
      track.invertPhase = true;
      ctx.report.add('track-phase', 'inferred', 'processing', 'Track polarity (Invert Phase) carried over (read where BananaV\'s VEGAS samples show it; not seen in this corpus)', { track: index });
    }
    // Track FX run before the track's pan (VEGAS's mixer): mapped ones go first, in chain order.
    const mappedFx: AudioEffect[] = [];
    t.audioFx.forEach((a, i) => {
      const name = audioFxName(a.plugin, a.name);
      const kind = audioFxKind(a.plugin);
      if (a.unread) {
        records.push(audioRecord(a, i, undefined, 'unread'));
        ctx.report.add('track-audio-fx-item-unread', 'unreadable', 'binary', `Audio Track FX ${name}: its record could not be read and is kept as stored`, { track: index }, { native: a.unread });
        return;
      }
      if (a.item?.missing) ctx.report.add('track-audio-fx-short', 'inferred', 'binary', `Audio Track FX ${name}: the file ends its settings ${a.item.missing} byte${a.item.missing === 1 ? '' : 's'} early (as VEGAS wrote them); what is there is used, and nothing is filled in`, { track: index }, { native: `${a.settings.length} of ${a.settings.length + a.item.missing} bytes` });
      if (a.item?.words.some((w) => w)) ctx.report.add('track-audio-fx-words', 'preserved', 'structure', `Audio Track FX ${name}: numbers whose meaning is not known were kept with it (one of them may be its bypass)`, { track: index }, { native: a.item.words.map((w) => `0x${w.toString(16)}`).join(', ') });
      if (kind && !EVENT_ONLY_AUDIO_FX.includes(kind)) {
        const notes: MapNote[] = [];
        const fx = mapAudioFx(a.plugin, a.settings, a.bypass, notes);
        if (fx) {
          mappedFx.push(fx);
          records.push(audioRecord(a, i, fx.id, readingOf(notes, !!a.item?.missing)));
          noteAll(ctx, notes, { track: index });
          if (neutralEffect(fx)) ctx.report.add('track-audio-fx-neutral', 'implemented', 'processing', `Audio Track FX ${name} at settings that change nothing (VEGAS's defaults): carried over and skipped while neutral`, { track: index }, { native: name });
          else if (isPitchFx(fx.kind)) ctx.report.add('track-audio-fx-pitched', 'inferred', 'processing', `Audio Track FX ${name}: the track's mixed sound is transposed in its place in the chain${(fx.params as { preserve?: boolean }).preserve ? '' : '; without Preserve duration it is read faster or slower from where each stretch of sound begins (how VEGAS does that on a track is not known)'}`, { track: index }, { native: name });
          else ctx.report.add('track-audio-fx-mapped', 'implemented', 'processing', `Audio Track FX ${name} (SandBox's own processing; VEGAS parity not yet compared)`, { track: index }, { native: name });
          return;
        }
      }
      records.push(audioRecord(a, i));
      if (kind && EVENT_ONLY_AUDIO_FX.includes(kind)) ctx.report.add('track-audio-fx-pitch', 'preserved', 'processing', `Audio Track FX ${name}: kept, not processed (SandBox has ${AUDIO_EFFECT_INFO[kind].name} on events only: it changes the sound's timing)`, { track: index }, { native: name });
      else if (DEFAULT_TRACK_AUDIO_FX.has(a.plugin.toUpperCase())) ctx.report.add('track-audio-fx-default', 'preserved', 'processing', `${name} (VEGAS's default track plug-in): kept, not processed; its settings are not interpreted yet`, { track: index }, { native: name });
      else ctx.report.add('track-audio-fx', 'preserved', 'processing', `Audio Track FX ${name}: kept, not processed`, { track: index }, { native: name });
    });
    if (mappedFx.length) track.audioEffects = [...mappedFx, ...(track.audioEffects ?? [])];
    if (t.audioFxOlder) ctx.report.add('track-audio-fx-older', 'preserved', 'structure', 'The file holds this track\'s Audio Track FX twice, in the form of VEGAS 5 and in the later one: the later one is used', { track: index }, { native: t.audioFxOlder.map((a) => audioFxName(a.plugin, a.name)).join(', ') });
    if (t.audioFxUnread) ctx.report.add('track-audio-fx-unread', 'unreadable', 'binary', 'An Audio Track FX chain could not be read', { track: index });
  }
  const unreadEnvelopes: string[] = [];
  const envelopes = mapEnvelopes(ctx, t, type, index, unreadEnvelopes);
  if (envelopes.length) track.envelopes = envelopes;
  // Track switches (0.2.2): bit 0 is Mute (BananaV's VEGAS samples); the other bits are kept as a note.
  if (t.flags & 1) {
    track.mute = true;
    ctx.report.add('track-mute', 'inferred', 'processing', 'Track mute carried over (header bit 0, as BananaV\'s VEGAS samples read it; not seen in this corpus)', { track: index });
  }
  const rest = t.flags & ~1;
  if (rest) ctx.report.add('track-flags', 'preserved', 'structure', 'Track switches SandBox does not interpret yet were noted (their meaning is unknown, so nothing is applied)', { track: index }, { native: `0x${rest.toString(16)}` });
  const notes = [...(t.flags ? [`flags 0x${t.flags.toString(16)}`] : []), ...unreadEnvelopes].slice(0, 64);
  if (records.length || notes.length) track.native = { ...(records.length ? { records: records.slice(0, MAX_NATIVE_RECORDS) } : {}), ...(notes.length ? { notes } : {}) };
  const events: TimelineEvent[] = [];
  for (const v of t.events) {
    const e = mapEvent(ctx, v, type, index);
    if (e) events.push(e);
  }
  track.events = sortEvents(events);
  return track;
}

export function importVeg(doc: VegDocument, file: string): { project: Project; report: ImportReport } {
  const report = new Report();
  const settings = settingsOf(doc, report);
  const ctx: Context = {
    doc, rate: settings.rate, frame: [settings.width, settings.height], report,
    media: new Map(rangedMedia(doc).map((m) => [m.id, m])), assets: new Map(), uses: new Map(), sizes: new Map(), groups: new Map(), defaults: new Set(), subclips: new Map(),
  };
  for (const ids of doc.groups) {
    if (ids.length < 2) continue;
    const g = newId();
    for (const x of ids) if (!ctx.groups.has(x)) ctx.groups.set(x, g);
  }
  for (const issue of doc.issues) report.add('read-issue', 'unreadable', 'binary', 'Records that did not fit their layout were left out', undefined, { native: `${issue.where}: ${issue.message}` });
  const tracks: Track[] = [];
  doc.tracks.forEach((t, i) => { const tr = mapTrack(ctx, t, tracks.length); if (tr) tracks.push(tr); else void i; });

  // Subclips no event plays are kept too, in the file's order (0.3.4).
  let ranged = 0;
  for (const m of ctx.media.values()) {
    if (!m.subclip) continue;
    if (!ctx.subclips.has(m.id)) subclipFor(ctx, m, AUDIO_EXT.has(extension(m.subclip.path)) ? 'audio' : 'video');
    if (ctx.subclips.has(m.id)) ranged++;
    else report.add('subclip-unranged', 'preserved', 'media', 'Subclip entries whose range could not be read are not in Project Media; their events play what they read', undefined, { native: m.path });
  }
  const subclips = doc.media.flatMap((m) => ctx.subclips.get(m.id) ?? []);
  const named = new Set<string>();
  for (const s of subclips) {
    const base = (s.name || `${fileName(doc.media.find((m) => ctx.subclips.get(m.id) === s)!.subclip!.path)} subclip`).slice(0, 190);
    let name = base;
    for (let n = 2; named.has(name); n++) name = `${base} (${n})`;
    named.add(name);
    s.name = name;
  }
  if (ranged) report.add('subclips', 'implemented', 'media', 'Subclips are in Project Media, each with its own range and direction, also the ones no event plays (read from the subclip\'s media path)', undefined, { native: `${ranged} subclip${ranged === 1 ? '' : 's'}` });

  // Each asset's picture size is what its Pan/Crop records were made in (else the frame), and its
  // duration what its events read; both are replaced by the file's own when it is located.
  const assets: Record<Id, Asset> = {};
  for (const a of ctx.assets.values()) {
    const sizes = ctx.sizes.get(a.id);
    if (a.video && sizes?.size) {
      const [w, h] = [...sizes].sort((x, y) => y[1] - x[1])[0][0].split('x').map(Number);
      a.video = { ...a.video, width: w, height: h };
    }
    assets[a.id] = a;
  }
  for (const t of tracks) {
    for (const e of t.events) {
      if (e.source.kind !== 'media') continue;
      const a = assets[e.source.assetId];
      if (a.kind === 'image') continue;
      const reach = Math.max(...(e.reverse || (e.rate ?? 1) !== 1 ? [e.sourceStart!, e.sourceStart! + (e.reverse ? 0 : Math.round(e.length * (e.rate ?? 1)))] : [e.offset + e.length]));
      a.duration = Math.max(a.duration, reach);
    }
  }
  // An event longer than its subclip repeats it in VEGAS (0.3.4), unless its own Loop switch is off. Which bit that is in the
  // file is not known, so what VEGAS does by itself is taken. Up to a frame over is how an event ends on a frame.
  let repeats = 0;
  const most = longestFrame(settings.rate);
  for (const t of tracks) for (const e of t.events) {
    const own = clipEnds(e);
    if (!own) continue;
    const [lo, hi] = sourceRange(e);
    if (Math.max(own[0] - lo, hi - own[1]) <= most * (e.rate ?? 1)) continue;
    e.loop = true;
    repeats++;
  }
  if (repeats) report.add('subclip-repeats', 'inferred', 'timing', 'Events longer than their subclip repeat it, as VEGAS does unless the event\'s Loop switch is off; the file\'s switch is not read, so turn Loop off in the event\'s Switches where the picture should stand still and the sound end instead', undefined, { native: `${repeats} event${repeats === 1 ? '' : 's'}` });
  for (const s of subclips) if (assets[s.assetId]) assets[s.assetId].duration = Math.max(assets[s.assetId].duration, s.start + s.length);
  // Pan/Crop references: an event's keys are in its native media size; record it where it differs from the
  // asset's. Events without a native Pan/Crop show the whole media: VEGAS's default box, made in the asset's size.
  for (const t of tracks) {
    t.events = t.events.map((e) => {
      if (e.type !== 'video' || e.source.kind !== 'media') return e;
      const v = assets[e.source.assetId].video!;
      if (ctx.defaults.has(e.id)) {
        const box = defaultPanState([v.width, v.height], ctx.frame);
        // VEGAS's own default box is the picture's, not the frame's shape: replaced media show whole again.
        return { ...e, panCrop: { keepAspect: e.panCrop.keepAspect, fit: 'stretch' as const, ...(e.panCrop.fill === false ? { fill: false as const } : {}), keys: [{ time: e.offset, interp: 'linear', ...box, w: v.width, h: v.height }] } };
      }
      if (!e.panCrop.ref || e.panCrop.ref[0] !== v.width || e.panCrop.ref[1] !== v.height) return e;
      const { ref: _r, ...pc } = e.panCrop;
      return { ...e, panCrop: pc };
    });
  }
  if (videoLevelsOf(doc)) {
    settings.videoLevels = 'studio';
    report.add('video-levels', 'implemented', 'processing', 'Video levels: effects work on video whose black is 16 and white 235, as in VEGAS\'s legacy 8-bit projects (measured on thresholds and Color Curves in the owner\'s render of one); pictures without effects look the same', undefined, { native: `format ${versionLabel(doc.version)}, pixel format ${doc.settings.pixelFormat}` });
  }
  settings.placement = 'vegas';
  // Frames are resampled as VEGAS does unless every event has it off; then nothing needs saying.
  let held = 0;
  for (const t of tracks) t.events = t.events.map((e) => {
    if (e.type !== 'video' || !e.resample) return e;
    held++;
    if (ctx.smart) return e;
    const { resample: _m, ...rest } = e;
    return rest;
  });
  if (ctx.smart) {
    settings.resample = 'smart';
    report.add('resample-smart', 'implemented', 'timing', 'Smart resample: frames that do not come as often as the project\'s are mixed from the two neighbouring ones by how far between them the time is (the weights measured on the owner\'s VEGAS render)');
    if (held) report.add('resample-off', 'inferred', 'timing', 'Events with resampling off show each source frame until the next (the event\'s switch as BananaV reads it)', undefined, { native: `${held} events` });
  }
  const markers = doc.markers.slice(0, 10_000).map((m): Marker => {
    const time = Math.max(0, frameAligned(m.time, settings.rate));
    const length = m.region ? Math.max(0, frameAligned(m.time + m.length, settings.rate) - time) : 0;
    return { id: newId(), time, name: m.label.slice(0, 500), ...(length ? { length } : {}) };
  }).sort((a, b) => a.time - b.time);
  const project: Project = { settings, assets, tracks: normalizeCompositing(tracks) };
  if (markers.length) project.markers = markers;
  if (subclips.length) project.subclips = subclips;
  const outputRecords: NativeRecord[] = [];
  for (const m of doc.markers) {
    if (!m.region) continue;
    report.add('region', 'implemented', 'structure', 'Regions, with their names and lengths');
    if (outputRecords.length < MAX_NATIVE_RECORDS / 2) outputRecords.push({ kind: 'region', plugin: 'region', name: m.label.slice(0, 256) || 'Region', layout: 'marker', params: { start: Number(unitsToTicks(m.time)), length: Number(unitsToTicks(m.length)) } });
  }
  doc.outputFx.forEach((fx, i) => {
    const ident = videoFxIdentity(fx.layout, fx.plugin);
    let mark: Partial<NativeRecord> = {};
    if (ident.sandbox) {
      const { e, mark: m } = mapEffect(ctx, fx, ident, 0, { track: -1 });
      mark = m;
      if (e) {
        (project.outputEffects ??= []).push(e);
        outputRecords.push(mappedRecord(ctx, fx, ident.name, i, 0, { track: -1 }, m));
        reportMapped(ctx, ident, fx, e, undefined, 'output');
        return;
      }
    }
    outputRecords.push(record(ctx, fx, 'video-fx', ident.name, i, 0, { track: -1 }, mark));
    report.add('output-fx', 'preserved', 'processing', `Video Output FX ${ident.name}: kept, not rendered`, undefined, { native: fx.plugin });
  });
  // Media the project lists and no event uses (0.2.5): generated ones keep their settings, so nothing is lost quietly.
  const inUse = new Set(doc.tracks.flatMap((t) => t.events.flatMap((e) => e.takes.map((x) => x.mediaId))));
  for (const m of doc.media) {
    if (inUse.has(m.id)) continue;
    const g = m.generated && !m.subclip ? m.generator : undefined;
    const name = g?.effect ? generatorIdentity(g.effect.plugin, g.name).name : '';
    if (g?.effect && outputRecords.length < MAX_NATIVE_RECORDS) outputRecords.push(record(ctx, g.effect, 'media', name, undefined, 0));
    report.add('media-unused', 'preserved', 'media', g ? 'Generated media in the project\'s media list that no event uses: not shown anywhere, their settings are kept' : 'Media in the project\'s media list that no event uses were left out of Project Media', undefined, { native: g ? `${name}${g.width && g.height ? `, ${g.width}×${g.height}` : ''}` : 'unused media files' });
  }
  // The Master Bus's faders (0.2.5); at their defaults there is nothing to carry over.
  const m = doc.master;
  if (m && (m.left !== 1 || m.right !== 1 || m.muted)) {
    const gain: [number, number] = [Math.min(MASTER_MAX_GAIN, m.left), Math.min(MASTER_MAX_GAIN, m.right)];
    project.master = { ...(gain[0] !== 1 || gain[1] !== 1 ? { gain } : {}), ...(m.muted ? { mute: true } : {}) };
    const data = toBase64(m.data);
    outputRecords.push({ kind: 'master-bus', plugin: 'master-bus', name: 'Master Bus', layout: 'bus', ...(data.length <= MAX_NATIVE_DATA ? { data } : { cut: true }), mapped: 'master', read: 'inferred' });
    const db = (g: number) => (g > 0 ? `${(20 * Math.log10(g)).toFixed(1).replace('-', '−')} dB` : '−∞');
    report.add('master-bus', 'inferred', 'processing', `Master Bus carried over: left ${db(gain[0])}, right ${db(gain[1])}${m.muted ? ', muted' : ''} (read from the bus record; left before right${m.muted ? ' and the mute switch' : ''} inferred)`, undefined, { native: 'Master' });
  }
  if (m) {
    const found = audioClassesIn(m.data);
    if (found.length) report.add('master-audio-fx', 'preserved', 'processing', `Master Audio FX found in the bus record are not read yet (${found.join(', ')}): the project's whole sound plays without them`, undefined, { native: 'Master' });
  }
  project.native = { format: 'veg', file: file.slice(0, 1024), version: doc.version, label: versionLabel(doc.version), ...(outputRecords.length ? { records: outputRecords } : {}) };
  report.add('structure', 'implemented', 'structure', 'Tracks, events, timing, takes, groups and media references');

  const events = tracks.reduce((s, t) => s + t.events.length, 0);
  const vegEvents = doc.tracks.reduce((s, t) => s + t.events.length, 0);
  const order: CompatStatus[] = ['unreadable', 'unsupported', 'partial', 'inferred', 'preserved', 'implemented', 'verified'];
  const { removed: _r, ...summary } = processingCounts(project);
  const items = [...report.items.values()].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || b.count - a.count);
  return {
    project,
    report: {
      file, version: doc.version, label: versionLabel(doc.version), tracks: tracks.length, events, skipped: vegEvents - events,
      media: Object.values(assets).map((a) => ({ assetId: a.id, name: a.name, path: a.origin ?? a.name, uses: ctx.uses.get(a.id) ?? 0, generated: false })),
      items, summary,
    },
  };
}

export const STATUS_LABELS: Record<CompatStatus, string> = {
  verified: 'Verified',
  implemented: 'Implemented',
  partial: 'Partial',
  inferred: 'Inferred',
  preserved: 'Preserved',
  unsupported: 'Unsupported',
  unreadable: 'Unreadable',
};

