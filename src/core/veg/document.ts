/**
 * The intermediate VEGAS document: what a `.veg` file says, in the file's own
 * terms and units, before any SandBox interpretation. Times are the file's
 * 100-nanosecond units as bigint; sizes and layouts are kept so that every
 * value can be traced to its record. See `docs/veg-format.md`.
 */

import type { NativeMask } from '../model.ts';

/** A plug-in parameter's value as the file holds it. */
export type VegValue = { kind: 'number'; value: number } | { kind: 'integer'; value: number } | { kind: 'numbers'; value: number[] } | { kind: 'text'; value: string };

export interface VegParamKey {
  /** Frames from the effect's start (OFX hosts count in frames). */
  frame: number;
  interpolation: number;
  value: number[];
  /** A text parameter's value at the key (0.2.6; `value` is empty). */
  text?: string;
}

/** A keyframe of a plug-in stored in the file's own (non-OFX) layout. */
export interface VegNativeKey {
  /** 100 ns from the event's (or the track's) start. */
  time: bigint;
  curve: number;
  data: Uint8Array;
}

export type VegEffectLayout = 'ofx' | 'native' | 'native-legacy' | 'unknown';

export interface VegEffect {
  layout: VegEffectLayout;
  /** The structure's own size field: 0x30 (OFX host), 0x38 (native), 0x34 (native, VEGAS 8). */
  structSize: number;
  /** OFX: the plug-in id (`com.sonycreativesoftware:invert`); native: the class GUID. */
  plugin: string;
  preset: string;
  bypass: boolean;
  /** An event effect that runs before Pan/Crop. */
  beforePanCrop: boolean;
  /** OFX context: 2 filter, 5 transition, 11 generator (as observed). */
  context: number;
  params: [string, VegValue][];
  keys: [string, VegParamKey[]][];
  /** Parameters whose record fits no known layout: their bytes as stored (0.2.6). */
  unread?: [string, Uint8Array][];
  /** Native layouts: the plug-in's private settings record and its keyframes. */
  data?: Uint8Array;
  nativeKeys: VegNativeKey[];
  /** The record was consumed exactly by its layout (strong evidence the layout is right). */
  exact: boolean;
  raw: { flags: number; field30?: number; instance?: number };
}

/** An audio plug-in of a chain (event, track or bus): DirectX/VST class, its name as the file has it, its settings. */
export interface VegAudioFx {
  plugin: string;
  name: string;
  bypass: boolean;
  /** The plug-in's settings (format GUID first); the item's whole payload where it could not be read (`unread`). */
  settings: Uint8Array;
  /** From the list of items VEGAS 5 writes instead of one chain record (0.3.4). */
  item?: {
    /** Where its chunk starts in the file. */
    at: number;
    /** The words at 0x08 and 0x10, 0 in every item seen; what they mean is not known (not taken for bypass). */
    words: [number, number];
    /** Bytes of the settings the item states but its chunk does not hold. */
    missing: number;
  };
  /** Why the item could not be read. */
  unread?: string;
}

export interface VegEnvelope {
  kind: number;
  /** From the list of an event's fade-out (0.2.7). */
  exit?: true;
  points: { time: bigint; value: number; curve: number }[];
}

export interface VegPanCropKey {
  time: bigint;
  curve: number;
  width: number;
  height: number;
  cx: number;
  cy: number;
  /** As stored (radians: values seen are fractions of π and match VEGAS's degrees ÷ 57.3). */
  angle: number;
  px: number;
  py: number;
  smoothness: number;
}

export interface VegPanCrop {
  keepAspect: boolean;
  fill: boolean;
  /** The media size the keys are expressed in. */
  size: [number, number];
  keys: VegPanCropKey[];
  /** The record has mask keyframes. */
  masks: boolean;
  /** The masks as read (0.2.2), when the record has any. */
  mask?: NativeMask;
}

export interface VegTake {
  mediaId: number;
  stream: number;
  /** Source time at the event's start. */
  offset: bigint;
  /** What the file calls the rest of the media after `offset` (descriptive; not used for timing). */
  remain: bigint;
  name: string;
}

export interface VegEvent {
  id: bigint;
  /** 2 audio, 3 video (the track kinds). */
  kind: number;
  flags: number;
  start: bigint;
  length: bigint;
  name: string;
  /** Playback rate (1 normal). */
  rate: number;
  activeTake: number;
  takes: VegTake[];
  /** Event level: audio volume, video opacity. */
  level: number;
  /** Audio Normalize is on: the gain it applies (on top of the level). */
  normalize?: number;
  fadeIn: bigint;
  fadeOut: bigint;
  /** Fade-in, fade-out and their reciprocal curves, as the file numbers them. */
  curves: [number, number, number, number];
  audio?: { channels: number; flags: number; method: number; pitch: number; structSize: number; lockToStretch?: number; /** The record's bytes after the pitch, in hex (0.3.4). */ rest?: string };
  video?: { flags: number; keepAspect: boolean; undersample: number; transitionIn?: VegEffect; transitionOut?: VegEffect; /** Records after the first of an edge, which no known project has (0.2.7). */ moreTransitions?: { exit: boolean; fx: VegEffect }[] };
  panCrop?: VegPanCrop;
  effects: VegEffect[];
  audioFx: VegAudioFx[];
  /** An audio FX chain was present but could not be read. */
  audioFxUnread: boolean;
  envelopes: VegEnvelope[];
  headerSize: number;
}

