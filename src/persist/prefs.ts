/**
 * Application preferences (0.3.0): one schema for every global setting, its defaults, how stored
 * values are validated and migrated, and what the Settings window says about each. Preferences
 * belong to this browser, never to a project: a project's own settings (size, rate, ruler, the
 * missing plug-ins policy) live in the project and change through its history.
 *
 * Stored records carry `schema`. Records written by 0.2.8 and earlier have none (schema 1, the same
 * keys). Keys this version does not know, written by a newer SandBox, are kept and written back
 * unchanged, so opening an older SandBox in the same browser never erases a newer one's settings.
 */

import { RIPPLE_SCOPES, type RippleScope } from '../core/ripple.ts';
import { validSetups, type OutputSetup } from '../core/output.ts';
import { normalizeHex, type ThemeName } from '../ui/color.ts';

export type PreviewQuality = 'auto' | 'full' | 'half' | 'quarter';
/** Control size: compact (desktop, mouse), touch (larger targets), or chosen from the pointer. */
export type Density = 'auto' | 'compact' | 'touch';
/** What Space does while playing (0.3.2): pause where it is, or stop and go back to where that playback started. */
export type SpaceAction = 'pause' | 'stop';

export interface Prefs {
  /** Options › Enable Snapping (F8): magnetic alignment to snap targets. */
  snapping: boolean;
  previewQuality: PreviewQuality;
  /** Pan/Crop: width and height change together. */
  lockAspect: boolean;
  /** Options › Quantize to Frames (Alt+F8): edits land on frame boundaries (independent of snapping). */
  quantize: boolean;
  /** Audio-only edits land on samples even with Quantize to Frames (VEGAS: "Do not quantize to frames for audio-only edits"). */
  audioOnlyFree: boolean;
  /** Snap to Grid (Ctrl+F8). */
  snapGrid: boolean;
  /** Snap to Markers (Shift+F8). */
  snapMarkers: boolean;
  /** Snap to All Events (Ctrl+Shift+F8): event edges on every track, not only the edited event's own track. */
  snapAllEvents: boolean;
  /** Live preview of proposed changes in configuration windows. */
  livePreview: boolean;
  /** Video events' velocity envelopes are shown on the timeline (0.2.7). */
  showVelocity: boolean;
  /** Metronome during playback (never rendered). */
  metronome: boolean;
  /** Metronome level, linear. */
  metronomeVolume: number;
  /** Accent on the first beat of each measure. */
  metronomeAccent: boolean;
  /** Options › Ignore Event Grouping (Ctrl+Shift+U): edits act on events alone; groups are kept. */
  ignoreGrouping: boolean;
  /** Auto Ripple (Ctrl+L): deletes, cuts, pastes, inserts, trims and moves ripple what follows. */
  autoRipple: boolean;
  rippleScope: RippleScope;
  /** Bypass All Audio FX: track and event audio effects are left out of playback and renders until turned off. */
  bypassAudioFx: boolean;
  /** Time Stretch/Compress tool: dragging an event edge stretches it (as Ctrl+drag always does). */
  stretchTool: boolean;
  /** Project Media: entries sharing one file shown as one expandable group, or each on its own. */
  mediaView: 'grouped' | 'individual';
  /** View › Master Bus (0.2.4): the panel is shown (closing it never turns the bus off). */
  masterPanel: boolean;
  /** The Master Bus panel's width in pixels. */
  masterWidth: number;
  /** Master faders move together (keeping their balance). */
  faderLink: boolean;
  /** The meters' range: how many dB below full scale they show. */
  meterRange: number;
  /** Monitor Mono: playback folded to mono (never rendered). */
  monitorMono: boolean;
  /** Dim: playback lowered by `dimDb` (never rendered). */
  monitorDim: boolean;
  dimDb: number;
  /** Audio track headers show their meters (0.2.5). */
  audioTrackMeters: boolean;
  /** Kept render setups (0.2.6), and the one last used ('' for the project's own picture). */
  outputs: OutputSetup[];
  lastOutput: string;
  /** WAV's bits a sample, last chosen (0.2.7): 16, 24 or 32 (floating point). */
  wavBits: number;
  /** Video Preview: its status bar of project, preview and display sizes and frame statistics. */
  previewStatusBar: boolean;
  /** Video Preview overlays (preview only, never rendered or in snapshots): a grid and safe areas. */
  previewGrid: boolean;
  previewSafeAreas: boolean;
  /** 0.3.0: the interface's accent color (#rrggbb). Never changes rendered pictures. */
  accent: string;
  /** 0.3.4: the interface's colors: Dark (SandBox's own), Light, any background color, or what the device asks for. */
  theme: ThemeName;
  /** 0.3.4: the background the custom theme is worked out from (#rrggbb); kept while another theme is chosen. */
  background: string;
  /** 0.3.0: control size. */
  density: Density;
  /** 0.3.0: the Welcome window opens when SandBox starts. */
  showWelcome: boolean;
  /** 0.3.0: a notice when a newer SandBox has been published at this address (reads its own version file only). */
  updateNotices: boolean;
  /** 0.3.2: Space pauses playback (Play/Pause) or stops it and returns the cursor (Play/Stop). */
  spaceAction: SpaceAction;
  /** 0.3.2: the effect browsers show each component's description under the list. */
  showEffectDescriptions: boolean;
}

