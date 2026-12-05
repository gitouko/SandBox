/**
 * The `.sbx` project format: versioned JSON holding the authoritative model.
 * Media is referenced by identity (name, size, modification time,
 * fingerprint), never embedded. Loading validates and sanitizes everything:
 * a project file is untrusted input and contains no executable content (no
 * scripts, shaders or code of any kind; component kinds are names of
 * SandBox's own built-in components).
 *
 * Version 3 (SandBox 0.1.3) adds: the position of Pan/Crop in the effect
 * chain (`panCropIndex`), effect parameters animated independently (`anim`,
 * one channel per parameter, instead of keys holding every parameter), the
 * vignette's center as one vector, crossfades as explicit relationships per
 * overlap (`crossfadeFrom`) instead of per-event flags, transitions and
 * entrance/exit fades on video events, generated media (`kind: 'generated'`,
 * which now holds text), and the time selection as session information
 * outside the project.
 *
 * Version 2 (0.1.2) added six interpolations and curve spans, effect keys,
 * per-event crossfade flags, pitch, looping assets and Pan/Crop reference
 * sizes. Version 1 (0.1.0, 0.1.1) knew none of that.
 *
 * Older files are migrated on load to exactly what they meant: an overlap
 * crossfades exactly when its two flags (version 1: the project's automatic
 * crossfade setting) were set; grouped effect keys become one channel per
 * parameter with the same times, curves and spans; Pan/Crop is first in the
 * chain; text becomes the text generator; pitch 0 and no looping before
 * version 2. They are never rewritten by opening. Saving writes version 3,
 * which older SandBox versions refuse rather than misread.
 */

import type { Asset, AudioEvent, Crop, GeneratedSource, Id, PanCrop, PanKey, Project, ProjectSettings, Span, TimelineEvent, Track, VideoEvent, VideoSource } from './model.ts';
import { eventEnd, sortEvents } from './model.ts';
import { INTERPS, type Interp, type KeyBase } from './anim.ts';
import { EFFECT_INFO, channelsFromKeys, isEffectKind, sanitizeChannels, sanitizeEffectParams, upgradeParams, type Effect } from './effects.ts';
import { isGeneratorKind, sanitizeGeneratorChannels, sanitizeGeneratorParams } from './generators.ts';
import type { Channels, ParamKey } from './params.ts';
import { isTransitionKind, sanitizeTransition, type TransitionSpec } from './transitions.ts';
import { isExactRate, type Ticks } from './time.ts';

export const FORMAT = 'sandbox-project';
export const FORMAT_VERSION = 3;

/** Editing-session information saved with a project but not part of it (no undo, no effect on rendering). */
export interface SessionInfo {
  /** The timeline's time selection, [start, end) in ticks. */
  timeSelection?: [Ticks, Ticks];
}

export interface ProjectFile {
  project: Project;
  session: SessionInfo;
  /** Format version the file was saved in (older versions were migrated). */
  version: number;
}
/** Project JSON larger than this is rejected before parsing. */
export const MAX_PROJECT_BYTES = 64 * 1024 * 1024;

export class ProjectFileError extends Error {}

export function serializeProject(project: Project, appVersion: string, session: SessionInfo = {}): string {
  const doc: Record<string, unknown> = { format: FORMAT, version: FORMAT_VERSION, app: `SandBox ${appVersion}`, savedAt: new Date().toISOString(), project };
  if (session.timeSelection) doc.session = { timeSelection: session.timeSelection };
  return JSON.stringify(doc);
}

export function parseProject(text: string): Project {
  return parseProjectFile(text).project;
}

