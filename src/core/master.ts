/**
 * The Master Bus (0.2.4): the final, stereo stage of the project's sound.
 *
 * Processing order (`audio/mixer.ts`): the unclipped floating-point sum of
 * the tracks → (Pre-FX faders) → Master Audio FX in order → (Post-FX faders,
 * the default) → Master Mute → the output safety stage (the soft clipper
 * every earlier version applied to the sum) → playback or the render. The
 * faders are a static gain per channel times the master volume automation
 * (`MasterBus.volume`, evaluated per sample), so moving a fader never writes
 * automation and adding automation never changes the faders (VEGAS's trim
 * and envelope, as for tracks: `envelopes.ts`).
 *
 * A neutral bus (unity faders, unmuted, no active Master FX, no automation)
 * leaves the mix exactly as before: the same sum reaches the same clipper.
 * Monitoring (Mono, Dim, the metronome) is the player's business, after
 * all of this, and never reaches a render.
 */

import type { MasterBus, Project } from './model.ts';
import { activeChain, type AudioEffect } from './audioEffects.ts';
import { activeEnvelope } from './envelopes.ts';

/** The faders' top: +12 dB. */
export const MASTER_MAX_DB = 12;
export const MASTER_MAX_GAIN = 10 ** (MASTER_MAX_DB / 20);
/** Below this a fader is −∞ (silence) for display and typed entry. */
export const MASTER_FLOOR_DB = -96;

/** dB to a linear gain: −∞ (or the floor and below) is 0. */
export function dbToLinear(db: number): number {
  if (!Number.isFinite(db) || db <= MASTER_FLOOR_DB) return 0;
  return 10 ** (db / 20);
}

/** A linear gain in dB: silence is −∞ (never a logarithm of zero). */
export function linearToDb(g: number): number {
  return g > 0 ? 20 * Math.log10(g) : -Infinity;
}

export const masterGain = (m: MasterBus | undefined): [number, number] => m?.gain ?? [1, 1];

/** The Master FX that change the sound: none while the chain is bypassed. */
export function masterChain(m: MasterBus | undefined): readonly AudioEffect[] | null {
  if (!m?.effects?.length || m.bypassFx) return null;
  return activeChain(m.effects) ? m.effects : null;
}

/** Whether the bus changes anything (else the mix takes exactly the path it took before 0.2.4). */
export function masterActive(p: Project): boolean {
  const m = p.master;
  if (!m) return false;
  const [l, r] = masterGain(m);
  return l !== 1 || r !== 1 || !!m.mute || !!masterChain(m) || !!activeEnvelope(m.volume ? [m.volume] : undefined, 'volume');
}

/**
 * A linked fader move (VEGAS's linked faders): both channels by the same number of dB, so a
 * balance between them is kept while the range allows; at the top both stop together. A channel
 * at −∞ follows the other (it has no dB to keep), as does a move down to the floor.
 */
export function linkedGains(gain: [number, number], deltaDb: number): [number, number] {
  const [l, r] = gain.map(linearToDb);
  if (!Number.isFinite(l) || !Number.isFinite(r)) {
    const other = Number.isFinite(l) ? l : Number.isFinite(r) ? r : MASTER_FLOOR_DB;
    const v = dbToLinear(Math.min(MASTER_MAX_DB, other + deltaDb));
    return [v, v];
  }
  const d = Math.min(deltaDb, MASTER_MAX_DB - Math.max(l, r));
  return [dbToLinear(l + d), dbToLinear(r + d)];
}

/** Sets the bus, leaving out whatever is neutral (an all-default bus is not stored). */
export function withMaster(p: Project, m: MasterBus): Project {
  const out: MasterBus = {};
  const [l, r] = masterGain(m);
  if (l !== 1 || r !== 1) out.gain = [l, r];
  if (m.mute) out.mute = true;
  if (m.effects?.length) out.effects = m.effects;
  if (m.bypassFx) out.bypassFx = true;
  if (m.fader === 'pre') out.fader = 'pre';
  if (m.volume) out.volume = m.volume;
  if (Object.keys(out).length) return { ...p, master: out };
  const { master: _m, ...rest } = p;
  return rest;
}
