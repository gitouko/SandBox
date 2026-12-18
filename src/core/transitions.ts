/**
 * Video transitions: definitions and CPU reference math. The GLSL in
 * `render/shaders.ts` implements the same formulas; tests compare them.
 *
 * A transition combines an outgoing picture A and an incoming picture B at
 * progress p (0..1): T(A, B, 0) is exactly A; at p = 1 the mask transitions
 * and Push show exactly B, and Slide In shows B over A. Pictures are
 * premultiplied RGBA in frame pixels (y down). Progress comes from the
 * transition's own curve (the six keyframe interpolations) over its window.
 *
 * Where a transition applies (see `timeline.ts`): an event's fade-in (a
 * crossfade from earlier events it partially overlaps, or an entrance fade)
 * uses its `transition`, with A the track's picture below the event and B the
 * event; an exit fade uses `transitionOut`, with A the event drawn over what
 * is below and B what is below. Everything else about an event (Pan/Crop,
 * effects, opacity) is already in its picture; the track's opacity applies
 * after the track is flattened.
 *
 * The formulas are SandBox's own. Parameter meanings follow VEGAS Pro's
 * documented controls where SandBox has them (e.g. a wipe angle of 0 brings
 * the next picture in from the left), with no claim of numerical parity.
 */

import { ease, INTERPS, type Interp } from './anim.ts';
import { type ParamDef, type Params, sanitizeParams } from './params.ts';
import { INFO_027, isKind027, pixel027, plan027, type Kind027 } from './transitions027.ts';

export type TransitionKind = 'dissolve' | 'linear-wipe' | 'clock-wipe' | 'iris' | 'push' | 'slide' | Kind027;

/** A point of a transition's drawn progress (0.2.7): how far along its window (0 to 1), how far it has gone there (0 to 1), and the curve to the next point. */
export interface ProgressPoint { u: number; v: number; interp: Interp }
/** At most this many points are drawn. */
export const MAX_PROGRESS_POINTS = 256;

export interface TransitionSpec {
  /** The component's stable identifier. */
  kind: TransitionKind;
  /** Curve of the progress over the transition's window. */
  interp: Interp;
  params: Params;
  /**
   * The progress drawn point by point (0.2.7), as VEGAS's transition progress envelope; it replaces
   * the curve. Before the first point and after the last the progress stays at theirs: it need not
   * begin at 0 or end at 1.
   */
  progress?: ProgressPoint[];
}

export interface TransitionInfo {
  name: string;
  params: ParamDef[];
  defaults: Params;
}

const DIRECTIONS = [
  { value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }, { value: 'up', label: 'Up' }, { value: 'down', label: 'Down' },
];

