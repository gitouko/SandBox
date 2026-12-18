/**
 * Pan/Crop: keyframe evaluation, placement in the frame, and conversion to and
 * from the object transform used by direct manipulation in the preview.
 *
 * The authoritative state is the box (a region of the source, in source
 * pixels) plus an edge crop and discrete flips. Placement maps the box onto
 * the frame: fitted inside it when the aspect is maintained (the rest of the
 * frame is letterboxed), stretched to it otherwise. Output pixel p samples
 * source point
 *
 *   q = box.center + R(rotation) · F · S⁻¹ · (p − frameCenter)
 *
 * where S is the box-to-frame scale and F the flips. Rotation is clockwise in
 * y-down coordinates, so content appears turned the other way, as when a
 * camera turns.
 *
 * The object transform describes the same mapping from the content's point of
 * view: p = position + R(φ) · F · scale · (q − sourceCenter), where position is
 * where the source's center lands, φ the visible clockwise rotation and scale
 * output pixels per source pixel.
 *
 * Between keyframes the box turns about its pivot (0.2.7, as VEGAS has it): both
 * boxes are turned back to no angle, mixed, and turned on again about the mixed
 * pivot, which travels on a spline through the keyframes' pivots as curved as
 * their Smoothness says. With the pivot in the box's center and no smoothness
 * this is the straight way the center always took. The pivot interpolation and
 * the spline follow BananaV's measurements of VEGAS (`THIRD_PARTY_NOTICES.md`).
 */

import type { Crop, Interp, PanCrop, PanKey } from './model.ts';
import type { Ticks } from './time.ts';
import { insertKey, keyBefore, progress, removeKeys, setInterp, shiftKeys, updateKeyAt } from './anim.ts';

export type PanState = Omit<PanKey, 'time' | 'interp' | 'span'>;

export const NO_CROP: Crop = [0, 0, 0, 0];

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

/**
 * The default box: the smallest box with the frame's aspect that holds the
 * whole source, centered. It shows the source fitted with transparent bars,
 * and is exactly the identity when source and frame sizes match.
 */
export function defaultPanState(src: [number, number], frame: [number, number]): PanState {
  const [sw, sh] = src;
  const aspect = frame[0] / frame[1];
  const [w, h] = sw / sh > aspect ? [sw, sw / aspect] : [sh * aspect, sh];
  return { x: sw / 2, y: sh / 2, w, h, rotation: 0, flipH: false, flipV: false, crop: [...NO_CROP] };
}

export function defaultPanCrop(src: [number, number], frame: [number, number]): PanCrop {
  return { keepAspect: true, keys: [{ time: 0, interp: 'linear', ...defaultPanState(src, frame) }] };
}

function stateOf(k: PanKey): PanState {
  return {
    x: k.x, y: k.y, w: k.w, h: k.h, rotation: k.rotation, flipH: k.flipH, flipV: k.flipV, crop: [k.crop[0], k.crop[1], k.crop[2], k.crop[3]],
    ...(k.px !== undefined ? { px: k.px } : {}), ...(k.py !== undefined ? { py: k.py } : {}), ...(k.smoothness ? { smoothness: k.smoothness } : {}),
  };
}

/** A key with the state `s`; what `s` leaves out (a pivot back in the center, no smoothness) goes. */
const withState = (k: PanKey, s: PanState): PanKey => {
  const { px: _x, py: _y, smoothness: _s, ...rest } = k;
  return { ...rest, ...s, crop: [...s.crop] as Crop };
};

/** Where a box turns. */
export const pivotOf = (s: PanState): [number, number] => [s.px ?? s.x, s.py ?? s.y];
const turns = (k: PanState): boolean => (k.px !== undefined && k.px !== k.x) || (k.py !== undefined && k.py !== k.y);

/** `s` turned by `deg` more about its pivot. */
export function turnedBy(s: PanState, deg: number): PanState {
  if (!turns(s)) return { ...s, rotation: s.rotation + deg };
  const [px, py] = pivotOf(s);
  const a = (deg * Math.PI) / 180;
  const c = Math.cos(a);
  const n = Math.sin(a);
  const dx = s.x - px;
  const dy = s.y - py;
  return { ...s, rotation: s.rotation + deg, x: px + dx * c - dy * n, y: py + dx * n + dy * c };
}

