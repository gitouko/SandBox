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
import { insertKey, keyBefore, progress, removeKeys, setInterp, shiftKeys, updateKeyAt } from './anim.ts';

export type PanState = Omit<PanKey, 'time' | 'interp' | 'span'>;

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

function stateOf(k: PanKey): PanState {
  return { x: k.x, y: k.y, w: k.w, h: k.h, rotation: k.rotation, flipH: k.flipH, flipV: k.flipV, crop: [k.crop[0], k.crop[1], k.crop[2], k.crop[3]] };
}

const withState = (k: PanKey, s: PanState): PanKey => ({ ...k, ...s, crop: [...s.crop] as Crop });

const lerp = (a: number, b: number, u: number) => a + (b - a) * u;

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
 * box covers the same share of the picture. This is what VEGAS does with
 * Maintain aspect ratio off (the owner's pair of screenshots: 480×360 replaced
 * by 624×352 gives a 624×352 box).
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
