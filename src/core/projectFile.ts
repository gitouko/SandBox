/**
 * The `.sbx` project format: versioned JSON holding the authoritative model.
 * Media is referenced by identity (name, size, modification time,
 * fingerprint), never embedded. Loading validates and sanitizes everything:
 * a project file is untrusted input and contains no executable content (no
 * scripts, shaders or code of any kind; component kinds are names of
 * SandBox's own built-in components).
 *
 * Version 16 (SandBox 0.3.4) adds: event switches (`mute`, `locked`, `loop`, `reduceInterlace`,
 * `undersample`, `invertPhase`, `normalize`, the `force` resample mode); subclips of the project
 * (`subclips`) and which one an event or take was made from (`clip`; a take's own `reverse`); how an
 * audio event is stretched (`stretch`: method, pieces, formants) and pitch up to three octaves each
 * way; Pitch Shift on audio tracks; keyframes of settings that had none (switches, choices, texts,
 * tables, gradients, curves of audio effects); and what a `.veg` said of an event beyond what is
 * played (`native.flags`, `sound`, `picture`). Older files have none of it and keep what they
 * showed. Three settings that nothing read before 0.3.4 work from this version on, so files of an
 * older one are read with them at rest, as they looked and sounded: Color Grading's HSL curves,
 * Chorus's tempo switch, Studio Limiter's Adaptive release.
 *
 * Version 15 (SandBox 0.3.3) adds one video effect, VEGAS's Color Corrector (Secondary)
 * (`color-corrector-secondary-2`); 0.2.4's version of it is retired, still read and drawn as before.
 *
 * Version 14 (SandBox 0.2.8) adds events that play a VEGAS subclip (`event.subclip`, and
 * `take.subclip` for a take that does): their media is not repeated for them. Older files have none
 * and keep what they showed: such events read looping media round again.
 *
 * Version 13 (SandBox 0.2.7) adds: 0.2.7's transitions with their settings and a drawn
 * progress (`transition.progress`); Noise Texture and Credit Roll, colors along a gradient
 * (`stops`), Titles & Text's outline, shadow, tracking, placement and animation settings (written
 * only where given); Scene Rotation and Dual Fish Eye Stitching; the corrected ExpressFX
 * Distortion, Chorus, ExpressFX Chorus and Flange (`-2` kinds); regions (`marker.length`); takes
 * (`event.takes`, each reading media of the project); Track FX after the Composite point
 * (`track.postEffects`); Pan/Crop rotation centers, smoothness and Stretch to fill frame off
 * (`px`, `py`, `smoothness`, `panCrop.fill`); how pictures get into the frame
 * (`settings.placement`); the Missing plug-ins policy (`settings.chainStop`, at most 64 names);
 * loops whose sound repeats by whole samples (`audio.wholeLoop`). Older files have none of it
 * and keep what they showed: their fades are dissolves, their missing plug-ins are left out,
 * their loops repeat by the exact picture length.
 *
 * Version 12 (SandBox 0.2.6) adds: velocity envelopes and a resampling mode
 * per event (`velocity`, `resample`) and the Smart resample mode; video
 * levels (`settings.videoLevels`); the picture's own length and the skipped
 * start of AAC sound on media (`video.duration`, `audio.lead`); how Pan/Crop
 * follows a replacement's shape (`panCrop.fit`); keyframes of video effects'
 * curves; 0.2.6's effects and corrected kinds; look-up tables, each written
 * once in `tables` and named by the effects that use it; and, on native
 * records, the take's clock, envelopes of every kind, text keyframes and
 * parameters that could not be read. Older files have none of it and keep
 * what they showed: their loops repeat by the whole file's length, their
 * levels are full range, their replacements are fitted inside.
 *
 * Version 11 (SandBox 0.2.5) adds 0.2.5's effects and corrected kinds,
 * generated media with a size of their own, and how far a native record was
 * understood (`read`, `cut`).
 *
 * Version 9 (SandBox 0.2.3) adds Bézier masks on Pan/Crop (`panCrop.mask`:
 * the Mask lane's switch, Apply to FX and keyframes holding paths of anchors
 * with their handles, modes, opacity, feathering and anti-aliasing; ids
 * stable across keys) and makes kept native masks lossless: their ids and
 * times are decimal text (format 8 stored them as numbers, exact only up to
 * 2^53), with whether the reader's bounds cut them (`truncated`) and when
 * they were mapped to an editable mask (`mapped`, `mappedNotes`). Version 8
 * files have no editable masks, so their events render exactly as before:
 * opening one never switches its kept native masks on (Re-evaluate Native
 * Compatibility offers that, previewed).
 *
 * Version 8 (SandBox 0.2.2) adds 2D Track Motion and Parent Motion on video
 * tracks (`motion`, `parentMotion`: keyframed boxes in project time with
 * optional 2D Shadow and Glow lanes); track automation envelopes
 * (`envelopes`: volume, pan, composite level, mute); an audio track's static
 * pan, pan type and polarity (`pan`, `panType`, `invertPhase`); display
 * colors (`color`) and organizational track groups (`trackGroups`,
 * `Track.groupId`), which never change the output. Version 7 files have none. Convolution
 * Kernel's three row vectors become nine weights and Spherize's size vector
 * its width and height, each animated on its own; format 7 values and keys
 * split exactly (same times, curves and spans).
 *
 * Version 7 (SandBox 0.2.1) adds: Audio Event FX (`effects` on audio events,
 * evaluated in the event's own time) and the Distortion, ExpressFX
 * Distortion and Pitch Shift audio effects (Pitch Shift on events only);
 * video Media FX on media entries (`effects` on assets, evaluated in media
 * time) and an entry's own name when it reads a replacement file
 * (`original`); Preserve Pitch per audio event (`preservePitch: false` when
 * off); the source clock kept on its own (`sourceStart` without a rate);
 * curve parameters; and frame rates with any decimal value (rational).
 * Version 6 files keep exactly what they meant: no event or media effects,
 * pitch preserved, and a standalone source clock dropped (it was the
 * animation clock then).
 *
 * Version 10 (SandBox 0.2.4) adds the Master Bus (`master`: left and right
 * fader gains, mute, Master Audio FX with the chain's own bypass, Pre-FX fader
 * placement, master volume automation), 0.2.4's video and audio effects, the
 * Test Pattern generator and parameterized custom compositors. Every older
 * project opens with a neutral bus (unity, unmuted, no effects), which mixes
 * exactly as before.
 *
 * Version 6 (SandBox 0.2.0) adds what importing native (VEGAS) projects
 * needs: playback rates and reverse playback on events (`rate`, `reverse`,
 * with the source clock `sourceStart`), unresolved assets that came from a
 * native project (`unresolved`, `origin`: identity unknown until the file is
 * located), and native records kept but not interpreted (`native` on
 * events, tracks and the project: effects SandBox lacks, alternative takes,
 * notes). Native records are bounded data; nothing in them is executed.
 *
 * Version 5 (SandBox 0.1.5) adds: split chains (`continues` on the right half
 * of a split, so a split inside a transition keeps it; fades of a chain's
 * first and last members may therefore be longer than the member itself),
 * the Parametric EQ audio effect and the Difference Squared compositing mode.
 * Older files have no chains: their fades are limited to their events, as
 * those versions rendered them.
 *
 * Version 4 (SandBox 0.1.4) adds: track compositing (`compositeMode`,
 * `parentMode`, `compositeDepth`), Video Track FX (`videoEffects`) and Audio
 * Track FX (`audioEffects`) animated in project time, Video Output FX
 * (`outputEffects`), timeline markers, audio event fades with curves, and
 * project settings for the ruler (format, start offset, tempo and meter), the
 * grid spacing, video resampling and rendering quality. All of them are
 * optional: a project that uses none of them is written exactly as before,
 * apart from the version number, and older files migrate to Source Alpha,
 * no hierarchy, empty chains, no markers and the default settings, which is
 * what they rendered.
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
 * version 2. They are never rewritten by opening. Saving writes version 16,
 * which older SandBox versions refuse rather than misread.
 */

