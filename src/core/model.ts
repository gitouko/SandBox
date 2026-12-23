/**
 * The authoritative project model.
 *
 * Projects are immutable trees of plain JSON-compatible objects: an edit
 * returns a new project and shares every unchanged track, event and asset with
 * the previous one. That makes undo snapshots cheap and lets renderers cache
 * per-object derived data by identity.
 */

import type { Rate, Ticks } from './time.ts';
import { TICKS_PER_SECOND, longestFrame } from './time.ts';
import type { Effect } from './effects.ts';
import type { Interp, Span } from './anim.ts';
import type { GeneratorKind } from './generators.ts';
import type { Channels, Params } from './params.ts';
import type { TransitionSpec } from './transitions.ts';
import type { CompositeMode } from './compositing.ts';
import type { TrackCompositor } from './compositors.ts';
import type { AudioEffect, PanMode } from './audioEffects.ts';
import type { TrackEnvelope } from './envelopes.ts';
import type { StretchSettings } from './stretch.ts';
import { velocityTravel, velocityTurns, type VelocityPoint } from './velocity.ts';

export type { Interp, Span } from './anim.ts';
import type { TrackMotion } from './motion.ts';

export type Id = string;

export function newId(): Id {
  return crypto.randomUUID().replaceAll('-', '').slice(0, 12);
}

export interface ProjectSettings {
  width: number;
  height: number;
  rate: Rate;
  sampleRate: number;
  /**
   * Overlaps created while this is on crossfade; overlaps created while it is
   * off do not. Changing it leaves existing overlaps as they are (see
   * `crossfadeFrom` on events).
   */
  autoCrossfade: boolean;
  /** Ruler and musical timing (Project Properties › Ruler); absent: `DEFAULT_RULER`. */
  ruler?: RulerSettings;
  /** Spacing of the timeline grid (and Snap to Grid); absent: `DEFAULT_GRID`. */
  grid?: GridSpacing;
  /** How sources whose frame rate is below the project's are resampled; absent: 'disable' (each frame held). */
  resample?: ResampleMode;
  /**
   * The values video is worked on in (0.2.6). 'studio': a video's 0 to 255 lies at 16 to 235 while
   * effects, fades and compositing work on it, and is spread out again in the finished frame, as
   * VEGAS's "Legacy 8-bit (video levels)" projects do; stills and generated pictures keep their
   * values and are spread out with it. Absent: everything at full range.
   */
  videoLevels?: 'studio';
  /**
   * How events' pictures get into the frame (0.2.7). 'vegas', which projects from VEGAS have:
   * - an upright picture's first and last pixels lie on the first and last it covers, as VEGAS's
   *   scaler puts them (an untouched frame of scan.veg's render agrees at 48 dB so, at 41 dB with the
   *   edges on the edges; the two differ by at most half a source pixel);
   * - effects after Pan/Crop work on the part of the frame its box covers, not on the bars beside it
   *   (X Goes Crazy's render: a letterboxed event's Swirl is as flat as its picture).
   * Absent: edges on edges, effects on the whole frame.
   */
  placement?: 'vegas';
  /**
   * Plug-ins (as the native file names them) at which an event's chain ends, as VEGAS's does at an
   * effect it does not have (0.2.7, `missingPlugins.ts`). Absent: missing effects are left out and
   * the others work.
   */
  chainStop?: string[];
  /** Full-resolution rendering quality: 'best' also filters scaled-down sources over several texels; absent: 'good'. */
  quality?: RenderQuality;
}

/**
 * 'frame-blend': a source with fewer frames per second than the project shows, between two of its
 * frames, both mixed. 'smart' (0.2.6): the same mix whenever the source's frames, at the speed the
 * event plays them, do not come as often as the project's — VEGAS's Smart resample, whose weights
 * were measured on the owner's render (a 23.976 fps clip in a 29.97 fps render).
 * 'force' (0.3.4): mixed wherever the time falls between two of the source's frames, also where
 * their rates agree but their frames do not come at the same moments.
 */
export type ResampleMode = 'disable' | 'frame-blend' | 'smart' | 'force';
export type RenderQuality = 'good' | 'best';

/** How the ruler and typed times show positions (see `timing.ts`). */
export type RulerFormat = 'time-frames' | 'frames' | 'time' | 'seconds' | 'milliseconds' | 'microseconds' | 'samples' | 'measures-beats' | 'smpte-drop';

export interface RulerSettings {
  format: RulerFormat;
  /** Ruler time shown at project time 0 (an offset for display only). */
  start: Ticks;
  /** Beats per minute; the beat is the note `beatNote`. */
  bpm: number;
  beatsPerMeasure: number;
  /** The note that gets one beat: 1 whole, 2 half, 4 quarter, 8 eighth, 16 sixteenth. */
  beatNote: 1 | 2 | 4 | 8 | 16 | 32;
}

export const DEFAULT_RULER: RulerSettings = { format: 'time-frames', start: 0, bpm: 120, beatsPerMeasure: 4, beatNote: 4 };

/** A grid interval: a musical note value, beats, measures, or a time unit with a count. See `timing.ts`. */
export interface GridSpacing {
  unit: GridUnit;
  /** Multiples of the unit (whole numbers for frames and samples). */
  count: number;
}

export type GridUnit = 'whole' | 'half' | 'quarter' | 'eighth' | 'sixteenth' | 'thirty-second' | 'sixty-fourth'
  | 'dotted-half' | 'dotted-quarter' | 'dotted-eighth' | 'dotted-sixteenth'
  | 'triplet-half' | 'triplet-quarter' | 'triplet-eighth' | 'triplet-sixteenth'
  | 'beat' | 'measure' | 'frame' | 'sample' | 'second' | 'millisecond' | 'microsecond' | 'ruler';

/** 'ruler': the grid follows the ruler's own marks (the 0.1.3 behavior). */
export const DEFAULT_GRID: GridSpacing = { unit: 'ruler', count: 1 };

export const DEFAULT_SETTINGS: ProjectSettings = {
  width: 1920,
  height: 1080,
  rate: { num: 30, den: 1 },
  sampleRate: 48000,
  autoCrossfade: true,
};

export type AssetKind = 'video' | 'audio' | 'image';

export interface VideoInfo {
  /** Display size: after container rotation and pixel aspect correction. */
  width: number;
  height: number;
  codec: string;
  fps: number;
  /** Clockwise rotation the container asks for; already reflected in width and height. */
  rotation: 0 | 90 | 180 | 270;
  /** The picture stream's own length, the end of its last frame (0.2.6; absent in older projects). */
  duration?: Ticks;
}

