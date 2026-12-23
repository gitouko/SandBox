/**
 * The interface's appearance: the theme (0.3.4: Dark, Light, any background color, or the device's
 * own choice), the accent color and control size (0.3.0), applied as CSS custom properties for the
 * DOM and as `theme` for what is drawn on canvases (timeline, keyframes, Pan/Crop, masks, Track
 * Motion, curves). Only interface drawing reads it: the compositor, effects and renders never do, so
 * no picture changes with it. Colors that mean something in a project (tracks, events, waveforms)
 * and what is drawn over a picture stay as they are in every theme.
 */

import { DARK_SURFACES, accentShades, contrast, legible, mix, surfacesOf, toHex, toRgb, type Surfaces, type ThemeName } from './color.ts';
import { DEFAULT_ACCENT, type Density } from '../persist/prefs.ts';

const veilOf = (hex: string, alpha: number): string => `rgba(${toRgb(hex).join(', ')}, ${alpha})`;

export const theme = {
  /** The surfaces and marks of the current theme. */
  s: DARK_SURFACES as Surfaces,
  /** Fills: the selected event, active switches, primary buttons. */
  fill: DEFAULT_ACCENT,
  /** Text on `fill`. */
  onFill: '#0f1319',
  /** Lines, markers, focus and text on the panels. */
  ink: DEFAULT_ACCENT,
  inkRgb: '118, 157, 220',
  /** The accent on what stays dark in every theme (events' bodies). */
  inkOnDark: DEFAULT_ACCENT,
  /** The accent round a picture (Pan/Crop, masks, Track Motion). */
  stage: DEFAULT_ACCENT,
  /** A stronger line for secondary marks (the former #8fb1e6). */
  strong: '#8fb1e6',
  /** A weaker mark for partly selected keys (the former #4f6a96). */
  muted: '#4f6a96',
  /** Text drawn on `fill` in canvases (the former #10141a). */
  label: '#10141a',
  strongRgb: '143, 177, 230',
  tint(alpha: number): string { return `rgba(${this.inkRgb}, ${alpha})`; },
  /** The text's color, seen through. */
  veil(alpha: number): string { return veilOf(this.s.text, alpha); },
  /** Lines round a picture and over it, seen through. */
  stageVeil(alpha: number): string { return veilOf(this.s.stageInk, alpha); },
  /** What the parts of a picture that are not used fade to, as "r, g, b". */
  get shade(): string { return this.s === DARK_SURFACES ? '10, 11, 13' : toRgb(this.s.stage).join(', '); },
  warnTint(alpha: number): string { return veilOf(this.s.warn, alpha); },
  /** `color` as a line on the panels and fields: itself where it stands out. */
  line(color: string): string { return this.s === DARK_SURFACES ? color : toHex(legible(toRgb(color), [toRgb(this.s.input), toRgb(this.s.panel)], 3.1, this.s.pole)); },
  /** `color` as a line round a picture. */
  onStage(color: string): string { return this.s === DARK_SURFACES ? color : toHex(legible(toRgb(color), [toRgb(this.s.stage)], 3.1, toRgb(this.s.stageInk))); },
  /** Dark lines over a dark picture are not seen: where they are dark, each gets a light rim. Undone by the canvas's own restore. */
  rim(g: CanvasRenderingContext2D): void {
    if (this.s.stageInk > '#8') return;
    g.shadowColor = 'rgba(255, 255, 255, 0.85)';
    g.shadowBlur = 2 * (window.devicePixelRatio || 1);
  },
};

let coarse: MediaQueryList | null = null;
let densityPref: Density = 'auto';
const listeners = new Set<() => void>();