export const DEFAULT_ACCENT = '#769ddc';
/** Where a custom background starts: the dark theme's own, so choosing Custom changes nothing by itself. */
export const DEFAULT_BACKGROUND = '#191b1e';

export const DEFAULT_PREFS: Prefs = {
  snapping: true, previewQuality: 'auto', lockAspect: true,
  quantize: true, audioOnlyFree: true, snapGrid: false, snapMarkers: true, snapAllEvents: true,
  livePreview: true, showVelocity: true, metronome: false, metronomeVolume: 0.5, metronomeAccent: true,
  ignoreGrouping: false, autoRipple: false, rippleScope: 'tracks', bypassAudioFx: false,
  stretchTool: false, mediaView: 'grouped',
  masterPanel: true, masterWidth: 150, faderLink: true, meterRange: 60, monitorMono: false, monitorDim: false, dimDb: -20, audioTrackMeters: true, outputs: [], lastOutput: '', wavBits: 16,
  previewStatusBar: true, previewGrid: false, previewSafeAreas: false,
  accent: DEFAULT_ACCENT, theme: 'dark', background: DEFAULT_BACKGROUND, density: 'auto', showWelcome: true, updateNotices: true,
  spaceAction: 'pause', showEffectDescriptions: true,
};

/** The schema this version writes. 1: 0.2.8 and earlier (no field). */
export const PREFS_SCHEMA = 2;

const RIPPLE_VALUES = new Set<string>(RIPPLE_SCOPES.map((r) => r.value));
const ENUMS: Partial<Record<keyof Prefs, readonly unknown[]>> = {
  previewQuality: ['auto', 'full', 'half', 'quarter'],
  mediaView: ['grouped', 'individual'],
  meterRange: [36, 48, 60, 96],
  wavBits: [16, 24, 32],
  density: ['auto', 'compact', 'touch'],
  theme: ['dark', 'light', 'custom', 'system'],
  spaceAction: ['pause', 'stop'],
};
const RANGES: Partial<Record<keyof Prefs, readonly [number, number]>> = {
  masterWidth: [96, 600],
  dimDb: [-60, 0],
  metronomeVolume: [0, 1],
};

/** One stored value checked against its default's type, its choices and its range; undefined when unusable. */
export function validPref<K extends keyof Prefs>(key: K, v: unknown): Prefs[K] | undefined {
  const d = DEFAULT_PREFS[key];
  if (d === undefined || typeof v !== typeof d) return undefined;
  if (key === 'outputs') return validSetups(v) as Prefs[K];
  if (key === 'accent' || key === 'background') return (normalizeHex(v as string) ?? undefined) as Prefs[K] | undefined;
  if (typeof v === 'number' && !Number.isFinite(v)) return undefined;
  if (key === 'rippleScope' && !RIPPLE_VALUES.has(v as string)) return undefined;
  const choices = ENUMS[key];
  if (choices && !choices.includes(v)) return undefined;
  const range = RANGES[key];
  if (range && ((v as number) < range[0] || (v as number) > range[1])) return undefined;
  if (typeof v === 'string' && v.length > 200) return undefined;
  return v as Prefs[K];
}

