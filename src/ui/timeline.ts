/**
 * Multitrack timeline: DOM track headers plus one canvas for the ruler and
 * events. Only visible events are drawn. Drags run as history transactions,
 * each recomputed from the state at drag start so one drag is one undo step.
 */

import { formatPitch, type App } from '../app.ts';
import type { Id, Project, TimelineEvent, Track, TrackType, VideoEvent } from '../core/model.ts';
import { eventEnd, findEvent, projectEnd, sourceLimit } from '../core/model.ts';
import { addTrack, insertText, moveEvents, moveTrack, removeTrack, setCrossfade, setFade, setTrack, setTransition, trimEvents } from '../core/edit.ts';
import { isEffectKind } from '../core/effects.ts';
import { GENERATOR_INFO, isGeneratorKind } from '../core/generators.ts';
import { componentById, PITCH_SHIFT_ID } from '../core/components.ts';
import { eventFades, eventsInRange, videoFades } from '../core/timeline.ts';
import { TRANSITION_INFO, TRANSITION_KINDS, createTransition, isTransitionKind } from '../core/transitions.ts';
import { TICKS_PER_SECOND, formatTimecode, frameTicks, snapToFrame, type Ticks } from '../core/time.ts';
import { dbField, h, icon, numberControl } from './dom.ts';
import { showMenu, type MenuItem } from './menu.ts';

const RULER = 28;
const EDGE = 6;
const SNAP_PX = 8;
export const ASSET_MIME = 'application/x-sandbox-asset';
/** A component from the organizer: JSON `{ id, preset }` (a bare effect kind is accepted too). */
export const FX_MIME = 'application/x-sandbox-fx';
/** Extra drag data types naming the component type, so drag-over can tell targets apart. */
export const GEN_TYPE = 'application/x-sandbox-kind-generator';
export const AUDIO_TYPE = 'application/x-sandbox-kind-audio';
export const TRANSITION_TYPE = 'application/x-sandbox-kind-transition';
/** Height of the time selection bar at the top of the ruler. */
const SEL_BAR = 9;

/** A component dragged from the organizer. */
export function readComponent(data: string): { id: string; preset: number } | null {
  if (!data) return null;
  if (isEffectKind(data)) return { id: data, preset: 0 };
  try {
    const v = JSON.parse(data) as { id?: unknown; preset?: unknown };
    return typeof v.id === 'string' && componentById(v.id) ? { id: v.id, preset: Number.isInteger(v.preset) ? (v.preset as number) : 0 } : null;
  } catch { return null; }
}

const C = {
  bg: '#191b1e',
  laneA: '#1c1f22',
  laneB: '#1a1c1f',
  line: '#383d44',
  ruler: '#24272b',
  text: '#e5e7ea',
  dim: '#9aa1ab',
  accent: '#769ddc',
  video: '#35507a',
  videoHead: '#46699e',
  text_: '#5a4c7c',
  textHead: '#7563a0',
  audio: '#2f5a50',
  audioHead: '#3e7668',
  wave: '#9fd6c4',
  missing: '#7a3434',
};

const trackHeight = (t: Track) => (t.type === 'video' ? 66 : 54);

type Drag =
  | { kind: 'move'; base: Project; ids: Id[]; x0: number; y0: number; startTrack: number; type: TrackType; started: boolean; anchor: TimelineEvent; clickT: Ticks }
  | { kind: 'trim'; base: Project; ids: Id[]; edge: 'start' | 'end'; x0: number; anchor: TimelineEvent }
  | { kind: 'scrub' }
  | { kind: 'band'; x0: number; y0: number; x1: number; y1: number; additive: boolean; base: Set<Id> }
  /** Time selection on the ruler: created from `anchor`, an edge resized, or moved whole. */
  | { kind: 'range'; mode: 'new' | 'start' | 'end' | 'move'; x0: number; anchor: Ticks; started: boolean; base: [Ticks, Ticks] | null };

export class TimelineView {
  readonly el: HTMLElement;
  private headers: HTMLElement;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private pxPerSecond = 80;
  private scrollT = 0;
  private scrollY = 0;
  private drag: Drag | null = null;
  private snapLine: Ticks | null = null;
  private dropHint: { trackIndex: number; t: Ticks } | null = null;
  private headerSig = '';
  /** A track being dragged by its header: insertion before row `to` (0…n). */
  private trackDrag: { id: Id; from: number; to: number; pointerId: number; y0: number; started: boolean; el: HTMLElement; timer: number; lastY: number } | null = null;
  private readonly app: App;
  /** Opens Event Properties for the selection. */
  onProperties: (() => void) | null = null;