/** Calls `fn` when the appearance changes (canvases redraw with the new colors). */
export function onAppearance(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Draws `canvas` again whenever the appearance changes, for as long as it is on the page. */
export function redrawWith(canvas: HTMLElement, draw: () => void): void {
  let seen = false;
  const off = onAppearance(() => {
    if (canvas.isConnected) { seen = true; draw(); } else if (seen) off();
  });
}

/** Touch-sized controls: chosen, or automatic on a device whose only pointer is coarse (a finger). */
export function touchDensity(): boolean {
  if (densityPref !== 'auto') return densityPref === 'touch';
  coarse ??= typeof matchMedia === 'function' ? matchMedia('(any-pointer: coarse) and (not (any-pointer: fine))') : null;
  return !!coarse?.matches;
}

export interface Appearance { theme: ThemeName; background: string; accent: string; density: Density }

/** Where the page's startup guard (public/startup.js) finds the colors to start with, before any setting is read. */
const LOOK_KEY = 'sandbox-look';
const kebab = (k: string) => k.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`);
let light: MediaQueryList | null = null;
let now: Appearance | null = null;

/** The device's own choice of a light interface, for the theme that follows it. */
function systemLight(): boolean {
  if (!light && typeof matchMedia === 'function') {
    light = matchMedia('(prefers-color-scheme: light)');
    light.addEventListener('change', () => { if (now?.theme === 'system') applyAppearance(now); });
  }
  return !!light?.matches;
}

export function applyAppearance(look: Appearance, root: HTMLElement = document.documentElement): void {
  now = look;
  const s = surfacesOf(look.theme, look.background, look.theme === 'system' && systemLight());
  const dark = s === DARK_SURFACES;
  theme.s = s;
  const onDark = accentShades(look.accent);
  const on = [s.bg, s.panel, s.panel2, s.input].map(toRgb);
  const a = dark ? onDark : accentShades(look.accent, on, 3.1, s.pole);
  const isDefault = dark && a.fill === DEFAULT_ACCENT;
  theme.fill = a.fill;
  theme.onFill = a.onFill;
  theme.ink = a.ink;
  theme.inkRgb = a.inkRgb;
  theme.inkOnDark = onDark.ink;
  theme.stage = theme.onStage(onDark.ink);
  // The original shades stay exactly as they were for the default accent on the dark theme.
  theme.strong = isDefault ? '#8fb1e6' : dark ? a.hover : toHex(mix(toRgb(a.ink), toRgb(s.text), 0.25));
  theme.muted = isDefault ? '#4f6a96' : toHex(mix(toRgb(a.ink), toRgb(s.bg), 0.4));
  theme.label = a.fill === DEFAULT_ACCENT ? '#10141a' : a.onFill;
  theme.strongRgb = toRgb(theme.strong).join(', ');
  const set = (name: string, v: string) => root.style.setProperty(`--${name}`, v);
  for (const [k, v] of Object.entries(s)) if (typeof v === 'string' && k !== 'scheme') set(kebab(k), v);
  root.style.colorScheme = s.scheme;
  set('accent', a.ink);
  set('accent-fill', a.fill);
  set('accent-on', a.onFill);
  // A primary button in the panel's own color still has an edge.
  set('accent-edge', contrast(toRgb(a.fill), toRgb(s.panel)) >= 1.5 ? a.fill : a.ink);
  set('accent-strong', isDefault ? '#8fb1e6' : a.hover);
  set('accent-rgb', a.inkRgb);
  set('accent-label', theme.label);
  // The accent as words needs more contrast than as a line; the default has it already.
  const lit = [s.panel, s.panel2].map((x) => mix(toRgb(x), toRgb(a.ink), 0.2));
  set('accent-text', isDefault ? DEFAULT_ACCENT : toHex(legible(toRgb(a.ink), [...on, ...lit], 4.6, s.pole)));
  densityPref = look.density;
  if (!coarse && typeof matchMedia === 'function') {
    coarse = matchMedia('(any-pointer: coarse) and (not (any-pointer: fine))');
    coarse.addEventListener('change', () => { root.dataset.density = touchDensity() ? 'touch' : 'compact'; for (const fn of listeners) fn(); });
  }
  root.dataset.density = touchDensity() ? 'touch' : 'compact';
  root.dataset.scheme = s.scheme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', s.bg);
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', s.scheme);
  try {
    if (dark && look.theme === 'dark') localStorage.removeItem(LOOK_KEY);
    else localStorage.setItem(LOOK_KEY, JSON.stringify({ bg: s.bg, panel: s.panel, button: s.panel2, line: s.line, edge: s.hoverLine, text: s.text, accent: a.ink, scheme: s.scheme }));
  } catch { /* Storage blocked: the page starts dark. */ }
  for (const fn of listeners) fn();
}
