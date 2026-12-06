/**
 * The authoritative project model.
 *
 * Projects are immutable trees of plain JSON-compatible objects: an edit
 * returns a new project and shares every unchanged track, event and asset with
 * the previous one. That makes undo snapshots cheap and lets renderers cache
 * per-object derived data by identity.
 */

import type { Rate, Ticks } from './time.ts';
import { TICKS_PER_SECOND, frameTicks } from './time.ts';
import type { Effect } from './effects.ts';
import type { Interp, Span } from './anim.ts';
import type { GeneratorKind } from './generators.ts';
import type { Channels, Params } from './params.ts';
import type { TransitionSpec } from './transitions.ts';
import type { CompositeMode } from './compositing.ts';
import type { AudioEffect } from './audioEffects.ts';

export type { Interp, Span } from './anim.ts';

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
  /** Full-resolution rendering quality: 'best' also filters scaled-down sources over several texels; absent: 'good'. */
  quality?: RenderQuality;
}

export type ResampleMode = 'disable' | 'frame-blend';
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
}

export interface AudioInfo {
  sampleRate: number;
  channels: number;
  codec: string;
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
   * Media sampling repeats every `duration`: an event reading source time s
   * reads the media at s mod duration, so events may run past the end of the
   * file. Animation time does not wrap. Set when replacing media with a
   * shorter file.
   */
  loop?: boolean;
}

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
}

export interface PanCrop {
  /** Maintain aspect ratio: the box is fitted inside the frame instead of stretched to it. */
  keepAspect: boolean;
  /** Sorted by time; always at least one. A single key is a static transform. */
  keys: PanKey[];
  /**
   * Source size the keys are expressed in, when it differs from the current
   * source (its media was replaced by a file of another size). Absent: the
   * current source size. See `pancrop.ts` for the mapping.
   */
  ref?: [number, number];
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
}

export interface AudioEvent extends EventBase {
  type: 'audio';
  source: { kind: 'media'; assetId: Id };
  /** Linear event gain. */
  gain: number;
  /**
   * Fade-in from the event's start and fade-out to its end, with their curves
   * (see `timeline.ts`, `audioFadeGain`). An edge with a crossfade uses the
   * longer of its crossfade and its fade.
   */
  fadeIn?: Ticks;
  fadeOut?: Ticks;
  fadeInCurve?: FadeCurve;
  fadeOutCurve?: FadeCurve;
  /** Duration-preserving transposition in cents (100 per semitone), an integer in ±2400. */
  pitch: number;
}

/** Audio fade shapes: the keyframe curves without Hold, rising from 0 to 1 (a fade-out runs them backward). */
export type FadeCurve = 'linear' | 'fast' | 'slow' | 'smooth' | 'sharp';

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
  /** Video: compositing depth; a track is a child of the nearest video track above with a smaller depth. Absent: 0. */
  compositeDepth?: number;
  /** Video Track FX: effects on the track's picture before it composites, animated in project time. */
  videoEffects?: Effect[];
  /** Audio Track FX: effects on the track's sound before its volume, animated in project time. */
  audioEffects?: AudioEffect[];
}

/** A named point on the timeline: an annotation and a snap target. */
export interface Marker {
  id: Id;
  time: Ticks;
  name: string;
}

/** Tracks are listed top to bottom; upper video tracks draw in front of lower ones. */
export interface Project {
  settings: ProjectSettings;
  assets: Readonly<Record<Id, Asset>>;
  tracks: Track[];
  /** Video Output FX: effects on the finished frame, animated in project time. */
  outputEffects?: Effect[];
  /** Timeline markers, sorted by time (equal times keep their order). */
  markers?: Marker[];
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

export function minEventLength(project: Project): Ticks {
  return frameTicks(project.settings.rate);
}

/** Longest the event may extend from its offset; Infinity for stills, generated media and looping media. */
export function sourceLimit(project: Project, e: TimelineEvent): Ticks {
  if (e.source.kind !== 'media') return Infinity;
  const asset = project.assets[e.source.assetId];
  if (!asset || asset.kind === 'image' || asset.loop) return Infinity;
  return asset.duration;
}

/** Where the media is read for source time `s`: wrapped into the file for looping assets. */
export function mediaTime(asset: Asset | undefined, s: Ticks): Ticks {
  if (!asset?.loop || asset.duration <= 0) return s;
  const r = s % asset.duration;
  return r < 0 ? r + asset.duration : r;
}

/** Displayed source size in pixels for Pan/Crop; generated media uses the frame size. */
export function sourceSize(project: Project, e: VideoEvent): [number, number] {
  if (e.source.kind === 'media') {
    const v = project.assets[e.source.assetId]?.video;
    if (v) return [v.width, v.height];
  }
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
