/**
 * The keyframe view of the Event FX window: one time ruler over a tree of
 * rows, one per chain item (Pan/Crop, each effect, the generator) with its
 * parameters below it, expandable and collapsible. Rows show their keys and
 * the curves the renderer evaluates; the view scrolls and zooms in time
 * independently of everything else, and scrolls vertically through long
 * parameter lists.
 *
 * Keys belong to tracks: Pan/Crop has one track (all its values share keys),
 * every animated effect or generator parameter has its own. A parameter row
 * shows and edits its track; a chain item's row shows the keys of all its
 * parameters together, and selecting or moving one of its markers selects or
 * moves the keys at that time in every one of them. Rows for the parts of a
 * value (Pan/Crop's X and Y, a vector's components, a color's channels) show
 * curves only: their keys are their parent's.
 *
 * Every edit runs through the owner's `edit` (one history transaction per
 * gesture, recomputed from the event as it was when the gesture began): a
 * drag is one undo step, Esc or a canceled pointer reverts it and a lost
 * pointer capture keeps it. Rows are rebuilt only when the structure changes
 * and never during a gesture; values update in place.
 *
 * The cursor normally is the timeline cursor. With "Sync cursor" off, the
 * view keeps its own cursor inside the event, so keys can be edited at one
 * time while the timeline stays at another (as in VEGAS).
 */

import { onAppearance, theme, touchDensity } from './theme.ts';
import type { App } from '../app.ts';
import type { VideoEvent } from '../core/model.ts';
import { animTime, eventEnd } from '../core/model.ts';
import { INTERPS, INTERP_LABELS, clampKeyShift, keyBefore, removeKeys, setInterp, shiftKeys, type Interp, type KeyBase } from '../core/anim.ts';
import { floorToFrame, formatTimecode, frameAt, frameStart, framesToTicks, isExactRate, longestFrame, nominalFrameTicks, parseTimecode, snapToFrame, ticksToFrames, type Ticks } from '../core/time.ts';
import { store } from '../persist/store.ts';
import { checkControl, h, icon, iconButton, numberControl, type NumberControl } from './dom.ts';
import { Held, enableFingers, reach } from './fingers.ts';
import { showMenu, type MenuItem } from './menu.ts';

/** One set of keys with its own timing. */
export interface KeyTrack {
  /** Unique within the view. */
  id: string;
  /** What copied keys are compatible with (the same parameter of the same kind of component). */
  kind: string;
  /** The keys, or null while not animated. */
  get(e: VideoEvent): readonly KeyBase[] | null;
  /** The event with these keys (pure). */
  set(e: VideoEvent, keys: KeyBase[]): VideoEvent;
  /** Adds a key at animation time `at` holding the current value, without changing the motion. */
  addAt(keys: readonly KeyBase[], at: Ticks): KeyBase[];
  /** Keys never go below this many (a single Pan/Crop key is a static transform). */
  minKeys: number;
}

export interface RowCurve {
  /** The value at animation time `t` from the authoritative evaluator. */
  at(e: VideoEvent, t: Ticks): number;
  unit?: string;
  digits?: number;
  /** Shown value = value × scale. */
  scale?: number;
  /** The parameter's range, used for the row's scale while the curve stays inside it. */
  min?: number;
  max?: number;
  /** Switches and choices: drawn as steps. */
  discrete?: boolean;
}

/** A control in a row's label column, updated in place. */
export interface RowControl {
  el: HTMLElement;
  update(e: VideoEvent, at: Ticks): void;
}

export interface Row {
  /** Stable across rebuilds (expansion state is kept by id). */
  id: string;
  label: string;
  title?: string;
  children?: Row[];
  /** The keys this row shows and edits; without one, a row with children shows all its descendants' keys. */
  track?: KeyTrack;
  curve?: RowCurve;
  control?: (view: KeyframeView) => RowControl;
  /** Turns the row's parameter animation on or off. */
  animate?: { get(e: VideoEvent): boolean; set(on: boolean, view: KeyframeView): void };
  /** Expanded unless the user collapsed it. */
  open?: boolean;
}

interface Visible {
  row: Row;
  depth: number;
  y: number;
  h: number;
  /** Tracks whose keys this row shows. */
  tracks: KeyTrack[];
  parent: Visible | null;
}

const RULER = 18;
const SCROLL = 8;
const KEY_PX = 5;
/** Row heights: taller with touch-sized controls (0.3.4). */
const rowGroup = () => (touchDensity() ? 32 : 22);
const rowCurve = () => (touchDensity() ? 44 : 38);
const rowSmall = () => (touchDensity() ? 32 : 22);

interface Prefs { sync: boolean }
let prefs: Prefs = { sync: true };
void store.loadPref<Partial<Prefs>>('keyframes').then((p) => { if (p) prefs = { ...prefs, sync: p.sync ?? prefs.sync }; }).catch(() => {});

/** Copied keys: per track kind, times relative to the earliest copied key. */
let clipboard: { kind: string; keys: KeyBase[] }[] | null = null;

/** Rows the user collapsed or expanded, by row id, for the session. */
const collapsed = new Set<string>();
const expanded = new Set<string>();

type Sel = Map<string, Set<Ticks>>;

type Gesture =
  | { kind: 'keys'; pointerId: number; x0: number; sel: Sel; e0: VideoEvent; delta: Ticks; moved: boolean; unpick?: [KeyTrack, Ticks][] }
  | { kind: 'band'; pointerId: number; x0: number; y0: number; x1: number; y1: number; before: Sel }
  | { kind: 'scrub'; pointerId: number }
  | { kind: 'scroll'; pointerId: number; x0: number; v0: number };

export class KeyframeView {
  readonly el: HTMLElement;
  private readonly app: App;
  private readonly event: () => VideoEvent | null;
  /** Changes the event inside the owner's transaction; `fn` gets the event as it was when the edit began. */
  readonly edit: (label: string, fn: (e: VideoEvent) => VideoEvent, final: boolean) => void;
  readonly cancelEdit: () => void;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private labels: HTMLElement;
  private labelRows = new Map<string, { el: HTMLElement; control: RowControl | null; animate: { set(v: boolean): void } | null }>();
  private timeField: NumberControl;
  private interp: HTMLSelectElement;
  private syncCheck: { el: HTMLElement; set(v: boolean): void };
  private status: HTMLElement;
  private deleteBtn: HTMLButtonElement;
  private rows: Row[] = [];
  private visible: Visible[] = [];
  private focusRow: string | null = null;
  /** Visible event-local time range [v0, v0 + span), in ticks from the event start. */
  private v0 = 0;
  private span = 0;
  private fitted = true;
  private selected: Sel = new Map();
  private gesture: Gesture | null = null;
  /** Timeline time of the view's own cursor while sync is off. */
  private localTime: Ticks | null = null;
  /** For fingers: what Ctrl and a dragged box do with a mouse. */
  private readonly held = new Held('Keyframe selection', [{ id: 'select', label: 'Select', title: 'taps add keyframes to the selection or take them out, and a drag selects all it covers' }]);
  private drawQueued = false;
  private destroyed = false;
  private offLook: () => void = () => {};
  private resize: ResizeObserver;
  /** Asks the owner to refresh (the cursor moved without the timeline moving). */
  onCursor: (() => void) | null = null;