import { HSL_CURVES } from './effects026Info.ts';
import type { Asset, AudioEvent, MasterBus, Crop, MaskAnchor, MaskKey, MaskPath, PanMask, FadeCurve, GeneratedSource, GridSpacing, Id, Marker, NativeEventInfo, NativeProjectInfo, NativeRecord, PanCrop, PanKey, Project, ProjectSettings, RulerSettings, Span, TimelineEvent, Track, TrackGroup, VideoEvent, VideoSource, NativeMask, OriginalFinding, OriginalImport } from './model.ts';
import type { NativeEnvelope } from './model.ts';
import { LUT_PREFIX, MAX_LUT_TEXT } from './lut.ts';
import { MAX_VELOCITY_POINTS, VELOCITY_RANGE } from './velocity.ts';
import { GENERATED_SIZE, MAX_LEAD, MAX_OFX_KEYS, MAX_OFX_NUMBERS, MAX_RATE, MIN_RATE, eventEnd, sortEvents, withClock } from './model.ts';
import { MAX_NORMALIZE, MAX_SUBCLIPS, MAX_TAKES, type ClipRef, type Subclip, type Take } from './model.ts';
import { isKind027 } from './transitions027.ts';
import { MAX_CHAIN_STOPS } from './missingPlugins.ts';
import { AUDIO_KINDS_027 } from './audioFx027.ts';
import { AUDIO_KINDS_026, STRETCH_MODES_026 } from './audioFx026Info.ts';
import { MAX_FORMANT_SHIFT, STRETCH_METHODS, cleanStretch } from './stretch.ts';
import { AUDIO_EFFECT_INFO, EVENT_ONLY_AUDIO_FX, PAN_MODES, isPitchFx, isAudioEffectKind, sanitizeAudioChannels, sanitizeAudioEffectParams, type AudioEffect } from './audioEffects.ts';
import { MAX_COMPOSITE_DEPTH, V5_COMPOSITE_MODES, isCompositeMode, normalizeCompositing } from './compositing.ts';
import type { TrackDefaults } from './edit.ts';
import { MASK_LIMITS } from './veg/read.ts';
import { ANCHOR_KINDS, MASK_BOUNDS, MASK_FEATHERS, MASK_MODES, MAX_FEATHER, anchorTotal } from './mask.ts';
import { isGridUnit, isRulerFormat, wholeCount } from './timing.ts';
import { INTERPS, type Interp, type KeyBase } from './anim.ts';
import { COMPOSITOR_KINDS, isCompositorKind, sanitizeCompositorChannels, sanitizeCompositorParams, type TrackCompositor } from './compositors.ts';
import { EFFECT_INFO, EFFECT_SINCE, SPLIT_PARAMS, channelsFromKeys, isEffectKind, sanitizeChannels, sanitizeEffectParams, splitVectorParams, upgradeParams, type Effect, type EffectKind } from './effects.ts';
import { isGeneratorKind, sanitizeGeneratorChannels, sanitizeGeneratorParams } from './generators.ts';
import type { Channels, ParamKey } from './params.ts';
import { isTransitionKind, sanitizeTransition, type TransitionSpec } from './transitions.ts';
import { rateProblem, type Ticks } from './time.ts';
import type { Halo, HaloKey, MotionKey, Rgba, TrackMotion } from './motion.ts';
import { MASTER_MAX_GAIN } from './master.ts';
import { ENVELOPE_INFO, envelopeKindsFor, type EnvelopeKind, type TrackEnvelope } from './envelopes.ts';

export const FORMAT = 'sandbox-project';
export const FORMAT_VERSION = 16;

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
  // Look-up tables (0.2.6) are long texts that many effects can share: each is written once, in `tables`.
  const tables = new Map<string, string>();
  const text = JSON.stringify(doc, (_key, v: unknown) => {
    if (typeof v !== 'string' || v.length < 200 || !v.startsWith(LUT_PREFIX)) return v;
    let name = tables.get(v);
    if (!name) tables.set(v, name = `${TABLE_MARK}${tables.size + 1}`);
    return name;
  });
  if (!tables.size) return text;
  return `${text.slice(0, -1)},"tables":${JSON.stringify(Object.fromEntries([...tables].map(([v, name]) => [name, v])))}}`;
}

/** Stands for a look-up table in a project file. */
const TABLE_MARK = '@table:';
/** Tables one project file may hold. */
const MAX_TABLES = 256;

/** Puts the file's tables back where their names are; a name without a table stays and fails as a value. */
function withTables(v: unknown, tables: Record<string, string>): unknown {
  if (typeof v === 'string') return v.startsWith(TABLE_MARK) && Object.hasOwn(tables, v) ? tables[v] : v;
  if (Array.isArray(v)) return v.length && typeof v[0] === 'number' ? v : v.map((x) => withTables(x, tables));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, withTables(x, tables)]));
  return v;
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
  let project = root.project;
  if (root.version >= 12 && root.tables !== undefined) {
    const tables = obj(root.tables, 'tables');
    const names = Object.keys(tables);
    if (names.length > MAX_TABLES) fail('tables', 'too many look-up tables');
    for (const n of names) if (!n.startsWith(TABLE_MARK) || !str(tables[n], `tables.${n}`, MAX_LUT_TEXT).startsWith(LUT_PREFIX)) fail(`tables.${n}`, 'expected a look-up table');
    project = withTables(project, tables as Record<string, string>);
  }
  return { project: validateProject(project, root.version), session: validateSession(root.session), version: root.version };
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

export const SAMPLE_RATES = [44100, 48000] as const;
export const BEAT_NOTES = [1, 2, 4, 8, 16, 32] as const;
/** Largest number of markers a project may hold. */
export const MAX_MARKERS = 10_000;

function validateSettings(v: unknown, version: number): ProjectSettings {
  const s = obj(v, 'settings');
  const r = obj(s.rate, 'settings.rate');
  const rate = { num: int(r.num, 'settings.rate.num', 1, 1_000_000), den: int(r.den, 'settings.rate.den', 1, 1_000_000) };
  const problem = rateProblem(rate);
  if (problem) fail('settings.rate', `unsupported frame rate (${problem})`);
  const out: ProjectSettings = {
    width: int(s.width, 'settings.width', 16, 8192),
    height: int(s.height, 'settings.height', 16, 8192),
    rate,
    sampleRate: SAMPLE_RATES.includes(s.sampleRate as 48000) ? (s.sampleRate as number) : fail('settings.sampleRate', 'expected 44100 or 48000'),
    autoCrossfade: bool(s.autoCrossfade, 'settings.autoCrossfade'),
  };
  if (version < 4) return out;
  if (s.ruler !== undefined) out.ruler = validateRuler(s.ruler);
  if (s.grid !== undefined) out.grid = validateGrid(s.grid, 'settings.grid');
  if (s.resample !== undefined) out.resample = oneOf(s.resample, 'settings.resample', resampleModes(version));
  if (s.quality !== undefined) out.quality = oneOf(s.quality, 'settings.quality', ['good', 'best'] as const);
  if (s.videoLevels !== undefined && version >= 12) out.videoLevels = oneOf(s.videoLevels, 'settings.videoLevels', ['studio'] as const);
  if (s.chainStop !== undefined && version >= 13) {
    const stops = arr(s.chainStop, 'settings.chainStop');
    if (stops.length > MAX_CHAIN_STOPS) fail('settings.chainStop', 'too many plug-ins');
    const names = [...new Set(stops.map((x, i) => str(x, `settings.chainStop[${i}]`, 1024)))].filter(Boolean);
    if (names.length) out.chainStop = names;
  }
  if (s.placement !== undefined && version >= 13) out.placement = oneOf(s.placement, 'settings.placement', ['vegas'] as const);
  return out;
}

const resampleModes = (version: number) => (version >= 16 ? (['disable', 'frame-blend', 'smart', 'force'] as const) : version >= 12 ? (['disable', 'frame-blend', 'smart'] as const) : (['disable', 'frame-blend'] as const));

function validateRuler(v: unknown): RulerSettings {
  const r = obj(v, 'settings.ruler');
  const format = isRulerFormat(r.format) ? r.format : fail('settings.ruler.format', 'unknown ruler format');
  return {
    format,
    start: int(r.start, 'settings.ruler.start', 0, 100 * 3600 * 141_120_000),
    bpm: num(r.bpm, 'settings.ruler.bpm', 1, 1000),
    beatsPerMeasure: int(r.beatsPerMeasure, 'settings.ruler.beatsPerMeasure', 1, 64),
    beatNote: BEAT_NOTES.includes(r.beatNote as 4) ? (r.beatNote as RulerSettings['beatNote']) : fail('settings.ruler.beatNote', 'expected 1, 2, 4, 8, 16 or 32'),
  };
}

export function validateGrid(v: unknown, path: string): GridSpacing {
  const g = obj(v, path);
  const unit = isGridUnit(g.unit) ? g.unit : fail(`${path}.unit`, 'unknown grid unit');
  const count = num(g.count, `${path}.count`, 1e-6, 1e9);
  if (wholeCount(unit) && !Number.isInteger(count)) fail(`${path}.count`, 'expected a whole number');
  return { unit, count };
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
    if (version >= 12 && vi.duration !== undefined) asset.video.duration = int(vi.duration, `${path}.video.duration`, 1);
  }
  if (a.audio !== undefined) {
    const au = obj(a.audio, `${path}.audio`);
    asset.audio = {
      sampleRate: int(au.sampleRate, `${path}.audio.sampleRate`, 1, 768000),
      channels: int(au.channels, `${path}.audio.channels`, 1, 64),
      codec: str(au.codec, `${path}.audio.codec`, 64),
    };
    if (version >= 12 && au.lead !== undefined) { const lead = int(au.lead, `${path}.audio.lead`, 0, MAX_LEAD); if (lead) asset.audio.lead = lead; }
    if (version >= 13 && au.wholeLoop === true) asset.audio.wholeLoop = true;
  }
  if (asset.kind !== 'audio' && !asset.video) fail(path, 'visual asset without picture information');
  if (asset.kind === 'audio' && !asset.audio) fail(path, 'audio asset without sound information');
  if (version >= 2 && a.loop !== undefined && bool(a.loop, `${path}.loop`)) {
    if (asset.kind === 'image' || asset.duration <= 0) fail(`${path}.loop`, 'only media with a duration can loop');
    asset.loop = true;
  }
  if (version >= 6) {
    if (a.origin !== undefined) asset.origin = str(a.origin, `${path}.origin`, 4096);
    if (a.unresolved !== undefined && bool(a.unresolved, `${path}.unresolved`)) asset.unresolved = true;
  }
  if (version >= 7) {
    if (a.original !== undefined) asset.original = str(a.original, `${path}.original`, 1024);
    if (a.effects !== undefined) {
      if (!asset.video) fail(`${path}.effects`, 'Media FX need media with a picture');
      const fx = chain(a.effects, `${path}.effects`, (x, q) => validateEffect(x, q, version));
      if (fx.length) asset.effects = fx;
    }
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
    ...(version >= 13 && k.px !== undefined ? { px: num(k.px, `${path}.px`, -1e7, 1e7) } : {}),
    ...(version >= 13 && k.py !== undefined ? { py: num(k.py, `${path}.py`, -1e7, 1e7) } : {}),
    ...(version >= 13 && k.smoothness !== undefined ? { smoothness: num(k.smoothness, `${path}.smoothness`, 0, 1) } : {}),
  };
}

