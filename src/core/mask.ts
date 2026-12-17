/**
 * Pan/Crop masks (0.2.3): cubic Bézier paths in source pixels on their own
 * keyframe lane, and what they keep of each pixel.
 *
 * Geometry. A path's segment from anchor A to the next anchor B is the cubic
 * Bézier with control points A, A + A.out, B + B.in, B. A closed path also
 * runs from its last anchor back to its first. Anchors are positions in the
 * Pan/Crop's reference coordinates (`PanCrop.ref`, else the source's own), so
 * replacing media maps masks exactly like the box and never rewrites them.
 *
 * Animation. Keys (`MaskKey`) hold every path's whole state. Between two keys
 * a path is matched by its id and its anchors by theirs, never by position in
 * a list: when both keys have the path with the same anchors in the same
 * order, positions, handles, opacity and feather amount interpolate along the
 * key's curve (`anim.ts`, exact subdivision included); everything discrete
 * (mode, feather kind, anti-aliasing, closed) changes exactly at the next key.
 * When the anchors differ (a path drawn or edited at one key only, or a
 * native mask whose anchors change), the earlier key's shape holds until the
 * next key — a deterministic fallback, never an invented correspondence. A
 * path missing from the earlier key appears at the key that has it.
 *
 * Coverage. Paths combine in order (the composition BananaV b90f413 reports
 * matching VEGAS renders; not compared here): the result starts empty, or
 * full when the first active path is negative; a positive path adds what it
 * covers times its opacity, a negative path takes it away, clamped to 0–1.
 * Disabled paths, open paths and paths of fewer than two anchors mask
 * nothing; an enabled mask with no active path leaves the event unmasked.
 * Fill is even-odd. Anti-aliased edges are exact horizontal coverage over
 * eight sub-rows per pixel; without anti-aliasing a pixel is in or out by its
 * centre. Feathering (SandBox's own model): a Gaussian whose reach (where it
 * falls to 1/255) is the feather distance blurs the filled path — Both as it
 * is (the edge at half), Out doubled and clamped (full inside, fading
 * outside), In doubled minus one (nothing outside, fading inside).
 */

import type { AnchorKind, Interp, MaskAnchor, MaskFeather, MaskKey, MaskMode, MaskPath, PanCrop, PanMask } from './model.ts';
import { insertKey, keyBefore, progress, removeKeys, setInterp, shiftKeys } from './anim.ts';
import { refMapping } from './pancrop.ts';
import type { Ticks } from './time.ts';

/** Bounds on a mask (project files are refused beyond them). */
export const MASK_BOUNDS = { keys: 2000, paths: 64, anchors: 2000, total: 250_000 };
export const MASK_MODES: readonly MaskMode[] = ['positive', 'negative', 'disabled'];
export const MASK_FEATHERS: readonly MaskFeather[] = ['none', 'in', 'out', 'both'];
export const ANCHOR_KINDS: readonly AnchorKind[] = ['corner', 'smooth', 'even', 'split'];
export const MAX_FEATHER = 0.5;

/** A cubic Bézier's control points. */
export type Cubic = [number, number, number, number, number, number, number, number];

// Construction

let counter = 0;
/** A new id unique within its mask (paths and anchors): short, letters and digits. */
export function maskId(taken: ReadonlySet<string> = new Set()): string {
  let id: string;
  do id = `m${(Date.now() % 1e9).toString(36)}${(counter++).toString(36)}`; while (taken.has(id));
  return id;
}

export function anchor(id: string, x: number, y: number, kind: AnchorKind = 'corner', ix = 0, iy = 0, ox = 0, oy = 0): MaskAnchor {
  return { id, x, y, ix, iy, ox, oy, kind };
}

export function newPath(id: string, anchors: MaskAnchor[], closed = true): MaskPath {
  return { id, closed, mode: 'positive', opacity: 1, feather: 'none', featherAmount: 0, antialias: true, anchors };
}

/** A rectangle from corner (x0, y0) to (x1, y1), clockwise from the top left. */
export function rectanglePath(id: string, x0: number, y0: number, x1: number, y1: number): MaskPath {
  const [l, r] = x0 <= x1 ? [x0, x1] : [x1, x0];
  const [t, b] = y0 <= y1 ? [y0, y1] : [y1, y0];
  return newPath(id, [anchor('1', l, t), anchor('2', r, t), anchor('3', r, b), anchor('4', l, b)]);
}

/** The handle length that makes four cubic Béziers a circle (within 0.03 %). */
export const KAPPA = 0.5522847498307936;

