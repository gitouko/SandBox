/**
 * Numbers worked out once for three of 0.2.6's corrected effects: Gradient Map's gradient, Lens
 * Flare's elements and Cookie Cutter's shapes. The gradient's spline, the lenses' tables and the
 * shapes' measures are BananaV's (GPL-3.0-or-later, revision b90f413: `gradient_map.rs`,
 * `spline.rs`, `looks.rs`, `cookie_cutter.rs`), which measured them on VEGAS.
 */
import type { Params } from './params.ts';

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

interface Point { t: number; v: number[] }

/** Weight of a stop: its handles four fifths of the way from a straight line's to a smooth curve's. */
const WEIGHT = 0.8;

/** The handle after `b`, on the way from `a` through `b` to `c` (curvature ½). */
function handle(a: Point, b: Point, c: Point): Point {
  const len = (p: Point, q: Point) => Math.hypot(...p.v.map((x, i) => q.v[i] - x));
  const [d1, d2] = [len(a, b), len(b, c)];
  if (d1 === 0 && d2 === 0) return b;
  const [f, g] = d2 <= d1 ? [(d2 / d1) * 0.5 + 1, 0.5] : [1.5, (d1 / d2) * 0.5];
  const mix = (x: number, y: number, z: number) => { const p = (y - x) * f + x; const q = (z - y) * g + y; return (p + q) / 2; };
  return { t: mix(a.t, b.t, c.t), v: b.v.map((y, i) => mix(a.v[i], y, c.v[i])) };
}

/** The Bézier between points i − 1 and i, per value: start, two handles, end. The first and last reach no further. */
function piece(pts: readonly Point[], i: number): { t: [number, number]; v: number[][] } {
  const at = (k: number) => pts[Math.max(0, Math.min(pts.length - 1, k))];
  const [p0, p1, p2, p3] = [at(i - 2), at(i - 1), at(i), at(i + 1)];
  const bend = (from: Point, to: Point, h: Point): number[] => from.v.map((x, k) => { const line = x + (to.v[k] - x) / 3; return line + (h.v[k] - line) * WEIGHT; });
  const [c1, c2] = [bend(p1, p2, handle(p0, p1, p2)), bend(p2, p1, handle(p3, p2, p1))];
  return { t: [p1.t, p2.t], v: p1.v.map((x, k) => [x, c1[k], c2[k], p2.v[k]]) };
}

/** Rows of four: the stops' places (nine), then for each of the pieces its two times and four Béziers (alpha; red, green and blue premultiplied by it). */
export function gradientRows(q: Params): number[] {
  const n = Math.max(2, Math.min(9, Math.round(num(q.count, 2))));
  const stops = Array.from({ length: n }, (_, i) => ({ at: clamp01(num(q[`p${i + 1}`])), c: (Array.isArray(q[`c${i + 1}`]) ? q[`c${i + 1}`] as number[] : [0, 0, 0, 1]).map((v) => clamp01(num(v))) }));
  stops.sort((a, b) => a.at - b.at);
  // The alpha runs through a spline of its own, the colors through one together.
  const alpha: Point[] = stops.map((s) => ({ t: s.at, v: [s.c[3] ?? 1] }));
  const color: Point[] = stops.map((s) => ({ t: s.at, v: [0, 1, 2].map((k) => s.c[k] * (s.c[3] ?? 1)) }));
  const out: number[] = [];
  for (let i = 0; i < 9; i++) out.push(i < n ? stops[i].at : 2, 0, 0, 0);
  for (let i = 0; i <= n; i++) {
    const [a, c] = [piece(alpha, i), piece(color, i)];
    out.push(a.t[0], a.t[1], 0, 0, ...a.v[0], ...c.v[0], ...c.v[1], ...c.v[2]);
  }
  return out;
}

