/**
 * A movable, resizable, maximizable window inside the page. Its geometry is
 * presentation state only: it never touches the project or the undo history.
 * The window is kept reachable: while it is dragged its title bar stays inside
 * the viewport; whenever it is shown or the viewport changes (a smaller
 * window, a rotated tablet, a layout saved on a larger screen, page zoom) the
 * whole window is brought back inside, title, close button and grips included.
 */

import { store } from '../persist/store.ts';
import { h } from './dom.ts';

export interface WindowRect { left: number; top: number; width: number; height: number }

interface Saved { rect: WindowRect; maximized: boolean }

const EDGES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;
type Edge = (typeof EDGES)[number];
/** Part of the title bar that must stay on screen, in CSS pixels. */
const KEEP_VISIBLE = 96;
const TITLE_HEIGHT = 30;
/** With touch-sized controls (styles.css). */
const TOUCH_TITLE_HEIGHT = 40;

export class FloatingWindow {
  /** The restored geometry the user chose; shown clamped to the viewport. */
  rect: WindowRect | null = null;
  maximized = false;
  private shown: WindowRect | null = null;
  onChange: (() => void) | null = null;
  private readonly el: HTMLElement;
  private readonly prefKey: string;
  private readonly min: [number, number];
  private readonly defaultRect: () => WindowRect;
  /** A drag of the title or a grip is running: the looser clamp applies. */
  private dragging = false;
  private readonly onResize = () => { if (!this.el.hidden) this.apply(); };

  constructor(el: HTMLElement, titleBar: HTMLElement, prefKey: string, min: [number, number], defaultRect: () => WindowRect) {
    this.el = el;
    this.prefKey = prefKey;
    this.min = min;
    this.defaultRect = defaultRect;
    for (const edge of EDGES) {
      const grip = h('div', { class: `resize-grip ${edge}`, 'aria-hidden': 'true' });
      this.dragGrip(grip, edge);
      el.append(grip);
    }
    this.dragTitle(titleBar);
    titleBar.addEventListener('dblclick', (e) => { if (!(e.target as HTMLElement).closest('button')) this.toggleMaximize(); });
    window.addEventListener('resize', this.onResize);
    void store.loadPref<Saved>(prefKey).then((s) => {
      if (!s?.rect || ![s.rect.left, s.rect.top, s.rect.width, s.rect.height].every(Number.isFinite)) return;
      this.rect ??= s.rect;
      this.maximized = !!s.maximized;
      if (!el.hidden) this.apply();
    }).catch(() => {});
  }

