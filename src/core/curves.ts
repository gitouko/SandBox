/**
 * Curves drawn through points (`CurveDef` values): straight lines between
 * points (stride 2) or cubic Bézier segments with handles (stride 6, as
 * VEGAS's Color Curves keeps them). Flat beyond the first and last points.
 *
 * A Bézier segment from P0 to P1 has the control points P0 + out(P0) and
 * P1 + in(P1); y at an x is found on the segment by bisection on t (x grows
 * with t when the handles stay within the segment, as the editors keep them).
 */

export interface CurvePoint { x: number; y: number; inX: number; inY: number; outX: number; outY: number }

/** The points of a flat curve value. */
export function curvePoints(v: readonly number[], stride: 2 | 6): CurvePoint[] {
  const out: CurvePoint[] = [];
  for (let i = 0; i + stride <= v.length; i += stride) {
    out.push(stride === 6
      ? { x: v[i], y: v[i + 1], inX: v[i + 2], inY: v[i + 3], outX: v[i + 4], outY: v[i + 5] }
      : { x: v[i], y: v[i + 1], inX: 0, inY: 0, outX: 0, outY: 0 });
  }
  return out;
}

export function flattenCurve(points: readonly CurvePoint[], stride: 2 | 6): number[] {
  return points.flatMap((p) => (stride === 6 ? [p.x, p.y, p.inX, p.inY, p.outX, p.outY] : [p.x, p.y]));
}

const bez = (a: number, b: number, c: number, d: number, t: number) => {
  const u = 1 - t;
  return u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
};

/** The curve's y at `x`. */
export function curveAt(points: readonly CurvePoint[], x: number, bezier: boolean): number {
  const n = points.length;
  if (!n) return 0;
  if (x <= points[0].x) return points[0].y;
  if (x >= points[n - 1].x) return points[n - 1].y;
  let i = 0;
  while (i < n - 2 && points[i + 1].x <= x) i++;
  const a = points[i];
  const b = points[i + 1];
  const h = b.x - a.x;
  if (h <= 1e-12) return b.y;
  if (!bezier) return a.y + ((b.y - a.y) * (x - a.x)) / h;
  // Handles kept inside the segment's x span, so x(t) never turns back.
  const x1 = Math.min(b.x, Math.max(a.x, a.x + a.outX));
  const x2 = Math.min(b.x, Math.max(a.x, b.x + b.inX));
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 40; k++) {
    const mid = (lo + hi) / 2;
    if (bez(a.x, x1, x2, b.x, mid) < x) lo = mid; else hi = mid;
  }
  return bez(a.y, a.y + a.outY, b.y + b.inY, b.y, (lo + hi) / 2);
}

/** The curve sampled at `n` evenly spaced x from `x0` to `x1` (a lookup table): `curveAt`'s values, found going along each segment. */
export function curveTable(points: readonly CurvePoint[], bezier: boolean, x0: number, x1: number, n: number): Float32Array {
  const out = new Float32Array(n);
  const last = points.length - 1;
  let seg = -1;
  let t = 0;
  for (let i = 0; i < n; i++) {
    const x = x0 + ((x1 - x0) * i) / (n - 1);
    if (!bezier || last < 1 || x <= points[0].x || x >= points[last].x) { out[i] = curveAt(points, x, bezier); continue; }
    let k = Math.max(0, seg);
    while (k < last - 1 && points[k + 1].x <= x) k++;
    if (k !== seg) { seg = k; t = 0; }
    const a = points[k];
    const b = points[k + 1];
    if (b.x - a.x <= 1e-12) { out[i] = b.y; continue; }
    const xa = Math.min(b.x, Math.max(a.x, a.x + a.outX));
    const xb = Math.min(b.x, Math.max(a.x, b.x + b.inX));
    // Newton from the sample before (x grows with t), kept in the bracket; halved where it stalls.
    let lo = t;
    let hi = 1;
    for (let it = 0; it < 60; it++) {
      const e = bez(a.x, xa, xb, b.x, t) - x;
      if (Math.abs(e) < 1e-13 || hi - lo < 1e-14) break;
      if (e < 0) lo = t; else hi = t;
      const u = 1 - t;
      const d = 3 * (u * u * (xa - a.x) + 2 * u * t * (xb - xa) + t * t * (b.x - xb));
      const next = d > 1e-9 ? t - e / d : NaN;
      t = next > lo && next < hi ? next : (lo + hi) / 2;
    }
    out[i] = bez(a.y, a.y + a.outY, b.y + b.inY, b.y, t);
  }
  return out;
}

const dist = (a: CurvePoint, b: CurvePoint) => Math.abs(a.x - b.x) + 1e-3 * Math.abs(a.y - b.y);

