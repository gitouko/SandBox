/**
 * Configuration backups (0.3.0): a local, versioned file holding the scopes the person picks of what
 * this browser keeps for SandBox. Only settings: never projects, media, file handles, recent files
 * or anything that names a place on the computer.
 *
 * A backup is read defensively: each scope is validated with the same rules as the stored values
 * (an unusable entry is skipped and counted), fields this version does not know are ignored, and a
 * backup from a newer SandBox is read for what this version understands and says so.
 */

import { DEFAULT_PREFS, MANAGED_ELSEWHERE, PREFS_SCHEMA, validPrefs, type Prefs } from './prefs.ts';
import { validSetups, type OutputSetup } from '../core/output.ts';
import { validLayout, type WindowLayout } from '../ui/layouts.ts';

export const CONFIG_VERSION = 1;
/** Backups larger than this are refused before being parsed (thousands of presets fit in far less). */
export const MAX_CONFIG_BYTES = 32 * 1024 * 1024;
export const MAX_PROFILES = 20;

export type Scope = 'application' | 'profiles' | 'workspace' | 'projectDefaults' | 'trackDefaults' | 'renderSetups' | 'presets';

export const SCOPES: readonly { id: Scope; label: string; description: string }[] = [
  { id: 'application', label: 'Application settings', description: 'Every setting in this window: appearance, startup, editing, preview, audio monitoring.' },
  { id: 'profiles', label: 'Settings profiles', description: 'Your named snapshots of the application settings.' },
  { id: 'workspace', label: 'Workspace and window layouts', description: 'Pane sizes and your saved window layouts.' },
  { id: 'projectDefaults', label: 'New-project defaults', description: 'The size, rate, sample rate and ruler new projects start with.' },
  { id: 'trackDefaults', label: 'Default track properties', description: 'What new video and audio tracks start with.' },
  { id: 'renderSetups', label: 'Render setups', description: 'Your saved output sizes, rates and formats.' },
  { id: 'presets', label: 'Effect and motion presets', description: 'Your Video FX, Audio FX, transition, generator, compositor and Track Motion presets.' },
];

/** A named snapshot of application settings. */
export interface SettingsProfile { name: string; prefs: Partial<Prefs>; savedAt: number }

/** The application settings a profile or a backup carries: everything except what other scopes own. */
export function applicationPrefs(p: Prefs): Partial<Prefs> {
  const out: Partial<Prefs> = { ...p };
  for (const k of MANAGED_ELSEWHERE) delete out[k];
  return out;
}

export function validProfiles(v: unknown): SettingsProfile[] {
  if (!Array.isArray(v)) return [];
  const out: SettingsProfile[] = [];
  for (const x of v.slice(0, MAX_PROFILES)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const name = typeof o.name === 'string' ? o.name.trim().slice(0, 60) : '';
    if (!name || out.some((p) => p.name.toLowerCase() === name.toLowerCase())) continue;
    const prefs = applicationPrefs({ ...DEFAULT_PREFS, ...validPrefs(o.prefs) });
    // Only the values the profile stored, not the defaults filled in above.
    const stored = validPrefs(o.prefs);
    out.push({ name, prefs: Object.fromEntries(Object.keys(stored).filter((k) => k in prefs).map((k) => [k, prefs[k as keyof Prefs]])) as Partial<Prefs>, savedAt: typeof o.savedAt === 'number' && Number.isFinite(o.savedAt) ? o.savedAt : 0 });
  }
  return out;
}

export interface ConfigSources {
  prefs: Prefs;
  profiles: SettingsProfile[];
  layout: { side?: number; upper?: number } | null;
  layouts: readonly WindowLayout[];
  projectDefaults: unknown;
  trackDefaults: unknown;
  presets: readonly unknown[];
}

export interface ConfigBackup {
  app: 'SandBox';
  kind: 'configuration';
  version: number;
  /** The SandBox version that wrote it. */
  savedWith: string;
  savedAt: string;
  prefsSchema: number;
  scopes: Partial<Record<Scope, unknown>>;
}

export function buildBackup(src: ConfigSources, scopes: ReadonlySet<Scope>, appVersion: string, now = new Date()): ConfigBackup {
  const s: Partial<Record<Scope, unknown>> = {};
  if (scopes.has('application')) s.application = applicationPrefs(src.prefs);
  if (scopes.has('profiles')) s.profiles = src.profiles;
  if (scopes.has('workspace')) s.workspace = { layout: src.layout ?? {}, layouts: src.layouts };
  if (scopes.has('projectDefaults') && src.projectDefaults) s.projectDefaults = src.projectDefaults;
  if (scopes.has('trackDefaults')) s.trackDefaults = src.trackDefaults ?? {};
  if (scopes.has('renderSetups')) s.renderSetups = src.prefs.outputs;
  if (scopes.has('presets')) s.presets = src.presets;
  return { app: 'SandBox', kind: 'configuration', version: CONFIG_VERSION, savedWith: appVersion, savedAt: now.toISOString(), prefsSchema: PREFS_SCHEMA, scopes: s };
}