/** Keyframes a motion lane may hold. */
export const MAX_MOTION_KEYS = 100_000;

function validateMotionKey(v: unknown, path: string, version: number): MotionKey {
  const k = obj(v, path);
  const key: MotionKey = {
    ...validateKeyBase(k, path, version),
    x: num(k.x, `${path}.x`, -1e4, 1e4),
    y: num(k.y, `${path}.y`, -1e4, 1e4),
    w: num(k.w, `${path}.w`, -1e4, 1e4),
    h: num(k.h, `${path}.h`, -1e4, 1e4),
    orientation: num(k.orientation, `${path}.orientation`, -1e6, 1e6),
    rotation: num(k.rotation, `${path}.rotation`, -1e6, 1e6),
    px: num(k.px, `${path}.px`, -1e4, 1e4),
    py: num(k.py, `${path}.py`, -1e4, 1e4),
  };
  if (k.smoothness !== undefined) key.smoothness = num(k.smoothness, `${path}.smoothness`, 0, 100);
  return key;
}

function validateHalo(v: unknown, path: string, version: number): Halo {
  const o = obj(v, path);
  const list = arr(o.keys, `${path}.keys`);
  if (list.length > MAX_MOTION_KEYS) fail(`${path}.keys`, 'too many keyframes');
  const keys = sortedKeys(list.map((x, i): HaloKey => {
    const q = `${path}.keys[${i}]`;
    const k = obj(x, q);
    const color = arr(k.color, `${q}.color`);
    if (color.length !== 4) fail(`${q}.color`, 'expected four values');
    return {
      ...validateKeyBase(k, q, version),
      x: num(k.x, `${q}.x`, -1e4, 1e4),
      y: num(k.y, `${q}.y`, -1e4, 1e4),
      sx: num(k.sx, `${q}.sx`, -1e4, 1e4),
      sy: num(k.sy, `${q}.sy`, -1e4, 1e4),
      rotation: num(k.rotation, `${q}.rotation`, -1e6, 1e6),
      color: color.map((c, j) => num(c, `${q}.color[${j}]`, 0, 1)) as Rgba,
      blur: num(k.blur, `${q}.blur`, 0, 1),
      intensity: num(k.intensity, `${q}.intensity`, 0, 1),
    };
  }), `${path}.keys`);
  return { on: bool(o.on, `${path}.on`), ...(version >= 13 && o.law !== undefined ? { law: oneOf(o.law, `${path}.law`, ['edge'] as const) } : {}), keys };
}

function validateMotion(v: unknown, path: string, version: number): TrackMotion {
  const o = obj(v, path);
  const list = arr(o.keys, `${path}.keys`);
  if (list.length > MAX_MOTION_KEYS) fail(`${path}.keys`, 'too many keyframes');
  const m: TrackMotion = { keys: sortedKeys(list.map((x, i) => validateMotionKey(x, `${path}.keys[${i}]`, version)), `${path}.keys`) };
  if (o.shadow !== undefined) m.shadow = validateHalo(o.shadow, `${path}.shadow`, version);
  if (o.glow !== undefined) m.glow = validateHalo(o.glow, `${path}.glow`, version);
  return m;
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
  const generator = isGeneratorKind(s.generator) && (s.generator !== 'test-pattern' || version >= 10) && ((s.generator !== 'noise-texture' && s.generator !== 'credit-roll') || version >= 13) ? s.generator : fail(`${path}.generator`, 'unknown generator');
  const raw = obj(s.params, `${path}.params`);
  const params = generator === 'text' ? { ...(version >= 13 ? sanitizeGeneratorParams('text', raw) : {}), ...validateTextStyle(raw, `${path}.params`) } : sanitizeGeneratorParams(generator, version < 13 && generator === 'test-pattern' ? { ...obj(raw, `${path}.params`), layout: 'first' } : raw);
  const out: GeneratedSource = { kind: 'generated', generator, params };
  if (s.anim !== undefined) {
    const anim = sanitizeGeneratorChannels(generator, validateChannels(s.anim, `${path}.anim`, version));
    if (anim) out.anim = anim;
  }
  if (version >= 11 && s.size !== undefined) {
    const z = arr(s.size, `${path}.size`);
    if (z.length !== 2) fail(`${path}.size`, 'expected a width and a height');
    out.size = [int(z[0], `${path}.size[0]`, GENERATED_SIZE[0], GENERATED_SIZE[1]), int(z[1], `${path}.size[1]`, GENERATED_SIZE[0], GENERATED_SIZE[1])];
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
      if (!(typeof value === 'number' || typeof value === 'boolean' || typeof value === 'string' || (Array.isArray(value) && value.length <= (version >= 12 ? 2048 : 16) && value.every((x) => typeof x === 'number')))) fail(`${path}.${name}[${i}].value`, 'expected a number, a list of numbers, true/false or text');
      // (Tables and gradient pictures have keyframes since format 16.)
      if (typeof value === 'string' && value.length > (version >= 16 ? MAX_LUT_TEXT : 1000)) fail(`${path}.${name}[${i}].value`, 'text too long');
      return { ...validateKeyBase(ko, `${path}.${name}[${i}]`, version), value, ...(version >= 13 && ko.handles !== undefined ? { handles: oneOf(ko.handles, `${path}.${name}[${i}].handles`, ['share'] as const) } : {}) };
    });
    out[name] = sortedKeys(keys, `${path}.${name}`);
  }
  return out;
}

function validateEffect(v: unknown, path: string, version: number): Effect {
  const f = obj(v, path);
  const kind = isEffectKind(f.kind) && version >= (EFFECT_SINCE[f.kind] ?? 0) ? f.kind : fail(`${path}.kind`, `expected one of ${(Object.keys(EFFECT_INFO) as EffectKind[]).filter((k) => version >= (EFFECT_SINCE[k] ?? 0)).join(', ')}`);
  let raw = obj(f.params, `${path}.params`);
  let rawAnim = f.anim;
  // Format 8 keeps vector parameters that animate per part as separate numbers (see SPLIT_PARAMS).
  if (version < 8 && SPLIT_PARAMS[kind]) {
    const up = splitVectorParams(kind, raw, rawAnim === undefined ? undefined : obj(rawAnim, `${path}.anim`));
    raw = up.params;
    rawAnim = up.anim;
  }
  // Before format 16 Color Grading's HSL curves were read by nothing: such a project keeps the picture it had.
  if (kind === 'color-grading' && version < 16) {
    const curves = new Set<string>(HSL_CURVES.map(([c]) => c));
    const without = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k]) => !curves.has(k)));
    raw = without(raw);
    if (rawAnim !== undefined) rawAnim = without(obj(rawAnim, `${path}.anim`));
  }
  const params = sanitizeEffectParams(kind, version < 3 ? upgradeParams(kind, raw) : raw);
  const fx = { id: id(f.id, `${path}.id`), kind, bypass: f.bypass === true, params } as Effect;
  let anim: Channels | undefined;
  if (version === 2 && f.keys !== undefined) {
    const keys = arr(f.keys, `${path}.keys`).map((k, i) => {
      const o = obj(k, `${path}.keys[${i}]`);
      return { ...validateKeyBase(o, `${path}.keys[${i}]`, version), params: obj(o.params, `${path}.keys[${i}].params`) };
    });
    anim = channelsFromKeys(kind, sortedKeys(keys, `${path}.keys`));
  } else if (version >= 3 && rawAnim !== undefined) {
    anim = sanitizeChannels(kind, validateChannels(rawAnim, `${path}.anim`, version));
  }
  if (anim && Object.keys(anim).length) fx.anim = anim;
  return fx;
}

/** A track's custom compositor (format 10). */
function validateCompositor(v: unknown, path: string, version: number): TrackCompositor {
  const f = obj(v, path);
  const kind = isCompositorKind(f.kind) ? f.kind : fail(`${path}.kind`, `expected one of ${COMPOSITOR_KINDS.join(', ')}`);
  const c: TrackCompositor = { id: id(f.id, `${path}.id`), kind, bypass: f.bypass === true, params: sanitizeCompositorParams(kind, obj(f.params, `${path}.params`)) };
  if (f.anim !== undefined) {
    const anim = sanitizeCompositorChannels(kind, validateChannels(f.anim, `${path}.anim`, version));
    if (anim) c.anim = anim;
  }
  return c;
}