/** The Bézier segment from `a` to `b` cut at `x`, without changing its shape: `a`, the new point and `b` with their handles. */
function cutSegment(a: CurvePoint, b: CurvePoint, x: number): [CurvePoint, CurvePoint, CurvePoint] {
  const x1 = Math.min(b.x, Math.max(a.x, a.x + a.outX));
  const x2 = Math.min(b.x, Math.max(a.x, b.x + b.inX));
  let lo = 0;
  let hi = 1;
  for (let k = 0; k < 40; k++) { const mid = (lo + hi) / 2; if (bez(a.x, x1, x2, b.x, mid) < x) lo = mid; else hi = mid; }
  const t = (lo + hi) / 2;
  const at = (p: number, q: number) => p + (q - p) * t;
  const P = [[a.x, a.y], [x1, a.y + a.outY], [x2, b.y + b.inY], [b.x, b.y]];
  const l = [0, 1, 2].map((i) => [at(P[i][0], P[i + 1][0]), at(P[i][1], P[i + 1][1])]);
  const m = [0, 1].map((i) => [at(l[i][0], l[i + 1][0]), at(l[i][1], l[i + 1][1])]);
  const c = [at(m[0][0], m[1][0]), at(m[0][1], m[1][1])];
  return [
    { ...a, outX: l[0][0] - a.x, outY: l[0][1] - a.y },
    { x: c[0], y: c[1], inX: m[0][0] - c[0], inY: m[0][1] - c[1], outX: m[1][0] - c[0], outY: m[1][1] - c[1] },
    { ...b, inX: l[2][0] - b.x, inY: l[2][1] - b.y },
  ];
}

/** `short` with the points `long` has more of, put on its own curve; its shape stays. */
function withPointsOf(short: CurvePoint[], long: CurvePoint[]): CurvePoint[] {
  const n = short.length;
  const m = long.length;
  // Which of the longer curve's points is which of the shorter's: in order, ends with ends, nearest over all.
  const cost = Array.from({ length: n }, () => new Array<number>(m).fill(Infinity));
  const from = Array.from({ length: n }, () => new Array<number>(m).fill(-1));
  cost[0][0] = 0;
  for (let i = 1; i < n; i++) {
    let best = Infinity;
    let at = -1;
    for (let j = i; j <= m - (n - i); j++) {
      if (cost[i - 1][j - 1] < best) { best = cost[i - 1][j - 1]; at = j - 1; }
      cost[i][j] = best + dist(short[i], long[j]);
      from[i][j] = at;
    }
  }
  const pair = new Array<number>(n);
  pair[n - 1] = m - 1;
  for (let i = n - 1; i > 0; i--) pair[i - 1] = from[i][pair[i]];
  const out: CurvePoint[] = [];
  for (let i = 0; i < n; i++) {
    out.push(short[i]);
    if (i === n - 1) break;
    const [j0, j1] = [pair[i], pair[i + 1]];
    let a = short[i];
    let b = short[i + 1];
    const span = long[j1].x - long[j0].x;
    for (let j = j0 + 1; j < j1; j++) {
      const f = span > 1e-9 ? (long[j].x - long[j0].x) / span : (j - j0) / (j1 - j0);
      const [p, q, r] = cutSegment(a, b, Math.min(b.x, Math.max(a.x, short[i].x + (short[i + 1].x - short[i].x) * f)));
      out[out.length - 1] = p;
      out.push(q);
      a = q;
      b = r;
    }
    if (j1 > j0 + 1) short = short.map((p, k) => (k === i + 1 ? b : p));
  }
  return out;
}

/**
 * Two Bézier curve values (stride 6) with the same number of points, so that each point of one
 * belongs to a point of the other and they can be mixed one by one. The curve with fewer points
 * gets the others' extra points on its own line (an exact cut: its shape does not change), each
 * at the same share of the way between its neighbours; points belong together in order, ends with
 * ends, at the least distance across. A key put between two such curves therefore continues the
 * same motion. This is SandBox's own rule: what VEGAS does between curves of different numbers of
 * points is not established.
 */
export function matchCurves(a: readonly number[], b: readonly number[]): [number[], number[]] {
  if (a.length === b.length || a.length < 12 || b.length < 12) return [[...a], a.length === b.length ? [...b] : [...a]];
  const [p, q] = [curvePoints(a, 6), curvePoints(b, 6)];
  // Not curves over x (masks' closed paths): held until the next key.
  if (![p, q].every((c) => c.every((v, i) => i === 0 || v.x >= c[i - 1].x))) return [[...a], [...a]];
  return p.length < q.length ? [flattenCurve(withPointsOf(p, q), 6), [...b]] : [[...a], flattenCurve(withPointsOf(q, p), 6)];
}

