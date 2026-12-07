/**
 * Native Pan/Crop masks → SandBox's editable masks (0.2.3). Serves the
 * import (a new `.veg` gets its masks applied) and Re-evaluate Native
 * Compatibility (a project imported before 0.2.3 gets them on request).
 *
 * The native record (`NativeMask`, as `read.ts` decodes it) holds keyframes
 * of paths of anchors with absolute tangent ends; SandBox's anchors keep
 * their handles relative to the point, so a native tangent end T of anchor P
 * becomes the handle T − P (the same curve). Ids are the native 64-bit ids
 * as decimal text, so keys correspond exactly as they do natively. Times are
 * 100 ns units from the event's animation origin (`unitsToTicks`, the
 * importer's own conversion). Field meanings follow BananaV b90f413's reader
 * (research), confirmed on the owner's corpus where values occur:
 *
 * - anchor kind −1 no handles (corner), 0 split, 1 in line (smooth), 2 even;
 * - path mode 0 disabled, 1 positive, 2 negative; feather 0 none, 1 in,
 *   2 out, 3 both; the feather amount a fraction of the picture's shorter
 *   side (VEGAS's Feather % / 100), at most 0.5;
 * - older files leave mode, feather and opacity below zero: the mode then
 *   comes from flag 4 (negative), the feather kind from the amount's sign
 *   (out when not negative), opacity is 1 — reported as inferred.
 */

import type { AnchorKind, Interp, MaskAnchor, MaskFeather, MaskKey, MaskMode, MaskPath, NativeMask, PanMask } from '../model.ts';
import type { Ticks } from '../time.ts';
import { MAX_FEATHER, sameTopology } from '../mask.ts';
import { NATIVE_CURVES } from './read.ts';
import { unitsToTicks } from './units.ts';
import type { CompatStatus } from './import.ts';

/** What a mapping could not carry exactly, by code (kept on the native record as `mappedNotes`). */
export const MASK_NOTES: Record<string, { status: CompatStatus; title: string }> = {
  'older-layout': { status: 'inferred', title: 'Pan/Crop masks of an older record layout: mode, feather kind and opacity read from their older encoding (research layout)' },
  topology: { status: 'partial', title: 'Animated Pan/Crop masks whose anchors change between keyframes: each keyframe\'s shape holds until the next (the change is not morphed)' },
  'anchor-kind': { status: 'partial', title: 'Pan/Crop mask anchors of an unknown kind: their handles are kept as stored and edit as split handles' },
  'unknown-mode': { status: 'partial', title: 'Pan/Crop mask paths of an unknown mode or feather kind: applied as positive, without feathering' },
  invalid: { status: 'partial', title: 'Pan/Crop mask paths with values that are not numbers: left out of the editable mask (the native record keeps them)' },
  'duplicate-id': { status: 'partial', title: 'Pan/Crop mask paths or anchors sharing an id: given distinct ids in the editable mask' },
  'duplicate-time': { status: 'partial', title: 'Pan/Crop mask keyframes at the same time: the first is used' },
  'feather-clamped': { status: 'partial', title: 'Pan/Crop mask feathering beyond 50 %: limited to 50 %' },
  truncated: { status: 'partial', title: 'Pan/Crop masks larger than SandBox keeps (keyframes, paths or anchors beyond its bounds): the part beyond them is not applied' },
  'timing-inferred': { status: 'inferred', title: 'Animated Pan/Crop masks recovered in a project imported before 0.2.3: their keyframe times are placed from the event\'s first Pan/Crop keyframe (the import did not record their origin)' },
};

const ANCHOR_KIND: Record<number, AnchorKind> = { [-1]: 'corner', 0: 'split', 1: 'smooth', 2: 'even' };
const MODE: Record<number, MaskMode> = { 0: 'disabled', 1: 'positive', 2: 'negative' };
const FEATHER: Record<number, MaskFeather> = { 0: 'none', 1: 'in', 2: 'out', 3: 'both' };

/**
 * The editable mask of a native mask whose keys are at animation time `base`
 * + their own time, with the codes of what it could not carry exactly; null
 * when the native mask has no path at all (nothing to map).
 */