/** The format version that introduced each audio effect. */
const AUDIO_FX_SINCE: Partial<Record<string, number>> = { eq: 5, distortion: 7, 'express-distortion': 7, 'pitch-shift-fx': 7, reverb: 10, 'smooth-enhance': 10, chorus: 10, vibrato: 10, 'express-delay': 10, 'express-chorus': 10, 'express-flange': 10, 'amplitude-modulation': 11, 'simple-delay': 11, 'parametric-eq': 11, 'gapper-snipper': 11, ...Object.fromEntries(AUDIO_KINDS_026.map((k) => [k, 12])), ...Object.fromEntries(AUDIO_KINDS_027.map((k) => [k, 13])) };

function validateAudioEffect(v: unknown, path: string, version: number, scope: 'track' | 'event' | 'master' = 'track'): AudioEffect {
  const f = obj(v, path);
  const allowed = (k: string) => version >= (AUDIO_FX_SINCE[k] ?? 0) && (scope === 'event' || (!EVENT_ONLY_AUDIO_FX.includes(k as AudioEffect['kind']) && (!isPitchFx(k) || (scope === 'track' && version >= 16))));
  const kind = isAudioEffectKind(f.kind) && allowed(f.kind) ? f.kind : fail(`${path}.kind`, `expected one of ${Object.keys(AUDIO_EFFECT_INFO).filter(allowed).join(', ')}`);
  const fx = { id: id(f.id, `${path}.id`), kind, bypass: f.bypass === true, params: sanitizeAudioEffectParams(kind, obj(f.params, `${path}.params`)) } as AudioEffect;
  // Before format 16 nothing read this Chorus's tempo switch: such a project keeps the sound it had, at the rate that is set.
  if (kind === 'chorus-2' && version < 16) (fx.params as Record<string, unknown>).sync = false;
  // Nor did this limiter's Adaptive release do anything that could be heard.
  const idle = kind === 'studio-limiter' && version < 16;
  if (idle) (fx.params as Record<string, unknown>).adaptive = 0;
  if (f.anim !== undefined) {
    const { adaptive, ...rest } = validateChannels(f.anim, `${path}.anim`, version);
    const anim = sanitizeAudioChannels(kind, idle || adaptive === undefined ? rest : { ...rest, adaptive });
    if (anim) fx.anim = anim;
  }
  return fx;
}

/** A Track FX or Output FX chain: at most 64 effects. */
function chain<T>(v: unknown, path: string, item: (x: unknown, p: string) => T): T[] {
  const list = arr(v, path);
  if (list.length > 64) fail(path, 'too many effects');
  return list.map((x, i) => item(x, `${path}[${i}]`));
}

function validateMarkers(v: unknown, version: number): Marker[] {
  const list = arr(v, 'markers');
  if (list.length > MAX_MARKERS) fail('markers', 'too many markers');
  const seen = new Set<string>();
  const out = list.map((x, i): Marker => {
    const m = obj(x, `markers[${i}]`);
    const mid = id(m.id, `markers[${i}].id`);
    if (seen.has(mid)) fail(`markers[${i}].id`, 'duplicate identifier');
    seen.add(mid);
    const length = version >= 13 && m.length !== undefined ? int(m.length, `markers[${i}].length`, 0) : 0;
    return { id: mid, time: int(m.time, `markers[${i}].time`, 0), name: str(m.name, `markers[${i}].name`, 500), ...(length ? { length } : {}) };
  });
  // Stable: markers at the same time keep their order.
  return out.sort((a, b) => a.time - b.time);
}

const FADE_CURVES: readonly FadeCurve[] = ['linear', 'fast', 'slow', 'smooth', 'sharp'];

function validateTransition(v: unknown, path: string, version: number): TransitionSpec {
  const o = obj(v, path);
  if (!isTransitionKind(o.kind) || (version < 13 && isKind027(o.kind))) fail(`${path}.kind`, 'unknown transition');
  const interp = oneOf(o.interp, `${path}.interp`, INTERPS);
  return sanitizeTransition(o.kind, interp, o.params === undefined ? {} : obj(o.params, `${path}.params`), version >= 13 ? o.progress : undefined);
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
  if (version >= 12 && pc.fit !== undefined && (out.ref || version >= 13)) out.fit = oneOf(pc.fit, `${path}.fit`, ['stretch'] as const);
  if (version >= 13 && pc.fill !== undefined && !bool(pc.fill, `${path}.fill`)) out.fill = false;
  if (version >= 9 && pc.mask !== undefined) out.mask = validatePanMask(pc.mask, `${path}.mask`, version);
  return out;
}

/** A mask path's or anchor's id: letters, digits, `_` and `-` (native ids are signed decimals). */
const maskIdent = (v: unknown, path: string) => {
  const s = str(v, path, 40);
  if (!/^[A-Za-z0-9_-]+$/.test(s)) fail(path, 'invalid identifier');
  return s;
};

const COORD = 1e7;

function validateMaskAnchor(v: unknown, path: string): MaskAnchor {
  const a = obj(v, path);
  const n = (k: string, lim = COORD) => num(a[k], `${path}.${k}`, -lim, lim);
  return { id: maskIdent(a.id, `${path}.id`), x: n('x'), y: n('y'), ix: n('ix'), iy: n('iy'), ox: n('ox'), oy: n('oy'), kind: oneOf(a.kind, `${path}.kind`, ANCHOR_KINDS) };
}

function validateMaskPath(v: unknown, path: string): MaskPath {
  const p = obj(v, path);
  const anchors = arr(p.anchors, `${path}.anchors`);
  if (anchors.length > MASK_BOUNDS.anchors) fail(`${path}.anchors`, 'too many anchors');
  const out: MaskPath = {
    id: maskIdent(p.id, `${path}.id`),
    closed: bool(p.closed, `${path}.closed`),
    mode: oneOf(p.mode, `${path}.mode`, MASK_MODES),
    opacity: num(p.opacity, `${path}.opacity`, 0, 1),
    feather: oneOf(p.feather, `${path}.feather`, MASK_FEATHERS),
    featherAmount: num(p.featherAmount, `${path}.featherAmount`, 0, MAX_FEATHER),
    antialias: bool(p.antialias, `${path}.antialias`),
    anchors: anchors.map((a, i) => validateMaskAnchor(a, `${path}.anchors[${i}]`)),
  };
  const seen = new Set<string>();
  for (const a of out.anchors) { if (seen.has(a.id)) fail(`${path}.anchors`, `duplicate anchor id ${a.id}`); seen.add(a.id); }
  return out;
}

/**
 * An editable mask (format 9): keys sorted with unique times, paths with
 * unique ids within a key and anchors with unique ids within a path (they are
 * what keys correspond by), bounded in count.
 */
function validatePanMask(v: unknown, path: string, version: number): PanMask {
  const m = obj(v, path);
  const list = arr(m.keys, `${path}.keys`);
  if (list.length > MASK_BOUNDS.keys) fail(`${path}.keys`, 'too many mask keyframes');
  const keys = sortedKeys(list.map((x, i): MaskKey => {
    const q = `${path}.keys[${i}]`;
    const k = obj(x, q);
    const paths = arr(k.paths, `${q}.paths`);
    if (paths.length > MASK_BOUNDS.paths) fail(`${q}.paths`, 'too many paths');
    const key: MaskKey = { ...validateKeyBase(k, q, version), paths: paths.map((p, j) => validateMaskPath(p, `${q}.paths[${j}]`)) };
    const seen = new Set<string>();
    for (const p of key.paths) { if (seen.has(p.id)) fail(`${q}.paths`, `duplicate path id ${p.id}`); seen.add(p.id); }
    return key;
  }), `${path}.keys`);
  const out: PanMask = { enabled: bool(m.enabled, `${path}.enabled`), applyToFx: bool(m.applyToFx, `${path}.applyToFx`), keys };
  if (anchorTotal(out) > MASK_BOUNDS.total) fail(path, 'too many anchors in all');
  return out;
}

interface Flags { crossfadeIn: boolean; crossfadeOut: boolean }

export { MAX_RATE, MIN_RATE } from './model.ts';
/** Native records: at most this many per owner, and this many base64 characters of data each. */
export const MAX_NATIVE_RECORDS = 256;
export const MAX_NATIVE_DATA = 96 * 1024;
/** Longest text parameter kept in a native record (Color Curves' settings run to a few kilobytes). */
export const MAX_NATIVE_TEXT = 16 * 1024;

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

function nativeData(v: unknown, path: string): string {
  const s = str(v, path, MAX_NATIVE_DATA);
  if (!BASE64.test(s)) fail(path, 'expected base64 data');
  return s;
}

