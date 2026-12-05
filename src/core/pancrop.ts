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
 */

import type { Crop, Interp, PanCrop, PanKey } from './model.ts';
import type { Ticks } from './time.ts';

export type PanState = Omit<PanKey, 'time' | 'interp'>;

export const NO_CROP: Crop = [0, 0, 0, 0];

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

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

function stateOf(k: PanKey): PanState {
  const { time: _t, interp: _i, ...s } = k;
  return { ...s, crop: [...s.crop] as Crop };
}

/** The Pan/Crop state at animation time `t`. Flips hold the earlier key's value. */
export function evalPan(pc: PanCrop, t: Ticks): PanState {
  const keys = pc.keys;
  if (t <= keys[0].time) return stateOf(keys[0]);
  const last = keys[keys.length - 1];
  if (t >= last.time) return stateOf(last);
  let lo = 0;
  let hi = keys.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (keys[mid].time <= t) lo = mid;
    else hi = mid;
  }
  const a = keys[lo];
  const b = keys[hi];
  if (a.interp === 'hold') return stateOf(a);
  const u = (t - a.time) / (b.time - a.time);
  return {
    x: lerp(a.x, b.x, u),
    y: lerp(a.y, b.y, u),
    w: lerp(a.w, b.w, u),
    h: lerp(a.h, b.h, u),
    rotation: lerp(a.rotation, b.rotation, u),
    flipH: a.flipH,
    flipV: a.flipV,
    crop: a.crop.map((v, i) => lerp(v, b.crop[i], u)) as Crop,
  };
}

/** Index of the key exactly at `t`, or -1. */
export function keyIndexAt(pc: PanCrop, t: Ticks): number {
  return pc.keys.findIndex((k) => k.time === t);
}

/**
 * Writes `state` at animation time `t`. A single key is a static transform and
 * is edited wherever the cursor is; once animated, the key at `t` is edited or
 * a new one is created there. Animation starts only through `addKey`.
 */
export function setPanAt(pc: PanCrop, t: Ticks, state: PanState): PanCrop {
  if (pc.keys.length === 1) return { ...pc, keys: [{ ...pc.keys[0], ...state, crop: [...state.crop] as Crop }] };
  const i = keyIndexAt(pc, t);
  if (i >= 0) {
    const keys = pc.keys.slice();
    keys[i] = { ...keys[i], ...state, crop: [...state.crop] as Crop };
    return { ...pc, keys };
  }
  return insertKey(pc, t, state);
}

function insertKey(pc: PanCrop, t: Ticks, state: PanState): PanCrop {
  const before = [...pc.keys].reverse().find((k) => k.time < t);
  const interp: Interp = before?.interp ?? 'linear';
  const keys = [...pc.keys, { time: t, interp, ...state, crop: [...state.crop] as Crop }].sort((a, b) => a.time - b.time);
  return { ...pc, keys };
}

/** Adds a keyframe holding the current interpolated value; no-op if one exists at `t`. */
export function addKey(pc: PanCrop, t: Ticks): PanCrop {
  if (keyIndexAt(pc, t) >= 0) return pc;
  return insertKey(pc, t, evalPan(pc, t));
}

/** Removes the key at `t`; the last remaining key is never removed. */
export function removeKey(pc: PanCrop, t: Ticks): PanCrop {
  if (pc.keys.length <= 1) return pc;
  const keys = pc.keys.filter((k) => k.time !== t);
  return keys.length === pc.keys.length ? pc : { ...pc, keys };
}

/** Moves the key at `from` to `to`, unless another key already occupies `to`. */
export function moveKey(pc: PanCrop, from: Ticks, to: Ticks): PanCrop {
  const i = keyIndexAt(pc, from);
  if (i < 0 || from === to || keyIndexAt(pc, to) >= 0) return pc;
  const keys = pc.keys.slice();
  keys[i] = { ...keys[i], time: to };
  return { ...pc, keys: keys.sort((a, b) => a.time - b.time) };
}

export function setKeyInterp(pc: PanCrop, t: Ticks, interp: Interp): PanCrop {
  const i = keyIndexAt(pc, t);
  if (i < 0) return pc;
  const keys = pc.keys.slice();
  keys[i] = { ...keys[i], interp };
  return { ...pc, keys };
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
}

export function boxScale(s: PanState, frame: [number, number], keepAspect: boolean): [number, number] {
  const [W, H] = frame;
  if (!keepAspect) return [W / s.w, H / s.h];
  const k = Math.min(W / s.w, H / s.h);
  return [k, k];
}

export function placement(s: PanState, src: [number, number], frame: [number, number], keepAspect: boolean): Placement {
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
  return {
    m: [a00, a01, a10, a11, m4, m5],
    clip: [W / 2 - hw, H / 2 - hh, W / 2 + hw, H / 2 + hh],
    limits: [l * src[0], t * src[1], (1 - r) * src[0], (1 - b) * src[1]],
    scale: [sx, sy],
  };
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