export function parseProjectFile(text: string): ProjectFile {
  if (text.length > MAX_PROJECT_BYTES) throw new ProjectFileError('The project file is too large to be a SandBox project.');
  let doc: unknown;
  try {
    doc = JSON.parse(text);
  } catch {
    throw new ProjectFileError('The file is not valid JSON, so it is not a SandBox project or it is damaged.');
  }
  const root = obj(doc, 'file');
  if (root.format !== FORMAT) throw new ProjectFileError('This file is not a SandBox project.');
  if (typeof root.version !== 'number' || !Number.isInteger(root.version)) throw new ProjectFileError('The project file has no valid format version.');
  if (root.version > FORMAT_VERSION) throw new ProjectFileError(`This project was saved by a newer SandBox (format ${root.version}); this version reads formats up to ${FORMAT_VERSION}.`);
  if (root.version < 1) throw new ProjectFileError('The project file has no valid format version.');
  return { project: validateProject(root.project, root.version), session: validateSession(root.session), version: root.version };
}

/** Session information is optional and never fails a load: anything invalid is dropped. */
function validateSession(v: unknown): SessionInfo {
  const out: SessionInfo = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  const sel = (v as Record<string, unknown>).timeSelection;
  if (Array.isArray(sel) && sel.length === 2 && sel.every((x) => Number.isSafeInteger(x) && (x as number) >= 0) && (sel[0] as number) < (sel[1] as number)) out.timeSelection = [sel[0] as number, sel[1] as number];
  return out;
}

type Obj = Record<string, unknown>;

function fail(path: string, what: string): never {
  throw new ProjectFileError(`Invalid project data at ${path}: ${what}.`);
}

function obj(v: unknown, path: string): Obj {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) fail(path, 'expected an object');
  return v as Obj;
}

function arr(v: unknown, path: string): unknown[] {
  if (!Array.isArray(v)) fail(path, 'expected a list');
  return v;
}

function num(v: unknown, path: string, min = -Infinity, max = Infinity): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) fail(path, `expected a number between ${min} and ${max}`);
  return v;
}

function int(v: unknown, path: string, min = -Number.MAX_SAFE_INTEGER, max = Number.MAX_SAFE_INTEGER): number {
  const n = num(v, path, min, max);
  if (!Number.isInteger(n)) fail(path, 'expected a whole number');
  return n;
}

function str(v: unknown, path: string, maxLength = 1000): string {
  if (typeof v !== 'string' || v.length > maxLength) fail(path, `expected text up to ${maxLength} characters`);
  return v;
}

function bool(v: unknown, path: string): boolean {
  if (typeof v !== 'boolean') fail(path, 'expected true or false');
  return v;
}

function oneOf<T extends string>(v: unknown, path: string, options: readonly T[]): T {
  if (!options.includes(v as T)) fail(path, `expected one of ${options.join(', ')}`);
  return v as T;
}

const id = (v: unknown, path: string) => {
  const s = str(v, path, 64);
  if (!/^[A-Za-z0-9_-]+$/.test(s)) fail(path, 'invalid identifier');
  return s;
};

const SAMPLE_RATES = [44100, 48000] as const;

function validateSettings(v: unknown): ProjectSettings {
  const s = obj(v, 'settings');
  const r = obj(s.rate, 'settings.rate');
  const rate = { num: int(r.num, 'settings.rate.num', 1, 1_000_000), den: int(r.den, 'settings.rate.den', 1, 1_000_000) };
  if (!isExactRate(rate) || rate.num / rate.den > 240) fail('settings.rate', 'unsupported frame rate');
  return {
    width: int(s.width, 'settings.width', 16, 8192),
    height: int(s.height, 'settings.height', 16, 8192),
    rate,
    sampleRate: SAMPLE_RATES.includes(s.sampleRate as 48000) ? (s.sampleRate as number) : fail('settings.sampleRate', 'expected 44100 or 48000'),
    autoCrossfade: bool(s.autoCrossfade, 'settings.autoCrossfade'),
  };
}