/** Stored preferences, kept only where each value is usable (a damaged store falls back to defaults). */
export function validPrefs(stored: unknown): Partial<Prefs> {
  if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return {};
  const out: Partial<Record<keyof Prefs, unknown>> = {};
  for (const [k, v] of Object.entries(stored as Record<string, unknown>)) {
    if (!(k in DEFAULT_PREFS)) continue;
    const ok = validPref(k as keyof Prefs, v);
    if (ok !== undefined) out[k as keyof Prefs] = ok;
  }
  return out as Partial<Prefs>;
}

/** What a stored record holds: usable preferences, and the fields this version does not know (kept as they are). */
export interface StoredPrefs {
  prefs: Prefs;
  unknown: Record<string, unknown>;
  /** The record's schema: 1 for 0.2.8 and earlier, more than PREFS_SCHEMA when a newer SandBox wrote it. */
  schema: number;
  /** Stored values that were unusable and fell back to their defaults. */
  rejected: string[];
}

export function readPrefs(stored: unknown): StoredPrefs {
  const o = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored as Record<string, unknown> : {};
  const schema = typeof o.schema === 'number' && Number.isInteger(o.schema) && o.schema > 0 ? o.schema : 1;
  const valid = validPrefs(o);
  const unknown: Record<string, unknown> = {};
  const rejected: string[] = [];
  for (const [k, v] of Object.entries(o)) {
    if (k === 'schema') continue;
    if (!(k in DEFAULT_PREFS)) unknown[k] = v;
    else if (!(k in valid)) rejected.push(k);
  }
  return { prefs: { ...DEFAULT_PREFS, ...valid }, unknown, schema, rejected };
}

/** The record to store: the preferences, the newer fields kept, and the schema (never lower than what was read). */
export function prefsRecord(prefs: Prefs, unknown: Record<string, unknown> = {}, schema = PREFS_SCHEMA): Record<string, unknown> {
  return { ...unknown, ...prefs, schema: Math.max(PREFS_SCHEMA, schema) };
}

export type SettingsGroup = 'appearance' | 'general' | 'editing' | 'preview' | 'audio' | 'rendering' | 'workspace' | 'storage';

export const SETTINGS_GROUPS: readonly { id: SettingsGroup; label: string }[] = [
  { id: 'appearance', label: 'Appearance' },
  { id: 'general', label: 'General' },
  { id: 'editing', label: 'Editing' },
  { id: 'preview', label: 'Preview & Performance' },
  { id: 'audio', label: 'Audio' },
  { id: 'rendering', label: 'Import & Rendering' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'storage', label: 'Storage & Recovery' },
];

/** Where a setting's effect reaches: what is shown or heard while editing, or the rendered file. */
export type PrefReach = 'interface' | 'editing' | 'monitor' | 'output';

export interface PrefMeta {
  group: SettingsGroup;
  label: string;
  description: string;
  reach: PrefReach;
  /** Where else it is set (menus, toolbar), so the two can be found together. */
  also?: string;
  /** Labels of a choice's values. */
  options?: readonly { value: string | number; label: string }[];
  /** A number's unit, step, range and display factor (stored × factor = shown). */
  number?: { unit: string; step: number; min: number; max: number; factor?: number; digits?: number };
  keywords?: string;
}

/**
 * What the Settings window shows for each preference. Every key of `Prefs` is either here or in
 * `MANAGED_ELSEWHERE` (a test checks it), so no preference is left without a place to change it.
 */