const FIRST: Record<Exclude<TransitionKind, Kind027>, TransitionInfo> = {
  dissolve: { name: 'Dissolve', params: [], defaults: {} },
  'linear-wipe': {
    name: 'Linear Wipe',
    params: [
      { id: 'angle', label: 'Angle', type: 'number', min: 0, max: 360, step: 1, digits: 1, unit: '°', cyclic: true, help: 'Where the next picture comes from: 0 the left, 90 the top, 180 the right, 270 the bottom' },
      { id: 'feather', label: 'Feather', type: 'number', min: 0, max: 1, step: 0.01, digits: 2, help: '0 a hard edge; 1 a quarter of the frame on each side' },
      { id: 'reverse', label: 'Reverse', type: 'bool', help: 'Run the wipe backwards: the edge retreats toward its starting side' },
    ],
    defaults: { angle: 0, feather: 0.1, reverse: false },
  },
  'clock-wipe': {
    name: 'Clock Wipe',
    params: [
      { id: 'start', label: 'Starting angle', type: 'number', min: 0, max: 360, step: 1, digits: 1, unit: '°', cyclic: true, help: 'Where the hand starts, clockwise from twelve o\'clock' },
      { id: 'direction', label: 'Direction', type: 'choice', options: [{ value: 'cw', label: 'Clockwise' }, { value: 'ccw', label: 'Counterclockwise' }] },
      { id: 'feather', label: 'Feather', type: 'number', min: 0, max: 360, step: 1, digits: 1, unit: '°', help: 'Degrees over which the hand\'s edge is softened' },
      { id: 'reverse', label: 'Reverse', type: 'bool', help: 'Run the sweep backwards' },
    ],
    defaults: { start: 0, direction: 'cw', feather: 30, reverse: false },
  },
  iris: {
    name: 'Iris',
    params: [
      { id: 'shape', label: 'Shape', type: 'choice', options: [{ value: 'circle', label: 'Circle' }, { value: 'oval', label: 'Oval' }, { value: 'rectangle', label: 'Rectangle' }, { value: 'diamond', label: 'Diamond' }] },
      { id: 'center', label: 'Center', type: 'vector', components: [{ label: 'X', min: 0, max: 1, step: 0.01, digits: 3 }, { label: 'Y', min: 0, max: 1, step: 0.01, digits: 3 }], help: 'Where the shape grows from, as fractions of the frame from the top left' },
      { id: 'feather', label: 'Feather', type: 'number', min: 0, max: 1, step: 0.01, digits: 2 },
      { id: 'direction', label: 'Direction', type: 'choice', options: [{ value: 'out', label: 'Iris out (opens onto the next picture)' }, { value: 'in', label: 'Iris in (closes onto the next picture)' }] },
    ],
    defaults: { shape: 'circle', center: [0.5, 0.5], feather: 0.1, direction: 'out' },
  },
  push: {
    name: 'Push',
    params: [{ id: 'direction', label: 'Direction', type: 'choice', options: DIRECTIONS, help: 'Which way both pictures move: the next one comes in from the opposite side' }],
    defaults: { direction: 'left' },
  },
  slide: {
    name: 'Slide',
    params: [
      { id: 'direction', label: 'Side', type: 'choice', options: DIRECTIONS, help: 'The side the next picture slides in from (In), or the side the first picture slides out to (Out)' },
      { id: 'mode', label: 'Mode', type: 'choice', options: [{ value: 'in', label: 'In: the next picture slides over the first' }, { value: 'out', label: 'Out: the first slides away from the next' }] },
    ],
    defaults: { direction: 'left', mode: 'in' },
  },
};

export const TRANSITION_INFO = { ...FIRST, ...INFO_027 } as Record<TransitionKind, TransitionInfo>;

export const TRANSITION_KINDS = Object.keys(TRANSITION_INFO) as TransitionKind[];
export const isTransitionKind = (k: unknown): k is TransitionKind => typeof k === 'string' && Object.hasOwn(TRANSITION_INFO, k);

export function createTransition(kind: TransitionKind, params?: Params, interp: Interp = 'linear'): TransitionSpec {
  const info = TRANSITION_INFO[kind];
  return { kind, interp, params: sanitizeParams(info.params, info.defaults, { ...structuredClone(info.defaults), ...structuredClone(params ?? {}) }) };
}

export function sanitizeTransition(kind: TransitionKind, interp: unknown, params: unknown, progress?: unknown): TransitionSpec {
  const info = TRANSITION_INFO[kind];
  const drawn = sanitizeProgress(progress);
  return { kind, interp: INTERPS.includes(interp as Interp) ? (interp as Interp) : 'linear', params: sanitizeParams(info.params, info.defaults, params), ...(drawn ? { progress: drawn } : {}) };
}

/** Drawn progress in order and in range; undefined without two points. */
export function sanitizeProgress(v: unknown): ProgressPoint[] | undefined {
  if (!Array.isArray(v)) return undefined;
  const ok = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);
  const out = v.slice(0, MAX_PROGRESS_POINTS).filter((k): k is ProgressPoint => !!k && ok((k as ProgressPoint).u) && ok((k as ProgressPoint).v))
    .map((k) => ({ u: clamp01(k.u), v: clamp01(k.v), interp: INTERPS.includes(k.interp) ? k.interp : ('linear' as Interp) })).sort((a, b) => a.u - b.u);
  return out.length >= 2 ? out : undefined;
}