/** `s` with its center moved to (x, y) and its pivot with it. */
export function movedTo(s: PanState, x: number, y: number): PanState {
  return { ...s, x, y, ...(s.px !== undefined ? { px: s.px + x - s.x } : {}), ...(s.py !== undefined ? { py: s.py + y - s.y } : {}) };
}

/** `s` with its pivot at (px, py), kept only where it is not the center. */
export function withPivot(s: PanState, px: number, py: number): PanState {
  const { px: _x, py: _y, ...rest } = s;
  return Math.abs(px - s.x) < 1e-9 && Math.abs(py - s.y) < 1e-9 ? rest : { ...rest, px, py };
}

/**
 * The Pan/Crop state at animation time `t`, in the keys' own coordinates (see
 * `panAt`). Flips are discrete. Written out rather than through the generic
 * `evaluate`, because it runs per event per frame.
 */
export function evalPan(pc: PanCrop, t: Ticks): PanState {
  const keys = pc.keys;
  const i = keyBefore(keys, t);
  if (i < 0) return stateOf(keys[0]);
  if (i >= keys.length - 1) return stateOf(keys[keys.length - 1]);
  const a = keys[i];
  const b = keys[i + 1];
  const u = progress(a, (t - a.time) / (b.time - a.time));
  if (u === 0) return stateOf(a);
  if (turns(a) || turns(b) || a.smoothness || b.smoothness) return betweenPivots(keys, i, u);
  // A flip that changes between two keys (0.2.1): the size is interpolated signed, as VEGAS's keys
  // (a negative width or height) are, so the picture flips where the size passes through zero.
  const signed = (a0: number, af: boolean, b0: number, bf: boolean) => lerp(af ? -a0 : a0, bf ? -b0 : b0, u);
  const sw = a.flipH !== b.flipH ? signed(a.w, a.flipH, b.w, b.flipH) : null;
  const sh = a.flipV !== b.flipV ? signed(a.h, a.flipV, b.h, b.flipV) : null;
  return {
    x: lerp(a.x, b.x, u),
    y: lerp(a.y, b.y, u),
    w: sw === null ? lerp(a.w, b.w, u) : Math.max(1e-3, Math.abs(sw)),
    h: sh === null ? lerp(a.h, b.h, u) : Math.max(1e-3, Math.abs(sh)),
    rotation: lerp(a.rotation, b.rotation, u),
    // (At the crossing itself, within rounding, the picture is not flipped yet.)
    flipH: sw === null ? a.flipH : sw < -1e-6,
    flipV: sh === null ? a.flipV : sh < -1e-6,
    crop: [lerp(a.crop[0], b.crop[0], u), lerp(a.crop[1], b.crop[1], u), lerp(a.crop[2], b.crop[2], u), lerp(a.crop[3], b.crop[3], u)],
  };
}

/** A point of the pivot's way. */
interface Way { at: [number, number]; tension: number }

/** A handle of the way through `p1`, from the points before and after it. */
function wayHandle(p0: Way, p1: Way, p2: Way): [number, number] {
  const d1 = Math.hypot(p1.at[0] - p0.at[0], p1.at[1] - p0.at[1]);
  const d2 = Math.hypot(p2.at[0] - p1.at[0], p2.at[1] - p1.at[1]);
  if (d1 === 0 && d2 === 0) return p1.at;
  const [fa, fb] = d2 <= d1 ? [(d2 / d1) * 0.5 + 1, 0.5] : [1.5, (d1 / d2) * 0.5];
  const one = (i: 0 | 1) => (lerp(p0.at[i], p1.at[i], fa) + lerp(p1.at[i], p2.at[i], fb)) / 2;
  return [one(0), one(1)];
}

