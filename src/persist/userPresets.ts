/**
 * User presets (0.2.2): named snapshots of an effect's parameters (Video FX,
 * Audio FX) or of a Track Motion box, 2D Shadow or 2D Glow look, kept by the
 * application in IndexedDB (the `prefs` store), never in projects.
 *
 * A preset is an independent, validated copy of values with a stable id: it
 * refers to no effect instance and no event, so renaming or deleting one
 * never changes an applied effect, and a project never needs anyone's preset
 * collection. Factory presets live in `components.ts` and cannot be renamed,
 * overwritten or deleted here.
 *
 * Effect presets hold the values at the keyframe cursor when saved; applying
 * one sets those values at the cursor (`setEffectParamsAt`: static
 * parameters change everywhere, animated ones get a keyframe at the cursor),
 * so existing animation is never deleted.
 */

import { componentById } from '../core/components.ts';
import { isEffectKind, sanitizeEffectParams } from '../core/effects.ts';
import { isAudioEffectKind, sanitizeAudioEffectParams } from '../core/audioEffects.ts';
import type { Params } from '../core/params.ts';
import { compositorKindOf, sanitizeCompositorParams } from '../core/compositors.ts';
import { newId } from '../core/model.ts';
import { createTransition, isTransitionKind } from '../core/transitions.ts';
import { isGeneratorKind, sanitizeGeneratorParams } from '../core/generators.ts';
import { onStoredElsewhere, store } from './store.ts';

export type PresetType = 'video-fx' | 'audio-fx' | 'track-motion' | 'compositor' | 'transition' | 'generator';
/** Track Motion presets: what part of the motion they hold. */
export type MotionPresetPart = 'position' | 'shadow' | 'glow';

export interface UserPreset {
  /** Stable identity (drag payloads and menus refer to it, never to a list position). */
  id: string;
  type: PresetType;
  /** The effect kind, or the Track Motion part. */
  component: string;
  name: string;
  params: Params;
  /** The schema the values follow (SandBox's project format when saved). */
  version: number;
}

/** The format of an exported backup. */
interface Backup {
  app: 'SandBox';
  kind: 'user-presets';
  version: 1;
  presets: UserPreset[];
}

const KEY = 'userPresets';
/** How many presets the collection keeps (a guard against runaway imports). */
export const MAX_PRESETS = 5000;
export const MAX_PRESET_NAME = 120;

let presets: UserPreset[] = [];
const listeners = new Set<() => void>();
let loaded: Promise<void> | null = null;

const MOTION_FIELDS: Record<MotionPresetPart, readonly string[]> = {
  position: ['x', 'y', 'w', 'h', 'rotation', 'orientation', 'px', 'py'],
  shadow: ['x', 'y', 'sx', 'sy', 'rotation', 'color', 'blur', 'intensity'],
  glow: ['x', 'y', 'sx', 'sy', 'rotation', 'color', 'blur', 'intensity'],
};

