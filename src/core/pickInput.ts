/**
 * The picture an effect gets, for picks on the Video Preview (0.3.3: Color Corrector (Secondary)'s
 * eyedroppers and Select effect range read the colors as they enter the effect, as VEGAS's read its
 * source clip). Each builder returns a project that draws only that picture at the cursor, in its place in
 * the frame, so the point clicked on the preview is the point read: an event alone with the effects before
 * this one; a track's picture with its Track FX before this one (and its compositing children), or past
 * Composite what it and the tracks below make; the finished frame with the Output FX before this one; an
 * event showing a media entry with that entry's Media FX before this one and none of its own. Nothing
 * after the effect, and no level or compositing mode that the effect comes before.
 */

import type { Effect } from './effects.ts';
import type { Id, Project, Track, VideoEvent } from './model.ts';
import { compositingFamily } from './compositing.ts';

/** A track on its own: shown, not soloed, at the top level, without the compositing that comes after its picture. */
function alone(t: Track, depth = 0): Track {
  const { compositeMode: _m, parentMode: _pm, compositor: _c, parentMotion: _pmo, ...rest } = t;
  const d = (t.compositeDepth ?? 0) - depth;
  return { ...rest, mute: false, solo: false, ...(d > 0 ? { compositeDepth: d } : { compositeDepth: undefined }) } as Track;
}

const before = (chain: readonly Effect[] | undefined, fxId: Id): Effect[] | null => {
  const i = (chain ?? []).findIndex((f) => f.id === fxId);
  return i < 0 ? null : chain!.slice(0, i);
};

/** An event's own effect: the event alone, with only the effects before this one (Pan/Crop kept where it was among them). */
export function eventInput(p: Project, eventId: Id, fxId: Id): Project | null {
  const track = p.tracks.find((t) => t.events.some((e) => e.id === eventId));
  const e = track?.events.find((x) => x.id === eventId);
  if (!track || e?.type !== 'video') return null;
  const effects = before(e.effects, fxId);
  if (!effects) return null;
  const event: VideoEvent = { ...e, effects, ...(e.panCropIndex !== undefined ? { panCropIndex: Math.min(e.panCropIndex, effects.length) } : {}) };
  const { videoEffects: _v, postEffects: _p, ...t } = alone(track);
  return { ...p, outputEffects: [], tracks: [{ ...t, events: [event] } as Track] };
}

/** A video track's effect: before Composite the track's own picture (and its compositing children's), past it what the track and those below make. */
export function trackInput(p: Project, trackId: Id, fxId: Id): Project | null {
  const i = p.tracks.findIndex((t) => t.id === trackId);
  const t = p.tracks[i];
  if (!t || t.type !== 'video') return null;
  const pre = before(t.videoEffects, fxId);
  if (pre) {
    const family = compositingFamily(p.tracks, trackId);
    const depth = t.compositeDepth ?? 0;
    const tracks = family.map((k) => (k === i ? { ...alone(t, depth), videoEffects: pre, postEffects: [] } : { ...p.tracks[k], mute: p.tracks[k].mute, solo: false, compositeDepth: Math.max(0, (p.tracks[k].compositeDepth ?? 0) - depth) || undefined }));
    return { ...p, outputEffects: [], tracks: tracks as Track[] };
  }
  const post = before(t.postEffects, fxId);
  if (!post) return null;
  return { ...p, outputEffects: [], tracks: p.tracks.slice(i).map((x, k) => (k === 0 ? { ...x, mute: false, postEffects: post } : x)) };
}

/** A Video Output FX: the finished frame with only the Output FX before this one. */
export function outputInput(p: Project, fxId: Id): Project | null {
  const fx = before(p.outputEffects, fxId);
  return fx ? { ...p, outputEffects: fx } : null;
}

/** A Media FX, as the event showing that media at the cursor gets it: the entry's Media FX before this one, none of the event's own. */
export function mediaInput(p: Project, assetId: Id, eventId: Id, fxId: Id): Project | null {
  const a = p.assets[assetId];
  const fx = a ? before(a.effects, fxId) : null;
  const track = p.tracks.find((t) => t.events.some((e) => e.id === eventId));
  const e = track?.events.find((x) => x.id === eventId);
  if (!fx || !track || e?.type !== 'video' || e.source.kind !== 'media' || e.source.assetId !== assetId) return null;
  const { videoEffects: _v, postEffects: _p, ...t } = alone(track);
  return { ...p, outputEffects: [], assets: { ...p.assets, [assetId]: { ...a, effects: fx } }, tracks: [{ ...t, events: [{ ...e, effects: [], panCropIndex: undefined }] } as Track] };
}

/**
 * The straight colors (0–1, red, green, blue, one after another) of a captured picture (straight 8-bit, as
 * `App.captureFrame` gives it) in the rectangle from `from` to `to`, in the project frame's pixels at `scale`:
 * a point reads the 5 × 5 pixels around it, as VEGAS's eyedroppers. Pixels nothing is drawn on are left out.
 */
export function colorsIn(img: { data: ArrayLike<number>; width: number; height: number }, from: [number, number], to: [number, number], scale: number): Float64Array {
  const px = (v: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor(v * scale)));
  let [x0, x1] = [px(from[0], img.width), px(to[0], img.width)].sort((a, b) => a - b);
  let [y0, y1] = [px(from[1], img.height), px(to[1], img.height)].sort((a, b) => a - b);
  if (x0 === x1 && y0 === y1) { x0 -= 2; x1 += 2; y0 -= 2; y1 += 2; }
  [x0, y0] = [Math.max(0, x0), Math.max(0, y0)];
  [x1, y1] = [Math.min(img.width - 1, x1), Math.min(img.height - 1, y1)];
  const out = new Float64Array(Math.max(0, (x1 - x0 + 1) * (y1 - y0 + 1)) * 3);
  let n = 0;
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const i = (y * img.width + x) * 4;
    if (!img.data[i + 3]) continue;
    out[n++] = img.data[i] / 255;
    out[n++] = img.data[i + 1] / 255;
    out[n++] = img.data[i + 2] / 255;
  }
  return out.subarray(0, n);
}

/** The mean of colors one after another (red, green, blue, …); null without any. */
export function meanColor(flat: ArrayLike<number>): [number, number, number] | null {
  const n = Math.floor(flat.length / 3);
  if (!n) return null;
  const m: [number, number, number] = [0, 0, 0];
  for (let i = 0; i < n * 3; i++) m[i % 3] += flat[i];
  return [m[0] / n, m[1] / n, m[2] / n];
}
