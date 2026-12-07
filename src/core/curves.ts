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

/** The curve sampled at `n` evenly spaced x from `x0` to `x1` (a lookup table). */
export function curveTable(points: readonly CurvePoint[], bezier: boolean, x0: number, x1: number, n: number): Float32Array {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = curveAt(points, x0 + ((x1 - x0) * i) / (n - 1), bezier);
  return out;
}
