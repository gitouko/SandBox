/**
 * Generated text: rasterized with Canvas 2D into a transparent, frame-sized
 * source image, then placed by Pan/Crop like any other picture. The same
 * function serves preview and export; rasters are cached by style.
 */

import type { TextStyle } from '../core/model.ts';

/** Candidate families; only those the system actually renders are offered. */
const CANDIDATES = [
  'Arial', 'Arial Black', 'Helvetica', 'Verdana', 'Tahoma', 'Trebuchet MS', 'Segoe UI', 'Calibri', 'Impact',
  'Comic Sans MS', 'Georgia', 'Times New Roman', 'Garamond', 'Courier New', 'Consolas', 'Lucida Console',
  'DejaVu Sans', 'Liberation Sans', 'Noto Sans', 'Roboto', 'Ubuntu',
];
const GENERIC = ['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui'];

let fontList: string[] | null = null;

/** Families that render differently from every generic fallback, i.e. are installed. */
export function availableFonts(): string[] {
  if (fontList) return fontList;
  const g = new OffscreenCanvas(10, 10).getContext('2d')!;
  const sample = 'mmmmmmmmmmlli1WQ@#';
  const width = (f: string) => { g.font = `48px ${f}`; return g.measureText(sample).width; };
  const bases = ['monospace', 'serif', 'sans-serif'].map(width);
  const found = CANDIDATES.filter((name) => ['monospace', 'serif', 'sans-serif'].some((b, i) => width(`"${name}", ${b}`) !== bases[i]));
  fontList = [...GENERIC, ...found];
  return fontList;
}

export function fontString(s: TextStyle): string {
  const family = GENERIC.includes(s.font) ? s.font : `"${s.font.replace(/"/g, '')}", sans-serif`;
  return `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${s.size}px ${family}`;
}

export function textKey(s: TextStyle, w: number, h: number): string {
  return `text:${w}x${h}:${s.font}|${s.size}|${s.color}|${+s.bold}${+s.italic}|${s.align}|${s.text}`;
}

const cache = new Map<string, OffscreenCanvas>();

export function rasterizeText(s: TextStyle, w: number, h: number): OffscreenCanvas {
  const key = textKey(s, w, h);
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d')!;
  g.font = fontString(s);
  g.fillStyle = s.color;
  g.textBaseline = 'middle';
  g.textAlign = s.align;
  const lines = s.text.split('\n');
  const lineHeight = s.size * 1.2;
  const margin = w * 0.05;
  const x = s.align === 'left' ? margin : s.align === 'right' ? w - margin : w / 2;
  const top = h / 2 - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((line, i) => g.fillText(line, x, top + i * lineHeight));
  cache.set(key, canvas);
  if (cache.size > 32) cache.delete(cache.keys().next().value!);
  return canvas;
}