export interface AudioInfo {
  sampleRate: number;
  channels: number;
  codec: string;
  /**
   * Samples of the file skipped before its sound starts (0.2.6): the silence an AAC encoder puts
   * first, where the file does not say so itself. Absent: none. Set when media is bound in a
   * project imported from VEGAS (`VEGAS_AAC_LEAD`), and editable in Media Properties.
   */
  lead?: number;
  /**
   * Looping sound repeats by whole samples (0.2.7), as VEGAS repeats it (measured on scan.veg: after
   * 89 repeats of a 30.8641667 s file its sound is 23 samples of 44.1 kHz later than by the exact
   * length, a quarter of a sample a time). Set when media is bound in an imported project; absent:
   * by the exact length, as earlier versions did.
   */
  wholeLoop?: true;
}

/** A source file referenced by events. Never modified by SandBox. */
export interface Asset {
  id: Id;
  kind: AssetKind;
  name: string;
  /** File identity used for relinking: byte size, modification time and a content fingerprint. */
  size: number;
  lastModified: number;
  fingerprint: string;
  /** Media duration; 0 for still images, whose events may be any length. */
  duration: Ticks;
  video?: VideoInfo;
  audio?: AudioInfo;
  /**
   * Media sampling repeats every `loopPeriod`: an event reading source time s
   * reads the media at s mod the period, so events may run past the end of the
   * file. Animation time does not wrap. Set when replacing media with a
   * shorter file.
   */
  loop?: boolean;
  /**
   * Where an imported native project (VEGAS) found this media: a description
   * of another computer's file, never opened or followed by SandBox.
   */
  origin?: string;
  /**
   * The identity (size, fingerprint, stream details) is not known yet: the
   * asset came from an imported native project and its file has not been
   * located. Locating adopts the located file's identity; until then the
   * asset is offline and its size and duration are what the project uses.
   */
  unresolved?: boolean;
  /**
   * The entry's own name when it now reads another file (0.2.1): an asset is a
   * logical media entry with a stable id; replacing its media binds it to the
   * new file (whose name `name` then is) and keeps this, the name it was
   * created with. Native entries are named by `origin` instead.
   */
  original?: string;
  /**
   * Video Media FX (0.2.1): effects on this entry's picture before any event
   * reads it (before Event FX and Pan/Crop), animated in media time. They
   * belong to the logical entry, never to the file: another entry reading the
   * same file has its own.
   */
  effects?: Effect[];
}

/** The name an entry is known by: its native file, the name it was created with, or its file. */
export const entryName = (a: Asset): string => (a.origin ? a.origin.split(/[\\/]/).pop() || a.origin : a.original ?? a.name);

/** Crop as fractions of the source size: left, top, right, bottom. */
export type Crop = [number, number, number, number];

/** The Pan/Crop box at one keyframe. Box coordinates are source pixels, y down. */
export interface PanKey {
  /** Animation time; see `animTime`. */
  time: Ticks;
  /** How values travel to the next keyframe. */
  interp: Interp;
  /** The part of the easing curve the segment to the next key uses (see `anim.ts`); absent means all of it. */
  span?: Span;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Box rotation in degrees, clockwise in source space. */
  rotation: number;
  /** Discrete: never interpolated. */
  flipH: boolean;
  flipV: boolean;
  crop: Crop;
  /** Where the box turns, in source pixels (0.2.7; VEGAS's Rotation center); absent: its center. */
  px?: number;
  py?: number;
  /** How much the pivot's way curves through this keyframe, 0–1 (0.2.7; VEGAS's Smoothness); absent: straight. */
  smoothness?: number;
}

export interface PanCrop {
  /** Maintain aspect ratio: the box is fitted inside the frame instead of stretched to it. */
  keepAspect: boolean;
  /**
   * How keys made for `ref` land on the current source (0.2.6). 'stretch': across and down on
   * their own, so the box over the whole old picture becomes the box over the whole new one, as
   * VEGAS replaces media (since 0.2.7 every event from VEGAS has it, from its import on: with
   * Maintain aspect ratio that box, in its new shape, is fitted inside the frame). Absent: the new
   * picture is fitted inside the old one's area.
   */
  fit?: 'stretch';
  /**
   * Stretch to fill frame off (0.2.7): the picture stays where the whole source lies in the frame,
   * and the box only says what of it shows. Absent: the box fills the frame.
   */
  fill?: false;
  /** Sorted by time; always at least one. A single key is a static transform. */
  keys: PanKey[];
  /**
   * Source size the keys are expressed in, when it differs from the current
   * source (its media was replaced by a file of another size). Absent: the
   * current source size. See `pancrop.ts` for the mapping.
   */
  ref?: [number, number];
  /**
   * The event's Bézier masks (0.2.3, format 9): in the same source
   * coordinates as the keys (so `ref` maps them onto replaced media), on
   * their own keyframe lane. See `mask.ts`.
   */
  mask?: PanMask;
}

/** What a mask path does with what is inside it. */
export type MaskMode = 'positive' | 'negative' | 'disabled';
/** Which way a path's edge softens: into the shape, out of it, or both ways (half each). */
export type MaskFeather = 'none' | 'in' | 'out' | 'both';
/**
 * How an anchor's tangents behave when edited: `corner` has none (straight
 * segments meet), `smooth` keeps them in line, `even` in line and equally
 * long, `split` lets them turn apart.
 */
export type AnchorKind = 'corner' | 'smooth' | 'even' | 'split';

/** An anchor of a mask path, in source pixels (y down), with its tangent handles relative to its point. */
export interface MaskAnchor {
  /**
   * Stable within its path: the anchor with this id at two keyframes is the
   * same point moving between them. Imported anchors keep their native id
   * (decimal, lossless).
   */
  id: string;
  x: number;
  y: number;
  /** The incoming handle (toward the previous anchor), relative to the point; 0, 0 is none. */
  ix: number;
  iy: number;
  /** The outgoing handle (toward the next anchor), relative to the point. */
  ox: number;
  oy: number;
  kind: AnchorKind;
}

/** One mask path at one keyframe: a cubic Bézier path and how it masks. */
export interface MaskPath {
  /** Stable across keyframes (imported paths keep their native id, decimal). */
  id: string;
  /** An open path masks nothing (it is being drawn, or was left open). */
  closed: boolean;
  mode: MaskMode;
  /** How much of what the path masks it masks (0–1). */
  opacity: number;
  feather: MaskFeather;
  /** How far the edge softens, as a fraction of the reference picture's shorter side (0–0.5; VEGAS's Feather % / 100). */
  featherAmount: number;
  antialias: boolean;
  anchors: MaskAnchor[];
}

/** The masks at one keyframe of the Mask lane (animation time, as Pan/Crop keys). */
export interface MaskKey {
  time: Ticks;
  interp: Interp;
  span?: Span;
  /** In order: each path adds to or takes from what the ones before it left. */
  paths: MaskPath[];
}