/** The pivot at `u` of the way from key `i` to the next: straight at no smoothness, a spline through the neighbours at full. */
function wayAt(points: readonly Way[], i: number, u: number): [number, number] {
  const p = (k: number) => points[Math.min(points.length - 1, Math.max(0, k))];
  const [p0, p1, p2, p3] = [p(i - 1), p(i), p(i + 1), p(i + 2)];
  const tensed = (h: [number, number], from: Way, to: Way): [number, number] => {
    const one = (k: 0 | 1) => { const line = lerp(from.at[k], to.at[k], 1 / 3); return line + (h[k] - line) * Math.min(1, from.tension); };
    return [one(0), one(1)];
  };
  const c1 = tensed(wayHandle(p0, p1, p2), p1, p2);
  const c2 = tensed(wayHandle(p3, p2, p1), p2, p1);
  const one = (k: 0 | 1) => {
    const bc = lerp(c1[k], c2[k], u);
    return lerp(lerp(lerp(p1.at[k], c1[k], u), bc, u), lerp(bc, lerp(c2[k], p2.at[k], u), u), u);
  };
  return [one(0), one(1)];
}

/** The state `u` of the way between keys `i` and `i` + 1 when a pivot or a smoothness has a say. */
function betweenPivots(keys: readonly PanKey[], i: number, u: number): PanState {
  const a = keys[i];
  const b = keys[i + 1];
  const [fa, fb] = [turnedBy(a, -a.rotation), turnedBy(b, -b.rotation)];
  const [pa, pb] = [pivotOf(a), pivotOf(b)];
  const pivot: [number, number] = [lerp(pa[0], pb[0], u), lerp(pa[1], pb[1], u)];
  const w = lerp(a.flipH ? -a.w : a.w, b.flipH ? -b.w : b.w, u);
  const h = lerp(a.flipV ? -a.h : a.h, b.flipV ? -b.h : b.h, u);
  const flat: PanState = {
    x: lerp(fa.x, fb.x, u), y: lerp(fa.y, fb.y, u), w: Math.max(1e-3, Math.abs(w)), h: Math.max(1e-3, Math.abs(h)), rotation: 0, flipH: w < -1e-6, flipV: h < -1e-6,
    crop: [0, 1, 2, 3].map((k) => lerp(a.crop[k], b.crop[k], u)) as unknown as Crop, px: pivot[0], py: pivot[1],
  };
  const now = turnedBy(flat, lerp(a.rotation, b.rotation, u));
  // The pivot on its spline, the box where it is from it.
  const way = a.smoothness || b.smoothness ? wayAt(keys.map((k) => ({ at: pivotOf(k), tension: k.smoothness ?? 0 })), i, u) : pivot;
  const smoothness = lerp(a.smoothness ?? 0, b.smoothness ?? 0, u);
  return { ...withPivot({ ...now, x: now.x + way[0] - pivot[0], y: now.y + way[1] - pivot[1] }, way[0], way[1]), ...(smoothness ? { smoothness } : {}) };
}

/** Index of the key exactly at `t`, or -1. */
export function keyIndexAt(pc: PanCrop, t: Ticks): number {
  return pc.keys.findIndex((k) => k.time === t);
}

/**
 * Writes `state` at animation time `t`. A single key is a static transform and
 * is edited wherever the cursor is; once animated, the key at `t` is edited or
 * a new one is created there. A new key splits its segment exactly, and
 * editing a key's values keeps the shape of the curves on either side.
 * Animation starts only through `addKey`.
 */
export function setPanAt(pc: PanCrop, t: Ticks, state: PanState): PanCrop {
  const edited = updateKeyAt(pc.keys, t, (k) => withState(k, state));
  if (edited) return { ...pc, keys: edited };
  const keys = insertKey(pc.keys, t, stateOf, withState);
  return { ...pc, keys: keys.map((k) => (k.time === t ? withState(k, state) : k)) };
}

/** Adds a keyframe holding the current interpolated value, without changing the motion; no-op if one exists at `t`. */
export function addKey(pc: PanCrop, t: Ticks): PanCrop {
  if (keyIndexAt(pc, t) >= 0) return pc;
  // The new key holds exactly the state shown there (a flip crossing included: see `evalPan`).
  const state = evalPan(pc, t);
  return { ...pc, keys: insertKey(pc.keys, t, stateOf, withState).map((k) => (k.time === t ? withState(k, state) : k)) };
}