  constructor(app: App) {
    this.app = app;
    this.headers = h('div', { class: 'track-headers' });
    this.canvas = h('canvas', { class: 'timeline-canvas', tabindex: '0', 'aria-label': 'Timeline' });
    this.g = this.canvas.getContext('2d')!;
    const corner = h('div', { class: 'timeline-corner' },
      h('span', { class: 'timecode-small' }),
    );
    this.el = h('div', { class: 'timeline' },
      h('div', { class: 'timeline-left' }, corner, this.headers),
      h('div', { class: 'timeline-right' }, this.canvas),
    );
    new ResizeObserver(() => this.draw()).observe(this.canvas);
    this.canvas.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.canvas.addEventListener('pointermove', (e) => this.pointerMove(e));
    this.canvas.addEventListener('pointerup', (e) => this.pointerUp(e));
    this.canvas.addEventListener('pointercancel', () => this.cancelDrag());
    this.canvas.addEventListener('dblclick', (e) => this.doubleClick(e));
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

  private rows(): { track: Track; index: number; y: number; h: number }[] {
    let y = RULER - this.scrollY;
    return this.app.project.tracks.map((track, index) => {
      const r = { track, index, y, h: trackHeight(track) };
      y += r.h;
      return r;
    });
  }

  private rowAt(y: number) {
    return this.rows().find((r) => y >= r.y && y < r.y + r.h) ?? null;
  }

  private contentHeight(): number {
    return this.app.project.tracks.reduce((s, t) => s + trackHeight(t), 0);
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
      const edge = Math.min(EDGE, w / 3);
      const zone = x - x0 <= edge ? 'start' : x1 - x <= edge ? 'end' : 'body';
      return { event: e, track: row.track, zone };
    }
    return null;
  }

  zoom(factor: number, anchorX = this.canvas.clientWidth / 2): void {
    const t = this.t(anchorX);
    this.pxPerSecond = Math.min(4000, Math.max(0.2, this.pxPerSecond * factor));
    this.scrollT = Math.max(0, t - anchorX / this.pxPerTick);
    this.draw();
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

  private snap(t: Ticks, exclude: ReadonlySet<Id>): Ticks {
    const p = this.app.project;
    const framed = snapToFrame(t, p.settings.rate);
    this.snapLine = null;
    if (!this.app.prefs.snapping) return framed;
    const limit = SNAP_PX / this.pxPerTick;
    let best = framed;
    let bestD = limit;
    const consider = (c: Ticks) => {
      const d = Math.abs(c - t);
      if (d < bestD) { bestD = d; best = c; this.snapLine = c; }
    };
    consider(this.app.player.position);
    consider(0);
    for (const tr of p.tracks) for (const e of eventsInRange(tr, t - limit, t + limit)) {
      if (exclude.has(e.id)) continue;
      consider(e.start);
      consider(eventEnd(e));
    }
    return best;
  }

  // Pointer interaction

  private local(e: MouseEvent): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private pointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    this.canvas.focus();
    const [x, y] = this.local(e);
    this.canvas.setPointerCapture(e.pointerId);
    if (y < RULER) {
      this.rulerDown(e, x, y);
      return;
    }
    const hit = this.hit(x, y);
    const row = this.rowAt(y);
    if (row) this.app.activeTrack = row.track.id;
    if (!hit) {
      const additive = e.ctrlKey || e.metaKey || e.shiftKey;
      if (!additive) this.app.clearSelection();
      this.drag = { kind: 'band', x0: x, y0: y, x1: x, y1: y, additive, base: new Set(this.app.selection) };
      return;
    }
    if (e.ctrlKey || e.metaKey) this.app.toggleSelect(hit.event.id);
    else if (!this.app.selection.has(hit.event.id)) this.app.select([hit.event.id]);
    if (!this.app.selection.has(hit.event.id)) return;
    const ids = [...this.app.selection];
    const base = this.app.project;
    if (hit.zone !== 'body') {
      this.app.begin();
      this.drag = { kind: 'trim', base, ids, edge: hit.zone, x0: x, anchor: hit.event };
    } else {
      const typed = base.tracks.filter((t) => t.type === hit.track.type);
      this.drag = { kind: 'move', base, ids, x0: x, y0: y, startTrack: typed.indexOf(hit.track), type: hit.track.type, started: false, anchor: hit.event, clickT: this.t(x) };
    }
  }