/** Validates a preset's values for its component (unknown fields dropped, ranges enforced); null when it cannot be used. */
export function validatePreset(v: unknown): UserPreset | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const type = o.type;
  const component = typeof o.component === 'string' ? o.component : '';
  const name = typeof o.name === 'string' ? o.name.trim().slice(0, MAX_PRESET_NAME) : '';
  if (!name || !o.params || typeof o.params !== 'object') return null;
  const id = typeof o.id === 'string' && /^[\w-]{1,64}$/.test(o.id) ? o.id : newId();
  const version = typeof o.version === 'number' && Number.isFinite(o.version) ? o.version : 0;
  try {
    if (type === 'video-fx' && isEffectKind(component)) return { id, type, component, name, params: sanitizeEffectParams(component, o.params) as unknown as Params, version };
    if (type === 'audio-fx' && isAudioEffectKind(component)) return { id, type, component, name, params: sanitizeAudioEffectParams(component, o.params), version };
    if (type === 'transition' && isTransitionKind(component)) return { id, type, component, name, params: createTransition(component, o.params as Params).params, version };
    if (type === 'generator' && isGeneratorKind(component)) return { id, type, component, name, params: sanitizeGeneratorParams(component, o.params), version };
    const ck = type === 'compositor' ? compositorKindOf(component) : null;
    if (ck) return { id, type: 'compositor', component, name, params: sanitizeCompositorParams(ck, o.params), version };
    if (type === 'track-motion' && (component === 'position' || component === 'shadow' || component === 'glow')) {
      const src = o.params as Record<string, unknown>;
      const params: Params = {};
      for (const f of MOTION_FIELDS[component]) {
        const x = src[f];
        if (f === 'color') {
          if (Array.isArray(x) && x.length === 4 && x.every((c) => typeof c === 'number' && c >= 0 && c <= 1)) params.color = x as number[];
        } else if (typeof x === 'number' && Number.isFinite(x) && Math.abs(x) <= 1e6) params[f] = x;
      }
      if (component === 'position' && (params.w === 0 || params.h === 0)) return null;
      return Object.keys(params).length ? { id, type, component, name, params, version } : null;
    }
  } catch { return null; }
  return null;
}

/** Loads the collection once (later calls share the promise). */
export function loadUserPresets(): Promise<void> {
  loaded ??= readPresets();
  return loaded;
}

// Another tab changed the collection: read it again, so this tab never writes back an older copy.
onStoredElsewhere(KEY, () => { loaded = readPresets(); });

function readPresets(): Promise<void> {
  return store.loadPref<unknown>(KEY).then((v) => {
    const list = Array.isArray(v) ? v : [];
    const seen = new Set<string>();
    presets = [];
    for (const x of list.slice(0, MAX_PRESETS)) {
      const p = validatePreset(x);
      if (p && !seen.has(p.id)) { seen.add(p.id); presets.push(p); }
    }
    emit();
  }).catch(() => {});
}

function emit(): void {
  for (const f of listeners) f();
}

function persist(): void {
  void store.savePref(KEY, presets).catch(() => {});
  emit();
}

