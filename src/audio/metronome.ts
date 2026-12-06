/**
 * The metronome: clicks on the project's beats, mixed into playback only
 * (never into renders). Beats come from the ruler's tempo and meter with
 * measure 1 at project time 0 (`timing.ts`), each placed at the nearest
 * project sample to its exact time, so the phase is the same wherever
 * playback starts, after seeks and on every loop repeat. Clicks are
 * synthesized here (a short decaying sine; the first beat of a measure
 * higher when accented): no audio files.
 */

import type { ProjectSettings } from '../core/model.ts';
import { beatTicks, rulerOf, seriesAt } from '../core/timing.ts';
import { sampleTicks } from '../core/time.ts';

/** Click length in seconds. */
const CLICK_SECONDS = 0.03;

export interface MetronomeOptions {
  /** Linear level. */
  volume: number;
  accent: boolean;
}

/**
 * Adds the clicks that sound in project samples [start, start + frames) to
 * `l` and `r`. Clicks that begin before `from` (the loop's start while
 * looping) are left out, so a loop never plays the tail of a beat outside it.
 */
export function addClicks(s: ProjectSettings, start: number, frames: number, l: Float32Array, r: Float32Array, opts: MetronomeOptions, from = -Infinity): void {
  if (opts.volume <= 0 || frames <= 0) return;
  const ruler = rulerOf(s);
  const tps = sampleTicks(s.sampleRate);
  const beat = beatTicks(ruler);
  const len = Math.round(CLICK_SECONDS * s.sampleRate);
  // Beats whose clicks overlap the block.
  const k0 = Math.max(0, Math.floor(((start - len) * tps) / beat));
  const k1 = Math.ceil(((start + frames) * tps) / beat);
  for (let k = k0; k <= k1; k++) {
    const at = Math.round(seriesAt(0, beat, k) / tps);
    if (at < from || at >= start + frames || at + len <= start) continue;
    const downbeat = opts.accent && k % ruler.beatsPerMeasure === 0;
    const freq = downbeat ? 1760 : 1320;
    const amp = opts.volume * (downbeat ? 1 : 0.7);
    for (let j = Math.max(0, start - at); j < len && at + j < start + frames; j++) {
      const t = j / s.sampleRate;
      // A sine with a fast exponential decay and a 1 ms attack: no click at its own start.
      const env = Math.min(1, t / 0.001) * Math.exp(-t / 0.008);
      const v = amp * env * Math.sin(2 * Math.PI * freq * t);
      const i = at + j - start;
      l[i] = Math.max(-1, Math.min(1, l[i] + v));
      r[i] = Math.max(-1, Math.min(1, r[i] + v));
    }
  }
}