/** An ellipse inscribed in the box from (x0, y0) to (x1, y1): four even anchors, top first, clockwise. */
export function ellipsePath(id: string, x0: number, y0: number, x1: number, y1: number): MaskPath {
  const cx = (x0 + x1) / 2;
  const cy = (y0 + y1) / 2;
  const rx = Math.abs(x1 - x0) / 2;
  const ry = Math.abs(y1 - y0) / 2;
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return newPath(id, [
    anchor('1', cx, cy - ry, 'even', -kx, 0, kx, 0),
    anchor('2', cx + rx, cy, 'even', 0, -ky, 0, ky),
    anchor('3', cx, cy + ry, 'even', kx, 0, -kx, 0),
    anchor('4', cx - rx, cy, 'even', 0, ky, 0, -ky),
  ]);
}

// Geometry

/** The segment from anchor `i` to the next (wrapping for closed paths). */
export function segment(path: MaskPath, i: number): Cubic {
  const a = path.anchors[i];
  const b = path.anchors[(i + 1) % path.anchors.length];
  return [a.x, a.y, a.x + a.ox, a.y + a.oy, b.x + b.ix, b.y + b.iy, b.x, b.y];
}

/** How many segments a path has. */
export const segmentCount = (path: MaskPath): number => (path.anchors.length < 2 ? 0 : path.closed ? path.anchors.length : path.anchors.length - 1);

/** The point at `t` of a cubic. */
export function cubicPoint(c: Cubic, t: number): [number, number] {
  const u = 1 - t;
  const a = u * u * u;
  const b = 3 * u * u * t;
  const d = 3 * u * t * t;
  const e = t * t * t;
  return [a * c[0] + b * c[2] + d * c[4] + e * c[6], a * c[1] + b * c[3] + d * c[5] + e * c[7]];
}

/** De Casteljau: the cubic split at `t` into two that trace it exactly. */
export function splitCubic(c: Cubic, t: number): [Cubic, Cubic] {
  const l = (p: number, q: number) => p + (q - p) * t;
  const x01 = l(c[0], c[2]), y01 = l(c[1], c[3]);
  const x12 = l(c[2], c[4]), y12 = l(c[3], c[5]);
  const x23 = l(c[4], c[6]), y23 = l(c[5], c[7]);
  const xa = l(x01, x12), ya = l(y01, y12);
  const xb = l(x12, x23), yb = l(y12, y23);
  const xm = l(xa, xb), ym = l(ya, yb);
  return [[c[0], c[1], x01, y01, xa, ya, xm, ym], [xm, ym, xb, yb, x23, y23, c[6], c[7]]];
}

const flatEnough = (c: Cubic, tol2: number): boolean => {
  // The control points' distance from the chord bounds the curve's deviation.
  const dx = c[6] - c[0];
  const dy = c[7] - c[1];
  const len2 = dx * dx + dy * dy;
  const dist2 = (px: number, py: number) => {
    if (len2 < 1e-18) return (px - c[0]) ** 2 + (py - c[1]) ** 2;
    const cr = (px - c[0]) * dy - (py - c[1]) * dx;
    return (cr * cr) / len2;
  };
  return dist2(c[2], c[3]) <= tol2 && dist2(c[4], c[5]) <= tol2;
};

/**
 * Appends the cubic's points after its start to `out` (x, y pairs), by
 * adaptive subdivision until each piece is within `tol` of its chord. Depth is
 * bounded (at most 2^12 pieces), so degenerate or enormous input stays cheap.
 */
export function flattenCubic(c: Cubic, tol: number, out: number[], depth = 0): void {
  if (depth >= 12 || flatEnough(c, tol * tol)) { out.push(c[6], c[7]); return; }
  const [a, b] = splitCubic(c, 0.5);
  flattenCubic(a, tol, out, depth + 1);
  flattenCubic(b, tol, out, depth + 1);
}

/** The path as a polygon (x, y pairs; closed paths without repeating the first point). */
export function flattenPath(path: MaskPath, tol: number): number[] {
  const n = segmentCount(path);
  if (!n) return path.anchors.length ? [path.anchors[0].x, path.anchors[0].y] : [];
  const out = [path.anchors[0].x, path.anchors[0].y];
  for (let i = 0; i < n; i++) flattenCubic(segment(path, i), tol, out);
  if (path.closed) out.length -= 2; // the last point is the first again
  return out;
}