/** Removes the key at `t`; the last remaining key is never removed. */
export function removeKey(pc: PanCrop, t: Ticks): PanCrop {
  const keys = removeKeys(pc.keys, new Set([t]));
  return keys.length === pc.keys.length ? pc : { ...pc, keys };
}

/** Moves the key at `from` to `to`, unless another key already occupies `to`. */
export function moveKey(pc: PanCrop, from: Ticks, to: Ticks): PanCrop {
  if (keyIndexAt(pc, from) < 0 || from === to || keyIndexAt(pc, to) >= 0) return pc;
  return { ...pc, keys: shiftKeys(pc.keys, new Set([from]), to - from) };
}

export function setKeyInterp(pc: PanCrop, t: Ticks, interp: Interp): PanCrop {
  if (keyIndexAt(pc, t) < 0) return pc;
  return { ...pc, keys: setInterp(pc.keys, new Set([t]), interp) };
}

/**
 * Replaced media. Keys stay in the coordinates of the source they were made
 * for (`PanCrop.ref`); evaluation maps them onto the current source.
 *
 * Fitted (`fit` absent): the new picture sits where the old one did, inside
 * the old picture's area without stretching: with the same aspect ratio the
 * framing is identical, with another aspect ratio the new picture is centered
 * in it with bars on two sides.
 *
 * Stretched (0.2.6, `fit: 'stretch'`): across and down on their own, so a box
 * over the whole old picture is the box over the whole new one, and any other
 * box covers the same share of the picture. This is what VEGAS does: the
 * owner's pair of screenshots with Maintain aspect ratio off (480×360 replaced
 * by 624×352 gives a 624×352 box), and with it on the render of X Goes Crazy
 * (a 400×225 box of 480×360 becomes 520×220, shown with bars above and below).
 *
 * Rotation and flips are unchanged either way.
 */
export interface RefMap { kx: number; ky: number; ox: number; oy: number }

export function refMapping(ref: [number, number], src: [number, number], fit?: PanCrop['fit']): RefMap {
  if (fit === 'stretch') return { kx: ref[0] / src[0], ky: ref[1] / src[1], ox: 0, oy: 0 };
  const k = Math.min(ref[0] / src[0], ref[1] / src[1]);
  return { kx: k, ky: k, ox: (ref[0] - src[0] * k) / 2, oy: (ref[1] - src[1] * k) / 2 };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const pivotThrough = (s: PanState, x: (v: number) => number, y: (v: number) => number): Partial<PanState> => ({ ...(s.px !== undefined ? { px: x(s.px) } : {}), ...(s.py !== undefined ? { py: y(s.py) } : {}) });

/**
 * Whether the keys only say "all of the picture": one box, upright, over the whole source, as
 * wide as it or widened to the frame's shape. Replacing media gives such an event the new
 * picture whole, as VEGAS does for events whose Pan/Crop was never touched.
 */
export function showsWhole(pc: PanCrop, src: [number, number], frame: [number, number]): boolean {
  if (pc.keys.length !== 1 || pc.mask || pc.fill === false) return false;
  const k = pc.keys[0];
  const near = (a: number, b: number) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(b));
  const d = defaultPanState(src, frame);
  return k.rotation === 0 && !k.flipH && !k.flipV && k.crop.every((v) => v === 0) && !turns(k) && near(k.x, d.x) && near(k.y, d.y)
    && ((near(k.w, d.w) && near(k.h, d.h)) || (near(k.w, src[0]) && near(k.h, src[1])));
}