/** What a backup file holds, validated scope by scope. Project and track defaults are checked by the project file's own rules when applied. */
export interface ParsedBackup {
  newer: boolean;
  savedWith: string;
  application?: Partial<Prefs>;
  /** Application settings in the file that were not usable here. */
  rejected: number;
  profiles?: SettingsProfile[];
  workspace?: { layout: { side?: number; upper?: number }; layouts: WindowLayout[] };
  projectDefaults?: unknown;
  trackDefaults?: unknown;
  renderSetups?: OutputSetup[];
  /** The presets as a preset backup's text, for `importUserPresets`. */
  presets?: string;
  presetCount?: number;
}

export class ConfigError extends Error {}

export function parseBackup(text: string): ParsedBackup {
  if (text.length > MAX_CONFIG_BYTES) throw new ConfigError('This file is too large to be a SandBox configuration backup.');
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { throw new ConfigError('This file is not a SandBox configuration backup (it is not JSON).'); }
  const d = doc as Record<string, unknown>;
  if (!d || typeof d !== 'object' || d.app !== 'SandBox') throw new ConfigError('This file is not a SandBox configuration backup.');
  // A preset backup from 0.2.2–0.2.8 is a configuration backup with presets only.
  if (d.kind === 'user-presets' && Array.isArray(d.presets)) return { newer: false, savedWith: 'an earlier SandBox', rejected: 0, presets: text, presetCount: d.presets.length };
  if (d.kind !== 'configuration' || !d.scopes || typeof d.scopes !== 'object') throw new ConfigError('This file is not a SandBox configuration backup.');
  const version = typeof d.version === 'number' ? d.version : 0;
  const s = d.scopes as Record<string, unknown>;
  const out: ParsedBackup = { newer: version > CONFIG_VERSION, savedWith: typeof d.savedWith === 'string' ? d.savedWith.slice(0, 40) : 'an unknown SandBox', rejected: 0 };
  if (s.application && typeof s.application === 'object') {
    const valid = validPrefs(s.application);
    for (const k of MANAGED_ELSEWHERE) delete valid[k];
    out.application = valid;
    out.rejected = Object.keys(s.application).filter((k) => k in DEFAULT_PREFS && !(k in valid) && !MANAGED_ELSEWHERE.includes(k as keyof Prefs)).length;
  }
  if (s.profiles !== undefined) out.profiles = validProfiles(s.profiles);
  if (s.workspace && typeof s.workspace === 'object') {
    const w = s.workspace as Record<string, unknown>;
    const l = (w.layout ?? {}) as Record<string, unknown>;
    const num = (v: unknown, lo: number, hi: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined);
    out.workspace = {
      layout: { side: num(l.side, 220, 700), upper: num(l.upper, 120, 4000) },
      layouts: (Array.isArray(w.layouts) ? w.layouts : []).map(validLayout).filter((x): x is WindowLayout => !!x),
    };
  }
  if (s.projectDefaults && typeof s.projectDefaults === 'object') out.projectDefaults = s.projectDefaults;
  if (s.trackDefaults && typeof s.trackDefaults === 'object') out.trackDefaults = s.trackDefaults;
  if (s.renderSetups !== undefined) out.renderSetups = validSetups(s.renderSetups);
  if (Array.isArray(s.presets)) {
    out.presets = JSON.stringify({ app: 'SandBox', kind: 'user-presets', version: 1, presets: s.presets });
    out.presetCount = s.presets.length;
  }
  return out;
}

export interface MergeResult<T> { list: T[]; added: number; replaced: number; kept: number }

/**
 * Named items from a backup put together with the ones here: `replace` makes the backup's list
 * the whole list; `merge` adds new names and, for a name both have, keeps the one here unless
 * `overwrite` (then the backup's wins). Names compare without case.
 */
export function mergeNamed<T extends { name: string }>(here: readonly T[], incoming: readonly T[], mode: 'merge' | 'replace', overwrite: boolean, max: number): MergeResult<T> {
  // Replacing with an empty list would only delete: what is here stays.
  if (mode === 'replace' && incoming.length) return { list: incoming.slice(0, max), added: Math.min(max, incoming.length), replaced: 0, kept: 0 };
  if (mode === 'replace') return { list: here.slice(), added: 0, replaced: 0, kept: here.length };
  const list = here.slice();
  let added = 0;
  let replaced = 0;
  let kept = 0;
  for (const x of incoming) {
    const i = list.findIndex((y) => y.name.toLowerCase() === x.name.toLowerCase());
    if (i >= 0) {
      if (overwrite) { list[i] = x; replaced++; } else kept++;
    } else if (list.length < max) { list.push(x); added++; }
  }
  return { list, added, replaced, kept };
}
