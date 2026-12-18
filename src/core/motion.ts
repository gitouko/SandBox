/**
 * 2D Track Motion and Parent Motion (0.2.2): where a video track's picture
 * (or a compositing parent's finished group) goes in the frame, keyframed in
 * project time, with an optional 2D Shadow and 2D Glow drawn under it.
 *
 * Coordinates are resolution independent, as VEGAS stores them: positions
 * and sizes are fractions of the project frame (x of its width, y of its
 * height), measured from the frame's center with y up, so a project size
 * change keeps the motion. The window shows and takes pixels.
 *
 * The box (VEGAS's Position, Orientation and Rotation):
 * - `x`, `y`: the box's center from the frame's center.
 * - `w`, `h`: its size (1, 1 is the frame); a negative size is a flip.
 * - `orientation`: degrees counterclockwise, the box turned about its own
 *   center.
 * - `rotation`: degrees counterclockwise about the rotation center, which is
 *   (`px`, `py`) from the box's center along the frame's axes.
 *
 * A point of the track picture (frame-sized) maps to the frame as
 *
 *   u = picture point, centered, y up, in frame fractions × 2  (−1…1)
 *   b = (u.x · w/2, u.y · h/2)                 scaled (flips by sign)
 *   b' = R(orientation) · b                    in pixels (aspect kept)
 *   b'' = c + R(rotation) · (b' − c)           c = (px, py)
 *   frame point = center + (x, y) + b''
 *
 * The identity box (0, 0, 1, 1, 0, 0, 0, 0) leaves the picture where it is;
 * a track whose motion is the identity with no halo on is drawn exactly as
 * before 0.2.2 (no extra pass).
 *
 * Shadow and glow: the moved picture's alpha, moved again by the halo's own
 * offset, scale and angle about the box's center, blurred, filled with its
 * color, under the picture. Their keys are separate lanes.
 *
 * What Intensity means depends on the halo's `law`. 'edge' (0.2.7, VEGAS's): at 0
 * the blurred shape as it is, fully opaque inside; more makes the soft edge
 * opaque further out. Measured on scan.veg's render, whose shadow (Blur 5 %,
 * Intensity 0) is opaque black with a Gaussian edge of `edgeSigma`; only 0 was
 * seen, so how the edge hardens above it is SandBox's reading of the manual
 * ("the transparency of the shadow's blurred edge"). Such a halo lies on what is
 * below whatever the track's compositing mode, and the picture is then
 * composited by its mode (measured: Add over the shadowed background). Without
 * a law (0.2.2 to 0.2.6) it is the halo's opacity, and picture and halo are
 * composited as one.
 *
 * Keys use the shared interpolation (`anim.ts`). VEGAS's per-key Smoothness
 * is kept and edited but not applied: its curve is not established (see
 * docs/veg-format.md), so motion follows the key's interpolation curve.
 */

import type { KeyBase, Span } from './anim.ts';
import { evaluate, insertKey, progress, keyBefore, removeKeys, updateKeyAt } from './anim.ts';
import type { Placement } from './pancrop.ts';
import type { Ticks } from './time.ts';

export interface MotionBox {
  x: number;
  y: number;
  w: number;
  h: number;
  orientation: number;
  rotation: number;
  px: number;
  py: number;
}

export interface MotionKey extends KeyBase, MotionBox {
  /** VEGAS Keyframe › Smoothness, 0–100 (kept; see the module comment). */
  smoothness?: number;
}

export type Rgba = [number, number, number, number];

/** A 2D Shadow's or Glow's look. */
export interface HaloLook {
  /** Offset from the picture, frame fractions, y up. */
  x: number;
  y: number;
  /** Scale against the picture (1: the same size). */
  sx: number;
  sy: number;
  /** Degrees counterclockwise about the box's center. */
  rotation: number;
  /** Straight RGBA, 0–1. */
  color: Rgba;
  /** Edge softness, 0 (hard) – 1; see `haloSigma` and `edgeSigma`. */
  blur: number;
  /** 0–1: see `Halo.law`. */
  intensity: number;
}