/** An event's Pan/Crop masks (0.2.3). */
export interface PanMask {
  /** The Mask lane's switch: off, the event shows unmasked (the paths stay). */
  enabled: boolean;
  /** On: the event's effects after Pan/Crop work inside the mask only, the rest of the picture is as without them. Off: the mask cuts what shows of the event. */
  applyToFx: boolean;
  /** Sorted by time; at least one. A single key is a static mask. */
  keys: MaskKey[];
}

export interface TextStyle {
  text: string;
  font: string;
  /** Pixels at project resolution. */
  size: number;
  color: string;
  bold: boolean;
  italic: boolean;
  align: 'left' | 'center' | 'right';
  /** Its further settings (0.2.7, `TEXT_MORE` in generators027.ts): absent, as they were before. */
  [more: string]: string | number | boolean | number[];
}

/**
 * Generated media: a built-in generator (`generators.ts`) with its parameters,
 * some of which may be animated (`params.ts`). Text keeps `TextStyle` as its
 * parameters and is not animated.
 */
export interface GeneratedSource {
  kind: 'generated';
  generator: GeneratorKind;
  params: Params;
  anim?: Channels;
  /**
   * The generated picture's own size in pixels where it is not the project's (0.2.5: imported
   * generated media keep theirs). Pan/Crop, masks and effects before Pan/Crop work in it.
   */
  size?: [number, number];
}

export type VideoSource = { kind: 'media'; assetId: Id } | GeneratedSource;

export const isText = (s: VideoSource): boolean => s.kind === 'generated' && s.generator === 'text';

interface EventBase {
  id: Id;
  start: Ticks;
  length: Ticks;
  /**
   * Source time at the event's start. Media events read the source from here;
   * generated and still events use it only as the base of animation time.
   */
  offset: Ticks;
  /** Events sharing a group id are selected and edited together (linked A/V). */
  groupId: Id | null;
  /**
   * The earlier events on this track that this event crossfades in from,
   * where they partially overlap it: one explicit relationship per overlap
   * (see `timeline.ts`). An edit that creates an overlap records it here or
   * not, from the automatic crossfade setting at that moment; existing
   * overlaps keep their state. Ids of events that no longer partially overlap
   * this one have no effect.
   */
  crossfadeFrom?: Id[];
  /**
   * The right half of a split (0.1.5): while it still continues the event it
   * was split from (on the same track, starting exactly where that one ends,
   * with the same source continuing at the same source time), both are
   * evaluated as one event for crossfades and fades, so a split inside a
   * transition changes nothing in picture or sound. Once the halves are
   * separated the flag has no effect (see `timeline.ts`).
   */
  continues?: boolean;
  /**
   * Playback rate (absent: 1): source time advances `rate` ticks per
   * timeline tick. Animation (keyframes) keeps running at the timeline's
   * pace from `offset`; the source is read from `sourceStart`.
   */
  rate?: number;
  /** The source plays backward from `sourceStart` (VEGAS reversed subclips). */
  reverse?: boolean;
  /**
   * The source clock: source time at the event's start, when it differs from
   * the animation clock `offset` (absent: `offset` is both). Rates and reverse
   * playback separate the clocks, and they stay separate when the event
   * returns to normal speed, so resetting a rate never jumps the source
   * (0.2.1; format 6 kept it only while a rate or reverse was set).
   */
  sourceStart?: Ticks;
  /**
   * Alternative takes (0.2.7): other media, or other places in it, the event can play instead of
   * its own, which it keeps among them when another is chosen (`switchTake`). A take is read from
   * `start` on at the event's start.
   */
  takes?: Take[];
  /**
   * The event plays a VEGAS subclip (0.2.8): its file is never repeated for it, so where it reads
   * before the file or past the end of the media now bound (as after Replace Media by a shorter
   * file) it shows and plays nothing. Measured on a reversed subclip read 15 s past the end of a
   * shorter replacement: black and silent in VEGAS's renders of two generations of a project, where
   * looping media repeats for every other event. Forward subclips are read the same way (inferred).
   */
  subclip?: true;
  /**
   * The reusable subclip of Project Media this event was made from (0.3.4, `Project.subclips`), and
   * the part of the file that was then. The event reads the file itself, from its own place in it:
   * the range is what Loop repeats and what the event is named after, never a second offset.
   * Changing or removing the subclip leaves its events as they are.
   */
  clip?: ClipRef;
  /**
   * Loop (0.3.4). True: what the event plays repeats, the subclip's range where it has one, else
   * the whole file. False: it does not, whatever its media entry says. Absent: as the media entry says
   * (`Asset.loop`; never for a subclip), which is how every event was before.
   */
  loop?: boolean;
  /** Mute (0.3.4): the event shows and plays nothing. Its settings, and the fades of its neighbours, stay as they are. */
  mute?: true;
  /** Lock (0.3.4): no edit changes the event until it is unlocked (`core/locks.ts`). */
  locked?: true;
  /** What an imported native project held for this event that SandBox keeps but does not interpret. */
  native?: NativeEventInfo;
}

/**
 * A native project's record kept on import (an effect SandBox does not have,
 * an unreadable chain, an alternative take): descriptive data with its native
 * identity, never executed. `data` is the record's bytes in base64.
 */
export interface NativeRecord {
  /** 'video-fx' | 'audio-fx' | 'generator' | 'take' | 'note'. */
  kind: string;
  /** Plug-in id or class GUID as the native file names it. */
  plugin: string;
  /** Display name: the plug-in's name, or its known name, or the GUID. */
  name: string;
  preset?: string;
  bypass?: boolean;
  /** Position in the native chain (Pan/Crop counted for event chains). */
  position?: number;
  /** Record layout and native data, for later interpretation. */
  layout?: string;
  data?: string;
  /** Native keyframes: time in ticks from the event's start, the native curve number, the record at that key. */
  keys?: { time: Ticks; curve: number; data: string }[];
  /** Named parameters the native file states (OFX plug-ins). */
  params?: Record<string, number | string | number[]>;
  /**
   * Named OFX parameters' keyframes (0.2.1): animation time (ticks, like
   * SandBox's keys), the native frame (counted from the effect's start at
   * `rate`), the native interpolation number and the value. Bounded: at most
   * `MAX_OFX_KEYS` keys per record, `MAX_OFX_NUMBERS` numbers per value; a text parameter's keys
   * hold their text (0.2.6).
   */
  ofxKeys?: Record<string, { time: Ticks; frame: number; interp: number; value: number[]; text?: string }[]>;
  /** Named parameters whose record SandBox could not read, as stored (base64, 0.2.6). */
  ofxRaw?: Record<string, string>;
  /** The native project's frame rate the OFX keyframe frames count (0.2.1). */
  rate?: [number, number];
  /** The effect ran before Pan/Crop in the native chain (0.2.1; event chains). */
  beforePanCrop?: boolean;
  /** The effect came after the Composite point of its track's chain (0.2.7; the file's second list of Track FX). */
  afterComposite?: boolean;
  /** The native plug-in instance number, as the file states it (0.2.1). */
  instance?: number;
  /** SandBox carries this effect as a component: the id of that effect (0.2.1). Recovery skips mapped records. */
  mapped?: string;
  /** Carried by Re-evaluate Native Compatibility after the import (0.2.2), not by the import itself. */
  recovered?: boolean;
  /**
   * How far its settings were understood (0.2.5): 'inferred' (the meaning of something in it is not
   * confirmed), 'partial' (part of it is not processed), 'unread' (an effect SandBox has, whose
   * record could not be read). Absent: read directly, or a record from before 0.2.5.
   */
  read?: 'inferred' | 'partial' | 'unread';
  /** Part of its settings was too large to keep (0.2.5): a later version cannot read it whole from here. */
  cut?: boolean;
}