function validateNativeRecord(v: unknown, path: string): NativeRecord {
  const o = obj(v, path);
  const r: NativeRecord = { kind: str(o.kind, `${path}.kind`, 32), plugin: str(o.plugin, `${path}.plugin`, 256), name: str(o.name, `${path}.name`, 256) };
  if (o.preset !== undefined) r.preset = str(o.preset, `${path}.preset`, 512);
  if (o.bypass !== undefined) r.bypass = bool(o.bypass, `${path}.bypass`);
  if (o.position !== undefined) r.position = int(o.position, `${path}.position`, 0, 4096);
  if (o.layout !== undefined) r.layout = str(o.layout, `${path}.layout`, 32);
  if (o.data !== undefined) r.data = nativeData(o.data, `${path}.data`);
  if (o.keys !== undefined) {
    const keys = arr(o.keys, `${path}.keys`);
    if (keys.length > 4096) fail(`${path}.keys`, 'too many keys');
    r.keys = keys.map((k, i) => {
      const ko = obj(k, `${path}.keys[${i}]`);
      return { time: int(ko.time, `${path}.keys[${i}].time`), curve: int(ko.curve, `${path}.keys[${i}].curve`, -1000, 1000), data: nativeData(ko.data, `${path}.keys[${i}].data`) };
    });
  }
  if (o.params !== undefined) {
    const po = obj(o.params, `${path}.params`);
    const names = Object.keys(po);
    if (names.length > 512) fail(`${path}.params`, 'too many parameters');
    const params: Record<string, number | string | number[]> = {};
    for (const n of names) {
      if (n.length > 128) fail(`${path}.params`, 'parameter name too long');
      const x = po[n];
      if (typeof x === 'number' && Number.isFinite(x)) params[n] = x;
      else if (typeof x === 'string' && x.length <= MAX_NATIVE_TEXT) params[n] = x;
      else if (Array.isArray(x) && x.length <= 64 && x.every((y) => typeof y === 'number' && Number.isFinite(y))) params[n] = x as number[];
      else fail(`${path}.params.${n}`, 'expected a number, text or a list of numbers');
    }
    r.params = params;
  }
  if (o.ofxKeys !== undefined) {
    const ko = obj(o.ofxKeys, `${path}.ofxKeys`);
    const names = Object.keys(ko);
    if (names.length > 512) fail(`${path}.ofxKeys`, 'too many parameters');
    let total = 0;
    const out: NonNullable<NativeRecord['ofxKeys']> = {};
    for (const n of names) {
      if (n.length > 128) fail(`${path}.ofxKeys`, 'parameter name too long');
      const list = arr(ko[n], `${path}.ofxKeys.${n}`);
      total += list.length;
      if (total > MAX_OFX_KEYS) fail(`${path}.ofxKeys`, 'too many keyframes');
      out[n] = list.map((k, i) => {
        const q = `${path}.ofxKeys.${n}[${i}]`;
        const kk = obj(k, q);
        const value = arr(kk.value, `${q}.value`);
        if (value.length > MAX_OFX_NUMBERS) fail(`${q}.value`, 'too many numbers');
        const key: NonNullable<NativeRecord['ofxKeys']>[string][number] = { time: int(kk.time, `${q}.time`), frame: num(kk.frame, `${q}.frame`, -1e9, 1e9), interp: int(kk.interp, `${q}.interp`, -1000, 1000), value: value.map((x, j) => num(x, `${q}.value[${j}]`, -1e12, 1e12)) };
        if (kk.text !== undefined) key.text = str(kk.text, `${q}.text`, MAX_NATIVE_TEXT);
        return key;
      });
    }
    r.ofxKeys = out;
  }
  if (o.ofxRaw !== undefined) {
    const ro = obj(o.ofxRaw, `${path}.ofxRaw`);
    const names = Object.keys(ro);
    if (names.length > 64) fail(`${path}.ofxRaw`, 'too many parameters');
    r.ofxRaw = Object.fromEntries(names.map((n) => (n.length > 128 ? fail(`${path}.ofxRaw`, 'parameter name too long') : [n, nativeData(ro[n], `${path}.ofxRaw.${n}`)])));
  }
  if (o.rate !== undefined) {
    const rr = arr(o.rate, `${path}.rate`);
    if (rr.length !== 2) fail(`${path}.rate`, 'expected two numbers');
    r.rate = [int(rr[0], `${path}.rate[0]`, 1, 1e9), int(rr[1], `${path}.rate[1]`, 1, 1e9)];
  }
  if (o.beforePanCrop !== undefined && bool(o.beforePanCrop, `${path}.beforePanCrop`)) r.beforePanCrop = true;
  if (o.afterComposite !== undefined && bool(o.afterComposite, `${path}.afterComposite`)) r.afterComposite = true;
  if (o.instance !== undefined) r.instance = int(o.instance, `${path}.instance`, -0x80000000, 0xffffffff);
  if (o.mapped !== undefined) r.mapped = id(o.mapped, `${path}.mapped`);
  if (o.recovered !== undefined && bool(o.recovered, `${path}.recovered`)) r.recovered = true;
  if (o.read !== undefined) r.read = oneOf(o.read, `${path}.read`, ['inferred', 'partial', 'unread'] as const);
  if (o.cut !== undefined && bool(o.cut, `${path}.cut`)) r.cut = true;
  return r;
}

/** Bounds on kept native report data and masks (0.2.2). */
export const MAX_FINDINGS = 1000;
export const MAX_FINDING_PLACES = 16;
const FINDING_STATUSES = ['verified', 'implemented', 'partial', 'inferred', 'preserved', 'unsupported', 'unreadable'] as const;

function validateOriginal(v: unknown, path: string): OriginalImport {
  const o = obj(v, path);
  const c = obj(o.counts, `${path}.counts`);
  const out: OriginalImport = {
    schema: int(o.schema, `${path}.schema`, 1, 1000),
    app: str(o.app, `${path}.app`, 100),
    counts: { tracks: int(c.tracks, `${path}.counts.tracks`, 0), events: int(c.events, `${path}.counts.events`, 0), skipped: int(c.skipped, `${path}.counts.skipped`, 0), media: int(c.media, `${path}.counts.media`, 0) },
    findings: [],
  };
  if (o.fingerprint !== undefined) {
    const f = obj(o.fingerprint, `${path}.fingerprint`);
    const hash = str(f.fnv1a, `${path}.fingerprint.fnv1a`, 8);
    if (!/^[0-9a-f]{8}$/.test(hash)) fail(`${path}.fingerprint.fnv1a`, 'expected 8 hex digits');
    out.fingerprint = { size: int(f.size, `${path}.fingerprint.size`, 0), fnv1a: hash };
  }
  if (o.summary !== undefined) {
    const m = obj(o.summary, `${path}.summary`);
    const n = (k: string) => int(m[k], `${path}.summary.${k}`, 0);
    out.summary = { processed: n('processed'), inferred: n('inferred'), partial: n('partial'), kept: n('kept'), unreadable: n('unreadable') };
  }
  const list = arr(o.findings, `${path}.findings`);
  if (list.length > MAX_FINDINGS) fail(`${path}.findings`, 'too many findings');
  out.findings = list.map((x, i) => {
    const q = `${path}.findings[${i}]`;
    const f = obj(x, q);
    const finding: OriginalFinding = { code: str(f.code, `${q}.code`, 64), status: oneOf(f.status, `${q}.status`, FINDING_STATUSES), area: str(f.area, `${q}.area`, 32), title: str(f.title, `${q}.title`, 600), count: int(f.count, `${q}.count`, 0) };
    if (f.native !== undefined) finding.native = str(f.native, `${q}.native`, 600);
    if (f.places !== undefined) {
      const pl = arr(f.places, `${q}.places`);
      if (pl.length > MAX_FINDING_PLACES) fail(`${q}.places`, 'too many places');
      finding.places = pl.map((y, j) => {
        const pp = obj(y, `${q}.places[${j}]`);
        const place: NonNullable<OriginalFinding['places']>[number] = {};
        if (pp.track !== undefined) place.track = id(pp.track, `${q}.places[${j}].track`);
        if (pp.event !== undefined) place.event = id(pp.event, `${q}.places[${j}].event`);
        if (pp.time !== undefined) place.time = int(pp.time, `${q}.places[${j}].time`, 0);
        return place;
      });
    }
    return finding;
  });
  return out;
}

/**
 * A native 64-bit integer kept as decimal text (format 9). Format 8 stored a
 * number (exact up to 2^53, as the reader gave it), which becomes its text.
 */
function nativeInt(v: unknown, path: string, version: number): string {
  if (version < 9) {
    const n = num(v, path, -9.3e18, 9.3e18);
    if (!Number.isInteger(n)) fail(path, 'expected a whole number');
    return BigInt(n).toString();
  }
  const s = str(v, path, 21);
  if (!/^-?\d{1,19}$/.test(s)) fail(path, 'expected a 64-bit integer as decimal text');
  const b = BigInt(s);
  if (b > 0x7fffffffffffffffn || b < -0x8000000000000000n) fail(path, 'expected a 64-bit integer');
  return b.toString();
}

