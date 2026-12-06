/**
 * Track compositing: how a video track's picture combines with what is below
 * it (its compositing mode), and compositing parents and children.
 *
 * Following VEGAS's 2D compositing model (manual: Compositing and masks, and
 * the video signal flow diagram): a track's picture goes through its
 * pre-compositing Track FX and its Level, then combines with what is below by
 * its mode. A track with compositing children is a parent: its children are
 * composited first, over transparency, into a group picture; the parent's own
 * picture combines with that group by the parent's compositing mode; the
 * group then combines with the tracks below by the parent's Parent Composite
 * Mode. The hierarchy is one number per video track, its compositing depth:
 * a track is a child of the nearest video track above it with a smaller
 * depth (VEGAS stores the same per track).
 *
 * The CPU reference math here is mirrored by the COMPOSITE shader
 * (`render/shaders.ts`) and checked against it in `tests/browser/effects.html`.
 * Pixels are premultiplied RGBA on encoded (video gamma) values, as SandBox
 * composites everything (VEGAS's 8-bit modes also use its 2.222 gamma).
 * Results are clipped to what an 8-bit pipeline holds: color within 0..alpha.
 *
 * Mode formulas: the separable modes (Screen, Overlay, Hard Light, Soft
 * Light, Dodge, Burn, Darken, Lighten, Difference, Difference Squared) use the W3C Compositing
 * and Blending formulas (each blended color where both pictures show, the
 * other picture where only one does). Add, Subtract, Cut and Multiply (Mask)
 * follow BananaV's description of VEGAS (its `CompositeMode::blend`): Add
 * sums colors, Subtract takes the picture's colors from what is below (whose
 * alpha stays), Cut takes the picture's shape out of what is below, and
 * Multiply (Mask) multiplies what is below by the picture, its alpha by the
 * picture's luma, so a white mask keeps, black hides and transparency leaves
 * what is below as it is. SandBox has not compared these with VEGAS renders:
 * no pixel parity is claimed. Soft Light is not one of VEGAS 18's modes; it
 * follows the W3C formula. Difference Squared (0.1.5, VEGAS) squares the
 * difference: (below − picture)², as the VEGAS manual describes it.
 */

import type { Project, Track } from './model.ts';

export const COMPOSITE_MODES = ['source-alpha', 'cut', 'multiply', 'darken', 'burn', 'add', 'screen', 'lighten', 'dodge', 'overlay', 'hard-light', 'soft-light', 'difference', 'subtract', 'difference-squared'] as const;

export type CompositeMode = (typeof COMPOSITE_MODES)[number];

export const COMPOSITE_LABELS: Record<CompositeMode, string> = {
  'source-alpha': 'Source Alpha',
  cut: 'Cut',
  multiply: 'Multiply (Mask)',
  darken: 'Darken',
  burn: 'Burn',
  add: 'Add',
  screen: 'Screen',
  lighten: 'Lighten',
  dodge: 'Dodge',
  overlay: 'Overlay',
  'hard-light': 'Hard Light',
  'soft-light': 'Soft Light',
  difference: 'Difference',
  subtract: 'Subtract',
  'difference-squared': 'Difference Squared',
};

export const COMPOSITE_HELP: Record<CompositeMode, string> = {
  'source-alpha': 'Over what is below by the picture\'s alpha (the default).',
  cut: 'Cuts the picture\'s shape out of what is below.',
  multiply: 'Multiplies what is below by the picture; as a parent, a mask: white keeps its children, black hides them.',
  darken: 'The darker of the two, channel by channel.',
  burn: 'Darkens what is below by the picture.',
  add: 'Adds the colors (clipped at white).',
  screen: 'Multiplies the inverses: lighter.',
  lighten: 'The lighter of the two, channel by channel.',
  dodge: 'Brightens what is below by the picture.',
  overlay: 'Multiply on dark parts below, Screen on light ones.',
  'hard-light': 'Multiply or Screen by the picture\'s own darkness or lightness.',
  'soft-light': 'A softer Hard Light (W3C formula; not a VEGAS 18 mode).',
  difference: 'The darker subtracted from the lighter.',
  subtract: 'The picture\'s colors subtracted from what is below.',
  'difference-squared': 'The difference squared: gentler near black, stronger near white (VEGAS).',
};