/** Numbers one kept OFX keyframe may hold (16 before 0.2.6, which cut longer values). */
export const MAX_OFX_NUMBERS = 512;
/** At most this many OFX keyframes are kept per native record. */
export const MAX_OFX_KEYS = 4096;

/** An alternative take of an event (0.2.7). */
export interface Take {
  assetId: Id;
  start: Ticks;
  name?: string;
  /** The take plays a VEGAS subclip (`EventBase.subclip`). */
  subclip?: true;
  /** The take's own subclip (0.3.4, `EventBase.clip`). */
  clip?: ClipRef;
  /** The take is played backward, or forward, whichever the event does with the others (0.3.4). Absent: as the event is played. */
  reverse?: boolean;
}

/** Which subclip an event plays and its range in the file at the time (0.3.4). */
export interface ClipRef { id: Id; start: Ticks; length: Ticks }

/**
 * A reusable part of a media entry (0.3.4): a name for a range of a file, never a copy of it. An
 * event made from it reads the entry `assetId`; a reversed one starts at the range's end and reads
 * backward. Subclips of subclips are flattened to the file when they are made.
 */
export interface Subclip {
  id: Id;
  name: string;
  assetId: Id;
  start: Ticks;
  length: Ticks;
  reverse?: true;
  /** Only the picture, or only the sound. Absent: every stream the entry has. */
  stream?: 'video' | 'audio';
  /** Where it came from in an imported project: its media path as the file writes it. */
  native?: { path: string };
}
export const MAX_SUBCLIPS = 20_000;
export const MAX_TAKES = 64;

export interface NativeEventInfo {
  /** The native event id (decimal). */
  id: string;
  name?: string;
  /** Where the native file says the active take starts, and what it became (0.2.6; `NativeTake`). */
  take?: NativeTake;
  /** The event's envelopes as the file holds them, every kind (0.2.6). */
  envelopes?: NativeEnvelope[];
  /** Takes other than the one SandBox plays, and which one was active. */
  takes?: { path: string; offset: Ticks; name?: string }[];
  activeTake?: number;
  /**
   * The native event's own words that SandBox does not read all of (0.3.4), as numbers: its flags
   * where they are not what nearly every event has, and an audio event's stretch: the number of the
   * method (what number means which of VEGAS's methods has not been established), its flags, the
   * word read as Lock to stretch, and the bytes after the pitch in hex. `picture`: a video event's
   * flags and undersample rate where they are not the usual ones.
   */
  flags?: number;
  sound?: { method: number; flags: number; lock?: number; rest?: string };
  picture?: { flags: number; undersample?: number };
  /** Preserved, not rendered: effects, audio plug-ins, an unsupported generator (the event then shows nothing). */
  records?: NativeRecord[];
  /** Short codes of native properties SandBox could not represent (see the import report). */
  notes?: string[];
  /**
   * The Pan/Crop mask as the native file holds it (0.2.2). Since 0.2.3 a
   * mask SandBox can represent is also mapped to the editable `PanCrop.mask`
   * (`mapped` says when); this record stays as the native provenance.
   */
  mask?: NativeMask;
}

/**
 * An active take's native clock (0.2.6). VEGAS counts a take's offset at the event's playback
 * rate: offset × rate is the place in the file (measured on every event of the corpus). `start`
 * is the source time the import gave the event.
 */
export interface NativeTake {
  /** 100 ns units, decimal, as stored. */
  offset: string;
  rate?: number;
  start: Ticks;
}

/** A native envelope, whether SandBox applies it (`mapped`) or only keeps it (0.2.6). */
export interface NativeEnvelope {
  kind: number;
  /** Time (100 ns units from the event's start, decimal), value, native curve number. */
  points: [string, number, number][];
  mapped?: string;
  /** More points than SandBox keeps were in the file. */
  cut?: boolean;
}

export interface VideoEvent extends EventBase {
  type: 'video';
  source: VideoSource;
  panCrop: PanCrop;
  /**
   * Where Pan/Crop sits in the effect chain: the first `panCropIndex`
   * effects process the source picture (in its own pixels), the rest the
   * placed frame. Absent means 0: Pan/Crop first.
   */
  panCropIndex?: number;
  effects: Effect[];
  opacity: number;
  /** How the event fades in (its crossfades and entrance fade); absent: a linear dissolve. */
  transition?: TransitionSpec;
  /** How its exit fade fades out; absent: a linear dissolve. */
  transitionOut?: TransitionSpec;
  /** Entrance fade against what is below on the track, from the event's start. */
  fadeIn?: Ticks;
  /** Exit fade, ending at the event's end. */
  fadeOut?: Ticks;
  /** Velocity envelope (0.2.6; `velocity.ts`): the source's speed over time, on top of `rate`. Absent: none. */
  velocity?: VelocityPoint[];
  /** How this event's source frames are resampled (0.2.6); absent: as the project's setting says. */
  resample?: ResampleMode;
  /**
   * Undersample rate (0.3.4), above 0 and below 1: only that share of the source's frames is shown,
   * each held until the next, counted from the start of the file. Length and speed do not change.
   */
  undersample?: number;
  /** Reduce interlace flicker (0.3.4): each line of the source mixed with its neighbours (1 2 1), so that no detail is a single line high. */
  reduceInterlace?: true;
}