/** A halo's look at a time, with what its Intensity means. */
export interface HaloDrawn extends HaloLook { law?: 'edge' }

export interface HaloKey extends KeyBase, HaloLook {}

export interface Halo {
  /** Drawn only while on (the lane's check box); its keys are kept either way. */
  on: boolean;
  /** What Intensity does (see the module comment): 'edge' hardens the soft edge; absent, it is the opacity. */
  law?: 'edge';
  /** Sorted by time, at least one; a single key is static. Project time. */
  keys: HaloKey[];
}

export interface TrackMotion {
  /** Sorted by time, at least one; a single key is static. Project time. */
  keys: MotionKey[];
  shadow?: Halo;
  glow?: Halo;
}

export const IDENTITY_BOX: MotionBox = { x: 0, y: 0, w: 1, h: 1, orientation: 0, rotation: 0, px: 0, py: 0 };

/** A new 2D Shadow, as VEGAS's untouched one is stored (scan.veg; its offsets are parts of half the frame's height, here for 16:9). */
export const DEFAULT_SHADOW: HaloLook = { x: 0.0140625, y: -0.025, sx: 1, sy: 1, rotation: 0, color: [0, 0, 0, 1], blur: 0.05, intensity: 0 };
/** A new 2D Glow, as VEGAS's untouched one is stored: yellow, 5 % larger all around. */
export const DEFAULT_GLOW: HaloLook = { x: 0, y: 0, sx: 1.05, sy: 1.05, rotation: 0, color: [1, 1, 0, 1], blur: 0.05, intensity: 0 };

export const BOX_FIELDS = ['x', 'y', 'w', 'h', 'orientation', 'rotation', 'px', 'py'] as const;
export const HALO_FIELDS = ['x', 'y', 'sx', 'sy', 'rotation', 'color', 'blur', 'intensity'] as const;

export function boxOf(k: MotionBox): MotionBox {
  return { x: k.x, y: k.y, w: k.w, h: k.h, orientation: k.orientation, rotation: k.rotation, px: k.px, py: k.py };
}

export function lookOf(k: HaloLook): HaloLook {
  return { x: k.x, y: k.y, sx: k.sx, sy: k.sy, rotation: k.rotation, color: [...k.color] as Rgba, blur: k.blur, intensity: k.intensity };
}

export function createMotion(): TrackMotion {
  return { keys: [{ time: 0, interp: 'linear', ...IDENTITY_BOX }] };
}

const same = (a: MotionBox, b: MotionBox) => BOX_FIELDS.every((f) => a[f] === b[f]);

/** The box changes nothing: the picture stays where it is. */
export const isIdentityBox = (b: MotionBox): boolean => same(b, IDENTITY_BOX);

/** The motion changes nothing at any time: identity box keys only and no halo on. */
export function isNeutralMotion(m: TrackMotion | undefined): boolean {
  return !m || (m.keys.every(isIdentityBox) && !m.shadow?.on && !m.glow?.on);
}

/** The box at project time `t`. */
export function boxAt(m: TrackMotion, t: Ticks): MotionBox {
  return evaluate(m.keys, t, boxOf);
}

/** A halo's look at project time `t`. */
export function haloAt(h: Halo, t: Ticks): HaloDrawn {
  const look = evaluate(h.keys, t, lookOf);
  return h.law ? { ...look, law: h.law } : look;
}

/** The share of the blurred shape's alpha a halo draws (clamped to 1 where it shows). */
export const haloGain = (l: HaloDrawn): number => {
  const i = Math.min(1, Math.max(0, l.intensity));
  return l.law === 'edge' ? 1 / Math.max(1e-3, 1 - i) : i;
};
/** Whether a halo draws anything. */
export const haloShows = (l: HaloDrawn): boolean => haloGain(l) > 0 && l.color[3] > 0;