/** A state in reference coordinates `ref` expressed for the source size `src`. */
export function fromRef(s: PanState, ref: [number, number], src: [number, number], fit?: PanCrop['fit']): PanState {
  if (ref[0] === src[0] && ref[1] === src[1]) return s;
  const { kx, ky, ox, oy } = refMapping(ref, src, fit);
  const [l, t, r, b] = s.crop;
  // A zero crop means "no crop" on either side of the mapping.
  const edge = (v: number, f: number) => (v === 0 ? 0 : clamp01(f));
  return {
    ...s,
    x: (s.x - ox) / kx,
    y: (s.y - oy) / ky,
    w: s.w / kx,
    h: s.h / ky,
    ...pivotThrough(s, (v) => (v - ox) / kx, (v) => (v - oy) / ky),
    crop: [
      edge(l, (l * ref[0] - ox) / (kx * src[0])),
      edge(t, (t * ref[1] - oy) / (ky * src[1])),
      edge(r, 1 - ((1 - r) * ref[0] - ox) / (kx * src[0])),
      edge(b, 1 - ((1 - b) * ref[1] - oy) / (ky * src[1])),
    ],
  };
}

/** Inverse of `fromRef`. */
export function toRef(s: PanState, ref: [number, number], src: [number, number], fit?: PanCrop['fit']): PanState {
  if (ref[0] === src[0] && ref[1] === src[1]) return s;
  const { kx, ky, ox, oy } = refMapping(ref, src, fit);
  const [l, t, r, b] = s.crop;
  const edge = (v: number, f: number) => (v === 0 ? 0 : clamp01(f));
  return {
    ...s,
    x: s.x * kx + ox,
    y: s.y * ky + oy,
    w: s.w * kx,
    h: s.h * ky,
    ...pivotThrough(s, (v) => v * kx + ox, (v) => v * ky + oy),
    crop: [
      edge(l, (l * kx * src[0] + ox) / ref[0]),
      edge(t, (t * ky * src[1] + oy) / ref[1]),
      edge(r, 1 - ((1 - r) * kx * src[0] + ox) / ref[0]),
      edge(b, 1 - ((1 - b) * ky * src[1] + oy) / ref[1]),
    ],
  };
}

/** The state at animation time `t` for the current source size `src`. */
export function panAt(pc: PanCrop, t: Ticks, src: [number, number]): PanState {
  const s = evalPan(pc, t);
  return pc.ref ? fromRef(s, pc.ref, src, pc.fit) : s;
}

/** `setPanAt` for a state given in the current source's coordinates. */
export function writePanAt(pc: PanCrop, t: Ticks, state: PanState, src: [number, number]): PanCrop {
  return setPanAt(pc, t, pc.ref ? toRef(state, pc.ref, src, pc.fit) : state);
}

/** Frame→source mapping for one state. */
export interface Placement {
  /** q = [m0 m1; m2 m3]·p + [m4 m5], p in frame pixels, q in source pixels. */
  m: [number, number, number, number, number, number];
  /** Visible frame region (the box's footprint): x0, y0, x1, y1. */
  clip: [number, number, number, number];
  /** Visible source region after the edge crop: x0, y0, x1, y1. */
  limits: [number, number, number, number];
  /** Output pixels per source pixel along the frame axes. */
  scale: [number, number];
  /** Upright and unmirrored (0.2.7): the source rectangle that shows and the frame rectangle it covers, x0, y0, x1, y1 each. */
  rect?: { from: [number, number, number, number]; to: [number, number, number, number] };
  /** A turned box that only crops (`PanCrop.fill` off): frame pixel to the box's own place, 0 to 1 across and down. */
  box?: [number, number, number, number, number, number];
}

export function boxScale(s: PanState, frame: [number, number], keepAspect: boolean): [number, number] {
  const [W, H] = frame;
  if (!keepAspect) return [W / s.w, H / s.h];
  const k = Math.min(W / s.w, H / s.h);
  return [k, k];
}

/** The rectangle that shows of an upright, unmirrored picture, with what its box or crop leaves out cut off on both sides. */
function shownRect(m: Placement['m'], clip: Placement['clip'], limits: Placement['limits']): Placement['rect'] {
  const x = (q: number) => (q - m[4]) / m[0];
  const y = (q: number) => (q - m[5]) / m[3];
  const to: Placement['clip'] = [Math.max(clip[0], x(limits[0])), Math.max(clip[1], y(limits[1])), Math.min(clip[2], x(limits[2])), Math.min(clip[3], y(limits[3]))];
  return { from: [to[0] * m[0] + m[4], to[1] * m[3] + m[5], to[2] * m[0] + m[4], to[3] * m[3] + m[5]], to };
}