function validateAsset(v: unknown, path: string, version: number): Asset {
  const a = obj(v, path);
  const asset: Asset = {
    id: id(a.id, `${path}.id`),
    kind: oneOf(a.kind, `${path}.kind`, ['video', 'audio', 'image'] as const),
    name: str(a.name, `${path}.name`, 1024),
    size: int(a.size, `${path}.size`, 0),
    lastModified: num(a.lastModified, `${path}.lastModified`),
    fingerprint: str(a.fingerprint, `${path}.fingerprint`, 128),
    duration: int(a.duration, `${path}.duration`, 0),
  };
  if (a.video !== undefined) {
    const vi = obj(a.video, `${path}.video`);
    asset.video = {
      width: int(vi.width, `${path}.video.width`, 1, 16384),
      height: int(vi.height, `${path}.video.height`, 1, 16384),
      codec: str(vi.codec, `${path}.video.codec`, 64),
      fps: num(vi.fps, `${path}.video.fps`, 0, 1000),
      rotation: [0, 90, 180, 270].includes(vi.rotation as number) ? (vi.rotation as 0 | 90 | 180 | 270) : fail(`${path}.video.rotation`, 'expected 0, 90, 180 or 270'),
    };
  }
  if (a.audio !== undefined) {
    const au = obj(a.audio, `${path}.audio`);
    asset.audio = {
      sampleRate: int(au.sampleRate, `${path}.audio.sampleRate`, 1, 768000),
      channels: int(au.channels, `${path}.audio.channels`, 1, 64),
      codec: str(au.codec, `${path}.audio.codec`, 64),
    };
  }
  if (asset.kind !== 'audio' && !asset.video) fail(path, 'visual asset without picture information');
  if (asset.kind === 'audio' && !asset.audio) fail(path, 'audio asset without sound information');
  if (version >= 2 && a.loop !== undefined && bool(a.loop, `${path}.loop`)) {
    if (asset.kind === 'image' || asset.duration <= 0) fail(`${path}.loop`, 'only media with a duration can loop');
    asset.loop = true;
  }
  return asset;
}

/**
 * Keyframe timing fields: time, interpolation (version 1 knew only linear and
 * hold) and an optional curve span, which must lie in [0, 1] and not be empty.
 */
function validateKeyBase(k: Record<string, unknown>, path: string, version: number): KeyBase {
  const interp: Interp = oneOf(k.interp, `${path}.interp`, version >= 2 ? INTERPS : (['linear', 'hold'] as const));
  const key: KeyBase = { time: int(k.time, `${path}.time`), interp };
  if (version >= 2 && k.span !== undefined) {
    const sp = arr(k.span, `${path}.span`);
    if (sp.length !== 2) fail(`${path}.span`, 'expected two values');
    const span = sp.map((x, i) => num(x, `${path}.span[${i}]`, 0, 1)) as Span;
    if (!(span[0] < span[1])) fail(`${path}.span`, 'expected the start before the end');
    if (interp !== 'linear' && interp !== 'hold' && (span[0] > 0 || span[1] < 1)) key.span = span;
  }
  return key;
}

/** Sorts keys by time and refuses empty lists and duplicate times. */
function sortedKeys<K extends KeyBase>(keys: K[], path: string): K[] {
  keys.sort((a, b) => a.time - b.time);
  if (!keys.length) fail(path, 'expected at least one keyframe');
  if (keys.some((k, i) => i > 0 && k.time === keys[i - 1].time)) fail(path, 'duplicate keyframe times');
  return keys;
}

function validatePanKey(v: unknown, path: string, version: number): PanKey {
  const k = obj(v, path);
  const crop = arr(k.crop, `${path}.crop`);
  if (crop.length !== 4) fail(`${path}.crop`, 'expected four values');
  return {
    ...validateKeyBase(k, path, version),
    x: num(k.x, `${path}.x`, -1e7, 1e7),
    y: num(k.y, `${path}.y`, -1e7, 1e7),
    w: num(k.w, `${path}.w`, 1e-3, 1e7),
    h: num(k.h, `${path}.h`, 1e-3, 1e7),
    rotation: num(k.rotation, `${path}.rotation`, -1e6, 1e6),
    flipH: bool(k.flipH, `${path}.flipH`),
    flipV: bool(k.flipV, `${path}.flipV`),
    crop: crop.map((c, i) => num(c, `${path}.crop[${i}]`, 0, 1)) as Crop,
  };
}

