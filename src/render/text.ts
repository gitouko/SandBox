/**
 * Generated text: rasterized with Canvas 2D into a transparent, frame-sized
 * source image, then placed by Pan/Crop like any other picture. The same
 * function serves preview and export; rasters are cached by style.
 */

import type { TextStyle } from '../core/model.ts';
import type { Params } from '../core/params.ts';
import { TEXT_MORE_DEFAULTS, creditGroups, creditLines, plainText, type CreditLine } from '../core/generators027.ts';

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
  if (!plainText(s)) return `title:${w}x${h}:${JSON.stringify(s)}`;
  return `text:${w}x${h}:${s.font}|${s.size}|${s.color}|${+s.bold}${+s.italic}|${s.align}|${s.text}`;
}

const cache = new Map<string, OffscreenCanvas>();

export function rasterizeText(s: TextStyle, w: number, h: number): OffscreenCanvas {
  const key = textKey(s, w, h);
  const hit = cache.get(key);
  if (hit) return hit;
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d')!;
  if (!plainText(s)) { drawTitle(g, s, w, h); return keep(key, canvas); }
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
  return keep(key, canvas);
}

function keep(key: string, canvas: OffscreenCanvas): OffscreenCanvas {
  cache.set(key, canvas);
  if (cache.size > 32) cache.delete(cache.keys().next().value!);
  return canvas;
}

const css = (c: unknown, k = 1): string => { const v = Array.isArray(c) ? (c as number[]) : [1, 1, 1, 1]; return `rgb(${v.slice(0, 3).map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255)).join(' ')} / ${Math.min(1, Math.max(0, (v[3] ?? 1) * k))})`; };
const family = (f: string): string => (GENERIC.includes(f) ? f : `"${f.replace(/"/g, '')}", sans-serif`);
type Letters = OffscreenCanvasRenderingContext2D & { letterSpacing?: string };

/**
 * Titles & Text with its further settings (0.2.7): tracked letters, line spacing, a place, scale and
 * rotation, an outline round the letters, a shadow of letters and outline, a background, and as many
 * letters as are shown. Lines keep their places while letters are still missing.
 */
function drawTitle(g: OffscreenCanvasRenderingContext2D, s: TextStyle, w: number, h: number): void {
  const q = { ...TEXT_MORE_DEFAULTS, ...s } as unknown as Record<string, number> & { location: number[]; shadowOffset: number[]; background: number[] };
  if (q.background[3] > 0) { g.fillStyle = css(q.background); g.fillRect(0, 0, w, h); }
  const lines = s.text.split('\n');
  const count = lines.reduce((n, l) => n + [...l].length, 0);
  let left = q.reveal >= 1 ? Infinity : Math.round(q.reveal * count);
  if (left <= 0 || q.textOpacity <= 0 || q.textScale <= 0) return;
  // Letters, outline and shadow together: overlapping parts do not show through one another.
  const layer = new OffscreenCanvas(w, h);
  const l = layer.getContext('2d') as Letters;
  l.setTransform(new DOMMatrix().translate(q.location[0] * w, q.location[1] * h).rotate(q.textRotation).scale(q.textScale).translate(-w / 2, -h / 2));
  l.font = fontString(s);
  l.textBaseline = 'middle';
  l.letterSpacing = `${q.tracking * s.size}px`;
  l.lineJoin = 'round';
  const margin = w * 0.05;
  const step = s.size * q.lineSpacing;
  const top = h / 2 - ((lines.length - 1) * step) / 2;
  l.textAlign = 'left';
  const rows = lines.map((line, i) => {
    const full = l.measureText(line).width - (line ? q.tracking * s.size : 0);
    const letters = [...line];
    const shown = letters.slice(0, left).join('');
    left -= letters.length;
    return { shown, x: s.align === 'left' ? margin : s.align === 'right' ? w - margin - full : (w - full) / 2, y: top + i * step };
  });
  for (const r of rows) if (r.shown && q.outlineWidth > 0) { l.strokeStyle = css((s as Record<string, unknown>).outlineColor); l.lineWidth = q.outlineWidth * 2; l.strokeText(r.shown, r.x, r.y); }
  l.fillStyle = s.color;
  for (const r of rows) if (r.shown) l.fillText(r.shown, r.x, r.y);
  if ((s as Record<string, unknown>).shadow) {
    g.shadowColor = css((s as Record<string, unknown>).shadowColor);
    [g.shadowOffsetX, g.shadowOffsetY] = q.shadowOffset;
    g.shadowBlur = q.shadowBlur * 2;
  }
  g.globalAlpha = q.textOpacity;
  g.drawImage(layer, 0, 0);
  g.globalAlpha = 1;
  g.shadowColor = 'transparent';
}