/** The bounding box of a path's curve (from its control points: never smaller than the curve). */
export function pathBounds(path: MaskPath): [number, number, number, number] | null {
  if (!path.anchors.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const a of path.anchors) {
    for (const [x, y] of [[a.x, a.y], [a.x + a.ix, a.y + a.iy], [a.x + a.ox, a.y + a.oy]]) {
      if (x < x0) x0 = x; if (x > x1) x1 = x;
      if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  return [x0, y0, x1, y1];
}

/** The point on a path nearest to (x, y): segment index, parameter and distance (sampled, then refined). */
export function nearestOnPath(path: MaskPath, x: number, y: number): { segment: number; t: number; d: number; x: number; y: number } | null {
  const n = segmentCount(path);
  let best: { segment: number; t: number; d: number; x: number; y: number } | null = null;
  for (let i = 0; i < n; i++) {
    const c = segment(path, i);
    let bt = 0, bd = Infinity;
    const N = 48;
    for (let k = 0; k <= N; k++) {
      const [px, py] = cubicPoint(c, k / N);
      const d = (px - x) ** 2 + (py - y) ** 2;
      if (d < bd) { bd = d; bt = k / N; }
    }
    // Refine by ternary search around the best sample.
    let lo = Math.max(0, bt - 1 / N), hi = Math.min(1, bt + 1 / N);
    for (let it = 0; it < 30; it++) {
      const m1 = lo + (hi - lo) / 3, m2 = hi - (hi - lo) / 3;
      const p1 = cubicPoint(c, m1), p2 = cubicPoint(c, m2);
      if ((p1[0] - x) ** 2 + (p1[1] - y) ** 2 < (p2[0] - x) ** 2 + (p2[1] - y) ** 2) hi = m2; else lo = m1;
    }
    const t = (lo + hi) / 2;
    const [px, py] = cubicPoint(c, t);
    const d = Math.hypot(px - x, py - y);
    if (!best || d < best.d) best = { segment: i, t, d, x: px, y: py };
  }
  return best;
}

/** Whether (x, y) is inside a closed path (even-odd, on its polygon at `tol`). */
export function insidePath(path: MaskPath, x: number, y: number, tol = 0.25): boolean {
  if (!path.closed || path.anchors.length < 2) return false;
  const poly = flattenPath(path, tol);
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** An affine map [a, b, c, d, e, f]: (x, y) → (a x + c y + e, b x + d y + f). */
export type Affine = [number, number, number, number, number, number];

/** The path moved by an affine map: points by all of it, handles by its linear part, so the curve maps exactly. */
export function transformPath(path: MaskPath, m: Affine, only?: ReadonlySet<string>): MaskPath {
  const [a, b, c, d, e, f] = m;
  return {
    ...path,
    anchors: path.anchors.map((p) => (only && !only.has(p.id) ? p : {
      ...p,
      x: a * p.x + c * p.y + e, y: b * p.x + d * p.y + f,
      ix: a * p.ix + c * p.iy, iy: b * p.ix + d * p.iy,
      ox: a * p.ox + c * p.oy, oy: b * p.ox + d * p.oy,
    })),
  };
}

/** Translation, scaling about (cx, cy) and rotation (degrees, clockwise with y down) about it. */
export function affineAbout(cx: number, cy: number, sx: number, sy: number, degrees: number, dx = 0, dy = 0): Affine {
  const r = (degrees * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  const a = cos * sx, b = sin * sx, c = -sin * sy, d = cos * sy;
  return [a, b, c, d, cx + dx - (a * cx + c * cy), cy + dy - (b * cx + d * cy)];
}

/**
 * The path with an anchor inserted at `t` of segment `i`, splitting it
 * exactly (de Casteljau): the curve is unchanged; the neighbours' handles
 * shorten and the new anchor gets handles in line (a straight segment stays
 * straight and the new anchor is a corner).
 */
export function splitSegment(path: MaskPath, i: number, t: number, id: string): MaskPath {
  const n = path.anchors.length;
  const c = segment(path, i);
  const [l, r] = splitCubic(c, t);
  const straight = isStraight(path.anchors[i], path.anchors[(i + 1) % n]);
  const a = path.anchors[i];
  const b = path.anchors[(i + 1) % n];
  const na: MaskAnchor = straight
    ? anchor(id, l[6], l[7], 'corner')
    : { id, x: l[6], y: l[7], ix: l[4] - l[6], iy: l[5] - l[7], ox: r[2] - r[0], oy: r[3] - r[1], kind: 'smooth' };
  const anchors = path.anchors.slice();
  anchors[i] = straight ? a : { ...a, ox: l[2] - l[0], oy: l[3] - l[1] };
  const j = (i + 1) % n;
  anchors[j] = straight ? b : { ...b, ix: r[4] - r[6], iy: r[5] - r[7] };
  anchors.splice(i + 1, 0, na);
  return { ...path, anchors };
}

const isStraight = (a: MaskAnchor, b: MaskAnchor) => a.ox === 0 && a.oy === 0 && b.ix === 0 && b.iy === 0;

/**
 * Moves one handle of an anchor to (hx, hy) relative to its point, keeping
 * the anchor's kind: `smooth` turns the other handle in line (its length
 * kept), `even` mirrors it, `split` leaves it, and a `corner` becomes
 * `even` (pulling a handle out of a corner draws a smooth curve, as the pen does).
 */
export function setHandle(a: MaskAnchor, which: 'in' | 'out', hx: number, hy: number, kind: AnchorKind = a.kind): MaskAnchor {
  const k: AnchorKind = kind === 'corner' ? 'even' : kind;
  const other = which === 'in' ? [a.ox, a.oy] : [a.ix, a.iy];
  let ox = other[0], oy = other[1];
  const len = Math.hypot(hx, hy);
  if (k === 'even') { ox = -hx; oy = -hy; }
  else if (k === 'smooth' && len > 1e-12) {
    const ol = Math.hypot(ox, oy);
    ox = (-hx / len) * ol;
    oy = (-hy / len) * ol;
  }
  return which === 'in' ? { ...a, ix: hx, iy: hy, ox, oy, kind: k } : { ...a, ox: hx, oy: hy, ix: ox, iy: oy, kind: k };
}

/** An anchor turned into `kind`: a corner loses its handles; smooth lines them up (lengths kept), even also makes them equally long. */
export function setAnchorKind(a: MaskAnchor, kind: AnchorKind): MaskAnchor {
  if (kind === 'corner') return { ...a, ix: 0, iy: 0, ox: 0, oy: 0, kind };
  if (kind === 'split') return { ...a, kind };
  const lo = Math.hypot(a.ox, a.oy);
  const li = Math.hypot(a.ix, a.iy);
  if (lo < 1e-12 && li < 1e-12) return { ...a, kind };
  // The direction of the longer handle wins.
  const [dx, dy] = lo >= li ? [a.ox / lo, a.oy / lo] : [-a.ix / li, -a.iy / li];
  const out = kind === 'even' ? (lo + li) / 2 : lo;
  const inn = kind === 'even' ? (lo + li) / 2 : li;
  return { ...a, kind, ox: dx * out, oy: dy * out, ix: -dx * inn, iy: -dy * inn };
}

// Animation

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/** Whether two paths have the same anchors (ids, in order): only then do they interpolate. */
export function sameTopology(a: MaskPath, b: MaskPath): boolean {
  if (a.anchors.length !== b.anchors.length) return false;
  for (let i = 0; i < a.anchors.length; i++) if (a.anchors[i].id !== b.anchors[i].id) return false;
  return true;
}

function mixPath(a: MaskPath, b: MaskPath, u: number): MaskPath {
  if (u <= 0 || !sameTopology(a, b)) return a;
  return {
    ...a,
    opacity: lerp(a.opacity, b.opacity, u),
    featherAmount: lerp(a.featherAmount, b.featherAmount, u),
    anchors: a.anchors.map((p, i) => {
      const q = b.anchors[i];
      return { ...p, x: lerp(p.x, q.x, u), y: lerp(p.y, q.y, u), ix: lerp(p.ix, q.ix, u), iy: lerp(p.iy, q.iy, u), ox: lerp(p.ox, q.ox, u), oy: lerp(p.oy, q.oy, u) };
    }),
  };
}

/** The paths at animation time `t` (in the keys' coordinates). */
export function evalMask(m: PanMask, t: Ticks): MaskPath[] {
  const keys = m.keys;
  const i = keyBefore(keys, t);
  if (i < 0) return keys[0].paths;
  if (i >= keys.length - 1) return keys[keys.length - 1].paths;
  const a = keys[i];
  const b = keys[i + 1];
  const u = progress(a, (t - a.time) / (b.time - a.time));
  if (u === 0) return a.paths;
  return a.paths.map((p) => {
    const q = b.paths.find((x) => x.id === p.id);
    return q ? mixPath(p, q, u) : p;
  });
}

/** Whether paths of this list (as evaluated) mask anything at all. */
export const activePath = (p: MaskPath): boolean => p.closed && p.mode !== 'disabled' && p.anchors.length >= 2;

/** Whether a mask can change the picture (switched on and some key has an active path). */
export function maskInEffect(m: PanMask | undefined): m is PanMask {
  return !!m && m.enabled && m.keys.some((k) => k.paths.some(activePath));
}

/** Whether a mask changes nothing: no mask, switched off, or no active path anywhere. */
export const maskInert = (m: PanMask | undefined): boolean => !maskInEffect(m);

/** The mask's paths moved from the reference picture `ref` onto the current source `src` (as the Pan/Crop box is: `pancrop.ts`). */
export function pathsToSource(paths: readonly MaskPath[], ref: [number, number] | undefined, src: [number, number], fit?: PanCrop['fit']): MaskPath[] {
  if (!ref || (ref[0] === src[0] && ref[1] === src[1])) return paths as MaskPath[];
  const { kx, ky, ox, oy } = refMapping(ref, src, fit);
  return paths.map((p) => transformPath(p, [1 / kx, 0, 0, 1 / ky, -ox / kx, -oy / ky]));
}

/** Inverse of `pathsToSource`: current source coordinates back to the reference picture's. */
export function pathsToRef(paths: readonly MaskPath[], ref: [number, number] | undefined, src: [number, number], fit?: PanCrop['fit']): MaskPath[] {
  if (!ref || (ref[0] === src[0] && ref[1] === src[1])) return paths as MaskPath[];
  const { kx, ky, ox, oy } = refMapping(ref, src, fit);
  return paths.map((p) => transformPath(p, [kx, 0, 0, ky, ox, oy]));
}

/** What the renderer needs of a mask at one time: its active paths in source pixels and how to apply them. */
export interface MaskState {
  applyToFx: boolean;
  /** The paths in order, in current source pixels (inactive ones left out, except where they matter: none). */
  paths: MaskPath[];
  /** Source pixels per unit of feather amount: the reference picture's shorter side, in current source pixels. */
  featherBase: number;
}

/** The mask of a Pan/Crop at animation time `t` for the current source size, or null when it changes nothing. */
export function maskAt(pc: PanCrop, t: Ticks, src: [number, number]): MaskState | null {
  const m = pc.mask;
  if (!maskInEffect(m)) return null;
  const paths = evalMask(m, t).filter(activePath);
  if (!paths.length) return null;
  return { applyToFx: m.applyToFx, paths: pathsToSource(paths, pc.ref, src, pc.fit), featherBase: featherBase(pc, src) };
}

/** Source pixels per unit of feather amount: the reference picture's shorter side as it lands on the source (stretched: the source's own). */
export function featherBase(pc: PanCrop, src: [number, number]): number {
  const ref = pc.ref ?? src;
  return pc.fit === 'stretch' ? Math.min(src[0], src[1]) : Math.min(ref[0], ref[1]) / refMapping(ref, src).kx;
}

/** A key for a mask state's pixels (the texture cache's version). */
export function maskSignature(s: MaskState): string {
  return `${s.applyToFx ? 1 : 0}|${s.featherBase}|${s.paths.map((p) => `${p.mode[0]}${p.feather[0]}${p.antialias ? 1 : 0}${p.opacity}/${p.featherAmount}:${p.anchors.map((a) => `${a.x},${a.y},${a.ix},${a.iy},${a.ox},${a.oy}`).join(';')}`).join('|')}`;
}

// Editing (pure; one undo step is the caller's edit)

const withKeys = (m: PanMask, keys: MaskKey[]): PanMask => ({ ...m, keys });

/** A new mask holding `paths` statically at `t`. */
export function createMask(t: Ticks, paths: MaskPath[] = []): PanMask {
  return { enabled: true, applyToFx: false, keys: [{ time: t, interp: 'linear', paths }] };
}

/**
 * Adds a key at `t` holding the mask as shown there, splitting its segment
 * exactly (the motion does not change); no-op where one exists. Used by
 * "add keyframe" and by splits (the right half's first frame).
 */
export function addMaskKey(m: PanMask, t: Ticks): PanMask {
  if (m.keys.some((k) => k.time === t)) return m;
  const paths = evalMask(m, t);
  const keys = insertKey(m.keys, t, () => 0, (base) => base).map((k) => (k.time === t ? { ...k, paths } : k));
  return withKeys(m, keys);
}

export function removeMaskKeys(m: PanMask, times: ReadonlySet<Ticks>): PanMask {
  const keys = removeKeys(m.keys, times);
  return keys.length === m.keys.length ? m : withKeys(m, keys);
}

export function shiftMaskKeys(m: PanMask, times: ReadonlySet<Ticks>, delta: Ticks): PanMask {
  return withKeys(m, shiftKeys(m.keys, times, delta));
}

export function setMaskInterp(m: PanMask, times: ReadonlySet<Ticks>, interp: Interp): PanMask {
  return withKeys(m, setInterp(m.keys, times, interp));
}

/**
 * Edits the paths at `t`: a single key is a static mask and is edited
 * wherever the cursor is; once animated, the key at `t` is edited, or a new
 * one is made there first (exactly, as `addMaskKey`). `fn` gets the paths as
 * shown at `t` and returns them changed.
 */
export function writeMaskAt(m: PanMask, t: Ticks, fn: (paths: MaskPath[]) => MaskPath[]): PanMask {
  const target = m.keys.length === 1 ? m : addMaskKey(m, t);
  const i = target.keys.length === 1 ? 0 : target.keys.findIndex((k) => k.time === t);
  const keys = target.keys.slice();
  keys[i] = { ...keys[i], paths: fn(keys[i].paths) };
  return withKeys(target, keys);
}

/**
 * Changes a path at every key (its topology, or a setting that is the same
 * all along: mode, feather kind, anti-aliasing, closing): `fn` gets each
 * key's version of the path; keys without it are untouched.
 */
export function editPathAllKeys(m: PanMask, pathId: string, fn: (p: MaskPath, key: MaskKey) => MaskPath | null): PanMask {
  return withKeys(m, m.keys.map((k) => {
    if (!k.paths.some((p) => p.id === pathId)) return k;
    const paths = k.paths.flatMap((p) => { if (p.id !== pathId) return [p]; const q = fn(p, k); return q ? [q] : []; });
    return { ...k, paths };
  }));
}

/** Adds a path at every key (the same shape all along), after the others. */
export function addPath(m: PanMask, path: MaskPath): PanMask {
  return withKeys(m, m.keys.map((k) => ({ ...k, paths: [...k.paths, path] })));
}

export function removePath(m: PanMask, pathId: string): PanMask {
  return editPathAllKeys(m, pathId, () => null);
}

/**
 * Inserts an anchor into segment `seg` of a path at `t`, at every key that
 * has the path with the same anchors: each key's own segment is split at the
 * same parameter, so every keyframe keeps its shape and the new anchor moves
 * with the curve. Keys whose anchors differ (topology already changed) get it
 * on their own matching segment when both its ends exist there; otherwise
 * they are left as they are.
 */
export function insertAnchor(m: PanMask, pathId: string, afterAnchor: string, t: number, id: string): PanMask {
  return editPathAllKeys(m, pathId, (p) => {
    const i = p.anchors.findIndex((a) => a.id === afterAnchor);
    if (i < 0 || i >= segmentCount(p)) return p;
    return splitSegment(p, i, t, id);
  });
}

/** Removes anchors from a path at every key; a path left with no anchor is removed. */
export function removeAnchors(m: PanMask, pathId: string, ids: ReadonlySet<string>): PanMask {
  return editPathAllKeys(m, pathId, (p) => {
    const anchors = p.anchors.filter((a) => !ids.has(a.id));
    return anchors.length ? { ...p, anchors, closed: p.closed && anchors.length >= 2 } : null;
  });
}

/** Every id in a mask (paths and anchors), to make new ones unique. */
export function maskIds(m: PanMask | undefined): Set<string> {
  const out = new Set<string>();
  for (const k of m?.keys ?? []) for (const p of k.paths) { out.add(p.id); for (const a of p.anchors) out.add(a.id); }
  return out;
}

/** The anchors of a mask across its keys (for bounds). */
export const anchorTotal = (m: PanMask): number => m.keys.reduce((n, k) => n + k.paths.reduce((q, p) => q + p.anchors.length, 0), 0);

// Coverage

/** A coverage picture: `w` × `h` values in 0–1, rows from the top. */
export interface Coverage { data: Float32Array; w: number; h: number }

/** Sub-rows per pixel for anti-aliased edges. */
const SUBROWS = 8;

/**
 * Fills a polygon (x, y pairs, in raster pixels) into `out` (zeroed) by the
 * even-odd rule: each of `rows` sub-rows per pixel adds its exact horizontal
 * coverage; with one row, a pixel is filled when its centre is inside.
 */
export function fillPolygon(poly: Float64Array | number[], out: Float32Array, w: number, h: number, rows: number): void {
  const n = poly.length >> 1;
  if (n < 2) return;
  // Edges, y0 < y1, with their direction-free x at y and slope.
  const ex0: number[] = [], ey0: number[] = [], ey1: number[] = [], edx: number[] = [];
  let ymin = Infinity, ymax = -Infinity;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    let x0 = poly[2 * i], y0 = poly[2 * i + 1], x1 = poly[2 * j], y1 = poly[2 * j + 1];
    if (y0 === y1) continue;
    if (y0 > y1) { [x0, x1] = [x1, x0]; [y0, y1] = [y1, y0]; }
    ex0.push(x0); ey0.push(y0); ey1.push(y1); edx.push((x1 - x0) / (y1 - y0));
    if (y0 < ymin) ymin = y0;
    if (y1 > ymax) ymax = y1;
  }
  if (!ex0.length) return;
  const order = ex0.map((_, i) => i).sort((a, b) => ey0[a] - ey0[b]);
  const r0 = Math.max(0, Math.floor(ymin));
  const r1 = Math.min(h, Math.ceil(ymax));
  const acc = new Float32Array(w + 2);
  const diff = new Float32Array(w + 2);
  const xs: number[] = [];
  let active: number[] = [];
  let next = 0;
  const wS = 1 / rows;
  for (let row = r0; row < r1; row++) {
    acc.fill(0);
    diff.fill(0);
    let any = false;
    for (let s = 0; s < rows; s++) {
      const y = row + (s + 0.5) / rows;
      while (next < order.length && ey0[order[next]] <= y) active.push(order[next++]);
      active = active.filter((e) => ey1[e] > y);
      xs.length = 0;
      for (const e of active) if (ey0[e] <= y) xs.push(ex0[e] + (y - ey0[e]) * edx[e]);
      if (xs.length < 2) continue;
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        let xa = xs[k], xb = xs[k + 1];
        if (rows === 1) {
          // By pixel centres: pixels i with i + 0.5 in [xa, xb).
          const ia = Math.max(0, Math.ceil(xa - 0.5));
          const ib = Math.min(w, Math.ceil(xb - 0.5));
          if (ib > ia) { diff[ia] += 1; diff[ib] -= 1; any = true; }
          continue;
        }
        xa = Math.max(0, Math.min(w, xa));
        xb = Math.max(0, Math.min(w, xb));
        if (xb <= xa) continue;
        any = true;
        const ia = Math.floor(xa);
        const ib = Math.floor(xb);
        if (ia === ib) { acc[ia] += (xb - xa) * wS; continue; }
        acc[ia] += (ia + 1 - xa) * wS;
        diff[ia + 1] += wS;
        diff[ib] -= wS;
        if (ib < w) acc[ib] += (xb - ib) * wS;
      }
    }
    if (!any) continue;
    let run = 0;
    const base = row * w;
    for (let x = 0; x < w; x++) {
      run += diff[x];
      const v = run + acc[x];
      out[base + x] = v > 1 ? 1 : v < 0 ? 0 : v;
    }
  }
}

/** A raster window: columns x0 ≤ x < x1, rows y0 ≤ y < y1. */
export type Window = [number, number, number, number];

/** The three box widths (odd) approximating a Gaussian of standard deviation `sigma` (Kovesi). */
function boxSizes(sigma: number): number[] {
  const n = 3;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / n + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const wu = wl + 2;
  const m = Math.round((12 * sigma * sigma - n * wl * wl - 4 * n * wl - 3 * n) / (-4 * wl - 4));
  return [0, 1, 2].map((i) => (i < m ? wl : wu));
}

/** How far `gaussianBlur` spreads a value (the three box radii together), in pixels. */
export function blurSpread(sigma: number): number {
  return sigma > 0.2 ? boxSizes(sigma).reduce((t, s) => t + ((s - 1) >> 1), 0) : 0;
}

/**
 * Three box blurs approximating a Gaussian of standard deviation `sigma`
 * (Kovesi's widths), horizontally and vertically, in place; outside the
 * picture counts as zero. Linear time whatever the radius.
 *
 * `bounds` (0.2.3): where the non-zero values are. Only that window, grown by
 * the blur's spread and clipped to the picture, is processed; everything
 * outside it is zero before and after. Inside, the arithmetic is the same as
 * over the whole picture (the running sums only skip zeros); outside, the
 * whole-picture sums could leave rounding residue (around 1e-8) where this
 * gives exact zeros. Returns the window that may now hold non-zero values.
 */
export function gaussianBlur(data: Float32Array, w: number, h: number, sigma: number, bounds: Window = [0, 0, w, h]): Window {
  if (!(sigma > 0.2)) return bounds;
  const sizes = boxSizes(sigma);
  const spread = blurSpread(sigma);
  const x0 = Math.max(0, bounds[0] - spread), x1 = Math.min(w, bounds[2] + spread);
  const y0 = Math.max(0, bounds[1] - spread), y1 = Math.min(h, bounds[3] + spread);
  if (x1 <= x0 || y1 <= y0) return [x0, y0, x0, y0];
  const cw = x1 - x0, ch = y1 - y0;
  const len = Math.max(cw, ch);
  const line = new Float32Array(len);
  const tmp = new Float32Array(len);
  const box = (src: Float32Array, dst: Float32Array, n: number, r: number) => {
    // Running sum over [i − r, i + r], zero outside.
    let sum = 0;
    for (let i = 0; i < Math.min(r, n); i++) sum += src[i];
    const k = 1 / (2 * r + 1);
    for (let i = 0; i < n; i++) {
      const add = i + r;
      const sub = i - r - 1;
      if (add < n) sum += src[add];
      if (sub >= 0) sum -= src[sub];
      dst[i] = sum * k;
    }
  };
  // Rows outside the bounds are zero and stay zero through the horizontal pass.
  for (let y = Math.max(0, bounds[1]); y < Math.min(h, bounds[3]); y++) {
    const o = y * w + x0;
    for (let x = 0; x < cw; x++) line[x] = data[o + x];
    for (const s of sizes) { box(line, tmp, cw, (s - 1) >> 1); line.set(tmp.subarray(0, cw)); }
    for (let x = 0; x < cw; x++) data[o + x] = line[x];
  }
  for (let x = x0; x < x1; x++) {
    for (let y = 0; y < ch; y++) line[y] = data[(y0 + y) * w + x];
    for (const s of sizes) { box(line, tmp, ch, (s - 1) >> 1); line.set(tmp.subarray(0, ch)); }
    for (let y = 0; y < ch; y++) data[(y0 + y) * w + x] = line[y];
  }
  return [x0, y0, x1, y1];
}

/** `fn` for every index of a raster window, row by row. */
function forWindow(win: Window, w: number, fn: (i: number) => void): void {
  for (let y = win[1]; y < win[3]; y++) for (let i = y * w + win[0], end = y * w + win[2]; i < end; i++) fn(i);
}

/** The Gaussian whose reach (where it falls to 1/255 of its peak) is `r`. */
export const featherSigma = (r: number): number => r / Math.sqrt(2 * Math.log(255));

/**
 * What a mask keeps of each pixel of a `w` × `h` raster covering the source
 * picture `src` (source pixels × w / src[0] horizontally, × h / src[1]
 * vertically): 0 removes the pixel, 1 keeps it.
 */
export function maskCoverage(state: MaskState, src: [number, number], w: number, h: number): Coverage {
  const sx = w / src[0];
  const sy = h / src[1];
  const out = new Float32Array(w * h);
  const tmp = new Float32Array(w * h);
  let first = true;
  for (const p of state.paths) {
    if (!activePath(p)) continue;
    const negative = p.mode === 'negative';
    if (first && negative) out.fill(1);
    first = false;
    if (!(p.opacity > 0)) continue;
    const poly = flattenPath(p, 0.2 / Math.max(sx, sy, 1e-9));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (let i = 0; i < poly.length; i += 2) {
      const x = (poly[i] *= sx), y = (poly[i + 1] *= sy);
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
    }
    // Every pixel the fill can touch lies in this window (0.2.3: the blur and the
    // composition below work inside it only; outside it the path's coverage is 0).
    let win: Window = [Math.max(0, Math.floor(minX)), Math.max(0, Math.floor(minY)), Math.min(w, Math.floor(maxX) + 2), Math.min(h, Math.floor(maxY) + 2)];
    if (!(win[2] > win[0] && win[3] > win[1])) continue;
    fillPolygon(poly, tmp, w, h, p.antialias ? SUBROWS : 1);
    const reach = p.feather === 'none' ? 0 : Math.max(0, Math.min(MAX_FEATHER, p.featherAmount)) * state.featherBase * Math.min(sx, sy);
    if (reach > 0) {
      win = gaussianBlur(tmp, w, h, featherSigma(reach), win);
      if (p.feather === 'out') forWindow(win, w, (i) => { tmp[i] = Math.min(1, 2 * tmp[i]); });
      else if (p.feather === 'in') forWindow(win, w, (i) => { tmp[i] = Math.max(0, 2 * tmp[i] - 1); });
    }
    const o = Math.min(1, p.opacity);
    if (negative) forWindow(win, w, (i) => { const v = out[i] - tmp[i] * o; out[i] = v < 0 ? 0 : v; tmp[i] = 0; });
    else forWindow(win, w, (i) => { const v = out[i] + tmp[i] * o; out[i] = v > 1 ? 1 : v; tmp[i] = 0; });
  }
  return { data: out, w, h };
}
