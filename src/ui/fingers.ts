/**
 * Fingers on the detailed editors (0.3.4): the keyframe view, Pan/Crop and its masks, and Track Motion
 * have what a mouse has with its wheel and a keyboard with its keys.
 *
 * - `enableFingers`: two fingers zoom and pan a drawing area. One finger works as the mouse does, but
 *   only once it has moved or been lifted: so the first of two fingers never draws a point, moves the
 *   cursor or begins an edit, and what it had begun is undone when the second comes.
 * - `Held`: what Shift, Ctrl or Alt would do, as buttons of the editor it is for. Each says what it does
 *   and stays on until tapped again; nothing outside its editor sees it.
 * - `reach`: how near a finger has to come to what it means.
 */

import { h } from './dom.ts';
import { longPressedAt } from './touch.ts';

let last: 'touch' | 'fine' = 'fine';

/** Notes what points at the page, for `reach` and for the buttons only fingers need (`.touch-only`). */
export function trackFingers(root: Document = document): void {
  const see = (e: Event) => {
    const now = (e as PointerEvent).pointerType === 'touch' ? 'touch' : 'fine';
    if (now === last) return;
    last = now;
    if (now === 'touch') root.documentElement.dataset.finger = '';
  };
  root.addEventListener('pointerdown', see, { capture: true, passive: true });
  root.addEventListener('pointermove', see, { capture: true, passive: true });
}

/** `px` for a mouse or pen; for a finger at least 18. */
export const reach = (px: number): number => (last === 'touch' ? Math.max(px, 18) : px);
/** The size a handle is drawn at. */
export const handleSize = (px: number): number => (last === 'touch' ? px * 1.6 : px);

/** What of `list` is nearest to `p`, within `far` (each `at` gives its place). */
export function nearest<T>(list: Iterable<T>, at: (x: T) => readonly [number, number], p: readonly [number, number], far: number): T | null {
  let best: T | null = null;
  let least = far;
  for (const x of list) {
    const [x0, y0] = at(x);
    const d = Math.hypot(p[0] - x0, p[1] - y0);
    if (d <= least) { least = d; best = x; }
  }
  return best;
}

export interface FingerView {
  /** Zooms by `factor` about a place in the area. */
  zoom(factor: number, at: [number, number]): void;
  pan(dx: number, dy: number): void;
  /** Ends a gesture that is running and undoes what it did. */
  cancel(): void;
}

const SLOP = 6;