export const PREF_META: Partial<Record<keyof Prefs, PrefMeta>> = {
  theme: { group: 'appearance', label: 'Theme', reach: 'interface', description: 'The colors of the whole editor. Pictures, effects, renders, and the colors of tracks and events are the same in every theme.', options: [{ value: 'dark', label: 'Dark' }, { value: 'light', label: 'Light' }, { value: 'custom', label: 'Custom background' }, { value: 'system', label: 'Same as this device' }], keywords: 'dark light mode custom background colour color system appearance skin' },
  background: { group: 'appearance', label: 'Background color', reach: 'interface', description: 'Any color. Panels, fields, lines and text are worked out from it so that everything stays readable, on light, dark and vivid colors alike. Choosing one turns the Custom background theme on; the color is kept when you go back to another theme.', keywords: 'theme colour color custom rgb hex panel' },
  accent: { group: 'appearance', label: 'Accent color', reach: 'interface', description: 'The color of selections, focus, active switches and primary buttons. Pictures, effects and track colors never change with it.', keywords: 'theme colour color highlight' },
  density: { group: 'appearance', label: 'Control size', reach: 'interface', description: 'Compact suits a mouse; Touch makes buttons, fields and menus larger for fingers and pens. Automatic picks Touch when the device has no mouse.', options: [{ value: 'auto', label: 'Automatic' }, { value: 'compact', label: 'Compact' }, { value: 'touch', label: 'Touch' }], keywords: 'scale size density tablet phone finger large' },
  showWelcome: { group: 'general', label: 'Show the Welcome window at startup', reach: 'interface', description: 'Open, create or recover a project from one place when SandBox starts. Help › Welcome opens it at any time.', keywords: 'start startup launch' },
  updateNotices: { group: 'general', label: 'Tell me when a newer SandBox is available', reach: 'interface', description: 'Checks this site\'s own version file now and then. Nothing reloads by itself: you choose when, after saving.', keywords: 'update version reload' },
  livePreview: { group: 'general', label: 'Live Preview of proposed changes', reach: 'editing', also: 'Options menu', description: 'Windows that configure something show their changes in the preview and timeline before you apply them.' },
  quantize: { group: 'editing', label: 'Quantize to Frames', reach: 'editing', also: 'Options menu, toolbar, Alt+F8', description: 'Moves, trims and splits land on frame boundaries.' },
  audioOnlyFree: { group: 'editing', label: 'Free audio-only edits', reach: 'editing', also: 'Options menu', description: 'Edits that touch only audio land on samples even with Quantize to Frames on.' },
  snapping: { group: 'editing', label: 'Enable Snapping', reach: 'editing', also: 'Options menu, timeline toolbar, F8', description: 'Edges and the cursor are pulled to nearby snap targets. Shift while dragging inverts it.' },
  snapGrid: { group: 'editing', label: 'Snap to Grid', reach: 'editing', also: 'Options menu, Ctrl+F8', description: 'The grid lines (Project Properties › Ruler) are snap targets.' },
  snapMarkers: { group: 'editing', label: 'Snap to Markers', reach: 'editing', also: 'Options menu, Shift+F8', description: 'Markers and region edges are snap targets.' },
  snapAllEvents: { group: 'editing', label: 'Snap to All Events', reach: 'editing', also: 'Options menu, Ctrl+Shift+F8', description: 'Event edges on every track are snap targets, not only on the edited event\'s own track.' },
  ignoreGrouping: { group: 'editing', label: 'Ignore Event Grouping', reach: 'editing', also: 'Options menu, Ctrl+Shift+U', description: 'Edits act on events alone; groups are kept.' },
  autoRipple: { group: 'editing', label: 'Auto Ripple', reach: 'editing', also: 'Options menu, timeline toolbar, Ctrl+L', description: 'Deletes, cuts, pastes, inserts, trims and moves shift what follows.' },
  rippleScope: { group: 'editing', label: 'Auto Ripple mode', reach: 'editing', also: 'Options menu', description: 'What Auto Ripple moves along.', options: RIPPLE_SCOPES.map((r) => ({ value: r.value, label: r.label })) },
  stretchTool: { group: 'editing', label: 'Time Stretch/Compress tool', reach: 'editing', also: 'timeline toolbar', description: 'Dragging an event\'s edge stretches it instead of trimming (Ctrl+drag always does).' },
  showVelocity: { group: 'editing', label: 'Show event velocity envelopes', reach: 'interface', also: 'View menu', description: 'The lines on video events that set how fast their media runs.' },
  mediaView: { group: 'editing', label: 'Project Media view', reach: 'interface', also: 'Project Media pane', description: 'Entries that read one file shown together as a group, or each on its own.', options: [{ value: 'grouped', label: 'Grouped' }, { value: 'individual', label: 'Individual' }] },
  lockAspect: { group: 'editing', label: 'Pan/Crop: lock box aspect', reach: 'editing', also: 'Pan/Crop window', description: 'Width and height change together (Shift inverts while dragging).' },
  spaceAction: { group: 'preview', label: 'Space bar during playback', reach: 'editing', also: 'Video Preview transport', description: 'Play/Pause: Space pauses where playback is. Play/Stop: Space stops and returns the cursor to where that playback started. The Stop button always returns there.', options: [{ value: 'pause', label: 'Play/Pause' }, { value: 'stop', label: 'Play/Stop' }], keywords: 'spacebar space play pause stop transport return cursor' },
  previewQuality: { group: 'preview', label: 'Preview quality', reach: 'interface', also: 'Video Preview toolbar', description: 'How large the preview is composed. Automatic fits the preview\'s size; renders are always full quality.', options: [{ value: 'auto', label: 'Automatic' }, { value: 'full', label: 'Full' }, { value: 'half', label: 'Half' }, { value: 'quarter', label: 'Quarter' }], keywords: 'performance speed resolution' },
  previewStatusBar: { group: 'preview', label: 'Preview status bar', reach: 'interface', also: 'Video Preview toolbar', description: 'Project, preview and display sizes and frame statistics under the preview.' },
  previewGrid: { group: 'preview', label: 'Preview grid', reach: 'interface', also: 'Video Preview toolbar', description: 'A grid over the preview. Never rendered or in snapshots.' },
  previewSafeAreas: { group: 'preview', label: 'Preview safe areas', reach: 'interface', also: 'Video Preview toolbar', description: 'Action- and title-safe frames over the preview. Never rendered or in snapshots.' },
  bypassAudioFx: { group: 'audio', label: 'Bypass All Audio FX', reach: 'output', also: 'Options menu', description: 'Leaves event, track and master audio effects out of playback and renders until turned off. Affects rendered files.' },
  monitorMono: { group: 'audio', label: 'Monitor in mono', reach: 'monitor', also: 'Master Bus panel', description: 'Playback folded to mono. Heard only, never rendered.' },
  monitorDim: { group: 'audio', label: 'Dim', reach: 'monitor', also: 'Master Bus panel', description: 'Playback lowered by the dim level. Heard only, never rendered.' },
  dimDb: { group: 'audio', label: 'Dim level', reach: 'monitor', description: 'How much Dim lowers playback.', number: { unit: 'dB', step: 1, min: -60, max: 0, digits: 0 } },
  metronome: { group: 'audio', label: 'Metronome', reach: 'monitor', also: 'Options menu, toolbar', description: 'Clicks at the project tempo during playback. Heard only, never rendered.' },
  metronomeVolume: { group: 'audio', label: 'Metronome volume', reach: 'monitor', also: 'Options › Metronome Volume and Accent', description: 'The clicks\' level.', number: { unit: '%', step: 1, min: 0, max: 100, factor: 100, digits: 0 } },
  metronomeAccent: { group: 'audio', label: 'Accent the first beat', reach: 'monitor', also: 'Options › Metronome Volume and Accent', description: 'The first beat of each measure clicks higher.' },
  faderLink: { group: 'audio', label: 'Link master faders', reach: 'editing', also: 'Master Bus panel', description: 'The left and right master faders move together, keeping their balance.' },
  meterRange: { group: 'audio', label: 'Meter range', reach: 'interface', also: 'Master Bus panel', description: 'How far below full scale the meters show.', options: [36, 48, 60, 96].map((v) => ({ value: v, label: `${v} dB` })) },
  audioTrackMeters: { group: 'audio', label: 'Audio track meters', reach: 'interface', also: 'View menu', description: 'Peak meters in the audio track headers.' },
  wavBits: { group: 'rendering', label: 'WAV bit depth', reach: 'output', also: 'Render As window', description: 'The bit depth Render As starts with for WAV files.', options: [{ value: 16, label: '16-bit' }, { value: 24, label: '24-bit' }, { value: 32, label: '32-bit floating point' }] },
  showEffectDescriptions: { group: 'workspace', label: 'Show effect descriptions', reach: 'interface', also: 'the options menu of the Video FX, Audio FX, Transitions, Media Generators and Compositors tabs', description: 'What each component does, under the list of the effect browsers. Hiding it leaves more room for the list and the presets; the Apply row stays.', keywords: 'effect browser organizer description text hide clutter' },
  masterPanel: { group: 'workspace', label: 'Show the Master Bus panel', reach: 'interface', also: 'View menu', description: 'Hiding the panel never turns the bus off.' },
};

/** Preferences set by their own controls elsewhere in Settings (render setups, layouts) or recorded as a side effect. */
export const MANAGED_ELSEWHERE: readonly (keyof Prefs)[] = ['outputs', 'lastOutput', 'masterWidth'];
