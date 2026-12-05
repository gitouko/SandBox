/**
 * The keyframe controller shared by Pan/Crop and animated effects: a time
 * ruler, the keyframe lane and the curve of one chosen value, over a view of
 * the event's time that scrolls and zooms independently of everything else.
 *
 * The view (zoom, scroll) is view state only. Keys are edited through the
 * owning editor's `edit` (one history transaction per gesture, recomputed
 * from the keys as they were when it began); a drag is one undo step, Esc or
 * a canceled pointer reverts it and a lost pointer capture keeps it. The
 * curve is drawn by sampling the same evaluator the renderer uses, so what is
 * drawn is what renders.
 *
 * The cursor normally is the timeline cursor. With "Sync cursor" off, the
 * controller keeps its own cursor inside the event, so keys can be edited at
 * one time while the timeline stays at another (as in VEGAS).
 */

import type { App } from '../app.ts';
import type { VideoEvent } from '../core/model.ts';
import { animTime, eventEnd } from '../core/model.ts';
import { INTERPS, INTERP_LABELS, clampKeyShift, keyBefore, removeKeys, setInterp, shiftKeys, type Interp, type KeyBase } from '../core/anim.ts';
import { formatTimecode, frameTicks, parseTimecode, snapToFrame, type Ticks } from '../core/time.ts';
import { store } from '../persist/store.ts';
import { checkControl, h, icon, iconButton, numberControl, type NumberControl } from './dom.ts';
import { showMenu, type MenuItem } from './menu.ts';

/** One value the curve view can show. */
export interface Curve {
  label: string;
  unit: string;
  digits: number;
  /** The value at animation time `t` from the authoritative evaluator (at a key's time: the key's value). */
  at: (e: VideoEvent, t: Ticks) => number;
}

export interface KeyChannel<K extends KeyBase> {
  /** What copied keys are compatible with ("pan", or the effect kind). */
  kind: string;
  /** The keys of `e`, or null when the event is not animated. */
  keys(e: VideoEvent): K[] | null;
  /** Changes the keys inside the owner's transaction; `fn` gets the keys from when it began. */
  edit(label: string, fn: (keys: K[], e: VideoEvent) => K[], final: boolean): void;
  /** Reverts the transaction in progress. */
  cancel(): void;
  /** Adds a key at animation time `at` holding the current value, without changing the motion. */
  addAt(keys: K[], at: Ticks): K[];
  curves: Curve[];
  /** Keys always stay at least one; a single Pan/Crop key is a static transform. */
  minKeys: number;
}

const RULER = 18;
const LANE = 24;
const SCROLL = 8;
const KEY_PX = 5;

interface Prefs { sync: boolean; curve: boolean }
let prefs: Prefs = { sync: true, curve: true };
void store.loadPref<Partial<Prefs>>('keyframes').then((p) => { if (p) prefs = { ...prefs, ...p }; }).catch(() => {});

/** Copied keys: times relative to the first, and what they came from. */
let clipboard: { kind: string; keys: KeyBase[] } | null = null;

type Gesture =
  | { kind: 'keys'; pointerId: number; x0: number; times: Set<Ticks>; keys0: KeyBase[]; delta: Ticks; moved: boolean }
  | { kind: 'scrub'; pointerId: number }
  | { kind: 'scroll'; pointerId: number; x0: number; v0: number };

export class KeyframeController<K extends KeyBase> {
  readonly el: HTMLElement;
  private readonly app: App;
  private readonly channel: KeyChannel<K>;
  private readonly event: () => VideoEvent | null;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private timeField: NumberControl;
  private interp: HTMLSelectElement;
  private curveSelect: HTMLSelectElement;
  private curveIndex = 0;
  private syncCheck: { el: HTMLElement; set(v: boolean): void };
  private curveCheck: { el: HTMLElement; set(v: boolean): void };
  private status: HTMLElement;
  private deleteBtn: HTMLButtonElement;
  /** Visible event-local time range [v0, v0 + span), in ticks from the event start. */
  private v0 = 0;
  private span = 0;
  private fitted = true;
  private selected = new Set<Ticks>();
  private gesture: Gesture | null = null;
  /** Timeline time of the controller's own cursor while sync is off. */
  private localTime: Ticks | null = null;
  private drawQueued = false;
  private destroyed = false;
  private resize: ResizeObserver;
  /** Asks the owner to refresh (the cursor moved without the timeline moving). */
  onCursor: (() => void) | null = null;

