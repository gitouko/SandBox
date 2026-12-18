/**
 * Window layouts (0.2.7): the workspace's arrangement, named and kept by this browser. Three come
 * with SandBox, as VEGAS's do (Default Editing, FX Editing and Audio Editing); the person's own are
 * saved alongside, up to ten. A layout holds sizes and which panes show, never anything of a project.
 */

import { store } from '../persist/store.ts';

export type SideTab = 'media' | 'video-fx' | 'audio-fx' | 'transition' | 'generator' | 'compositor';
export interface WindowLayout {
  name: string;
  /** The side pane's width in pixels, and the upper half's share of the window's height. */
  side: number;
  upper: number;
  master: boolean;
  masterWidth: number;
  meters: boolean;
  tab: SideTab;
  /** Event FX opens with the layout (for the selected video event). */
  eventFx: boolean;
}

export const FACTORY_LAYOUTS: readonly WindowLayout[] = [
  { name: 'Default Editing', side: 340, upper: 0.5, master: true, masterWidth: 150, meters: true, tab: 'media', eventFx: false },
  { name: 'FX Editing', side: 440, upper: 0.62, master: false, masterWidth: 150, meters: false, tab: 'video-fx', eventFx: true },
  { name: 'Audio Editing', side: 300, upper: 0.32, master: true, masterWidth: 260, meters: true, tab: 'audio-fx', eventFx: false },
];
export const MAX_LAYOUTS = 10;
const KEY = 'windowLayouts';
const TABS: readonly SideTab[] = ['media', 'video-fx', 'audio-fx', 'transition', 'generator', 'compositor'];

/** A layout of the right shape and in range, or null. */
export function validLayout(v: unknown): WindowLayout | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const n = (x: unknown, lo: number, hi: number, d: number) => (typeof x === 'number' && Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d);
  const name = typeof o.name === 'string' ? o.name.trim().slice(0, 60) : '';
  if (!name) return null;
  return {
    name, side: n(o.side, 220, 700, 340), upper: n(o.upper, 0.15, 0.85, 0.5), master: o.master !== false, masterWidth: n(o.masterWidth, 96, 600, 150),
    meters: o.meters !== false, tab: TABS.includes(o.tab as SideTab) ? (o.tab as SideTab) : 'media', eventFx: o.eventFx === true,
  };
}

let own: WindowLayout[] = [];
export const userLayouts = (): readonly WindowLayout[] => own;

export async function loadLayouts(): Promise<void> {
  const v = await store.loadPref<unknown>(KEY).catch(() => null);
  own = (Array.isArray(v) ? v : []).map(validLayout).filter((x): x is WindowLayout => !!x).slice(0, MAX_LAYOUTS);
}

/** Saves a layout under its name (replacing one of the person's of that name); false when the name is a factory one or there is no room. */
export function saveLayout(l: WindowLayout): 'saved' | 'factory' | 'full' {
  const v = validLayout(l);
  if (!v || FACTORY_LAYOUTS.some((f) => f.name.toLowerCase() === v.name.toLowerCase())) return 'factory';
  const i = own.findIndex((x) => x.name.toLowerCase() === v.name.toLowerCase());
  if (i < 0 && own.length >= MAX_LAYOUTS) return 'full';
  own = i < 0 ? [...own, v] : own.map((x, k) => (k === i ? v : x));
  void store.savePref(KEY, own).catch(() => {});
  return 'saved';
}

export function deleteLayout(name: string): void {
  own = own.filter((x) => x.name !== name);
  void store.savePref(KEY, own).catch(() => {});
}
