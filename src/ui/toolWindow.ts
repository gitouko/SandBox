/**
 * A small floating tool window (movable, resizable, nonblocking) with a body
 * and a footer, built on `FloatingWindow`. Configuration windows whose changes
 * are previewed before they are applied use it with Apply, OK and Cancel; the
 * timeline and the preview stay usable while it is open.
 */

import type { App } from '../app.ts';
import { checkControl, h, icon, iconButton } from './dom.ts';
import { FloatingWindow } from './floatingWindow.ts';

export interface ToolWindow {
  el: HTMLElement;
  body: HTMLElement;
  footer: HTMLElement;
  title: HTMLElement;
  close: () => void;
  /** Called once when the window closes (by any means). */
  onClose: (() => void) | null;
  /** Called for Esc and the title bar's close button; defaults to `close`. */
  onCancel: (() => void) | null;
}

const open = new Map<string, ToolWindow>();

/** Opens (or replaces) the tool window `key`. */
export function toolWindow(key: string, title: string, min: [number, number], size: [number, number]): ToolWindow {
  open.get(key)?.close();
  const titleText = h('span', { class: 'window-name' }, title);
  const titleBar = h('header', { class: 'window-title' }, icon('fx'), titleText, h('span', { class: 'spacer' }));
  const body = h('div', { class: 'window-body tool-body' });
  const footer = h('footer', { class: 'dialog-footer' });
  const el = h('section', { class: 'floating-window tool-window', role: 'dialog', 'aria-label': title }, titleBar, body, footer);
  const w: ToolWindow = { el, body, footer, title: titleText, close: () => {}, onClose: null, onCancel: null };
  let closed = false;
  w.close = () => {
    if (closed) return;
    closed = true;
    fw.dispose();
    el.remove();
    if (open.get(key) === w) open.delete(key);
    w.onClose?.();
  };
  titleBar.append(iconButton('close', 'Cancel and close (Esc)', () => (w.onCancel ?? w.close)()));
  el.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape') { e.preventDefault(); (w.onCancel ?? w.close)(); }
  });
  document.body.append(el);
  const fw = new FloatingWindow(el, titleBar, `tool:${key}`, min, () => ({ left: Math.max(16, window.innerWidth - size[0] - 40), top: 80, width: size[0], height: size[1] }));
  fw.apply();
  open.set(key, w);
  setTimeout(() => (body.querySelector('select, input, button') as HTMLElement | null)?.focus(), 0);
  return w;
}

/** The Live Preview check box of a configuration window: the one global preference, on by default. */
export function previewToggle(app: App): { el: HTMLElement; set(v: boolean): void } {
  return checkControl('Live preview', app.prefs.livePreview, (v) => app.setPref('livePreview', v), 'Show the changes in the preview and timeline before they are applied (one setting for every configuration window; Options › Live Preview)');
}