/** Drawn progress at `u`: each point's curve leads to the next; of two points at one place the later counts. */
export function drawnProgress(list: readonly ProgressPoint[], u: number): number {
  let i = list.length - 1;
  while (i > 0 && list[i].u > u) i--;
  const a = list[i];
  const b = list[i + 1];
  if (u <= a.u || !b || b.u <= a.u) return a.v;
  return a.v + (b.v - a.v) * ease(a.interp, (u - a.u) / (b.u - a.u));
}

/** Whether `spec` renders as the legacy constant-weight dissolve (the exact 0.1.2 path). */
export const isDissolve = (spec: TransitionSpec | undefined): boolean => !spec || (spec.kind === 'dissolve' && !spec.progress);

/** Progress at normalized time u through the window, through the transition's curve. */
export function transitionProgress(spec: TransitionSpec | undefined, u: number): number {
  if (spec?.progress) return drawnProgress(spec.progress, clamp01(u));
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  return ease(spec?.interp ?? 'linear', u);
}

// Reference math

export type RGBA = [number, number, number, number];
export type Sampler = (x: number, y: number) => RGBA;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Smooth 0→1 over t in [0, 1]: 3t² − 2t³. */
const smooth = (t: number) => { const c = clamp01(t); return c * c * (3 - 2 * c); };
const DEG = Math.PI / 180;

/** Half a frame pixel: the softest edge a hard (unfeathered) mask gets, for antialiasing. */
const AA = 0.5;

/** Shared choice indices for the shader. */
export const DIRECTION_INDEX: Record<string, number> = { left: 0, right: 1, up: 2, down: 3 };
export const SHAPE_INDEX: Record<string, number> = { circle: 0, oval: 1, rectangle: 2, diamond: 3 };

/** Unit vector of a direction choice, y down. */
export function directionVector(d: unknown): [number, number] {
  return d === 'right' ? [1, 0] : d === 'up' ? [0, -1] : d === 'down' ? [0, 1] : [-1, 0];
}

/** Linear Wipe: share of the incoming picture at frame point (x, y). */
function linearShare(p: number, x: number, y: number, w: number, h: number, angle: number, feather: number): number {
  const nx = Math.cos(angle * DEG);
  const ny = Math.sin(angle * DEG);
  const proj = [0, nx * w, ny * h, nx * w + ny * h];
  const lo = Math.min(...proj);
  const span = Math.max(...proj) - lo || 1;
  const d = (nx * x + ny * y - lo) / span;
  const e = feather * 0.25;
  const s = Math.max(e, AA / span);
  const at = (1 + 2 * e) * p - e;
  return 1 - smooth((d - (at - s)) / (2 * s));
}

/** Clock Wipe: share of the incoming picture; the hand sweeps from `start` (clockwise from twelve o'clock). */
function clockShare(p: number, x: number, y: number, w: number, h: number, start: number, ccw: boolean, feather: number): number {
  const dx = x - w / 2;
  const dy = y - h / 2;
  // Clockwise angle from twelve o'clock, in degrees.
  const a = Math.atan2(dx, -dy) / DEG;
  const theta = ((((ccw ? start - a : a - start) % 360) + 360) % 360);
  const r = Math.max(1, Math.hypot(dx, dy));
  const f = Math.max(feather, Math.atan(AA * 2 / r) / DEG);
  const sweep = (360 + f) * p;
  if (theta > sweep) return 0;
  return smooth((sweep - theta) / f);
}

/** How far out an iris shape reaches to (dx, dy), in pixels of frame height. */
function irisReach(shape: number, dx: number, dy: number, w: number, h: number): number {
  const ax = (dx * h) / w;
  switch (shape) {
    case 1: return Math.hypot(ax, dy);
    case 2: return Math.max(Math.abs(ax), Math.abs(dy));
    case 3: return Math.abs(ax) + Math.abs(dy);
    default: return Math.hypot(dx, dy);
  }
}