/** Stretch to fill frame off: the whole source fitted in (or stretched to) the frame, the box a window on it. */
function windowPlacement(s: PanState, src: [number, number], frame: [number, number], keepAspect: boolean): Placement {
  const [W, H] = frame;
  const k = Math.min(W / src[0], H / src[1]);
  const [sx, sy] = keepAspect ? [k, k] : [W / src[0], H / src[1]];
  const [ox, oy] = [(W - src[0] * sx) / 2, (H - src[1] * sy) / 2];
  const m: Placement['m'] = [1 / sx, 0, 0, 1 / sy, -ox / sx, -oy / sy];
  const [l, t, r, b] = s.crop.map(clamp01);
  const limits: Placement['limits'] = [l * src[0], t * src[1], (1 - r) * src[0], (1 - b) * src[1]];
  const whole: Placement['clip'] = [ox, oy, ox + src[0] * sx, oy + src[1] * sy];
  if (Math.abs(((s.rotation % 180) + 180) % 180) < 1e-9) {
    const clip: Placement['clip'] = [Math.max(whole[0], (s.x - s.w / 2) * sx + ox), Math.max(whole[1], (s.y - s.h / 2) * sy + oy), Math.min(whole[2], (s.x + s.w / 2) * sx + ox), Math.min(whole[3], (s.y + s.h / 2) * sy + oy)];
    const pl: Placement = { m, clip, limits, scale: [sx, sy] };
    const rect = shownRect(m, clip, limits);
    return rect ? { ...pl, rect } : pl;
  }
  const a = (s.rotation * Math.PI) / 180;
  const c = Math.cos(a);
  const n = Math.sin(a);
  // q − center turned back by the angle, in parts of the box.
  const bx = [c * m[0] / s.w, n * m[3] / s.w];
  const by = [(-n * m[0]) / s.h, c * m[3] / s.h];
  const [qx, qy] = [m[4] - s.x, m[5] - s.y];
  return { m, clip: whole, limits, scale: [sx, sy], box: [bx[0], bx[1], by[0], by[1], (c * qx + n * qy) / s.w + 0.5, (-n * qx + c * qy) / s.h + 0.5] };
}

export function placement(s: PanState, src: [number, number], frame: [number, number], keepAspect: boolean, fill: PanCrop['fill'] = undefined): Placement {
  if (fill === false) return windowPlacement(s, src, frame, keepAspect);
  const [W, H] = frame;
  const [sx, sy] = boxScale(s, frame, keepAspect);
  const rad = (s.rotation * Math.PI) / 180;
  const c = Math.cos(rad);
  const n = Math.sin(rad);
  const fx = s.flipH ? -1 : 1;
  const fy = s.flipV ? -1 : 1;
  // q = b + R·F·S⁻¹·(p − fc)
  const a00 = (c * fx) / sx;
  const a01 = (-n * fy) / sy;
  const a10 = (n * fx) / sx;
  const a11 = (c * fy) / sy;
  const m4 = s.x - (a00 * W) / 2 - (a01 * H) / 2;
  const m5 = s.y - (a10 * W) / 2 - (a11 * H) / 2;
  const hw = (s.w * sx) / 2;
  const hh = (s.h * sy) / 2;
  const [l, t, r, b] = s.crop.map((v) => Math.min(1, Math.max(0, v)));
  const m: Placement['m'] = [a00, a01, a10, a11, m4, m5];
  const clip: Placement['clip'] = [W / 2 - hw, H / 2 - hh, W / 2 + hw, H / 2 + hh];
  const limits: Placement['limits'] = [l * src[0], t * src[1], (1 - r) * src[0], (1 - b) * src[1]];
  return { m, clip, limits, scale: [sx, sy], ...(s.rotation === 0 && !s.flipH && !s.flipV ? { rect: shownRect(m, clip, limits) } : {}) };
}