/** The order modes are offered in (Difference Squared beside Difference; shader indices stay as listed above). */
export const COMPOSITE_MENU: readonly CompositeMode[] = COMPOSITE_MODES.flatMap((m) => (m === 'difference-squared' ? [] : m === 'difference' ? [m, 'difference-squared' as const] : [m]));

/** Modes that need project format 5 (SandBox 0.1.5). */
export const V5_COMPOSITE_MODES: readonly CompositeMode[] = ['difference-squared'];

/** Index of each mode in the COMPOSITE shader. */
export const COMPOSITE_INDEX: Record<CompositeMode, number> = Object.fromEntries(COMPOSITE_MODES.map((m, i) => [m, i])) as Record<CompositeMode, number>;

export const isCompositeMode = (v: unknown): v is CompositeMode => typeof v === 'string' && (COMPOSITE_MODES as readonly string[]).includes(v);

/** Deepest compositing nesting SandBox keeps (VEGAS's own limit is in this range). */
export const MAX_COMPOSITE_DEPTH = 16;

export type RGBA = [number, number, number, number];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const screen = (b: number, s: number) => b + s - b * s;
const hard = (b: number, s: number) => (s <= 0.5 ? b * 2 * s : screen(b, 2 * s - 1));

/** A separable mode's blended straight color of `b` (below) and `s` (the picture). */
export function blendChannel(mode: CompositeMode, b: number, s: number): number {
  switch (mode) {
    case 'screen': return screen(b, s);
    case 'overlay': return hard(s, b);
    case 'hard-light': return hard(b, s);
    case 'soft-light': {
      if (s <= 0.5) return b - (1 - 2 * s) * b * (1 - b);
      const d = b <= 0.25 ? ((16 * b - 12) * b + 4) * b : Math.sqrt(b);
      return b + (2 * s - 1) * (d - b);
    }
    case 'dodge': return b <= 0 ? 0 : s >= 1 ? 1 : Math.min(1, b / (1 - s));
    case 'burn': return b >= 1 ? 1 : s <= 0 ? 0 : 1 - Math.min(1, (1 - b) / s);
    case 'darken': return Math.min(b, s);
    case 'lighten': return Math.max(b, s);
    case 'difference': return Math.abs(b - s);
    case 'difference-squared': return (b - s) * (b - s);
    default: return s;
  }
}

/** Rec. 709 luma of premultiplied color: Multiply (Mask) scales alpha by it. */
const luma = (c: RGBA) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];

/** `top` (premultiplied, already at its track level) combined with `under` by `mode`. */
export function compositePixel(mode: CompositeMode, top: RGBA, under: RGBA): RGBA {
  const sa = clamp01(top[3]);
  const da = clamp01(under[3]);
  let out: RGBA;
  switch (mode) {
    case 'source-alpha': {
      const k = 1 - sa;
      out = [top[0] + under[0] * k, top[1] + under[1] * k, top[2] + under[2] * k, sa + da * k];
      break;
    }
    case 'add':
      out = [top[0] + under[0], top[1] + under[1], top[2] + under[2], Math.min(1, sa + da)];
      break;
    case 'subtract':
      out = [Math.max(0, under[0] - top[0]), Math.max(0, under[1] - top[1]), Math.max(0, under[2] - top[2]), da];
      break;
    case 'cut':
      out = [under[0] * (1 - sa), under[1] * (1 - sa), under[2] * (1 - sa), da * (1 - sa)];
      break;
    case 'multiply': {
      const k = 1 - sa;
      out = [under[0] * (k + top[0]), under[1] * (k + top[1]), under[2] * (k + top[2]), da * clamp01(k + luma(top))];
      break;
    }
    default: {
      const straight = (c: number, a: number) => (a > 0 ? clamp01(c / a) : 0);
      out = [0, 0, 0, sa + da * (1 - sa)];
      for (let i = 0; i < 3; i++) {
        const b = blendChannel(mode, straight(under[i], da), straight(top[i], sa));
        out[i] = top[i] * (1 - da) + under[i] * (1 - sa) + sa * da * b;
      }
    }
  }
  const a = clamp01(out[3]);
  return [Math.min(a, Math.max(0, out[0])), Math.min(a, Math.max(0, out[1])), Math.min(a, Math.max(0, out[2])), a];
}

/** A track's compositing mode (Source Alpha when unset). */
export const trackMode = (t: Track): CompositeMode => t.compositeMode ?? 'source-alpha';
/** A parent's Parent Composite Mode (Source Alpha when unset). */
export const parentMode = (t: Track): CompositeMode => t.parentMode ?? 'source-alpha';
export const trackDepth = (t: Track): number => (t.type === 'video' ? t.compositeDepth ?? 0 : 0);