function validateMask(v: unknown, path: string, version: number): NativeMask {
  const o = obj(v, path);
  const keys = arr(o.keys, `${path}.keys`);
  if (keys.length > MASK_LIMITS.keys) fail(`${path}.keys`, 'too many mask keyframes');
  const n = (x: unknown, q: string) => num(x, q, -1e12, 1e12);
  const out: NativeMask = {
    enabled: bool(o.enabled, `${path}.enabled`),
    applyToFx: bool(o.applyToFx, `${path}.applyToFx`),
    keys: keys.map((k, i) => {
      const q = `${path}.keys[${i}]`;
      const ko = obj(k, q);
      const paths = arr(ko.paths, `${q}.paths`);
      if (paths.length > MASK_LIMITS.paths) fail(`${q}.paths`, 'too many paths');
      return {
        time: nativeInt(ko.time, `${q}.time`, version), curve: int(ko.curve, `${q}.curve`, 0, 0xffffffff),
        paths: paths.map((pv, j) => {
          const r = `${q}.paths[${j}]`;
          const po = obj(pv, r);
          const anchors = arr(po.anchors, `${r}.anchors`);
          if (anchors.length > MASK_LIMITS.anchors) fail(`${r}.anchors`, 'too many anchors');
          return {
            id: nativeInt(po.id, `${r}.id`, version), closed: bool(po.closed, `${r}.closed`), antialias: bool(po.antialias, `${r}.antialias`),
            mode: int(po.mode, `${r}.mode`, -0x80000000, 0x7fffffff), opacity: n(po.opacity, `${r}.opacity`), feather: int(po.feather, `${r}.feather`, -0x80000000, 0x7fffffff),
            featherAmount: n(po.featherAmount, `${r}.featherAmount`), flags: int(po.flags, `${r}.flags`, 0, 0xffffffff),
            anchors: anchors.map((av, m) => {
              const a = obj(av, `${r}.anchors[${m}]`);
              const at = (k: string) => n(a[k], `${r}.anchors[${m}].${k}`);
              return { id: nativeInt(a.id, `${r}.anchors[${m}].id`, version), x: at('x'), y: at('y'), inX: at('inX'), inY: at('inY'), outX: at('outX'), outY: at('outY'), kind: int(a.kind, `${r}.anchors[${m}].kind`, -0x80000000, 0x7fffffff) };
            }),
          };
        }),
      };
    }),
  };
  if (o.raw !== undefined) {
    const raw = str(o.raw, `${path}.raw`, Math.ceil((MASK_LIMITS.raw * 4) / 3) + 4);
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(raw)) fail(`${path}.raw`, 'expected base64');
    out.raw = raw;
  }
  if (version >= 9) {
    if (o.truncated !== undefined && bool(o.truncated, `${path}.truncated`)) out.truncated = true;
    if (o.mapped !== undefined) out.mapped = oneOf(o.mapped, `${path}.mapped`, ['import', 'recovered'] as const);
    if (o.base !== undefined) out.base = int(o.base, `${path}.base`);
    if (o.mappedNotes !== undefined) {
      const notes = arr(o.mappedNotes, `${path}.mappedNotes`);
      if (notes.length > 16) fail(`${path}.mappedNotes`, 'too many notes');
      out.mappedNotes = notes.map((x, i) => str(x, `${path}.mappedNotes[${i}]`, 64));
    }
  }
  return out;
}

function nativeRecords(v: unknown, path: string): NativeRecord[] {
  const list = arr(v, path);
  if (list.length > MAX_NATIVE_RECORDS) fail(path, 'too many native records');
  return list.map((x, i) => validateNativeRecord(x, `${path}[${i}]`));
}

function nativeNotes(v: unknown, path: string): string[] {
  const list = arr(v, path);
  if (list.length > 64) fail(path, 'too many notes');
  return list.map((x, i) => str(x, `${path}[${i}]`, 200));
}

/** A native envelope keeps at most this many points. */
export const MAX_NATIVE_POINTS = 20_000;

function validateNativeEnvelope(v: unknown, path: string, version: number): NativeEnvelope {
  const o = obj(v, path);
  const points = arr(o.points, `${path}.points`);
  if (points.length > MAX_NATIVE_POINTS) fail(`${path}.points`, 'too many points');
  const out: NativeEnvelope = {
    kind: int(o.kind, `${path}.kind`, -0x80000000, 0x7fffffff),
    points: points.map((p, i): [string, number, number] => {
      const q = `${path}.points[${i}]`;
      const t = arr(p, q);
      if (t.length !== 3) fail(q, 'expected a time, a value and a curve');
      return [nativeInt(t[0], `${q}[0]`, version), num(t[1], `${q}[1]`, -1e12, 1e12), int(t[2], `${q}[2]`, -0x80000000, 0x7fffffff)];
    }),
  };
  if (o.mapped !== undefined) out.mapped = str(o.mapped, `${path}.mapped`, 64);
  if (o.cut !== undefined && bool(o.cut, `${path}.cut`)) out.cut = true;
  return out;
}

function validateNativeEvent(v: unknown, path: string, version: number): NativeEventInfo {
  const o = obj(v, path);
  const out: NativeEventInfo = { id: str(o.id, `${path}.id`, 32) };
  if (o.name !== undefined) out.name = str(o.name, `${path}.name`, 1024);
  if (o.takes !== undefined) {
    const takes = arr(o.takes, `${path}.takes`);
    if (takes.length > 64) fail(`${path}.takes`, 'too many takes');
    out.takes = takes.map((t, i) => {
      const to = obj(t, `${path}.takes[${i}]`);
      const take: { path: string; offset: number; name?: string } = { path: str(to.path, `${path}.takes[${i}].path`, 4096), offset: int(to.offset, `${path}.takes[${i}].offset`) };
      if (to.name !== undefined) take.name = str(to.name, `${path}.takes[${i}].name`, 1024);
      return take;
    });
  }
  if (o.activeTake !== undefined) out.activeTake = int(o.activeTake, `${path}.activeTake`, -1, 64);
  if (o.records !== undefined) out.records = nativeRecords(o.records, `${path}.records`);
  if (o.notes !== undefined) out.notes = nativeNotes(o.notes, `${path}.notes`);
  if (o.mask !== undefined) out.mask = validateMask(o.mask, `${path}.mask`, version);
  if (version >= 12) {
    if (o.take !== undefined) {
      const t = obj(o.take, `${path}.take`);
      out.take = { offset: nativeInt(t.offset, `${path}.take.offset`, version), start: int(t.start, `${path}.take.start`) };
      if (t.rate !== undefined) out.take.rate = num(t.rate, `${path}.take.rate`, 1e-6, 1e6);
    }
    if (o.envelopes !== undefined) {
      const list = arr(o.envelopes, `${path}.envelopes`);
      if (list.length > 64) fail(`${path}.envelopes`, 'too many envelopes');
      out.envelopes = list.map((x, i) => validateNativeEnvelope(x, `${path}.envelopes[${i}]`, version));
    }
  }
  if (version >= 16) {
    const word = (x: unknown, q: string) => int(x, q, 0, 0xffffffff);
    if (o.flags !== undefined) out.flags = word(o.flags, `${path}.flags`);
    if (o.sound !== undefined) {
      const s = obj(o.sound, `${path}.sound`);
      out.sound = { method: word(s.method, `${path}.sound.method`), flags: word(s.flags, `${path}.sound.flags`), ...(s.lock !== undefined ? { lock: word(s.lock, `${path}.sound.lock`) } : {}) };
      if (s.rest !== undefined) { out.sound.rest = str(s.rest, `${path}.sound.rest`, 512); if (!/^([0-9a-f]{2})*$/.test(out.sound.rest)) fail(`${path}.sound.rest`, 'expected bytes in hex'); }
    }
    if (o.picture !== undefined) {
      const s = obj(o.picture, `${path}.picture`);
      out.picture = { flags: word(s.flags, `${path}.picture.flags`), ...(s.undersample !== undefined ? { undersample: num(s.undersample, `${path}.picture.undersample`, 0, 1) } : {}) };
    }
  }
  return out;
}

function validateNativeProject(v: unknown): NativeProjectInfo {
  const o = obj(v, 'native');
  const out: NativeProjectInfo = { format: oneOf(o.format, 'native.format', ['veg'] as const), file: str(o.file, 'native.file', 1024), version: int(o.version, 'native.version', 0, 0xffffffff), label: str(o.label, 'native.label', 200) };
  if (o.records !== undefined) out.records = nativeRecords(o.records, 'native.records');
  if (o.notes !== undefined) out.notes = nativeNotes(o.notes, 'native.notes');
  if (o.original !== undefined) out.original = validateOriginal(o.original, 'native.original');
  return out;
}

/** A subclip's identity and range as an event or take keeps it. */
function clipOf(v: unknown, path: string): ClipRef {
  const o = obj(v, path);
  return { id: id(o.id, `${path}.id`), start: int(o.start, `${path}.start`, 0), length: int(o.length, `${path}.length`, 1) };
}

/** Project Media's subclips (format 16): each in an entry that is there, within bounds, with an id of its own. */
function validateSubclips(v: unknown, assets: Record<string, Asset>): Subclip[] {
  const list = arr(v, 'subclips');
  if (list.length > MAX_SUBCLIPS) fail('subclips', 'too many subclips');
  const seen = new Set<string>();
  return list.map((x, i) => {
    const path = `subclips[${i}]`;
    const o = obj(x, path);
    const s: Subclip = { id: id(o.id, `${path}.id`), name: str(o.name, `${path}.name`, 200), assetId: id(o.assetId, `${path}.assetId`), start: int(o.start, `${path}.start`, 0), length: int(o.length, `${path}.length`, 1) };
    if (seen.has(s.id)) fail(`${path}.id`, 'a subclip with this id is there already');
    seen.add(s.id);
    if (!assets[s.assetId]) fail(`${path}.assetId`, 'the media entry is not in the project');
    if (assets[s.assetId].kind === 'image') fail(`${path}.assetId`, 'a still picture has no subclips');
    if (o.reverse !== undefined && bool(o.reverse, `${path}.reverse`)) s.reverse = true;
    if (o.stream !== undefined) s.stream = oneOf(o.stream, `${path}.stream`, ['video', 'audio'] as const);
    if (o.native !== undefined) s.native = { path: str(obj(o.native, `${path}.native`).path, `${path}.native.path`, 4096) };
    return s;
  });
}

