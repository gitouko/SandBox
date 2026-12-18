/**
 * Native transitions as SandBox's (0.2.7).
 *
 * VEGAS names its OpenFX transitions by their id (`com.vegascreativesoftware:barndoor`) and keeps
 * their settings by name; seven are kept in VEGAS's own records, by class. Which class is which, and
 * the order of their choices, is as BananaV reads them (crates/ui-egui/src/veg_ui.rs,
 * crates/effects/src/transitions, GPL-3.0-or-later; see THIRD_PARTY_NOTICES.md). No owner's project
 * holds a transition, so every mapping here is inferred: the settings are taken over only where
 * their names are the transition's, and what is not understood is said and kept.
 */

import { TRANSITION_INFO, type ProgressPoint, type TransitionKind, type TransitionSpec, createTransition } from '../transitions.ts';
import { TRANSITION_PRESETS_027 } from '../transitionPresets027.ts';
import { isKind027 } from '../transitions027.ts';
import type { Interp } from '../anim.ts';
import type { ParamValue } from '../params.ts';
import type { VegEffect, VegEnvelope, VegValue } from './document.ts';

const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

const CLASSES: Record<string, TransitionKind> = {
  '5856937C-3603-4378-83CF-889423820F39': 'portals', 'BF8EF6DA-4ED5-4F9C-B549-919490F88B2F': 'venetian-blinds', 'F4D82040-D40F-44AD-BB24-6AAB29DC21F1': 'cascade-3d', '573FA5A1-F314-4539-9BB1-77FA92D4E7CD': 'fly-3d',
  'E38B2B4A-BA99-4F67-B533-1997297850DD': 'shuffle-3d', 'C843A552-AAEB-411C-8481-CF4C52A336E3': 'blinds-3d', 'E97A8331-D099-440D-AAC5-9B7CC856AE9F': 'gradient-wipe',
};

/** Plug-in ids without their vendor, signs and case. */
const NAMES: Record<string, TransitionKind> = {
  linearwipe: 'linear-wipe', clockwipe: 'clock-wipe', iris: 'iris', barndoor: 'barn-door', venetianblinds: 'venetian-blinds', starwipe: 'star-wipe', push: 'push', slide: 'slide', squeeze: 'squeeze', split: 'split', swap: 'swap', zoom: 'zoom', spiral: 'spiral',
  flash: 'flash', dissolve: 'dissolve', crosseffect: 'cross-effect', portals: 'portals', '3dblinds': 'blinds-3d', '3dcascade': 'cascade-3d', '3dflyinout': 'fly-3d', '3dshuffle': 'shuffle-3d', pageloop: 'page-loop', pagepeel: 'page-peel', pageroll: 'page-roll', gradientwipe: 'gradient-wipe',
};

/** VEGAS's order of a choice where SandBox's differs. */
const CHOICES: Partial<Record<TransitionKind, Record<string, string[]>>> = {
  'clock-wipe': { direction: ['cw', 'ccw'] }, iris: { shape: ['circle', 'oval', 'oval', 'rectangle', 'diamond', 'rectangle'], direction: ['in', 'out'] }, push: { direction: ['up', 'down', 'left', 'right'] }, swap: { direction: ['up', 'down', 'left', 'right'] },
  'blinds-3d': { direction: ['right', 'down', 'left', 'up'] },
};
/** Settings whose native names are not SandBox's. */
const ALIASES: Partial<Record<TransitionKind, Record<string, string>>> = {
  'clock-wipe': { featherangle: 'feather' }, 'page-peel': { peelangle: 'angle', foldradius: 'radius', slideamount: 'slide', peelopacity: 'opacity' }, 'page-roll': { rollangle: 'angle', foldradius: 'radius', slideamount: 'slide', rollopacity: 'opacity' },
  'page-loop': { paperangle: 'angle', paperopacity: 'opacity', loopradius: 'radius', loopposition: 'position' },
};

