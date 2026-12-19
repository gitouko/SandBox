/**
 * The interface's appearance (0.3.0): the accent color and control size, applied as CSS custom
 * properties for the DOM and as `theme` for what is drawn on canvases (timeline, keyframes, Pan/Crop,
 * masks, Track Motion, curves). Only interface drawing reads it: the compositor, effects and renders
 * never do, so no picture changes with the accent.
 */

import { SURFACES, accentShades, mix, toHex, toRgb } from './color.ts';
import { DEFAULT_ACCENT, type Density } from '../persist/prefs.ts';

export const theme = {
  /** Fills: the selected event, active switches, primary buttons. */
  fill: DEFAULT_ACCENT,
  /** Text on `fill`. */
  onFill: '#0f1319',
  /** Lines, markers, focus and text on the dark panels. */
  ink: DEFAULT_ACCENT,
  inkRgb: '118, 157, 220',
  /** A lighter line for secondary marks (the former #8fb1e6). */
  strong: '#8fb1e6',
  /** A darker mark for partly selected keys (the former #4f6a96). */
  muted: '#4f6a96',
  /** Text drawn on `fill` in canvases (the former #10141a). */
  label: '#10141a',
  strongRgb: '143, 177, 230',
  tint(alpha: number): string { return `rgba(${this.inkRgb}, ${alpha})`; },
};

let coarse: MediaQueryList | null = null;
let densityPref: Density = 'auto';
const listeners = new Set<() => void>();

/** Calls `fn` when the appearance changes (canvases redraw with the new colors). */
export function onAppearance(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Touch-sized controls: chosen, or automatic on a device whose only pointer is coarse (a finger). */
export function touchDensity(): boolean {
  if (densityPref !== 'auto') return densityPref === 'touch';
  coarse ??= typeof matchMedia === 'function' ? matchMedia('(any-pointer: coarse) and (not (any-pointer: fine))') : null;
  return !!coarse?.matches;
}

export function applyAppearance(accent: string, density: Density, root: HTMLElement = document.documentElement): void {
  const s = accentShades(accent);
  const isDefault = s.fill === DEFAULT_ACCENT;
  theme.fill = s.fill;
  theme.onFill = s.onFill;
  theme.ink = s.ink;
  theme.inkRgb = s.inkRgb;
  // The original shades stay exactly as they were for the default accent.
  theme.strong = isDefault ? '#8fb1e6' : s.hover;
  theme.muted = isDefault ? '#4f6a96' : toHex(mix(toRgb(s.ink), SURFACES.bg, 0.4));
  theme.label = isDefault ? '#10141a' : s.onFill;
  theme.strongRgb = toRgb(theme.strong).join(', ');
  root.style.setProperty('--accent', s.ink);
  root.style.setProperty('--accent-fill', s.fill);
  root.style.setProperty('--accent-on', s.onFill);
  root.style.setProperty('--accent-strong', isDefault ? '#8fb1e6' : s.hover);
  root.style.setProperty('--accent-rgb', s.inkRgb);
  root.style.setProperty('--accent-label', theme.label);
  densityPref = density;
  if (!coarse && typeof matchMedia === 'function') {
    coarse = matchMedia('(any-pointer: coarse) and (not (any-pointer: fine))');
    coarse.addEventListener('change', () => { root.dataset.density = touchDensity() ? 'touch' : 'compact'; for (const fn of listeners) fn(); });
  }
  root.dataset.density = touchDensity() ? 'touch' : 'compact';
  for (const fn of listeners) fn();
}