export interface AudioEvent extends EventBase {
  type: 'audio';
  source: { kind: 'media'; assetId: Id };
  /** Linear event gain. */
  gain: number;
  /** Normalize (0.3.4): the gain measured to bring the event's part of its source to `NORMALIZE_PEAK`, on top of `gain`. Absent: off. */
  normalize?: number;
  /** Invert phase (0.3.4): both channels' polarity reversed as the source is read, before Audio Event FX. */
  invertPhase?: true;
  /**
   * Fade-in from the event's start and fade-out to its end, with their curves
   * (see `timeline.ts`, `audioFadeGain`). An edge with a crossfade uses the
   * longer of its crossfade and its fade.
   */
  fadeIn?: Ticks;
  fadeOut?: Ticks;
  fadeInCurve?: FadeCurve;
  fadeOutCurve?: FadeCurve;
  /** Duration-preserving transposition in cents (100 per semitone), an integer in ±3600 (±2400 before 0.3.4). */
  pitch: number;
  /**
   * At a playback rate other than 1, whether the sound keeps its pitch (absent: true, as every
   * version before 0.2.1 played it). False: the pitch follows the rate, like a tape (VEGAS's
   * "Lock to stretch"); `pitch` still transposes on top.
   */
  preservePitch?: boolean;
  /** The method and settings its retiming and pitch are processed with (0.3.4; `stretch.ts`). Absent: Smooth, as before. */
  stretch?: StretchSettings;
  /** Event › Channels (absent: Both). */
  channels?: AudioChannels;
  /**
   * Audio Event FX (0.2.1): an ordered chain on the event's own sound (after its source is read,
   * retimed, pitched and routed by `channels`; before its gain and fades). Animated in the
   * event's animation time. Absent: none.
   */
  effects?: AudioEffect[];
}

/**
 * How an audio event's channels reach its track: Left Only and Right Only
 * play that channel on both sides, Combine plays (left + right) / 2 on both
 * (the sum halved, as VEGAS does), Swap exchanges the sides.
 */
export type AudioChannels = 'left' | 'right' | 'combine' | 'swap';
export const AUDIO_CHANNELS: { value: AudioChannels | 'both'; label: string }[] = [
  { value: 'both', label: 'Both' }, { value: 'left', label: 'Left Only' }, { value: 'right', label: 'Right Only' },
  { value: 'combine', label: 'Combine' }, { value: 'swap', label: 'Swap' },
];

/** Audio fade shapes: the keyframe curves without Hold, rising from 0 to 1 (a fade-out runs them backward). */
export type FadeCurve = 'linear' | 'fast' | 'slow' | 'smooth' | 'sharp';

/** Where Normalize brings the loudest sample: −0.1 dB. */
export const NORMALIZE_PEAK = 10 ** (-0.1 / 20);
/** The most Normalize amplifies (+60 dB). */
export const MAX_NORMALIZE = 1000;
/** An audio event's level: its gain and what Normalize adds; nothing while it is muted. */
export const eventLevel = (e: AudioEvent): number => (e.mute ? 0 : e.gain * (e.normalize ?? 1));

export type TimelineEvent = VideoEvent | AudioEvent;
export type TrackType = 'video' | 'audio';

export interface Track {
  id: Id;
  type: TrackType;
  name: string;
  mute: boolean;
  solo: boolean;
  /** Linear gain for audio tracks; opacity (Level) for video tracks. */
  volume: number;
  /** Sorted by start (stable). For equal starts, later entries draw on top. */
  events: TimelineEvent[];
  /** Video: how the track's picture combines with what is below it (`compositing.ts`); absent: Source Alpha. */
  compositeMode?: CompositeMode;
  /** Video, with compositing children: how its group combines with what is below the group; absent: Source Alpha. */
  parentMode?: CompositeMode;
  /**
   * Video: the Custom compositing mode's plug-in (0.2.4; `compositors.ts`): when present and not
   * bypassed it replaces `compositeMode` (which is kept and used while it is bypassed).
   */
  compositor?: TrackCompositor;
  /** Video: compositing depth; a track is a child of the nearest video track above with a smaller depth. Absent: 0. */
  compositeDepth?: number;
  /** Video Track FX: effects on the track's picture before it composites, animated in project time. */
  videoEffects?: Effect[];
  /**
   * Video Track FX after the Composite point (0.2.7; VEGAS's post-compositing track effects, its
   * second list of them): effects on the picture that the track and everything below it make, at
   * every time, also where the track has no event. On a compositing parent, or a track inside a
   * group, that is the group's picture.
   */
  postEffects?: Effect[];
  /** Audio Track FX: effects on the track's sound before its volume, animated in project time. */
  audioEffects?: AudioEffect[];
  /** Native records kept from an imported project (unsupported track FX and plug-ins). */
  native?: { records?: NativeRecord[]; notes?: string[] };
  /** Video: 2D Track Motion of the track's picture, after its Track FX (0.2.2; `motion.ts`). Absent: none. */
  motion?: TrackMotion;
  /** Video, with compositing children: 2D Parent Motion of the finished group (0.2.2). Absent: none. */
  parentMotion?: TrackMotion;
  /** Audio: static pan (the trim on a pan envelope), −1 left … 1 right, after the volume (0.2.2). Absent: 0. */
  pan?: number;
  /** Audio: how pan moves the sound (static pan and the pan envelope; `panMatrix`). Absent: Balance 0 dB. */
  panType?: PanMode;
  /** Audio: polarity reversed (both channels), before the Track FX (0.2.2). */
  invertPhase?: boolean;
  /** Automation envelopes (0.2.2; `envelopes.ts`): at most one of each kind. */
  envelopes?: TrackEnvelope[];
  /** Display color of the header and its events ('#rrggbb'); presentation only, never rendered. */
  color?: string;
  /** The organizational track group it belongs to (`Project.trackGroups`); never affects the output. */
  groupId?: Id;
}

/** An organizational track group (0.2.2): a named, collapsible set of adjacent tracks; never affects the output. */
export interface TrackGroup {
  id: Id;
  name: string;
  collapsed?: boolean;
}

/** A named point on the timeline: an annotation and a snap target. */
export interface Marker {
  id: Id;
  time: Ticks;
  name: string;
  /** A region (0.2.7): the time it spans from `time` on. Absent: a marker at one time. */
  length?: Ticks;
}

export const isRegion = (m: Marker): m is Marker & { length: Ticks } => !!m.length;
export const markerEnd = (m: Marker): Ticks => m.time + (m.length ?? 0);

/** Tracks are listed top to bottom; upper video tracks draw in front of lower ones. */
export interface Project {
  settings: ProjectSettings;
  assets: Readonly<Record<Id, Asset>>;
  tracks: Track[];
  /** Video Output FX: effects on the finished frame, animated in project time. */
  outputEffects?: Effect[];
  /** Timeline markers, sorted by time (equal times keep their order). */
  markers?: Marker[];
  /** Reusable parts of media entries (0.3.4), in the order they were made. */
  subclips?: Subclip[];
  /** Organizational track groups (0.2.2), referenced by `Track.groupId`. */
  trackGroups?: TrackGroup[];
  /** Provenance of a project imported from a native project file, and what it kept that SandBox does not interpret. */
  native?: NativeProjectInfo;
  /** The stereo Master Bus (0.2.4; `master.ts`). Absent: neutral (unity faders, unmuted, no Master FX). */
  master?: MasterBus;
}