/**
 * Depths made consistent: the first video track is at depth 0 and every video
 * track at most one level deeper than the video track above it (audio tracks
 * in between do not count). Tracks that need no change keep their identity.
 */
export function normalizeCompositing(tracks: Track[]): Track[] {
  let prev = -1;
  let changed = false;
  const out = tracks.map((t) => {
    if (t.type !== 'video') return t;
    const want = Math.max(0, Math.min(trackDepth(t), prev + 1, MAX_COMPOSITE_DEPTH));
    prev = want;
    if (want === trackDepth(t)) return t;
    changed = true;
    return withDepth(t, want);
  });
  return changed ? out : tracks;
}

function withDepth(t: Track, depth: number): Track {
  if (depth) return { ...t, compositeDepth: depth };
  const { compositeDepth: _d, ...rest } = t;
  return rest;
}

/** Index of `id`'s family in `tracks`: the track and the video tracks below it that are deeper (its children, at any level). */
export function compositingFamily(tracks: readonly Track[], id: string): number[] {
  const i = tracks.findIndex((t) => t.id === id);
  if (i < 0) return [];
  const out = [i];
  if (tracks[i].type !== 'video') return out;
  const d = trackDepth(tracks[i]);
  for (let j = i + 1; j < tracks.length; j++) {
    const t = tracks[j];
    if (t.type !== 'video') continue;
    if (trackDepth(t) <= d) break;
    out.push(j);
  }
  return out;
}

/** The video track directly above `id` in the list (ignoring audio tracks). */
function videoAbove(tracks: readonly Track[], index: number): Track | null {
  for (let j = index - 1; j >= 0; j--) if (tracks[j].type === 'video') return tracks[j];
  return null;
}

/** Whether Make Compositing Child can apply: a video track below another video track, not already as deep as it can go. */
export function canMakeChild(p: Project, id: string): boolean {
  const i = p.tracks.findIndex((t) => t.id === id);
  if (i < 0 || p.tracks[i].type !== 'video') return false;
  const above = videoAbove(p.tracks, i);
  return !!above && trackDepth(p.tracks[i]) <= trackDepth(above) && trackDepth(p.tracks[i]) < MAX_COMPOSITE_DEPTH;
}

export function canMakeParent(p: Project, id: string): boolean {
  const t = p.tracks.find((x) => x.id === id);
  return !!t && t.type === 'video' && trackDepth(t) > 0;
}

/** Whether the track has compositing children. */
export function isCompositingParent(p: Project, id: string): boolean {
  return compositingFamily(p.tracks, id).length > 1;
}

/**
 * Make Compositing Child: the track one level in, so it becomes a child of
 * the nearest video track above at its old level. With `family`, its own
 * children move with it (VEGAS: Ctrl+click).
 */
export function makeCompositingChild(p: Project, id: string, family = false): Project {
  if (!canMakeChild(p, id)) return p;
  const moving = new Set((family ? compositingFamily(p.tracks, id) : [p.tracks.findIndex((t) => t.id === id)]));
  return { ...p, tracks: normalizeCompositing(p.tracks.map((t, i) => (moving.has(i) ? withDepth(t, trackDepth(t) + 1) : t))) };
}

/**
 * Make Compositing Parent: the track one level out. Its children come out
 * with it (keeping their place under it); with `family` false they still
 * follow, since a child cannot be two levels deeper than its parent.
 */
export function makeCompositingParent(p: Project, id: string, family = true): Project {
  if (!canMakeParent(p, id)) return p;
  const moving = new Set(family ? compositingFamily(p.tracks, id) : [p.tracks.findIndex((t) => t.id === id)]);
  return { ...p, tracks: normalizeCompositing(p.tracks.map((t, i) => (moving.has(i) ? withDepth(t, trackDepth(t) - 1) : t))) };
}

/**
 * Tracks before removing `id`: its children move one level out so they stay
 * one group under whatever was its parent, instead of becoming children of
 * an unrelated track above.
 */
export function promoteChildren(tracks: Track[], id: string): Track[] {
  const fam = compositingFamily(tracks, id);
  if (fam.length < 2) return tracks;
  const kids = new Set(fam.slice(1));
  return tracks.map((t, i) => (kids.has(i) ? withDepth(t, trackDepth(t) - 1) : t));
}