  /** The project's frame, which angled settings are worked out in. */
  get size(): [number, number] { return [this.app.project.settings.width, this.app.project.settings.height]; }

  constructor(app: App, event: () => VideoEvent | null, edit: (label: string, fn: (e: VideoEvent) => VideoEvent, final: boolean) => void, cancel: () => void) {
    this.app = app;
    this.event = event;
    this.edit = edit;
    this.cancelEdit = cancel;
    this.canvas = h('canvas', { class: 'key-canvas', tabindex: '0', 'aria-label': 'Keyframes: click to move the cursor, drag keyframes to retime them, wheel to scroll the rows, Shift+wheel to scroll in time, Ctrl+wheel to zoom' });
    this.g = this.canvas.getContext('2d')!;
    this.labels = h('div', { class: 'key-labels', role: 'tree', 'aria-label': 'Animated values' });
    const rate = () => app.project.settings.rate;
    this.timeField = numberControl('Key time', 0, {
      step: 1, digits: 0, integer: true,
      format: (v) => formatTimecode(framesToTicks(v, rate()), rate()),
      parse: (t) => { const v = parseTimecode(t, rate()); return v === null ? null : ticksToFrames(v, rate()); },
      title: 'Time of the selected keyframes from the start of the event (timecode, or seconds); drag to move them frame by frame',
      onInput: (frames, final) => this.moveSelectedTo(framesToTicks(frames, rate()), final),
      onCancel: () => this.cancelEdit(),
    });
    this.interp = h('select', { 'aria-label': 'Interpolation of the selected keyframes', title: 'How values travel from the selected keyframes to the next ones' },
      ...INTERPS.map((i) => h('option', { value: i }, INTERP_LABELS[i])));
    this.interp.addEventListener('change', () => this.setInterp(this.interp.value as Interp));
    this.syncCheck = checkControl('Sync cursor', prefs.sync, (v) => this.setSync(v), 'Keyframe cursor follows the timeline cursor; off: edit at a separate cursor');
    this.status = h('span', { class: 'hint key-status' });
    this.deleteBtn = h('button', { type: 'button', title: 'Delete the selected keyframes (Del)', onclick: () => this.deleteSelected() }, 'Delete');
    const tools = h('div', { class: 'key-tools' },
      h('span', { class: 'section-label' }, 'Keyframes'),
      iconButton('prev', 'Previous keyframe (Page Up)', () => this.jump(-1)),
      h('button', { type: 'button', title: 'Add keyframes at the cursor holding the current values, in the selected row (Ins)', onclick: () => this.addAtCursor() }, icon('key', 12), 'Add'),
      this.deleteBtn,
      iconButton('next', 'Next keyframe (Page Down)', () => this.jump(1)),
      this.timeField.el,
      this.interp,
      h('span', { class: 'spacer' }),
      this.status,
      iconButton('zoomOut', 'Zoom out', () => this.zoomBy(1.6)),
      iconButton('fit', 'Fit the whole event', () => { this.fitted = true; this.fit(); }),
      iconButton('zoomIn', 'Zoom in', () => this.zoomBy(1 / 1.6)),
      this.syncCheck.el,
    );
    tools.insertBefore(this.held.el, this.timeField.el);
    this.el = h('div', { class: 'keyframes' }, tools, h('div', { class: 'key-body' }, h('div', { class: 'key-left' }, h('div', { class: 'key-head' }, 'Value'), this.labels), this.canvas));
    this.labels.addEventListener('scroll', () => this.requestDraw());
    this.attach();
    this.resize = new ResizeObserver(() => this.requestDraw());
    this.resize.observe(this.canvas);
    let dense = touchDensity();
    this.offLook = onAppearance(() => { if (dense !== touchDensity()) { dense = touchDensity(); this.layout(); this.buildLabels(); } this.sync(); });
  }

  get busy(): boolean {
    return this.gesture?.kind === 'keys';
  }

  /** The event the view shows. */
  current(): VideoEvent | null {
    return this.event();
  }

  destroy(): void {
    this.cancelGesture(true);
    this.destroyed = true;
    this.offLook();
    this.resize.disconnect();
  }

  // Rows

  /** Replaces the row tree (when the chain or its animation changes); never during a gesture. */
  setRows(rows: Row[], focus?: string): void {
    this.rows = rows;
    if (focus) {
      this.focusRow = focus;
      collapsed.delete(focus);
    }
    this.layout();
    this.buildLabels();
    this.sync();
  }

  private layout(): void {
    const out: Visible[] = [];
    let y = 0;
    const walk = (rows: Row[], depth: number, parent: Visible | null) => {
      for (const row of rows) {
        const hgt = row.children?.length && !row.curve ? rowGroup() : row.curve && !row.curve.discrete ? rowCurve() : rowSmall();
        const v: Visible = { row, depth, y, h: hgt, tracks: this.tracksOf(row), parent };
        out.push(v);
        y += hgt;
        if (row.children?.length && this.isOpen(row)) walk(row.children, depth + 1, v);
      }
    };
    walk(this.rows, 0, null);
    this.visible = out;
  }

  private isOpen(row: Row): boolean {
    return expanded.has(row.id) || (!collapsed.has(row.id) && row.open !== false);
  }

  /** The tracks a row shows: its own, or for a curve-only part its parent's, or all of its descendants'. */
  private tracksOf(row: Row): KeyTrack[] {
    if (row.track) return [row.track];
    const out: KeyTrack[] = [];
    const walk = (r: Row) => { if (r.track) out.push(r.track); else r.children?.forEach(walk); };
    row.children?.forEach(walk);
    return out;
  }

  private allTracks(): KeyTrack[] {
    const out: KeyTrack[] = [];
    const walk = (r: Row) => { if (r.track) out.push(r.track); r.children?.forEach(walk); };
    this.rows.forEach(walk);
    return out;
  }