export interface VegTrack {
  kind: number;
  name: string;
  flags: number;
  headerSize: number;
  volume?: number;
  pan?: number;
  /** The audio track settings item's size, and its word at 0x1FC read as polarity (0.2.2; see veg-format.md). */
  audioSettingsSize?: number;
  invertPhase?: boolean;
  compositeMode?: number;
  /** Custom compositing (mode 0xFFFFFFFF): the compositor plug-in's class, from the video track block (0x6C). */
  compositor?: string;
  compositeLevel?: number;
  compositeDepth?: number;
  effects: VegEffect[];
  /** Track FX of the second list: those after the Composite point (a compositor plug-in there composites the track). */
  postEffects: VegEffect[];
  audioFx: VegAudioFx[];
  audioFxUnread: boolean;
  /** Effects of the older item list that were left out because the file also holds a chain record for the track (0.3.4). */
  audioFxOlder?: VegAudioFx[];
  envelopes: VegEnvelope[];
  /** Track Motion and Parent Motion records (video tracks), when present. */
  motion?: VegMotion;
  parentMotion?: VegMotion;
  events: VegEvent[];
}

/**
 * A Track Motion keyframe as the file holds it: 4-component vectors of
 * doubles (the 2D values in the first two; see docs/veg-format.md for what
 * each is known or inferred to be). Halo keys (2D Shadow, 2D Glow) also hold
 * a color (blue, green, red, alpha floats), a blur and an intensity.
 */
export interface VegMotionKey {
  /** The key record's own size field. */
  size: number;
  curve: number;
  /** 100 ns from the project's start. */
  time: bigint;
  pivot: number[];
  position: number[];
  scale: number[];
  rotation: number[];
  /** The vector at 0x90 (observed (1, 0, 0, 0)); not interpreted. */
  extra: number[];
  smoothness: number;
  color?: [number, number, number, number];
  blur?: number;
  intensity?: number;
}

export interface VegMotion {
  headerSize: number;
  /** Switch word: 0x08 2D Shadow on, 0x10 2D Glow on (BananaV's reading); others kept. */
  flags: number;
  /** The project shape the record was made for (width over height). */
  aspect: number;
  /** Position, 2D Shadow, 2D Glow. */
  lists: VegMotionKey[][];
  /** The whole record, kept for later interpretation. */
  bytes: Uint8Array;
  /** Every list and key was read to the end of the record (trailing zero padding allowed). */
  exact: boolean;
}

export interface VegSubclip {
  path: string;
  start: bigint;
  length: bigint;
  reverse: boolean;
  /** The bracketed fields after the path, as text. */
  fields: string[];
}

export interface VegGenerator {
  /** The plug-in's name as the file writes it ("Sony Solid Color"). */
  name: string;
  duration: bigint;
  width: number;
  height: number;
  effect?: VegEffect;
}

export interface VegMedia {
  id: number;
  path: string;
  generated: boolean;
  subclip?: VegSubclip;
  generator?: VegGenerator;
  structSize: number;
}

export interface VegMarker {
  time: bigint;
  length: bigint;
  region: boolean;
  label: string;
}

export interface VegSettings {
  width: number;
  height: number;
  fps: number;
  pixelAspect: number;
  pixelFormat: number;
  sampleRate: number;
  timecode: number;
  bpm: number;
  beatsPerMeasure: number;
  beatNote: number;
  /** Size of the project's video settings structure (0x138 in VEGAS 8 … 0x358 in Pro 23). */
  videoItemSize: number;
}

export interface VegIssue {
  /** Where: 'event 12 of track 3', 'media 7'… */
  where: string;
  message: string;
}

/** The Master Bus record (0.2.5): its two fader gains (linear), its mute word and the whole record. */
export interface VegMaster { left: number; right: number; muted: boolean; data: Uint8Array }

export interface VegDocument {
  /** The project format version (0x080000 VEGAS 8, 0x0B0100 Pro 11, 0x0C0000 Pro 12…). */
  version: number;
  settings: VegSettings;
  media: VegMedia[];
  tracks: VegTrack[];
  groups: bigint[][];
  markers: VegMarker[];
  outputFx: VegEffect[];
  master?: VegMaster;
  /** Records that could not be read; the rest of the project is still interpreted. */
  issues: VegIssue[];
  chunks: number;
}

/** The VEGAS release a format version comes from, as far as the corpus and BananaV's notes establish. */
export function versionLabel(v: number): string {
  const major = v >>> 16;
  const minor = (v >>> 8) & 0xff;
  const name = major >= 22 ? `VEGAS Pro ${major + 1}` : major >= 14 ? `VEGAS Pro ${major}` : major >= 9 ? `Vegas Pro ${major}` : `Vegas ${major}`;
  return `${name}${minor ? `.${minor}` : ''} (format 0x${v.toString(16).toUpperCase().padStart(6, '0')})`;
}