  /** Places the window (restored, default or maximized) inside the current viewport. */
  apply(): void {
    this.rect ??= this.defaultRect();
    this.shown = this.clamp(this.rect);
    const s = this.el.style;
    const r = this.maximized ? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight } : this.shown;
    s.left = `${r.left}px`;
    s.top = `${r.top}px`;
    s.width = `${r.width}px`;
    s.height = `${r.height}px`;
    this.el.classList.toggle('maximized', this.maximized);
    this.onChange?.();
  }

  /** For a window that is removed for good: stops following the viewport. */
  dispose(): void {
    window.removeEventListener('resize', this.onResize);
  }

  toggleMaximize(): void {
    this.maximized = !this.maximized;
    this.apply();
    this.save();
  }

  private clamp(r: WindowRect): WindowRect {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = Math.min(vw, Math.max(Math.min(this.min[0], vw), r.width));
    const height = Math.min(vh, Math.max(Math.min(this.min[1], vh), r.height));
    if (!this.dragging) return { left: Math.min(vw - width, Math.max(0, r.left)), top: Math.min(vh - height, Math.max(0, r.top)), width, height };
    const title = document.documentElement.dataset.density === 'touch' ? TOUCH_TITLE_HEIGHT : TITLE_HEIGHT;
    const left = Math.min(vw - Math.min(KEEP_VISIBLE, width), Math.max(Math.min(0, KEEP_VISIBLE - width), r.left));
    const top = Math.min(vh - title, Math.max(0, r.top));
    return { left, top, width, height };
  }

  private save(): void {
    if (this.shown) void store.savePref(this.prefKey, { rect: this.shown, maximized: this.maximized } satisfies Saved).catch(() => {});
  }

  /** Runs a pointer drag with capture; ends on release, cancel or lost capture alike. */
  private drag(target: HTMLElement, e: PointerEvent, move: (dx: number, dy: number) => void): void {
    const x0 = e.clientX;
    const y0 = e.clientY;
    target.setPointerCapture(e.pointerId);
    this.dragging = true;
    const onMove = (ev: PointerEvent) => move(ev.clientX - x0, ev.clientY - y0);
    const done = () => {
      this.dragging = false;
      target.removeEventListener('pointermove', onMove);
      target.removeEventListener('pointerup', done);
      target.removeEventListener('pointercancel', done);
      target.removeEventListener('lostpointercapture', done);
      this.save();
    };
    target.addEventListener('pointermove', onMove);
    target.addEventListener('pointerup', done);
    target.addEventListener('pointercancel', done);
    target.addEventListener('lostpointercapture', done);
  }

  private dragTitle(bar: HTMLElement): void {
    bar.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || (e.target as HTMLElement).closest('button,input,select')) return;
      e.preventDefault();
      let start = this.shown ?? this.defaultRect();
      if (this.maximized) {
        // Dragging a maximized window restores it under the pointer.
        const fx = e.clientX / window.innerWidth;
        this.maximized = false;
        start = { ...start, left: e.clientX - start.width * fx, top: Math.max(0, e.clientY - TITLE_HEIGHT / 2) };
        this.rect = start;
        this.apply();
      }
      this.drag(bar, e, (dx, dy) => {
        this.rect = { ...start, left: start.left + dx, top: start.top + dy };
        this.apply();
      });
    });
  }

  private dragGrip(grip: HTMLElement, edge: Edge): void {
    grip.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.maximized) return;
      e.preventDefault();
      e.stopPropagation();
      const r0 = this.shown ?? this.defaultRect();
      const [minW, minH] = [Math.min(this.min[0], window.innerWidth), Math.min(this.min[1], window.innerHeight)];
      this.drag(grip, e, (dx, dy) => {
        let { left, top, width, height } = r0;
        if (edge.includes('e')) width = Math.max(minW, r0.width + dx);
        if (edge.includes('s')) height = Math.max(minH, r0.height + dy);
        if (edge.includes('w')) { width = Math.max(minW, r0.width - dx); left = r0.left + r0.width - width; }
        if (edge.includes('n')) {
          const top1 = Math.max(0, r0.top + dy);
          height = Math.max(minH, r0.top + r0.height - top1);
          top = r0.top + r0.height - height;
        }
        this.rect = { left, top, width, height };
        this.apply();
      });
    });
  }
}

/** Smallest heights of the parameter area and of the keyframe pane, in CSS pixels. */
const MIN_BODY = 90;
const MIN_PANE = 110;

/**
 * A draggable divider between a window's parameter area and its keyframe
 * pane (`pane`, the element after it). The pane's height is presentation
 * state, remembered per window; it is limited so that neither part can
 * collapse, also when the window is made smaller later.
 */
export function paneSplitter(win: HTMLElement, pane: HTMLElement, prefKey: string): HTMLElement {
  const el = h('div', { class: 'pane-split', role: 'separator', 'aria-orientation': 'horizontal', tabindex: '0', title: 'Drag to divide the parameters and the keyframes' });
  let wanted: number | null = null;
  // The parameter area is the element before the divider; the window is the panes' offset parent.
  const limit = (v: number) => {
    const body = el.previousElementSibling as HTMLElement | null;
    const available = win.clientHeight - (body?.offsetTop ?? 0) - el.offsetHeight - MIN_BODY;
    return Math.round(Math.max(MIN_PANE, Math.min(v, available)));
  };
  const set = (v: number) => { wanted = v; pane.style.height = `${limit(v)}px`; };
  const save = () => { if (wanted !== null) void store.savePref(prefKey, Math.round(wanted)).catch(() => {}); };
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = pane.getBoundingClientRect().height;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => set(h0 - (ev.clientY - y0));
    const done = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', done);
      el.removeEventListener('pointercancel', done);
      el.removeEventListener('lostpointercapture', done);
      save();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', done);
    el.addEventListener('pointercancel', done);
    el.addEventListener('lostpointercapture', done);
  });
  el.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowUp' ? 20 : e.key === 'ArrowDown' ? -20 : 0;
    if (!d) return;
    e.preventDefault();
    e.stopPropagation();
    set(pane.getBoundingClientRect().height + d);
    save();
  });
  new ResizeObserver(() => { if (wanted !== null && !win.hidden) pane.style.height = `${limit(wanted)}px`; }).observe(win);
  void store.loadPref<number>(prefKey).then((v) => { if (typeof v === 'number' && Number.isFinite(v)) set(v); }).catch(() => {});
  return el;
}

