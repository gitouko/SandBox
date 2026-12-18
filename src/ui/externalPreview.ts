/**
 * External Video Preview: the finished picture in a separate browser window,
 * for a second monitor (VEGAS: Video Preview on External Monitor).
 *
 * The window shows exactly what the Video Preview renders: after each
 * presented frame the preview's canvas is copied into the window's canvas,
 * so there is no second project, decoder, renderer, mixer or clock, and no
 * sound plays from it. Editing overlays are drawn on a separate canvas in the
 * main window and never reach it. Its controls (display, full screen, close)
 * hide while the pointer rests.
 *
 * Placement: the window opens at once from the command (pop-up blockers allow
 * it then). Where the browser offers the Window Management API, the window
 * lists the displays (after the browser asks for permission) and moves
 * itself to the chosen one; otherwise it can be dragged there by hand. Full
 * screen needs a click inside the window, as browsers require. Nothing is
 * claimed about where the window ended up beyond what the browser reports.
 */

import { theme } from './theme.ts';
import type { App } from '../app.ts';

interface ScreenInfo { label: string; availLeft: number; availTop: number; availWidth: number; availHeight: number; isPrimary?: boolean }
type ScreenDetails = { screens: ScreenInfo[]; currentScreen: ScreenInfo };

const STYLE = `
html, body { margin: 0; height: 100%; background: #000; overflow: hidden; font: 12px system-ui, sans-serif; color: #e5e7ea; }
canvas { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; display: block; }
.bar { position: absolute; top: 8px; left: 8px; display: flex; gap: 6px; align-items: center; background: rgba(25, 27, 30, 0.85); border: 1px solid #383d44; padding: 4px 6px; transition: opacity 0.3s; }
.bar.hidden { opacity: 0; pointer-events: none; }
button, select { background: #2b2f34; color: #e5e7ea; border: 1px solid #383d44; height: 24px; padding: 0 8px; border-radius: 0; font: inherit; }
button:hover { border-color: var(--accent, #769ddc); }
.note { color: #9aa1ab; max-width: 420px; }
`;

export class ExternalPreview {
  private win: Window | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private note: HTMLElement | null = null;
  private poll = 0;
  private readonly app: App;
  /** The source canvas: the Video Preview's. */
  private readonly source: () => HTMLCanvasElement;
  onChange: (() => void) | null = null;

  constructor(app: App, source: () => HTMLCanvasElement) {
    this.app = app;
    this.source = source;
    window.addEventListener('pagehide', () => this.close());
  }

  get isOpen(): boolean {
    return !!this.win && !this.win.closed;
  }

