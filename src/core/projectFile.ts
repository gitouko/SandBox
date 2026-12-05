/**
 * The `.sbx` project format: versioned JSON holding the authoritative model.
 * Media is referenced by identity (name, size, modification time,
 * fingerprint), never embedded. Loading validates and sanitizes everything:
 * a project file is untrusted input and contains no executable content.
 *
 * Version 2 (SandBox 0.1.2) adds: six keyframe interpolations and curve
 * spans, effect keyframes, per-event crossfade flags, audio pitch, looping
 * assets and Pan/Crop reference sizes. Version 1 files (0.1.0, 0.1.1) are
 * migrated on load to exactly what they meant: every overlap crossfades when
 * the project's automatic crossfade setting was on and none does when it was
 * off; pitch 0; effects static; no looping. Saving writes version 2, which
 * older SandBox versions refuse rather than misread.
 */

import type { Asset, AudioEvent, Crop, PanCrop, PanKey, Project, ProjectSettings, Span, TimelineEvent, Track, VideoEvent, VideoSource } from './model.ts';
import { sortEvents } from './model.ts';
import { INTERPS, type Interp, type KeyBase } from './anim.ts';
import { EFFECT_INFO, sanitizeEffect, type Effect, type EffectKind } from './effects.ts';
import { isExactRate } from './time.ts';

export const FORMAT = 'sandbox-project';
export const FORMAT_VERSION = 2;
/** Project JSON larger than this is rejected before parsing. */
export const MAX_PROJECT_BYTES = 64 * 1024 * 1024;

export class ProjectFileError extends Error {}

export function serializeProject(project: Project, appVersion: string): string {
  return JSON.stringify({ format: FORMAT, version: FORMAT_VERSION, app: `SandBox ${appVersion}`, savedAt: new Date().toISOString(), project });
}

export function parseProject(text: string): Project {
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
  return validateProject(root.project, root.version);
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

function validateSource(v: unknown, path: string, assets: Record<string, Asset>): VideoSource {
  const s = obj(v, path);
  if (s.kind === 'media') {
    const assetId = id(s.assetId, `${path}.assetId`);
    if (!assets[assetId]) fail(path, 'refers to an unknown asset');
    return { kind: 'media', assetId };
  }
  if (s.kind !== 'text') fail(`${path}.kind`, 'expected media or text');
  return {
    kind: 'text',
    text: str(s.text, `${path}.text`, 10_000),
    font: str(s.font, `${path}.font`, 200),
    size: num(s.size, `${path}.size`, 1, 2000),
    color: /^#[0-9a-fA-F]{6}$/.test(String(s.color)) ? String(s.color) : fail(`${path}.color`, 'expected #rrggbb'),
    bold: bool(s.bold, `${path}.bold`),
    italic: bool(s.italic, `${path}.italic`),
    align: oneOf(s.align, `${path}.align`, ['left', 'center', 'right'] as const),
  };
}

function validateEffect(v: unknown, path: string, version: number): Effect {
  const f = obj(v, path);
  const kind = oneOf(f.kind, `${path}.kind`, Object.keys(EFFECT_INFO) as EffectKind[]);
  const fx = { id: id(f.id, `${path}.id`), kind, bypass: f.bypass === true, params: obj(f.params, `${path}.params`) } as Record<string, unknown>;
  if (version >= 2 && f.keys !== undefined) {
    const keys = arr(f.keys, `${path}.keys`).map((k, i) => {
      const o = obj(k, `${path}.keys[${i}]`);
      return { ...validateKeyBase(o, `${path}.keys[${i}]`, version), params: obj(o.params, `${path}.keys[${i}].params`) };
    });
    fx.keys = sortedKeys(keys, `${path}.keys`);
  }
  return sanitizeEffect(fx as unknown as Effect);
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

function validateEvent(v: unknown, path: string, type: Track['type'], assets: Record<string, Asset>, settings: ProjectSettings, version: number): TimelineEvent {
  const e = obj(v, path);
  const base = {
    id: id(e.id, `${path}.id`),
    start: int(e.start, `${path}.start`, 0),
    length: int(e.length, `${path}.length`, 1),
    offset: int(e.offset, `${path}.offset`),
    groupId: e.groupId === null ? null : id(e.groupId, `${path}.groupId`),
    // Version 1 crossfaded every overlap exactly when the project setting was on.
    crossfadeIn: version >= 2 ? bool(e.crossfadeIn, `${path}.crossfadeIn`) : settings.autoCrossfade,
    crossfadeOut: version >= 2 ? bool(e.crossfadeOut, `${path}.crossfadeOut`) : settings.autoCrossfade,
  };
  if (type === 'audio') {
    const source = validateSource(e.source, `${path}.source`, assets);
    if (source.kind !== 'media' || !assets[source.assetId].audio) fail(`${path}.source`, 'audio events need media with sound');
    const pitch = version >= 2 ? int(e.pitch, `${path}.pitch`, -2400, 2400) : 0;
    return { ...base, type: 'audio', source, gain: num(e.gain, `${path}.gain`, 0, 16), pitch } satisfies AudioEvent;
  }
  const source = validateSource(e.source, `${path}.source`, assets);
  if (source.kind === 'media' && !assets[source.assetId].video) fail(`${path}.source`, 'video events need media with a picture');
  return {
    ...base,
    type: 'video',
    source,
    panCrop: validatePanCrop(e.panCrop, `${path}.panCrop`, version),
    effects: arr(e.effects, `${path}.effects`).map((fx, i) => validateEffect(fx, `${path}.effects[${i}]`, version)),
    opacity: num(e.opacity, `${path}.opacity`, 0, 1),
  } satisfies VideoEvent;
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
    const events = arr(o.events, `${path}.events`).map((e, j) => {
      const ev = validateEvent(e, `${path}.events[${j}]`, type, assets, settings, version);
      unique(ev.id, `${path}.events[${j}].id`);
      return ev;
    });
    return {
      id: unique(id(o.id, `${path}.id`), `${path}.id`),
      type,
      name: str(o.name, `${path}.name`, 200),
      mute: bool(o.mute, `${path}.mute`),
      solo: bool(o.solo, `${path}.solo`),
      volume: num(o.volume, `${path}.volume`, 0, 16),
      events: sortEvents(events),
    };
  });
  return { settings, assets, tracks };
}