/** A lens's elements: shape (0 disc, 1 ring, 2 halo, 3 diaphragm's ring, 4 its glow, 5 star), strength, size, place along the axis (0 the light, 1 the frame's middle), color. */
type Element = readonly [number, number, number, number, readonly [number, number, number]];
const LENSES: Record<string, readonly Element[]> = {
  '35mm': [[4, 2, 0.2, 0, [1, 1, 1]], [5, 2, 0.3, 0, [0.67, 0.69, 0.93]], [2, 1.2, 0.14, 0, [0.16, 0.18, 0.55]], [0, 1, 0.05, 0.66, [0.48, 0.2, 0.24]], [1, 1, 0.075, 0.72, [0.48, 0.2, 0.24]],
    [0, 1.2, 0.02, 1.53, [0.44, 0.6, 0.6]], [4, 1, 0.06, 1.7, [0.42, 0.18, 0.5]], [1, 1, 0.3, 1.9, [0.28, 0.36, 0.12]], [2, 0.6, 0.22, 1.91, [0.11, 0.05, 0.13]]],
  '105mm': [[1, 1, 0.09, -0.35, [0.46, 0.52, 0.5]], [1, 1, 0.022, -0.95, [0.2, 0.52, 0.34]], [1, 1, 0.012, -0.97, [0.2, 0.52, 0.34]], [4, 0.8, 0.01, -1.01, [0.86, 0.92, 0.44]], [4, 1.6, 0.24, 0, [1, 1, 1]],
    [5, 2, 0.36, 0, [0.87, 0.74, 0.7]], [2, 1.2, 0.12, 0, [0.32, 0.27, 0.27]], [1, 0.6, 0.07, 0.29, [0.43, 0.48, 0.54]], [4, 1.6, 0.03, 0.66, [0.74, 0.69, 0.47]], [0, 1.4, 0.01, 0.92, [0.4, 0.54, 0.56]],
    [1, 0.8, 0.06, 1.46, [0.12, 0.16, 0.2]], [0, 1.2, 0.21, 1.46, [0.12, 0.16, 0.2]], [1, 1.2, 0.3, 1.46, [0.09, 0.12, 0.15]], [0, 1.4, 0.08, 1.59, [0.18, 0.24, 0.3]], [1, 1, 0.04, 2.13, [0.22, 0.43, 0.51]],
    [0, 1, 0.03, 2.17, [0.7, 0.78, 0.82]], [1, 1, 0.09, 2.19, [0.06, 0.1, 0.12]], [1, 1, 0.02, 2.33, [0.66, 0.34, 0.16]], [0, 1, 0.02, 2.36, [0.66, 0.34, 0.16]], [1, 1, 0.02, 2.4, [0.66, 0.34, 0.16]],
    [1, 1.2, 0.15, 2.84, [0.04, 0.1, 0.06]], [1, 1.2, 0.12, 2.86, [0.04, 0.1, 0.06]], [0, 1.2, 0.1, 2.99, [0.04, 0.1, 0.06]]],
  '70-300mm': [[1, 1, 0.1, -0.29, [0.19, 0.24, 0.34]], [4, 1.6, 0.16, 0, [1, 1, 1]], [5, 2, 0.3, 0, [0.67, 0.69, 0.93]], [2, 1.2, 0.14, 0, [0.16, 0.18, 0.55]], [0, 1.2, 0.06, 0.48, [0.39, 0.3, 0.3]],
    [1, 1, 0.14, 0.56, [0.26, 0.2, 0.2]], [1, 1, 0.07, 0.59, [0.26, 0.2, 0.2]], [0, 1.2, 0.05, 0.8, [0.14, 0.26, 0.48]], [4, 1.2, 0.03, 1.26, [0.46, 0.6, 0.37]], [1, 1, 0.08, 1.41, [0.01, 0.14, 0.26]],
    [0, 1.2, 0.04, 1.48, [0.01, 0.14, 0.26]], [1, 1, 0.14, 1.48, [0.01, 0.14, 0.26]], [0, 1, 0.07, 1.65, [0.18, 0.24, 0.08]], [4, 1.2, 0.04, 1.67, [0.41, 0.16, 0.05]], [1, 1, 0.2, 2, [0.01, 0.2, 0.24]],
    [1, 1.2, 0.39, 2.34, [0.08, 0.12, 0.1]]],
  standard: [[1, 1, 0.08, -0.4, [0, 0.15, 0.35]], [1, 1, 0.1, -0.2, [0, 0.15, 0.35]], [0, 1, 0.1, 0, [0.5, 0.5, 0.5]], [4, 1, 0.3, 0, [1, 1, 1]], [5, 1, 0.4, 0.2, [1, 1, 1]], [1, 1, 0.2, 0.3, [0, 0.15, 0.35]],
    [1, 1, 0.09, 0.7, [0, 0.35, 0.15]], [1, 1, 0.05, 1.05, [0, 0.15, 0.35]], [1, 1, 0.07, 1.24, [0, 0.15, 0.35]], [2, 1, 0.13, 1.26, [0, 0.15, 0.35]], [1, 1, 0.07, 1.34, [0.29, 0.2167, 0.1067]],
    [1, 1, 0.18, 1.55, [0.29, 0.2167, 0.1067]], [3, 1, 0.14, 1.9, [0, 0.17, 0.07]], [1, 1, 0.07, 2.25, [0.29, 0.2167, 0.1067]]],
  sunburst: [[0, 1, 0.1, 0, [0.5, 0.5, 0.5]], [4, 1, 0.3, 0, [1, 1, 1]], [5, 1, 0.8, 0.2, [1, 1, 1]], [1, 1, 0.08, 0.38, [0.4, 0.45, 0.45]], [1, 1, 0.02, 0.8, [0.4, 0.45, 0.45]],
    [1, 1, 0.16, 1.2, [0.4, 0.45, 0.45]], [1, 0.8, 0.1, 1.6, [0.4, 0.45, 0.45]], [1, 1, 0.24, 2, [0.4, 0.45, 0.45]]],
};