function validateSource(v: unknown, path: string, assets: Record<string, Asset>, version: number): VideoSource {
  const s = obj(v, path);
  if (s.kind === 'media') {
    const assetId = id(s.assetId, `${path}.assetId`);
    if (!assets[assetId]) fail(path, 'refers to an unknown asset');
    return { kind: 'media', assetId };
  }
  if (version < 3) {
    // Versions 1 and 2 held text directly in the source; it is the text generator now.
    if (s.kind !== 'text') fail(`${path}.kind`, 'expected media or text');
    return { kind: 'generated', generator: 'text', params: validateTextStyle(s, path) };
  }
  if (s.kind !== 'generated') fail(`${path}.kind`, 'expected media or generated');
  const generator = isGeneratorKind(s.generator) ? s.generator : fail(`${path}.generator`, 'unknown generator');
  const raw = obj(s.params, `${path}.params`);
  const params = generator === 'text' ? validateTextStyle(raw, `${path}.params`) : sanitizeGeneratorParams(generator, raw);
  const out: GeneratedSource = { kind: 'generated', generator, params };
  if (s.anim !== undefined) {
    const anim = sanitizeGeneratorChannels(generator, validateChannels(s.anim, `${path}.anim`, version));
    if (anim) out.anim = anim;
  }
  return out;
}

function validateTextStyle(s: Obj, path: string): Record<string, string | number | boolean> {
  return {
    text: str(s.text, `${path}.text`, 10_000),
    font: str(s.font, `${path}.font`, 200),
    size: num(s.size, `${path}.size`, 1, 2000),
    color: /^#[0-9a-fA-F]{6}$/.test(String(s.color)) ? String(s.color) : fail(`${path}.color`, 'expected #rrggbb'),
    bold: bool(s.bold, `${path}.bold`),
    italic: bool(s.italic, `${path}.italic`),
    align: oneOf(s.align, `${path}.align`, ['left', 'center', 'right'] as const),
  };
}

/** Per-parameter keys: each channel a sorted list of keys with values (checked against the component later). */
function validateChannels(v: unknown, path: string, version: number): Channels {
  const o = obj(v, path);
  const out: Channels = {};
  const names = Object.keys(o);
  if (names.length > 64) fail(path, 'too many animated parameters');
  for (const name of names) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(name)) fail(path, 'invalid parameter name');
    const keys = arr(o[name], `${path}.${name}`).map((k, i): ParamKey => {
      const ko = obj(k, `${path}.${name}[${i}]`);
      const value = ko.value;
      if (!(typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string' || (Array.isArray(value) && value.length <= 16 && value.every((x) => typeof x === 'number')))) fail(`${path}.${name}[${i}].value`, 'expected a number, a list of numbers, true/false or text');
      if (typeof value === 'string' && value.length > 1000) fail(`${path}.${name}[${i}].value`, 'text too long');
      return { ...validateKeyBase(ko, `${path}.${name}[${i}]`, version), value };
    });
    out[name] = sortedKeys(keys, `${path}.${name}`);
  }
  return out;
}

function validateEffect(v: unknown, path: string, version: number): Effect {
  const f = obj(v, path);
  const kind = isEffectKind(f.kind) ? f.kind : fail(`${path}.kind`, `expected one of ${Object.keys(EFFECT_INFO).join(', ')}`);
  const raw = obj(f.params, `${path}.params`);
  const params = sanitizeEffectParams(kind, version < 3 ? upgradeParams(kind, raw) : raw);
  const fx = { id: id(f.id, `${path}.id`), kind, bypass: f.bypass === true, params } as Effect;
  let anim: Channels | undefined;
  if (version === 2 && f.keys !== undefined) {
    const keys = arr(f.keys, `${path}.keys`).map((k, i) => {
      const o = obj(k, `${path}.keys[${i}]`);
      return { ...validateKeyBase(o, `${path}.keys[${i}]`, version), params: obj(o.params, `${path}.keys[${i}].params`) };
    });
    anim = channelsFromKeys(kind, sortedKeys(keys, `${path}.keys`));
  } else if (version >= 3 && f.anim !== undefined) {
    anim = sanitizeChannels(kind, validateChannels(f.anim, `${path}.anim`, version));
  }
  if (anim && Object.keys(anim).length) fx.anim = anim;
  return fx;
}