export function enableFingers(el: HTMLElement, view: FingerView): void {
  const down = new Map<number, [number, number]>();
  // wait: one finger, not passed on yet; one: passed on as the mouse; two: zooming; over: until all are lifted.
  let state: 'wait' | 'one' | 'two' | 'over' = 'wait';
  let first: PointerEvent | null = null;
  let since = 0;
  let passing = false;
  let spread = 0;
  let mid: [number, number] = [0, 0];
  let tap: { at: number; x: number; y: number } | null = null;
  let doubled = 0;
  const send = (type: string, e: PointerEvent) => {
    passing = true;
    try {
      el.dispatchEvent(new PointerEvent(type, { pointerId: e.pointerId, pointerType: 'touch', isPrimary: e.isPrimary, clientX: e.clientX, clientY: e.clientY, button: type === 'pointermove' ? -1 : 0, buttons: type === 'pointerdown' || type === 'pointermove' ? 1 : 0, bubbles: false, cancelable: true, shiftKey: e.shiftKey, ctrlKey: e.ctrlKey, altKey: e.altKey, metaKey: e.metaKey }));
    } finally { passing = false; }
  };
  const place = () => {
    const [a, b] = [...down.values()];
    return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] as [number, number] };
  };
  const inside = ([x, y]: [number, number]): [number, number] => { const r = el.getBoundingClientRect(); return [x - r.left, y - r.top]; };
  const on = (type: string, fn: (e: PointerEvent) => void) => el.addEventListener(type, (ev) => {
    const e = ev as PointerEvent;
    if (passing || e.pointerType !== 'touch') return;
    e.stopImmediatePropagation();
    fn(e);
  }, { capture: true });
  on('pointerdown', (e) => {
    // The first finger of a new touch: one whose lift was never seen here (the area was hidden meanwhile) is not still down.
    if (e.isPrimary) down.clear();
    down.set(e.pointerId, [e.clientX, e.clientY]);
    if (down.size === 1) { state = 'wait'; first = e; since = performance.now(); return; }
    if (down.size === 2 && state !== 'over') {
      if (state === 'one') view.cancel();
      state = 'two';
      tap = null;
      ({ d: spread, m: mid } = place());
    }
  });
  on('pointermove', (e) => {
    if (!down.has(e.pointerId)) return;
    down.set(e.pointerId, [e.clientX, e.clientY]);
    if (state === 'wait' && first && Math.hypot(e.clientX - first.clientX, e.clientY - first.clientY) > SLOP) { state = 'one'; tap = null; send('pointerdown', first); }
    if (state === 'one' && e.pointerId === first?.pointerId) send('pointermove', e);
    if (state === 'two' && down.size >= 2) {
      const now = place();
      view.pan(now.m[0] - mid[0], now.m[1] - mid[1]);
      if (spread > 12 && now.d > 12) view.zoom(now.d / spread, inside(now.m));
      ({ d: spread, m: mid } = now);
    }
  });
  const lift = (e: PointerEvent) => {
    if (!down.delete(e.pointerId)) return;
    if (state === 'one' && e.pointerId === first?.pointerId) { send(e.type, e); state = 'over'; }
    else if (state === 'wait' && first) {
      state = 'over';
      // A finger held still opened a menu instead.
      if (e.type === 'pointerup' && longPressedAt() < since) {
        send('pointerdown', first);
        send('pointerup', first);
        const now = performance.now();
        if (tap && now - tap.at < 350 && Math.hypot(tap.x - first.clientX, tap.y - first.clientY) < 24) {
          tap = null;
          doubled = now;
          el.dispatchEvent(new MouseEvent('dblclick', { clientX: first.clientX, clientY: first.clientY, bubbles: true, cancelable: true }));
        } else tap = { at: now, x: first.clientX, y: first.clientY };
      }
    } else if (state === 'two') state = 'over';
    if (!down.size) { state = 'wait'; first = null; }
  };
  on('pointerup', lift);
  on('pointercancel', lift);
  // Browsers differ in whether two taps are also their double-click: ours is the one that counts.
  el.addEventListener('dblclick', (e) => { if (e.isTrusted && performance.now() - doubled < 700) { e.stopImmediatePropagation(); e.preventDefault(); } }, { capture: true });
}

type Key = 'shift' | 'ctrl' | 'alt';

export class Held {
  readonly el: HTMLElement;
  private readonly on = new Set<string>();
  private readonly buttons = new Map<string, HTMLButtonElement>();

  constructor(label: string, list: readonly { id: string; label: string; title: string }[], changed?: () => void) {
    this.el = h('span', { class: 'segmented touch-only held-keys', role: 'group', 'aria-label': label }, ...list.map((x) => {
      const b = h('button', { type: 'button', class: 'seg', title: x.title, 'aria-label': `${x.label}: ${x.title}`, 'aria-pressed': 'false' }, x.label);
      b.addEventListener('click', () => { this.set(x.id, !this.on.has(x.id)); changed?.(); });
      this.buttons.set(x.id, b);
      return b;
    }));
  }

  set(id: string, v: boolean): void {
    if (v) this.on.add(id); else this.on.delete(id);
    const b = this.buttons.get(id);
    b?.classList.toggle('on', v);
    b?.setAttribute('aria-pressed', String(v));
  }

  /** Whether what `id`'s button is for applies: it is on, or `key` is held. */
  has(id: string, e?: { shiftKey: boolean; ctrlKey: boolean; metaKey?: boolean; altKey: boolean } | null, key?: Key): boolean {
    return this.on.has(id) || (!!e && !!key && (key === 'shift' ? e.shiftKey : key === 'alt' ? e.altKey : e.ctrlKey || !!e.metaKey));
  }
}