/** Called whenever the collection changes (the organizers and editors refresh). */
export function onUserPresetsChange(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

/** The user presets of one component, by name. */
export function userPresetsOf(type: PresetType, component: string): UserPreset[] {
  // Deform's settings are the same before and after 0.2.5, so presets saved for the old one serve the new one.
  const same = type === 'video-fx' && component === 'deform-2' ? ['deform-2', 'deform'] : [component];
  return presets.filter((p) => p.type === type && same.includes(p.component)).sort((a, b) => a.name.localeCompare(b.name));
}

export const userPresetById = (id: string): UserPreset | undefined => presets.find((p) => p.id === id);

export const allUserPresets = (): readonly UserPreset[] => presets;

/** Factory preset names of a component (protected). */
export function factoryNames(type: PresetType, component: string): string[] {
  if (type === 'track-motion') return (MOTION_FACTORY[component as MotionPresetPart] ?? []).map((p) => p.name);
  // Effects outside the organizers (track-only ones) still have their Default.
  return componentById(component, type)?.presets.map((p) => p.name) ?? ['Default'];
}

export type SaveResult = { ok: true; preset: UserPreset } | { ok: false; reason: 'empty' | 'factory' | 'exists' | 'invalid' | 'full' };

/**
 * Saves values under `name`. A user preset of the same component and name is
 * replaced only with `overwrite` (otherwise 'exists', so the caller asks
 * first); a factory preset's name is refused.
 */
export function saveUserPreset(type: PresetType, component: string, name: string, params: Params, version: number, overwrite = false): SaveResult {
  const n = name.trim().slice(0, MAX_PRESET_NAME);
  if (!n) return { ok: false, reason: 'empty' };
  if (factoryNames(type, component).some((f) => f.toLowerCase() === n.toLowerCase())) return { ok: false, reason: 'factory' };
  const same = presets.find((p) => p.type === type && p.component === component && p.name.toLowerCase() === n.toLowerCase());
  if (same && !overwrite) return { ok: false, reason: 'exists' };
  const p = validatePreset({ id: same?.id ?? newId(), type, component, name: n, params: structuredClone(params), version });
  if (!p) return { ok: false, reason: 'invalid' };
  if (!same && presets.length >= MAX_PRESETS) return { ok: false, reason: 'full' };
  presets = same ? presets.map((x) => (x.id === same.id ? p : x)) : [...presets, p];
  persist();
  return { ok: true, preset: p };
}

export function renameUserPreset(id: string, name: string): SaveResult {
  const p = userPresetById(id);
  const n = name.trim().slice(0, MAX_PRESET_NAME);
  if (!p) return { ok: false, reason: 'invalid' };
  if (!n) return { ok: false, reason: 'empty' };
  if (factoryNames(p.type, p.component).some((f) => f.toLowerCase() === n.toLowerCase())) return { ok: false, reason: 'factory' };
  if (presets.some((x) => x.id !== id && x.type === p.type && x.component === p.component && x.name.toLowerCase() === n.toLowerCase())) return { ok: false, reason: 'exists' };
  const next = { ...p, name: n };
  presets = presets.map((x) => (x.id === id ? next : x));
  persist();
  return { ok: true, preset: next };
}

export function deleteUserPreset(id: string): void {
  if (!presets.some((p) => p.id === id)) return;
  presets = presets.filter((p) => p.id !== id);
  persist();
}

/** A backup of every user preset (JSON text). */
export function exportUserPresets(): string {
  const b: Backup = { app: 'SandBox', kind: 'user-presets', version: 1, presets };
  return JSON.stringify(b, null, 1);
}

/**
 * Adds the presets of a backup. Invalid entries are skipped; an entry whose
 * component and name match an existing user preset replaces it only with
 * `replace` (else it is skipped); factory names are skipped.
 */
export function importUserPresets(text: string, replace = false, dryRun = false): { added: number; replaced: number; skipped: number; conflicts: number } {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new Error('This file is not a SandBox preset backup (not JSON).'); }
  const d = doc as Partial<Backup>;
  if (!d || d.app !== 'SandBox' || d.kind !== 'user-presets' || !Array.isArray(d.presets)) throw new Error('This file is not a SandBox preset backup.');
  let added = 0;
  let replaced = 0;
  let skipped = 0;
  let conflicts = 0;
  let next = presets.slice();
  for (const raw of d.presets.slice(0, MAX_PRESETS)) {
    const p = validatePreset({ ...(raw as object), id: newId() });
    if (!p || factoryNames(p.type, p.component).some((f) => f.toLowerCase() === p.name.toLowerCase())) { skipped++; continue; }
    const same = next.find((x) => x.type === p.type && x.component === p.component && x.name.toLowerCase() === p.name.toLowerCase());
    if (same) {
      conflicts++;
      if (!replace) { skipped++; continue; }
      next = next.map((x) => (x.id === same.id ? { ...p, id: same.id } : x));
      replaced++;
    } else {
      if (next.length >= MAX_PRESETS) { skipped++; continue; }
      next.push(p);
      added++;
    }
  }
  if (dryRun) return { added, replaced, skipped, conflicts };
  presets = next;
  persist();
  return { added, replaced, skipped, conflicts };
}

/** A backup's presets that this version can use (valid, not a factory name, one per name), and how many it held. */
export function usablePresets(text: string): { list: UserPreset[]; total: number } {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new Error('This file is not a SandBox preset backup (not JSON).'); }
  const d = doc as Partial<Backup>;
  if (!d || d.app !== 'SandBox' || d.kind !== 'user-presets' || !Array.isArray(d.presets)) throw new Error('This file is not a SandBox preset backup.');
  const list: UserPreset[] = [];
  for (const raw of d.presets.slice(0, MAX_PRESETS)) {
    const p = validatePreset({ ...(raw as object), id: newId() });
    if (!p || factoryNames(p.type, p.component).some((f) => f.toLowerCase() === p.name.toLowerCase()) || list.some((x) => x.type === p.type && x.component === p.component && x.name.toLowerCase() === p.name.toLowerCase())) continue;
    list.push(p);
  }
  return { list, total: d.presets.length };
}