/** What a track's motion does at `t`; null when nothing (the fast path). */
export interface MotionAt {
  box: MotionBox;
  shadow?: HaloDrawn;
  glow?: HaloDrawn;
}

export function motionAt(m: TrackMotion | undefined, t: Ticks): MotionAt | null {
  if (!m || isNeutralMotion(m)) return null;
  const out: MotionAt = { box: boxAt(m, t) };
  // A halo at no intensity or no opacity draws nothing: left out, so the identity box keeps the direct path.
  if (m.shadow?.on) { const l = haloAt(m.shadow, t); if (haloShows(l)) out.shadow = l; }
  if (m.glow?.on) { const l = haloAt(m.glow, t); if (haloShows(l)) out.glow = l; }
  return out.shadow || out.glow || !isIdentityBox(out.box) ? out : null;
}

/** Affine map [a, b, c, d, e, f]: (x, y) → (a·x + b·y + e, c·x + d·y + f). */
export type Affine = [number, number, number, number, number, number];

export function compose(m: Affine, n: Affine): Affine {
  // m ∘ n: first n, then m.
  return [
    m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3],
    m[0] * n[4] + m[1] * n[5] + m[4], m[2] * n[4] + m[3] * n[5] + m[5],
  ];
}

export function invert(m: Affine): Affine | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + b * m[5]), -(c * m[4] + d * m[5])];
}

export const apply = (m: Affine, x: number, y: number): [number, number] => [m[0] * x + m[1] * y + m[4], m[2] * x + m[3] * y + m[5]];

/** A turn by `deg` counterclockwise on screen (frame pixels have y down, so it is clockwise in their numbers). */
function turn(deg: number): Affine {
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  return [c, s, -s, c, 0, 0];
}
const translate = (x: number, y: number): Affine => [1, 0, 0, 1, x, y];
const scaling = (x: number, y: number): Affine => [x, 0, 0, y, 0, 0];

/**
 * Track picture pixel → frame pixel (both y down, origin top left) for a box
 * in a W×H frame. See the module comment for the order.
 */
export function boxMatrix(b: MotionBox, frame: [number, number]): Affine {
  const [W, H] = frame;
  // About the frame's center: scale to the box, orient, rotate about the rotation center, move.
  const cx = b.px * W;
  const cy = -b.py * H;
  let m: Affine = translate(-W / 2, -H / 2);
  m = compose(scaling(b.w, b.h), m);
  m = compose(turn(b.orientation), m);
  m = compose(translate(-cx, -cy), m);
  m = compose(turn(b.rotation), m);
  m = compose(translate(cx, cy), m);
  return compose(translate(W / 2 + b.x * W, H / 2 - b.y * H), m);
}

/** Where the box's center is drawn (frame pixels): its position, moved by a rotation about an offset center. */
export function boxCenter(b: MotionBox, frame: [number, number]): [number, number] {
  return apply(boxMatrix(b, frame), frame[0] / 2, frame[1] / 2);
}

/** A halo's map applied after the box's: offset, scale and angle about the box's drawn center. */
export function haloMatrix(b: MotionBox, look: HaloLook, frame: [number, number]): Affine {
  const [W, H] = frame;
  const [ox, oy] = boxCenter(b, frame);
  let m: Affine = translate(-ox, -oy);
  m = compose(scaling(look.sx, look.sy), m);
  m = compose(turn(look.rotation), m);
  return compose(translate(ox + look.x * W, oy - look.y * H), m);
}

/**
 * A picture-to-frame map as a compositor placement (frame → picture, the
 * picture's edges antialiased). Null for a box of no area, which shows
 * nothing.
 */
export function affinePlacement(m: Affine, frame: [number, number]): Placement | null {
  const inv = invert(m);
  if (!inv) return null;
  const [W, H] = frame;
  const sx = Math.hypot(m[0], m[2]);
  const sy = Math.hypot(m[1], m[3]);
  return { m: inv, clip: [-1e9, -1e9, 1e9, 1e9], limits: [0, 0, W, H], scale: [sx, sy] };
}