export function transitionKindOf(fx: Pick<VegEffect, 'plugin'>): TransitionKind | null {
  const id = fx.plugin.replace(/^\{|\}$/g, '');
  const ofx = /^(?:Svfx:)?com\.(?:vegascreativesoftware|sonycreativesoftware):(.+)$/i.exec(id);
  return (ofx ? NAMES[plain(ofx[1])] : CLASSES[id.toUpperCase()]) ?? null;
}

const numbersOf = (v: VegValue): number[] | null => (v.kind === 'numbers' && v.value.every((n) => Number.isFinite(n)) ? v.value : null);

export interface MappedTransition { spec: TransitionSpec; /** Native settings that were not taken over. */ left: string[]; /** How the settings were found. */ by: 'names' | 'preset' | 'defaults' }

/** A native transition as SandBox's, or null for one SandBox does not have. `interp`: the fade's own curve. */
export function mapTransition(fx: VegEffect, interp: Interp): MappedTransition | null {
  const kind = transitionKindOf(fx);
  if (!kind) return null;
  const info = TRANSITION_INFO[kind];
  const left: string[] = [];
  const params: Record<string, ParamValue> = {};
  let read = 0;
  for (const [name, value] of fx.params) {
    const key = plain(name);
    // How far it had gone when the project was saved: not a setting.
    if (key === 'transition') continue;
    const d = info.params.find((x) => plain(x.id) === (ALIASES[kind]?.[key] ?? key) || plain(x.label) === key);
    const n = numbersOf(value);
    if (!d || !n?.length) {
      // Slide's angle is one of SandBox's four sides where it is level or upright.
      if (kind === 'slide' && key === 'angle' && n && Math.abs(n[0] / 90 - Math.round(n[0] / 90)) < 1e-6) { params.direction = ['left', 'up', 'right', 'down'][((Math.round(n[0] / 90) % 4) + 4) % 4]; read++; continue; }
      if (kind === 'slide' && key === 'direction' && n) { params.mode = n[0] >= 0.5 ? 'out' : 'in'; read++; continue; }
      left.push(name);
      continue;
    }
    if (d.type === 'number') params[d.id] = n[0];
    else if (d.type === 'bool') params[d.id] = n[0] !== 0;
    else if (d.type === 'choice') { const list = CHOICES[kind]?.[d.id] ?? d.options.map((o) => o.value); const v = list[Math.round(n[0])]; if (v === undefined) { left.push(name); continue; } params[d.id] = v; }
    else if (d.type === 'color') params[d.id] = [n[0], n[1] ?? 0, n[2] ?? 0, 1];
    // OpenFX counts points from the bottom.
    else if (d.type === 'vector' && n.length >= 2) params[d.id] = [n[0], 1 - n[1]];
    else { left.push(name); continue; }
    read++;
  }
  // Slide's native direction is its In / Out; SandBox's `direction` is the side.
  if (read) return { spec: createTransition(kind, params, interp), left, by: 'names' };
  const preset = isKind027(kind) && fx.preset ? TRANSITION_PRESETS_027[kind].presets.find((p) => plain(p.name) === plain(fx.preset)) : undefined;
  return { spec: createTransition(kind, preset?.params, interp), left, by: preset ? 'preset' : info.params.length ? 'defaults' : 'names' };
}

/** Parts a native progress envelope counts a fade in. */
const FADE_PARTS = 1_000_000;
export const NATIVE_PROGRESS_KIND = 200;

/** A fade's native progress envelope as a drawn progress; undefined without one, or for one that only goes straight from 0 to 1. */
export function progressOf(env: VegEnvelope | undefined, curve: (n: number) => Interp): ProgressPoint[] | undefined {
  if (!env) return undefined;
  const out = env.points.filter((p) => Number.isFinite(p.value)).map((p): ProgressPoint => ({ u: Math.min(1, Math.max(0, Number(p.time) / FADE_PARTS)), v: Math.min(1, Math.max(0, p.value)), interp: curve(p.curve) }));
  if (out.length < 2 || (out.length === 2 && out[0].u === 0 && out[0].v === 0 && out[0].interp === 'linear' && out[1].u === 1 && out[1].v === 1)) return undefined;
  return out;
}