/**
 * Replaces the whole collection with a backup's usable presets (Settings › Restore, Replace). A
 * backup with none usable changes nothing: the collection is never replaced by an empty one.
 */
export function replaceAllUserPresets(text: string): { added: number; skipped: number } {
  const { list, total } = usablePresets(text);
  if (!list.length) throw new Error('None of the backup\'s presets can be used by this version; yours were kept.');
  presets = list;
  persist();
  return { added: list.length, skipped: total - list.length };
}

/** Tests: replaces the collection without storage. */
export function setUserPresetsForTest(list: UserPreset[]): void {
  presets = list.slice();
  loaded = Promise.resolve();
  emit();
}

// Track Motion factory presets (protected).

export interface MotionFactoryPreset { name: string; params: Params }

export const MOTION_FACTORY: Record<MotionPresetPart, MotionFactoryPreset[]> = {
  position: [
    { name: 'Default (full frame)', params: { x: 0, y: 0, w: 1, h: 1, rotation: 0, orientation: 0, px: 0, py: 0 } },
    { name: 'Picture-in-picture, top right', params: { x: 0.3, y: 0.3, w: 0.35, h: 0.35, rotation: 0, orientation: 0, px: 0.3, py: 0.3 } },
    { name: 'Picture-in-picture, bottom left', params: { x: -0.3, y: -0.3, w: 0.35, h: 0.35, rotation: 0, orientation: 0, px: -0.3, py: -0.3 } },
    { name: 'Left half', params: { x: -0.25, y: 0, w: 0.5, h: 1, rotation: 0, orientation: 0, px: -0.25, py: 0 } },
    { name: 'Right half', params: { x: 0.25, y: 0, w: 0.5, h: 1, rotation: 0, orientation: 0, px: 0.25, py: 0 } },
    { name: 'Flip horizontally', params: { x: 0, y: 0, w: -1, h: 1, rotation: 0, orientation: 0, px: 0, py: 0 } },
    { name: 'Flip vertically', params: { x: 0, y: 0, w: 1, h: -1, rotation: 0, orientation: 0, px: 0, py: 0 } },
    { name: 'Tilted 15°', params: { x: 0, y: 0, w: 0.8, h: 0.8, rotation: 15, orientation: 0, px: 0, py: 0 } },
  ],
  shadow: [
    { name: 'Default', params: { x: 0.012, y: -0.02, sx: 1, sy: 1, rotation: 0, color: [0, 0, 0, 1], blur: 0.3, intensity: 0.7 } },
    { name: 'Hard drop', params: { x: 0.02, y: -0.03, sx: 1, sy: 1, rotation: 0, color: [0, 0, 0, 1], blur: 0, intensity: 0.85 } },
    { name: 'Soft and wide', params: { x: 0, y: -0.01, sx: 1.08, sy: 1.08, rotation: 0, color: [0, 0, 0, 1], blur: 1, intensity: 0.8 } },
  ],
  glow: [
    { name: 'Default', params: { x: 0, y: 0, sx: 1.05, sy: 1.05, rotation: 0, color: [1, 1, 1, 1], blur: 0.4, intensity: 0.8 } },
    { name: 'Warm halo', params: { x: 0, y: 0, sx: 1.1, sy: 1.1, rotation: 0, color: [1, 0.78, 0.35, 1], blur: 0.7, intensity: 0.9 } },
    { name: 'Neon edge', params: { x: 0, y: 0, sx: 1.02, sy: 1.02, rotation: 0, color: [0.2, 1, 0.9, 1], blur: 0.2, intensity: 1 } },
  ],
};
