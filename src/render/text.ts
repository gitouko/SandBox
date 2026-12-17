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

/**
 * Timecode's text and box on a w×h picture (0.2.6), as VEGAS lays them out: an em a fourteenth of
 * the height, white on a black box a third of an em wider, about a tenth in from the sides. Arial
 * Bold where it is installed, else the nearest sans-serif. Returns the box's pixels and its place.
 */
export function rasterizeTimecode(text: string, p: readonly number[], w: number, h: number): { canvas: OffscreenCanvas; x: number; y: number } | null {
  const [across, down, width, height] = p;
  const key = `tc:${w}x${h}:${p.join(',')}:${text}`;
  const em = (h / 14) * height;
  const letters = em * height ** 0.2;
  const stretch = (width * width ** 0.2) / (height * height ** 0.2);
  const font = `bold ${letters}px Arial, "Liberation Sans", Helvetica, sans-serif`;
  const measure = new OffscreenCanvas(8, 8).getContext('2d')!;
  measure.font = font;
  // Digits are all one width; the widest of them keeps the box still while the time runs.
  const length = measure.measureText(text.replace(/\d/g, '0')).width * stretch;
  const side = ((h / 14) * width) / 3;
  const left = across === 0 ? 0.102 * w : across === 1 ? (w - length) / 2 : 0.898 * w - length;
  const ascent = 0.905 * letters;
  const base = down === 0 ? 0.102 * h + ascent : down === 1 ? (h + ascent) / 2 : 0.895 * h;
  const x = Math.floor(left - side);
  const y = Math.floor(base - Math.max(0.91 * em, ascent));
  const bw = Math.min(8192, Math.ceil(left + length + side) - x);
  const bh = Math.min(8192, Math.ceil(base + Math.max(0.157 * em, 0.22 * letters)) - y);
  if (bw < 1 || bh < 1 || !text) return null;
  let canvas = cache.get(key);
  if (!canvas) {
    canvas = new OffscreenCanvas(bw, bh);
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#000';
    g.fillRect(left - side - x, base - 0.91 * em - y, length + 2 * side, 1.067 * em);
    g.font = font;
    g.fillStyle = '#fff';
    g.setTransform(stretch, 0, 0, 1, left - x, base - y);
    g.fillText(text, 0, 0);
    cache.set(key, canvas);
    if (cache.size > 32) cache.delete(cache.keys().next().value!);
  }
  return { canvas, x, y };
}
