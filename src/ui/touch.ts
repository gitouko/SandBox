/**
 * Touch equivalents (0.3.0) for what a mouse does with its right button: holding a finger still on
 * anything that has a context menu opens it, as right-clicking does. Android's browsers fire a
 * context menu for a long press themselves; iOS Safari does not. Whichever comes first wins, and a
 * press that moves, ends or gains a second finger is not a long press.
 */

const HOLD_MS = 550;
const SLOP = 10;

let firedAt = 0;
/** When the last long press opened a menu (performance.now()): what the finger did is not also a tap. */
export const longPressedAt = (): number => firedAt;

export function enableLongPress(root: Document | HTMLElement = document): void {
  let press: { id: number; x: number; y: number; timer: number; target: Element; fired: boolean; native: boolean } | null = null;
  const clear = () => { if (press) clearTimeout(press.timer); press = null; };
  root.addEventListener('pointerdown', (ev) => {
    const e = ev as PointerEvent;
    if (e.pointerType !== 'touch') return;
    if (press) { clear(); return; }
    const target = e.target as Element;
    const p = { id: e.pointerId, x: e.clientX, y: e.clientY, target, fired: false, native: false, timer: 0 };
    p.timer = window.setTimeout(() => {
      if (press !== p || p.native) return;
      p.fired = true;
      firedAt = performance.now();
      const el = document.elementFromPoint(p.x, p.y) ?? p.target;
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: p.x, clientY: p.y, button: 2 }));
      navigator.vibrate?.(10);
    }, HOLD_MS);
    press = p;
  }, { capture: true, passive: true });
  root.addEventListener('pointermove', (ev) => {
    const e = ev as PointerEvent;
    if (press && e.pointerId === press.id && Math.hypot(e.clientX - press.x, e.clientY - press.y) > SLOP) clear();
  }, { capture: true, passive: true });
  for (const type of ['pointerup', 'pointercancel']) root.addEventListener(type, (ev) => { if (press && (ev as PointerEvent).pointerId === press.id) { const fired = press.fired; clear(); if (fired) suppressClick(); } }, { capture: true });
  // A browser's own long-press menu, after ours, would open a second one.
  root.addEventListener('contextmenu', (ev) => {
    if (!ev.isTrusted || !press) return;
    if (press.fired) { ev.preventDefault(); ev.stopPropagation(); return; }
    press.native = true;
  }, { capture: true });
}

/** The click that ends a long press must not also run what a tap would. */
function suppressClick(): void {
  const stop = (e: Event) => { e.stopPropagation(); e.preventDefault(); };
  window.addEventListener('click', stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener('click', stop, { capture: true }), 400);
}