/** How far a picture's shape may be off the frame's and still be cropped to it (3 %, as BananaV's `adjust_factor`). */
const ADJUST_WITHIN = 0.03;
/**
 * VEGAS's "Adjust source media to better match project": the part of a nearly matching picture that
 * is used, so that no thin bars are left beside it, or null where its shape matches or is another.
 * Measured on renders of four projects: a 624 × 352 clip in a 16:9 frame fills it with its first
 * 351 rows (the mapping fitted to CoolVEGReplace's frames 60 and 100 covers rows 0 to 349.97 and
 * columns 0 to 622.95, 38.3 dB; with bars or whole it is 5.7 dB less). Events that do not keep
 * their aspect use the whole picture.
 */
export function adjustedSource(src: [number, number], frame: [number, number]): [number, number] | null {
  const off = (src[0] * frame[1]) / (src[1] * frame[0]);
  if (!(off > 0) || Math.abs(off - 1) < 1e-4 || Math.abs(off - 1) > ADJUST_WITHIN) return null;
  return off < 1 ? [src[0], Math.floor((src[0] * frame[1]) / frame[0] + 1e-6)] : [Math.floor((src[1] * frame[0]) / frame[1] + 1e-6), src[1]];
}

/** A box's state as it is in a picture `kx` × `ky` as large. */
export const scaledState = (s: PanState, kx: number, ky: number): PanState => ({ ...s, x: s.x * kx, y: s.y * ky, w: s.w * kx, h: s.h * ky, ...(s.px === undefined ? {} : { px: s.px * kx }), ...(s.py === undefined ? {} : { py: s.py * ky }) });

/**
 * The mapping with the rectangle's first and last pixels on the first and last frame pixels it
 * covers (`ProjectSettings.placement`): pixels stand for their centers, so n source pixels over d
 * frame pixels step (n − 1)/(d − 1) instead of n/d. A reduced preview reads the same mapping: it
 * shows the full frame smaller, not a smaller frame's scaling.
 */
export function endsMapping(pl: Placement): Placement['m'] {
  if (!pl.rect) return pl.m;
  const axis = (lo: number, hi: number, at: number, end: number): [number, number] | null => {
    const n = hi - lo;
    const d = end - at;
    if (!(n > 1 && d > 1)) return null;
    const step = (n - 1) / (d - 1);
    return [step, lo + 0.5 - (at + 0.5) * step];
  };
  const { from, to } = pl.rect;
  const x = axis(from[0], from[2], to[0], to[2]);
  const y = axis(from[1], from[3], to[1], to[3]);
  return [x ? x[0] : pl.m[0], 0, 0, y ? y[0] : pl.m[3], x ? x[1] : pl.m[4], y ? y[1] : pl.m[5]];
}

export function mapToSource(pl: Placement, x: number, y: number): [number, number] {
  const [a, b, c, d, e, f] = pl.m;
  return [a * x + b * y + e, c * x + d * y + f];
}

export function mapToFrame(pl: Placement, qx: number, qy: number): [number, number] {
  const [a, b, c, d, e, f] = pl.m;
  const det = a * d - b * c;
  const x = qx - e;
  const y = qy - f;
  return [(d * x - b * y) / det, (-c * x + a * y) / det];
}

export interface ObjectTransform {
  /** Frame position of the source's center. */
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  /** Visible clockwise rotation in degrees. */
  rotation: number;
  flipH: boolean;
  flipV: boolean;
}

const oneFlip = (s: { flipH: boolean; flipV: boolean }) => s.flipH !== s.flipV;

export function toObject(s: PanState, src: [number, number], frame: [number, number], keepAspect: boolean): ObjectTransform {
  const pl = placement(s, src, frame, keepAspect);
  const [x, y] = mapToFrame(pl, src[0] / 2, src[1] / 2);
  return {
    x,
    y,
    scaleX: pl.scale[0],
    scaleY: pl.scale[1],
    rotation: oneFlip(s) ? s.rotation : 0 - s.rotation,
    flipH: s.flipH,
    flipV: s.flipV,
  };
}

