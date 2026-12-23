/**
 * What an event shows when its VEGAS project names a plug-in that is missing (0.2.7).
 *
 * SandBox's own way, and the default: the missing effect is left out and every other effect works
 * (the best available picture).
 *
 * VEGAS's way, as an option of the project (`ProjectSettings.chainStop`): an effect whose plug-in
 * VEGAS itself does not have ends the event's chain, and nothing after it is applied. Found on the
 * owner's renders: in THE EPICNESS OF FLIPPY the three events with effects after one of the missing
 * classes 2246E033 and 8EFD2490 show none of those; in CoolVEGReplace an event's Wave is applied and
 * the Invert after the missing 4F0EAA90 is not.
 *
 * Only event chains are cut: that is where it was seen. Media, track and output chains keep every
 * effect. A file cannot say which plug-ins the VEGAS that made a render had, so the person picks
 * them; those no list of VEGAS plug-ins knows are suggested. Pan/Crop, and effects added in SandBox,
 * always stay.
 */

import { videoFxIdentity } from './veg/catalog.ts';
import type { Effect } from './effects.ts';
import type { Id, NativeRecord, Project, VideoEvent } from './model.ts';

/** At most this many plug-ins are named in a project's setting. */
export const MAX_CHAIN_STOPS = 64;

const missing = (r: NativeRecord): boolean => r.kind === 'video-fx' && !r.mapped && !r.bypass && r.position !== undefined;

/** The effects of an event that come after a missing plug-in of `stops` in its native chain. */
export function cutEffects(e: VideoEvent, stops: readonly string[] | undefined): ReadonlySet<Id> | null {
  const records = e.native?.records;
  if (!stops?.length || !records) return null;
  let end = Infinity;
  for (const r of records) if (missing(r) && r.position! < end && stops.includes(r.plugin)) end = r.position!;
  if (end === Infinity) return null;
  const cut = new Set<Id>();
  for (const r of records) if (r.kind === 'video-fx' && r.mapped && (r.position ?? -1) > end) cut.add(r.mapped);
  return cut.size ? cut : null;
}

/** An event's chain as it is shown: whole, or without what comes after a missing plug-in. */
/**
 * Reduce interlace flicker (0.3.4): before everything else each line of the source becomes a
 * quarter of the one above, half of itself and a quarter of the one below. A detail one line high,
 * which an interlaced screen shows every second field only, then lies on two lines at least.
 */
const LINE_BLEND: Effect = {
  id: 'reduce-interlace', kind: 'convolution', bypass: false,
  params: { r1c1: 0, r1c2: 1, r1c3: 0, r2c1: 0, r2c2: 2, r2c3: 0, r3c1: 0, r3c2: 1, r3c3: 0, rotation: 0, scale: 1, offset: 0, normalize: true },
} as unknown as Effect;

export function shownChain(p: Project, e: VideoEvent): { effects: Effect[]; panCropIndex: number } {
  const at = Math.min(e.effects.length, e.panCropIndex ?? 0);
  const cut = cutEffects(e, p.settings.chainStop);
  if (e.reduceInterlace) {
    const own = shownChain(p, { ...e, reduceInterlace: undefined });
    return { effects: [LINE_BLEND, ...own.effects], panCropIndex: own.panCropIndex + 1 };
  }
  if (!cut) return { effects: e.effects, panCropIndex: at };
  return { effects: e.effects.filter((fx) => !cut.has(fx.id)), panCropIndex: e.effects.slice(0, at).filter((fx) => !cut.has(fx.id)).length };
}

export interface MissingPlugin {
  plugin: string;
  name: string;
  /** Events whose chain has it, and how many effects after it would not be shown. */
  events: number;
  after: number;
  /** In no list of VEGAS plug-ins known to SandBox: likely missing in VEGAS too. */
  unidentified: boolean;
}

/** The plug-ins a project's event chains name and SandBox does not have. */
export function missingPlugins(p: Project): MissingPlugin[] {
  const out = new Map<string, MissingPlugin>();
  for (const t of p.tracks) for (const e of t.events) {
    if (e.type !== 'video' || !e.native?.records) continue;
    for (const r of e.native.records) {
      if (!missing(r)) continue;
      let m = out.get(r.plugin);
      if (!m) out.set(r.plugin, (m = { plugin: r.plugin, name: r.name, events: 0, after: 0, unidentified: videoFxIdentity(r.layout === 'ofx' ? 'ofx' : 'legacy', r.plugin).source === 'unknown' }));
      m.events++;
      m.after += cutEffects(e, [r.plugin])?.size ?? 0;
    }
  }
  return [...out.values()].sort((a, b) => Number(b.unidentified) - Number(a.unidentified) || b.after - a.after || a.name.localeCompare(b.name));
}