function validateEvent(v: unknown, path: string, type: Track['type'], assets: Record<string, Asset>, settings: ProjectSettings, version: number, flags: Map<Id, Flags>): TimelineEvent {
  const e = obj(v, path);
  const base: Omit<VideoEvent, 'type' | 'source' | 'panCrop' | 'effects' | 'opacity'> = {
    id: id(e.id, `${path}.id`),
    start: int(e.start, `${path}.start`, 0),
    length: int(e.length, `${path}.length`, 1),
    offset: int(e.offset, `${path}.offset`),
    groupId: e.groupId === null ? null : id(e.groupId, `${path}.groupId`),
  };
  if (version >= 5 && e.continues !== undefined && bool(e.continues, `${path}.continues`)) base.continues = true;
  if (version >= 14 && e.subclip !== undefined && bool(e.subclip, `${path}.subclip`)) base.subclip = true;
  if (version >= 16) {
    if (e.clip !== undefined) base.clip = clipOf(e.clip, `${path}.clip`);
    if (e.loop !== undefined) base.loop = bool(e.loop, `${path}.loop`);
    if (e.mute !== undefined && bool(e.mute, `${path}.mute`)) base.mute = true;
    if (e.locked !== undefined && bool(e.locked, `${path}.locked`)) base.locked = true;
  }
  if (version >= 6) {
    const rate = e.rate === undefined ? 1 : num(e.rate, `${path}.rate`, MIN_RATE, MAX_RATE);
    const reverse = e.reverse !== undefined && bool(e.reverse, `${path}.reverse`);
    // Format 6 kept the source clock only with a rate or reverse; format 7 keeps it on its own too.
    if (rate !== 1 || reverse || (version >= 7 && e.sourceStart !== undefined)) base.sourceStart = int(e.sourceStart, `${path}.sourceStart`);
    if (rate !== 1) base.rate = rate;
    if (reverse) base.reverse = true;
    if (e.native !== undefined) base.native = validateNativeEvent(e.native, `${path}.native`, version);
  }
  if (version >= 13 && e.takes !== undefined) {
    const list = arr(e.takes, `${path}.takes`);
    if (list.length > MAX_TAKES) fail(`${path}.takes`, 'too many takes');
    const takes = list.map((x, i): Take => {
      const t = obj(x, `${path}.takes[${i}]`);
      const assetId = id(t.assetId, `${path}.takes[${i}].assetId`);
      if (!assets[assetId]) fail(`${path}.takes[${i}].assetId`, 'unknown media');
      return { assetId, start: int(t.start, `${path}.takes[${i}].start`), ...(t.name !== undefined ? { name: str(t.name, `${path}.takes[${i}].name`, 200) } : {}), ...(version >= 14 && t.subclip !== undefined && bool(t.subclip, `${path}.takes[${i}].subclip`) ? { subclip: true as const } : {}), ...(version >= 16 && t.clip !== undefined ? { clip: clipOf(t.clip, `${path}.takes[${i}].clip`) } : {}), ...(version >= 16 && t.reverse !== undefined ? { reverse: bool(t.reverse, `${path}.takes[${i}].reverse`) } : {}) };
    });
    if (takes.length) base.takes = takes;
  }
  // Fades of split-chain members may reach past their own event (version 5); before, they were limited to it.
  const fadeLength = (x: unknown, q: string) => (version >= 5 ? int(x, q, 0) : Math.min(base.length, int(x, q, 0)));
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
    const pitch = version >= 2 ? int(e.pitch, `${path}.pitch`, version >= 16 ? -3600 : -2400, version >= 16 ? 3600 : 2400) : 0;
    const audio: AudioEvent = { ...base, type: 'audio', source, gain: num(e.gain, `${path}.gain`, 0, 16), pitch };
    if (version >= 4) {
      for (const key of ['fadeIn', 'fadeOut'] as const) {
        if (e[key] === undefined) continue;
        const len = fadeLength(e[key], `${path}.${key}`);
        if (len) audio[key] = len;
      }
      for (const key of ['fadeInCurve', 'fadeOutCurve'] as const) if (e[key] !== undefined) audio[key] = oneOf(e[key], `${path}.${key}`, FADE_CURVES);
    }
    if (version >= 6 && e.channels !== undefined) audio.channels = oneOf(e.channels, `${path}.channels`, ['left', 'right', 'combine', 'swap'] as const);
    if (version >= 7 && e.preservePitch !== undefined && !bool(e.preservePitch, `${path}.preservePitch`)) audio.preservePitch = false;
    if (version >= 16 && e.normalize !== undefined) audio.normalize = num(e.normalize, `${path}.normalize`, 0, MAX_NORMALIZE);
    if (version >= 16 && e.invertPhase !== undefined && bool(e.invertPhase, `${path}.invertPhase`)) audio.invertPhase = true;
    if (version >= 16 && e.stretch !== undefined) {
      const s = obj(e.stretch, `${path}.stretch`);
      const at = `${path}.stretch`;
      const got = cleanStretch({
        ...(s.method !== undefined ? { method: oneOf(s.method, `${at}.method`, STRETCH_METHODS.map((m) => m.value)) } : {}),
        ...(s.mode !== undefined ? { mode: oneOf(s.mode, `${at}.mode`, STRETCH_MODES_026.map((m) => m[0])) } : {}),
        ...(s.keepFormants !== undefined && bool(s.keepFormants, `${at}.keepFormants`) ? { keepFormants: true as const } : {}),
        ...(s.formantShift !== undefined ? { formantShift: int(s.formantShift, `${at}.formantShift`, -MAX_FORMANT_SHIFT, MAX_FORMANT_SHIFT) } : {}),
      });
      if (got) audio.stretch = got;
    }
    if (version >= 7 && e.effects !== undefined) {
      const fx = chain(e.effects, `${path}.effects`, (x, q) => validateAudioEffect(x, q, version, 'event'));
      if (fx.length) audio.effects = fx;
    }
    return withClock(audio);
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
    if (e.transition !== undefined) out.transition = validateTransition(e.transition, `${path}.transition`, version);
    if (e.transitionOut !== undefined) out.transitionOut = validateTransition(e.transitionOut, `${path}.transitionOut`, version);
    for (const key of ['fadeIn', 'fadeOut'] as const) {
      if (e[key] === undefined) continue;
      const len = fadeLength(e[key], `${path}.${key}`);
      if (len) out[key] = len;
    }
  }
  if (version >= 12) {
    if (e.resample !== undefined) out.resample = oneOf(e.resample, `${path}.resample`, resampleModes(version));
    if (version >= 16) {
      if (e.undersample !== undefined) { const u = num(e.undersample, `${path}.undersample`, 0, 1); if (u > 0 && u < 1) out.undersample = u; }
      if (e.reduceInterlace !== undefined && bool(e.reduceInterlace, `${path}.reduceInterlace`)) out.reduceInterlace = true;
    }
    if (e.velocity !== undefined) {
      const list = arr(e.velocity, `${path}.velocity`);
      if (list.length > MAX_VELOCITY_POINTS) fail(`${path}.velocity`, 'too many points');
      if (out.sourceStart === undefined) fail(`${path}.sourceStart`, 'expected with a velocity envelope');
      out.velocity = sortedKeys(list.map((x, i) => {
        const q = `${path}.velocity[${i}]`;
        const k = obj(x, q);
        return { ...validateKeyBase(k, q, version), value: num(k.value, `${q}.value`, VELOCITY_RANGE[0], VELOCITY_RANGE[1]) };
      }), `${path}.velocity`);
    }
  }
  return withClock(out);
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
  const settings = validateSettings(p.settings, version);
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
    const track: Track = {
      id: unique(id(o.id, `${path}.id`), `${path}.id`),
      type,
      name: str(o.name, `${path}.name`, 200),
      mute: bool(o.mute, `${path}.mute`),
      solo: bool(o.solo, `${path}.solo`),
      volume: num(o.volume, `${path}.volume`, 0, 16),
      events,
    };
    if (version >= 4) {
      if (type === 'video') {
        // Difference Squared is a format 5 mode: an older file holding it was not written by SandBox.
        const mode = (x: unknown, q: string) => (isCompositeMode(x) && (version >= 5 || !V5_COMPOSITE_MODES.includes(x)) ? x : fail(q, 'unknown compositing mode'));
        if (o.compositeMode !== undefined) {
          const m = mode(o.compositeMode, `${path}.compositeMode`);
          if (m !== 'source-alpha') track.compositeMode = m;
        }
        if (o.parentMode !== undefined) {
          const m = mode(o.parentMode, `${path}.parentMode`);
          if (m !== 'source-alpha') track.parentMode = m;
        }
        if (o.compositeDepth !== undefined) {
          const d = int(o.compositeDepth, `${path}.compositeDepth`, 0, MAX_COMPOSITE_DEPTH);
          if (d) track.compositeDepth = d;
        }
        if (o.videoEffects !== undefined) {
          const fx = chain(o.videoEffects, `${path}.videoEffects`, (x, q) => validateEffect(x, q, version));
          if (fx.length) track.videoEffects = fx;
        }
        if (version >= 13 && o.postEffects !== undefined) {
          const fx = chain(o.postEffects, `${path}.postEffects`, (x, q) => validateEffect(x, q, version));
          if (fx.length) track.postEffects = fx;
        }
        if (o.compositor !== undefined) {
          if (version < 10) fail(`${path}.compositor`, 'custom compositors need format 10');
          track.compositor = validateCompositor(o.compositor, `${path}.compositor`, version);
        }
      } else if (o.audioEffects !== undefined) {
        const fx = chain(o.audioEffects, `${path}.audioEffects`, (x, q) => validateAudioEffect(x, q, version));
        if (fx.length) track.audioEffects = fx;
      }
    }
    if (version >= 8 && type === 'video') {
      if (o.motion !== undefined) track.motion = validateMotion(o.motion, `${path}.motion`, version);
      if (o.parentMotion !== undefined) track.parentMotion = validateMotion(o.parentMotion, `${path}.parentMotion`, version);
    }
    if (version >= 8) {
      if (type === 'audio') {
        if (o.pan !== undefined) { const v = num(o.pan, `${path}.pan`, -1, 1); if (v) track.pan = v; }
        if (o.panType !== undefined) { const v = oneOf(o.panType, `${path}.panType`, PAN_MODES); if (v !== 'balance-0') track.panType = v; }
        if (o.invertPhase !== undefined && bool(o.invertPhase, `${path}.invertPhase`)) track.invertPhase = true;
      }
      if (o.envelopes !== undefined) {
        const list = arr(o.envelopes, `${path}.envelopes`);
        const kinds = envelopeKindsFor(type);
        const envs = list.map((x, j) => validateEnvelope(x, `${path}.envelopes[${j}]`, kinds, version));
        if (new Set(envs.map((e) => e.kind)).size !== envs.length) fail(`${path}.envelopes`, 'two envelopes of one kind');
        if (envs.length) track.envelopes = envs;
      }
      if (o.color !== undefined) { const c = str(o.color, `${path}.color`, 7); if (!/^#[0-9a-f]{6}$/i.test(c)) fail(`${path}.color`, 'expected #rrggbb'); track.color = c.toLowerCase(); }
      if (o.groupId !== undefined) track.groupId = id(o.groupId, `${path}.groupId`);
    }
    if (version >= 6 && o.native !== undefined) {
      const n = obj(o.native, `${path}.native`);
      const native: NonNullable<Track['native']> = {};
      if (n.records !== undefined) native.records = nativeRecords(n.records, `${path}.native.records`);
      if (n.notes !== undefined) native.notes = nativeNotes(n.notes, `${path}.native.notes`);
      track.native = native;
    }
    return track;
  });
  const project: Project = { settings, assets, tracks: normalizeCompositing(tracks) };
  if (version >= 4) {
    if (p.outputEffects !== undefined) {
      const fx = chain(p.outputEffects, 'outputEffects', (x, q) => validateEffect(x, q, version));
      if (fx.length) project.outputEffects = fx;
    }
    if (p.markers !== undefined) {
      const markers = validateMarkers(p.markers, version);
      if (markers.length) project.markers = markers;
    }
  }
  if (version >= 6 && p.native !== undefined) project.native = validateNativeProject(p.native);
  if (version >= 10 && p.master !== undefined) {
    const m = validateMaster(p.master, version);
    if (Object.keys(m).length) project.master = m;
  }
  if (version >= 16 && p.subclips !== undefined) {
    const list = validateSubclips(p.subclips, project.assets);
    if (list.length) project.subclips = list;
  }
  if (version >= 8 && p.trackGroups !== undefined) {
    const groups = arr(p.trackGroups, 'trackGroups');
    if (groups.length > MAX_TRACK_GROUPS) fail('trackGroups', 'too many groups');
    const ids = new Set<string>();
    const list = groups.map((g, i) => {
      const o = obj(g, `trackGroups[${i}]`);
      const gid = id(o.id, `trackGroups[${i}].id`);
      if (ids.has(gid)) fail(`trackGroups[${i}].id`, 'duplicate identifier');
      ids.add(gid);
      const group: TrackGroup = { id: gid, name: str(o.name, `trackGroups[${i}].name`, 200) };
      if (o.collapsed !== undefined && bool(o.collapsed, `trackGroups[${i}].collapsed`)) group.collapsed = true;
      return group;
    });
    if (list.length) project.trackGroups = list;
  }
  // A track's group must exist (unknown references are refused, unused groups dropped).
  if (version >= 8) {
    project.tracks.forEach((t, i) => { if (t.groupId && !project.trackGroups?.some((g) => g.id === t.groupId)) fail(`tracks[${i}].groupId`, 'refers to an unknown track group'); });
    if (project.trackGroups) {
      const used = project.trackGroups.filter((g) => project.tracks.some((t) => t.groupId === g.id));
      if (used.length) project.trackGroups = used; else delete project.trackGroups;
    }
  }
  return project;
}