  private pointerMove(e: PointerEvent): void {
    const [x, y] = this.local(e);
    const d = this.drag;
    if (!d) {
      const hit = y >= RULER ? this.hit(x, y) : null;
      const range = y < RULER ? this.rangeZone(x, y) : null;
      this.canvas.style.cursor = hit ? (hit.zone === 'body' ? 'grab' : 'ew-resize') : range === 'start' || range === 'end' ? 'ew-resize' : range === 'move' ? 'grab' : y < RULER ? 'text' : 'default';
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
    if (d.kind === 'scrub') {
      this.app.seek(snapToFrame(Math.max(0, this.t(x)), this.app.project.settings.rate));
    } else if (d.kind === 'band') {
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
    } else if (d.kind === 'trim') {
      const exclude = new Set(d.ids);
      const edgeT = d.edge === 'start' ? d.anchor.start : eventEnd(d.anchor);
      const target = this.snap(edgeT + (x - d.x0) / this.pxPerTick, exclude);
      this.app.update(trimEvents(d.base, d.ids, d.edge, target - edgeT));
    } else if (d.kind === 'move') {
      if (!d.started) {
        if (Math.abs(x - d.x0) < 4 && Math.abs(y - d.y0) < 4) return;
        d.started = true;
        this.app.begin();
        this.canvas.style.cursor = 'grabbing';
      }
      const exclude = new Set(d.ids);
      const raw = (x - d.x0) / this.pxPerTick;
      // Snap whichever edge of the dragged event lands closer to a target.
      const sStart = this.snap(d.anchor.start + raw, exclude);
      const startLine = this.snapLine;
      const sEnd = this.snap(eventEnd(d.anchor) + raw, exclude);
      const useEnd = this.snapLine !== null && (startLine === null || Math.abs(sEnd - (eventEnd(d.anchor) + raw)) < Math.abs(sStart - (d.anchor.start + raw)));
      if (!useEnd) this.snapLine = startLine;
      const delta = useEnd ? sEnd - eventEnd(d.anchor) : sStart - d.anchor.start;
      const row = this.rowAt(y);
      const typed = d.base.tracks.filter((t) => t.type === d.type);
      const over = row && row.track.type === d.type ? typed.findIndex((t) => t.id === row.track.id) : -1;
      const shift = over >= 0 ? over - d.startTrack : 0;
      this.app.update(moveEvents(d.base, d.ids, delta, shift, d.type));
    }
    this.draw();
  }

  private pointerUp(e: PointerEvent): void {
    const d = this.drag;
    this.drag = null;
    this.snapLine = null;
    if (!d) return;
    if (d.kind === 'range') {
      // A click without a drag positions the cursor, as before.
      if (!d.started && d.mode === 'new') this.app.seek(snapToFrame(Math.max(0, this.t(d.x0)), this.app.project.settings.rate));
    } else if (d.kind === 'trim') this.app.end('Trim');
    else if (d.kind === 'move') {
      if (d.started) this.app.end('Move');
      else this.app.seek(snapToFrame(Math.max(0, d.clickT), this.app.project.settings.rate));
    } else if (d.kind === 'band' && Math.abs(d.x1 - d.x0) < 3 && Math.abs(d.y1 - d.y0) < 3) {
      const [x] = this.local(e);
      this.app.seek(snapToFrame(Math.max(0, this.t(x)), this.app.project.settings.rate));
    }
    this.canvas.style.cursor = 'default';
    this.draw();
  }

  private cancelDrag(): void {
    if (this.drag && (this.drag.kind === 'trim' || (this.drag.kind === 'move' && this.drag.started))) this.app.cancel();
    if (this.drag?.kind === 'range' && this.drag.started) this.app.setTimeSelection(this.drag.base);
    this.drag = null;
    this.snapLine = null;
    this.draw();
  }

  /** Esc during a drag restores the state from before it. */
  escape(): boolean {
    if (!this.drag) return false;
    this.cancelDrag();
    return true;
  }

  private doubleClick(e: MouseEvent): void {
    const [x, y] = this.local(e);
    if (y < RULER) {
      // Double-clicking the selection bar selects the whole project's time.
      if (y < SEL_BAR) this.app.setTimeSelection([0, projectEnd(this.app.project)]);
      return;
    }
    const tr = this.transitionAt(x, y);
    if (tr) { this.onTransition?.(tr.event.id, tr.edge); return; }
    const hit = this.hit(x, y);
    if (hit?.event.type === 'video') this.onOpenEvent?.(hit.event.id);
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
    if (!row || row.track.type !== 'video' || y < row.y + 2) return null;
    const t = this.t(x);
    const slack = 3 / this.pxPerTick;
    const list = eventsInRange(row.track, t - slack, t + slack);
    for (let i = list.length - 1; i >= 0; i--) {
      const e = list[i] as VideoEvent;
      if (t < e.start - slack || t > eventEnd(e) + slack) continue;
      const f = videoFades(row.track, e);
      if (f.fadeIn && t <= e.start + f.fadeIn) return { event: e, edge: 'in' };
      if (f.fadeOut && t >= eventEnd(e) - f.fadeOut) return { event: e, edge: 'out' };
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
    if (Math.abs(x - x0) <= 5) return 'start';
    if (Math.abs(x - x1) <= 5) return 'end';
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
    if (y >= SEL_BAR && Math.abs(x - this.x(app.time)) <= 6) {
      if (app.player.playing) app.player.pause();
      this.drag = { kind: 'scrub' };
      app.seek(snapToFrame(Math.max(0, this.t(x)), app.project.settings.rate));
      return;
    }
    this.drag = { kind: 'range', mode: 'new', x0: x, anchor: t, started: false, base: app.timeSelection };
  }

  private rulerMenu(e: MouseEvent): void {
    const app = this.app;
    const r = app.timeSelection;
    showMenu(e.clientX, e.clientY, [
      { label: 'Time Selection…', run: () => this.onTimeSelection?.() },
      { label: 'Select Whole Project', run: () => app.setTimeSelection([0, projectEnd(app.project)]), disabled: projectEnd(app.project) <= 0 },
      { label: 'Clear Time Selection', run: () => app.setTimeSelection(null), disabled: !r },
      null,
      { label: 'Loop Playback', key: 'Q', checked: app.loopPlayback, run: () => app.setLoopPlayback(!app.loopPlayback) },
      { label: 'Render Selection…', run: () => this.onRenderSelection?.(), disabled: !r },
    ]);
  }

  onOpenEvent: ((id: Id, tab?: string) => void) | null = null;

  private contextMenu(e: MouseEvent): void {
    e.preventDefault();
    const [x, y] = this.local(e);
    if (y < RULER) { this.rulerMenu(e); return; }
    const hit = this.hit(x, y);
    const app = this.app;
    const row = this.rowAt(y);
    const at = snapToFrame(Math.max(0, this.t(x)), app.project.settings.rate);
    const tr = this.transitionAt(x, y);
    if (tr) {
      const { event: ev, edge } = tr;
      const spec = edge === 'in' ? ev.transition : ev.transitionOut;
      const track = row!.track;
      const partners = edge === 'in' ? (ev.crossfadeFrom ?? []).filter((id) => track.events.some((o) => o.id === id && o.start < ev.start && eventEnd(o) > ev.start && eventEnd(o) < eventEnd(ev))) : [];
      const explicit = edge === 'in' ? ev.fadeIn : ev.fadeOut;
      showMenu(e.clientX, e.clientY, [
        { label: 'Transition Properties…', run: () => this.onTransition?.(ev.id, edge) },
        null,
        ...TRANSITION_KINDS.map((k) => ({ label: TRANSITION_INFO[k].name, checked: (spec?.kind ?? 'dissolve') === k, run: () => app.edit(`${TRANSITION_INFO[k].name} transition`, (p) => setTransition(p, ev.id, edge, k === (spec?.kind ?? 'dissolve') ? spec ?? null : createTransition(k, undefined, spec?.interp ?? 'linear'))) })),
        null,
        ...(partners.length ? [{ label: 'Remove Crossfade (cut)', run: () => app.edit('Remove crossfade', (p) => partners.reduce((q, a) => setCrossfade(q, a, ev.id, false), p)) }] : []),
        ...(explicit ? [{ label: edge === 'in' ? 'Remove Fade In' : 'Remove Fade Out', run: () => app.edit(edge === 'in' ? 'Remove fade in' : 'Remove fade out', (p) => setFade(p, ev.id, edge, 0)) }] : []),
      ]);
      return;
    }
    if (hit) {
      if (!app.selection.has(hit.event.id)) app.select([hit.event.id]);
      const video = hit.event.type === 'video';
      const fadeItems: MenuItem[] = video ? [
        { label: 'Add Fade In', run: () => app.edit('Add fade in', (p) => setFade(p, hit.event.id, 'in', Math.min(app.transitionLength(), Math.floor(hit.event.length / 2)))), disabled: !!(hit.event as VideoEvent).fadeIn },
        { label: 'Add Fade Out', run: () => app.edit('Add fade out', (p) => setFade(p, hit.event.id, 'out', Math.min(app.transitionLength(), Math.floor(hit.event.length / 2)))), disabled: !!(hit.event as VideoEvent).fadeOut },
      ] : [];
      showMenu(e.clientX, e.clientY, [
        { label: 'Split at Cursor', key: 'S', run: () => app.split() },
        { label: 'Copy', key: 'Ctrl+C', run: () => app.copy() },
        { label: 'Cut', key: 'Ctrl+X', run: () => app.cut() },
        { label: 'Duplicate', key: 'Ctrl+D', run: () => app.duplicate() },
        { label: 'Delete', key: 'Del', run: () => app.deleteSelection() },
        null,
        { label: 'Group', key: 'G', run: () => app.group(), disabled: app.selection.size < 2 },
        { label: 'Ungroup', key: 'U', run: () => app.ungroup(), disabled: !app.selectedEvents().some((ev) => ev.groupId) },
        null,
        ...(fadeItems.length ? [...fadeItems, null] : []),
        { label: 'Event FX and Pan/Crop…', run: () => this.onOpenEvent?.(hit.event.id), disabled: !video },
        { label: 'Properties…', key: 'Alt+Enter', run: () => this.onProperties?.() },
      ]);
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
    const app = this.app;
    const index = app.project.tracks.indexOf(track);
    return [
      { label: 'Insert Video Track', run: () => app.edit('Insert video track', (p) => addTrack(p, 'video', index).project) },
      { label: 'Insert Audio Track', run: () => app.edit('Insert audio track', (p) => addTrack(p, 'audio', index + 1).project) },
      { label: 'Move Track Up', run: () => app.edit('Move track', (p) => moveTrack(p, track.id, index - 1)), disabled: index === 0 },
      { label: 'Move Track Down', run: () => app.edit('Move track', (p) => moveTrack(p, track.id, index + 1)), disabled: index === app.project.tracks.length - 1 },
      { label: 'Delete Track', run: () => app.edit('Delete track', (p) => removeTrack(p, track.id)) },
    ];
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
      if (generator) {
        e.dataTransfer!.dropEffect = row?.track.type === 'video' || !row ? 'copy' : 'none';
        this.dropHint = { trackIndex: row?.index ?? -1, t: this.snap(Math.max(0, this.t(x)), new Set()) };
      } else {
        e.dataTransfer!.dropEffect = hit && (hit.event.type === 'audio') === audio ? 'copy' : 'none';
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
      this.dropComponent(comp.id, comp.preset, x, y, e.shiftKey);
      this.draw();
      return;
    }
    const at = this.snap(Math.max(0, this.t(x)), new Set());
    const row = this.rowAt(y);
    let ids: Id[] = [];
    const assetId = dt.getData(ASSET_MIME);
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
  private dropComponent(id: string, preset: number, x: number, y: number, shift = false): void {
    const app = this.app;
    const comp = componentById(id);
    if (!comp) return;
    const pr = comp.presets[preset] ?? comp.presets[0];
    const hit = this.hit(x, y);
    const t = Math.max(0, this.t(x));
    if (comp.type === 'video-fx' && isEffectKind(id)) {
      if (hit?.event.type !== 'video') return;
      const added = app.addEffect(id, hit.event.id, structuredClone(pr.params) as never);
      if (added) this.onOpenEvent?.(added.eventId, added.fxId);
    } else if (comp.type === 'audio-fx' && id === PITCH_SHIFT_ID) {
      if (hit?.event.type === 'audio') app.applyPitch(Number(pr.params.cents), hit.event.id);
    } else if (comp.type === 'transition' && isTransitionKind(id)) {
      if (hit?.event.type !== 'video') { app.notify('Drop transitions onto video events: an overlap, a cut or an event edge.', 'warn'); return; }
      const target = app.dropTransition(createTransition(id, pr.params, pr.interp), hit.event.id, snapToFrame(t, app.project.settings.rate));
      if (target && !shift) this.onTransition?.(target.id, target.edge);
    } else if (comp.type === 'generator' && isGeneratorKind(id)) {
      const row = this.rowAt(y);
      const created = app.insertGenerator(id, structuredClone(pr.params), this.snap(t, new Set()), row?.track.type === 'video' ? row.track.id : null);
      if (created) this.onOpenEvent?.(created);
    }
  }

  // Rendering

  render(): void {
    // Headers rebuild only when what they show changes, and never during an edit: that
    // would replace the slider, field or header being dragged. The end of the edit renders again.
    const sig = this.app.project.tracks.map((t) => `${t.id}|${t.type}|${t.name}|${t.mute}|${t.solo}|${t.volume}`).join('/') + `|${this.app.activeTrack}`;
    if (sig !== this.headerSig && !this.app.history.inTransaction && !this.trackDrag) {
      this.headerSig = sig;
      this.renderHeaders();
    }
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
      const to = d.to > d.from ? d.to - 1 : d.to;
      if (to !== d.from) this.app.edit('Move track', (p) => moveTrack(p, d.id, to));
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
      if (y > acc + trackHeight(t) / 2) to++;
      acc += trackHeight(t);
    }
    d.to = to;
    let line = this.headers.querySelector<HTMLElement>('.track-drop');
    if (!line) { line = h('div', { class: 'track-drop' }); this.headers.append(line); }
    const at = this.app.project.tracks.slice(0, to).reduce((sum, t) => sum + trackHeight(t), 0);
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
      const grip = h('span', { class: 'track-grip', title: 'Drag to reorder the track' }, icon('grip', 14));
      const el = h('div', { class: `track-header ${track.type}${app.activeTrack === track.id ? ' active' : ''}`, style: `height:${trackHeight(track)}px` },
        h('div', { class: 'track-top' },
          grip,
          h('span', { class: 'track-icon', title: video ? 'Video track' : 'Audio track' }, icon(video ? 'film' : 'wave', 14)),
          h('span', { class: 'track-num' }, String(index + 1)),
          name,
          toggle('M', 'mute', track.mute, video ? 'Hide track' : 'Mute track'),
          toggle('S', 'solo', track.solo, 'Solo track'),
        ),
        h('div', { class: 'track-bottom' }, level, field.el),
      );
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
    const p = this.app.project;
    const t0 = this.t(0);
    const t1 = this.t(w);
    this.headers.scrollTop = this.scrollY;

    for (const r of this.rows()) {
      if (r.y > hgt || r.y + r.h < RULER) continue;
      g.fillStyle = r.index % 2 ? C.laneB : C.laneA;
      g.fillRect(0, r.y, w, r.h);
      g.fillStyle = C.line;
      g.fillRect(0, r.y + r.h - 1, w, 1);
      if (this.dropHint?.trackIndex === r.index) {
        g.fillStyle = 'rgba(118,157,220,0.12)';
        g.fillRect(0, r.y, w, r.h);
      }
      this.drawRow(r.track, r.y, r.h, t0, t1, w);
    }

    const sel = this.app.timeSelection;
    if (sel) {
      const sx0 = Math.max(-1, this.x(sel[0]));
      const sx1 = Math.min(w + 1, this.x(sel[1]));
      if (sx1 > sx0) {
        g.fillStyle = this.app.loopPlayback ? 'rgba(118,157,220,0.13)' : 'rgba(229,231,234,0.07)';
        g.fillRect(sx0, RULER, sx1 - sx0, hgt - RULER);
      }
    }
    this.drawRuler(w);
    if (sel) {
      const sx0 = this.x(sel[0]);
      const sx1 = this.x(sel[1]);
      g.fillStyle = this.app.loopPlayback ? C.accent : '#8a929c';
      g.fillRect(Math.max(0, sx0), 0, Math.max(1, Math.min(w, sx1) - Math.max(0, sx0)), SEL_BAR - 2);
      g.fillStyle = C.text;
      for (const sx of [sx0, sx1]) if (sx >= -1 && sx <= w + 1) g.fillRect(Math.round(sx), 0, 1, hgt);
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
    const snapT = this.snapLine ?? this.dropHint?.t ?? null;
    if (snapT !== null) {
      g.fillStyle = C.accent;
      g.fillRect(Math.round(this.x(snapT)), RULER, 1, hgt - RULER);
    }
    if (this.trackDrag?.started) {
      const y = RULER - this.scrollY + p.tracks.slice(0, this.trackDrag.to).reduce((sum, t) => sum + trackHeight(t), 0);
      g.fillStyle = C.accent;
      g.fillRect(0, y - 1, w, 2);
    }
    if (this.drag?.kind === 'band') {
      const d = this.drag;
      g.strokeStyle = C.accent;
      g.fillStyle = 'rgba(118,157,220,0.12)';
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
        const color = this.app.selection.has(e.id) ? C.accent : e.type === 'audio' ? C.audioHead : e.source.kind === 'generated' ? C.textHead : C.videoHead;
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

  private drawRuler(w: number): void {
    const g = this.g;
    const rate = this.app.project.settings.rate;
    g.fillStyle = C.ruler;
    g.fillRect(0, 0, w, RULER);
    g.fillStyle = C.line;
    g.fillRect(0, RULER - 1, w, 1);
    const steps = [1 / 30, 0.1, 0.25, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1800, 3600];
    const minPx = 80;
    let step = steps.find((s) => s * this.pxPerSecond >= minPx) ?? 3600;
    const frameSec = frameTicks(rate) / TICKS_PER_SECOND;
    if (step < frameSec) step = frameSec;
    const minor = step / 5;
    const s0 = Math.floor(this.t(0) / TICKS_PER_SECOND / minor) * minor;
    g.font = '10px ui-monospace, Consolas, monospace';
    g.fillStyle = C.dim;
    for (let s = s0; ; s += minor) {
      const x = this.x(s * TICKS_PER_SECOND);
      if (x > w) break;
      const major = Math.abs(s / step - Math.round(s / step)) < 1e-6;
      g.fillRect(Math.round(x), major ? RULER - 12 : RULER - 5, 1, major ? 11 : 4);
      if (major && x >= -50) g.fillText(formatTimecode(Math.round(s * TICKS_PER_SECOND), rate), x + 3, 11);
    }
  }

  private drawEvent(e: TimelineEvent, track: Track, y: number, rowH: number, viewW: number): void {
    const g = this.g;
    const p = this.app.project;
    const x0 = this.x(e.start);
    const x1 = this.x(eventEnd(e));
    const left = Math.max(-2, x0);
    const right = Math.min(viewW + 2, x1);
    if (right <= left) return;
    const selected = this.app.selection.has(e.id);
    const generated = e.type === 'video' && e.source.kind === 'generated' ? e.source : null;
    const isText = !!generated;
    const missing = e.source.kind === 'media' && !this.app.library.has(e.source.assetId);
    const head = 15;
    const top = y + 2;
    const hh = rowH - 4;
    g.fillStyle = missing ? C.missing : e.type === 'audio' ? C.audio : isText ? C.text_ : C.video;
    g.fillRect(left, top, right - left, hh);
    g.fillStyle = e.type === 'audio' ? C.audioHead : isText ? C.textHead : C.videoHead;
    if (selected) g.fillStyle = C.accent;
    g.fillRect(left, top, right - left, head);

    g.save();
    g.beginPath();
    g.rect(left, top, right - left, hh);
    g.clip();
    if (e.type === 'video' && e.source.kind === 'media') this.drawThumb(e.source.assetId, x0, top + head, hh - head);
    if (e.type === 'audio') this.drawWave(e, x0, top + head, hh - head, left, right);
    const asset = e.source.kind === 'media' ? p.assets[e.source.assetId] : null;
    let label = generated ? (generated.generator === 'text' ? `T  ${String(generated.params.text).split('\n')[0]}` : GENERATOR_INFO[generated.generator].name) : asset?.name ?? '';
    if (missing) label = `Missing: ${label}`;
    if (e.type === 'video' && e.effects.some((fx) => !fx.bypass)) label = `fx  ${label}`;
    if (e.type === 'audio' && e.pitch) label = `♪ ${formatPitch(e.pitch)}  ${label}`;
    if (asset?.loop) label = `${label}  (looping)`;
    g.fillStyle = selected ? '#10141a' : C.text;
    g.font = '11px system-ui, sans-serif';
    g.fillText(label, Math.max(x0, 0) + 5, top + 11);
    // Pan/Crop keyframes, placed at their animation time within the event.
    if (e.type === 'video' && e.panCrop.keys.length > 1) {
      g.fillStyle = selected ? C.text : C.accent;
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
    if (asset?.loop && asset.duration > 0) {
      g.fillStyle = 'rgba(229,231,234,0.55)';
      for (let s = Math.ceil((e.offset + 1) / asset.duration) * asset.duration; s < e.offset + e.length; s += asset.duration) {
        const lx = this.x(e.start + s - e.offset);
        if (lx < left - 1) continue;
        if (lx > right + 1) break;
        for (let yy = top + head; yy < top + hh; yy += 4) g.fillRect(Math.round(lx), yy, 1, 2);
      }
    }
    // A crossfade is drawn on the later event, which covers the overlap: an X
    // of the incoming (rising) and outgoing (falling) fades. An entrance fade
    // rises from the bottom left; an exit fade falls to the bottom right.
    // Transitions other than a linear dissolve are named over their window.
    const f = e.type === 'video' ? videoFades(track, e) : eventFades(track, e.id);
    const crossIn = eventFades(track, e.id).fadeIn;
    g.strokeStyle = 'rgba(229,231,234,0.8)';
    g.lineWidth = 1;
    const badge = (xa: number, xb: number, text: string) => {
      if (xb - xa < 30) return;
      g.font = '10px system-ui, sans-serif';
      const w = Math.min(xb - xa - 4, g.measureText(text).width + 8);
      g.fillStyle = 'rgba(16,20,26,0.75)';
      g.fillRect(xa + 2, top + head + 2, w, 13);
      g.fillStyle = C.text;
      g.fillText(text, xa + 6, top + head + 12, w - 8);
    };
    if (f.fadeIn > 0) {
      const xe = this.x(e.start + f.fadeIn);
      g.beginPath();
      g.moveTo(x0, top + hh);
      g.lineTo(xe, top + head);
      if (crossIn > 0) { g.moveTo(x0, top + head); g.lineTo(xe, top + hh); }
      g.stroke();
      const spec = e.type === 'video' ? e.transition : undefined;
      if (spec && (spec.kind !== 'dissolve' || spec.interp !== 'linear')) badge(x0, xe, TRANSITION_INFO[spec.kind].name);
    }
    if (e.type === 'video' && f.fadeOut > 0) {
      const xs = this.x(eventEnd(e) - f.fadeOut);
      g.beginPath();
      g.moveTo(xs, top + head);
      g.lineTo(x1, top + hh);
      g.stroke();
      const spec = e.transitionOut;
      if (spec && (spec.kind !== 'dissolve' || spec.interp !== 'linear')) badge(xs, x1, TRANSITION_INFO[spec.kind].name);
    }
    g.restore();
    // Source end reached: a notch on the event's right edge.
    const limit = sourceLimit(p, e);
    if (Number.isFinite(limit) && e.offset + e.length >= limit) {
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

  private drawWave(e: TimelineEvent, x0: number, y: number, hh: number, left: number, right: number): void {
    if (e.source.kind !== 'media' || hh < 8) return;
    const peaks = this.app.library.waveform(e.source.assetId);
    if (!peaks) return;
    const g = this.g;
    const mid = y + hh / 2;
    g.fillStyle = C.wave;
    const secPerPx = 1 / this.pxPerSecond;
    const gain = e.type === 'audio' ? e.gain : 1;
    const asset = this.app.project.assets[e.source.assetId];
    const loop = asset?.loop ? asset.duration : 0;
    for (let px = Math.floor(left); px < right; px++) {
      let src = e.offset + (px - x0) / this.pxPerTick;
      if (loop) src = ((src % loop) + loop) % loop;
      const s0 = src / TICKS_PER_SECOND;
      const b0 = Math.max(0, Math.floor(s0 * peaks.rate));
      const b1 = Math.max(b0 + 1, Math.floor((s0 + secPerPx) * peaks.rate));
      let lo = 0;
      let hi = 0;
      for (let b = b0; b < b1 && b * 2 + 1 < peaks.data.length; b++) {
        lo = Math.min(lo, peaks.data[b * 2]);
        hi = Math.max(hi, peaks.data[b * 2 + 1]);
      }
      const a = Math.max(-1, lo * gain) * (hh / 2);
      const b = Math.min(1, hi * gain) * (hh / 2);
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

