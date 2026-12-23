/**
 * Multitrack timeline: DOM track headers plus one canvas for the ruler and
 * events. Only visible events are drawn. Drags run as history transactions,
 * each recomputed from the state at drag start so one drag is one undo step.
 */

import { onAppearance, theme, touchDensity } from './theme.ts';
import { longPressedAt } from './touch.ts';
import { formatPitch, type App } from '../app.ts';
import type { AudioEvent, Id, Marker, Project, TimelineEvent, Track, TrackType, VideoEvent } from '../core/model.ts';
import { AUDIO_CHANNELS, animTime, entryName, eventEnd, findEvent, eventLoop, markerEnd, minEventLength, projectEnd, sourceBase, sourceRange } from '../core/model.ts';
import { waveRange } from '../media/peaks.ts';
import { isNeutralMotion } from '../core/motion.ts';
import { rippleMove, rippleTrim } from '../core/ripple.ts';
import { addTake, cycleTakes, deleteTake, renameTake, switchTake, withVelocity } from '../core/edit.ts';
import { insertKey } from '../core/anim.ts';
import { velocityAt, type VelocityPoint } from '../core/velocity.ts';
import { promptName, velocityPointDialog } from './trackUi.ts';
import { PAN_CROP, contentRoom, setPreservePitch, setStretch, setRate, setReverse, stretchEvents, updateEvent, expandGroups, insertText, moveEvents, moveTrack, setAudioFade, setEventLevels, setTrackGroup, updateTrackEnvelope, setCrossfade, setFade, setTrack, setTransition, trimEvents, updateMarkers } from '../core/edit.ts';
import { chainOf, crossfadePartner, explicitFades, fadeShape, fadeSpecs } from '../core/timeline.ts';
import { formatRuler, gridLines, gridOf, measureTicks, beatTicks, nearestGrid, rulerOf, spacingTicks } from '../core/timing.ts';
import { isEffectKind } from '../core/effects.ts';
import { STRETCH_METHODS, methodOf } from '../core/stretch.ts';
import { editItems, pasteAttributesItem, selectItems, streamItems, subclipItems, switchItems } from './eventMenus.ts';
import { subclipById } from '../core/subclips.ts';
import { TRACK_AUDIO_FX, isAudioEffectKind } from '../core/audioEffects.ts';
import { GENERATOR_INFO, isGeneratorKind } from '../core/generators.ts';
import { componentById, PITCH_SHIFT_ID } from '../core/components.ts';
import { eventFades, eventsInRange, videoFades } from '../core/timeline.ts';
import { TRANSITION_INFO, TRANSITION_KINDS, createTransition, isTransitionKind } from '../core/transitions.ts';
import { TICKS_PER_SECOND, nominalFrameTicks, parseTimecode, snapToFrame, type Ticks } from '../core/time.ts';
import { COMPOSITE_HELP, COMPOSITE_LABELS, COMPOSITE_MENU, canMakeChild, canMakeParent, compositingFamily, isCompositingParent, parentMode, trackDepth, trackMode, type CompositeMode } from '../core/compositing.ts';
import { dbField, fmt, h, icon, iconButton, numberControl, parseNumber, type NumberControl } from './dom.ts';
import { TrackMeters } from './trackMeters.ts';
import { PAN_MODES, PAN_MODE_LABELS } from '../core/audioEffects.ts';
import { closedMenu, showMenu, type MenuItem } from './menu.ts';
import { anchorAt, anchoredRange, resolveAnchor, type SelectionAnchor } from '../core/selection.ts';
import { ENVELOPE_COLORS, activeCompositor, envelopeFromUnit, envelopePointDialog, envelopeUnit, envelopeValueAt, formatEnvelopeValue, trackMenuItems } from './trackUi.ts';
import { COMPOSITOR_INFO, COMPOSITOR_KINDS, compositorKindOf, createCompositor } from '../core/compositors.ts';
import { ENVELOPE_INFO, addEnvelopePoint, createEnvelope, envelopeAt, removeEnvelopePoints, setEnvelopeInterp, setEnvelopePoint, type EnvelopeKind } from '../core/envelopes.ts';
import { INTERPS, INTERP_LABELS } from '../core/anim.ts';
import { userPresetById } from '../persist/userPresets.ts';

/** The marker bar above the ruler. */
const MARKER_BAR = 16;
/** Bottom of the header (marker bar and ruler); tracks start below it. */
const RULER = 44;
const RULER_TOP = MARKER_BAR;
const EDGE = 6;
/** Event edges are this wide for a finger (0.3.0). */
const TOUCH_EDGE = 16;
/** Height of an event's head strip (its name and buttons). */
const EVENT_HEAD = 15;
const SNAP_PX = 8;
/** Audio fade handles: the top corners of an audio event. */
const FADE_GRIP = 8;
export const ASSET_MIME = 'application/x-sandbox-asset';
/** What dragged data of a subclip starts with, before its id (0.3.4). */
export const SUBCLIP_DATA = 'subclip:';
/** A component from the organizer: JSON `{ id, preset }` (a bare effect kind is accepted too). */
export const FX_MIME = 'application/x-sandbox-fx';
/** Extra drag data types naming the component type, so drag-over can tell targets apart. */
export const GEN_TYPE = 'application/x-sandbox-kind-generator';
export const AUDIO_TYPE = 'application/x-sandbox-kind-audio';
export const TRANSITION_TYPE = 'application/x-sandbox-kind-transition';
export const COMPOSITOR_TYPE = 'application/x-sandbox-kind-compositor';
/** Bottom of the time selection bar at the top of the ruler. */
const SEL_BAR = RULER_TOP + 9;
/** A track row in a collapsed track group (its header shows one row of controls). */
const COLLAPSED_ROW = 22;
const TOUCH_COLLAPSED_ROW = 40;
/** Envelope point handles (half size) and how near the pointer must be to a point or a line. */
const ENV_POINT = 3.5;
const ENV_NEAR = 5;
/** The velocity a video event's height shows, bottom to top. */
const VELOCITY_SHOWN: [number, number] = [-1, 3];

/** A component dragged from the organizer. */
export function readComponent(data: string): { id: string; preset: number; user?: string } | null {
  if (!data) return null;
  if (isEffectKind(data)) return { id: data, preset: 0 };
  try {
    const v = JSON.parse(data) as { id?: unknown; preset?: unknown; user?: unknown };
    if (typeof v.id !== 'string' || !componentById(v.id)) return null;
    // A user preset travels by its stable id (0.2.2), never by its place in a list.
    return { id: v.id, preset: Number.isInteger(v.preset) ? (v.preset as number) : 0, ...(typeof v.user === 'string' ? { user: v.user } : {}) };
  } catch { return null; }
}

/** Markers with times in [t0, t1] (the list is sorted by time). */
function markersNear(markers: readonly Marker[], t0: Ticks, t1: Ticks): Marker[] {
  let lo = 0;
  let hi = markers.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (markers[mid].time < t0) lo = mid + 1; else hi = mid; }
  const out: Marker[] = [];
  for (let i = lo; i < markers.length && markers[i].time <= t1; i++) out.push(markers[i]);
  return out;
}

function allEventsIn(p: Project, ids: readonly Id[]): TimelineEvent[] {
  const set = new Set(ids);
  const out: TimelineEvent[] = [];
  for (const t of p.tracks) for (const e of t.events) if (set.has(e.id)) out.push(e);
  return out;
}

const C = {
  // The rows, rulers and marks between events follow the theme (Settings › Appearance).
  get bg() { return theme.s.bg; },
  get laneA() { return theme.s.laneA; },
  get laneB() { return theme.s.laneB; },
  get line() { return theme.s.line; },
  get ruler() { return theme.s.panel; },
  get text() { return theme.s.text; },
  get dim() { return theme.s.dim; },
  /** The accent as lines and marks on the rows. */
  get accent() { return theme.ink; },
  /** The accent as a fill (the selected event's label bar, active event buttons). */
  get fill() { return theme.fill; },
  video: '#35507a',
  videoHead: '#46699e',
  text_: '#5a4c7c',
  textHead: '#7563a0',
  audio: '#2f5a50',
  audioHead: '#3e7668',
  wave: '#9fd6c4',
  missing: '#7a3434',
  get marker() { return theme.s.marker; },
  velocity: '#d9d36a',
  get region() { return theme.s.region; },
  /** Light text and marks on events, whose colors are the project's and the same in every theme; the dark they are mixed toward. */
  onEvent: '#e5e7ea',
  under: '#191b1e',
};

/** The colors an event is drawn with: its body, label bar, label text and waveform. */
interface EventPalette { body: string; head: string; text: string; wave: string }

const DEFAULT_PALETTES: Record<'video' | 'text' | 'audio', EventPalette> = {
  video: { body: C.video, head: C.videoHead, text: C.onEvent, wave: C.wave },
  text: { body: C.text_, head: C.textHead, text: C.onEvent, wave: C.wave },
  audio: { body: C.audio, head: C.audioHead, text: C.onEvent, wave: C.wave },
};
const trackPalettes = new Map<string, EventPalette>();

