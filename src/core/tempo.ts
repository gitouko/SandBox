/**
 * Musical times for audio effects (0.2.5): VEGAS's effects can take a rate or a time from the
 * project's tempo, as a note times a multiplier. The notes are VEGAS's list, in its order; the
 * tempo and meter are the project's (Project Properties › Ruler).
 *
 * A synced effect is resolved before it is processed (`withTempo`): its rate or time becomes the
 * note's, so everything after works as if that number had been typed. Changing the project's
 * tempo makes a new resolved chain, which is what the mixers' caches go by. Keyframes on the switch,
 * the note or the multiplier (0.3.4) become keyframes of the rate or time they set, which every one of
 * these effects can follow.
 */

import type { ProjectSettings } from './model.ts';
import { rulerOf } from './timing.ts';
import type { AudioEffect } from './audioEffects.ts';
import { paramsAt, type ParamDef, type ParamKey, type Params } from './params.ts';
import { TICKS_PER_SECOND } from './time.ts';

/** VEGAS's notes: label and length in quarter notes (0: measures, the project's beats per measure). */
export const NOTES: readonly { id: string; label: string; quarters: number }[] = [
  { id: 'n00', label: '1/64 triplet', quarters: 1 / 24 }, { id: 'n01', label: '1/64', quarters: 1 / 16 }, { id: 'n02', label: '1/64 dotted', quarters: 3 / 32 },
  { id: 'n03', label: '1/32 triplet', quarters: 1 / 12 }, { id: 'n04', label: '1/32', quarters: 1 / 8 }, { id: 'n05', label: '1/32 dotted', quarters: 3 / 16 },
  { id: 'n06', label: '1/16 triplet', quarters: 1 / 6 }, { id: 'n07', label: '1/16', quarters: 1 / 4 }, { id: 'n08', label: '1/16 dotted', quarters: 3 / 8 },
  { id: 'n09', label: '1/8 triplet', quarters: 1 / 3 }, { id: 'n10', label: '1/8', quarters: 1 / 2 }, { id: 'n11', label: '1/8 dotted', quarters: 3 / 4 },
  { id: 'n12', label: '1/4 triplet', quarters: 2 / 3 }, { id: 'n13', label: '1/4', quarters: 1 }, { id: 'n14', label: '1/4 dotted', quarters: 3 / 2 },
  { id: 'n15', label: '1/2 triplet', quarters: 4 / 3 }, { id: 'n16', label: '1/2', quarters: 2 }, { id: 'n17', label: '1/2 dotted', quarters: 3 },
  { id: 'n18', label: 'Measures', quarters: 0 },
];
/** A native note number as its id; null outside VEGAS's list. */
export const noteOf = (n: number): string | null => NOTES[n]?.id ?? null;

/** The three settings of a tempo sync, named after what they set: a switch, a note and a multiplier. */
export const syncDefs = (prefix: string, what: string): ParamDef[] => [
  { id: `${prefix}sync`, label: `Sync ${what} to the tempo`, type: 'bool', help: `Takes the ${what} from the project's tempo (Project Properties, Ruler): one note times the multiplier` },
  { id: `${prefix}note`, label: `${what[0].toUpperCase()}${what.slice(1)} note`, type: 'choice', options: NOTES.map((n) => ({ value: n.id, label: n.label })), help: 'Used while synced' },
  { id: `${prefix}multiplier`, label: `${what[0].toUpperCase()}${what.slice(1)} multiplier`, type: 'number', min: 0.001, max: 100, step: 0.1, digits: 3, help: 'How many of the note; used while synced' },
];
export const syncDefaults = (prefix: string): Params => ({ [`${prefix}sync`]: false, [`${prefix}note`]: 'n13', [`${prefix}multiplier`]: 1 });

/** A note times a multiplier in seconds at the project's tempo. */
export function noteSeconds(note: string, multiplier: number, s: ProjectSettings): number {
  const r = rulerOf(s);
  const beat = 60 / r.bpm;
  const n = NOTES.find((x) => x.id === note) ?? NOTES[13];
  return multiplier * (n.quarters ? (n.quarters * beat * r.beatNote) / 4 : beat * r.beatsPerMeasure);
}

interface Target { prefix: string; /** The note's setting where it is not the prefix's (0.2.6); there is no multiplier then. */ note?: string; param: string; /** The parameter's value for a period in seconds. */ value: (seconds: number) => number; range: [number, number]; unit: string }
/** What each effect's sync sets. */
export const SYNCS: Partial<Record<AudioEffect['kind'], Target[]>> = {
  chorus: [{ prefix: '', param: 'rate', value: (s) => 1 / s, range: [0.001, 20], unit: 'Hz' }],
  // (0.2.7's Chorus had the switch and nothing that read it; found by 0.3.4's animation test. Projects from before keep their sound, see projectFile.ts.)
  'chorus-2': [{ prefix: '', param: 'rate', value: (s) => 1 / s, range: [0.001, 20], unit: 'Hz' }],
  'amplitude-modulation': [{ prefix: '', param: 'frequency', value: (s) => 1 / s, range: [0.001, 1000], unit: 'Hz' }],
  'simple-delay': [{ prefix: '', param: 'time', value: (s) => s, range: [0.001, 5], unit: 's' }, { prefix: 'decay', param: 'decay', value: (s) => s, range: [0.1, 20], unit: 's' }],
  'flange-wah-wah': [{ prefix: '', param: 'rate', value: (s) => 1 / s, range: [0.001, 20], unit: 'Hz' }],
  'tremolo-pan': [{ prefix: '', param: 'rate', value: (s) => 1 / s, range: [0.2, 2850], unit: 'Hz' }],
  'stereo-delay': (['left', 'right'] as const).map((side) => ({ prefix: '', note: `${side}Note`, param: side, value: (s: number) => s * 1000, range: [13.9, 4108] as [number, number], unit: 'ms' })),
};