const isQuarterTurn = (deg: number) => {
  const r = ((deg % 90) + 90) % 90;
  return r < 1e-9 || 90 - r < 1e-9;
};

/** Whether the rotated box covers the whole visible (edge-cropped) source, so its letterbox hides nothing. */
function boxCoversSource(s: PanState, src: [number, number]): boolean {
  const rad = (s.rotation * Math.PI) / 180;
  const c = Math.cos(rad);
  const n = Math.sin(rad);
  const [l, t, r, b] = s.crop.map((v) => Math.min(1, Math.max(0, v)));
  const tol = 1e-6 * Math.max(s.w, s.h);
  return [[l * src[0], t * src[1]], [(1 - r) * src[0], t * src[1]], [(1 - r) * src[0], (1 - b) * src[1]], [l * src[0], (1 - b) * src[1]]].every(([qx, qy]) => {
    const dx = qx - s.x;
    const dy = qy - s.y;
    return Math.abs(dx * c + dy * n) <= s.w / 2 + tol && Math.abs(-dx * n + dy * c) <= s.h / 2 + tol;
  });
}

/**
 * The Pan/Crop state that produces object transform `o`, keeping exactly what
 * the previous state `prev` showed.
 *
 * Normally the box takes the frame's aspect, so the whole picture moves
 * freely. A box of another aspect with the aspect maintained is letterboxed:
 * the frame shows only the box's footprint. That letterbox is preserved:
 * - box edges along the source axes (rotation a multiple of 90°): the
 *   footprint becomes an edge crop, and the cropped picture moves as a whole;
 * - any other rotation, when the box covers the whole visible source: the
 *   letterbox hides nothing, so nothing needs preserving;
 * - otherwise an axis-aligned crop cannot express a rotated footprint, so the
 *   box keeps its shape and the letterbox window stays where it is while the
 *   picture moves, scales and turns inside it.
 */
export function fromObject(o: ObjectTransform, prev: PanState, src: [number, number], frame: [number, number], keepAspect: boolean): PanState {
  const [W, H] = frame;
  const sx = o.scaleX;
  const sy = keepAspect ? o.scaleX : o.scaleY;
  let w = W / sx;
  let h = H / sy;
  const rotation = oneFlip(o) ? o.rotation : 0 - o.rotation;
  const rad = (rotation * Math.PI) / 180;
  const c = Math.cos(rad);
  const n = Math.sin(rad);
  const fx = o.flipH ? -1 : 1;
  const fy = o.flipV ? -1 : 1;
  // b = sourceCenter − R·F·S⁻¹·(position − frameCenter)
  const dx = (fx * (o.x - W / 2)) / sx;
  const dy = (fy * (o.y - H / 2)) / sy;
  let crop = prev.crop;
  if (keepAspect && Math.abs(prev.w / prev.h - W / H) > 1e-9) {
    if (isQuarterTurn(prev.rotation)) {
      // The footprint's extent along the source axes (width and height swap at 90° and 270°).
      const across = Math.abs(Math.sin((prev.rotation * Math.PI) / 180)) > 0.5;
      const [ew, eh] = across ? [prev.h, prev.w] : [prev.w, prev.h];
      const [l, t, r, b] = prev.crop;
      crop = [
        Math.max(l, (prev.x - ew / 2) / src[0]),
        Math.max(t, (prev.y - eh / 2) / src[1]),
        Math.max(r, 1 - (prev.x + ew / 2) / src[0]),
        Math.max(b, 1 - (prev.y + eh / 2) / src[1]),
      ].map((v) => Math.min(1, Math.max(0, v))) as Crop;
    } else if (!boxCoversSource(prev, src)) {
      const k = Math.min(W / prev.w, H / prev.h) / sx;
      w = prev.w * k;
      h = prev.h * k;
    }
  }
  return {
    x: src[0] / 2 - (c * dx - n * dy),
    y: src[1] / 2 - (n * dx + c * dy),
    w,
    h,
    rotation,
    flipH: o.flipH,
    flipV: o.flipV,
    crop: [...crop] as Crop,
  };
}
