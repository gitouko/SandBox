/**
 * Moving Picture in Picture on the preview (0.2.5): what a drag of one of its handles writes.
 * The values are the effect's own parameters, the ones its window shows and types; nothing else
 * is kept. Points are in the pixels of the picture the effect works on (w×h), y down.
 */

import type { Params } from './params.ts';
import { PIP_CORNERS, pipQuad, pipShape } from './effects025Info.ts';
import type { Project, VideoEvent } from './model.ts';
import { animTime, eventEnd, sourceSize } from './model.ts';
import { mapToFrame, panAt, placement } from './pancrop.ts';
import { apply, boxMatrix, compose, motionAt, type Affine } from './motion.ts';
import type { Ticks } from './time.ts';

type Point = [number, number];
export type PipHandle = 'move' | 'rotate' | 'nw' | 'ne' | 'se' | 'sw' | 'n' | 'e' | 's' | 'w';
const CORNER: Partial<Record<PipHandle, (typeof PIP_CORNERS)[number]>> = { nw: 'topLeft', ne: 'topRight', sw: 'bottomLeft', se: 'bottomRight' };

/** The outline's corners in pixels: top left, top right, bottom right, bottom left. */
export function pipOutline(q: Params, w: number, h: number): Point[] {
  const [tl, tr, bl, br] = pipQuad(q, w, h).map(([x, y]): Point => [x * w, y * h]);
  return [tl, tr, br, bl];
}

/** The handles a mode has: corners always; sides where each way scales on its own; turning where there is an angle. */
export function pipHandles(q: Params, w: number, h: number): { handle: PipHandle; at: Point }[] {
  const [a, b, c, d] = pipOutline(q, w, h);
  const mid = (p: Point, r: Point): Point => [(p[0] + r[0]) / 2, (p[1] + r[1]) / 2];
  const corners: { handle: PipHandle; at: Point }[] = [{ handle: 'nw', at: a }, { handle: 'ne', at: b }, { handle: 'se', at: c }, { handle: 'sw', at: d }];
  if (q.mode !== 'parallelogram') return corners;
  return [...corners, { handle: 'n', at: mid(a, b) }, { handle: 'e', at: mid(b, c) }, { handle: 's', at: mid(c, d) }, { handle: 'w', at: mid(d, a) }];
}

const round = (v: number, k: number) => Math.round(v * k) / k;
const at = (v: unknown): Point => (Array.isArray(v) ? [Number(v[0]), Number(v[1])] : [0.5, 0.5]);

/**
 * The settings after dragging `handle` from `p0` to `p1`, over the settings `q` the drag began
 * with. `turned` is the angle the pointer went round the middle (degrees clockwise), for 'rotate';
 * `snap` (Shift) turns by 15° steps and moves along one axis.
 */
export function dragPip(handle: PipHandle, q: Params, w: number, h: number, p0: Point, p1: Point, turned = 0, snap = false): Params {
  let dx = p1[0] - p0[0];
  let dy = p1[1] - p0[1];
  if (handle === 'move') {
    if (snap) { if (Math.abs(dx) >= Math.abs(dy)) dy = 0; else dx = 0; }
    const moved = (v: unknown): Point => { const [x, y] = at(v); return [round(x + dx / w, 1e5), round(y + dy / h, 1e5)]; };
    return q.mode === 'free-form' ? Object.fromEntries(PIP_CORNERS.map((c) => [c, moved(q[c])])) : { location: moved(q.location) };
  }
  if (q.mode === 'free-form') {
    const c = CORNER[handle];
    if (!c) return {};
    const [x, y] = at(q[c]);
    return { [c]: [round(x + dx / w, 1e5), round(y + dy / h, 1e5)] };
  }
  if (handle === 'rotate') {
    const a = Number(q.angle) + turned;
    return { angle: snap ? Math.round(a / 15) * 15 : round(a, 100) };
  }
  const [lx, ly] = at(q.location);
  const c: Point = [lx * w, ly * h];
  const { sx, sy, shear } = pipShape(q);
  if (handle === 'n' || handle === 's' || handle === 'e' || handle === 'w') {
    // Along the picture's own sides: undo the turn, then the slant.
    const t = (-Number(q.angle) * Math.PI) / 180;
    const own = (p: Point): Point => {
      const x = (p[0] - c[0]) * Math.cos(t) - (p[1] - c[1]) * Math.sin(t);
      const y = (p[0] - c[0]) * Math.sin(t) + (p[1] - c[1]) * Math.cos(t);
      return [x, y - shear * x];
    };
    const side = handle === 'e' || handle === 'w' ? 0 : 1;
    const from = own(p0)[side];
    const ratio = Math.abs(from) < 1 ? 1 : Math.max(0, own(p1)[side] / from);
    return side === 0 ? { scaleX: round(sx * ratio, 1e4) } : { scaleY: round(sy * ratio, 1e4) };
  }
  const r0 = Math.hypot(p0[0] - c[0], p0[1] - c[1]);
  const ratio = r0 < 1 ? 1 : Math.hypot(p1[0] - c[0], p1[1] - c[1]) / r0;
  return { scaleX: round(sx * ratio, 1e4), scaleY: round(sy * ratio, 1e4) };
}

/** Where a track's picture is drawn in the frame: its Track Motion, then each parent's motion for its group. */
export function trackMatrix(p: Project, trackId: string, t: Ticks): Affine {
  const frame: [number, number] = [p.settings.width, p.settings.height];
  const i = p.tracks.findIndex((x) => x.id === trackId);
  let m: Affine = [1, 0, 0, 1, 0, 0];
  if (i < 0) return m;
  const add = (motion: Parameters<typeof motionAt>[0]) => { const a = motionAt(motion, t); if (a) m = compose(boxMatrix(a.box, frame), m); };
  add(p.tracks[i].motion);
  const depth = (k: number) => p.tracks[k].compositeDepth ?? 0;
  const next = p.tracks.slice(i + 1).find((x) => x.type === 'video');
  if (next && (next.compositeDepth ?? 0) > depth(i)) add(p.tracks[i].parentMotion);
  for (let k = i - 1, d = depth(i); k >= 0 && d > 0; k--) {
    if (p.tracks[k].type !== 'video' || depth(k) >= d) continue;
    d = depth(k);
    add(p.tracks[k].parentMotion);
  }
  return m;
}

/** The picture an effect of an event works on at project time `t`: its size, and where its pixels are in the frame (before Pan/Crop through it). Null outside the event. */
export function effectSpace(p: Project, e: VideoEvent, trackId: string, beforePanCrop: boolean, t: Ticks): { size: [number, number]; toFrame: Affine } | null {
  if (t < e.start || t >= eventEnd(e)) return null;
  const frame: [number, number] = [p.settings.width, p.settings.height];
  const track = trackMatrix(p, trackId, t);
  if (!beforePanCrop) return { size: frame, toFrame: track };
  const src = sourceSize(p, e);
  const pl = placement(panAt(e.panCrop, animTime(e, t), src), src, frame, e.panCrop.keepAspect);
  const o = mapToFrame(pl, 0, 0);
  const x = mapToFrame(pl, 1, 0);
  const y = mapToFrame(pl, 0, 1);
  return { size: src, toFrame: compose(track, [x[0] - o[0], y[0] - o[0], x[1] - o[1], y[1] - o[1], o[0], o[1]]) };
}

export { apply as applyAffine, invert as invertAffine, type Affine } from './motion.ts';
export const through = (m: Affine, p: Point): Point => apply(m, p[0], p[1]);