/** The synced value of one target (within the parameter's range), or null when it is not synced. */
export function syncedValue(fx: AudioEffect, t: Target, s: ProjectSettings): number | null {
  const q = fx.params as Params;
  if (q[`${t.prefix}sync`] !== true) return null;
  const v = t.value(noteSeconds(String(q[t.note ?? `${t.prefix}note`]), t.note ? 1 : Number(q[`${t.prefix}multiplier`]), s));
  return Math.min(t.range[1], Math.max(t.range[0], v));
}

const isSynced = (fx: AudioEffect): boolean => !!SYNCS[fx.kind]?.some((t) => (fx.params as Params)[`${t.prefix}sync`] === true || fx.anim?.[`${t.prefix}sync`]?.some((k) => k.value === true));

/** Most keys a synced setting's own keyframes become. */
const MOST_KEYS = 4096;

/** One target's value at every moment as keys of its own, where its sync is animated. */
function syncedKeys(fx: AudioEffect, t: Target, s: ProjectSettings): ParamKey[] | null {
  const ids = [`${t.prefix}sync`, t.note ?? `${t.prefix}note`, ...(t.note ? [] : [`${t.prefix}multiplier`])];
  if (!ids.some((id) => fx.anim?.[id]?.length)) return null;
  const at = (time: number): { v: number; on: boolean } => {
    const q = paramsAt(fx.params as Params, fx.anim, time);
    const v = syncedValue({ ...fx, params: q } as AudioEffect, t, s);
    return { v: v ?? Number(q[t.param]), on: v !== null };
  };
  const own = fx.anim?.[t.param] ?? [];
  const times = [...new Set([...ids.flatMap((id) => fx.anim?.[id] ?? []), ...own].map((k) => k.time))].sort((a, b) => a - b);
  const out: ParamKey[] = [];
  // Between keys the value glides where the multiplier does while synced, or the setting itself while not.
  const step = Math.max(TICKS_PER_SECOND / 50, (times[times.length - 1] - times[0]) / MOST_KEYS);
  for (const [i, time] of times.entries()) {
    const here = at(time);
    const next = times[i + 1];
    const before = next === undefined ? here : at(next - 1);
    // (What the keys give a tick before the next one: where that is this value, it holds.)
    if (next === undefined || Math.abs(before.v - here.v) <= 1e-9 * Math.abs(here.v)) { out.push({ time, interp: 'hold', value: here.v }); continue; }
    for (let x = time; x < next - 1; x += step) out.push({ time: Math.round(x), interp: 'linear', value: at(Math.round(x)).v });
    // The last moment before the next key, so that a jump there stays one.
    out.push({ time: next - 1, interp: 'hold', value: before.v });
  }
  return out;
}
const tempoKey = (s: ProjectSettings): string => { const r = rulerOf(s); return `${r.bpm}|${r.beatsPerMeasure}|${r.beatNote}`; };
/** The project's tempo where a chain depends on it ('' otherwise): part of the caches' keys. */
export const tempoOf = (chain: readonly AudioEffect[] | undefined, s: ProjectSettings): string => (chain?.some(isSynced) ? tempoKey(s) : '');

const resolved = new WeakMap<object, { key: string; out: AudioEffect[] }>();
/** The chain with its synced settings as numbers at the project's tempo; the chain itself when nothing is synced. The same object for the same chain and tempo. */
export function withTempo<T extends readonly AudioEffect[] | undefined>(chain: T, s: ProjectSettings): T {
  if (!chain?.some(isSynced)) return chain;
  const key = tempoKey(s);
  const hit = resolved.get(chain);
  if (hit?.key === key) return hit.out as unknown as T;
  const out = chain.map((fx): AudioEffect => {
    const params = { ...(fx.params as Params) };
    const anim = fx.anim ? { ...fx.anim } : undefined;
    for (const t of SYNCS[fx.kind] ?? []) {
      const keys = syncedKeys(fx, t, s);
      if (keys && anim) {
        anim[t.param] = keys;
        for (const id of [`${t.prefix}sync`, t.note ?? `${t.prefix}note`, `${t.prefix}multiplier`]) delete anim[id];
        params[`${t.prefix}sync`] = false;
        continue;
      }
      const v = syncedValue(fx, t, s);
      if (v === null) continue;
      params[t.param] = v;
      if (anim) delete anim[t.param];
    }
    const { anim: _a, ...rest } = fx;
    return { ...rest, params, ...(anim && Object.keys(anim).length ? { anim } : {}) } as AudioEffect;
  });
  resolved.set(chain, { key, out });
  return out as unknown as T;
}