  private buildLabels(): void {
    this.labelRows.clear();
    const items = this.visible.map((v) => {
      const row = v.row;
      const kids = !!row.children?.length;
      const toggle = kids
        ? h('button', { type: 'button', class: 'key-expand', 'aria-label': this.isOpen(row) ? `Collapse ${row.label}` : `Expand ${row.label}`, 'aria-expanded': String(this.isOpen(row)), title: this.isOpen(row) ? 'Collapse' : 'Expand' }, this.isOpen(row) ? '▾' : '▸')
        : h('span', { class: 'key-expand' });
      toggle.addEventListener('click', (ev) => {
        ev.stopPropagation();
        if (!kids || this.busy) return;
        if (this.isOpen(row)) { collapsed.add(row.id); expanded.delete(row.id); } else { collapsed.delete(row.id); expanded.add(row.id); }
        this.layout();
        this.buildLabels();
        this.requestDraw();
      });
      let anim: { el: HTMLElement; set(v: boolean): void } | null = null;
      if (row.animate) {
        const a = row.animate;
        const input = h('input', { type: 'checkbox', class: 'key-animate', title: `Animate ${row.label}`, 'aria-label': `Animate ${row.label}` });
        input.addEventListener('change', () => a.set(input.checked, this));
        anim = { el: input, set: (on) => { input.checked = on; } };
      }
      const control = row.control ? row.control(this) : null;
      const el = h('div', { class: `key-row${v.depth === 0 ? ' top' : ''}${this.focusRow === row.id ? ' focus' : ''}`, role: 'treeitem', style: `height:${v.h}px;padding-left:${4 + v.depth * 12}px`, title: row.title ?? row.label, 'aria-level': String(v.depth + 1) },
        toggle, anim?.el ?? null, h('span', { class: 'key-label' }, row.label), control?.el ?? null);
      el.addEventListener('pointerdown', (ev) => {
        if ((ev.target as HTMLElement).closest('input, select, button, .field-label')) return;
        this.setFocus(row.id);
      });
      this.labelRows.set(row.id, { el, control, animate: anim });
      return el;
    });
    const scroll = this.labels.scrollTop;
    this.labels.replaceChildren(...items);
    this.labels.scrollTop = scroll;
  }

  private setFocus(id: string): void {
    if (this.focusRow === id) return;
    this.focusRow = id;
    for (const [rid, r] of this.labelRows) r.el.classList.toggle('focus', rid === id);
    this.sync();
  }

  /** The rows' tracks that toolbar commands without a selection apply to: the focused row's, else all. */
  private focusTracks(): KeyTrack[] {
    const v = this.visible.find((x) => x.row.id === this.focusRow);
    const own = v ? (v.tracks.length ? v.tracks : v.parent?.tracks ?? []) : this.allTracks();
    return own;
  }

  // Cursor

  /** Timeline time of the keyframe cursor. */
  time(): Ticks {
    return prefs.sync || this.localTime === null ? this.app.time : this.localTime;
  }

  /** The event's last frame on the timeline's frame grid (its start if it is shorter than a frame). */
  private lastFrame(e: VideoEvent): Ticks {
    return Math.max(e.start, floorToFrame(eventEnd(e) - 1, this.app.project.settings.rate));
  }

  /** Animation time edited at the cursor, clamped into the event's frames: keys always land on a rendered frame. */
  at(e: VideoEvent): Ticks {
    return animTime(e, Math.min(this.lastFrame(e), Math.max(e.start, this.time())));
  }

  private setCursor(t: Ticks): void {
    const e = this.event();
    if (!e) return;
    const rate = this.app.project.settings.rate;
    const clamped = Math.min(this.lastFrame(e), Math.max(e.start, t));
    // Frames counted from the event's start (whole-tick rates), else the project's own frames.
    const ft = isExactRate(rate) ? this.frame() : 0;
    const snapped = Math.max(e.start, ft ? e.start + Math.floor((clamped - e.start) / ft) * ft : floorToFrame(clamped, rate));
    if (prefs.sync) this.app.seek(snapped);
    else { this.localTime = snapped; this.onCursor?.(); }
    this.requestDraw();
  }

  private setSync(v: boolean): void {
    prefs = { ...prefs, sync: v };
    void store.savePref('keyframes', prefs).catch(() => {});
    if (v && this.localTime !== null) this.app.seek(this.localTime);
    this.localTime = v ? null : this.app.time;
    this.onCursor?.();
    this.requestDraw();
  }

  // View

  /** The cursor moved by `n` frames: whole frames from it (whole-tick rates), else to the project's frame boundaries. */
  private stepFrames(n: number): Ticks {
    const rate = this.app.project.settings.rate;
    const t = this.time();
    return isExactRate(rate) ? t + n * this.frame() : frameStart(frameAt(t, rate) + n, rate);
  }

  /** The longest frame (frames of rates that are not whole ticks differ by one tick). */
  private frame(): Ticks {
    return longestFrame(this.app.project.settings.rate);
  }

  private fit(): void {
    const e = this.event();
    if (!e) return;
    this.v0 = 0;
    this.span = e.length;
    this.requestDraw();
  }

  private clampView(e: VideoEvent): void {
    const minSpan = this.frame() * 4;
    this.span = Math.min(e.length, Math.max(minSpan, this.span || e.length));
    this.v0 = Math.min(e.length - this.span, Math.max(0, this.v0));
  }

  private zoomBy(factor: number, anchorX?: number): void {
    const e = this.event();
    const w = this.canvas.clientWidth;
    if (!e || !w) return;
    this.clampView(e);
    const ax = anchorX ?? (this.cursorX(e) ?? w / 2);
    const tAnchor = this.v0 + (ax / w) * this.span;
    this.span *= factor;
    this.fitted = false;
    this.clampView(e);
    this.v0 = tAnchor - (ax / w) * this.span;
    this.clampView(e);
    this.fitted = this.span >= e.length;
    this.requestDraw();
  }

  private xOf(local: Ticks): number {
    return ((local - this.v0) / this.span) * this.canvas.clientWidth;
  }

  private localAt(x: number): Ticks {
    return this.v0 + (x / Math.max(1, this.canvas.clientWidth)) * this.span;
  }

  private cursorX(e: VideoEvent): number | null {
    const x = this.xOf(this.time() - e.start);
    return x >= 0 && x <= this.canvas.clientWidth ? x : null;
  }

  // Keys

  private keysOf(track: KeyTrack, e: VideoEvent): readonly KeyBase[] {
    return track.get(e) ?? [];
  }

  private inEvent(e: VideoEvent, t: Ticks): boolean {
    return t >= e.offset && t <= e.offset + e.length;
  }

  /** Key times a row shows (inside the event), with which tracks have a key there. */
  private markers(v: Visible, e: VideoEvent): Map<Ticks, KeyTrack[]> {
    const out = new Map<Ticks, KeyTrack[]>();
    for (const track of v.tracks) {
      for (const k of this.keysOf(track, e)) {
        if (!this.inEvent(e, k.time)) continue;
        const list = out.get(k.time);
        if (list) list.push(track); else out.set(k.time, [track]);
      }
    }
    return out;
  }

  private rowAt(y: number): Visible | null {
    const yy = y - RULER + this.labels.scrollTop;
    return this.visible.find((v) => yy >= v.y && yy < v.y + v.h) ?? null;
  }

  private markerAt(e: VideoEvent, x: number, y: number): { row: Visible; time: Ticks; tracks: KeyTrack[] } | null {
    const row = this.rowAt(y);
    if (!row || !row.tracks.length) return null;
    let best: { time: Ticks; tracks: KeyTrack[] } | null = null;
    let bestD = reach(KEY_PX + 3);
    for (const [time, tracks] of this.markers(row, e)) {
      const d = Math.abs(this.xOf(time - e.offset) - x);
      if (d <= bestD) { bestD = d; best = { time, tracks }; }
    }
    return best ? { row, ...best } : null;
  }