/**
 * The project's stereo Master Bus (0.2.4): the last stage of its sound, for
 * playback and renders alike. Everything absent is neutral, so a project that
 * never touches it is written and mixed exactly as before.
 */
export interface MasterBus {
  /** Left and right fader gains, linear (0 is −∞ dB; at most `MASTER_MAX_GAIN`). Absent: [1, 1]. */
  gain?: [number, number];
  /** The project's output is silent (renders too). */
  mute?: boolean;
  /** Master Audio FX, in order, animated in project time. */
  effects?: AudioEffect[];
  /** The whole Master FX chain skipped (each effect keeps its own bypass). */
  bypassFx?: boolean;
  /** The faders before the Master FX ('pre') or after them (absent: 'post'). */
  fader?: 'pre';
  /** Master volume automation in project time (an envelope of kind 'volume': 0 … 2, 1 is 0 dB). */
  volume?: TrackEnvelope;
}

/**
 * A VEGAS Pan/Crop mask, kept with its event (0.2.2) for a future mask
 * editor: SandBox does not apply it yet. Fields follow the native records
 * (MSKL › MSKK keyframes › PTHL › PATH paths › ANCL › ANCP anchors; layout
 * as BananaV b90f413 reads it); values are as stored (VEGAS's Pan/Crop
 * coordinates; anchor tangents absolute, as in the file). `raw` keeps the
 * whole mask list (base64, bounded) so nothing the reader skips is lost.
 */
export interface NativeMask {
  /** The Pan/Crop's Mask switch (KFRS). */
  enabled: boolean;
  /** Apply to FX (EPCS flag 4). */
  applyToFx: boolean;
  keys: NativeMaskKey[];
  /** The MSKL list as stored (base64), when within the bound. */
  raw?: string;
  /**
   * The reader's bounds left part of the mask out (more keys, paths or
   * anchors than kept, or records too short to read): the decoded keys are
   * incomplete (0.2.3). `raw` still holds everything when it is present.
   */
  truncated?: boolean;
  /**
   * When this native mask was mapped to the event's editable mask (0.2.3):
   * at import, or by Re-evaluate Native Compatibility. Absent: never mapped
   * (a 0.2.2 import, or a mask SandBox could not represent). A mapped mask
   * that the event no longer has was removed by the user and is never
   * brought back by recovery.
   */
  mapped?: 'import' | 'recovered';
  /** What the mapping could not carry exactly (for the reports): e.g. 'topology', 'anchor-kind'. */
  mappedNotes?: string[];
  /**
   * The animation time of native time 0 (the event's animation origin when
   * it was imported), so the keys keep their place after trims and splits
   * (format 9). Absent in 0.2.2 imports, where recovery infers it.
   */
  base?: number;
}

export interface NativeMaskKey {
  /** Native time (100 ns units from the event's animation origin), decimal: lossless for any 64-bit value (format 9; numbers before). */
  time: string;
  curve: number;
  paths: NativeMaskPath[];
}

export interface NativeMaskPath {
  /** Native path id (64-bit), decimal: lossless (format 9; format 8 kept a number, exact only up to 2^53). */
  id: string;
  closed: boolean;
  antialias: boolean;
  /** 0 disabled, 1 positive, 2 negative (older files: below 0, from flag 4). */
  mode: number;
  opacity: number;
  /** Feather kind (0 none, 1 in, 2 out, 3 both; older files below 0) and amount. */
  feather: number;
  featherAmount: number;
  flags: number;
  anchors: NativeMaskAnchor[];
}

export interface NativeMaskAnchor {
  /** Native anchor id (64-bit), decimal: lossless. */
  id: string;
  x: number;
  y: number;
  /** The incoming and outgoing tangent ends (absolute, as stored). */
  inX: number;
  inY: number;
  outX: number;
  outY: number;
  /** Anchor kind (0 split, 2 even; others kept). */
  kind: number;
}

export interface NativeProjectInfo {
  /** 'veg'. */
  format: string;
  /** The native project's file name and format version. */
  file: string;
  version: number;
  label: string;
  records?: NativeRecord[];
  notes?: string[];
  /** The Original Import Report (0.2.2): what the import found, kept as it was (never rewritten by later recovery). */
  original?: OriginalImport;
}

/** Report statuses (`veg/import.ts` defines what each means). */
export type FindingStatus = 'verified' | 'implemented' | 'partial' | 'inferred' | 'preserved' | 'unsupported' | 'unreadable';

/**
 * The bounded record of a native import (0.2.2): the source's identity, the
 * import's counts and its findings with a few of their places (track and
 * event ids, so the current report can tell whether they still apply).
 */
export interface OriginalImport {
  /** The record's own schema. */
  schema: number;
  /** The SandBox version that imported it. */
  app: string;
  /** The native file's size and FNV-1a 32-bit hash (hex): its identity without keeping it. */
  fingerprint?: { size: number; fnv1a: string };
  counts: { tracks: number; events: number; skipped: number; media: number };
  findings: OriginalFinding[];
  /** The processing summary at the import (0.2.5; imports by earlier versions have none). */
  summary?: ProcessingCounts;
}

/**
 * Native processing instances (each effect on each event, track or output, each generator and
 * custom compositor, once), by what became of them (0.2.5). `exact` would be the ones compared
 * with a VEGAS render of the project itself.
 */
export interface ProcessingCounts { processed: number; inferred: number; partial: number; kept: number; unreadable: number }

export interface OriginalFinding {
  code: string;
  status: FindingStatus;
  area: string;
  title: string;
  native?: string;
  count: number;
  /** Up to a few places (track id, event id, project time when imported). */
  places?: { track?: Id; event?: Id; time?: Ticks }[];
}

export function createProject(settings: ProjectSettings = DEFAULT_SETTINGS): Project {
  return {
    settings: { ...settings, rate: { ...settings.rate } },
    assets: {},
    tracks: [createTrack('video', 'Video 1'), createTrack('audio', 'Audio 1')],
  };
}

export function createTrack(type: TrackType, name: string): Track {
  return { id: newId(), type, name, mute: false, solo: false, volume: 1, events: [] };
}

export const eventEnd = (e: TimelineEvent): Ticks => e.start + e.length;