/**
 * The depth a video track placed at `index` (before the track now there)
 * takes: that of the next video track below it, so it joins that track's
 * siblings (at the end of the list: the top level), never deeper than one
 * level under the video track above.
 */
export function depthAt(tracks: readonly Track[], index: number): number {
  let below = 0;
  for (let j = index; j < tracks.length; j++) if (tracks[j].type === 'video') { below = trackDepth(tracks[j]); break; }
  const above = videoAbove(tracks, index);
  return Math.max(0, Math.min(below, above ? trackDepth(above) + 1 : 0));
}

/** `track` (and, shifted by the same amount, the rest of its family) at `depth`. */
function rebase(block: Track[], depth: number): Track[] {
  const root = block.find((t) => t.type === 'video');
  if (!root) return block;
  const shift = depth - trackDepth(root);
  return shift ? block.map((t) => (t.type === 'video' ? withDepth(t, Math.max(0, trackDepth(t) + shift)) : t)) : block;
}

/** A new video track inserted at `index` joins the siblings of the track it is placed above. */
export function insertTrackAt(tracks: Track[], track: Track, index: number): Track[] {
  const at = Math.max(0, Math.min(index, tracks.length));
  const placed = track.type === 'video' ? rebase([track], depthAt(tracks, at)) : [track];
  return normalizeCompositing([...tracks.slice(0, at), ...placed, ...tracks.slice(at)]);
}

/**
 * Moves the track `id` to `to` (the index it takes once removed from the
 * list), with its compositing family when it is a parent. The family keeps
 * its internal structure; its root joins the siblings of the track it is
 * placed above (`depthAt`), so a move never silently makes it the child of
 * an unrelated track.
 */
export function moveTrackFamily(tracks: Track[], id: string, to: number): Track[] {
  const fam = compositingFamily(tracks, id);
  if (!fam.length) return tracks;
  const first = fam[0];
  const last = fam[fam.length - 1];
  // Audio tracks between the family's video tracks travel with it.
  const block = tracks.slice(first, last + 1);
  const rest = [...tracks.slice(0, first), ...tracks.slice(last + 1)];
  const at = Math.max(0, Math.min(rest.length, to));
  const placed = rebase(block, depthAt(rest, at));
  const out = normalizeCompositing([...rest.slice(0, at), ...placed, ...rest.slice(at)]);
  return out.every((t, i) => t === tracks[i]) ? tracks : out;
}

/** A node of the compositing tree: a video track and its children (bottom of the list first, as they are drawn). */
export interface CompositeNode<T> {
  item: T;
  children: CompositeNode<T>[];
}

/**
 * The compositing tree of `items` (video tracks with their depths, top of the
 * list first), returned in drawing order: bottom first, as the compositor
 * draws siblings over one another.
 */
export function compositeTree<T>(items: readonly T[], depth: (item: T) => number): CompositeNode<T>[] {
  let at = 0;
  const level = (d: number): CompositeNode<T>[] => {
    const out: CompositeNode<T>[] = [];
    while (at < items.length && depth(items[at]) >= d) {
      const item = items[at++];
      const node: CompositeNode<T> = { item, children: [] };
      if (at < items.length && depth(items[at]) > depth(item)) node.children = level(depth(item) + 1);
      out.push(node);
      if (d > 0 && at < items.length && depth(items[at]) < d) break;
    }
    return out.reverse();
  };
  const roots: CompositeNode<T>[] = [];
  while (at < items.length) roots.unshift(...level(0));
  return roots;
}

/**
 * Which video tracks take part in the picture: within each set of siblings
 * (the children of one parent, or the top level), a soloed track bypasses the
 * siblings that are not soloed; otherwise muted tracks are bypassed. A
 * bypassed parent takes its children with it; a soloed parent keeps its
 * children as they are (VEGAS: Muting/Soloing a track with compositing
 * children). Without a hierarchy this is the flat rule: solo wins over mute.
 */
export function playingVideoTracks(p: Project): Set<string> {
  const video = p.tracks.filter((t) => t.type === 'video');
  const out = new Set<string>();
  const visit = (nodes: CompositeNode<Track>[]) => {
    const solo = nodes.some((n) => n.item.solo);
    for (const n of nodes) {
      const plays = solo ? n.item.solo : !n.item.mute;
      if (!plays) continue;
      out.add(n.item.id);
      visit(n.children);
    }
  };
  visit(compositeTree(video, trackDepth));
  return out;
}