  private isSelected(track: KeyTrack, t: Ticks): boolean {
    return !!this.selected.get(track.id)?.has(t);
  }

  private selectedCount(): number {
    let n = 0;
    for (const s of this.selected.values()) n += s.size;
    return n;
  }

  /** Selected times across tracks, or (with none) the keys at the cursor in the focused row. */
  private targets(e: VideoEvent): Sel {
    const out: Sel = new Map();
    for (const [id, times] of this.selected) if (times.size) out.set(id, new Set(times));
    if (out.size) return out;
    const at = this.at(e);
    for (const track of this.focusTracks()) {
      const keys = this.keysOf(track, e);
      const i = keyBefore(keys, at);
      if (i >= 0) out.set(track.id, new Set([keys[i].time]));
    }
    return out;
  }

  private trackById(id: string): KeyTrack | undefined {
    return this.allTracks().find((t) => t.id === id);
  }

  private select(entries: Iterable<[KeyTrack, Ticks]>, additive = false): void {
    if (!additive) this.selected = new Map();
    for (const [track, t] of entries) {
      let s = this.selected.get(track.id);
      if (!s) { s = new Set(); this.selected.set(track.id, s); }
      s.add(t);
    }
    this.sync();
  }

  /** Applies `fn` to each track's keys in `sel` (from the event as given), as one edit. */
  private apply(e: VideoEvent, sel: Sel, fn: (keys: KeyBase[], times: Set<Ticks>, track: KeyTrack) => KeyBase[]): VideoEvent {
    let out = e;
    for (const [id, times] of sel) {
      const track = this.trackById(id);
      const keys = track?.get(out);
      if (!track || !keys) continue;
      out = track.set(out, fn(keys.slice(), times, track));
    }
    return out;
  }

  addAtCursor(): void {
    const e = this.event();
    if (!e) return;
    const tracks = this.focusTracks().filter((t) => t.get(e));
    if (!tracks.length) { this.app.notify('Turn on animation for a value first (its check box), or select a row with animated values.', 'warn'); return; }
    const at = this.at(e);
    this.edit('Add keyframe', (ev) => tracks.reduce((x, t) => { const keys = t.get(x); return keys ? t.set(x, t.addAt(keys, at)) : x; }, ev), true);
    this.select(tracks.map((t) => [t, at] as [KeyTrack, Ticks]));
  }

  deleteSelected(): void {
    const e = this.event();
    if (!e) return;
    const sel = this.targets(e);
    if (!this.selectedCount()) {
      // Without a selection: only a key exactly at the cursor.
      const at = this.at(e);
      for (const [id, times] of [...sel]) if (![...times].every((t) => t === at)) sel.delete(id);
    }
    if (!sel.size) return;
    let refused = false;
    const n = [...sel.values()].reduce((a, s) => a + s.size, 0);
    this.edit(n > 1 ? 'Delete keyframes' : 'Delete keyframe', (ev) => this.apply(ev, sel, (keys, times, track) => {
      if (keys.length - times.size < track.minKeys) { refused = true; return removeKeys(keys, new Set([...times].slice(0, Math.max(0, keys.length - track.minKeys)))); }
      return removeKeys(keys, times);
    }), true);
    if (refused) this.app.notify('A value keeps at least one keyframe; turn its animation off to remove the last one.', 'info');
    this.selected = new Map();
    this.sync();
  }

  private setInterp(interp: Interp): void {
    const e = this.event();
    if (!e) return;
    const sel = this.targets(e);
    if (!sel.size) return;
    this.edit(`${INTERP_LABELS[interp]} interpolation`, (ev) => this.apply(ev, sel, (keys, times) => setInterp(keys, times, interp)), true);
  }

  private jump(dir: 1 | -1): void {
    const e = this.event();
    if (!e) return;
    const at = this.at(e);
    const tracks = this.focusTracks().length ? this.focusTracks() : this.allTracks();
    const times = tracks.flatMap((tr) => this.keysOf(tr, e).map((k) => k.time)).filter((t) => this.inEvent(e, t) && (dir > 0 ? t > at : t < at));
    if (!times.length) return;
    const t = dir > 0 ? Math.min(...times) : Math.max(...times);
    this.select(tracks.filter((tr) => this.keysOf(tr, e).some((k) => k.time === t)).map((tr) => [tr, t] as [KeyTrack, Ticks]));
    this.setCursor(e.start + t - e.offset);
    this.reveal(e, t - e.offset);
  }

  private reveal(e: VideoEvent, local: Ticks): void {
    this.clampView(e);
    if (local < this.v0 || local > this.v0 + this.span) { this.v0 = local - this.span / 2; this.clampView(e); this.requestDraw(); }
  }

  /** The common shift (whole frames toward `delta`) that moves every track's selected keys without collisions or leaving the event. */
  private clampShift(e0: VideoEvent, sel: Sel, delta: Ticks): Ticks {
    const ft = this.frame();
    const lo = e0.offset;
    const hi = e0.offset + e0.length - ft;
    let d = delta;
    for (let pass = 0; pass < 8; pass++) {
      let changed = false;
      for (const [id, times] of sel) {
        const keys = this.trackById(id)?.get(e0);
        if (!keys) continue;
        const c = clampKeyShift(keys, times, d, ft, lo, hi);
        if (c !== d) { d = c; changed = true; }
      }
      if (!changed) break;
    }
    return d;
  }

  /** Moves the selected keys (all at one time) to `local` ticks from the event start, refusing collisions. */
  private moveSelectedTo(local: Ticks, final: boolean): void {
    const e = this.event();
    if (!e) return;
    const times = new Set([...this.selected.values()].flatMap((s) => [...s]));
    if (times.size !== 1) return;
    const from = [...times][0];
    const ft = this.frame();
    const to = e.offset + Math.min(e.length - ft, Math.max(0, snapToFrame(local, this.app.project.settings.rate)));
    const sel = new Map([...this.selected].filter(([, s]) => s.size));
    const clash = [...sel.keys()].some((id) => to !== from && this.trackById(id)?.get(e)?.some((k) => k.time === to));
    if (clash) {
      if (final) this.app.notify(`A keyframe already exists at ${formatTimecode(to - e.offset, this.app.project.settings.rate)}; move or delete it first.`, 'warn');
      this.sync();
      return;
    }
    this.edit('Move keyframe', (ev) => this.apply(ev, sel, (keys, ts) => shiftKeys(keys, ts, to - from)), final);
    if (final) {
      this.selected = new Map([...sel].map(([id]) => [id, new Set([to])]));
      this.setCursor(e.start + to - e.offset);
    }
  }

  copy(): void {
    const e = this.event();
    if (!e) return;
    const sel = this.targets(e);
    const entries: { kind: string; keys: KeyBase[] }[] = [];
    let base = Infinity;
    for (const [id, times] of sel) {
      const track = this.trackById(id);
      const keys = track?.get(e)?.filter((k) => times.has(k.time)) ?? [];
      if (!track || !keys.length) continue;
      base = Math.min(base, keys[0].time);
      entries.push({ kind: track.kind, keys: structuredClone(keys) as KeyBase[] });
    }
    if (!entries.length) return;
    clipboard = entries.map((x) => ({ kind: x.kind, keys: x.keys.map((k) => ({ ...k, time: k.time - base })) }));
    const n = entries.reduce((a, x) => a + x.keys.length, 0);
    this.app.notify(`Copied ${n} keyframe${n === 1 ? '' : 's'}.`);
  }