const rgbOf = (hex: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
const hexOf = (c: number[]): string => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
const mixRgb = (a: number[], b: number[], t: number) => a.map((v, i) => v + (b[i] - v) * t);
/** WCAG relative luminance of an sRGB color. */
const luminance = (c: number[]) => {
  const [r, g, b] = c.map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

/**
 * The palette of an event on a track with a display color (presentation only):
 * the whole body and label bar take the track's color, darkened (alike in
 * every theme) so thumbnails, waveforms and lines stay readable; the label text is
 * light or dark, whichever contrasts more with the bar.
 */
function eventPalette(track: Track, kind: 'video' | 'text' | 'audio'): EventPalette {
  if (!track.color) return DEFAULT_PALETTES[kind];
  const key = `${track.color}|${kind}`;
  let p = trackPalettes.get(key);
  if (!p) {
    const c = rgbOf(track.color);
    const bg = rgbOf(C.under);
    // Generated media keeps a slightly lighter body than media of the same track, as without a color.
    const head = mixRgb(c, bg, kind === 'text' ? 0.12 : 0.22);
    const body = mixRgb(c, bg, kind === 'text' ? 0.42 : 0.5);
    const light = rgbOf(C.onEvent);
    const dark = rgbOf('#10141a');
    const lh = luminance(head);
    p = {
      body: hexOf(body),
      head: hexOf(head),
      text: contrast(lh, luminance(light)) >= contrast(lh, luminance(dark)) ? C.onEvent : '#10141a',
      wave: hexOf(mixRgb(c, light, 0.55)),
    };
    trackPalettes.set(key, p);
  }
  return p;
}

/**
 * Row heights: a video track has a third row for compositing (mode, parent/child). Touch-sized
 * controls (0.3.2) need taller rows: three rows of 30 px controls in every header. `rowH` is the one
 * source of these heights; the headers, the lanes, hit-testing, drop targets and the scroll extent
 * all read it, so a header's controls always stay inside its own row.
 */
export const VIDEO_TRACK_HEIGHT = 84;
export const AUDIO_TRACK_HEIGHT = 74;
export const TOUCH_TRACK_HEIGHT = 110;
/** The first track of a track group also shows the group's bar (a compact video row already has room for it). */
const GROUP_BAR = 10;
const TOUCH_GROUP_BAR = 24;
const trackHeight = (t: Track, touch: boolean) => (touch ? TOUCH_TRACK_HEIGHT : t.type === 'video' ? VIDEO_TRACK_HEIGHT : AUDIO_TRACK_HEIGHT);
/** Indentation of a compositing child's header per level. */
const INDENT = 10;

/** What a snapped position aligned to, for the indicator. */
interface SnapHit {
  /** Where the target is. */
  t: Ticks;
  /** Where the edit lands: differs from `t` when Quantize to Frames moved it off an off-frame target (drawn dashed). */
  placed: Ticks;
  kind: 'cursor' | 'event' | 'grid' | 'marker' | 'selection' | 'start';
  /** For event edges: the track the edge is on (the indicator is drawn on that track only). */
  trackId?: Id;
}

type Drag =
  | { kind: 'move'; base: Project; ids: Id[]; x0: number; y0: number; startTrack: number; type: TrackType; started: boolean; anchor: TimelineEvent; clickT: Ticks; video: boolean; shiftClick: 'range' | 'add-range' | null }
  | { kind: 'trim'; base: Project; ids: Id[]; edge: 'start' | 'end'; x0: number; anchor: TimelineEvent; video: boolean }
  /** Time Stretch/Compress (Ctrl+drag an edge, or the tool): the edge moves, the source read stays; a Ctrl+click without a drag toggles the selection. */
  | { kind: 'stretch'; base: Project; ids: Id[]; edge: 'start' | 'end'; x0: number; anchor: TimelineEvent; video: boolean; started: boolean; toggle: boolean }
  /** An audio event's fade handle: the fade of every selected audio event follows. */
  | { kind: 'fade'; base: Project; ids: Id[]; edge: 'in' | 'out'; x0: number; anchor: AudioEvent }
  | { kind: 'marker'; id: Id; x0: number; base: Ticks; length: Ticks; part: 'all' | 'start' | 'end'; started: boolean; project?: Project }
  | { kind: 'scrub' }
  | { kind: 'band'; x0: number; y0: number; x1: number; y1: number; additive: boolean; base: Set<Id> }
  /** Time selection on the ruler: created from `anchor`, an edge resized, or moved whole. */
  | { kind: 'range'; mode: 'new' | 'start' | 'end' | 'move'; x0: number; anchor: Ticks; started: boolean; base: [Ticks, Ticks] | null }
  /** A track envelope point (0.2.2): its time between its neighbors and its value. */
  | { kind: 'env'; base: Project; trackId: Id; env: EnvelopeKind; time0: Ticks; x0: number; y0: number; started: boolean; lo: Ticks; hi: Ticks }
  /** A point of a video event's velocity envelope (0.2.7), in the event's animation time. */
  | { kind: 'velocity'; base: Project; id: Id; time0: Ticks; x0: number; y0: number; started: boolean; lo: Ticks; hi: Ticks }
  /** An event's opacity (video) or gain (audio) line (0.2.2): every selected event of its type follows. */
  | { kind: 'level'; base: Project; ids: Id[]; video: boolean; y0: number; u0: number; gain0: number; span: number; anchor: TimelineEvent; started: boolean };

/**
 * The timeline's two tools (0.3.3). The Edit tool edits as the timeline always has. With the Selection
 * tool, one finger (or a click) on the event lanes only selects: a tap adds or takes out an event
 * (Ctrl+click), a drag from anywhere draws the selection box (the band; Ctrl's with Add), and with
 * Range a first and a last tap select everything between (Shift+click; Ctrl+Shift+click with Add).
 */
export type TimelineTool = 'edit' | 'select';

/** How far a press may move and still be a tap (CSS pixels): a finger, or a mouse or pen. */
const TAP_SLOP = 10;
const CLICK_SLOP = 4;

export class TimelineView {
  /** Zoom controls, shown by the timeline toolbar under the track headers. */
  readonly zoomBar: HTMLElement;
  readonly el: HTMLElement;
  private headers: HTMLElement;
  private meters: TrackMeters;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private pxPerSecond = 80;
  private scrollT = 0;
  private scrollY = 0;
  private drag: Drag | null = null;
  private snapHit: SnapHit | null = null;
  /** Shift held during a drag: snapping is temporarily inverted (VEGAS). */
  private shiftHeld = false;
  /** While a finger drags on the timeline: a button for another finger, which turns snapping round as Shift does. */
  private chipHeld = false;
  private lastMove: PointerEvent | null = null;
  private snapChip: HTMLButtonElement | null = null;

  private showSnapChip(on: boolean): void {
    if (!on) { this.chipHeld = false; this.lastMove = null; if (this.snapChip) this.snapChip.hidden = true; return; }
    if (!this.snapChip) {
      const b = h('button', { type: 'button', class: 'snap-chip' });
      const turn = (held: boolean) => (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        this.chipHeld = held;
        b.classList.toggle('on', held);
        if (this.drag && this.lastMove) this.pointerMove(this.lastMove);
      };
      b.addEventListener('pointerdown', turn(true));
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(type, turn(false));
      this.canvas.parentElement!.append(b);
      this.snapChip = b;
    }
    const snaps = this.app.prefs.snapping;
    this.snapChip.textContent = snaps ? 'Hold: no snapping' : 'Hold: snap';
    this.snapChip.hidden = false;
  }

  /** Vertical zoom of the track rows (1 = normal heights). */
  private vScale = 1;
  private dropHint: { trackIndex: number; t: Ticks } | null = null;
  /** The event whose level line the pointer is over (its handle is drawn). */
  private hoverLevel: Id | null = null;
  private headerSig = '';
  /** A track being dragged by its header: insertion before row `to` (0…n). */
  private trackDrag: { id: Id; from: number; to: number; pointerId: number; y0: number; started: boolean; el: HTMLElement; timer: number; lastY: number } | null = null;
  private readonly app: App;
  /** Opens Event Properties for the selection. */
  onProperties: (() => void) | null = null;
  private hTrack: HTMLElement;
  private hThumb: HTMLElement;
  private vTrack: HTMLElement;
  private vThumb: HTMLElement;
  private viewField: NumberControl;
  /** The tool in use. Workspace state: never saved, no undo step, the Edit tool again for another project. */
  private tool: TimelineTool = 'edit';
  /** Selection tool: a range or a box adds to the selection instead of replacing it. */
  private toolAdd = true;
  /** Selection tool: taps give a range's first and last events instead of adding or taking out one. */
  private toolRange = false;
  private toolSession: number;
  /**
   * A press with the Selection tool, decided when it ends: a tap, or (once it moved) the band. `before`
   * is the selection to restore if the press is cancelled after the band began.
   */
  private pick: { pointerId: number; session: number; x0: number; y0: number; at: number; slop: number; moved: boolean; dismissed: boolean; before: { ids: Set<Id>; anchor: SelectionAnchor | null } } | null = null;
  /** When the timeline last opened a context menu: the press that opened it is not also a tap. */
  private menuAt = -Infinity;

  constructor(app: App) {
    this.app = app;
    this.toolSession = app.session;
    this.headers = h('div', { class: 'track-headers' });
    this.meters = new TrackMeters(app, this.headers);
    this.canvas = h('canvas', { class: 'timeline-canvas', tabindex: '0', 'aria-label': 'Timeline' });
    this.g = this.canvas.getContext('2d')!;
    const corner = h('div', { class: 'timeline-corner' },
      h('span', { class: 'timecode-small' }),
    );
    this.hThumb = h('div', { class: 'tl-thumb' });
    this.hTrack = h('div', { class: 'tl-scroll h', role: 'scrollbar', 'aria-orientation': 'horizontal', 'aria-label': 'Scroll the timeline in time' }, this.hThumb);
    this.vThumb = h('div', { class: 'tl-thumb' });
    this.vTrack = h('div', { class: 'tl-scroll v', role: 'scrollbar', 'aria-orientation': 'vertical', 'aria-label': 'Scroll the tracks' }, this.vThumb);
    this.scrollbar(this.hTrack, this.hThumb, 'x');
    this.scrollbar(this.vTrack, this.vThumb, 'y');
    this.viewField = numberControl('View', 10, {
      step: 1, min: 0.01, max: 36000, digits: 2, unit: 's',
      // At most five characters, so the value always fits the toolbar beside the headers (typed values stay exact).
      format: (v) => fmt(v, v >= 1000 ? 0 : v >= 100 ? 1 : 2),
      title: 'Visible duration of the timeline, in seconds (or typed as timecode); zooms about the cursor',
      parse: (text) => { const v = parseTimecode(text, this.app.project.settings.rate, false); return v === null ? null : v / TICKS_PER_SECOND; },
      onInput: (v, final) => { if (final) this.setVisible(v); },
    });
    this.viewField.el.classList.add('tl-view-field');
    this.zoomBar = h('div', { class: 'timeline-zoom' },
      iconButton('zoomOut', 'Zoom out (-)', () => this.zoom(1 / 1.5)),
      iconButton('zoomIn', 'Zoom in (=)', () => this.zoom(1.5)),
      iconButton('fit', 'Fit the project (\\)', () => this.fit()),
      this.viewField.el,
      h('span', { class: 'tl-zoom-gap' }),
      iconButton('rowsShorter', 'Shorter track rows', () => this.setRowScale(this.vScale / 1.25)),
      iconButton('rowsTaller', 'Taller track rows', () => this.setRowScale(this.vScale * 1.25)),
    );
    this.el = h('div', { class: 'timeline' },
      h('div', { class: 'timeline-left' }, corner, this.headers),
      h('div', { class: 'timeline-right' }, this.canvas),
      this.vTrack,
      h('div', { class: 'tl-corner-fill' }),
      this.hTrack,
    );
    new ResizeObserver(() => this.draw()).observe(this.canvas);
    // Control size can change by itself (Automatic, when a mouse or trackpad comes or goes): rows follow.
    // Row heights change with it, so a band being drawn would no longer cover what it shows.
    onAppearance(() => { this.pickCancel(); this.headerSig = ''; this.render(); });
    // Touch first (0.3.0): fingers pan and pinch where a mouse would draw a selection band.
    this.canvas.addEventListener('pointerdown', (e) => { if (!this.touchDown(e)) this.pointerDown(e); });
    this.canvas.addEventListener('pointermove', (e) => { if (!this.touchMove(e)) this.pointerMove(e); });
    this.canvas.addEventListener('pointerup', (e) => { if (!this.touchUp(e)) this.pointerUp(e); });
    this.canvas.addEventListener('pointercancel', (e) => { if (!this.touchUp(e)) this.cancelDrag(); });
    // A press that loses its pointer (the system took it, the window lost focus) is no tap and no band.
    this.canvas.addEventListener('lostpointercapture', (e) => { if (this.pick?.pointerId === e.pointerId) this.pickCancel(); });
    window.addEventListener('blur', () => this.pickCancel());
    // Quick taps with the Selection tool are taps, never a double-click that opens an event's effects.
    this.canvas.addEventListener('dblclick', (e) => { if (performance.now() - this.lastDoubleTap > 500 && !(this.selecting && this.local(e)[1] >= RULER)) this.doubleClick(e); });
    this.canvas.addEventListener('contextmenu', (e) => this.contextMenu(e));
    this.canvas.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
    this.canvas.addEventListener('dragover', (e) => this.dragOver(e));
    this.canvas.addEventListener('dragleave', () => { this.dropHint = null; this.draw(); });
    this.canvas.addEventListener('drop', (e) => void this.drop(e));
    this.headers.addEventListener('wheel', (e) => this.wheel(e), { passive: false });
  }

  // Geometry

  private get pxPerTick(): number {
    return this.pxPerSecond / TICKS_PER_SECOND;
  }

  private x(t: Ticks): number {
    return (t - this.scrollT) * this.pxPerTick;
  }

  private t(x: number): Ticks {
    return this.scrollT + x / this.pxPerTick;
  }

  private rowH(t: Track): number {
    const touch = touchDensity();
    const p = this.app.viewProject;
    const group = t.groupId ? p.trackGroups?.find((g) => g.id === t.groupId) : undefined;
    // A collapsed organizational group shows its tracks as compact rows.
    if (group?.collapsed) return touch ? TOUCH_COLLAPSED_ROW : COLLAPSED_ROW;
    const bar = group && this.groupFirsts(p).has(t.id) ? (touch ? TOUCH_GROUP_BAR : t.type === 'audio' ? GROUP_BAR : 0) : 0;
    return Math.round(trackHeight(t, touch) * this.vScale) + bar;
  }

  /** The first track of each track group (by id: headers are built from the project, lanes from what is shown). */
  private firsts: { p: Project; ids: Set<Id> } | null = null;
  private groupFirsts(p: Project): Set<Id> {
    if (this.firsts?.p !== p) {
      const ids = new Set<Id>();
      const seen = new Set<Id>();
      for (const t of p.tracks) if (t.groupId && !seen.has(t.groupId)) { seen.add(t.groupId); ids.add(t.id); }
      this.firsts = { p, ids };
    }
    return this.firsts.ids;
  }

  /** Track rows of what the timeline shows (the proposal while one is previewed). */
  private rows(): { track: Track; index: number; y: number; h: number }[] {
    let y = RULER - this.scrollY;
    return this.app.viewProject.tracks.map((track, index) => {
      const r = { track, index, y, h: this.rowH(track) };
      y += r.h;
      return r;
    });
  }

  /** Where a track's row is on the canvas (CSS pixels), for tools and automated checks; null if absent. */
  trackRow(id: Id): { y: number; h: number; x0: number; pxPerSecond: number } | null {
    const r = this.rows().find((x) => x.track.id === id);
    return r ? { y: r.y, h: r.h, x0: this.x(0), pxPerSecond: this.pxPerTick * TICKS_PER_SECOND } : null;
  }

  /** An event's box and head buttons on the canvas (CSS pixels), for automated checks; null if not shown. */
  eventBox(id: Id): { x0: number; x1: number; y: number; h: number; buttons: { which: 'fx' | 'pancrop'; x: number; y: number; w: number; h: number }[] } | null {
    for (const r of this.rows()) {
      const e = r.track.events.find((x) => x.id === id);
      if (!e) continue;
      return { x0: this.x(e.start), x1: this.x(eventEnd(e)), y: r.y, h: r.h, buttons: this.eventButtons(e, r.y + 2, this.canvas.clientWidth) };
    }
    return null;
  }

  private rowAt(y: number) {
    return this.rows().find((r) => y >= r.y && y < r.y + r.h) ?? null;
  }

  private contentHeight(): number {
    return this.app.viewProject.tracks.reduce((s, t) => s + this.rowH(t), 0);
  }

  private hit(x: number, y: number): { event: TimelineEvent; track: Track; zone: 'start' | 'end' | 'body' } | null {
    const row = this.rowAt(y);
    if (!row) return null;
    const t = this.t(x);
    const slack = EDGE / this.pxPerTick;
    const candidates = eventsInRange(row.track, t - slack, t + slack);
    for (let i = candidates.length - 1; i >= 0; i--) {
      const e = candidates[i];
      const x0 = this.x(e.start);
      const x1 = this.x(eventEnd(e));
      if (x < x0 - 1 || x > x1 + 1) continue;
      const w = x1 - x0;
      const edge = Math.min(this.coarse ? TOUCH_EDGE : EDGE, w / 3);
      const zone = x - x0 <= edge ? 'start' : x1 - x <= edge ? 'end' : 'body';
      return { event: e, track: row.track, zone };
    }
    return null;
  }

  /** Zooms about `anchorX` (default: the cursor when it is in view, else the middle). */
  zoom(factor: number, anchorX?: number): void {
    const w = this.canvas.clientWidth;
    const cursorX = this.x(this.app.time);
    const ax = anchorX ?? (cursorX >= 0 && cursorX <= w ? cursorX : w / 2);
    const t = this.t(ax);
    this.pxPerSecond = Math.min(40000, Math.max(0.02, this.pxPerSecond * factor));
    this.scrollT = Math.max(0, t - ax / this.pxPerTick);
    this.draw();
  }

  /** Shows `seconds` of the timeline across the view, keeping the cursor (or the middle) in place. */
  setVisible(seconds: number): void {
    const w = this.canvas.clientWidth || 1;
    this.zoom(w / Math.max(0.01, seconds) / this.pxPerSecond);
  }

  /**
   * The buttons drawn at the right end of an event's head strip, where the visible part of the
   * event is wide enough: Event FX (video and audio) and Pan/Crop (video media and generators).
   * They are always reachable, whatever transitions or fades cover the event's body.
   */
  private eventButtons(e: TimelineEvent, top: number, viewW: number): { which: 'fx' | 'pancrop'; x: number; y: number; w: number; h: number }[] {
    const x0 = Math.max(-2, this.x(e.start));
    const x1 = Math.min(viewW + 2, this.x(eventEnd(e)));
    const kinds: ('fx' | 'pancrop')[] = e.type === 'video' ? ['pancrop', 'fx'] : ['fx'];
    const w = 17;
    if (x1 - x0 < kinds.length * (w + 2) + 24) return [];
    return kinds.map((which, i) => ({ which, x: x1 - (kinds.length - i) * (w + 2) - 1, y: top + 1, w, h: EVENT_HEAD - 2 }));
  }

  /** The event head button under the point, if any. */
  private buttonAt(x: number, y: number): { event: TimelineEvent; which: 'fx' | 'pancrop' } | null {
    const row = this.rowAt(y);
    if (!row || y > row.y + 2 + EVENT_HEAD) return null;
    const hit = this.hit(x, y);
    if (!hit) return null;
    const b = this.eventButtons(hit.event, row.y + 2, this.canvas.clientWidth).find((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);
    return b ? { event: hit.event, which: b.which } : null;
  }

  /** Vertical zoom of the track rows. */
  setRowScale(v: number): void {
    this.vScale = Math.min(4, Math.max(1, Math.round(v * 100) / 100));
    this.headerSig = '';
    this.render();
  }

  /** A square scrollbar: drag the thumb, or click the track to page. */
  private scrollbar(track: HTMLElement, thumb: HTMLElement, axis: 'x' | 'y'): void {
    thumb.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      thumb.setPointerCapture(e.pointerId);
      const p0 = axis === 'x' ? e.clientX : e.clientY;
      const s0 = axis === 'x' ? this.scrollT : this.scrollY;
      const { total, size } = this.extent(axis);
      const len = axis === 'x' ? track.clientWidth : track.clientHeight;
      const move = (m: PointerEvent) => {
        const d = ((axis === 'x' ? m.clientX : m.clientY) - p0) / Math.max(1, len) * total;
        this.scrollTo(axis, s0 + d, total - size);
      };
      const up = () => { thumb.removeEventListener('pointermove', move); thumb.removeEventListener('pointerup', up); thumb.removeEventListener('lostpointercapture', up); };
      thumb.addEventListener('pointermove', move);
      thumb.addEventListener('pointerup', up);
      thumb.addEventListener('lostpointercapture', up);
    });
    track.addEventListener('pointerdown', (e) => {
      if (e.target !== track) return;
      const r = thumb.getBoundingClientRect();
      const before = axis === 'x' ? e.clientX < r.left : e.clientY < r.top;
      const { total, size } = this.extent(axis);
      this.scrollTo(axis, (axis === 'x' ? this.scrollT : this.scrollY) + (before ? -size : size) * 0.9, total - size);
    });
  }

  /** The scrollable extent along an axis: everything (`total`) and the visible part (`size`), in ticks or pixels. */
  private extent(axis: 'x' | 'y'): { total: number; size: number } {
    if (axis === 'x') {
      const size = this.canvas.clientWidth / this.pxPerTick;
      return { total: Math.max(projectEnd(this.app.viewProject) + size * 0.25, this.scrollT + size, size), size };
    }
    const size = Math.max(1, this.canvas.clientHeight - RULER);
    return { total: Math.max(this.contentHeight() + 20, size, this.scrollY + size), size };
  }

  private scrollTo(axis: 'x' | 'y', v: number, max: number): void {
    if (axis === 'x') this.scrollT = Math.max(0, Math.min(Math.max(0, max), v));
    else this.scrollY = Math.max(0, Math.min(Math.max(0, max), v));
    this.draw();
  }

  private renderScrollbars(): void {
    for (const [axis, track, thumb] of [['x', this.hTrack, this.hThumb], ['y', this.vTrack, this.vThumb]] as const) {
      const { total, size } = this.extent(axis);
      const len = axis === 'x' ? track.clientWidth : track.clientHeight;
      const pos = axis === 'x' ? this.scrollT : this.scrollY;
      const thumbLen = Math.max(16, (size / total) * len);
      const at = total > size ? (pos / (total - size)) * (len - thumbLen) : 0;
      thumb.style[axis === 'x' ? 'width' : 'height'] = `${thumbLen}px`;
      thumb.style[axis === 'x' ? 'left' : 'top'] = `${Math.max(0, Math.min(len - thumbLen, at))}px`;
    }
    const visible = this.canvas.clientWidth / this.pxPerSecond;
    if (document.activeElement?.closest?.('.tl-view-field') !== this.viewField.el) this.viewField.set(visible);
  }

  /** Fits the whole project into view. */
  fit(): void {
    let end = 0;
    for (const tr of this.app.project.tracks) for (const e of tr.events) end = Math.max(end, eventEnd(e));
    const seconds = Math.max(5, end / TICKS_PER_SECOND);
    this.pxPerSecond = Math.max(0.2, (this.canvas.clientWidth - 40) / seconds);
    this.scrollT = 0;
    this.draw();
  }

  // Snapping

  /** Whether snapping applies now: Enable Snapping, inverted while Shift is held during a drag. */
  private get snapping(): boolean {
    return this.app.prefs.snapping !== this.shiftHeld;
  }

  /** Grid interval in ticks: the project's grid spacing, or the ruler's own marks. */
  private gridInterval(): number {
    const s = this.app.project.settings;
    return spacingTicks(gridOf(s), s) ?? this.rulerSteps().minor;
  }

  /**
   * The position an edit at `t` takes: the nearest snap target within a few
   * pixels when snapping applies (the cursor, time selection edges, the
   * project start, event edges on the edited track or, with Snap to All
   * Events, every track; grid lines with Snap to Grid; markers with Snap to
   * Markers), then placed by Quantize to Frames (`App.place`). Equally near
   * targets are taken in that order, so the choice is deterministic. Events in
   * `exclude` (the ones being moved) are never targets. `video`: the edit
   * involves video, which must land on frames when quantizing.
   */
  private snap(t: Ticks, exclude: ReadonlySet<Id>, opts: { trackIds?: ReadonlySet<Id>; video?: boolean } = {}): Ticks {
    const app = this.app;
    const p = app.project;
    const video = opts.video ?? true;
    this.snapHit = null;
    if (!this.snapping) return app.place(t, video);
    const limit = SNAP_PX / this.pxPerTick;
    let best: SnapHit | null = null;
    let bestD = limit;
    const consider = (c: Ticks, kind: SnapHit['kind'], trackId?: Id) => {
      const d = Math.abs(c - t);
      if (d < bestD) { bestD = d; best = { t: c, placed: c, kind, trackId }; }
    };
    consider(app.player.position, 'cursor');
    if (app.prefs.snapMarkers) {
      for (const m of markersNear(p.markers ?? [], t - limit, t + limit)) consider(m.time, 'marker');
      for (const m of p.markers ?? []) if (m.length && Math.abs(markerEnd(m) - t) <= limit) consider(markerEnd(m), 'marker');
    }
    if (app.timeSelection) { consider(app.timeSelection[0], 'selection'); consider(app.timeSelection[1], 'selection'); }
    for (const tr of p.tracks) {
      if (!app.prefs.snapAllEvents && opts.trackIds && !opts.trackIds.has(tr.id)) continue;
      for (const e of eventsInRange(tr, t - limit, t + limit)) {
        if (exclude.has(e.id)) continue;
        consider(e.start, 'event', tr.id);
        consider(eventEnd(e), 'event', tr.id);
      }
    }
    if (app.prefs.snapGrid) consider(nearestGrid(t, this.gridInterval()), 'grid');
    consider(0, 'start');
    const hit = best as SnapHit | null;
    if (!hit) return app.place(t, video);
    hit.placed = app.place(hit.t, video);
    this.snapHit = hit;
    return hit.placed;
  }

  // Pointer interaction

  private local(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  /**
   * An audio event's fade handle under the point: the top corners of an audio event. A split
   * chain has one fade-in handle (on its first member) and one fade-out handle (on its last),
   * where the chain's fades end, which may lie over another member.
   */
  private fadeAt(x: number, y: number): { event: AudioEvent; edge: 'in' | 'out' } | null {
    const row = this.rowAt(y);
    if (!row || row.track.type !== 'audio' || y > row.y + 2 + FADE_GRIP + 6) return null;
    const t = this.t(x);
    const slack = FADE_GRIP / this.pxPerTick;
    for (const e of eventsInRange(row.track, t - slack, t + slack).reverse()) {
      const c = chainOf(row.track, e.id);
      const first = (c?.first ?? e) as AudioEvent;
      const last = (c?.last ?? e) as AudioEvent;
      const [s0, s1] = c ? [c.start, c.end] : [e.start, eventEnd(e)];
      const x0 = this.x(s0 + Math.min(s1 - s0, first.fadeIn ?? 0));
      const x1 = this.x(s1 - Math.min(s1 - s0, last.fadeOut ?? 0));
      if (Math.abs(x - x0) <= FADE_GRIP && x >= this.x(s0) - 1) return { event: first, edge: 'in' };
      if (Math.abs(x - x1) <= FADE_GRIP && x <= this.x(s1) + 1) return { event: last, edge: 'out' };
    }
    return null;
  }

  /** The span a fade edit on `e` may use: the event, or its split chain. */
  private spanOf(e: TimelineEvent): [Ticks, Ticks] {
    const track = this.app.viewProject.tracks.find((t) => t.events.some((x) => x.id === e.id));
    const c = track ? chainOf(track, e.id) : null;
    return c ? [c.start, c.end] : [e.start, eventEnd(e)];
  }

  /** The marker whose tag is under the point (in the marker bar). */
  private markerAt(x: number): Marker | null {
    // Tags reach at most 200 px right of their marker; the later marker wins where tags meet.
    const list = this.app.project.markers ?? [];
    const near = markersNear(list, this.t(x - 200), this.t(x + 2));
    for (let k = near.length - 1; k >= 0; k--) {
      const m = near[k];
      const mx = this.x(m.time);
      if (!m.length && x >= mx - 2 && x <= mx + Math.max(14, this.tagWidth(m, list.indexOf(m)))) return m;
    }
    // Regions lie under markers; the one that begins last is on top.
    for (let k = list.length - 1; k >= 0; k--) if (list[k].length && x >= this.x(list[k].time) - 2 && x <= Math.max(this.x(markerEnd(list[k])), this.x(list[k].time) + 8) + 2) return list[k];
    return null;
  }

  /** Which part of a region is under the point: an end to drag, or all of it. */
  private regionPart(m: Marker, x: number): 'all' | 'start' | 'end' {
    if (!m.length) return 'all';
    const [a, b] = [this.x(m.time), this.x(markerEnd(m))];
    const reach = Math.min(6, (b - a) / 3);
    return x >= b - reach ? 'end' : x <= a + reach ? 'start' : 'all';
  }

  /** "Marker 3" or "Region 2": each is counted among its own kind. */
  private markerLabel(m: Marker): string {
    const list = (this.app.viewProject.markers ?? []).filter((x) => !!x.length === !!m.length);
    return `${m.length ? 'Region' : 'Marker'} ${list.findIndex((x) => x.id === m.id) + 1}`;
  }

  private tagWidth(m: Marker, i: number): number {
    this.g.font = '10px system-ui, sans-serif';
    return this.g.measureText(`${i + 1}${m.name ? ` ${m.name}` : ''}`).width + 8;
  }

  /**
   * Anchored range selection (Shift+click): the events intersecting the time
   * from the anchor event's start (or the anchor time) to the clicked event's
   * end, on the tracks from the anchor's to the clicked one's. `add` keeps the
   * current selection (Ctrl+Shift+click). The anchor stays where it was.
   */
  private selectRange(trackIndex: number, t0: Ticks, t1: Ticks, add: boolean): void {
    const app = this.app;
    const p = app.project;
    const anchor = resolveAnchor(p, app.selectionAnchor);
    const ids = anchoredRange(p, anchor, trackIndex, t0, t1);
    app.select(add ? [...app.selection, ...ids] : ids);
    const track = p.tracks[trackIndex];
    app.selectionAnchor = anchor ?? (track ? { trackId: track.id, trackIndex, start: t0, end: t1 } : null);
  }

  // The Edit and Selection tools (0.3.3)

  get timelineTool(): TimelineTool {
    return this.tool;
  }

  private get selecting(): boolean {
    return this.tool === 'select';
  }

  get selectAdd(): boolean {
    return this.toolAdd;
  }

  get rangeTaps(): boolean {
    return this.toolRange;
  }

  /** Range has its first event: the next tap is the last. */
  get rangeStarted(): boolean {
    return !!resolveAnchor(this.app.project, this.app.selectionAnchor);
  }

  /** Changes the tool; the selection stays as it is. The Selection tool starts with Add on and Range off. */
  setTimelineTool(tool: TimelineTool): void {
    if (tool === this.tool) return;
    this.cancelDrag();
    this.tool = tool;
    this.toolAdd = true;
    this.toolRange = false;
    this.lastTap = null;
    this.canvas.classList.toggle('selecting', tool === 'select');
    this.canvas.style.cursor = 'default';
    this.canvas.title = '';
    this.hoverLevel = null;
    this.app.changed();
  }

  setSelectAdd(on: boolean): void {
    this.toolAdd = on;
    this.app.changed();
  }

  setRangeTaps(on: boolean): void {
    this.toolRange = on;
    this.app.changed();
  }

  /** No events selected and no range start; the time selection, the cursor and the project stay. */
  clearSelection(): void {
    this.pickCancel();
    this.app.selectionAnchor = null;
    this.app.clearSelection();
    this.app.changed();
  }

  /** Range: the next tap is a new first end. */
  newRangeStart(): void {
    this.app.selectionAnchor = null;
    this.app.changed();
  }

  private pickDown(e: PointerEvent, x: number, y: number): void {
    this.canvas.setPointerCapture(e.pointerId);
    this.pick = {
      pointerId: e.pointerId, session: this.app.session, x0: x, y0: y, at: performance.now(),
      slop: e.pointerType === 'mouse' ? CLICK_SLOP : TAP_SLOP, moved: false, dismissed: closedMenu(e),
      before: { ids: new Set(this.app.selection), anchor: this.app.selectionAnchor },
    };
  }

  private pickMove(x: number, y: number): void {
    const g = this.pick;
    if (!g) return;
    // A move queued before another project opened (browsers deliver moves with the next frame) is the old project's.
    if (g.session !== this.app.session) {
      this.pick = null;
      if (this.drag?.kind === 'band') this.drag = null;
      return;
    }
    if (!g.moved) {
      if (Math.hypot(x - g.x0, y - g.y0) <= g.slop) return;
      g.moved = true;
      // The desktop band, from where the press began: on an event or not, nothing under it is edited.
      const additive = this.toolAdd;
      if (!additive) this.app.selectionAnchor = null;
      this.drag = { kind: 'band', x0: g.x0, y0: g.y0, x1: g.x0, y1: g.y0, additive, base: additive ? new Set(this.app.selection) : new Set() };
    }
    if (this.drag?.kind === 'band') this.moveBand(this.drag, x, y);
    this.draw();
  }

  /** The end of a press: a band stays as drawn; a press that stayed put (and opened no menu) is a tap. */
  private pickUp(e: PointerEvent): void {
    const g = this.pick;
    if (!g) return;
    if (e.type !== 'pointerup') { this.pickCancel(); return; }
    this.pick = null;
    const band = this.drag?.kind === 'band';
    if (band) this.drag = null;
    if (!band && g.session === this.app.session && !g.moved && !g.dismissed && longPressedAt() < g.at && this.menuAt < g.at) this.pickTap(g.x0, g.y0);
    this.draw();
  }

  /** A cancelled press (a second finger, Esc, a lost pointer): its band is undone. A press is never decided in another project than its own. */
  private pickCancel(): void {
    const g = this.pick;
    if (!g) return;
    this.pick = null;
    if (this.drag?.kind === 'band') {
      this.drag = null;
      // Never into another project: its selection started empty.
      if (g.session === this.app.session) {
        this.app.selection = g.before.ids;
        this.app.selectionAnchor = g.before.anchor;
      }
      this.app.changed();
    }
    this.draw();
  }

  private pickTap(x: number, y: number): void {
    const app = this.app;
    const row = this.rowAt(y);
    const hit = this.hit(x, y);
    if (row) app.activeTrack = row.track.id;
    const p = app.project;
    const index = (t: Track) => p.tracks.findIndex((q) => q.id === t.id);
    if (this.toolRange) {
      if (hit) this.selectRange(index(hit.track), hit.event.start, eventEnd(hit.event), this.toolAdd);
      // An empty place on a track ends the range there, as Shift+click does.
      else if (row && this.rangeStarted) { const t = this.t(x); this.selectRange(index(row.track), t, t, this.toolAdd); }
      else app.seek(app.place(Math.max(0, this.t(x))));
      return;
    }
    if (hit) {
      app.toggleSelect(hit.event.id);
      app.selectionAnchor = anchorAt(p, hit.track, hit.event);
    } else app.seek(app.place(Math.max(0, this.t(x))));
  }

  /** The last pointer was a finger: edges are easier to catch. */
  private coarse = false;
  private touches = new Map<number, { x: number; y: number }>();
  private touchGesture: { kind: 'pan'; x0: number; y0: number; t0: Ticks; s0: number; tap: Id | null; at: number; moved: boolean } | { kind: 'pinch'; dist: number; mid: [number, number] } | { kind: 'pick' } | { kind: 'wait' } | null = null;
  private lastTap: { at: number; x: number; y: number } | null = null;
  private lastDoubleTap = 0;

  /**
   * A finger on the timeline: one finger on empty rows, or on an event that is not selected, pans
   * (a tap selects the event, as a click does); on a selected event or a handle it edits as a mouse
   * does. Two fingers pinch to zoom and pan; a double tap acts as a double-click. So a finger moving
   * across a full timeline scrolls it instead of dragging whatever it touched first. With the
   * Selection tool, one finger on the event lanes only selects (`pickDown`). True when the touch layer
   * took the event.
   */
  private touchDown(e: PointerEvent): boolean {
    this.coarse = e.pointerType === 'touch' || e.pointerType === 'pen';
    if (e.pointerType !== 'touch') return false;
    const [x, y] = this.local(e);
    this.touches.set(e.pointerId, { x, y });
    if (this.touches.size === 2) {
      // The second finger turns whatever the first began into a pinch; the first's edit is undone.
      this.cancelDrag();
      const [a, b] = [...this.touches.values()];
      this.touchGesture = { kind: 'pinch', dist: Math.hypot(a.x - b.x, a.y - b.y), mid: [(a.x + b.x) / 2, (a.y + b.y) / 2] };
      this.canvas.setPointerCapture(e.pointerId);
      return true;
    }
    if (this.touches.size > 2) return true;
    if (this.selecting && y >= RULER) {
      this.lastTap = null;
      this.pickDown(e, x, y);
      this.touchGesture = { kind: 'pick' };
      return true;
    }
    const now = performance.now();
    const tap = this.lastTap;
    if (tap && now - tap.at < 350 && Math.hypot(tap.x - x, tap.y - y) < 24) {
      this.lastTap = null;
      this.lastDoubleTap = now;
      this.doubleClick(new MouseEvent('dblclick', { clientX: e.clientX, clientY: e.clientY }));
      this.touchGesture = { kind: 'wait' };
      return true;
    }
    this.lastTap = { at: now, x, y };
    const hit = y >= RULER ? this.hit(x, y) : null;
    const handle = !!this.fadeAt(x, y) || this.velocityAt(x, y)?.point !== undefined || this.envAt(x, y)?.point !== undefined || !!this.levelAt(x, y) || !!this.buttonAt(x, y);
    const loose = !!hit && hit.zone === 'body' && !this.app.selection.has(hit.event.id) && !handle;
    if (y < RULER || handle || (hit && !loose)) return false;
    this.canvas.setPointerCapture(e.pointerId);
    this.touchGesture = { kind: 'pan', x0: x, y0: y, t0: this.scrollT, s0: this.scrollY, tap: loose ? hit!.event.id : null, at: performance.now(), moved: false };
    return true;
  }

  private touchMove(e: PointerEvent): boolean {
    if (e.pointerType !== 'touch' || !this.touches.has(e.pointerId)) return false;
    const [x, y] = this.local(e);
    this.touches.set(e.pointerId, { x, y });
    const g = this.touchGesture;
    if (!g) return false;
    if (g.kind === 'pick') this.pickMove(x, y);
    else if (g.kind === 'pan') {
      this.scrollT = Math.max(0, g.t0 - (x - g.x0) / this.pxPerTick);
      const maxY = Math.max(0, this.contentHeight() - (this.canvas.clientHeight - RULER) + 20);
      this.scrollY = Math.min(maxY, Math.max(0, g.s0 - (y - g.y0)));
      // A finger that went further than a tap stays a pan, even if it comes back.
      if (!g.moved && Math.hypot(x - g.x0, y - g.y0) > TAP_SLOP) { g.moved = true; this.lastTap = null; }
      this.draw();
    } else if (g.kind === 'pinch' && this.touches.size >= 2) {
      const [a, b] = [...this.touches.values()];
      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      const mid: [number, number] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
      // Pan by the midpoint's travel, zoom about it by the spread's change.
      this.scrollT = Math.max(0, this.scrollT - (mid[0] - g.mid[0]) / this.pxPerTick);
      const maxY = Math.max(0, this.contentHeight() - (this.canvas.clientHeight - RULER) + 20);
      this.scrollY = Math.min(maxY, Math.max(0, this.scrollY - (mid[1] - g.mid[1])));
      if (g.dist > 8 && dist > 8) this.zoom(dist / g.dist, mid[0]); else this.draw();
      this.touchGesture = { kind: 'pinch', dist, mid };
      this.lastTap = null;
    }
    return true;
  }

  private touchUp(e: PointerEvent): boolean {
    if (this.snapChip && !this.snapChip.hidden) this.showSnapChip(false);
    if (e.pointerType !== 'touch' || !this.touches.has(e.pointerId)) return false;
    this.touches.delete(e.pointerId);
    const g = this.touchGesture;
    if (!this.touches.size) this.touchGesture = null;
    if (g?.kind === 'pick') this.pickUp(e);
    // A tap on empty rows does what a click there does: clears the selection and moves the cursor.
    else if (g?.kind === 'pan' && !this.touches.size) {
      const [x, y] = this.local(e);
      // A finger held still long enough opened a context menu: lifting it is not also a tap.
      if (e.type === 'pointerup' && !g.moved && Math.hypot(x - g.x0, y - g.y0) < TAP_SLOP && longPressedAt() < g.at && this.menuAt < g.at) {
        const f = g.tap ? findEvent(this.app.project, g.tap) : null;
        if (g.tap) {
          this.app.select([g.tap]);
          const row = this.rowAt(y);
          if (row) this.app.activeTrack = row.track.id;
          // The anchor of a range, as a click sets it.
          if (f) this.app.selectionAnchor = anchorAt(this.app.project, f.track, f.event);
        } else {
          this.app.clearSelection();
          this.app.selectionAnchor = null;
        }
        this.app.seek(this.app.place(Math.max(0, this.t(x))));
      }
    }
    // After a pinch, the finger still down neither pans nor edits until all are lifted.
    else if (g?.kind === 'pinch') this.touchGesture = { kind: 'wait' };
    return !!g;
  }

  private pointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.canvas.focus();
    const [x, y] = this.local(e);
    this.canvas.setPointerCapture(e.pointerId);
    this.shiftHeld = false;
    if (y < MARKER_BAR) { this.markerDown(e, x); return; }
    if (y < RULER) {
      this.rulerDown(e, x, y);
      return;
    }
    if (this.selecting) { this.pickDown(e, x, y); return; }
    const app = this.app;
    const row = this.rowAt(y);
    if (row) app.activeTrack = row.track.id;
    const button = !e.shiftKey && !(e.ctrlKey || e.metaKey) ? this.buttonAt(x, y) : null;
    if (button) {
      this.drag = null;
      if (!app.selection.has(button.event.id)) app.select([button.event.id]);
      this.openEventFx(button.event, button.which);
      return;
    }
    const fade = !e.shiftKey && !(e.ctrlKey || e.metaKey) ? this.fadeAt(x, y) : null;
    if (fade) {
      if (!app.selection.has(fade.event.id)) app.select([fade.event.id]);
      const ids = app.selectedEvents().filter((ev) => ev.type === 'audio').map((ev) => ev.id);
      app.begin();
      this.drag = { kind: 'fade', base: app.project, ids, edge: fade.edge, x0: x, anchor: fade.event };
      return;
    }
    const vel = !e.shiftKey && !(e.ctrlKey || e.metaKey) ? this.velocityAt(x, y) : null;
    if (vel?.point !== undefined) {
      const pts = vel.event.velocity!;
      const i = pts.findIndex((q) => q.time === vel.point);
      if (!app.selection.has(vel.event.id)) app.select([vel.event.id]);
      this.drag = { kind: 'velocity', base: app.project, id: vel.event.id, time0: vel.point, x0: x, y0: y, started: false, lo: i > 0 ? pts[i - 1].time + 1 : -Infinity, hi: i < pts.length - 1 ? pts[i + 1].time - 1 : Infinity };
      return;
    }
    const env = !e.shiftKey && !(e.ctrlKey || e.metaKey) ? this.envAt(x, y) : null;
    if (env?.point !== undefined) {
      const pts = env.track.envelopes!.find((v) => v.kind === env.kind)!.points;
      const i = pts.findIndex((q) => q.time === env.point);
      this.drag = { kind: 'env', base: app.project, trackId: env.track.id, env: env.kind, time0: env.point, x0: x, y0: y, started: false, lo: i > 0 ? pts[i - 1].time + 1 : 0, hi: i < pts.length - 1 ? pts[i + 1].time - 1 : Infinity };
      return;
    }
    const level = !env && !e.shiftKey && !(e.ctrlKey || e.metaKey) ? this.levelAt(x, y) : null;
    if (level) {
      if (!app.selection.has(level.event.id)) app.select([level.event.id]);
      const video = level.event.type === 'video';
      const ids = app.selectedEvents().filter((ev) => (ev.type === 'video') === video).map((ev) => ev.id);
      const gain0 = level.event.type === 'audio' ? level.event.gain : 1;
      this.drag = { kind: 'level', base: app.project, ids, video, y0: y, u0: level.u, gain0, span: level.span, anchor: level.event, started: false };
      return;
    }
    const hit = this.hit(x, y);
    const ctrl = e.ctrlKey || e.metaKey;
    if (!hit) {
      // Shift+click on empty space extends a range to there; dragging draws a marquee (additive with a modifier).
      const additive = ctrl || e.shiftKey;
      if (!additive) { app.clearSelection(); app.selectionAnchor = null; }
      this.drag = { kind: 'band', x0: x, y0: y, x1: x, y1: y, additive, base: new Set(app.selection) };
      return;
    }
    // Time Stretch/Compress: Ctrl+drag an edge (VEGAS), or any edge drag with the tool on.
    if (hit.zone !== 'body' && !e.shiftKey && (ctrl || app.prefs.stretchTool)) {
      const toggle = ctrl && !app.prefs.stretchTool;
      if (!toggle && !app.selection.has(hit.event.id)) app.select([hit.event.id]);
      const ids = app.selection.has(hit.event.id) ? [...app.selection] : [...expandGroups(app.project, [hit.event.id])];
      this.drag = { kind: 'stretch', base: app.project, ids, edge: hit.zone, x0: x, anchor: hit.event, video: allEventsIn(app.project, ids).some((ev) => ev.type === 'video'), started: false, toggle };
      return;
    }
    // Shift+click: decided on release (a range); dragging with Shift instead moves with snapping inverted.
    const shiftClick: 'range' | 'add-range' | null = e.shiftKey ? (ctrl ? 'add-range' : 'range') : null;
    if (!shiftClick) {
      if (ctrl) app.toggleSelect(hit.event.id);
      else if (!app.selection.has(hit.event.id)) app.select([hit.event.id]);
      app.selectionAnchor = anchorAt(app.project, hit.track, hit.event);
      if (!app.selection.has(hit.event.id)) return;
    }
    const ids = app.selection.has(hit.event.id) ? [...app.selection] : [...expandGroups(app.project, [hit.event.id])];
    const base = app.project;
    const video = allEventsIn(base, ids).some((ev) => ev.type === 'video');
    if (hit.zone !== 'body' && !shiftClick) {
      app.begin();
      this.drag = { kind: 'trim', base, ids, edge: hit.zone, x0: x, anchor: hit.event, video };
    } else {
      const typed = base.tracks.filter((t) => t.type === hit.track.type);
      this.drag = { kind: 'move', base, ids, x0: x, y0: y, startTrack: typed.indexOf(hit.track), type: hit.track.type, started: false, anchor: hit.event, clickT: this.t(x), video, shiftClick };
    }
  }

  /** The marker bar: drag a tag to move it, click it to go to it. */
  private markerDown(e: PointerEvent, x: number): void {
    const m = this.markerAt(x);
    if (!m) { this.drag = null; return; }
    this.drag = { kind: 'marker', id: m.id, x0: x, base: m.time, length: m.length ?? 0, part: this.regionPart(m, x), started: false };
    void e;
  }

  private pointerMove(e: PointerEvent): void {
    if (e.pointerType === 'mouse') this.coarse = false;
    const [x, y] = this.local(e);
    if (this.pick) { this.pickMove(x, y); return; }
    const d = this.drag;
    if (!d && this.selecting && y >= RULER) {
      // Nothing on the lanes is a handle for the Selection tool.
      this.canvas.style.cursor = 'default';
      this.canvas.title = '';
      if (this.hoverLevel) { this.hoverLevel = null; this.draw(); }
      return;
    }
    if (!d) {
      const button = y >= RULER ? this.buttonAt(x, y) : null;
      if (button) {
        this.canvas.style.cursor = 'pointer';
        this.canvas.title = button.which === 'pancrop' ? 'Event Pan/Crop' : button.event.type === 'audio' ? 'Audio Event FX' : 'Event FX';
        return;
      }
      const vel = y >= RULER ? this.velocityAt(x, y) : null;
      if (vel) {
        const v = vel.point !== undefined ? vel.event.velocity!.find((q) => q.time === vel.point)!.value : velocityAt(vel.event.velocity!, animTime(vel.event, this.t(x)));
        this.canvas.style.cursor = vel.point !== undefined ? 'move' : 'copy';
        this.canvas.title = `Velocity: ${fmt(v * 100, 1)} %${vel.point !== undefined ? ' (drag to move, Alt keeps its time; double-click to type it; right-click for more)' : ' (double-click to add a point)'}`;
        return;
      }
      const env = y >= RULER ? this.envAt(x, y) : null;
      if (env) {
        const v = env.point !== undefined ? env.track.envelopes!.find((q) => q.kind === env.kind)!.points.find((q) => q.time === env.point)!.value : envelopeValueAt(env.track, env.kind, this.t(x));
        this.canvas.style.cursor = env.point !== undefined ? 'move' : 'copy';
        this.canvas.title = `${ENVELOPE_INFO[env.kind].label}: ${formatEnvelopeValue(env.kind, v)}${env.point !== undefined ? ' (drag to move; double-click to type it; right-click for more)' : ' (double-click to add a point)'}`;
        return;
      }
      const lvl = y >= RULER ? this.levelAt(x, y) : null;
      if (lvl) {
        this.canvas.style.cursor = 'ns-resize';
        this.canvas.title = `${lvl.event.type === 'video' ? 'Opacity' : 'Gain'}: ${this.levelText(lvl.event)} (drag to change; double-click the line to reset)`;
        if (this.hoverLevel !== lvl.event.id) { this.hoverLevel = lvl.event.id; this.draw(); }
        return;
      }
      if (this.hoverLevel) { this.hoverLevel = null; this.draw(); }
      const fade = y >= RULER ? this.fadeAt(x, y) : null;
      const hit = y >= RULER && !fade ? this.hit(x, y) : null;
      const range = y >= RULER_TOP && y < RULER ? this.rangeZone(x, y) : null;
      const marker = y < MARKER_BAR ? this.markerAt(x) : null;
      const stretching = !!hit && hit.zone !== 'body' && (e.ctrlKey || e.metaKey || this.app.prefs.stretchTool);
      this.canvas.style.cursor = fade ? (fade.edge === 'in' ? 'ne-resize' : 'nw-resize') : hit ? (hit.zone === 'body' ? 'grab' : stretching ? 'col-resize' : 'ew-resize') : marker ? (this.regionPart(marker, x) === 'all' ? 'grab' : 'ew-resize') : range === 'start' || range === 'end' ? 'ew-resize' : range === 'move' ? 'grab' : y < RULER && y >= RULER_TOP ? 'text' : 'default';
      this.canvas.title = marker ? `${this.markerLabel(marker)}${marker.name ? `: ${marker.name}` : ''} at ${formatRuler(marker.time, this.app.project.settings)}${marker.length ? ` to ${formatRuler(markerEnd(marker), this.app.project.settings)} (drag it or an end, double-click to select its time, right-click for more)` : ' (drag to move, double-click to rename, right-click for more)'}` : fade ? `Fade ${fade.edge}: drag to change` : '';
      return;
    }
    this.shiftHeld = e.shiftKey || this.chipHeld;
    this.lastMove = e;
    if (e.pointerType === 'touch' && !['scrub', 'level', 'band'].includes(d.kind)) this.showSnapChip(true);
    if (d.kind === 'velocity') {
      if (!d.started) {
        if (Math.abs(x - d.x0) < 3 && Math.abs(y - d.y0) < 3) return;
        d.started = true;
        this.app.begin();
      }
      const r = this.rows().find((q) => q.track.events.some((ev) => ev.id === d.id));
      const ev = r?.track.events.find((q) => q.id === d.id) as VideoEvent | undefined;
      if (!r || !ev) return;
      const value = this.velocityValue(y, r);
      // The point's time is the event's own: placed on the timeline's grid, kept inside the event and between its neighbours.
      const at = e.altKey ? d.time0 : Math.round(Math.min(d.hi, Math.max(d.lo, animTime(ev, Math.min(eventEnd(ev), Math.max(ev.start, this.snap(Math.max(0, ev.start + (d.time0 - ev.offset) + (x - d.x0) / this.pxPerTick), new Set())))))));
      this.app.update(updateEvent<VideoEvent>(d.base, d.id, (q) => withVelocity(q, q.velocity!.map((k) => (k.time === d.time0 ? { ...k, time: at, value } : k)))));
      this.canvas.title = `Velocity: ${fmt(value * 100, 1)} % at ${formatRuler(ev.start + (at - ev.offset), this.app.project.settings)}`;
      this.draw();
      return;
    }
    if (d.kind === 'env') {
      if (!d.started) {
        if (Math.abs(x - d.x0) < 3 && Math.abs(y - d.y0) < 3) return;
        d.started = true;
        this.app.begin();
      }
      const r = this.rows().find((q) => q.track.id === d.trackId);
      if (!r) return;
      const { top, bottom } = this.envLane(r);
      const value = envelopeFromUnit(d.env, (bottom - y) / (bottom - top));
      // Alt keeps the time (value only).
      const t = e.altKey ? d.time0 : Math.round(Math.min(d.hi, Math.max(d.lo, this.snap(Math.max(0, d.time0 + (x - d.x0) / this.pxPerTick), new Set()))));
      this.app.update(updateTrackEnvelope(d.base, d.trackId, d.env, (v) => setEnvelopePoint(v, d.time0, { time: t, value })));
      this.canvas.title = `${ENVELOPE_INFO[d.env].label}: ${formatEnvelopeValue(d.env, envelopeFromUnit(d.env, (bottom - y) / (bottom - top)))} at ${formatRuler(t, this.app.project.settings)}`;
      this.draw();
      return;
    }
    if (d.kind === 'level') {
      if (!d.started) {
        if (Math.abs(y - d.y0) < 2) return;
        d.started = true;
        this.app.begin();
      }
      // Fine adjustment with Ctrl: a tenth of the movement.
      const du = ((d.y0 - y) / d.span) * (e.ctrlKey || e.metaKey ? 0.1 : 1);
      const u = Math.min(1, Math.max(0, d.u0 + du));
      if (d.video) this.app.update(setEventLevels(d.base, d.ids, { video: true, delta: u - d.u0 }));
      else this.app.update(setEventLevels(d.base, d.ids, d.u0 > 0 ? { video: false, factor: u / d.u0 } : { video: false, factor: 1, absolute: u }));
      const now = findEvent(this.app.project, d.anchor.id)?.event;
      if (now) this.canvas.title = `${d.video ? 'Opacity' : 'Gain'}: ${this.levelText(now)}`;
      this.draw();
      return;
    }
    if (d.kind === 'range') {
      if (!d.started && Math.abs(x - d.x0) < 3) return;
      d.started = true;
      const t = this.snap(Math.max(0, this.t(x)), new Set());
      if (d.mode === 'new') this.app.setTimeSelection([d.anchor, t]);
      else if (d.mode === 'move' && d.base) {
        const len = d.base[1] - d.base[0];
        const start = this.snap(Math.max(0, d.base[0] + (this.t(x) - this.t(d.x0))), new Set());
        this.app.setTimeSelection([start, start + len]);
      } else if (d.base) this.app.setTimeSelection(d.mode === 'start' ? [t, d.base[1]] : [d.base[0], t]);
      this.draw();
      return;
    }
    if (d.kind === 'marker') {
      if (!d.started && Math.abs(x - d.x0) < 3) return;
      if (!d.started) { d.started = true; d.project = this.app.project; this.app.begin(); }
      const by = (x - d.x0) / this.pxPerTick;
      const least = minEventLength(d.project!);
      const end = d.base + d.length;
      if (d.part === 'end') this.app.update(updateMarkers(d.project!, new Map([[d.id, { length: Math.max(least, this.snap(Math.max(0, end + by), new Set()) - d.base) }]])));
      else if (d.part === 'start') { const t = Math.min(end - least, this.snap(Math.max(0, d.base + by), new Set())); this.app.update(updateMarkers(d.project!, new Map([[d.id, { time: t, length: end - t }]]))); }
      else this.app.update(updateMarkers(d.project!, new Map([[d.id, { time: this.snap(Math.max(0, d.base + by), new Set()) }]])));
      this.draw();
      return;
    }
    if (d.kind === 'scrub') {
      this.app.seek(this.app.place(Math.max(0, this.t(x))));
    } else if (d.kind === 'band') {
      this.moveBand(d, x, y);
    } else if (d.kind === 'fade') {
      const a = d.anchor;
      const [s0, s1] = this.spanOf(a);
      const from = d.edge === 'in' ? s0 + Math.min(s1 - s0, a.fadeIn ?? 0) : s1 - Math.min(s1 - s0, a.fadeOut ?? 0);
      const target = this.snap(Math.max(s0, Math.min(s1, from + (x - d.x0) / this.pxPerTick)), new Set([a.id]), { video: false, trackIds: new Set([this.trackOf(a.id)]) });
      const len = d.edge === 'in' ? target - s0 : s1 - target;
      // Every selected audio event gets the same fade length (limited to its own length).
      this.app.update(setAudioFade(d.base, d.ids, d.edge, Math.max(0, len)));
    } else if (d.kind === 'stretch') {
      if (!d.started) {
        if (Math.abs(x - d.x0) < 3) return;
        d.started = true;
        this.app.begin();
      }
      const edgeT = d.edge === 'start' ? d.anchor.start : eventEnd(d.anchor);
      const target = this.snap(edgeT + (x - d.x0) / this.pxPerTick, new Set(d.ids), { video: d.video, trackIds: this.tracksOf(d.base, d.ids) });
      this.app.update(stretchEvents(d.base, d.ids, d.edge, target - edgeT));
      const now = findEvent(this.app.project, d.anchor.id)?.event;
      if (now) this.canvas.title = `Time stretch: ×${(now.rate ?? 1).toFixed(3)} (${formatRuler(now.length, this.app.project.settings)})`;
    } else if (d.kind === 'trim') {
      const exclude = new Set(d.ids);
      const edgeT = d.edge === 'start' ? d.anchor.start : eventEnd(d.anchor);
      const target = this.snap(edgeT + (x - d.x0) / this.pxPerTick, exclude, { video: d.video, trackIds: this.tracksOf(d.base, d.ids) });
      const scope = this.app.ripple;
      this.app.update(scope ? rippleTrim(d.base, d.ids, d.edge, target - edgeT, scope) : trimEvents(d.base, d.ids, d.edge, target - edgeT));
    } else if (d.kind === 'move') {
      if (!d.started) {
        if (Math.abs(x - d.x0) < 4 && Math.abs(y - d.y0) < 4) return;
        d.started = true;
        // A Shift-drag of an unselected event moves it (and its group) alone.
        if (d.shiftClick && !d.ids.every((id) => this.app.selection.has(id))) this.app.select(d.ids);
        this.app.begin();
        this.canvas.style.cursor = 'grabbing';
      }
      const exclude = new Set(d.ids);
      const raw = (x - d.x0) / this.pxPerTick;
      // The first and last edges of the moved group snap, whichever lands closer to a target.
      const moved = allEventsIn(d.base, d.ids);
      const g0 = Math.min(...moved.map((ev) => ev.start));
      const g1 = Math.max(...moved.map(eventEnd));
      const trackIds = this.tracksOf(d.base, d.ids);
      const sStart = this.snap(g0 + raw, exclude, { video: d.video, trackIds });
      const startHit = this.snapHit;
      const sEnd = this.snap(g1 + raw, exclude, { video: d.video, trackIds });
      const endHit = this.snapHit;
      const useEnd = endHit !== null && (startHit === null || Math.abs(endHit.t - (g1 + raw)) < Math.abs(startHit.t - (g0 + raw)));
      this.snapHit = useEnd ? endHit : startHit;
      // One delta for the whole group keeps linked audio and video in sync.
      const delta = useEnd ? sEnd - g1 : sStart - g0;
      const row = this.rowAt(y);
      const typed = d.base.tracks.filter((t) => t.type === d.type);
      const over = row && row.track.type === d.type ? typed.findIndex((t) => t.id === row.track.id) : -1;
      const shift = over >= 0 ? over - d.startTrack : 0;
      const scope = this.app.ripple;
      this.app.update(scope ? rippleMove(d.base, d.ids, delta, scope, shift, d.type) : moveEvents(d.base, d.ids, delta, shift, d.type));
    }
    this.draw();
  }

  /**
   * The band's selection: its base and every event intersecting its time span on the rows it touches,
   * recomputed from the base on every move (the events themselves, as they are: no group expansion).
   */
  private moveBand(d: Extract<Drag, { kind: 'band' }>, x: number, y: number): void {
    d.x1 = x;
    d.y1 = y;
    const [t0, t1] = [this.t(Math.min(d.x0, x)), this.t(Math.max(d.x0, x))];
    const ids = new Set(d.base);
    for (const r of this.rows()) {
      if (r.y + r.h < Math.min(d.y0, y) || r.y > Math.max(d.y0, y)) continue;
      for (const ev of eventsInRange(r.track, t0, t1)) ids.add(ev.id);
    }
    this.app.selection = ids;
    this.app.changed();
  }

  private trackOf(id: Id): Id {
    return findEvent(this.app.project, id)?.track.id ?? '';
  }

  private tracksOf(p: Project, ids: readonly Id[]): Set<Id> {
    const set = new Set(ids);
    return new Set(p.tracks.filter((t) => t.events.some((e) => set.has(e.id))).map((t) => t.id));
  }

  private pointerUp(e: PointerEvent): void {
    if (this.pick) { this.pickUp(e); return; }
    const d = this.drag;
    this.drag = null;
    this.snapHit = null;
    this.shiftHeld = false;
    if (!d) return;
    const app = this.app;
    if (d.kind === 'velocity') {
      if (d.started) app.end('Velocity point');
      this.canvas.title = '';
      this.draw();
      return;
    }
    if (d.kind === 'env') {
      if (d.started) app.end(`${ENVELOPE_INFO[d.env].label} envelope point`);
      this.canvas.title = '';
      this.draw();
      return;
    }
    if (d.kind === 'level') {
      if (d.started) app.end(d.video ? 'Event opacity' : 'Event gain');
      this.canvas.title = '';
      this.draw();
      return;
    }
    if (d.kind === 'range') {
      // A click without a drag positions the cursor, as before.
      if (!d.started && d.mode === 'new') app.seek(app.place(Math.max(0, this.t(d.x0))));
    } else if (d.kind === 'trim') app.end('Trim');
    else if (d.kind === 'stretch') {
      if (d.started) app.end('Time stretch');
      else if (d.toggle) app.toggleSelect(d.anchor.id);
      this.canvas.title = '';
    }
    else if (d.kind === 'fade') app.end(d.edge === 'in' ? 'Audio fade in' : 'Audio fade out');
    else if (d.kind === 'marker') {
      if (d.started) app.end(d.length ? (d.part === 'all' ? 'Move region' : 'Resize region') : 'Move marker');
      else app.seek(d.base);
    } else if (d.kind === 'move') {
      if (d.started) app.end('Move');
      else if (d.shiftClick) {
        const ti = app.project.tracks.indexOf(findEvent(app.project, d.anchor.id)?.track as Track);
        this.selectRange(ti, d.anchor.start, eventEnd(d.anchor), d.shiftClick === 'add-range');
      } else app.seek(app.place(Math.max(0, d.clickT)));
    } else if (d.kind === 'band' && Math.abs(d.x1 - d.x0) < 3 && Math.abs(d.y1 - d.y0) < 3) {
      const [x, y] = this.local(e);
      const row = this.rowAt(y);
      if (e.shiftKey && row && app.selectionAnchor) {
        const t = this.t(x);
        this.selectRange(row.index, t, t, e.ctrlKey || e.metaKey);
      } else app.seek(app.place(Math.max(0, this.t(x))));
    }
    this.canvas.style.cursor = 'default';
    this.draw();
  }

  private cancelDrag(): void {
    this.pickCancel();
    const d = this.drag;
    if (d && (d.kind === 'trim' || d.kind === 'fade' || ((d.kind === 'move' || d.kind === 'marker' || d.kind === 'stretch' || d.kind === 'env' || d.kind === 'velocity' || d.kind === 'level') && d.started))) this.app.cancel();
    if (d?.kind === 'range' && d.started) this.app.setTimeSelection(d.base);
    this.drag = null;
    this.snapHit = null;
    this.shiftHeld = false;
    this.draw();
  }

  /** Esc during a drag restores the state from before it; otherwise the Selection tool gives way to the Edit tool (the selection stays). */
  escape(): boolean {
    if (this.drag || this.pick) { this.cancelDrag(); return true; }
    if (this.selecting) { this.setTimelineTool('edit'); return true; }
    return false;
  }

  private doubleClick(e: MouseEvent): void {
    const [x, y] = this.local(e);
    if (y < MARKER_BAR) {
      const m = this.markerAt(x);
      if (m?.length) this.app.setTimeSelection([m.time, markerEnd(m)]);
      else if (m) this.renameMarker(m.id);
      else this.renameMarker(this.app.insertMarker(this.snap(Math.max(0, this.t(x)), new Set())));
      return;
    }
    if (y < RULER) {
      // Double-clicking the selection bar selects the whole project's time.
      if (y < SEL_BAR) this.app.setTimeSelection([0, projectEnd(this.app.project)]);
      return;
    }
    const vel = this.velocityAt(x, y);
    if (vel) {
      if (vel.point !== undefined) velocityPointDialog(this.app, vel.event.id, vel.point);
      else { const at = animTime(vel.event, this.app.place(Math.max(0, this.t(x)))); this.app.edit('Add velocity point', (p) => updateEvent<VideoEvent>(p, vel.event.id, (q) => withVelocity(q, insertKey(q.velocity!, at, (k) => k.value, (b, value) => ({ ...b, value }))))); }
      return;
    }
    const env = this.envAt(x, y);
    if (env) {
      if (env.point !== undefined) envelopePointDialog(this.app, env.track.id, env.kind, env.point);
      else { const t = this.app.place(Math.max(0, this.t(x))); this.app.edit(`Add ${ENVELOPE_INFO[env.kind].label.toLowerCase()} point`, (p) => updateTrackEnvelope(p, env.track.id, env.kind, (v) => addEnvelopePoint(v, t))); }
      return;
    }
    const lvl = this.levelAt(x, y);
    if (lvl) {
      const video = lvl.event.type === 'video';
      const ids = this.app.selection.has(lvl.event.id) ? this.app.selectedEvents().filter((ev) => (ev.type === 'video') === video).map((ev) => ev.id) : [lvl.event.id];
      this.app.edit(video ? 'Reset opacity' : 'Reset gain', (p) => setEventLevels(p, ids, video ? { video: true, delta: 1 } : { video: false, factor: 1, absolute: 1 }));
      return;
    }
    const tr = this.transitionAt(x, y);
    if (tr) { this.onTransition?.(tr.event.id, tr.edge); return; }
    const hit = this.hit(x, y);
    if (hit?.event.type === 'video') this.onOpenEvent?.(hit.event.id);
  }

  // Track envelopes and event level lines (0.2.2)

  /** The band of a row an envelope uses: its value range from bottom to top. */
  private envLane(r: { y: number; h: number }): { top: number; bottom: number } {
    return { top: r.y + 5, bottom: r.y + r.h - 5 };
  }

  private envY(kind: EnvelopeKind, v: number, r: { y: number; h: number }): number {
    const { top, bottom } = this.envLane(r);
    return bottom - envelopeUnit(kind, v) * (bottom - top);
  }

  /** A visible envelope's point (its time) or line under the pointer, nearest first. */
  private envAt(x: number, y: number): { track: Track; kind: EnvelopeKind; point?: Ticks } | null {
    const r = this.rowAt(y);
    if (!r || r.h < 24) return null;
    const envs = (r.track.envelopes ?? []).filter((e) => !e.hidden);
    if (!envs.length) return null;
    let best: { track: Track; kind: EnvelopeKind; point?: Ticks; d: number } | null = null;
    for (const e of envs) {
      for (const p of e.points) {
        const px = this.x(p.time);
        if (Math.abs(px - x) > ENV_NEAR + 1) continue;
        const d = Math.hypot(px - x, this.envY(e.kind, p.value, r) - y);
        if (d <= ENV_NEAR + 1 && (!best || d < best.d)) best = { track: r.track, kind: e.kind, point: p.time, d };
      }
    }
    if (best) return best;
    const t = this.t(x);
    for (const e of envs) {
      const d = Math.abs(this.envY(e.kind, envelopeAt(e, t), r) - y);
      if (d <= ENV_NEAR - 1 && (!best || d < best.d)) best = { track: r.track, kind: e.kind, d };
    }
    return best;
  }

  // Velocity envelopes on video events (0.2.7): −100 % at the bottom of the event, 100 % in the middle, 300 % at the top, as VEGAS shows them.

  private velocityY(v: number, r: { y: number; h: number }): number {
    const top = r.y + 2 + EVENT_HEAD;
    const span = Math.max(1, r.h - 4 - EVENT_HEAD);
    return top + (1 - Math.min(1, Math.max(0, (v - VELOCITY_SHOWN[0]) / (VELOCITY_SHOWN[1] - VELOCITY_SHOWN[0])))) * span;
  }

  private velocityValue(y: number, r: { y: number; h: number }): number {
    const top = r.y + 2 + EVENT_HEAD;
    const span = Math.max(1, r.h - 4 - EVENT_HEAD);
    const u = Math.min(1, Math.max(0, 1 - (y - top) / span));
    // Whole percents, and 100 % held near the middle so a point is easily put back there.
    const v = Math.round((VELOCITY_SHOWN[0] + u * (VELOCITY_SHOWN[1] - VELOCITY_SHOWN[0])) * 100) / 100;
    return Math.abs(v - 1) < 0.03 ? 1 : v;
  }

  /** A shown velocity envelope's point (its animation time) or line under the pointer. */
  private velocityAt(x: number, y: number): { event: VideoEvent; point?: Ticks } | null {
    if (!this.app.prefs.showVelocity) return null;
    const r = this.rowAt(y);
    if (!r || r.h < 30 || r.track.type !== 'video') return null;
    const t = this.t(x);
    for (const e of eventsInRange(r.track, t - ENV_NEAR / this.pxPerTick, t + ENV_NEAR / this.pxPerTick).reverse()) {
      const v = e as VideoEvent;
      if (!v.velocity?.length) continue;
      for (const p of v.velocity) {
        const px = this.x(v.start + (p.time - v.offset));
        if (Math.hypot(px - x, this.velocityY(p.value, r) - y) <= ENV_NEAR + 1) return { event: v, point: p.time };
      }
      if (t >= v.start && t < eventEnd(v) && Math.abs(this.velocityY(velocityAt(v.velocity, animTime(v, t)), r) - y) <= ENV_NEAR - 1) return { event: v };
    }
    return null;
  }

  private drawVelocity(track: Track, r: { y: number; h: number }, t0: Ticks, t1: Ticks): void {
    if (!this.app.prefs.showVelocity || track.type !== 'video' || r.h < 30) return;
    const g = this.g;
    for (const ev of eventsInRange(track, t0, t1)) {
      const e = ev as VideoEvent;
      if (!e.velocity?.length) continue;
      const [x0, x1] = [this.x(e.start), this.x(eventEnd(e))];
      if (x1 - x0 < 4) continue;
      g.save();
      g.beginPath();
      g.rect(x0, r.y, x1 - x0, r.h);
      g.clip();
      g.strokeStyle = C.velocity;
      g.fillStyle = C.velocity;
      g.lineWidth = 1.5;
      g.beginPath();
      for (let x = Math.max(0, Math.floor(x0)); x <= x1; x += 2) {
        const yy = this.velocityY(velocityAt(e.velocity, animTime(e, this.t(x))), r);
        if (x <= Math.max(0, Math.floor(x0))) g.moveTo(x, yy); else g.lineTo(x, yy);
      }
      g.stroke();
      for (const p of e.velocity) {
        const px = this.x(e.start + (p.time - e.offset));
        if (px < x0 - ENV_POINT || px > x1 + ENV_POINT) continue;
        g.fillRect(Math.round(px - ENV_POINT), Math.round(this.velocityY(p.value, r) - ENV_POINT), ENV_POINT * 2, ENV_POINT * 2);
      }
      g.restore();
    }
  }

  private velocityMenu(e: MouseEvent, vel: { event: VideoEvent; point?: Ticks }, x: number): void {
    const app = this.app;
    const id = vel.event.id;
    const put = (label: string, fn: (keys: VelocityPoint[]) => VelocityPoint[] | null) => app.edit(label, (p) => updateEvent<VideoEvent>(p, id, (q) => withVelocity(q, q.velocity ? fn(q.velocity) : null)));
    const at = vel.point ?? animTime(vel.event, app.place(Math.max(0, this.t(x))));
    const point = vel.point !== undefined ? vel.event.velocity!.find((k) => k.time === vel.point) : undefined;
    const set = (v: number) => put('Velocity point', (keys) => keys.map((k) => (k.time === at ? { ...k, value: v } : k)));
    showMenu(e.clientX, e.clientY, [
      ...(point ? [
        { label: 'Properties…', run: () => velocityPointDialog(app, id, at) },
        { label: 'Set To', run: () => {}, items: [[-1, '−100 % (backward)'], [0, '0 % (still)'], [0.5, '50 %'], [1, '100 % (as it is)'], [2, '200 %'], [3, '300 %']].map(([v, l]) => ({ label: String(l), checked: point.value === v, run: () => set(Number(v)) })) },
        { label: 'Curve to the Next Point', run: () => {}, items: INTERPS.map((i) => ({ label: INTERP_LABELS[i], checked: point.interp === i, run: () => put('Velocity curve', (keys) => keys.map((k) => (k.time === at ? { ...k, interp: i } : k))) })) },
        { label: 'Delete Point', disabled: vel.event.velocity!.length < 2, run: () => put('Delete velocity point', (keys) => keys.filter((k) => k.time !== at)) },
      ] : [{ label: 'Add Point', run: () => put('Add velocity point', (keys) => insertKey(keys, at, (k) => k.value, (b, value) => ({ ...b, value }))) }]),
      null,
      { label: 'Reset All Points to 100 %', run: () => put('Reset velocity', (keys) => keys.map((k) => ({ ...k, value: 1 }))) },
      { label: 'Remove Velocity Envelope', run: () => put('Remove velocity envelope', () => null) },
    ]);
  }

  /** An event's level line: opacity (video) or gain (audio, the top is 0 dB; louder stays at the top). */
  private levelOf(e: TimelineEvent, r: { y: number; h: number }): { y: number; u: number; top: number; span: number } {
    const top = r.y + 2 + EVENT_HEAD;
    const span = Math.max(1, r.h - 4 - EVENT_HEAD);
    const u = e.type === 'video' ? e.opacity : Math.min(1, e.gain);
    return { y: top + (1 - u) * span, u, top, span };
  }

  private levelAt(x: number, y: number): { event: TimelineEvent; u: number; span: number } | null {
    const r = this.rowAt(y);
    if (!r || r.h < 30) return null;
    const t = this.t(x);
    for (const e of eventsInRange(r.track, t, t + 1).reverse()) {
      const x0 = this.x(e.start);
      const x1 = this.x(eventEnd(e));
      // Clear of the trim edges and the fade handles; too narrow an event uses Event Properties instead.
      if (x1 - x0 < 2 * (EDGE + FADE_GRIP) + 6 || x < x0 + EDGE + FADE_GRIP || x > x1 - EDGE - FADE_GRIP) continue;
      const l = this.levelOf(e, r);
      if (Math.abs(y - l.y) <= 3) return { event: e, u: l.u, span: l.span };
    }
    return null;
  }

  private levelText(e: TimelineEvent): string {
    if (e.type === 'video') return `${fmt(e.opacity * 100, 1)} %`;
    return e.gain <= 0 ? '-inf dB (silent)' : `${e.gain > 1 ? '+' : ''}${fmt(20 * Math.log10(e.gain), 2)} dB`;
  }

  private drawEnvelopes(r: { track: Track; y: number; h: number }, w: number): void {
    const envs = (r.track.envelopes ?? []).filter((e) => !e.hidden);
    if (!envs.length || r.h < 24) return;
    const g = this.g;
    // Their colors are light: on light rows the line, its points and its name get dark edges.
    const edge = theme.s.scheme === 'light' ? 'rgba(16,20,26,0.7)' : null;
    for (const e of envs) {
      g.strokeStyle = ENVELOPE_COLORS[e.kind];
      g.fillStyle = ENVELOPE_COLORS[e.kind];
      g.lineWidth = 1.5;
      g.beginPath();
      const discrete = ENVELOPE_INFO[e.kind].discrete;
      let prevY: number | null = null;
      for (let x = 0; x <= w; x += 2) {
        const yy = this.envY(e.kind, envelopeAt(e, this.t(x)), r);
        if (prevY === null) g.moveTo(x, yy);
        else if (discrete && yy !== prevY) { g.lineTo(x, prevY); g.lineTo(x, yy); }
        else g.lineTo(x, yy);
        prevY = yy;
      }
      if (edge) { g.strokeStyle = edge; g.lineWidth = 3.5; g.stroke(); g.strokeStyle = ENVELOPE_COLORS[e.kind]; g.lineWidth = 1.5; }
      g.stroke();
      g.lineWidth = 1;
      for (const p of e.points) {
        const px = this.x(p.time);
        if (px < -ENV_POINT || px > w + ENV_POINT) continue;
        const py = this.envY(e.kind, p.value, r);
        if (edge) { g.fillStyle = edge; g.fillRect(Math.round(px - ENV_POINT) - 1, Math.round(py - ENV_POINT) - 1, ENV_POINT * 2 + 2, ENV_POINT * 2 + 2); g.fillStyle = ENVELOPE_COLORS[e.kind]; }
        g.fillRect(Math.round(px - ENV_POINT), Math.round(py - ENV_POINT), ENV_POINT * 2, ENV_POINT * 2);
      }
      g.font = '10px system-ui, sans-serif';
      const name = ENVELOPE_INFO[e.kind].label + (e.kind === 'pan' ? ' (R top)' : '');
      const base = this.envY(e.kind, envelopeAt(e, this.t(4)), r) - 4;
      if (edge) { g.fillStyle = edge; g.fillRect(2, base - 9, g.measureText(name).width + 4, 12); g.fillStyle = ENVELOPE_COLORS[e.kind]; }
      g.fillText(name, 4, base);
    }
  }

  private envelopeMenu(e: MouseEvent, env: { track: Track; kind: EnvelopeKind; point?: Ticks }, x: number): void {
    const app = this.app;
    const id = env.track.id;
    const label = ENVELOPE_INFO[env.kind].label;
    const t = app.place(Math.max(0, this.t(x)));
    const items: (MenuItem | null)[] = [];
    if (env.point !== undefined) {
      const at = env.point;
      const point = env.track.envelopes!.find((v) => v.kind === env.kind)!.points.find((q) => q.time === at)!;
      items.push(
        { label: 'Edit Point…', run: () => envelopePointDialog(app, id, env.kind, at) },
        { label: 'Delete Point', disabled: env.track.envelopes!.find((v) => v.kind === env.kind)!.points.length < 2, run: () => app.edit(`Delete ${label.toLowerCase()} point`, (p) => updateTrackEnvelope(p, id, env.kind, (v) => removeEnvelopePoints(v, new Set([at])))) },
        { label: 'Reset Point', title: 'Back to the neutral value', run: () => app.edit(`Reset ${label.toLowerCase()} point`, (p) => updateTrackEnvelope(p, id, env.kind, (v) => setEnvelopePoint(v, at, { value: ENVELOPE_INFO[env.kind].initial }))) },
        ...(ENVELOPE_INFO[env.kind].discrete ? [] : [{ label: 'Curve', run: () => {}, items: INTERPS.map((i) => ({ label: INTERP_LABELS[i], checked: point.interp === i, run: () => app.edit('Envelope curve', (p) => updateTrackEnvelope(p, id, env.kind, (v) => setEnvelopeInterp(v, new Set([at]), i))) })) }]),
        null,
      );
    } else {
      items.push({ label: 'Add Point', run: () => app.edit(`Add ${label.toLowerCase()} point`, (p) => updateTrackEnvelope(p, id, env.kind, (v) => addEnvelopePoint(v, t))) }, null);
    }
    items.push(
      { label: 'Reset All', title: 'One neutral point: the envelope changes nothing', run: () => app.edit(`Reset ${label.toLowerCase()} envelope`, (p) => updateTrackEnvelope(p, id, env.kind, (v) => ({ ...createEnvelope(env.kind, v.points[0]?.time ?? 0), ...(v.hidden ? { hidden: true } : {}) }))) },
      { label: 'Hide Envelope', title: 'Hidden envelopes still apply', run: () => app.edit('Hide envelope', (p) => updateTrackEnvelope(p, id, env.kind, (v) => ({ ...v, hidden: true }))) },
      { label: 'Remove Envelope', run: () => app.edit(`Remove ${label.toLowerCase()} envelope`, (p) => updateTrackEnvelope(p, id, env.kind, () => null)) },
    );
    showMenu(e.clientX, e.clientY, items);
  }

  /** Opens a transition's properties: the fade-in (`in`) or the exit fade (`out`) of a video event. */
  onTransition: ((id: Id, edge: 'in' | 'out') => void) | null = null;
  /** Opens the time selection's properties. */
  onTimeSelection: (() => void) | null = null;
  /** Renders the time selection. */
  onRenderSelection: (() => void) | null = null;

  /** The transition region (a fade-in or an exit fade of a video event) under the point. */
  private transitionAt(x: number, y: number): { event: VideoEvent; edge: 'in' | 'out' } | null {
    const row = this.rowAt(y);
    // The event's head strip always belongs to the event itself (so a fully faded event can still be
    // selected, dragged and opened); transitions are the body below it.
    if (!row || row.track.type !== 'video' || y < row.y + 2 + EVENT_HEAD) return null;
    const t = this.t(x);
    const slack = 3 / this.pxPerTick;
    const list = eventsInRange(row.track, t - slack, t + slack);
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i] as VideoEvent;
      if (t < e.start - slack || t > eventEnd(e) + slack) continue;
      const f = videoFades(row.track, e);
      // A split chain's windows are anchored to the chain: its fade-in belongs to its first member, its exit fade to its last.
      const [s0, s1] = f.span ? [f.span.start, f.span.end] : [e.start, eventEnd(e)];
      if (f.fadeIn && t <= s0 + f.fadeIn) return { event: (f.span?.first ?? e) as VideoEvent, edge: 'in' };
      if (f.fadeOut && t >= s1 - f.fadeOut) return { event: (f.span?.last ?? e) as VideoEvent, edge: 'out' };
      return null;
    }
    return null;
  }

  // Time selection

  /** Which part of the time selection the point on the ruler is on. */
  private rangeZone(x: number, y: number): 'start' | 'end' | 'move' | null {
    const r = this.app.timeSelection;
    if (!r) return null;
    const x0 = this.x(r[0]);
    const x1 = this.x(r[1]);
    const far = this.coarse ? Math.max(5, Math.min(16, (x1 - x0) / 3)) : 5;
    if (Math.abs(x - x0) <= far && Math.abs(x - x0) <= Math.abs(x - x1)) return 'start';
    if (Math.abs(x - x1) <= far) return 'end';
    if (y < SEL_BAR && x > x0 && x < x1) return 'move';
    return null;
  }

  /**
   * The ruler: dragging makes a time selection (or resizes or moves the one
   * there); a click without a drag positions the cursor; dragging from the
   * cursor's head scrubs; Shift+click extends the selection to the click.
   */
  private rulerDown(e: PointerEvent, x: number, y: number): void {
    const app = this.app;
    const t = this.snap(Math.max(0, this.t(x)), new Set());
    const zone = this.rangeZone(x, y);
    if (zone) {
      this.drag = { kind: 'range', mode: zone, x0: x, anchor: t, started: false, base: app.timeSelection };
      return;
    }
    if (e.shiftKey) {
      const r = app.timeSelection;
      const c = app.player.position;
      app.setTimeSelection(r ? [Math.min(r[0], t), Math.max(r[1], t)] : [Math.min(c, t), Math.max(c, t)]);
      this.drag = null;
      return;
    }
    if (y >= SEL_BAR && Math.abs(x - this.x(app.time)) <= (this.coarse ? 14 : 6)) {
      if (app.player.active) app.player.pause();
      this.drag = { kind: 'scrub' };
      app.seek(app.place(Math.max(0, this.t(x))));
      return;
    }
    this.drag = { kind: 'range', mode: 'new', x0: x, anchor: t, started: false, base: app.timeSelection };
  }

  private rulerMenu(e: MouseEvent): void {
    const app = this.app;
    const r = app.timeSelection;
    // A finger that opened this by staying still does not also place the cursor when it is lifted.
    if (this.drag?.kind === 'range' && !this.drag.started) this.drag = null;
    const here = this.snap(Math.max(0, this.t(this.local(e as PointerEvent)[0])), new Set());
    showMenu(e.clientX, e.clientY, [
      { label: 'Time Selection…', run: () => this.onTimeSelection?.() },
      { label: r ? 'Extend Time Selection to Here' : 'Select from the Cursor to Here', title: 'As Shift+click on the ruler', run: () => { const c = app.player.position; app.setTimeSelection(r ? [Math.min(r[0], here), Math.max(r[1], here)] : [Math.min(c, here), Math.max(c, here)]); } },
      { label: 'Select Whole Project', run: () => app.setTimeSelection([0, projectEnd(app.project)]), disabled: projectEnd(app.project) <= 0 },
      { label: 'Clear Time Selection', run: () => app.setTimeSelection(null), disabled: !r },
      null,
      { label: 'Loop Playback', key: 'Q', checked: app.loopPlayback, run: () => app.setLoopPlayback(!app.loopPlayback) },
      { label: 'Render Selection…', run: () => this.onRenderSelection?.(), disabled: !r },
      null,
      { label: 'Insert Marker at Cursor', key: 'M', run: () => app.insertMarker() },
      { label: 'Insert Region', key: 'R', disabled: !r && !app.selection.size, run: () => { app.insertRegion(); } },
    ]);
  }

  onOpenEvent: ((id: Id, tab?: string) => void) | null = null;
  /** Opens an audio event's Audio Event FX. */
  onAudioFx: ((id: Id) => void) | null = null;
  /** Opens a media entry's Media FX. */
  onMediaFx: ((assetId: Id) => void) | null = null;

  /** Event FX (video: the first effect, or Pan/Crop when there is none; audio: Audio Event FX) or Pan/Crop. */
  openEventFx(e: TimelineEvent, which: 'fx' | 'pancrop'): void {
    if (!this.app.selection.has(e.id)) this.app.select([e.id]);
    if (e.type === 'audio') { this.onAudioFx?.(e.id); return; }
    const first = e.effects.find(() => true);
    this.onOpenEvent?.(e.id, which === 'pancrop' || !first ? PAN_CROP : first.id);
  }
  /** Opens a track's Track FX. */
  onTrackFx: ((trackId: Id) => void) | null = null;
  /** Shows a media entry or subclip in Project Media (0.3.4). */
  onShowMedia: ((id: Id) => void) | null = null;
  /** Opens a track's custom compositor (0.2.4). */
  onCompositor: ((trackId: Id) => void) | null = null;
  onTrackMotion: ((trackId: Id, parent: boolean) => void) | null = null;

  /** An inline field over the marker's tag: Enter renames, Esc keeps the name. */
  renameMarker(id: Id): void {
    const list = this.app.project.markers ?? [];
    const i = list.findIndex((m) => m.id === id);
    if (i < 0) return;
    const m = list[i];
    const input = h('input', { class: 'marker-rename', value: m.name, maxlength: '500', 'aria-label': `Name of ${this.markerLabel(m).toLowerCase()}`, placeholder: this.markerLabel(m) });
    input.style.left = `${Math.max(0, Math.min(this.canvas.clientWidth - 160, this.x(m.time)))}px`;
    let done = false;
    const finish = (save: boolean) => {
      if (done) return;
      done = true;
      input.remove();
      if (save && input.value !== m.name) this.app.renameMarker(id, input.value);
      this.canvas.focus();
    };
    input.addEventListener('keydown', (ev) => { ev.stopPropagation(); if (ev.key === 'Enter') finish(true); if (ev.key === 'Escape') finish(false); });
    input.addEventListener('blur', () => finish(true));
    this.canvas.parentElement!.append(input);
    input.focus();
    input.select();
  }

  private markerMenu(e: MouseEvent, x: number): void {
    const app = this.app;
    const m = this.markerAt(x);
    const at = this.snap(Math.max(0, this.t(x)), new Set());
    this.snapHit = null;
    if (m) {
      const range = app.timeSelection;
      const own: [Ticks, Ticks] = [m.time, markerEnd(m)];
      showMenu(e.clientX, e.clientY, m.length ? [
        { label: 'Go To Start', run: () => app.seek(own[0]) },
        { label: 'Go To End', run: () => app.seek(own[1]) },
        { label: 'Select Region', run: () => app.setTimeSelection(own) },
        { label: 'Loop Region', run: () => { app.setTimeSelection(own); app.setLoopPlayback(true); } },
        { label: 'Render Region…', run: () => { app.setTimeSelection(own); this.onRenderSelection?.(); } },
        null,
        { label: 'Set to Time Selection', disabled: !range, run: () => range && app.setRegion(m.id, range[0], range[1] - range[0]) },
        { label: 'Rename…', run: () => this.renameMarker(m.id) },
        { label: 'Delete Region', run: () => app.deleteMarker(m.id) },
      ] : [
        { label: 'Go To', run: () => app.seek(m.time) },
        { label: 'Rename…', run: () => this.renameMarker(m.id) },
        { label: 'Delete', run: () => app.deleteMarker(m.id) },
      ]);
      return;
    }
    const markers = app.project.markers ?? [];
    const sel = app.timeSelection;
    showMenu(e.clientX, e.clientY, [
      { label: 'Insert Marker Here', run: () => this.renameMarker(app.insertMarker(at)) },
      { label: 'Insert Marker at Cursor', key: 'M', run: () => app.insertMarker() },
      { label: 'Insert Region', key: 'R', disabled: !sel && !app.selection.size, run: () => { const id = app.insertRegion(); if (id) this.renameMarker(id); } },
      null,
      { label: 'Delete Markers in Time Selection', disabled: !sel || !markers.some((x2) => x2.time >= sel[0] && x2.time < sel[1]), run: () => app.deleteMarker(...markers.filter((x2) => sel && x2.time >= sel[0] && x2.time < sel[1]).map((x2) => x2.id)) },
      { label: 'Delete All Markers', disabled: !markers.length, run: () => app.deleteMarker(...markers.map((x2) => x2.id)) },
    ]);
  }

  private contextMenu(e: MouseEvent): void {
    e.preventDefault();
    // A long press (the browser's or touch.ts's) ends what that finger was doing: lifting it is no tap,
    // and moving it afterwards neither pans nor draws a band.
    this.menuAt = performance.now();
    this.pickCancel();
    if (this.touchGesture?.kind === 'pick' || this.touchGesture?.kind === 'pan') this.touchGesture = { kind: 'wait' };
    const [x, y] = this.local(e);
    if (y < MARKER_BAR) { this.markerMenu(e, x); return; }
    if (y < RULER) { this.rulerMenu(e); return; }
    const vel = this.velocityAt(x, y);
    if (vel) { this.velocityMenu(e, vel, x); return; }
    const env = this.envAt(x, y);
    if (env) { this.envelopeMenu(e, env, x); return; }
    const hit = this.hit(x, y);
    const app = this.app;
    const row = this.rowAt(y);
    const at = app.place(Math.max(0, this.t(x)));
    const tr = this.transitionAt(x, y);
    // A transition's commands come first, then the event's own: an event covered by fades or
    // crossfades keeps Event FX, Pan/Crop and Properties (0.2.1).
    const transitionItems: (MenuItem | null)[] = [];
    if (tr) {
      const { event: ev, edge } = tr;
      const spec = edge === 'in' ? ev.transition : ev.transitionOut;
      const track = row!.track;
      const partner = edge === 'in' ? crossfadePartner(track, ev.id) : null;
      const partners = partner ? [partner.id] : [];
      const explicit = edge === 'in' ? ev.fadeIn : ev.fadeOut;
      // 0.2.0's label stays; the kinds move into a submenu now that the event's items follow.
      transitionItems.push(
        { label: 'Transition Properties…', title: partner ? 'The crossfade' : edge === 'in' ? 'The fade in' : 'The fade out', run: () => this.onTransition?.(ev.id, edge) },
        { label: 'Transition Type', run: () => {}, items: TRANSITION_KINDS.map((k) => ({ label: TRANSITION_INFO[k].name, checked: (spec?.kind ?? 'dissolve') === k, run: () => app.edit(`${TRANSITION_INFO[k].name} transition`, (p) => setTransition(p, ev.id, edge, k === (spec?.kind ?? 'dissolve') ? spec ?? null : createTransition(k, undefined, spec?.interp ?? 'linear'))) })) },
        ...(partners.length ? [{ label: 'Remove Crossfade (cut)', run: () => app.edit('Remove crossfade', (p) => partners.reduce((q, a) => setCrossfade(q, a, ev.id, false), p)) }] : []),
        ...(explicit ? [{ label: edge === 'in' ? 'Remove Fade In' : 'Remove Fade Out', run: () => app.edit(edge === 'in' ? 'Remove fade in' : 'Remove fade out', (p) => setFade(p, ev.id, edge, 0)) }] : []),
        null,
      );
    }
    if (hit) {
      // The Selection tool keeps what it built: the event joins the selection the menu acts on.
      if (!app.selection.has(hit.event.id)) app.select([hit.event.id], this.selecting);
      const video = hit.event.type === 'video';
      const vEvent = video ? hit.event as VideoEvent : null;
      const velocityItems: (MenuItem | null)[] = vEvent && vEvent.source.kind === 'media' ? [{
        label: 'Velocity Envelope', checked: !!vEvent.velocity?.length,
        title: 'How fast the event\'s media runs: a line on the event, from −100 % at its bottom through 100 % in the middle to 300 % at its top',
        run: () => {
          if (!vEvent.velocity?.length && !app.prefs.showVelocity) app.setPref('showVelocity', true);
          app.edit(vEvent.velocity?.length ? 'Remove velocity envelope' : 'Add velocity envelope', (p) => updateEvent<VideoEvent>(p, vEvent.id, (q) => withVelocity(q, q.velocity?.length ? null : [{ time: q.offset, interp: 'linear', value: 1 }])));
        },
      }] : [];
      const fadeItems: MenuItem[] = video ? [
        { label: 'Add Fade In', run: () => app.edit('Add fade in', (p) => setFade(p, hit.event.id, 'in', Math.min(app.transitionLength(), Math.floor(hit.event.length / 2)))), disabled: !!(hit.event as VideoEvent).fadeIn },
        { label: 'Add Fade Out', run: () => app.edit('Add fade out', (p) => setFade(p, hit.event.id, 'out', Math.min(app.transitionLength(), Math.floor(hit.event.length / 2)))), disabled: !!(hit.event as VideoEvent).fadeOut },
      ] : [];
      const audios = app.selectedEvents().filter((x): x is AudioEvent => x.type === 'audio');
      const route = (x: AudioEvent) => x.channels ?? 'both';
      const channelItems: (MenuItem | null)[] = !video && audios.length ? [{
        label: 'Channels', run: () => {},
        items: AUDIO_CHANNELS.map((c) => ({
          label: c.label, checked: audios.every((x) => route(x) === c.value),
          run: () => void app.edit(`Channels: ${c.label}`, (p) => audios.reduce((q, x) => updateEvent<AudioEvent>(q, x.id, (ev) => {
            const { channels: _old, ...rest } = ev;
            return c.value === 'both' ? rest as AudioEvent : { ...rest, channels: c.value };
          }), p)),
        })),
      }, null] : [];
      const sel = app.selectedEvents();
      const reversed = sel.length > 0 && sel.every((x) => !!x.reverse);
      const rated = sel.some((x) => (x.rate ?? 1) !== 1);
      const selAudio = sel.filter((x): x is AudioEvent => x.type === 'audio');
      // Takes (0.2.7): the event's own and its alternatives; media of the project can be added as one.
      const ev = hit.event;
      const own = ev.source.kind === 'media' ? app.project.assets[ev.source.assetId] : null;
      const fits = Object.values(app.project.assets).filter((a) => !a.unresolved && (ev.type === 'audio' ? !!a.audio : a.kind !== 'audio'));
      const takeItems: (MenuItem | null)[] = own ? [{
        label: `Takes${ev.takes?.length ? ` (${ev.takes.length + 1})` : ''}`, run: () => {},
        items: [
          { label: `${ev.native?.name || entryName(own)} (playing)`, checked: true, run: () => {} },
          ...(ev.takes ?? []).map((t, i) => ({ label: t.name || (app.project.assets[t.assetId] ? entryName(app.project.assets[t.assetId]) : 'Missing media'), run: () => app.edit('Choose take', (p) => switchTake(p, ev.id, i)) })),
          null,
          { label: 'Next Take', key: 'Alt+T', disabled: !ev.takes?.length, run: () => app.edit('Next take', (p) => cycleTakes(p, [ev.id], 1)) },
          { label: 'Previous Take', key: 'Alt+Shift+T', disabled: !ev.takes?.length, run: () => app.edit('Previous take', (p) => cycleTakes(p, [ev.id], -1)) },
          { label: 'Add Take', disabled: !fits.length, run: () => {}, items: fits.slice(0, 40).map((a) => ({ label: entryName(a), run: () => app.edit('Add take', (p) => addTake(p, [ev.id], a.id, true)) })) },
          { label: 'Rename Take…', disabled: !ev.takes?.length, run: () => {}, items: (ev.takes ?? []).map((t, i) => ({ label: t.name || entryName(app.project.assets[t.assetId] ?? own), run: () => promptName('Rename Take', 'Take name', t.name ?? '', (n) => app.edit('Rename take', (p) => renameTake(p, ev.id, i, n))) })) },
          { label: 'Delete Playing Take', disabled: !ev.takes?.length, run: () => app.edit('Delete take', (p) => deleteTake(p, ev.id, 'active')) },
        ],
      }] : [];
      const playbackItems: (MenuItem | null)[] = [
        { label: 'Reverse', checked: reversed, run: () => app.edit(reversed ? 'Play forward' : 'Reverse', (p) => setReverse(p, sel.map((x) => x.id), !reversed)) },
        { label: 'Normal Speed', disabled: !rated, run: () => app.edit('Normal speed', (p) => setRate(p, sel.map((x) => x.id), 1)) },
        ...(selAudio.length ? [{ label: 'Preserve Pitch', checked: selAudio.every((x) => x.preservePitch !== false), run: () => { const on = !selAudio.every((x) => x.preservePitch !== false); app.edit(on ? 'Preserve pitch' : 'Pitch follows rate', (p) => setPreservePitch(p, selAudio.map((x) => x.id), on)); } }, {
          label: 'Stretch Method', title: 'How a rate or pitch of the event\'s own is processed (its settings are in Properties)', run: () => {},
          items: STRETCH_METHODS.map((m) => ({ label: m.label, title: m.help, checked: selAudio.every((x) => methodOf(x) === m.value), run: () => void app.edit(`Stretch method: ${m.label}`, (p) => setStretch(p, selAudio.map((x) => x.id), { method: m.value })) })),
        }] : []),
        null,
      ];
      showMenu(e.clientX, e.clientY, [
        ...transitionItems,
        { label: video ? 'Event FX…' : 'Audio Event FX…', run: () => this.openEventFx(hit.event, 'fx') },
        ...(video ? [{ label: 'Event Pan/Crop…', run: () => this.openEventFx(hit.event, 'pancrop') }] : []),
        ...(video && hit.event.source.kind === 'media' ? [{ label: 'Media FX…', title: 'Effects on this media entry wherever it is used (before Event FX and Pan/Crop)', run: () => { const src = hit.event.source; if (src.kind === 'media') this.onMediaFx?.(src.assetId); } }] : []),
        { label: 'Properties…', key: 'Alt+Enter', run: () => this.onProperties?.() },
        null,
        { label: 'Switches', title: 'Mute, Lock, Loop and more, for the selected events', run: () => {}, items: switchItems(app) },
        null,
        { label: 'Split at Cursor', key: 'S', run: () => app.split() },
        { label: 'Trim and Join', run: () => {}, items: editItems(app) },
        { label: 'Copy', key: 'Ctrl+C', run: () => app.copy() },
        { label: 'Cut', key: 'Ctrl+X', run: () => app.cut() },
        pasteAttributesItem(app),
        { label: 'Duplicate', key: 'Ctrl+D', run: () => app.duplicate() },
        { label: 'Delete', key: 'Del', run: () => app.deleteSelection() },
        null,
        { label: 'Group', key: 'G', run: () => app.group(), disabled: app.selection.size < 2 },
        { label: 'Ungroup', key: 'U', run: () => app.ungroup(), disabled: !app.selectedEvents().some((ev) => ev.groupId) },
        ...streamItems(app, ev),
        { label: 'Select', run: () => {}, items: selectItems(app) },
        null,
        ...(fadeItems.length ? [...fadeItems, ...velocityItems, null] : []),
        ...takeItems,
        ...subclipItems(app, ev, (id) => this.onShowMedia?.(id)),
        ...playbackItems,
        ...channelItems,
      ].filter((x, i, a) => x !== null || (i > 0 && a[i - 1] !== null && i < a.length - 1)));
    } else if (row) {
      showMenu(e.clientX, e.clientY, [
        { label: 'Paste Here', key: 'Ctrl+V', run: () => { app.seek(at); app.paste(); }, disabled: !app.clipboard },
        { label: 'Insert Text Here', run: () => this.insertTextAt(at, row.track), disabled: row.track.type !== 'video' },
        null,
        ...this.trackMenuItems(row.track),
      ]);
    }
  }

  insertTextAt(at: Ticks, track?: Track): void {
    let id = '';
    this.app.edit('Insert text', (p) => {
      const r = insertText(p, at, track?.type === 'video' ? track.id : this.app.activeTrack);
      id = r.id;
      return r.project;
    });
    if (id) { this.app.select([id]); this.onOpenEvent?.(id); }
  }

  private trackMenuItems(track: Track) {
    return trackMenuItems(this.app, track, {
      rename: (id) => this.startRename(id),
      trackFx: (id) => this.onTrackFx?.(id),
      trackMotion: (id, parent) => this.onTrackMotion?.(id, parent),
      compositor: (id) => this.onCompositor?.(id),
    });
  }

  /** Rename (F2, the track menu, a double-click on the name): an inline field in the track's header. */
  startRename(trackId: Id): void {
    const el = this.headers.querySelector<HTMLElement>(`.track-header[data-track="${CSS.escape(trackId)}"] .track-name`);
    el?.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
  }

  private wheel(e: WheelEvent): void {
    e.preventDefault();
    const [x] = this.local(e);
    if (e.ctrlKey || e.metaKey) {
      this.zoom(Math.exp(-e.deltaY * 0.0015), Math.max(0, x));
      return;
    }
    const horizontal = e.shiftKey ? e.deltaY : e.deltaX;
    const vertical = e.shiftKey ? 0 : e.deltaY;
    if (horizontal) this.scrollT = Math.max(0, this.scrollT + horizontal / this.pxPerTick);
    const maxY = Math.max(0, this.contentHeight() - (this.canvas.clientHeight - RULER) + 20);
    if (vertical) this.scrollY = Math.min(maxY, Math.max(0, this.scrollY + vertical));
    this.draw();
  }

  // Drag and drop from the media and FX panels or the file system

  private dragOver(e: DragEvent): void {
    const types = e.dataTransfer?.types ?? [];
    if (!types.includes(ASSET_MIME) && !types.includes(FX_MIME) && !types.includes('Files')) return;
    e.preventDefault();
    const [x, y] = this.local(e);
    const row = this.rowAt(y);
    if (types.includes(FX_MIME)) {
      // The component type travels in the data type list (the data itself is readable only on drop).
      const generator = types.includes(GEN_TYPE);
      const audio = types.includes(AUDIO_TYPE);
      const hit = this.hit(x, y);
      if (types.includes(COMPOSITOR_TYPE)) {
        e.dataTransfer!.dropEffect = row?.track.type === 'video' ? 'copy' : 'none';
        this.dropHint = null;
      } else if (generator) {
        e.dataTransfer!.dropEffect = row?.track.type === 'video' || !row ? 'copy' : 'none';
        this.dropHint = { trackIndex: row?.index ?? -1, t: this.snap(Math.max(0, this.t(x)), new Set()) };
      } else {
        // Beside an audio track's events: its Track FX (0.3.4).
        e.dataTransfer!.dropEffect = (hit ? (hit.event.type === 'audio') === audio : audio && row?.track.type === 'audio') ? 'copy' : 'none';
        this.dropHint = null;
      }
    } else {
      e.dataTransfer!.dropEffect = 'copy';
      this.dropHint = { trackIndex: row?.index ?? -1, t: this.snap(Math.max(0, this.t(x)), new Set()) };
    }
    this.draw();
  }

  private async drop(e: DragEvent): Promise<void> {
    e.preventDefault();
    const dt = e.dataTransfer;
    this.dropHint = null;
    if (!dt) return;
    const [x, y] = this.local(e);
    const comp = readComponent(dt.getData(FX_MIME));
    if (comp) {
      this.dropComponent(comp.id, comp.preset, x, y, e.shiftKey, comp.user);
      this.draw();
      return;
    }
    const at = this.snap(Math.max(0, this.t(x)), new Set());
    const row = this.rowAt(y);
    let ids: Id[] = [];
    const assetId = dt.getData(ASSET_MIME);
    if (assetId.startsWith(SUBCLIP_DATA)) {
      const target = row?.track;
      const tracks = this.app.project.tracks;
      this.app.insertSubclip(assetId.slice(SUBCLIP_DATA.length), at, target?.type === 'video' ? target.id : null, target?.type === 'audio' ? target.id : target ? tracks.slice(tracks.indexOf(target)).find((tr) => tr.type === 'audio')?.id : null);
      this.draw();
      return;
    }
    if (assetId) ids = [assetId];
    else if (dt.files.length) {
      const items = [...dt.items].filter((i) => i.kind === 'file');
      const handles = await Promise.all(items.map(async (i) => {
        const get = (i as unknown as { getAsFileSystemHandle?: () => Promise<FileSystemHandle | null> }).getAsFileSystemHandle;
        try { const fh = get ? await get.call(i) : null; return fh?.kind === 'file' ? (fh as FileSystemFileHandle) : null; } catch { return null; }
      }));
      ids = await this.app.importFiles([...dt.files], handles);
    }
    let t = at;
    for (const id of ids) {
      const asset = this.app.project.assets[id];
      if (!asset) continue;
      const tracks = this.app.project.tracks;
      const target = row?.track;
      const videoTrack = target?.type === 'video' ? target.id : null;
      const audioTrack = target?.type === 'audio' ? target.id : (target ? tracks.slice(tracks.indexOf(target)).find((tr) => tr.type === 'audio')?.id : null);
      this.app.insertAsset(id, t, videoTrack, audioTrack);
      t += asset.kind === 'image' ? 5 * TICKS_PER_SECOND : asset.duration;
    }
    this.draw();
  }

  /**
   * A component dropped from the organizer: an effect onto a video event (to
   * every selected video event when dropped on a selected one), a pitch
   * preset onto an audio event (likewise), a transition onto an overlap, a
   * cut or an event edge, a generator onto a video track at the drop time.
   */
  private dropComponent(id: string, preset: number, x: number, y: number, shift = false, user?: string): void {
    const app = this.app;
    const comp = componentById(id);
    if (!comp) return;
    const u = user ? userPresetById(user) : undefined;
    if (user && !u) app.notify('That user preset no longer exists; the effect\'s default settings are used.', 'warn');
    const pr = u && u.component === id ? { name: u.name, params: u.params } : comp.presets[preset] ?? comp.presets[0];
    const hit = this.hit(x, y);
    const t = Math.max(0, this.t(x));
    if (comp.type === 'video-fx' && isEffectKind(id)) {
      if (hit?.event.type !== 'video') return;
      const added = app.addEffect(id, hit.event.id, structuredClone(pr.params) as never);
      if (added) this.onOpenEvent?.(added.eventId, added.fxId);
    } else if (comp.type === 'audio-fx' && id === PITCH_SHIFT_ID) {
      if (hit?.event.type === 'audio') app.applyPitch(Number(pr.params.cents), hit.event.id);
    } else if (comp.type === 'audio-fx' && isAudioEffectKind(id)) {
      // On an audio track beside its events: its Track FX (0.3.4).
      const lane = this.rowAt(y)?.track;
      if (!hit && lane?.type === 'audio' && TRACK_AUDIO_FX.includes(id)) { if (app.addTrackAudioEffect(id, lane.id, structuredClone(pr.params))) this.onTrackFx?.(lane.id); return; }
      if (hit?.event.type !== 'audio') { app.notify('Drop audio effects onto audio events, or onto an empty part of an audio track for its Track FX.', 'warn'); return; }
      const added = app.addAudioEffect(id, hit.event.id, structuredClone(pr.params));
      if (added) this.onAudioFx?.(added.eventId);
    } else if (comp.type === 'transition' && isTransitionKind(id)) {
      if (hit?.event.type !== 'video') { app.notify('Drop transitions onto video events: an overlap, a cut or an event edge.', 'warn'); return; }
      const target = app.dropTransition(createTransition(id, pr.params, pr.interp), hit.event.id, snapToFrame(t, app.project.settings.rate));
      if (target && !shift) this.onTransition?.(target.id, target.edge);
    } else if (comp.type === 'compositor' && compositorKindOf(id)) {
      // A compositor dropped on a video track becomes its Custom compositing mode.
      const row = this.rowAt(y);
      if (row?.track.type !== 'video') { app.notify('Drop compositors onto a video track.', 'warn'); return; }
      if (app.setCompositor(row.track.id, compositorKindOf(id)!, structuredClone(pr.params))) this.onCompositor?.(row.track.id);
    } else if (comp.type === 'generator' && isGeneratorKind(id)) {
      const row = this.rowAt(y);
      const created = app.insertGenerator(id, structuredClone(pr.params), this.snap(t, new Set()), row?.track.type === 'video' ? row.track.id : null);
      if (created) this.onOpenEvent?.(created);
    }
  }

  // Rendering

  render(): void {
    // Another project starts with the Edit tool; what a press of the old one began is forgotten.
    if (this.toolSession !== this.app.session) {
      this.toolSession = this.app.session;
      if (this.selecting) {
        this.pick = null;
        this.drag = null;
        this.setTimelineTool('edit');
      }
    }
    // Headers rebuild only when what they show changes, and never during an edit: that
    // would replace the slider, field or header being dragged. The end of the edit renders again.
    const sig = this.app.project.tracks.map((t) => `${t.id}|${t.type}|${t.name}|${t.mute}|${t.solo}|${t.volume}|${t.compositeMode}|${t.parentMode}|${trackDepth(t)}|${[...(t.videoEffects ?? t.audioEffects ?? []), ...(t.postEffects ?? [])].map((f) => `${f.kind}${f.bypass ? '-' : ''}`).join()}|${t.pan ?? 0}|${t.panType ?? ''}|${t.invertPhase ? 1 : 0}|${t.color ?? ''}|${t.groupId ?? ''}|${(t.envelopes ?? []).map((e) => e.kind + (e.hidden ? '-' : '')).join()}|${isNeutralMotion(t.motion) ? 0 : 1}|${isNeutralMotion(t.parentMotion) ? 0 : 1}`).join('/') + `|${this.app.prefs.audioTrackMeters ? 'm' : ''}|${touchDensity() ? 't' : ''}|${this.app.activeTrack}|${(this.app.project.trackGroups ?? []).map((g) => `${g.id}:${g.name}:${g.collapsed ? 1 : 0}`).join()}`;
    if (sig !== this.headerSig && !this.app.history.inTransaction && !this.trackDrag) {
      this.headerSig = sig;
      this.renderHeaders();
    }
    if (this.app.player.playing) this.meters.wake();
    this.followPlayhead();
    this.draw();
  }

  private followPlayhead(): void {
    if (!this.app.player.playing || this.drag) return;
    const x = this.x(this.app.time);
    const w = this.canvas.clientWidth;
    if (x > w - 20 || x < 0) this.scrollT = Math.max(0, this.app.time - 40 / this.pxPerTick);
  }

  // Track reordering

  private startTrackDrag(ev: PointerEvent, id: Id, from: number, el: HTMLElement): void {
    el.setPointerCapture(ev.pointerId);
    const d: NonNullable<TimelineView['trackDrag']> = { id, from, to: from, pointerId: ev.pointerId, y0: ev.clientY, started: false, el, timer: 0, lastY: ev.clientY };
    this.trackDrag = d;
    const move = (m: PointerEvent) => {
      d.lastY = m.clientY;
      if (!d.started && Math.abs(m.clientY - d.y0) < 4) return;
      if (!d.started) { d.started = true; el.classList.add('dragging'); d.timer = window.setInterval(() => this.autoScrollTrackDrag(), 30); }
      this.updateTrackDrag();
    };
    const finish = (commit: boolean) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('lostpointercapture', up);
      window.removeEventListener('keydown', key, true);
      clearInterval(d.timer);
      el.classList.remove('dragging');
      this.trackDrag = null;
      this.headers.querySelector('.track-drop')?.remove();
      this.draw();
      if (!commit || !d.started) return;
      // A compositing parent moves with its family (the block from it to its last child).
      const fam = compositingFamily(this.app.project.tracks, d.id);
      const first = fam[0] ?? d.from;
      const last = fam[fam.length - 1] ?? d.from;
      if (d.to > first && d.to <= last + 1) return;
      const to = d.to > first ? d.to - (last - first + 1) : d.to;
      this.app.edit('Move track', (p) => moveTrack(p, d.id, to));
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const key = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); finish(false); } };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('lostpointercapture', up);
    window.addEventListener('keydown', key, true);
  }

  /** Insertion point from the pointer: before the row whose middle is below it. */
  private updateTrackDrag(): void {
    const d = this.trackDrag;
    if (!d?.started) return;
    const top = this.headers.getBoundingClientRect().top;
    const y = d.lastY - top + this.scrollY;
    let to = 0;
    let acc = 0;
    for (const t of this.app.project.tracks) {
      if (y > acc + this.rowH(t) / 2) to++;
      acc += this.rowH(t);
    }
    d.to = to;
    let line = this.headers.querySelector<HTMLElement>('.track-drop');
    if (!line) { line = h('div', { class: 'track-drop' }); this.headers.append(line); }
    const at = this.app.project.tracks.slice(0, to).reduce((sum, t) => sum + this.rowH(t), 0);
    line.style.top = `${at - this.scrollY - 1}px`;
    this.draw();
  }

  /** Scrolls the track list while a dragged header is held near its top or bottom edge. */
  private autoScrollTrackDrag(): void {
    const d = this.trackDrag;
    if (!d?.started) return;
    const r = this.headers.getBoundingClientRect();
    const edge = 28;
    const step = d.lastY < r.top + edge ? -12 : d.lastY > r.bottom - edge ? 12 : 0;
    if (!step) return;
    const maxY = Math.max(0, this.contentHeight() - (this.canvas.clientHeight - RULER) + 20);
    const next = Math.min(maxY, Math.max(0, this.scrollY + step));
    if (next === this.scrollY) return;
    this.scrollY = next;
    this.updateTrackDrag();
  }

  /**
   * The compositing mode menu of a track (or a parent's group): hovering a
   * mode previews it on the actual picture (a proposal, withdrawn when the
   * menu closes); choosing one commits it as one undo step.
   */
  private compositeMenu(anchor: HTMLElement, trackId: Id, parent: boolean): void {
    const app = this.app;
    const track = app.project.tracks.find((t) => t.id === trackId);
    if (!track) return;
    const custom = parent ? null : activeCompositor(track);
    const current = parent ? parentMode(track) : trackMode(track);
    const owner = {};
    const r = anchor.getBoundingClientRect();
    const items: (MenuItem | null)[] = COMPOSITE_MENU.map((m: CompositeMode) => ({
      label: COMPOSITE_LABELS[m],
      title: COMPOSITE_HELP[m],
      checked: !custom && m === current,
      preview: () => app.propose(owner, `Compositing mode: ${COMPOSITE_LABELS[m]}`, (p) => setTrack(p, trackId, parent ? { parentMode: m } : { compositeMode: m, compositor: undefined })),
      run: () => { if (m !== current || custom || track.compositor) app.setCompositeMode(trackId, m, parent); },
    }));
    // Custom compositing (0.2.4): the track's own mode only (a parent's group joins what is below by a built-in mode).
    if (!parent) {
      items.push(null, ...COMPOSITOR_KINDS.map((k) => ({
        label: `Custom: ${COMPOSITOR_INFO[k].name}`,
        title: COMPOSITOR_INFO[k].description,
        checked: custom === k,
        preview: () => app.propose(owner, `Compositing mode: Custom (${COMPOSITOR_INFO[k].name})`, (p) => setTrack(p, trackId, { compositor: track.compositor?.kind === k ? { ...track.compositor, bypass: false } : createCompositor(k, 'preview') })),
        run: () => { if (track.compositor?.kind !== k || track.compositor.bypass) app.setCompositor(trackId, k, track.compositor?.kind === k ? track.compositor.params : undefined); this.onCompositor?.(trackId); },
      })));
      if (track.compositor) items.push({ label: 'Custom Compositor Settings…', run: () => this.onCompositor?.(trackId) });
    }
    showMenu(r.left, r.bottom + 2, items, anchor, { onClose: () => app.withdraw(owner) });
  }

  /**
   * An audio track's static pan (the trim on a pan envelope): a slider and a
   * typed field in %, a drag one undo step, double-click to center,
   * right-click for the pan type.
   */
  private panRow(track: Track): HTMLElement {
    const app = this.app;
    const label = 'Track pan';
    const slider = h('input', { type: 'range', min: '-1', max: '1', step: '0.01', value: String(track.pan ?? 0), class: 'track-level', 'aria-label': label, title: `${label} (${PAN_MODE_LABELS[track.panType ?? 'balance-0']}): double-click to center, right-click for the pan type` });
    let base: Project | null = null;
    const set = (v: number, final: boolean) => {
      const from = base ?? app.project;
      const next = setTrack(from, track.id, { pan: Math.max(-1, Math.min(1, v)) });
      if (base) { app.update(next); if (final) { base = null; app.end(label); } }
      else if (final) app.edit(label, () => next);
      else { base = app.project; app.begin(); app.update(next); }
    };
    const field = numberControl('Pan', (track.pan ?? 0) * 100, {
      step: 1, min: -100, max: 100, digits: 0, unit: '%', title: 'Track pan: −100 % left, 0 center, 100 % right (type a value or drag)',
      format: (v) => (Math.abs(v) < 0.5 ? 'C' : `${Math.round(Math.abs(v))}${v < 0 ? 'L' : 'R'}`),
      parse: (t) => {
        if (/^\s*(c|center)\s*$/i.test(t)) return 0;
        const m = /^\s*(\d+(?:[.,]\d+)?)\s*([lr])\s*$/i.exec(t);
        return m ? Number(m[1].replace(',', '.')) * (m[2].toLowerCase() === 'l' ? -1 : 1) : parseNumber(t);
      },
      onInput: (v, f) => set(v / 100, f), onCancel: () => { base = null; app.cancel(); },
    });
    field.el.classList.add('track-level-field');
    slider.addEventListener('pointerdown', (ev) => { if (app.history.inTransaction) return; slider.setPointerCapture(ev.pointerId); base = app.project; app.begin(); });
    slider.addEventListener('input', () => { set(Number(slider.value), false); field.set(Number(slider.value) * 100); });
    const end = (commit: boolean) => { if (!base) return; base = null; if (commit) app.end(label); else app.cancel(); };
    slider.addEventListener('pointerup', () => end(true));
    slider.addEventListener('lostpointercapture', () => end(true));
    slider.addEventListener('pointercancel', () => end(false));
    slider.addEventListener('change', () => { if (base) set(Number(slider.value), true); });
    slider.addEventListener('dblclick', () => { end(true); app.edit('Center pan', (p) => setTrack(p, track.id, { pan: 0 })); });
    slider.addEventListener('contextmenu', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      showMenu(ev.clientX, ev.clientY, PAN_MODES.map((m) => ({ label: PAN_MODE_LABELS[m], checked: (track.panType ?? 'balance-0') === m, run: () => app.edit(`Pan type: ${PAN_MODE_LABELS[m]}`, (p) => setTrack(p, track.id, { panType: m })) })));
    });
    return h('div', { class: 'track-bottom track-pan' }, slider, field.el);
  }

  private renderHeaders(): void {
    const app = this.app;
    this.headers.replaceChildren(...app.project.tracks.map((track, index) => {
      const video = track.type === 'video';
      const name = h('span', { class: 'track-name', title: 'Double-click to rename' }, track.name);
      name.addEventListener('dblclick', () => {
        const input = h('input', { class: 'track-rename', value: track.name, maxlength: '200' });
        const done = (save: boolean) => {
          if (save && input.value.trim() && input.value !== track.name) app.edit('Rename track', (p) => setTrack(p, track.id, { name: input.value.trim() }));
          else this.renderHeaders();
        };
        input.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); });
        input.addEventListener('blur', () => done(true));
        name.replaceWith(input);
        input.select();
      });
      const toggle = (label: string, key: 'mute' | 'solo', on: boolean, title: string) =>
        h('button', { class: `toggle ${key}${on ? ' on' : ''}`, type: 'button', title, 'aria-pressed': String(on), onclick: () => app.edit(title, (p) => setTrack(p, track.id, { [key]: !on })) }, label);
      const label = video ? 'Track opacity' : 'Track volume';
      const level = h('input', { type: 'range', min: '0', max: video ? '1' : '2', step: '0.01', value: String(track.volume), class: 'track-level', 'aria-label': label, title: 'Double-click to reset' });
      // A slider drag is one undo step that always ends: on release, on a lost capture, or reverted on cancel or Esc.
      let base: Project | null = null;
      const set = (v: number, final: boolean) => {
        const from = base ?? app.project;
        const next = setTrack(from, track.id, { volume: v });
        if (base) { app.update(next); if (final) { base = null; app.end(label); } }
        else if (final) app.edit(label, () => next);
        else { base = app.project; app.begin(); app.update(next); }
      };
      const field = video
        ? numberControl('Level', track.volume * 100, { step: 1, min: 0, max: 100, digits: 1, unit: '%', onInput: (v, f) => set(v / 100, f), onCancel: () => { base = null; app.cancel(); }, title: 'Track opacity: type a value or drag to adjust' })
        : dbField('Vol', track.volume, 2, (v, f) => set(v, f), () => { base = null; app.cancel(); }, 'Track volume');
      field.el.classList.add('track-level-field');
      const endDrag = (commit: boolean) => {
        window.removeEventListener('keydown', escKey, true);
        if (!base) return;
        if (commit) { base = null; app.end(label); } else { base = null; app.cancel(); }
      };
      const escKey = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); endDrag(false); } };
      level.addEventListener('pointerdown', (ev) => {
        if (app.history.inTransaction) return;
        level.setPointerCapture(ev.pointerId);
        base = app.project;
        app.begin();
        window.addEventListener('keydown', escKey, true);
      });
      level.addEventListener('input', () => { set(Number(level.value), false); field.set(video ? Number(level.value) * 100 : Number(level.value)); });
      level.addEventListener('pointerup', () => endDrag(true));
      level.addEventListener('lostpointercapture', () => endDrag(true));
      level.addEventListener('pointercancel', () => endDrag(false));
      // Keyboard changes arrive without a pointer: each is one step.
      level.addEventListener('change', () => { if (base) set(Number(level.value), true); });
      level.addEventListener('dblclick', () => { endDrag(true); app.edit('Reset level', (p) => setTrack(p, track.id, { volume: 1 })); });
      const grip = h('span', { class: 'track-grip', title: 'Drag to reorder the track (a compositing parent moves with its children)' }, icon('grip', 14));
      const chain = video ? [...(track.videoEffects ?? []), ...(track.postEffects ?? [])] : track.audioEffects ?? [];
      const fxOn = chain.some((f) => !f.bypass);
      const fxBtn = h('button', { class: `toggle fx${fxOn ? ' on' : ''}`, type: 'button', title: `${video ? 'Video' : 'Audio'} Track FX${chain.length ? `: ${chain.length} effect${chain.length === 1 ? '' : 's'}` : ''}`, 'aria-label': 'Track FX', onclick: () => this.onTrackFx?.(track.id) }, icon('fx', 12));
      const depth = trackDepth(track);
      const rows: HTMLElement[] = [
        h('div', { class: 'track-top' },
          grip,
          h('span', { class: 'track-icon', title: video ? 'Video track' : 'Audio track' }, icon(video ? 'film' : 'wave', 14)),
          h('span', { class: 'track-num' }, String(index + 1)),
          name,
          fxBtn,
          toggle('M', 'mute', track.mute, video ? 'Hide track (with its compositing children)' : 'Mute track'),
          toggle('S', 'solo', track.solo, 'Solo track'),
        ),
      ];
      if (video) {
        const parent = isCompositingParent(app.project, track.id);
        const modeBtn = (which: 'track' | 'parent') => {
          const mode = which === 'parent' ? parentMode(track) : trackMode(track);
          const custom = which === 'track' && track.compositor ? `Custom: ${COMPOSITOR_INFO[track.compositor.kind].name}${track.compositor.bypass ? ' (bypassed)' : ''}` : null;
          const label = custom ?? COMPOSITE_LABELS[mode];
          const b = h('button', { class: `composite-btn${mode !== 'source-alpha' || custom ? ' on' : ''}`, type: 'button', title: which === 'parent' ? `Parent composite mode: how this group combines with the tracks below (${COMPOSITE_LABELS[mode]})` : `Compositing mode: how this track combines with ${parent ? 'its children' : 'the tracks below'} (${label})` }, which === 'parent' ? `⇊ ${COMPOSITE_LABELS[mode]}` : label);
          b.addEventListener('click', () => this.compositeMenu(b, track.id, which === 'parent'));
          return b;
        };
        const moving = !isNeutralMotion(track.motion);
        const parentMoving = !isNeutralMotion(track.parentMotion);
        rows.push(h('div', { class: 'track-tools' },
          modeBtn('track'),
          ...(parent ? [modeBtn('parent')] : []),
          h('span', { class: 'spacer' }),
          h('button', { class: `toggle${moving ? ' on' : ''}`, type: 'button', title: `Track Motion${moving ? ' (on)' : ''}`, 'aria-label': 'Track Motion', onclick: () => this.onTrackMotion?.(track.id, false) }, '⤧'),
          ...(parent ? [h('button', { class: `toggle${parentMoving ? ' on' : ''}`, type: 'button', title: `Parent Motion: moves the whole compositing group${parentMoving ? ' (on)' : ''}`, 'aria-label': 'Parent Motion', onclick: () => this.onTrackMotion?.(track.id, true) }, '⇱')] : []),
          h('button', { class: 'toggle', type: 'button', title: 'Make compositing parent: one level out (its children come with it)', 'aria-label': 'Make compositing parent', disabled: !canMakeParent(app.project, track.id), onclick: () => app.makeParent(track.id) }, '⇤'),
          h('button', { class: 'toggle', type: 'button', title: 'Make compositing child of the track above (Ctrl: with its own children)', 'aria-label': 'Make compositing child', disabled: !canMakeChild(app.project, track.id), onclick: (ev: Event) => app.makeChild(track.id, (ev as MouseEvent).ctrlKey || (ev as MouseEvent).metaKey) }, '⇥'),
        ));
      }
      rows.push(h('div', { class: 'track-bottom' }, level, field.el));
      if (!video) rows.push(this.panRow(track));
      const group = track.groupId ? app.project.trackGroups?.find((g) => g.id === track.groupId) : undefined;
      const firstOfGroup = !!group && app.project.tracks.find((t) => t.groupId === group.id) === track;
      if (group && firstOfGroup) {
        const n = app.project.tracks.filter((t) => t.groupId === group.id).length;
        rows.unshift(h('div', { class: 'track-group-bar', title: `Track group "${group.name}" (${n} track${n === 1 ? '' : 's'}; organization only, it never changes the output)` },
          h('button', { type: 'button', class: 'toggle', 'aria-label': group.collapsed ? 'Expand track group' : 'Collapse track group', 'aria-expanded': String(!group.collapsed), onclick: () => app.edit(group.collapsed ? 'Expand track group' : 'Collapse track group', (p) => setTrackGroup(p, group.id, { collapsed: !group.collapsed })) }, group.collapsed ? '▸' : '▾'),
          h('span', { class: 'track-group-name' }, group.name),
          h('span', { class: 'track-group-count' }, `${n}`),
        ));
      }
      const collapsed = !!group?.collapsed;
      const envs = track.envelopes ?? [];
      if (envs.length) name.title = `Double-click to rename. Envelopes: ${envs.map((e) => `${ENVELOPE_INFO[e.kind].label}${e.hidden ? ' (hidden)' : ''}`).join(', ')}`;
      const meter = !video && app.prefs.audioTrackMeters ? this.meters.element(track.id) : null;
      if (meter) rows.push(meter);
      const el = h('div', { class: `track-header ${track.type}${meter ? ' metered' : ''}${app.activeTrack === track.id ? ' active' : ''}${depth ? ' child' : ''}${collapsed ? ' collapsed' : ''}${group ? ' grouped' : ''}`, 'data-track': track.id, style: `height:${this.rowH(track)}px;padding-left:${depth * INDENT}px${track.color ? `;border-left-color:${track.color}` : ''}` }, ...rows);
      el.addEventListener('pointerdown', (ev) => {
        app.activeTrack = track.id;
        this.headers.querySelectorAll('.track-header').forEach((x) => x.classList.toggle('active', x === el));
        // Reorder by dragging the header itself, never from its controls.
        const target = ev.target as HTMLElement;
        if (ev.button !== 0 || target.closest('button, input, select, .field-label') || app.history.inTransaction) return;
        // No text selection: dragging selected text would start a native drag and cancel this one.
        ev.preventDefault();
        this.startTrackDrag(ev, track.id, index, el);
      });
      el.addEventListener('contextmenu', (e) => { e.preventDefault(); showMenu(e.clientX, e.clientY, this.trackMenuItems(track)); });
      return el;
    }));
    this.headers.scrollTop = this.scrollY;
  }

  draw(): void {
    const c = this.canvas;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth;
    const hgt = c.clientHeight;
    if (!w || !hgt) return;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hgt * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hgt * dpr);
    }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = C.bg;
    g.fillRect(0, 0, w, hgt);
    const p = this.app.viewProject;
    const t0 = this.t(0);
    const t1 = this.t(w);
    this.headers.scrollTop = this.scrollY;
    this.proposedIds = this.app.viewProject !== this.app.project ? this.newIds() : null;

    for (const r of this.rows()) {
      if (r.y > hgt || r.y + r.h < RULER) continue;
      g.fillStyle = r.index % 2 ? C.laneB : C.laneA;
      g.fillRect(0, r.y, w, r.h);
      g.fillStyle = C.line;
      g.fillRect(0, r.y + r.h - 1, w, 1);
      if (this.dropHint?.trackIndex === r.index) {
        g.fillStyle = theme.tint(0.12);
        g.fillRect(0, r.y, w, r.h);
      }
    }
    this.drawGrid(w, hgt);
    for (const r of this.rows()) {
      if (r.y > hgt || r.y + r.h < RULER) continue;
      this.drawRow(r.track, r.y, r.h, t0, t1, w);
      this.drawVelocity(r.track, r, t0, t1);
      this.drawEnvelopes(r, w);
    }

    const sel = this.app.timeSelection;
    if (sel) {
      const sx0 = Math.max(-1, this.x(sel[0]));
      const sx1 = Math.min(w + 1, this.x(sel[1]));
      if (sx1 > sx0) {
        g.fillStyle = this.app.loopPlayback ? theme.tint(0.13) : theme.veil(0.07);
        g.fillRect(sx0, RULER, sx1 - sx0, hgt - RULER);
      }
    }
    this.drawRuler(w);
    this.drawMarkers(w, hgt);
    if (sel) {
      const sx0 = this.x(sel[0]);
      const sx1 = this.x(sel[1]);
      g.fillStyle = this.app.loopPlayback ? C.accent : theme.s.mid;
      g.fillRect(Math.max(0, sx0), RULER_TOP, Math.max(1, Math.min(w, sx1) - Math.max(0, sx0)), SEL_BAR - RULER_TOP - 2);
      g.fillStyle = C.text;
      for (const sx of [sx0, sx1]) if (sx >= -1 && sx <= w + 1) g.fillRect(Math.round(sx), RULER_TOP, 1, hgt - RULER_TOP);
    }
    const px = this.x(this.app.time);
    if (px >= -1 && px <= w + 1) {
      g.fillStyle = C.text;
      g.fillRect(Math.round(px), RULER, 1, hgt - RULER);
      g.beginPath();
      g.moveTo(px - 6, RULER - 9);
      g.lineTo(px + 6, RULER - 9);
      g.lineTo(px, RULER - 2);
      g.closePath();
      g.fill();
    }
    this.drawSnap(hgt);
    if (this.trackDrag?.started) {
      const y = RULER - this.scrollY + p.tracks.slice(0, this.trackDrag.to).reduce((sum, t) => sum + this.rowH(t), 0);
      g.fillStyle = C.accent;
      g.fillRect(0, y - 1, w, 2);
    }
    // Range's first end, so the next tap's meaning is visible.
    const anchor = this.selecting && this.toolRange ? resolveAnchor(this.app.project, this.app.selectionAnchor) : null;
    const ar = anchor && this.rows().find((r) => r.track.id === anchor.trackId);
    if (anchor && ar) {
      const ax0 = this.x(anchor.start);
      g.save();
      g.setLineDash([5, 3]);
      g.lineWidth = 2;
      g.strokeStyle = C.accent;
      g.strokeRect(Math.round(ax0) + 1, ar.y + 1, Math.max(3, this.x(anchor.end) - ax0 - 2), ar.h - 3);
      g.restore();
    }
    if (this.drag?.kind === 'band') {
      const d = this.drag;
      g.strokeStyle = C.accent;
      g.fillStyle = theme.tint(0.12);
      const [x, y, bw, bh] = [Math.min(d.x0, d.x1), Math.min(d.y0, d.y1), Math.abs(d.x1 - d.x0), Math.abs(d.y1 - d.y0)];
      g.fillRect(x, y, bw, bh);
      g.strokeRect(x + 0.5, y + 0.5, bw, bh);
    }
    if (!p.tracks.some((t) => t.events.length)) {
      g.fillStyle = C.dim;
      g.font = '13px system-ui, sans-serif';
      g.textAlign = 'center';
      g.fillText('Drag media here from Project Media or your file manager', w / 2, RULER + Math.min(80, (hgt - RULER) / 2));
      g.textAlign = 'left';
    }
    this.renderScrollbars();
  }

  /** Ids of events the shown proposal adds (drawn dashed), cached per committed project. */
  private proposedIds: Set<Id> | null = null;
  private committedIds: { p: Project; ids: Set<Id> } | null = null;

  private newIds(): Set<Id> {
    const p = this.app.project;
    if (this.committedIds?.p !== p) this.committedIds = { p, ids: new Set(p.tracks.flatMap((t) => t.events.map((e) => e.id))) };
    const known = this.committedIds.ids;
    const out = new Set<Id>();
    for (const t of this.app.viewProject.tracks) for (const e of t.events) if (!known.has(e.id)) out.add(e.id);
    return out;
  }

  /** The snap indicator: across the timeline, or on the target's track for event edges; dashed when quantization moved the edit off the target. */
  private drawSnap(hgt: number): void {
    const g = this.g;
    const hit = this.snapHit;
    const t = hit?.t ?? this.dropHint?.t ?? null;
    if (t === null) return;
    let y0 = RULER;
    let y1 = hgt;
    if (hit?.trackId) {
      const r = this.rows().find((x) => x.track.id === hit.trackId);
      if (r) { y0 = r.y; y1 = r.y + r.h; }
    }
    const x = Math.round(this.x(t));
    g.fillStyle = hit?.kind === 'marker' ? C.marker : C.accent;
    if (hit && hit.placed !== hit.t) {
      for (let y = y0; y < y1; y += 6) g.fillRect(x, y, 1, 3);
      g.fillRect(Math.round(this.x(hit.placed)), y0, 1, y1 - y0);
    } else g.fillRect(x, y0, 1, y1 - y0);
  }

  /** Grid lines at the project's grid spacing; drawn thinned when too dense to read (snapping keeps the chosen interval). */
  private drawGrid(w: number, hgt: number): void {
    const s = this.app.viewProject.settings;
    const spacing = spacingTicks(gridOf(s), s);
    if (spacing === null) return;
    let step = spacing;
    while (step * this.pxPerTick < 6) step *= 2;
    const lines = gridLines(this.t(0), this.t(w), step);
    if (!lines) return;
    const g = this.g;
    const r = rulerOf(s);
    const musical = ['measure', 'beat'].includes(gridOf(s).unit) || !['frame', 'sample', 'second', 'millisecond', 'microsecond'].includes(gridOf(s).unit);
    const measure = measureTicks(r);
    for (const t of lines) {
      const downbeat = musical && Math.abs(t / measure - Math.round(t / measure)) < 1e-6;
      g.fillStyle = theme.veil(downbeat ? 0.16 : 0.07);
      g.fillRect(Math.round(this.x(t)), RULER, 1, hgt - RULER);
    }
  }

  /** Marker tags in the marker bar (numbered in time order, with their names) and their guides across the tracks. */
  private drawMarkers(w: number, hgt: number): void {
    const g = this.g;
    g.fillStyle = theme.s.markerBar;
    g.fillRect(0, 0, w, MARKER_BAR);
    g.fillStyle = C.line;
    g.fillRect(0, MARKER_BAR - 1, w, 1);
    const list = this.app.viewProject.markers ?? [];
    if (!list.length) return;
    // Regions first, under the markers: a band from end to end with both ends marked, and its name.
    let region = 0;
    for (const m of list) {
      if (!m.length) continue;
      region++;
      const a = Math.round(this.x(m.time));
      const b = Math.max(a + 2, Math.round(this.x(markerEnd(m))));
      if (b < 0 || a > w) continue;
      g.globalAlpha = 0.32;
      g.fillStyle = C.region;
      g.fillRect(a, 2, b - a, MARKER_BAR - 5);
      g.globalAlpha = 1;
      g.fillStyle = C.region;
      g.fillRect(a, 1, 2, MARKER_BAR - 2);
      g.fillRect(b - 2, 1, 2, MARKER_BAR - 2);
      g.globalAlpha = 0.35;
      g.fillRect(a, RULER, 1, hgt - RULER);
      g.fillRect(b - 1, RULER, 1, hgt - RULER);
      g.globalAlpha = 1;
      if (b - a >= 16) {
        g.save();
        g.beginPath();
        g.rect(a + 3, 0, b - a - 6, MARKER_BAR);
        g.clip();
        g.font = '10px system-ui, sans-serif';
        g.fillStyle = theme.s.regionText;
        g.fillText(`${region}${m.name ? ` ${m.name}` : ''}`, Math.max(a, 0) + 5, MARKER_BAR - 5);
        g.restore();
      }
    }
    // Only the markers in view (binary search), at most one per pixel column: a zoomed-out view of
    // thousands costs what its width does. Guides are one dashed path.
    let lo = 0;
    let hi = list.length;
    const t0 = this.t(-200);
    const t1 = this.t(w);
    while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid].time < t0) lo = mid + 1; else hi = mid; }
    g.font = '10px system-ui, sans-serif';
    const shown: { m: Marker; i: number; x: number }[] = [];
    let number = list.slice(0, lo).filter((m) => !m.length).length - 1;
    for (let k = lo; k < list.length && list[k].time <= t1; k++) {
      if (list[k].length) continue;
      const i = k;
      number++;
      const x = Math.round(this.x(list[i].time));
      if (shown.length && shown[shown.length - 1].x === x) { shown[shown.length - 1] = { m: list[i], i: number, x }; continue; }
      shown.push({ m: list[i], i: number, x });
    }
    g.save();
    g.strokeStyle = C.marker;
    g.globalAlpha = theme.s.scheme === 'light' ? 0.6 : 0.35;
    g.lineWidth = 1;
    g.setLineDash([2, 3]);
    g.beginPath();
    for (const { x } of shown) { g.moveTo(x + 0.5, RULER); g.lineTo(x + 0.5, hgt); }
    g.stroke();
    g.restore();
    shown.forEach(({ m, i, x }, k) => {
      // Crowded markers: a tag only as wide as the gap to the next one; the number shows when it fits.
      const next = shown[k + 1]?.x ?? Infinity;
      const tw = Math.max(1, Math.min(this.tagWidth(m, i), next - x));
      g.fillStyle = C.marker;
      g.fillRect(x, 1, tw, MARKER_BAR - 3);
      if (tw >= 12) {
        g.fillStyle = theme.s.scheme === 'light' ? '#ffffff' : '#1a1406';
        g.fillText(`${i + 1}${m.name ? ` ${m.name}` : ''}`, x + 3, MARKER_BAR - 5, tw - 5);
      }
      g.fillStyle = C.marker;
      g.fillRect(x, 1, 1, MARKER_BAR - 2);
    });
  }

  /**
   * Events narrower than a few pixels (a zoomed-out view of thousands) are
   * merged into plain runs (accent-colored when selected); wider events get full detail.
   */
  private drawRow(track: Track, y: number, rowH: number, t0: Ticks, t1: Ticks, w: number): void {
    const g = this.g;
    let runStart = 0;
    let runEnd = -1;
    let runColor = '';
    const flush = () => {
      if (runEnd > runStart) { g.fillStyle = runColor; g.fillRect(runStart, y + 2, runEnd - runStart, rowH - 4); }
      runEnd = -1;
    };
    for (const e of eventsInRange(track, t0, t1)) {
      const x0 = this.x(e.start);
      const x1 = this.x(eventEnd(e));
      if (x1 - x0 < 3) {
        const color = this.app.selection.has(e.id) ? C.fill : eventPalette(track, e.type === 'audio' ? 'audio' : e.source.kind === 'generated' ? 'text' : 'video').head;
        const a = Math.floor(x0);
        const b = Math.max(a + 1, Math.ceil(x1));
        if (color === runColor && a <= runEnd) runEnd = Math.max(runEnd, b);
        else { flush(); runStart = a; runEnd = b; runColor = color; }
        continue;
      }
      flush();
      this.drawEvent(e, track, y, rowH, w);
    }
    flush();
  }

  /** Ruler marks for the zoom level and the ruler format: major (labeled) and minor intervals in ticks. */
  private rulerSteps(): { major: number; minor: number } {
    const s = this.app.viewProject.settings;
    const r = rulerOf(s);
    const minPx = 80;
    if (r.format === 'measures-beats') {
      const beat = beatTicks(r);
      const measure = measureTicks(r);
      const choices = [beat / 16, beat / 4, beat, measure, measure * 2, measure * 4, measure * 8, measure * 16, measure * 64];
      const major = choices.find((c) => c * this.pxPerTick >= minPx) ?? choices[choices.length - 1];
      return { major, minor: major >= measure ? (major === measure ? beat : major / 4) : major / 4 };
    }
    const steps = [1 / 30, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
    let step = (steps.find((x) => x * this.pxPerSecond >= minPx) ?? 3600) * TICKS_PER_SECOND;
    const frame = nominalFrameTicks(s.rate);
    if (r.format === 'frames' || r.format === 'time-frames' || r.format === 'smpte-drop') {
      if (step < frame) step = frame;
      else if (step < TICKS_PER_SECOND) step = Math.max(frame, Math.round(step / frame) * frame);
    }
    return { major: step, minor: step / 5 };
  }

  private drawRuler(w: number): void {
    const g = this.g;
    const s = this.app.viewProject.settings;
    g.fillStyle = C.ruler;
    g.fillRect(0, RULER_TOP, w, RULER - RULER_TOP);
    g.fillStyle = C.line;
    g.fillRect(0, RULER - 1, w, 1);
    const { major, minor } = this.rulerSteps();
    g.font = '10px ui-monospace, Consolas, monospace';
    g.fillStyle = C.dim;
    const k0 = Math.floor(this.t(0) / minor);
    const ratio = Math.round(major / minor);
    for (let k = Math.max(0, k0); ; k++) {
      const t = Math.round(k * minor);
      const x = this.x(t);
      if (x > w) break;
      const isMajor = k % ratio === 0;
      g.fillRect(Math.round(x), isMajor ? RULER - 12 : RULER - 5, 1, isMajor ? 11 : 4);
      if (isMajor && x >= -80) g.fillText(formatRuler(t, s), x + 3, RULER_TOP + 11);
    }
  }

  private drawEvent(e: TimelineEvent, track: Track, y: number, rowH: number, viewW: number): void {
    const g = this.g;
    const p = this.app.viewProject;
    const x0 = this.x(e.start);
    const x1 = this.x(eventEnd(e));
    const left = Math.max(-2, x0);
    const right = Math.min(viewW + 2, x1);
    if (right <= left) return;
    const selected = this.app.selection.has(e.id);
    const generated = e.type === 'video' && e.source.kind === 'generated' ? e.source : null;
    const isText = !!generated;
    const missing = e.source.kind === 'media' && !this.app.library.has(e.source.assetId);
    const head = EVENT_HEAD;
    const top = y + 2;
    const hh = rowH - 4;
    const pal = eventPalette(track, e.type === 'audio' ? 'audio' : isText ? 'text' : 'video');
    // Missing media keeps its warning color; the track's color stays on its label bar.
    g.fillStyle = missing ? C.missing : pal.body;
    g.fillRect(left, top, right - left, hh);
    g.fillStyle = selected ? C.fill : pal.head;
    g.fillRect(left, top, right - left, head);

    g.save();
    g.beginPath();
    g.rect(left, top, right - left, hh);
    g.clip();
    if (e.type === 'video' && e.source.kind === 'media') this.drawThumb(e.source.assetId, x0, top + head, hh - head);
    if (e.type === 'audio') this.drawWave(e, x0, top + head, hh - head, left, right, pal.wave);
    const asset = e.source.kind === 'media' ? p.assets[e.source.assetId] : null;
    let label = generated ? (generated.generator === 'text' ? `T  ${String(generated.params.text).split('\n')[0]}` : GENERATOR_INFO[generated.generator].name) : asset?.name ?? '';
    // An event made from a subclip has its name (0.3.4).
    const made = subclipById(p, e.clip?.id);
    if (made) label = made.name;
    if (missing) label = `Missing: ${label}`;
    if (e.type === 'video' && e.effects.some((fx) => !fx.bypass)) label = `fx  ${label}`;
    if (e.type === 'audio' && e.effects?.some((fx) => !fx.bypass)) label = `fx  ${label}`;
    if (e.type === 'video' && asset?.effects?.some((fx) => !fx.bypass)) label = `media fx  ${label}`;
    if (e.type === 'audio' && e.pitch) label = `♪ ${formatPitch(e.pitch)}  ${label}`;
    if ((e.rate ?? 1) !== 1) label = `×${(e.rate ?? 1).toFixed(3).replace(/\.?0+$/, '')}${e.type === 'audio' && e.preservePitch === false ? ' (tape)' : ''}  ${label}`;
    if (e.reverse) label = `◂ reversed  ${label}`;
    if (e.type === 'audio' && e.invertPhase) label = `ø  ${label}`;
    if (e.type === 'audio' && e.normalize !== undefined) label = `N  ${label}`;
    if (e.type === 'video' && e.undersample) label = `under ×${e.undersample}  ${label}`;
    if (e.mute) label = `Muted  ${label}`;
    if (e.locked) label = `Locked  ${label}`;
    if (eventLoop(asset ?? undefined, e)) label = `${label}  (looping)`;
    g.fillStyle = selected ? theme.label : pal.text;
    g.font = '11px system-ui, sans-serif';
    const buttons = this.eventButtons(e, top, viewW);
    g.fillText(label, Math.max(x0, 0) + 5, top + 11, Math.max(10, (buttons.length ? buttons[0].x : right) - Math.max(x0, 0) - 8));
    for (const b of buttons) {
      const on = b.which === 'fx' ? (e.type === 'video' ? e.effects.some((fx) => !fx.bypass) : !!e.effects?.some((fx) => !fx.bypass)) : e.type === 'video' && e.panCrop.keys.length > 1;
      g.fillStyle = on ? C.fill : 'rgba(16,20,26,0.55)';
      g.fillRect(b.x, b.y, b.w, b.h);
      g.fillStyle = on ? theme.label : C.onEvent;
      g.font = 'bold 9px system-ui, sans-serif';
      g.fillText(b.which === 'fx' ? 'fx' : 'PC', b.x + (b.which === 'fx' ? 4 : 2.5), b.y + 10);
    }
    g.font = '11px system-ui, sans-serif';
    // Pan/Crop keyframes, placed at their animation time within the event.
    if (e.type === 'video' && e.panCrop.keys.length > 1) {
      g.fillStyle = selected ? C.onEvent : theme.inkOnDark;
      for (const k of e.panCrop.keys) {
        const kt = e.start + (k.time - e.offset);
        if (kt < e.start || kt > eventEnd(e)) continue;
        const kx = this.x(kt);
        g.beginPath();
        g.moveTo(kx, top + hh - 8);
        g.lineTo(kx + 4, top + hh - 4);
        g.lineTo(kx, top + hh);
        g.lineTo(kx - 4, top + hh - 4);
        g.fill();
      }
    }
    // Loop boundaries of looping media: where the source wraps to the file's start.
    // Placed through the source clock, so retimed and reversed events mark where they really wrap.
    const loop = eventLoop(asset ?? undefined, e);
    if (loop) {
      const { from, period } = loop;
      g.fillStyle = 'rgba(229,231,234,0.55)';
      const [lo, hi] = sourceRange(e);
      const base = sourceBase(e);
      const speed = (e.rate ?? 1) * (e.reverse ? -1 : 1);
      const first = Math.floor((lo - from) / period) + 1;
      for (let k = first, n = 0; from + k * period < hi && n < 4096; k++, n++) {
        const lx = this.x(e.start + (from + k * period - base) / speed);
        if (lx < left - 1 || lx > right + 1) continue;
        for (let yy = top + head; yy < top + hh; yy += 4) g.fillRect(Math.round(lx), yy, 1, 2);
      }
    }
    // A crossfade is drawn on the later event, which covers the overlap: an X
    // of the incoming (rising) and outgoing (falling) fades. An entrance fade
    // rises from the bottom left; an exit fade falls to the bottom right.
    // Transitions other than a linear dissolve are named over their window.
    const f = e.type === 'video' ? videoFades(track, e) : eventFades(track, e.id);
    const crossIn = eventFades(track, e.id).fadeIn;
    // A split chain's windows are anchored to the chain; each member draws the part inside it (the drawing is clipped).
    const [s0, s1] = f.span ? [f.span.start, f.span.end] : [e.start, eventEnd(e)];
    const xs0 = this.x(s0);
    const xs1 = this.x(s1);
    const specs = e.type === 'video' ? fadeSpecs(e, f) : {};
    g.strokeStyle = 'rgba(229,231,234,0.8)';
    g.lineWidth = 1;
    const badge = (xa: number, xb: number, text: string) => {
      if (xb - xa < 30) return;
      g.font = '10px system-ui, sans-serif';
      const w = Math.min(xb - xa - 4, g.measureText(text).width + 8);
      g.fillStyle = 'rgba(16,20,26,0.75)';
      g.fillRect(xa + 2, top + head + 2, w, 13);
      g.fillStyle = C.onEvent;
      g.fillText(text, xa + 6, top + head + 12, w - 8);
    };
    if (f.fadeIn > 0 && e.start < s0 + f.fadeIn) {
      const xe = this.x(s0 + f.fadeIn);
      g.beginPath();
      g.moveTo(xs0, top + hh);
      g.lineTo(xe, top + head);
      if (crossIn > 0) { g.moveTo(xs0, top + head); g.lineTo(xe, top + hh); }
      g.stroke();
      const spec = specs.inSpec;
      if (spec && (spec.kind !== 'dissolve' || spec.interp !== 'linear')) badge(Math.max(x0, xs0), Math.min(x1, xe), TRANSITION_INFO[spec.kind].name);
    }
    if (e.type === 'video' && f.fadeOut > 0 && eventEnd(e) > s1 - f.fadeOut) {
      const xs = this.x(s1 - f.fadeOut);
      g.beginPath();
      g.moveTo(xs, top + head);
      g.lineTo(xs1, top + hh);
      g.stroke();
      const spec = specs.outSpec;
      if (spec && (spec.kind !== 'dissolve' || spec.interp !== 'linear')) badge(Math.max(x0, xs), Math.min(x1, xs1), TRANSITION_INFO[spec.kind].name);
    }
    // Explicit audio fades: their gain curves, from silence at the edge to full level.
    if (e.type === 'audio') {
      g.strokeStyle = 'rgba(255,226,140,0.9)';
      const curve = (len: number, shape: Parameters<typeof fadeShape>[0], out: boolean) => {
        const xa = out ? this.x(s1 - len) : xs0;
        const xb = out ? xs1 : this.x(s0 + len);
        const n = Math.max(2, Math.min(64, Math.round(xb - xa)));
        g.beginPath();
        for (let i = 0; i <= n; i++) {
          const u = i / n;
          const gain = fadeShape(shape, out ? 1 - u : u);
          const xx = xa + (xb - xa) * u;
          const yy = top + head + (hh - head) * (1 - gain);
          if (i) g.lineTo(xx, yy); else g.moveTo(xx, yy);
        }
        g.stroke();
      };
      const x = explicitFades(e, f);
      if (x.fin && e.start < s0 + x.fin) curve(x.fin, x.inCurve, false);
      if (x.fout && eventEnd(e) > s1 - x.fout) curve(x.fout, x.outCurve, true);
      if (selected) {
        // Fade handles at the top corners (where the fades end): one pair per split chain, drawn
        // by whichever member they fall in (the drawing is clipped to each member).
        g.fillStyle = '#ffe28c';
        g.fillRect(this.x(s0 + x.fin) - 2, top, 5, 5);
        g.fillRect(this.x(s1 - x.fout) - 3, top, 5, 5);
      }
    }
    // The opacity (video) or gain (audio) line: drawn where it is not at its default, and while hovered or dragged (0.2.2).
    if (rowH >= 30) {
      const lv = this.levelOf(e, { y, h: rowH });
      const off = e.type === 'video' ? e.opacity !== 1 : e.gain !== 1;
      const active = this.hoverLevel === e.id || (this.drag?.kind === 'level' && this.drag.ids.includes(e.id));
      if (off || active) {
        g.fillStyle = active ? '#ffe28c' : 'rgba(255,226,140,0.75)';
        g.fillRect(left, Math.round(lv.y), right - left, active ? 2 : 1);
        if (active || right - left > 60) {
          g.font = '10px system-ui, sans-serif';
          const txt = `${e.type === 'video' ? 'Opacity' : 'Gain'} ${this.levelText(e)}`;
          const tx = Math.max(left + 4, Math.min(right - g.measureText(txt).width - 4, x0 + 4));
          g.fillText(txt, tx, Math.min(top + hh - 3, lv.y + 11));
        }
      }
    }
    if (e.mute) {
      // Muted (0.3.4): darkened and crossed by slanting lines, so that it does not depend on color.
      g.fillStyle = 'rgba(16,18,21,0.6)';
      g.fillRect(left, top + head, right - left, hh - head);
      g.strokeStyle = 'rgba(229,231,234,0.22)';
      g.lineWidth = 1;
      g.beginPath();
      for (let sx = Math.floor((left - hh - x0) / 10) * 10 + x0; sx < right; sx += 10) { g.moveTo(sx, top + hh); g.lineTo(sx + hh, top); }
      g.stroke();
    }
    if (e.locked && x1 - x0 > 14) {
      // Locked: a padlock in the corner the label does not reach.
      const [kx, ky] = [Math.min(right, x1) - 12, top + hh - 12];
      g.fillStyle = 'rgba(16,20,26,0.75)';
      g.fillRect(kx - 2, ky - 2, 12, 12);
      g.strokeStyle = C.onEvent;
      g.lineWidth = 1.5;
      g.strokeRect(kx + 2, ky, 4, 4);
      g.fillStyle = C.onEvent;
      g.fillRect(kx, ky + 3, 8, 5);
    }
    g.restore();
    if (this.proposedIds?.has(e.id)) {
      // Proposed (not yet applied): a dashed outline.
      g.save();
      g.setLineDash([4, 3]);
      g.strokeStyle = '#ffe28c';
      g.lineWidth = 2;
      g.strokeRect(x0 + 1, top + 1, Math.max(1, x1 - x0 - 2), hh - 2);
      g.restore();
    }
    // Source end reached (the end cannot extend: forward at the file's end, reversed at its start): a notch on the right edge.
    if (contentRoom(p, e)[1] <= 0) {
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.fillRect(x1 - 3, top, 3, hh);
    }
    g.strokeStyle = selected ? C.accent : 'rgba(0,0,0,0.5)';
    g.lineWidth = selected ? 2 : 1;
    g.strokeRect(x0 + (selected ? 1 : 0.5), top + (selected ? 1 : 0.5), Math.max(1, x1 - x0 - (selected ? 2 : 1)), hh - (selected ? 2 : 1));
  }

  /** Thumbnails and peaks come from the library; it redraws the workspace when they become ready. */
  private drawThumb(assetId: Id, x: number, y: number, hh: number): void {
    if (hh < 16) return;
    const b = this.app.library.thumbnail(assetId);
    if (!b) return;
    const w = (b.width / b.height) * hh;
    this.g.drawImage(b, x + 1, y, w, hh);
  }

  /**
   * The event's source sound, where and as its source clock reads it (rate,
   * reverse, looping): each pixel shows the peaks of the source interval its
   * timeline interval plays, scaled by the event's gain. Not the processed
   * sound: pitch and Audio Event FX are not reflected.
   */
  private drawWave(e: TimelineEvent, x0: number, y: number, hh: number, left: number, right: number, color: string): void {
    if (e.source.kind !== 'media' || hh < 8) return;
    const peaks = this.app.library.waveform(e.source.assetId);
    if (!peaks) return;
    const g = this.g;
    const mid = y + hh / 2;
    g.fillStyle = color;
    const gain = e.type === 'audio' ? e.gain : 1;
    const asset = this.app.viewProject.assets[e.source.assetId];
    for (let px = Math.floor(left); px < right; px++) {
      const t0 = Math.max(0, Math.round((px - x0) / this.pxPerTick));
      const t1 = Math.min(e.length, Math.round((px + 1 - x0) / this.pxPerTick));
      if (t1 <= t0) continue;
      const r = waveRange(e, asset, peaks, t0, t1);
      if (!r) continue;
      const a = Math.max(-1, r[0] * gain) * (hh / 2);
      const b = Math.min(1, r[1] * gain) * (hh / 2);
      g.fillRect(px, mid - b, 1, Math.max(1, b - a));
    }
  }

  /** Keeps the event in view, e.g. after selecting it elsewhere. */
  reveal(id: Id): void {
    const ref = findEvent(this.app.project, id);
    if (!ref) return;
    const x = this.x(ref.event.start);
    if (x < 0 || x > this.canvas.clientWidth) { this.scrollT = Math.max(0, ref.event.start - 40 / this.pxPerTick); this.draw(); }
  }
}