/** The Master Bus (format 10): every field optional; neutral values are not stored. */
function validateMaster(v: unknown, version: number): MasterBus {
  const o = obj(v, 'master');
  const out: MasterBus = {};
  if (o.gain !== undefined) {
    const g = arr(o.gain, 'master.gain');
    if (g.length !== 2) fail('master.gain', 'expected two gains (left, right)');
    const gain: [number, number] = [num(g[0], 'master.gain[0]', 0, MASTER_MAX_GAIN), num(g[1], 'master.gain[1]', 0, MASTER_MAX_GAIN)];
    if (gain[0] !== 1 || gain[1] !== 1) out.gain = gain;
  }
  if (o.mute !== undefined && bool(o.mute, 'master.mute')) out.mute = true;
  if (o.effects !== undefined) {
    const fx = chain(o.effects, 'master.effects', (x, q) => validateAudioEffect(x, q, version, 'master'));
    if (fx.length) out.effects = fx;
  }
  if (o.bypassFx !== undefined && bool(o.bypassFx, 'master.bypassFx')) out.bypassFx = true;
  if (o.fader !== undefined && oneOf(o.fader, 'master.fader', ['pre', 'post'] as const) === 'pre') out.fader = 'pre';
  if (o.volume !== undefined) out.volume = validateEnvelope(o.volume, 'master.volume', ['volume'], version);
  return out;
}

/** Track groups a project may hold. */
export const MAX_TRACK_GROUPS = 1000;
/** Points an envelope may hold. */
export const MAX_ENVELOPE_POINTS = 100_000;

function validateEnvelope(v: unknown, path: string, kinds: readonly EnvelopeKind[], version: number): TrackEnvelope {
  const o = obj(v, path);
  const kind = oneOf(o.kind, `${path}.kind`, kinds);
  const list = arr(o.points, `${path}.points`);
  if (list.length > MAX_ENVELOPE_POINTS) fail(`${path}.points`, 'too many points');
  const info = ENVELOPE_INFO[kind];
  const points = sortedKeys(list.map((x, i) => {
    const k = obj(x, `${path}.points[${i}]`);
    const base = validateKeyBase(k, `${path}.points[${i}]`, version);
    const value = num(k.value, `${path}.points[${i}].value`, info.min, info.max);
    return { ...base, interp: info.discrete ? 'hold' as const : base.interp, value: info.discrete ? (value >= 0.5 ? 1 : 0) : value };
  }), `${path}.points`);
  const env: TrackEnvelope = { kind, points };
  if (o.hidden !== undefined && bool(o.hidden, `${path}.hidden`)) env.hidden = true;
  return env;
}

/**
 * Stored Default Track Properties (application preferences, 0.2.2),
 * validated like a project's tracks; anything invalid is dropped, never
 * applied. Effects carry SandBox's current format.
 */
export function validateTrackDefaults(v: unknown): TrackDefaults {
  const out: TrackDefaults = {};
  if (!v || typeof v !== 'object') return out;
  const o = v as Record<string, unknown>;
  const attempt = <T>(f: () => T): T | undefined => { try { return f(); } catch { return undefined; } };
  if (o.audio && typeof o.audio === 'object') {
    const a = o.audio as Record<string, unknown>;
    const audio: NonNullable<TrackDefaults['audio']> = {};
    const vol = attempt(() => num(a.volume, 'volume', 0, 16));
    if (a.volume !== undefined && vol !== undefined) audio.volume = vol;
    const pt = attempt(() => oneOf(a.panType, 'panType', PAN_MODES));
    if (a.panType !== undefined && pt) audio.panType = pt;
    const fx = attempt(() => chain(a.audioEffects, 'audioEffects', (x, q) => validateAudioEffect(x, q, FORMAT_VERSION)));
    if (a.audioEffects !== undefined && fx?.length) audio.audioEffects = fx;
    if (Object.keys(audio).length) out.audio = audio;
  }
  if (o.video && typeof o.video === 'object') {
    const d = o.video as Record<string, unknown>;
    const video: NonNullable<TrackDefaults['video']> = {};
    if (d.compositeMode !== undefined && isCompositeMode(d.compositeMode)) video.compositeMode = d.compositeMode;
    const fx = attempt(() => chain(d.videoEffects, 'videoEffects', (x, q) => validateEffect(x, q, FORMAT_VERSION)));
    if (d.videoEffects !== undefined && fx?.length) video.videoEffects = fx;
    if (Object.keys(video).length) out.video = video;
  }
  return out;
}