  /**
   * Pastes copied keys with the first at the cursor into the animated tracks
   * of the focused row that have the same kind. Keys never paste over
   * existing keys or past the event end: those cases are refused with a
   * message, and nothing changes.
   */
  paste(): void {
    const e = this.event();
    if (!e || !clipboard) return;
    const at = this.at(e);
    const pool = (this.focusTracks().length ? this.focusTracks() : this.allTracks()).filter((t) => t.get(e));
    const plan: [KeyTrack, KeyBase[]][] = [];
    for (const entry of clipboard) {
      const track = pool.find((t) => t.kind === entry.kind && !plan.some(([p]) => p === t));
      if (track) plan.push([track, entry.keys.map((k) => ({ ...structuredClone(k), time: k.time + at }))]);
    }
    if (!plan.length) { this.app.notify('The copied keyframes belong to other values; select a row with the same animated values to paste.', 'warn'); return; }
    const end = e.offset + e.length;
    if (plan.some(([, keys]) => keys.some((k) => k.time >= end))) { this.app.notify('The copied keyframes do not fit between the cursor and the end of the event.', 'warn'); return; }
    const clash = plan.flatMap(([t, keys]) => keys.filter((k) => this.keysOf(t, e).some((x) => x.time === k.time)));
    if (clash.length) { this.app.notify(`Not pasted: ${clash.length === 1 ? 'a keyframe already exists' : `${clash.length} keyframes already exist`} at ${[...new Set(clash.map((k) => formatTimecode(k.time - e.offset, this.app.project.settings.rate)))].join(', ')}.`, 'warn'); return; }
    const n = plan.reduce((a, [, k]) => a + k.length, 0);
    this.edit(n > 1 ? 'Paste keyframes' : 'Paste keyframe', (ev) => plan.reduce((x, [t, keys]) => { const cur = t.get(x); return cur ? t.set(x, [...cur, ...keys].sort((a, b) => a.time - b.time)) : x; }, ev), true);
    this.select(plan.flatMap(([t, keys]) => keys.map((k) => [t, k.time] as [KeyTrack, Ticks])));
  }

  duplicate(): void {
    this.copy();
    this.paste();
  }

  // Refresh and drawing

  /** Refreshes the toolbar, the row values and the drawing from the project, in place. */
  sync(): void {
    const e = this.event();
    if (!e) return;
    for (const [id, times] of [...this.selected]) {
      const keys = this.trackById(id)?.get(e);
      for (const t of [...times]) if (!keys?.some((k) => k.time === t)) times.delete(t);
      if (!times.size) this.selected.delete(id);
    }
    if (this.fitted || !this.span) this.fit();
    this.clampView(e);
    const times = new Set([...this.selected.values()].flatMap((s) => [...s]));
    const one = times.size === 1 ? [...times][0] : null;
    if (one !== null) this.timeField.set((one - e.offset) / this.frame());
    else this.timeField.setMixed(times.size ? `${this.selectedCount()} keys` : 'no key selected');
    this.timeField.setDisabled(one === null);
    const targets = this.targets(e);
    const interps = new Set<Interp>();
    for (const [id, ts] of targets) for (const k of this.trackById(id)?.get(e) ?? []) if (ts.has(k.time)) interps.add(k.interp);
    this.interp.disabled = !targets.size;
    if (interps.size === 1) this.interp.value = [...interps][0];
    else this.interp.selectedIndex = -1;
    const at = this.at(e);
    this.deleteBtn.disabled = !this.selectedCount() && !this.focusTracks().some((t) => this.keysOf(t, e).some((k) => k.time === at));
    const tc = formatTimecode(this.time() - e.start, this.app.project.settings.rate);
    // (How many are selected is in the time field: a longer line here wrapped the tools and moved the rows under the finger.)
    this.status.textContent = `${prefs.sync ? '' : 'Own cursor · '}${tc}`;
    this.syncCheck.set(prefs.sync);
    for (const v of this.visible) {
      const r = this.labelRows.get(v.row.id);
      r?.control?.update(e, at);
      if (r?.animate && v.row.animate) r.animate.set(v.row.animate.get(e));
    }
    this.requestDraw();
  }

  private requestDraw(): void {
    if (this.drawQueued || this.destroyed) return;
    this.drawQueued = true;
    requestAnimationFrame(() => { this.drawQueued = false; this.draw(); });
  }