/** Gaussian standard deviation, in frame pixels, of a halo with `blur` (0–1) in a frame `width` wide: Blur 100 % is a 5 % of the width radius (about 2σ). */
export function haloSigma(blur: number, width: number): number {
  return (Math.max(0, Math.min(1, blur)) * 0.05 * width) / 2;
}

/**
 * The same of a halo with the 'edge' law: VEGAS's Gaussian Blur of a range of `blur` of the width
 * (a radius r has sigma (r + 1.5) / √(2 ln 255)). Measured: Blur 5 % at 1280 pixels has 19.7 ± 0.5.
 */
export function edgeSigma(blur: number, width: number): number {
  return blur <= 0 ? 0 : (Math.min(1, blur) * width + 1.5) / Math.sqrt(2 * Math.log(255));
}
/** The sigma a halo is blurred with, in frame pixels. */
export const haloBlur = (l: HaloDrawn, width: number): number => (l.law === 'edge' ? edgeSigma(l.blur, width) : haloSigma(l.blur, width));

/**
 * Writes `box` at project time `t`: the key at `t` (or the only key, a static
 * motion) takes it; elsewhere a key is created there, splitting its segment
 * exactly. Smoothness of a new key follows the key it splits.
 */
export function setBoxAt(m: TrackMotion, t: Ticks, box: MotionBox): TrackMotion {
  const edited = updateKeyAt(m.keys, t, (k) => ({ ...k, ...box }));
  if (edited) return { ...m, keys: edited };
  const keys = insertKey(m.keys, t, boxOf, (base, v) => ({ ...base, ...v }));
  return { ...m, keys: keys.map((k) => (k.time === t ? { ...k, ...box } : k)) };
}

export function setHaloAt(h: Halo, t: Ticks, look: HaloLook): Halo {
  const edited = updateKeyAt(h.keys, t, (k) => ({ ...k, ...lookOf(look) }));
  if (edited) return { ...h, keys: edited };
  const keys = insertKey(h.keys, t, lookOf, (base, v) => ({ ...base, ...v }));
  return { ...h, keys: keys.map((k) => (k.time === t ? { ...k, ...lookOf(look) } : k)) };
}

/** Adds a key at `t` holding the current value (animation starts here). */
export function addMotionKey<K extends KeyBase, V>(keys: readonly K[], t: Ticks, value: (k: K) => V): K[] {
  return insertKey(keys, t, value, (base, v) => ({ ...base, ...v }));
}

export { removeKeys as removeMotionKeys };

/** A static halo of `look`, off until turned on. */
export function createHalo(look: HaloLook): Halo {
  return { on: false, law: 'edge', keys: [{ time: 0, interp: 'linear', ...lookOf(look) }] };
}

/** Index of the segment containing `t` and its progress (for drawing paths). */
export function segmentAt(keys: readonly KeyBase[], t: Ticks): { i: number; u: number } {
  const i = keyBefore(keys, t);
  if (i < 0 || i >= keys.length - 1) return { i: Math.max(0, Math.min(keys.length - 1, i)), u: 0 };
  const a = keys[i];
  return { i, u: progress(a, (t - a.time) / (keys[i + 1].time - a.time)) };
}

/** Motion keys shifted by `d` (track duplication keeps them; ripple moves them with the timeline). */
export function shiftMotion(m: TrackMotion, from: Ticks, d: Ticks): TrackMotion {
  if (!d) return m;
  const move = <K extends KeyBase>(keys: K[]) => keys.map((k) => (k.time >= from ? { ...k, time: Math.max(0, k.time + d) } : k));
  const out: TrackMotion = { ...m, keys: move(m.keys) };
  if (m.shadow) out.shadow = { ...m.shadow, keys: move(m.shadow.keys) };
  if (m.glow) out.glow = { ...m.glow, keys: move(m.glow.keys) };
  return out;
}

export type { Span };