/** Whether a list of numbers is a Bézier curve over x (stride 6): whole points, x never falling. */
export function isCurve(v: readonly number[]): boolean {
  if (v.length < 12 || v.length % 6) return false;
  for (let i = 6; i < v.length; i += 6) if (!(v[i] >= v[i - 6])) return false;
  return true;
}

/** A handle as VEGAS keeps it: its reach across as a share of the way to the neighbour, and its slope (null: straight up or down). */
interface ShareHandle { share: number; slope: number | null }
const shareOf = (dx: number, dy: number, gap: number): ShareHandle | null => (gap > 1e-12 && (Math.abs(dx) > 1e-9 || Math.abs(dy) < 1e-9) ? { share: Math.abs(dx) / gap, slope: Math.abs(dx) > 1e-9 ? dy / dx : null } : null);

/**
 * Two curve values mixed as VEGAS moves between the keyframes of its Color Curves (0.2.7). Points
 * go straight from place to place; a handle keeps its share of the way to the neighbouring point
 * and its slope, each mixed on its own, so it grows and shrinks with the gap it lies in. A curve
 * of two points next to one of more has the others' extra points all in the middle of its one
 * segment, with handles of no length along the line there.
 *
 * Measured on the green curve of CoolVEGReplace's last event (seven points to two over 2.7 s),
 * read back from the owner's VEGAS render: 91 % of the samples within 8 of 255. Curves of unequal
 * numbers of points where the shorter has three or more were in no render (`matchCurves` decides),
 * and the same event's red and blue curves, whose handles stand straight up, are not matched by this.
 */
export function mixCurves(a: readonly number[], b: readonly number[], p: number): number[] {
  let [P, Q] = [curvePoints(a, 6), curvePoints(b, 6)];
  if (P.length !== Q.length) {
    const short = P.length < Q.length ? P : Q;
    if (short.length === 2) {
      const n = Math.max(P.length, Q.length);
      const [u, v] = short;
      const [, mid] = cutSegment(u, v, (u.x + v.x) / 2);
      const slope = Math.abs(mid.outX) > 1e-9 ? mid.outY / mid.outX : 0;
      // No length, but a direction: kept as a handle too short to matter.
      const e = 1e-7;
      const extra: CurvePoint = { x: mid.x, y: mid.y, inX: -e, inY: -e * slope, outX: e, outY: e * slope };
      const full = [u, ...Array.from({ length: n - 2 }, () => extra), v];
      if (short === P) P = full; else Q = full;
    } else {
      const [x, y] = matchCurves(a, b);
      [P, Q] = [curvePoints(x, 6), curvePoints(y, 6)];
    }
  }
  const n = P.length;
  const out = P.map((c, i): CurvePoint => ({ ...c, x: c.x + (Q[i].x - c.x) * p, y: c.y + (Q[i].y - c.y) * p }));
  const lerp = (u: number, v: number) => u + (v - u) * p;
  const side = (i: number, j: number, dx: 'inX' | 'outX', dy: 'inY' | 'outY') => {
    const gap = (c: CurvePoint[]) => (j < 0 || j >= n ? 0 : Math.abs(c[j].x - c[i].x));
    const [s, t] = [shareOf(P[i][dx], P[i][dy], gap(P)), shareOf(Q[i][dx], Q[i][dy], gap(Q))];
    // The extra points lie on one another: their handles have no gap to be a share of.
    const u = s ?? (gap(P) <= 1e-12 ? { share: 0, slope: Math.abs(P[i][dx]) > 0 ? P[i][dy] / P[i][dx] : null } : null);
    const v = t ?? (gap(Q) <= 1e-12 ? { share: 0, slope: Math.abs(Q[i][dx]) > 0 ? Q[i][dy] / Q[i][dx] : null } : null);
    if (!u || !v || j < 0 || j >= n) { out[i][dx] = lerp(P[i][dx], Q[i][dx]); out[i][dy] = lerp(P[i][dy], Q[i][dy]); return; }
    const slope = lerp(u.slope ?? v.slope ?? 0, v.slope ?? u.slope ?? 0);
    const reach = lerp(u.share, v.share) * gap(out) * (dx === 'inX' ? -1 : 1);
    out[i][dx] = reach;
    out[i][dy] = reach * slope;
  };
  for (let i = 0; i < n; i++) { side(i, i - 1, 'inX', 'inY'); side(i, i + 1, 'outX', 'outY'); }
  return flattenCurve(out, 6);
}