  /** Display size of the external picture in device pixels (for Auto preview quality), or null. */
  pixels(): [number, number] | null {
    if (!this.isOpen || !this.win) return null;
    const dpr = this.win.devicePixelRatio || 1;
    return [this.win.innerWidth * dpr, this.win.innerHeight * dpr];
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  /** Opens the window (synchronously, from the user's command). */
  open(): void {
    if (this.isOpen) { this.win!.focus(); return; }
    const w = window.open('', 'sandbox-external-preview', 'popup,width=960,height=560');
    if (!w) {
      this.app.notify('The browser blocked the External Video Preview window. Allow pop-ups for this site, then try again.', 'warn');
      return;
    }
    this.win = w;
    const doc = w.document;
    doc.title = 'SandBox – External Video Preview';
    doc.head.replaceChildren(Object.assign(doc.createElement('style'), { textContent: `:root { --accent: ${theme.ink}; }\n${STYLE}` }));
    const canvas = doc.createElement('canvas');
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d', { alpha: false });
    const bar = doc.createElement('div');
    bar.className = 'bar';
    const full = doc.createElement('button');
    full.textContent = 'Full screen';
    full.title = 'Full screen on this display (double-click the picture too; Esc leaves)';
    full.onclick = () => void this.fullscreen();
    const close = doc.createElement('button');
    close.textContent = 'Close';
    close.onclick = () => this.close();
    const note = doc.createElement('span');
    note.className = 'note';
    this.note = note;
    bar.append(full);
    if ('getScreenDetails' in window) {
      const pick = doc.createElement('button');
      pick.textContent = 'Choose display…';
      pick.title = 'Lists your displays (the browser asks for permission once) and moves this window to the one you choose';
      pick.onclick = () => void this.chooseDisplay(bar, pick);
      bar.append(pick);
    } else {
      note.textContent = 'Drag this window to the other display, then choose Full screen.';
    }
    bar.append(close, note);
    doc.body.replaceChildren(canvas, bar);
    canvas.addEventListener('dblclick', () => void this.fullscreen());
    // Controls hide while the pointer rests, so the output stays clean.
    let idle = 0;
    const wake = () => { bar.classList.remove('hidden'); w.clearTimeout(idle); idle = w.setTimeout(() => bar.classList.add('hidden'), 2500); };
    doc.addEventListener('pointermove', wake);
    wake();
    w.addEventListener('resize', () => { this.app.player.requestRender(); });
    w.addEventListener('pagehide', () => this.cleanup());
    this.poll = window.setInterval(() => { if (this.win?.closed) this.cleanup(); }, 1000);
    this.draw();
    this.app.player.requestRender();
    this.onChange?.();
  }

  private async chooseDisplay(bar: HTMLElement, button: HTMLButtonElement): Promise<void> {
    let details: ScreenDetails;
    try {
      details = await (window as unknown as { getScreenDetails(): Promise<ScreenDetails> }).getScreenDetails();
    } catch {
      if (this.note) this.note.textContent = 'Display list not available (permission denied or unsupported): drag this window to the other display.';
      return;
    }
    const doc = this.win?.document;
    if (!doc) return;
    const sel = doc.createElement('select');
    sel.append(...details.screens.map((s, i) => Object.assign(doc.createElement('option'), { value: String(i), textContent: `${s.label || `Display ${i + 1}`}${s.isPrimary ? ' (primary)' : ''} ${s.availWidth}×${s.availHeight}` })));
    sel.onchange = () => {
      const s = details.screens[Number(sel.value)];
      const w = this.win;
      if (!w || !s) return;
      w.moveTo(s.availLeft, s.availTop);
      w.resizeTo(s.availWidth, s.availHeight);
      // Report where the window actually is; browsers may refuse to move it.
      w.setTimeout(() => {
        const here = w.screenX >= s.availLeft && w.screenX < s.availLeft + s.availWidth && w.screenY >= s.availTop && w.screenY < s.availTop + s.availHeight;
        if (this.note) this.note.textContent = here ? `On ${s.label || 'the chosen display'}. Choose Full screen.` : 'The browser did not move the window: drag it to that display.';
      }, 300);
    };
    button.replaceWith(sel);
    void bar;
  }

  private async fullscreen(): Promise<void> {
    const doc = this.win?.document;
    if (!doc) return;
    try {
      if (doc.fullscreenElement) await doc.exitFullscreen();
      else await doc.documentElement.requestFullscreen();
    } catch {
      if (this.note) this.note.textContent = 'Full screen was refused by the browser.';
    }
  }

  /** Copies the preview's latest frame (call after each presented frame). */
  draw(): void {
    if (!this.isOpen || !this.canvas || !this.ctx) return;
    const src = this.source();
    if (!src.width || !src.height) return;
    if (this.canvas.width !== src.width || this.canvas.height !== src.height) {
      this.canvas.width = src.width;
      this.canvas.height = src.height;
    }
    this.ctx.drawImage(src, 0, 0);
  }

  close(): void {
    const w = this.win;
    this.cleanup();
    if (w && !w.closed) w.close();
  }

  private cleanup(): void {
    if (!this.win) return;
    clearInterval(this.poll);
    this.win = null;
    this.canvas = null;
    this.ctx = null;
    this.note = null;
    this.app.player.requestRender();
    this.onChange?.();
  }
}