/** Animation time at timeline time `t`: keyframes stay attached to the content through splits and trims. */
export const animTime = (e: TimelineEvent, t: Ticks): Ticks => e.offset + (t - e.start);

/**
 * Playback rates an event may have, typed or imported. VEGAS's Event Properties field is
 * narrower (its exact limits are not documented in the manual SandBox has), but projects reach
 * further through velocity envelopes and stretching; these keep YTP-style extremes editable.
 */
export const MIN_RATE = 1 / 64;
export const MAX_RATE = 64;

/** The event's velocity envelope, if it has one. */
export const velocityOf = (e: TimelineEvent): VelocityPoint[] | undefined => (e.type === 'video' && e.velocity?.length ? e.velocity : undefined);

/** Whether the event reads its source at a playback rate other than 1, backward or through a velocity envelope. */
export const isRetimed = (e: TimelineEvent): boolean => (e.rate !== undefined && e.rate !== 1) || !!e.reverse || !!velocityOf(e);

/** Source time at the event's start (the source clock; see `sourceStart`). */
export const sourceBase = (e: TimelineEvent): Ticks => e.sourceStart ?? e.offset;

/** Source ticks advanced over `d` timeline ticks (signed: negative for reversed events). */
export function sourceDelta(e: TimelineEvent, d: Ticks): Ticks {
  if (!isRetimed(e)) return d;
  const envelope = velocityOf(e);
  const v = Math.round((envelope ? velocityTravel(envelope, e.offset, e.offset + d) : d) * (e.rate ?? 1));
  return e.reverse ? -v : v;
}

/**
 * Source time read at timeline time `t`: from the source clock (`sourceBase`)
 * at the event's rate, backward when reversed.
 */
export function sourceTime(e: TimelineEvent, t: Ticks): Ticks {
  return sourceBase(e) + sourceDelta(e, t - e.start);
}

/**
 * Played backward, a picture at source time s is the frame covering the
 * instant just before s (so every frame lasts its full time, and the first
 * frame shown is the one before `sourceStart`). Frame lookups tolerate
 * 0.1 µs, so the step back is 2 µs: far below any frame or sample.
 */
export const REVERSE_FRAME_BIAS: Ticks = 282;

/** The source range [lo, hi) the event reads. */
export function sourceRange(e: TimelineEvent): [Ticks, Ticks] {
  const a = sourceBase(e);
  const b = a + sourceDelta(e, e.length);
  const envelope = velocityOf(e);
  if (!envelope) return a <= b ? [a, b] : [b, a];
  const at = velocityTurns(envelope, e.offset, e.offset + e.length).map((t) => a + sourceDelta(e, t - e.offset));
  return [Math.min(a, b, ...at), Math.max(a, b, ...at)];
}

/**
 * The event with its content moved by `d` timeline ticks (a trimmed start,
 * a slip, a split's right half): animation and source clocks advance
 * together.
 */
export function advanceContent<E extends TimelineEvent>(e: E, d: Ticks): E {
  if (e.sourceStart === undefined) return { ...e, offset: e.offset + d };
  return withClock({ ...e, offset: e.offset + d, sourceStart: e.sourceStart + sourceDelta(e, d) });
}

/**
 * The event in canonical form: a source clock equal to the animation clock
 * at normal forward speed is dropped (it is the same clock), and a rate of
 * exactly 1 is not stored. Plain events therefore save as they always did.
 */
export function withClock<E extends TimelineEvent>(e: E): E {
  let out = e;
  if (out.rate === 1) { const { rate: _r, ...rest } = out; out = rest as E; }
  if (!out.reverse && out.reverse !== undefined) { const { reverse: _v, ...rest } = out; out = rest as E; }
  if (out.sourceStart !== undefined && out.sourceStart === out.offset && !isRetimed(out)) { const { sourceStart: _s, ...rest } = out; out = rest as E; }
  return out;
}

export function minEventLength(project: Project): Ticks {
  return longestFrame(project.settings.rate);
}

/**
 * The part of its media an event may be extended over, in source time: a subclip's own range, whatever
 * lies round it in the file and however long that is now (0.3.4), else the whole file. Endless for
 * stills, generated media, and what repeats.
 */
export function sourceBounds(project: Project, e: TimelineEvent): [Ticks, Ticks] {
  const asset = e.source.kind === 'media' ? project.assets[e.source.assetId] : undefined;
  if (!asset || asset.kind === 'image' || eventLoop(asset, e)) return [-Infinity, Infinity];
  const own = clipEnds(e);
  if (own) return own;
  return asset.loop && e.loop !== false ? [-Infinity, Infinity] : [0, asset.duration];
}

/**
 * How long one repeat of looping media is (0: it does not loop), for its picture and its sound
 * alike: the picture's own length, as VEGAS repeats a file (measured: a file whose sound is 134 ms
 * longer than its picture repeats both by the picture's length); the whole file's length for
 * sound alone, and in projects from before 0.2.6, which did not record the picture's.
 */
export const loopPeriod = (asset: Asset | undefined): Ticks => (asset?.loop ? repeatOf(asset) : 0);

/** How long one repeat of a file is, whether it loops or not. */
function repeatOf(asset: Asset): Ticks {
  if (asset.kind === 'image') return 0;
  return asset.video?.duration && asset.kind === 'video' ? asset.video.duration : Math.max(0, asset.duration);
}

/** How long one repeat of looping media's sound is (0: it does not loop). */
export const soundPeriod = (asset: Asset | undefined): Ticks => (asset?.loop ? soundRepeatOf(asset) : 0);

function soundRepeatOf(asset: Asset): Ticks {
  const period = repeatOf(asset);
  const audio = asset.audio;
  return period && audio?.wholeLoop ? Math.max(1, Math.round((period * audio.sampleRate) / TICKS_PER_SECOND)) * (TICKS_PER_SECOND / audio.sampleRate) : period;
}

/** Where the media is read for source time `s`: wrapped into the file for looping assets. */
export function mediaTime(asset: Asset | undefined, s: Ticks): Ticks {
  const period = loopPeriod(asset);
  if (period <= 0) return s;
  const r = s % period;
  return r < 0 ? r + period : r;
}

/** What a looping event repeats: `period` ticks of its source from `from` on. */
export interface Loop { from: Ticks; period: Ticks }

/**
 * What event `e` repeats of its media's picture, or null: with its own Loop switch on its subclip's
 * range or the whole file; without one the file where its entry loops, except for a subclip
 * (0.2.8, `EventBase.subclip`).
 */
export const eventLoop = (asset: Asset | undefined, e: TimelineEvent): Loop | null => loopOf(asset, e, repeatOf);
/** The same for its sound, whose repeats may be of whole samples (`AudioInfo.wholeLoop`). */
export const eventSoundLoop = (asset: Asset | undefined, e: TimelineEvent): Loop | null => loopOf(asset, e, soundRepeatOf);