function validateTransition(v: unknown, path: string): TransitionSpec {
  const o = obj(v, path);
  if (!isTransitionKind(o.kind)) fail(`${path}.kind`, 'unknown transition');
  const interp = oneOf(o.interp, `${path}.interp`, INTERPS);
  return sanitizeTransition(o.kind, interp, o.params === undefined ? {} : obj(o.params, `${path}.params`));
}

function validatePanCrop(v: unknown, path: string, version: number): PanCrop {
  const pc = obj(v, path);
  const keys = sortedKeys(arr(pc.keys, `${path}.keys`).map((k, i) => validatePanKey(k, `${path}.keys[${i}]`, version)), `${path}.keys`);
  const out: PanCrop = { keepAspect: bool(pc.keepAspect, `${path}.keepAspect`), keys };
  if (version >= 2 && pc.ref !== undefined) {
    const r = arr(pc.ref, `${path}.ref`);
    if (r.length !== 2) fail(`${path}.ref`, 'expected a width and a height');
    out.ref = [num(r[0], `${path}.ref[0]`, 1, 1e5), num(r[1], `${path}.ref[1]`, 1, 1e5)];
  }
  return out;
}

interface Flags { crossfadeIn: boolean; crossfadeOut: boolean }

function validateEvent(v: unknown, path: string, type: Track['type'], assets: Record<string, Asset>, settings: ProjectSettings, version: number, flags: Map<Id, Flags>): TimelineEvent {
  const e = obj(v, path);
  const base: Omit<VideoEvent, 'type' | 'source' | 'panCrop' | 'effects' | 'opacity'> = {
    id: id(e.id, `${path}.id`),
    start: int(e.start, `${path}.start`, 0),
    length: int(e.length, `${path}.length`, 1),
    offset: int(e.offset, `${path}.offset`),
    groupId: e.groupId === null ? null : id(e.groupId, `${path}.groupId`),
  };
  if (version < 3) {
    // Version 1 crossfaded every overlap exactly when the project setting was on; version 2 per side.
    flags.set(base.id, {
      crossfadeIn: version >= 2 ? bool(e.crossfadeIn, `${path}.crossfadeIn`) : settings.autoCrossfade,
      crossfadeOut: version >= 2 ? bool(e.crossfadeOut, `${path}.crossfadeOut`) : settings.autoCrossfade,
    });
  } else if (e.crossfadeFrom !== undefined) {
    const from = arr(e.crossfadeFrom, `${path}.crossfadeFrom`);
    if (from.length > 1000) fail(`${path}.crossfadeFrom`, 'too many entries');
    const ids = [...new Set(from.map((x, i) => id(x, `${path}.crossfadeFrom[${i}]`)))];
    if (ids.length) base.crossfadeFrom = ids;
  }
  if (type === 'audio') {
    const source = validateSource(e.source, `${path}.source`, assets, version);
    if (source.kind !== 'media' || !assets[source.assetId].audio) fail(`${path}.source`, 'audio events need media with sound');
    const pitch = version >= 2 ? int(e.pitch, `${path}.pitch`, -2400, 2400) : 0;
    return { ...base, type: 'audio', source, gain: num(e.gain, `${path}.gain`, 0, 16), pitch } satisfies AudioEvent;
  }
  const source = validateSource(e.source, `${path}.source`, assets, version);
  if (source.kind === 'media' && !assets[source.assetId].video) fail(`${path}.source`, 'video events need media with a picture');
  const effects = arr(e.effects, `${path}.effects`).map((fx, i) => validateEffect(fx, `${path}.effects[${i}]`, version));
  const out: VideoEvent = {
    ...base,
    type: 'video',
    source,
    panCrop: validatePanCrop(e.panCrop, `${path}.panCrop`, version),
    effects,
    opacity: num(e.opacity, `${path}.opacity`, 0, 1),
  };
  if (version >= 3) {
    if (e.panCropIndex !== undefined) {
      const i = int(e.panCropIndex, `${path}.panCropIndex`, 0, effects.length);
      if (i) out.panCropIndex = i;
    }
    if (e.transition !== undefined) out.transition = validateTransition(e.transition, `${path}.transition`);
    if (e.transitionOut !== undefined) out.transitionOut = validateTransition(e.transitionOut, `${path}.transitionOut`);
    for (const key of ['fadeIn', 'fadeOut'] as const) {
      if (e[key] === undefined) continue;
      const len = Math.min(base.length, int(e[key], `${path}.${key}`, 0));
      if (len) out[key] = len;
    }
  }
  return out;
}