/** Iris: share of the incoming picture. Out: it shows inside a growing shape; in: outside a shrinking one. */
function irisShare(p: number, x: number, y: number, w: number, h: number, shape: number, cx: number, cy: number, feather: number, inward: boolean): number {
  const ox = cx * w;
  const oy = cy * h;
  const most = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([px, py]) => irisReach(shape, px - ox, py - oy, w, h))) || 1;
  const rho = irisReach(shape, x - ox, y - oy, w, h) / most;
  const e = feather * 0.25;
  const s = Math.max(e, AA / most);
  const inside = (size: number) => 1 - smooth((rho - ((1 + 2 * e) * size - e - s)) / (2 * s));
  return inward ? 1 - inside(1 - p) : inside(p);
}

/** Share of the incoming picture for the mask transitions (Dissolve, wipes, Iris). */
export function maskShare(spec: TransitionSpec, p: number, x: number, y: number, w: number, h: number): number {
  const q = spec.params;
  switch (spec.kind) {
    case 'linear-wipe': {
      const f = (pp: number) => linearShare(pp, x, y, w, h, Number(q.angle), Number(q.feather));
      return q.reverse ? 1 - f(1 - p) : f(p);
    }
    case 'clock-wipe': {
      const f = (pp: number) => clockShare(pp, x, y, w, h, Number(q.start), q.direction === 'ccw', Number(q.feather));
      return q.reverse ? 1 - f(1 - p) : f(p);
    }
    case 'iris': {
      const c = q.center as number[];
      return irisShare(p, x, y, w, h, SHAPE_INDEX[String(q.shape)] ?? 0, c[0], c[1], Number(q.feather), q.direction === 'in');
    }
    default:
      return p;
  }
}

/** Covered fraction of the pixel centered at c (along one axis) by [0, size). */
const cover = (c: number, size: number) => clamp01(Math.min(c + 0.5, size - c + 0.5));

const scale = (c: RGBA, k: number): RGBA => [c[0] * k, c[1] * k, c[2] * k, c[3] * k];
const add = (a: RGBA, b: RGBA): RGBA => [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]];
/** Premultiplied `a` over `b`. */
export const over = (a: RGBA, b: RGBA): RGBA => add(a, scale(b, 1 - a[3]));

/**
 * The reference transition at the pixel centered at (x, y) of a w×h frame:
 * A outgoing, B incoming, both premultiplied, sampled through `a` and `b`.
 */
export function applyTransition(spec: TransitionSpec, p: number, x: number, y: number, w: number, h: number, a: Sampler, b: Sampler): RGBA {
  if (p <= 0) return a(x, y);
  if (p >= 1 && spec.kind !== 'slide') return b(x, y);
  const pp = Math.min(1, p);
  if (isKind027(spec.kind)) return pixel027(plan027(spec.kind, spec.params, pp, w, h), x, y, w, h, a, b);
  if (spec.kind === 'push') {
    const [vx, vy] = directionVector(spec.params.direction);
    const d = vx ? w : h;
    const ax = x - pp * d * vx;
    const ay = y - pp * d * vy;
    const bx = ax + d * vx;
    const by = ay + d * vy;
    const covA = vx ? cover(ax, w) : cover(ay, h);
    const covB = vx ? cover(bx, w) : cover(by, h);
    return add(scale(a(ax, ay), covA), scale(b(bx, by), covB));
  }
  if (spec.kind === 'slide') {
    const [ux, uy] = directionVector(spec.params.direction);
    const d = ux ? w : h;
    if (spec.params.mode === 'out') {
      const sx = x - pp * d * ux;
      const sy = y - pp * d * uy;
      return over(scale(a(sx, sy), ux ? cover(sx, w) : cover(sy, h)), b(x, y));
    }
    const sx = x - (1 - pp) * d * ux;
    const sy = y - (1 - pp) * d * uy;
    return over(scale(b(sx, sy), ux ? cover(sx, w) : cover(sy, h)), a(x, y));
  }
  const m = maskShare(spec, pp, x, y, w, h);
  return add(scale(a(x, y), 1 - m), scale(b(x, y), m));
}