function loopOf(asset: Asset | undefined, e: TimelineEvent, whole: (a: Asset) => Ticks): Loop | null {
  if (!asset || e.loop === false || asset.kind === 'image') return null;
  if (e.loop && e.clip) return { from: e.clip.start, period: e.clip.length };
  if (!e.loop && (e.subclip || !asset.loop)) return null;
  const period = whole(asset);
  return period > 0 ? { from: 0, period } : null;
}

/**
 * The range of its file an event that plays a subclip is held to (0.3.4), or null: for other events,
 * and with Loop on, which repeats the range instead. A subclip is media of its own length, as in
 * VEGAS: past its end a picture holds its last frame and there is no sound, never the rest of the file.
 */
export const clipEnds = (e: TimelineEvent): [Ticks, Ticks] | null => (e.clip && !e.loop ? [e.clip.start, e.clip.start + e.clip.length] : null);

/** The part of the timeline where an event's sound is inside its subclip (`clipEnds`); endless without one. A place is inside up to a microsecond early, so the sample at the very end is not. */
export function clipHeard(e: AudioEvent): [Ticks, Ticks] {
  const own = clipEnds(e);
  if (!own) return [-Infinity, Infinity];
  const speed = (e.rate ?? 1) * (e.reverse ? -1 : 1);
  const at = own.map((s) => e.start + (s - REVERSE_FRAME_BIAS / 2 - sourceBase(e)) / speed);
  return [Math.min(at[0], at[1]), Math.max(at[0], at[1])];
}

/** Source time `s` brought into the loop. */
export function wrapped(loop: Loop | null, s: Ticks): Ticks {
  if (!loop) return s;
  const r = (s - loop.from) % loop.period;
  return loop.from + (r < 0 ? r + loop.period : r);
}

/**
 * Where event `e` reads its media's picture at source time `s` (`mediaTime`), or null where it shows
 * nothing: a subclip reads its file as it is, so where the file is shorter than the subclip there is none.
 */
export function eventPictureTime(asset: Asset | undefined, e: TimelineEvent, s: Ticks): Ticks | null {
  const loop = eventLoop(asset, e);
  // Outside its subclip an event holds the frame nearest to it.
  const own = loop ? null : clipEnds(e);
  if (own) s = Math.max(own[0], Math.min(own[1] - REVERSE_FRAME_BIAS, s));
  if (loop || !e.subclip) return heldFrame(asset, e, wrapped(loop, s));
  const end = asset?.video?.duration ?? asset?.duration ?? 0;
  return s >= 0 && (end <= 0 || s < end) ? heldFrame(asset, e, s) : null;
}

/** The time of the source frame an undersampled event holds at source time `s` (0.3.4, `VideoEvent.undersample`). */
function heldFrame(asset: Asset | undefined, e: TimelineEvent, s: Ticks): Ticks {
  const u = e.type === 'video' ? e.undersample : undefined;
  const fps = asset?.video?.fps ?? 0;
  if (!u || u >= 1 || !(fps > 0) || s < 0) return s;
  // Every 1/u-th frame counted from the file's start; the reading tolerates the rounding of one tick.
  const frame = Math.floor((s * fps) / TICKS_PER_SECOND + 1e-4);
  const held = Math.ceil(Math.floor(frame * u + 1e-9) / u - 1e-9);
  return held >= frame ? s : Math.round((held * TICKS_PER_SECOND) / fps) + 2 * REVERSE_FRAME_BIAS;
}

/**
 * The sound VEGAS leaves out at the start of an AAC stream whose file does not state its encoder's
 * delay, in samples (measured: to the sample, on the owner's fredcrazy.mp4 in two projects).
 */
export const VEGAS_AAC_LEAD = 2112;
/** Most samples of a file's start that can be skipped (`AudioInfo.lead`): ten seconds at 192 kHz. */
export const MAX_LEAD = 1_920_000;

/** The range a generated picture's own size may have. */
export const GENERATED_SIZE: [number, number] = [16, 8192];

/** Displayed source size in pixels for Pan/Crop; generated media uses its own size or the frame's. */
export function sourceSize(project: Project, e: VideoEvent): [number, number] {
  if (e.source.kind === 'media') {
    const v = project.assets[e.source.assetId]?.video;
    if (v) return [v.width, v.height];
  } else if (e.source.size) return e.source.size;
  return [project.settings.width, project.settings.height];
}

export function sortEvents(events: TimelineEvent[]): TimelineEvent[] {
  // Array.prototype.sort is stable, so equal starts keep their stacking order.
  return events.slice().sort((a, b) => a.start - b.start);
}

export interface EventRef {
  track: Track;
  trackIndex: number;
  event: TimelineEvent;
}

export function findEvent(project: Project, id: Id): EventRef | null {
  for (let trackIndex = 0; trackIndex < project.tracks.length; trackIndex++) {
    const track = project.tracks[trackIndex];
    const event = track.events.find((e) => e.id === id);
    if (event) return { track, trackIndex, event };
  }
  return null;
}

export function projectEnd(project: Project): Ticks {
  let end = 0;
  for (const t of project.tracks) for (const e of t.events) end = Math.max(end, eventEnd(e));
  return end;
}

/**
 * Why `found` (a probed file) is not the media `recorded` in the project, or
 * null when it is the same media. Identity is the size and content
 * fingerprint; stream metadata both sides report must agree as well, so a
 * fingerprint collision cannot substitute a different picture or sound.
 * Streams the browser cannot decode are absent from `found`; that is a
 * decoding limitation, not a different file, so it is not compared.
 */
export function assetMismatch(recorded: Asset, found: Asset): string | null {
  if (found.size !== recorded.size) return `its size differs (${found.size} bytes, expected ${recorded.size})`;
  if (found.fingerprint !== recorded.fingerprint) return 'its content differs';
  if ((recorded.kind === 'image') !== (found.kind === 'image')) return found.kind === 'image' ? 'it is an image' : 'it is not an image';
  // Container durations are exact for one file; allow a millisecond for parser rounding.
  if (Math.abs(found.duration - recorded.duration) > TICKS_PER_SECOND / 1000) return 'its duration differs';
  const rv = recorded.video;
  const fv = found.video;
  if (rv && fv && (rv.width !== fv.width || rv.height !== fv.height || rv.rotation !== fv.rotation)) return `its picture is ${fv.width}×${fv.height}, expected ${rv.width}×${rv.height}`;
  const ra = recorded.audio;
  const fa = found.audio;
  if (ra && fa && (ra.sampleRate !== fa.sampleRate || ra.channels !== fa.channels)) return 'its audio format differs';
  return null;
}