/**
 * Format 1 and 2 crossfade flags as explicit relationships: on each track,
 * the later event of every partial overlap crossfades in from the earlier
 * one exactly when the earlier's `crossfadeOut` and the later's
 * `crossfadeIn` were set, which is what those formats rendered.
 */
function migrateCrossfades(events: TimelineEvent[], flags: Map<Id, Flags>): TimelineEvent[] {
  const from = new Map<Id, Id[]>();
  for (let i = 0; i < events.length; i++) {
    const a = events[i];
    for (let j = i + 1; j < events.length && events[j].start < eventEnd(a); j++) {
      const b = events[j];
      if (b.start > a.start && eventEnd(b) > eventEnd(a) && flags.get(a.id)?.crossfadeOut && flags.get(b.id)?.crossfadeIn) from.set(b.id, [...(from.get(b.id) ?? []), a.id]);
    }
  }
  return events.map((e) => (from.has(e.id) ? { ...e, crossfadeFrom: from.get(e.id)! } : e));
}

export function validateProject(v: unknown, version: number = FORMAT_VERSION): Project {
  const p = obj(v, 'project');
  const settings = validateSettings(p.settings);
  const assetsIn = obj(p.assets, 'assets');
  const assets: Record<string, Asset> = {};
  for (const [key, a] of Object.entries(assetsIn)) {
    const asset = validateAsset(a, `assets.${key}`, version);
    if (asset.id !== key) fail(`assets.${key}`, 'id does not match its key');
    assets[key] = asset;
  }
  const seen = new Set<string>();
  const unique = (value: string, path: string) => {
    if (seen.has(value)) fail(path, 'duplicate identifier');
    seen.add(value);
    return value;
  };
  const tracks = arr(p.tracks, 'tracks').map((t, i): Track => {
    const path = `tracks[${i}]`;
    const o = obj(t, path);
    const type = oneOf(o.type, `${path}.type`, ['video', 'audio'] as const);
    const flags = new Map<Id, Flags>();
    let events = sortEvents(arr(o.events, `${path}.events`).map((e, j) => {
      const ev = validateEvent(e, `${path}.events[${j}]`, type, assets, settings, version, flags);
      unique(ev.id, `${path}.events[${j}].id`);
      return ev;
    }));
    if (version < 3) events = migrateCrossfades(events, flags);
    return {
      id: unique(id(o.id, `${path}.id`), `${path}.id`),
      type,
      name: str(o.name, `${path}.name`, 200),
      mute: bool(o.mute, `${path}.mute`),
      solo: bool(o.solo, `${path}.solo`),
      volume: num(o.volume, `${path}.volume`, 0, 16),
      events,
    };
  });
  return { settings, assets, tracks };
}