  constructor(app: App, channel: KeyChannel<K>, event: () => VideoEvent | null, title: string) {
    this.app = app;
    this.channel = channel;
    this.event = event;
    this.canvas = h('canvas', { class: 'key-canvas', tabindex: '0', 'aria-label': `${title} keyframes: click to move the cursor, drag keyframes to retime them, wheel to scroll, Ctrl+wheel to zoom` });
    this.g = this.canvas.getContext('2d')!;
    const rate = () => app.project.settings.rate;
    this.timeField = numberControl('Key time', 0, {
      step: 1, digits: 0, integer: true,
      format: (v) => formatTimecode(v * frameTicks(rate()), rate()),
      parse: (t) => { const v = parseTimecode(t, rate()); return v === null ? null : v / frameTicks(rate()); },
      title: 'Time of the selected keyframe from the start of the event (timecode, or seconds); drag to move it frame by frame',
      onInput: (frames, final) => this.moveSelectedTo(frames * frameTicks(rate()), final),
      onCancel: () => this.channel.cancel(),
    });
    this.interp = h('select', { 'aria-label': 'Interpolation of the selected keyframes', title: 'How values travel from the selected keyframes to the next ones' },
      ...INTERPS.map((i) => h('option', { value: i }, INTERP_LABELS[i])));
    this.interp.addEventListener('change', () => this.setInterp(this.interp.value as Interp));
    this.curveSelect = h('select', { 'aria-label': 'Value shown in the curve' }, ...channel.curves.map((c, i) => h('option', { value: String(i) }, c.unit ? `${c.label} (${c.unit})` : c.label)));
    this.curveSelect.addEventListener('change', () => { this.curveIndex = Number(this.curveSelect.value); this.requestDraw(); });
    this.syncCheck = checkControl('Sync cursor', prefs.sync, (v) => this.setSync(v), 'Keyframe cursor follows the timeline cursor; off: edit at a separate cursor');
    this.curveCheck = checkControl('Curve', prefs.curve, (v) => { prefs = { ...prefs, curve: v }; this.savePrefs(); this.curveSelect.disabled = !v; this.requestDraw(); }, 'Show how the selected value changes over time');
    this.status = h('span', { class: 'hint key-status' });
    this.deleteBtn = h('button', { type: 'button', title: 'Delete the selected keyframes (Del)', onclick: () => this.deleteSelected() }, 'Delete');
    const tools = h('div', { class: 'key-tools' },
      h('span', { class: 'section-label' }, 'Keyframes'),
      iconButton('prev', 'Previous keyframe (Page Up)', () => this.jump(-1)),
      h('button', { type: 'button', title: 'Add a keyframe at the cursor holding the current values (Ins)', onclick: () => this.addAtCursor() }, icon('key', 12), 'Add'),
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
      this.curveCheck.el,
      this.curveSelect,
    );
    this.el = h('div', { class: 'keyframes' }, tools, this.canvas);
    this.curveSelect.disabled = !prefs.curve;
    this.attach();
    this.resize = new ResizeObserver(() => this.requestDraw());
    this.resize.observe(this.canvas);
  }

  get busy(): boolean {
    return this.gesture?.kind === 'keys';
  }

  destroy(): void {
    this.cancelGesture(true);
    this.destroyed = true;
    this.resize.disconnect();
  }

  private savePrefs(): void {
    void store.savePref('keyframes', prefs).catch(() => {});
  }

  // Cursor

  /** Timeline time of the keyframe cursor. */
  time(): Ticks {
    return prefs.sync || this.localTime === null ? this.app.time : this.localTime;
  }