/** How a timed sequence's way in or out has gone: `k` from 0 (away) to 1 (in place). */
function way(g: OffscreenCanvasRenderingContext2D, kind: string, k: number, w: number, h: number): void {
  const e = 1 - (1 - k) ** 2;
  if (kind === 'fade' || kind === 'fast-fade') g.globalAlpha *= k;
  else if (kind === 'left') g.translate(-(1 - e) * w, 0);
  else if (kind === 'right') g.translate((1 - e) * w, 0);
  else if (kind === 'top') g.translate(0, -(1 - e) * h);
  else if (kind === 'bottom') g.translate(0, (1 - e) * h);
  else if (kind === 'zoom') { const z = Math.max(0.001, e); g.translate(w / 2, h / 2); g.scale(z, z); g.translate(-w / 2, -h / 2); g.globalAlpha *= k; }
  else if (kind === 'wipe') { g.beginPath(); g.rect(0, 0, w * k, h); g.clip(); }
}

/** One frame of a Credit Roll `u` (0 to 1) of the way through its event, `seconds` long. */
export function drawCredits(q: Params, u: number, seconds: number, w: number, h: number): OffscreenCanvas {
  const canvas = new OffscreenCanvas(w, h);
  const g = canvas.getContext('2d') as Letters;
  const bg = q.background as number[];
  if (bg[3] > 0) { g.fillStyle = css(bg); g.fillRect(0, 0, w, h); }
  const lines = creditLines(String(q.text));
  const of = (k: CreditLine['kind']) => (k === 'space' ? 'item' : k);
  const v = (k: string, id: string) => q[`${k}${id}`];
  const left = Number(q.left) * w;
  const width = Math.max(1, w - left - Number(q.right) * w);
  const height = (l: CreditLine) => Number(v(of(l.kind), 'Size')) * (1.2 + Number(v(of(l.kind), 'Above')));
  const draw = (l: CreditLine, top: number) => {
    if (l.kind === 'space') return;
    const k = of(l.kind);
    const size = Number(v(k, 'Size'));
    const base = top + size * (Number(v(k, 'Above')) + 0.95);
    if (base < -size || top > h + size) return;
    g.font = `${v(k, 'Italic') ? 'italic ' : ''}${v(k, 'Bold') ? 'bold ' : ''}${size}px ${family(String(v(k, 'Font')))}`;
    g.letterSpacing = `${Number(v(k, 'Tracking')) * size}px`;
    g.fillStyle = css(v(k, 'Color'));
    g.textBaseline = 'alphabetic';
    if (l.kind !== 'dual') {
      const align = String(l.kind === 'header' ? q.headerAlign : q.itemAlign) as CanvasTextAlign;
      g.textAlign = align;
      g.fillText(l.text, align === 'left' ? left : align === 'right' ? left + width : left + width / 2, base);
      return;
    }
    // Two columns lean toward the space between them.
    const gap = Number(q.gap) * width;
    const [a, b] = [left + (width - gap) / 2, left + (width + gap) / 2];
    g.textAlign = 'right';
    g.fillText(l.text, a, base);
    g.textAlign = 'left';
    g.fillText(l.right, b, base);
    const c = String(q.connector);
    if (c === 'none' || gap < size * 0.5) return;
    const [x0, x1] = [a + size * 0.2, b - size * 0.2];
    if (c === 'underline') { g.fillRect(x0, base, x1 - x0, Math.max(1, size * 0.05)); return; }
    const mark = ({ dots: '.', dashes: '–', circles: '○', middots: '·' } as Record<string, string>)[c] ?? '.';
    g.letterSpacing = '0px';
    const step = Math.max(2, g.measureText(mark).width * 1.6);
    // On a grid of its own, so that the marks of every line stand under one another.
    g.textAlign = 'center';
    for (let x = Math.ceil(x0 / step) * step; x <= x1; x += step) g.fillText(mark, x, base);
  };
  if (q.effect === 'sequence') {
    const groups = creditGroups(lines, String(q.display));
    if (!groups.length) return canvas;
    const at = Math.min(groups.length - 1, Math.floor(u * groups.length));
    const part = u * groups.length - at;
    const each = seconds / groups.length;
    // Ways in and out take up to half a second, the fast ones a quarter, at most a third of the group's time.
    const share = (kind: string) => Math.min(1 / 3, (kind === 'fast-fade' ? 0.25 : 0.5) / Math.max(1e-6, each));
    const [wi, wo] = [String(q.wayIn), String(q.wayOut)];
    g.save();
    if (wi !== 'none' && part < share(wi)) way(g, wi, part / share(wi), w, h);
    else if (wo !== 'none' && part > 1 - share(wo)) way(g, wo, (1 - part) / share(wo), w, h);
    let y = Number(q.top) * h;
    for (const i of groups[at]) { draw(lines[i], y); y += height(lines[i]); }
    g.restore();
    return canvas;
  }
  const total = lines.reduce((n, l) => n + height(l), 0);
  // From just out of the frame to just out of it on the other side.
  let y = q.direction === 'down' ? -total + u * (total + h) : h - u * (total + h);
  for (const l of lines) { draw(l, y); y += height(l); }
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