  private draw(): void {
    const e = this.event();
    const c = this.canvas;
    const w = c.clientWidth;
    const hgt = c.clientHeight;
    if (!e || !w || !hgt || !c.isConnected) return;
    this.clampView(e);
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(hgt * dpr)) {
      c.width = Math.round(w * dpr);
      c.height = Math.round(hgt * dpr);
    }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = theme.s.input;
    g.fillRect(0, 0, w, hgt);
    const ft = nominalFrameTicks(this.app.project.settings.rate);
    const pxPerFrame = (ft / this.span) * w;
    const scrollY = this.labels.scrollTop;
    g.save();
    g.beginPath();
    g.rect(0, RULER, w, hgt - RULER - SCROLL);
    g.clip();
    // Frame cells when zoomed in far enough to tell frames apart.
    if (pxPerFrame >= 6) {
      g.fillStyle = theme.veil(0.035);
      for (let f = Math.floor(this.v0 / ft); f * ft < this.v0 + this.span; f += 2) g.fillRect(this.xOf(f * ft), RULER, pxPerFrame, hgt);
    }
    const at = this.at(e);
    for (const v of this.visible) {
      const y = RULER + v.y - scrollY;
      if (y > hgt || y + v.h < RULER) continue;
      g.fillStyle = v.depth === 0 ? theme.s.panel : v.row.id === this.focusRow ? theme.s.focusRow : theme.s.input;
      g.fillRect(0, y, w, v.h);
      g.fillStyle = theme.s.rule;
      g.fillRect(0, y + v.h - 1, w, 1);
      if (v.row.curve) this.drawCurve(e, v, y);
      if (v.tracks.length && (v.row.track || !v.row.curve)) this.drawKeys(e, v, y, at);
      else if (v.row.curve && v.parent?.tracks.length) this.drawDots(e, v, y);
    }
    g.restore();
    this.drawRuler(w);
    if (this.gesture?.kind === 'band') {
      const b = this.gesture;
      g.fillStyle = theme.tint(0.12);
      g.strokeStyle = theme.ink;
      g.lineWidth = 1;
      g.fillRect(Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0));
      g.strokeRect(Math.min(b.x0, b.x1) + 0.5, Math.min(b.y0, b.y1) + 0.5, Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0));
    }
    // Cursor
    const cx = this.cursorX(e);
    if (cx !== null) {
      g.fillStyle = prefs.sync ? theme.s.text : theme.s.warn;
      g.fillRect(Math.round(cx), RULER - 6, 1, hgt - SCROLL - RULER + 6);
    }
    // Scroll bar: the visible part of the event.
    g.fillStyle = theme.s.bg;
    g.fillRect(0, hgt - SCROLL, w, SCROLL);
    g.fillStyle = this.span < e.length ? theme.s.scrollHover : theme.s.thumbOff;
    g.fillRect((this.v0 / e.length) * w, hgt - SCROLL + 2, Math.max(8, (this.span / e.length) * w), SCROLL - 4);
  }

  /** Markers of a row's keys and the segments between them, tinted by interpolation. */
  private drawKeys(e: VideoEvent, v: Visible, y: number, at: Ticks): void {
    const g = this.g;
    const w = this.canvas.clientWidth;
    const mid = y + Math.min(v.h, rowGroup()) / 2;
    if (v.tracks.length === 1) {
      const keys = this.keysOf(v.tracks[0], e);
      for (let i = 0; i + 1 < keys.length; i++) {
        const x0 = this.xOf(keys[i].time - e.offset);
        const x1 = this.xOf(keys[i + 1].time - e.offset);
        if (x1 < 0 || x0 > w) continue;
        g.fillStyle = keys[i].interp === 'hold' ? theme.warnTint(0.2) : theme.tint(0.16);
        g.fillRect(Math.max(0, x0), mid - 2, Math.min(w, x1) - Math.max(0, x0), 4);
      }
    }
    for (const [time, tracks] of this.markers(v, e)) {
      const x = this.xOf(time - e.offset);
      if (x < -KEY_PX || x > w + KEY_PX) continue;
      const hold = tracks.every((t) => this.keysOf(t, e).find((k) => k.time === time)?.interp === 'hold');
      const sel = tracks.some((t) => this.isSelected(t, time));
      const all = tracks.length === v.tracks.length;
      g.beginPath();
      if (hold) g.rect(x - KEY_PX + 1, mid - KEY_PX + 1, 2 * KEY_PX - 2, 2 * KEY_PX - 2);
      else { g.moveTo(x, mid - KEY_PX); g.lineTo(x + KEY_PX, mid); g.lineTo(x, mid + KEY_PX); g.lineTo(x - KEY_PX, mid); g.closePath(); }
      g.fillStyle = sel ? theme.s.text : hold ? theme.s.warn : all ? theme.ink : theme.muted;
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = time === at ? theme.s.text : theme.s.knobLine;
      g.stroke();
    }
  }

  /** Small dots where the parent's keys are, on a part's curve row. */
  private drawDots(e: VideoEvent, v: Visible, y: number): void {
    const g = this.g;
    const curve = v.row.curve!;
    const yOf = this.curveScale(v, y);
    for (const [time, tracks] of this.markers(v.parent!, e)) {
      const x = this.xOf(time - e.offset);
      if (x < -4 || x > this.canvas.clientWidth + 4) continue;
      g.fillStyle = tracks.some((t) => this.isSelected(t, time)) ? theme.s.text : theme.ink;
      g.fillRect(x - 2.5, yOf(curve.at(e, time)) - 2.5, 5, 5);
    }
  }

  private scaleCache = new Map<string, { lo: number; hi: number }>();

  /** The row's vertical scale: the parameter's range while the curve stays in it, else the curve's own range. */
  private curveScale(v: Visible, y: number, samples?: number[]): (value: number) => number {
    const curve = v.row.curve!;
    let lo: number;
    let hi: number;
    if (samples) {
      const smin = Math.min(...samples);
      const smax = Math.max(...samples);
      const ranged = curve.min !== undefined && curve.max !== undefined && Number.isFinite(curve.min) && Number.isFinite(curve.max) && smin >= curve.min && smax <= curve.max && curve.max - curve.min <= 1e4;
      [lo, hi] = ranged ? [curve.min!, curve.max!] : [smin, smax];
      if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
      this.scaleCache.set(v.row.id, { lo, hi });
    } else {
      ({ lo, hi } = this.scaleCache.get(v.row.id) ?? { lo: 0, hi: 1 });
    }
    const top = y + 4;
    const bottom = y + v.h - 5;
    return (value: number) => bottom - ((value - lo) / (hi - lo)) * (bottom - top);
  }

  /**
   * The value over the visible time, sampled from the evaluator at every
   * pixel and on both sides of each key, so holds draw as true steps.
   */
  private drawCurve(e: VideoEvent, v: Visible, y: number): void {
    const g = this.g;
    const w = this.canvas.clientWidth;
    const curve = v.row.curve!;
    const samples: [number, number][] = [];
    for (let x = 0; x <= w; x += 1) samples.push([x, curve.at(e, e.offset + Math.round(this.localAt(x)))]);
    const keyTracks = v.row.track ? [v.row.track] : v.parent?.tracks ?? [];
    for (const t of keyTracks) {
      for (const k of this.keysOf(t, e)) {
        const x = this.xOf(k.time - e.offset);
        if (x < 0 || x > w) continue;
        samples.push([x - 1e-3, curve.at(e, k.time - 1)], [x, curve.at(e, k.time)]);
      }
    }
    samples.sort((a, b) => a[0] - b[0]);
    const yOf = this.curveScale(v, y, samples.map((s) => s[1]));
    const animated = keyTracks.some((t) => t.get(e));
    g.strokeStyle = animated ? theme.strong : `rgba(${theme.strongRgb}, 0.35)`;
    g.lineWidth = 1.5;
    g.beginPath();
    samples.forEach(([x, val], i) => (i ? g.lineTo(x, yOf(val)) : g.moveTo(x, yOf(val))));
    g.stroke();
    if (curve.discrete) return;
    const { lo, hi } = this.scaleCache.get(v.row.id)!;
    const s = curve.scale ?? 1;
    const label = (val: number) => `${(val * s).toFixed(curve.digits ?? 2)}${curve.unit ? ` ${curve.unit}` : ''}`;
    g.font = '9px ui-monospace, Consolas, monospace';
    g.fillStyle = theme.s.faint;
    g.fillText(label(hi), 3, y + 11);
    g.fillText(label(lo), 3, y + v.h - 4);
  }

  private drawRuler(w: number): void {
    const g = this.g;
    const rate = this.app.project.settings.rate;
    const ft = nominalFrameTicks(rate);
    g.fillStyle = theme.s.panel;
    g.fillRect(0, 0, w, RULER);
    g.fillStyle = theme.s.line;
    g.fillRect(0, RULER - 1, w, 1);
    const pxPerFrame = (ft / this.span) * w;
    const steps = [1, 2, 5, 10, 15, 30, 60, 150, 300, 600, 1800, 3600, 18000];
    const fps = Math.round(rate.num / rate.den);
    const major = steps.map((s) => (s >= 15 ? Math.max(1, Math.round((s / 30) * fps)) : s)).find((s) => s * pxPerFrame >= 70) ?? 36000;
    const minor = major >= 5 ? major / 5 : 1;
    g.font = '10px ui-monospace, Consolas, monospace';
    g.fillStyle = theme.s.dim;
    const f0 = Math.floor(this.v0 / ft / minor) * minor;
    for (let f = f0; ; f += minor) {
      const x = this.xOf(framesToTicks(f, rate));
      if (x > w) break;
      if (x < 0) continue;
      const isMajor = Math.round(f) % major === 0;
      g.fillRect(Math.round(x), isMajor ? RULER - 9 : RULER - 4, 1, isMajor ? 8 : 3);
      if (isMajor && x < w - 40) g.fillText(formatTimecode(frameStart(Math.round(f), rate), rate), x + 3, 10);
    }
  }

  // Interaction

  private local(ev: { clientX: number; clientY: number }): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [ev.clientX - r.left, ev.clientY - r.top];
  }

  private attach(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (ev) => this.pointerDown(ev));
    c.addEventListener('pointermove', (ev) => this.pointerMove(ev));
    c.addEventListener('pointerup', (ev) => { if (this.gesture?.pointerId === ev.pointerId) this.cancelGesture(true); });
    c.addEventListener('pointercancel', (ev) => { if (this.gesture?.pointerId === ev.pointerId) this.cancelGesture(false); });
    c.addEventListener('lostpointercapture', (ev) => { if (this.gesture?.pointerId === ev.pointerId) this.cancelGesture(true); });
    c.addEventListener('dblclick', (ev) => {
      const e = this.event();
      if (!e) return;
      const [x, y] = this.local(ev);
      const row = this.rowAt(y);
      if (y >= RULER && row && !this.markerAt(e, x, y)) { this.setFocus(row.row.id); this.addAtCursor(); }
    });
    c.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const e = this.event();
      if (!e || this.gesture) return;
      const [x] = this.local(ev);
      if (ev.ctrlKey || ev.metaKey) { this.zoomBy(Math.exp(ev.deltaY * 0.0015), x); return; }
      const horizontal = ev.shiftKey ? ev.deltaY || ev.deltaX : ev.deltaX;
      if (horizontal) {
        this.clampView(e);
        this.v0 += (horizontal / Math.max(1, c.clientWidth)) * this.span;
        this.fitted = false;
        this.clampView(e);
        this.requestDraw();
      } else if (ev.deltaY) {
        this.labels.scrollTop += ev.deltaY;
      }
    }, { passive: false });
    c.addEventListener('contextmenu', (ev) => this.contextMenu(ev));
    enableFingers(c, {
      zoom: (k, [x]) => this.zoomBy(1 / k, x),
      pan: (dx, dy) => {
        const e = this.event();
        if (!e) return;
        this.v0 -= (dx / Math.max(1, c.clientWidth)) * this.span;
        this.fitted = false;
        this.clampView(e);
        this.labels.scrollTop -= dy;
        this.requestDraw();
      },
      cancel: () => { this.cancelGesture(false); },
    });
    c.addEventListener('keydown', (ev) => this.key(ev));
  }

  private pointerDown(ev: PointerEvent): void {
    if (this.gesture || ev.button !== 0) return;
    const e = this.event();
    if (!e) return;
    this.canvas.focus({ preventScroll: true });
    const [x, y] = this.local(ev);
    ev.preventDefault();
    if (y >= this.canvas.clientHeight - SCROLL) {
      this.gesture = { kind: 'scroll', pointerId: ev.pointerId, x0: x, v0: this.v0 };
      this.canvas.setPointerCapture(ev.pointerId);
      return;
    }
    const row = y >= RULER ? this.rowAt(y) : null;
    if (row) this.setFocus(row.row.id);
    const hit = this.markerAt(e, x, y);
    if (hit) {
      const entries = hit.tracks.map((t) => [t, hit.time] as [KeyTrack, Ticks]);
      const isSel = hit.tracks.every((t) => this.isSelected(t, hit.time));
      // With the Select button a selected one may be dragged too: it is only taken out when it was not.
      const unpick = isSel && this.held.has('select') ? entries : undefined;
      if (ev.shiftKey && this.selectedCount()) {
        const times = [...this.selected.values()].flatMap((s) => [...s]);
        const lo = Math.min(...times, hit.time);
        const hi = Math.max(...times, hit.time);
        this.select(hit.row.tracks.flatMap((t) => this.keysOf(t, e).filter((k) => k.time >= lo && k.time <= hi && this.inEvent(e, k.time)).map((k) => [t, k.time] as [KeyTrack, Ticks])));
      } else if (this.held.has('select', ev, 'ctrl') && !unpick) {
        if (isSel) { for (const [t, time] of entries) this.selected.get(t.id)?.delete(time); this.sync(); }
        else this.select(entries, true);
      } else if (!isSel) this.select(entries);
      if (!hit.tracks.every((t) => this.isSelected(t, hit.time)) || this.app.history.inTransaction) return;
      this.gesture = { kind: 'keys', pointerId: ev.pointerId, x0: x, sel: new Map([...this.selected].map(([id, s]) => [id, new Set(s)])), e0: e, delta: 0, moved: false, ...(unpick ? { unpick } : {}) };
      this.canvas.setPointerCapture(ev.pointerId);
      this.setCursor(e.start + hit.time - e.offset);
      return;
    }
    if (this.held.has('select') && y >= RULER) {
      this.gesture = { kind: 'band', pointerId: ev.pointerId, x0: x, y0: y, x1: x, y1: y, before: new Map([...this.selected].map(([id, s]) => [id, new Set(s)])) };
      this.canvas.setPointerCapture(ev.pointerId);
      return;
    }
    if (!(ev.ctrlKey || ev.metaKey || ev.shiftKey)) { this.selected = new Map(); this.sync(); }
    this.gesture = { kind: 'scrub', pointerId: ev.pointerId };
    this.canvas.setPointerCapture(ev.pointerId);
    this.setCursor(e.start + Math.round(this.localAt(x)));
  }

  private pointerMove(ev: PointerEvent): void {
    const gs = this.gesture;
    const e = this.event();
    const [x, y] = this.local(ev);
    if (!gs) {
      if (e) this.canvas.style.cursor = this.markerAt(e, x, y) ? 'ew-resize' : y >= this.canvas.clientHeight - SCROLL ? 'grab' : 'default';
      return;
    }
    if (gs.pointerId !== ev.pointerId || !e) return;
    if (gs.kind === 'band') {
      gs.x1 = x;
      gs.y1 = y;
      const [lo, hi] = [Math.min(gs.x0, x), Math.max(gs.x0, x)];
      const [top, bottom] = [Math.min(gs.y0, y) - RULER + this.labels.scrollTop, Math.max(gs.y0, y) - RULER + this.labels.scrollTop];
      this.selected = new Map([...gs.before].map(([id, s]) => [id, new Set(s)]));
      this.select(this.visible.filter((v) => v.y + v.h > top && v.y < bottom).flatMap((v) => v.tracks.flatMap((t) => this.keysOf(t, e).filter((k) => { const kx = this.xOf(k.time - e.offset); return this.inEvent(e, k.time) && kx >= lo && kx <= hi; }).map((k) => [t, k.time] as [KeyTrack, Ticks]))), true);
      return;
    }
    if (gs.kind === 'scrub') { this.setCursor(e.start + Math.round(this.localAt(x))); return; }
    if (gs.kind === 'scroll') {
      this.v0 = gs.v0 + ((x - gs.x0) / Math.max(1, this.canvas.clientWidth)) * e.length;
      this.fitted = false;
      this.clampView(e);
      this.requestDraw();
      return;
    }
    const ft = this.frame();
    const raw = ((x - gs.x0) / Math.max(1, this.canvas.clientWidth)) * this.span;
    if (!gs.moved && Math.abs(x - gs.x0) < 3) return;
    gs.moved = true;
    const delta = this.clampShift(gs.e0, gs.sel, Math.round(raw / ft) * ft);
    if (delta === gs.delta) return;
    gs.delta = delta;
    const sel = gs.sel;
    const n = [...sel.values()].reduce((a, s) => a + s.size, 0);
    this.edit(n > 1 ? 'Move keyframes' : 'Move keyframe', (ev0) => this.apply(ev0, sel, (keys, times) => shiftKeys(keys, times, delta)), false);
    this.selected = new Map([...sel].map(([id, s]) => [id, new Set([...s].map((t) => t + delta))]));
    const first = Math.min(...[...this.selected.values()].flatMap((s) => [...s]));
    this.setCursor(e.start + first - e.offset);
  }

  /** Ends the gesture in progress; with `commit` false a key drag is reverted. Returns whether one was running. */
  cancelGesture(commit = false): boolean {
    const gs = this.gesture;
    this.gesture = null;
    if (!gs) return false;
    if (this.canvas.hasPointerCapture(gs.pointerId)) this.canvas.releasePointerCapture(gs.pointerId);
    if (gs.kind === 'keys' && gs.unpick && !gs.moved && commit) for (const [t, time] of gs.unpick) this.selected.get(t.id)?.delete(time);
    if (gs.kind === 'band' && !commit) this.selected = gs.before;
    if (gs.kind === 'keys' && gs.moved) {
      const sel = gs.sel;
      const delta = gs.delta;
      const n = [...sel.values()].reduce((a, s) => a + s.size, 0);
      if (commit) this.edit(n > 1 ? 'Move keyframes' : 'Move keyframe', (ev) => this.apply(ev, sel, (keys, times) => shiftKeys(keys, times, delta)), true);
      else { this.cancelEdit(); this.selected = new Map([...sel].map(([id, s]) => [id, new Set(s)])); }
    }
    this.sync();
    return true;
  }

  private contextMenu(ev: MouseEvent): void {
    ev.preventDefault();
    const e = this.event();
    if (!e) return;
    const [x, y] = this.local(ev);
    const row = this.rowAt(y);
    if (row) this.setFocus(row.row.id);
    const hit = this.markerAt(e, x, y);
    if (hit && !hit.tracks.every((t) => this.isSelected(t, hit.time))) this.select(hit.tracks.map((t) => [t, hit.time] as [KeyTrack, Ticks]));
    const targets = this.targets(e);
    const interps = new Set<Interp>();
    for (const [id, ts] of targets) for (const k of this.trackById(id)?.get(e) ?? []) if (ts.has(k.time)) interps.add(k.interp);
    const items: (MenuItem | null)[] = [
      ...INTERPS.map((i) => ({ label: INTERP_LABELS[i], checked: interps.size === 1 && interps.has(i), disabled: !targets.size, run: () => this.setInterp(i) })),
      null,
      { label: 'Add Keyframe at Cursor', key: 'Ins', run: () => this.addAtCursor(), disabled: !this.focusTracks().some((t) => t.get(e)) },
      { label: 'Copy', key: 'Ctrl+C', run: () => this.copy(), disabled: !targets.size },
      { label: 'Paste at Cursor', key: 'Ctrl+V', run: () => this.paste(), disabled: !clipboard },
      { label: 'Duplicate at Cursor', key: 'Ctrl+D', run: () => this.duplicate(), disabled: !targets.size },
      { label: 'Delete', key: 'Del', run: () => this.deleteSelected(), disabled: !targets.size },
      null,
      { label: 'Select All Keyframes in Row', key: 'Ctrl+A', run: () => this.selectAllInFocus() },
    ];
    showMenu(ev.clientX, ev.clientY, items, this.canvas);
  }

  private selectAllInFocus(): void {
    const e = this.event();
    if (!e) return;
    this.select(this.focusTracks().flatMap((t) => this.keysOf(t, e).filter((k) => this.inEvent(e, k.time)).map((k) => [t, k.time] as [KeyTrack, Ticks])));
  }

  private key(ev: KeyboardEvent): void {
    const e = this.event();
    if (!e) return;
    const ctrl = ev.ctrlKey || ev.metaKey;
    const run = (fn: () => void) => { ev.preventDefault(); ev.stopPropagation(); fn(); };
    const k = ev.key.toLowerCase();
    if (ev.key === 'Escape' && this.gesture) run(() => this.cancelGesture(false));
    else if (ev.key === 'Delete' || ev.key === 'Backspace') run(() => this.deleteSelected());
    else if (ev.key === 'Insert') run(() => this.addAtCursor());
    else if (ctrl && k === 'c') run(() => this.copy());
    else if (ctrl && k === 'v') run(() => this.paste());
    else if (ctrl && k === 'd') run(() => this.duplicate());
    else if (ctrl && k === 'a') run(() => this.selectAllInFocus());
    else if (ev.key === 'ArrowLeft') run(() => this.setCursor(this.stepFrames(-(ev.shiftKey ? 10 : 1))));
    else if (ev.key === 'ArrowRight') run(() => this.setCursor(this.stepFrames(ev.shiftKey ? 10 : 1)));
    else if (ev.key === 'ArrowUp' || ev.key === 'ArrowDown') run(() => this.moveFocus(ev.key === 'ArrowUp' ? -1 : 1));
    else if (ev.key === 'PageUp') run(() => this.jump(-1));
    else if (ev.key === 'PageDown') run(() => this.jump(1));
    else if (ev.key === 'Home') run(() => this.setCursor(e.start));
    else if (ev.key === 'End') run(() => this.setCursor(eventEnd(e) - 1));
  }

  /** Moves the row focus with the keyboard. */
  private moveFocus(dir: -1 | 1): void {
    const i = this.visible.findIndex((v) => v.row.id === this.focusRow);
    const next = this.visible[Math.max(0, Math.min(this.visible.length - 1, i + dir))];
    if (!next) return;
    this.setFocus(next.row.id);
    const top = next.y;
    if (top < this.labels.scrollTop) this.labels.scrollTop = top;
    else if (top + next.h > this.labels.scrollTop + this.labels.clientHeight - SCROLL) this.labels.scrollTop = top + next.h - this.labels.clientHeight + SCROLL;
  }
}