  /** The event's last frame on the timeline's frame grid (its start if it is shorter than a frame). */
  private lastFrame(e: VideoEvent): Ticks {
    const ft = this.frame();
    return Math.max(e.start, Math.floor((eventEnd(e) - 1) / ft) * ft);
  }

  /** Animation time edited at the cursor, clamped into the event's frames: keys always land on a rendered frame. */
  at(e: VideoEvent): Ticks {
    return animTime(e, Math.min(this.lastFrame(e), Math.max(e.start, this.time())));
  }

  private setCursor(t: Ticks): void {
    const e = this.event();
    if (!e) return;
    const ft = this.frame();
    const clamped = Math.min(this.lastFrame(e), Math.max(e.start, t));
    const snapped = Math.max(e.start, e.start + Math.floor((clamped - e.start) / ft) * ft);
    if (prefs.sync) this.app.seek(snapped);
    else { this.localTime = snapped; this.onCursor?.(); }
    this.requestDraw();
  }

  private setSync(v: boolean): void {
    prefs = { ...prefs, sync: v };
    this.savePrefs();
    if (v && this.localTime !== null) this.app.seek(this.localTime);
    this.localTime = v ? null : this.app.time;
    this.onCursor?.();
    this.requestDraw();
  }

  // View

  private frame(): Ticks {
    return frameTicks(this.app.project.settings.rate);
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

  private keys(e: VideoEvent): K[] {
    return this.channel.keys(e) ?? [];
  }

  /** Keys inside the event (the others are kept as context for trims and splits but not shown). */
  private visibleKeys(e: VideoEvent): K[] {
    return this.keys(e).filter((k) => k.time >= e.offset && k.time <= e.offset + e.length);
  }

  private keyAt(e: VideoEvent, x: number, y: number): K | null {
    if (y < RULER || y > RULER + LANE + this.graphHeight()) return null;
    let best: K | null = null;
    let bestD = KEY_PX + 3;
    for (const k of this.visibleKeys(e)) {
      const d = Math.abs(this.xOf(k.time - e.offset) - x);
      if (d <= bestD) { bestD = d; best = k; }
    }
    return best;
  }

  private select(times: Iterable<Ticks>, additive = false): void {
    if (!additive) this.selected = new Set();
    for (const t of times) this.selected.add(t);
    this.sync();
  }

  /** Selected keys that exist; with none selected, the key at the cursor. */
  private targetTimes(e: VideoEvent): Set<Ticks> {
    const keys = this.keys(e);
    const sel = new Set([...this.selected].filter((t) => keys.some((k) => k.time === t)));
    if (sel.size) return sel;
    const at = this.at(e);
    const i = keyBefore(keys, at);
    return i >= 0 ? new Set([keys[i].time]) : new Set();
  }

  addAtCursor(): void {
    const e = this.event();
    if (!e || !this.channel.keys(e)) return;
    const at = this.at(e);
    this.channel.edit('Add keyframe', (keys) => this.channel.addAt(keys, at), true);
    this.select([at]);
  }

  deleteSelected(): void {
    const e = this.event();
    if (!e) return;
    const keys = this.keys(e);
    const times = new Set([...this.selected].filter((t) => keys.some((k) => k.time === t)));
    if (!times.size) { const at = this.at(e); if (keys.some((k) => k.time === at)) times.add(at); }
    if (!times.size || keys.length <= this.channel.minKeys) return;
    this.channel.edit(times.size > 1 ? 'Delete keyframes' : 'Delete keyframe', (ks) => removeKeys(ks, times), true);
    this.selected = new Set();
  }

  private setInterp(interp: Interp): void {
    const e = this.event();
    if (!e) return;
    const times = this.targetTimes(e);
    if (!times.size) return;
    this.channel.edit(`${INTERP_LABELS[interp]} interpolation`, (ks) => setInterp(ks, times, interp), true);
  }

  private jump(dir: 1 | -1): void {
    const e = this.event();
    if (!e) return;
    const at = this.at(e);
    const times = this.visibleKeys(e).map((k) => k.time).filter((t) => (dir > 0 ? t > at : t < at));
    if (!times.length) return;
    const t = dir > 0 ? Math.min(...times) : Math.max(...times);
    this.select([t]);
    this.setCursor(e.start + t - e.offset);
    this.reveal(e, t - e.offset);
  }

  private reveal(e: VideoEvent, local: Ticks): void {
    this.clampView(e);
    if (local < this.v0 || local > this.v0 + this.span) { this.v0 = local - this.span / 2; this.clampView(e); this.requestDraw(); }
  }

  /** Moves the single selected key to `local` ticks from the event start, refusing collisions. */
  private moveSelectedTo(local: Ticks, final: boolean): void {
    const e = this.event();
    if (!e || this.selected.size !== 1) return;
    const from = [...this.selected][0];
    const keys = this.keys(e);
    if (!keys.some((k) => k.time === from)) return;
    const ft = this.frame();
    const to = e.offset + Math.min(e.length - ft, Math.max(0, snapToFrame(local, this.app.project.settings.rate)));
    if (to !== from && keys.some((k) => k.time === to)) {
      if (final) this.app.notify(`A keyframe already exists at ${formatTimecode(to - e.offset, this.app.project.settings.rate)}; move or delete it first.`, 'warn');
      this.sync();
      return;
    }
    this.channel.edit('Move keyframe', (ks) => shiftKeys(ks, new Set([from]), to - from), final);
    if (final) { this.selected = new Set([to]); this.setCursor(e.start + to - e.offset); }
  }

  copy(): void {
    const e = this.event();
    if (!e) return;
    const times = this.targetTimes(e);
    const keys = this.keys(e).filter((k) => times.has(k.time));
    if (!keys.length) return;
    const base = keys[0].time;
    clipboard = { kind: this.channel.kind, keys: structuredClone(keys).map((k) => ({ ...k, time: k.time - base })) };
    this.app.notify(`Copied ${keys.length} keyframe${keys.length === 1 ? '' : 's'}.`);
  }

  /**
   * Pastes copied keys with the first at the cursor. Keys only paste into the
   * same kind of value, inside the event, and never over existing keys:
   * those cases are refused with a message, and nothing changes.
   */
  paste(): void {
    const e = this.event();
    if (!e || !clipboard || !this.channel.keys(e)) return;
    if (clipboard.kind !== this.channel.kind) { this.app.notify('The copied keyframes belong to another kind of value and cannot be pasted here.', 'warn'); return; }
    const at = this.at(e);
    const add = clipboard.keys.map((k) => ({ ...structuredClone(k), time: k.time + at })) as unknown as K[];
    const end = e.offset + e.length;
    if (add.some((k) => k.time >= end)) { this.app.notify('The copied keyframes do not fit between the cursor and the end of the event.', 'warn'); return; }
    const existing = new Set(this.keys(e).map((k) => k.time));
    const clash = add.filter((k) => existing.has(k.time));
    if (clash.length) { this.app.notify(`Not pasted: ${clash.length === 1 ? 'a keyframe already exists' : `${clash.length} keyframes already exist`} at ${clash.map((k) => formatTimecode(k.time - e.offset, this.app.project.settings.rate)).join(', ')}.`, 'warn'); return; }
    this.channel.edit(add.length > 1 ? 'Paste keyframes' : 'Paste keyframe', (ks) => [...ks, ...add].sort((a, b) => a.time - b.time), true);
    this.select(add.map((k) => k.time));
  }

  duplicate(): void {
    this.copy();
    this.paste();
  }

  // Refresh and drawing

  /** Refreshes the toolbar and the drawing from the project, in place. */
  sync(): void {
    const e = this.event();
    if (!e) return;
    const keys = this.keys(e);
    for (const t of [...this.selected]) if (!keys.some((k) => k.time === t)) this.selected.delete(t);
    if (this.fitted || !this.span) this.fit();
    this.clampView(e);
    const animated = keys.length > Math.max(1, this.channel.minKeys) || (this.channel.minKeys === 0 && keys.length > 0);
    const one = this.selected.size === 1 ? [...this.selected][0] : null;
    if (one !== null) this.timeField.set((one - e.offset) / this.frame());
    else this.timeField.setMixed(this.selected.size ? `${this.selected.size} keys` : 'no key selected');
    this.timeField.setDisabled(one === null);
    const targets = this.targetTimes(e);
    const interps = new Set(keys.filter((k) => targets.has(k.time)).map((k) => k.interp));
    this.interp.disabled = !targets.size || !animated;
    if (interps.size === 1) this.interp.value = [...interps][0];
    else this.interp.selectedIndex = -1;
    this.deleteBtn.disabled = keys.length <= this.channel.minKeys || (!this.selected.size && !keys.some((k) => k.time === this.at(e)));
    const at = formatTimecode(this.time() - e.start, this.app.project.settings.rate);
    this.status.textContent = `${prefs.sync ? '' : 'Own cursor · '}${at}${this.selected.size > 1 ? ` · ${this.selected.size} selected` : ''}`;
    this.syncCheck.set(prefs.sync);
    this.curveCheck.set(prefs.curve);
    this.requestDraw();
  }

  private graphHeight(): number {
    const e = this.event();
    const animated = e ? this.keys(e).length > 1 : false;
    return prefs.curve && animated ? Math.max(40, this.canvas.clientHeight - RULER - LANE - SCROLL) : 0;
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
    g.fillStyle = '#1e2124';
    g.fillRect(0, 0, w, hgt);
    this.drawRuler(w);
    const keys = this.keys(e);
    const graphH = this.graphHeight();
    if (graphH) this.drawCurve(e, keys, RULER + LANE, w, graphH);
    // Lane
    const laneY = RULER;
    g.fillStyle = '#24272b';
    g.fillRect(0, laneY, w, LANE);
    g.fillStyle = '#383d44';
    g.fillRect(0, laneY + LANE - 1, w, 1);
    const at = this.at(e);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k.time < e.offset || k.time > e.offset + e.length) continue;
      const x = this.xOf(k.time - e.offset);
      if (x < -KEY_PX || x > w + KEY_PX) continue;
      // The segment to the next key, tinted by its interpolation.
      const next = keys[i + 1];
      if (next && keys.length > 1) {
        const x1 = Math.min(w, this.xOf(next.time - e.offset));
        g.fillStyle = k.interp === 'hold' ? 'rgba(217,173,102,0.18)' : 'rgba(118,157,220,0.14)';
        g.fillRect(x, laneY + LANE / 2 - 2, Math.max(0, x1 - x), 4);
      }
      const sel = this.selected.has(k.time);
      const y = laneY + LANE / 2;
      g.beginPath();
      if (k.interp === 'hold') g.rect(x - KEY_PX + 1, y - KEY_PX + 1, 2 * KEY_PX - 2, 2 * KEY_PX - 2);
      else { g.moveTo(x, y - KEY_PX); g.lineTo(x + KEY_PX, y); g.lineTo(x, y + KEY_PX); g.lineTo(x - KEY_PX, y); g.closePath(); }
      g.fillStyle = sel ? '#e5e7ea' : k.interp === 'hold' ? '#d9ad66' : '#769ddc';
      g.fill();
      g.lineWidth = 1;
      g.strokeStyle = k.time === at ? '#e5e7ea' : '#101214';
      g.stroke();
    }
    // Cursor
    const cx = this.cursorX(e);
    if (cx !== null) {
      g.fillStyle = prefs.sync ? '#e5e7ea' : '#d9ad66';
      g.fillRect(Math.round(cx), RULER - 6, 1, hgt - SCROLL - RULER + 6);
    }
    // Scroll bar: the visible part of the event.
    g.fillStyle = '#191b1e';
    g.fillRect(0, hgt - SCROLL, w, SCROLL);
    g.fillStyle = this.span < e.length ? '#4b525c' : '#2f343a';
    g.fillRect((this.v0 / e.length) * w, hgt - SCROLL + 2, Math.max(8, (this.span / e.length) * w), SCROLL - 4);
  }

  private drawRuler(w: number): void {
    const g = this.g;
    const rate = this.app.project.settings.rate;
    const ft = frameTicks(rate);
    g.fillStyle = '#24272b';
    g.fillRect(0, 0, w, RULER);
    g.fillStyle = '#383d44';
    g.fillRect(0, RULER - 1, w, 1);
    const pxPerFrame = (ft / this.span) * w;
    const steps = [1, 2, 5, 10, 15, 30, 60, 150, 300, 600, 1800, 3600, 18000];
    const fps = Math.round(rate.num / rate.den);
    const major = steps.map((s) => (s >= 15 ? Math.max(1, Math.round((s / 30) * fps)) : s)).find((s) => s * pxPerFrame >= 70) ?? 36000;
    const minor = major >= 5 ? major / 5 : 1;
    g.font = '10px ui-monospace, Consolas, monospace';
    g.fillStyle = '#9aa1ab';
    const f0 = Math.floor(this.v0 / ft / minor) * minor;
    for (let f = f0; ; f += minor) {
      const x = this.xOf(f * ft);
      if (x > w) break;
      if (x < 0) continue;
      const isMajor = Math.round(f) % major === 0;
      g.fillRect(Math.round(x), isMajor ? RULER - 9 : RULER - 4, 1, isMajor ? 8 : 3);
      if (isMajor && x < w - 40) g.fillText(formatTimecode(Math.round(f) * ft, rate), x + 3, 10);
    }
    // Frame cells when zoomed in far enough to tell frames apart.
    if (pxPerFrame >= 6) {
      g.fillStyle = 'rgba(229,231,234,0.04)';
      for (let f = Math.floor(this.v0 / ft); f * ft < this.v0 + this.span; f += 2) g.fillRect(this.xOf(f * ft), RULER, pxPerFrame, this.canvas.clientHeight - RULER - SCROLL);
    }
  }

  /**
   * The chosen value over the visible time, sampled from the evaluator at
   * every pixel and on both sides of each key, so holds draw as true steps.
   */
  private drawCurve(e: VideoEvent, keys: K[], y0: number, w: number, hgt: number): void {
    const curve = this.channel.curves[this.curveIndex] ?? this.channel.curves[0];
    if (!curve) return;
    const g = this.g;
    const samples: [number, number][] = [];
    for (let x = 0; x <= w; x++) samples.push([x, curve.at(e, e.offset + Math.round(this.localAt(x)))]);
    for (const k of keys) {
      const x = this.xOf(k.time - e.offset);
      if (x < 0 || x > w) continue;
      samples.push([x - 1e-3, curve.at(e, k.time - 1)], [x, curve.at(e, k.time)]);
    }
    samples.sort((a, b) => a[0] - b[0]);
    let lo = Math.min(...samples.map((s) => s[1]));
    let hi = Math.max(...samples.map((s) => s[1]));
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const pad = (hi - lo) * 0.1;
    lo -= pad;
    hi += pad;
    const yOf = (v: number) => y0 + 4 + (1 - (v - lo) / (hi - lo)) * (hgt - 8);
    g.fillStyle = '#191b1e';
    g.fillRect(0, y0, w, hgt);
    // The outgoing segment of a single selected key.
    if (this.selected.size === 1) {
      const t = [...this.selected][0];
      const i = keys.findIndex((k) => k.time === t);
      if (i >= 0 && keys[i + 1]) {
        g.fillStyle = 'rgba(118,157,220,0.1)';
        const xa = this.xOf(t - e.offset);
        g.fillRect(xa, y0, this.xOf(keys[i + 1].time - e.offset) - xa, hgt);
      }
    }
    g.fillStyle = 'rgba(229,231,234,0.06)';
    g.fillRect(0, Math.round(yOf((lo + hi) / 2)), w, 1);
    g.strokeStyle = '#8fb1e6';
    g.lineWidth = 1.5;
    g.beginPath();
    samples.forEach(([x, v], i) => (i ? g.lineTo(x, yOf(v)) : g.moveTo(x, yOf(v))));
    g.stroke();
    for (const k of keys) {
      const x = this.xOf(k.time - e.offset);
      if (x < -4 || x > w + 4) continue;
      const y = yOf(curve.at(e, k.time));
      g.fillStyle = this.selected.has(k.time) ? '#e5e7ea' : '#769ddc';
      g.fillRect(x - 3, y - 3, 6, 6);
    }
    g.font = '10px ui-monospace, Consolas, monospace';
    g.fillStyle = '#9aa1ab';
    const label = (v: number) => `${v.toFixed(curve.digits)}${curve.unit ? ` ${curve.unit}` : ''}`;
    g.fillText(label(hi - pad), 4, y0 + 12);
    g.fillText(label(lo + pad), 4, y0 + hgt - 4);
    g.fillStyle = '#e5e7ea';
    g.fillText(`${curve.label} ${label(curve.at(e, this.at(e)))}`, Math.max(4, w - 180), y0 + 12);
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
      if (y >= RULER && !this.keyAt(e, x, y) && this.channel.keys(e)) this.addAtCursor();
    });
    c.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const e = this.event();
      if (!e || this.gesture) return;
      const [x] = this.local(ev);
      if (ev.ctrlKey || ev.metaKey) { this.zoomBy(Math.exp(ev.deltaY * 0.0015), x); return; }
      const d = ev.deltaX || ev.deltaY;
      this.clampView(e);
      this.v0 += (d / Math.max(1, c.clientWidth)) * this.span;
      this.fitted = false;
      this.clampView(e);
      this.requestDraw();
    }, { passive: false });
    c.addEventListener('contextmenu', (ev) => this.contextMenu(ev));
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
    const key = this.keyAt(e, x, y);
    if (key && this.channel.keys(e)) {
      const additive = ev.ctrlKey || ev.metaKey;
      if (ev.shiftKey && this.selected.size) {
        const times = this.visibleKeys(e).map((k) => k.time);
        const lo = Math.min(...this.selected, key.time);
        const hi = Math.max(...this.selected, key.time);
        this.select(times.filter((t) => t >= lo && t <= hi));
      } else if (additive) {
        if (this.selected.has(key.time)) this.selected.delete(key.time); else this.selected.add(key.time);
        this.sync();
      } else if (!this.selected.has(key.time)) this.select([key.time]);
      if (!this.selected.has(key.time) || this.app.history.inTransaction) return;
      this.gesture = { kind: 'keys', pointerId: ev.pointerId, x0: x, times: new Set(this.selected), keys0: this.keys(e).slice(), delta: 0, moved: false };
      this.canvas.setPointerCapture(ev.pointerId);
      this.setCursor(e.start + key.time - e.offset);
      return;
    }
    if (!(ev.ctrlKey || ev.metaKey || ev.shiftKey)) this.select([]);
    this.gesture = { kind: 'scrub', pointerId: ev.pointerId };
    this.canvas.setPointerCapture(ev.pointerId);
    this.setCursor(e.start + Math.round(this.localAt(x)));
  }

  private pointerMove(ev: PointerEvent): void {
    const gs = this.gesture;
    const e = this.event();
    const [x, y] = this.local(ev);
    if (!gs) {
      if (e) this.canvas.style.cursor = this.keyAt(e, x, y) ? 'ew-resize' : y >= this.canvas.clientHeight - SCROLL ? 'grab' : 'default';
      return;
    }
    if (gs.pointerId !== ev.pointerId || !e) return;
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
    const delta = clampKeyShift(gs.keys0, gs.times, Math.round(raw / ft) * ft, ft, e.offset, e.offset + e.length - ft);
    if (delta === gs.delta) return;
    gs.delta = delta;
    const times = gs.times;
    this.channel.edit(times.size > 1 ? 'Move keyframes' : 'Move keyframe', (ks) => shiftKeys(ks, times, delta), false);
    this.selected = new Set([...times].map((t) => t + delta));
    const first = Math.min(...this.selected);
    this.setCursor(e.start + first - e.offset);
  }

  /** Ends the gesture in progress; with `commit` false a key drag is reverted. Returns whether one was running. */
  cancelGesture(commit = false): boolean {
    const gs = this.gesture;
    this.gesture = null;
    if (!gs) return false;
    if (this.canvas.hasPointerCapture(gs.pointerId)) this.canvas.releasePointerCapture(gs.pointerId);
    if (gs.kind === 'keys' && gs.moved) {
      const times = gs.times;
      const delta = gs.delta;
      if (commit) this.channel.edit(times.size > 1 ? 'Move keyframes' : 'Move keyframe', (ks) => shiftKeys(ks, times, delta), true);
      else { this.channel.cancel(); this.selected = new Set(times); }
    }
    this.sync();
    return true;
  }

  private contextMenu(ev: MouseEvent): void {
    ev.preventDefault();
    const e = this.event();
    if (!e || !this.channel.keys(e)) return;
    const [x, y] = this.local(ev);
    const key = this.keyAt(e, x, y);
    if (key && !this.selected.has(key.time)) this.select([key.time]);
    const targets = this.targetTimes(e);
    const keys = this.keys(e);
    const interps = new Set(keys.filter((k) => targets.has(k.time)).map((k) => k.interp));
    const items: (MenuItem | null)[] = [
      ...INTERPS.map((i) => ({ label: INTERP_LABELS[i], checked: interps.size === 1 && interps.has(i), disabled: !targets.size || keys.length < 2, run: () => this.setInterp(i) })),
      null,
      { label: 'Add Keyframe at Cursor', key: 'Ins', run: () => this.addAtCursor() },
      { label: 'Copy', key: 'Ctrl+C', run: () => this.copy(), disabled: !targets.size },
      { label: 'Paste at Cursor', key: 'Ctrl+V', run: () => this.paste(), disabled: !clipboard },
      { label: 'Duplicate at Cursor', key: 'Ctrl+D', run: () => this.duplicate(), disabled: !targets.size },
      { label: 'Delete', key: 'Del', run: () => this.deleteSelected(), disabled: keys.length <= this.channel.minKeys },
      null,
      { label: 'Select All Keyframes', key: 'Ctrl+A', run: () => this.select(this.visibleKeys(e).map((k) => k.time)) },
    ];
    showMenu(ev.clientX, ev.clientY, items, this.canvas);
  }

  private key(ev: KeyboardEvent): void {
    const e = this.event();
    if (!e) return;
    const ctrl = ev.ctrlKey || ev.metaKey;
    const run = (fn: () => void) => { ev.preventDefault(); ev.stopPropagation(); fn(); };
    const ft = this.frame();
    const k = ev.key.toLowerCase();
    if (ev.key === 'Escape' && this.gesture) run(() => this.cancelGesture(false));
    else if (ev.key === 'Delete' || ev.key === 'Backspace') run(() => this.deleteSelected());
    else if (ev.key === 'Insert') run(() => this.addAtCursor());
    else if (ctrl && k === 'c') run(() => this.copy());
    else if (ctrl && k === 'v') run(() => this.paste());
    else if (ctrl && k === 'd') run(() => this.duplicate());
    else if (ctrl && k === 'a') run(() => this.select(this.visibleKeys(e).map((x) => x.time)));
    else if (ev.key === 'ArrowLeft') run(() => this.setCursor(this.time() - (ev.shiftKey ? 10 : 1) * ft));
    else if (ev.key === 'ArrowRight') run(() => this.setCursor(this.time() + (ev.shiftKey ? 10 : 1) * ft));
    else if (ev.key === 'PageUp') run(() => this.jump(-1));
    else if (ev.key === 'PageDown') run(() => this.jump(1));
    else if (ev.key === 'Home') run(() => this.setCursor(e.start));
    else if (ev.key === 'End') run(() => this.setCursor(eventEnd(e) - 1));
  }
}