function hash(x: number, y: number, seed: number): number {
  let h = Math.imul(x, 0x8da6b343) ^ Math.imul(y, 0xd8163841) ^ Math.imul(seed, 0xcb1ab31f);
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
}

/** The star's 64 rays' lengths, four to a row, then two rows for each element: its middle and half size in pixels; its shape and color. */
export function flareRows(q: Params, w: number, h: number): { count: number; rows: number[] } {
  const lens = LENSES[String(q.lensType)] ?? LENSES['35mm'];
  const at = Array.isArray(q.lightPosition) ? q.lightPosition as number[] : [0.3, 0.3];
  const [lx, ly] = [2 * num(at[0]) - 1, 2 * num(at[1]) - 1];
  const light = Array.isArray(q.lightColor) ? q.lightColor as number[] : [1, 1, 1, 1];
  const tint = clamp01(num(q.tint));
  const lean = Math.sin((-num(q.perspective) * Math.PI) / 2);
  const rows = Array.from({ length: 64 }, (_, k) => 0.35 + (0.65 * (hash(k, 0x5ca7, 0x1e75) & 0xffff)) / 65535);
  for (const [shape, power, big, t, rgb] of lens) {
    const r = 2 ** ((t - 1) * lean) * num(q.size, 1) * big * Math.min(w, h);
    rows.push((lx * (1 - t) + 1) * w / 2, (ly * (1 - t) + 1) * h / 2, r, r, shape, ...rgb.map((c, k) => ((1 - tint) * c + tint * num(light[k], 1)) * power * num(q.intensity, 1)));
  }
  return { count: lens.length, rows };
}

/** Corners of a triangle (kind 0) or an arrowhead (1), in units of the circle's radius, pointing up (y up). */
export const COOKIE_CORNERS: readonly (readonly [number, number])[][] = [[[0, 2], [-Math.sqrt(3), -1], [Math.sqrt(3), -1]], [[0, 2], [-Math.sqrt(3), -1], [0, -0.25], [Math.sqrt(3), -1]]];

/** A shape's number for the shader and how many quarter turns clockwise it is turned. */
export function cookieShape(shape: string): [number, number] {
  const plain = ['circle', 'oval', 'oval-side', 'rectangle', 'diamond', 'square'].indexOf(shape);
  if (plain >= 0) return [plain, 0];
  const turns = ['', '-right', '-down', '-left'].findIndex((s) => shape.endsWith(s) && s !== '');
  return [shape.startsWith('arrow') ? 7 : 6, Math.max(0, turns)];
}