export function mapNativeMask(native: NativeMask, base: Ticks): { mask: PanMask; notes: string[] } | null {
  if (!native.keys.some((k) => k.paths.length)) return null;
  const notes = new Set<string>();
  if (native.truncated) notes.add('truncated');
  const keys: MaskKey[] = [];
  const sorted = native.keys.map((k) => ({ k, t: BigInt(k.time) })).sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  for (const { k, t } of sorted) {
    let time: Ticks;
    try { time = base + unitsToTicks(t); } catch { notes.add('invalid'); continue; }
    if (keys.length && keys[keys.length - 1].time === time) { notes.add('duplicate-time'); continue; }
    const interp = (NATIVE_CURVES[k.curve] ?? 'linear') as Interp;
    const paths: MaskPath[] = [];
    const pathIds = new Set<string>();
    for (const np of k.paths) {
      const finite = [np.opacity, np.featherAmount, ...np.anchors.flatMap((a) => [a.x, a.y, a.inX, a.inY, a.outX, a.outY])].every(Number.isFinite);
      if (!finite) { notes.add('invalid'); continue; }
      let mode: MaskMode;
      if (np.mode < 0) { mode = (np.flags & 4) !== 0 ? 'negative' : 'positive'; notes.add('older-layout'); }
      else if (MODE[np.mode]) mode = MODE[np.mode];
      else { mode = 'positive'; notes.add('unknown-mode'); }
      let feather: MaskFeather;
      if (np.feather < 0) { feather = np.featherAmount >= 0 ? 'out' : 'in'; notes.add('older-layout'); }
      else if (FEATHER[np.feather]) feather = FEATHER[np.feather];
      else { feather = 'none'; notes.add('unknown-mode'); }
      let opacity = np.opacity;
      if (opacity < 0) { opacity = 1; notes.add('older-layout'); }
      const amount = Math.abs(np.featherAmount);
      if (amount > MAX_FEATHER && feather !== 'none') notes.add('feather-clamped');
      const anchorIds = new Set<string>();
      const anchors: MaskAnchor[] = np.anchors.map((a) => {
        let kind = ANCHOR_KIND[a.kind];
        if (!kind) { kind = 'split'; notes.add('anchor-kind'); }
        let id = a.id;
        if (anchorIds.has(id)) { notes.add('duplicate-id'); let n = 2; while (anchorIds.has(`${a.id}_${n}`)) n++; id = `${a.id}_${n}`; }
        anchorIds.add(id);
        return { id, x: a.x, y: a.y, ix: a.inX - a.x, iy: a.inY - a.y, ox: a.outX - a.x, oy: a.outY - a.y, kind };
      });
      let id = np.id;
      if (pathIds.has(id)) { notes.add('duplicate-id'); let n = 2; while (pathIds.has(`${np.id}_${n}`)) n++; id = `${np.id}_${n}`; }
      pathIds.add(id);
      paths.push({ id, closed: np.closed, mode, opacity: Math.max(0, Math.min(1, opacity)), feather, featherAmount: Math.min(MAX_FEATHER, amount), antialias: np.antialias, anchors });
    }
    keys.push({ time, interp, paths });
  }
  if (!keys.length) return null;
  // Keys interpolate only where a path keeps its anchors (`mask.ts`); report where it does not.
  for (let i = 0; i + 1 < keys.length; i++) {
    for (const p of keys[i].paths) {
      const q = keys[i + 1].paths.find((x) => x.id === p.id);
      if (!q || !sameTopology(p, q)) notes.add('topology');
    }
  }
  const order = [...notes].sort();
  return { mask: { enabled: native.enabled, applyToFx: native.applyToFx, keys }, notes: order };
}

/** The status a mapped native mask reports (the most significant of its notes; implemented without any). */
export function mappedStatus(notes: readonly string[] | undefined): CompatStatus {
  const s = (notes ?? []).map((n) => MASK_NOTES[n]?.status ?? 'partial');
  return s.includes('partial') ? 'partial' : s.includes('inferred') ? 'inferred' : 'implemented';
}

/** A short description of a native mask for report rows: keyframes and paths. */
export function maskShape(native: NativeMask): string {
  const paths = new Set(native.keys.flatMap((k) => k.paths.map((x) => x.id))).size;
  const anchors = native.keys[0]?.paths.reduce((n, p) => n + p.anchors.length, 0) ?? 0;
  return `${native.keys.length} mask keyframe${native.keys.length === 1 ? '' : 's'}, ${paths} path${paths === 1 ? '' : 's'}, ${anchors} anchor${anchors === 1 ? '' : 's'} at the first`;
}

/** Report rows of a native mask as it stands on its event (import and current report alike). */
export function maskFindings(native: NativeMask, editable: PanMask | undefined): { code: string; status: CompatStatus; area: 'processing' | 'structure'; title: string }[] {
  const out: { code: string; status: CompatStatus; area: 'processing' | 'structure'; title: string }[] = [];
  const paths = native.keys.some((k) => k.paths.length);
  if (!paths) return out;
  // A mapped mask whose paths were all deleted is removed, like one deleted whole.
  if (native.mapped && editable && !editable.keys.some((k) => k.paths.length)) editable = undefined;
  if (native.mapped && editable) {
    const status = mappedStatus(native.mappedNotes);
    const how = native.mapped === 'recovered' ? ' — recovered after the import' : '';
    out.push(editable.enabled
      ? { code: native.mapped === 'recovered' ? 'pan-mask-recovered' : 'pan-mask-mapped', status, area: 'processing', title: `Pan/Crop masks applied: paths, anchors and handles, modes, opacity, feathering, anti-aliasing and keyframes (SandBox's rasterization; not yet compared with a VEGAS render)${how}` }
      : { code: 'pan-mask-off', status, area: 'structure', title: `Pan/Crop masks carried over, switched off${native.enabled ? ' since (the event shows unmasked)' : ' as in VEGAS'}${how}` });
    for (const n of native.mappedNotes ?? []) if (MASK_NOTES[n]) out.push({ code: `pan-mask-${n}`, status: MASK_NOTES[n].status, area: 'processing', title: MASK_NOTES[n].title });
    return out;
  }
  if (native.mapped) {
    out.push({ code: 'pan-mask-removed', status: 'preserved', area: 'structure', title: 'Pan/Crop masks carried over, since removed from the event (the native mask stays kept; Re-evaluate does not bring it back)' });
    return out;
  }
  if (editable) {
    out.push({ code: 'pan-mask-own', status: 'preserved', area: 'structure', title: 'Pan/Crop masks kept with the event, not applied: the event has a mask of its own, which Re-evaluate never replaces' });
    return out;
  }
  out.push(native.enabled
    ? { code: 'pan-mask', status: 'preserved', area: 'processing', title: 'Pan/Crop masks kept with the event but not applied (Re-evaluate Native Compatibility applies them)' }
    : { code: 'pan-mask-off', status: 'preserved', area: 'structure', title: 'Pan/Crop masks switched off in VEGAS: kept with the event' });
  if (native.truncated) out.push({ code: 'pan-mask-truncated', status: 'partial', area: 'processing', title: MASK_NOTES.truncated.title });
  return out;
}
