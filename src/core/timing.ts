/**
 * Ruler formats, musical timing and grid intervals, shared by the ruler, the
 * grid, snapping, markers, the metronome, Paste Repeat and typed times.
 *
 * Authoritative time stays integer ticks (`time.ts`). Musical and other
 * intervals need not be whole ticks (a beat at 117.3 BPM, a microsecond), so
 * repeated positions are always computed from their anchor,
 * `anchor + round(k × interval)`, never by adding rounded steps: the k-th
 * position is the nearest tick to its exact time, with no drift however many
 * repeat. (k × interval stays far below 2^53, so the product is exact to a
 * small fraction of a tick before rounding.)
 *
 * Tempo: `bpm` beats per minute, where the beat is the note `beatNote`
 * (Project Properties › Ruler: "Note that gets one beat"). A note of value
 * 1/n therefore lasts beat × beatNote / n; dotted notes 1.5×, triplets 2/3×.
 * Measures and beats count from project time 0 (the ruler's start offset
 * changes only how times are shown).
 */

import type { GridSpacing, GridUnit, ProjectSettings, RulerFormat, RulerSettings } from './model.ts';
import { DEFAULT_GRID, DEFAULT_RULER } from './model.ts';
import { TICKS_PER_SECOND, frameAt, frameStart, formatTimecode, nominalFrameTicks, parseTimecode, sampleTicks, type Rate, type Ticks } from './time.ts';

export const RULER_FORMATS: { value: RulerFormat; label: string }[] = [
  { value: 'time-frames', label: 'Time & Frames' },
  { value: 'frames', label: 'Absolute Frames' },
  { value: 'time', label: 'Time' },
  { value: 'seconds', label: 'Seconds' },
  { value: 'milliseconds', label: 'Milliseconds' },
  { value: 'microseconds', label: 'Microseconds' },
  { value: 'samples', label: 'Samples' },
  { value: 'measures-beats', label: 'Measures & Beats' },
  { value: 'smpte-drop', label: 'SMPTE Drop Frame (29.97/59.94 fps)' },
];

export const isRulerFormat = (v: unknown): v is RulerFormat => RULER_FORMATS.some((f) => f.value === v);

/** Note values in whole notes. */
const NOTE: Record<string, number> = {
  whole: 1, half: 1 / 2, quarter: 1 / 4, eighth: 1 / 8, sixteenth: 1 / 16, 'thirty-second': 1 / 32, 'sixty-fourth': 1 / 64,
  'dotted-half': 3 / 4, 'dotted-quarter': 3 / 8, 'dotted-eighth': 3 / 16, 'dotted-sixteenth': 3 / 32,
  'triplet-half': 1 / 3, 'triplet-quarter': 1 / 6, 'triplet-eighth': 1 / 12, 'triplet-sixteenth': 1 / 24,
};

export const GRID_UNITS: { value: GridUnit; label: string; musical: boolean }[] = [
  { value: 'ruler', label: 'Ruler marks', musical: false },
  { value: 'measure', label: 'Measures', musical: true },
  { value: 'beat', label: 'Beats', musical: true },
  { value: 'whole', label: 'Whole notes', musical: true },
  { value: 'half', label: 'Half notes', musical: true },
  { value: 'quarter', label: 'Quarter notes', musical: true },
  { value: 'eighth', label: 'Eighth notes', musical: true },
  { value: 'sixteenth', label: 'Sixteenth notes', musical: true },
  { value: 'thirty-second', label: '32nd notes', musical: true },
  { value: 'sixty-fourth', label: '64th notes', musical: true },
  { value: 'dotted-half', label: 'Dotted half notes', musical: true },
  { value: 'dotted-quarter', label: 'Dotted quarter notes', musical: true },
  { value: 'dotted-eighth', label: 'Dotted eighth notes', musical: true },
  { value: 'dotted-sixteenth', label: 'Dotted sixteenth notes', musical: true },
  { value: 'triplet-half', label: 'Half-note triplets', musical: true },
  { value: 'triplet-quarter', label: 'Quarter-note triplets', musical: true },
  { value: 'triplet-eighth', label: 'Eighth-note triplets', musical: true },
  { value: 'triplet-sixteenth', label: 'Sixteenth-note triplets', musical: true },
  { value: 'frame', label: 'Frames', musical: false },
  { value: 'sample', label: 'Samples', musical: false },
  { value: 'second', label: 'Seconds', musical: false },
  { value: 'millisecond', label: 'Milliseconds', musical: false },
  { value: 'microsecond', label: 'Microseconds', musical: false },
];

export const isGridUnit = (v: unknown): v is GridUnit => GRID_UNITS.some((u) => u.value === v);
/** Units whose counts must be whole numbers. */
export const wholeCount = (u: GridUnit): boolean => u === 'frame' || u === 'sample';

export const rulerOf = (s: ProjectSettings): RulerSettings => s.ruler ?? DEFAULT_RULER;
export const gridOf = (s: ProjectSettings): GridSpacing => s.grid ?? DEFAULT_GRID;

/** Ticks per beat (not necessarily whole). */
export function beatTicks(r: RulerSettings): number {
  return (60 * TICKS_PER_SECOND) / r.bpm;
}

export function measureTicks(r: RulerSettings): number {
  return beatTicks(r) * r.beatsPerMeasure;
}

/** One `unit` in ticks (not necessarily whole); null for 'ruler' (the ruler's own marks). */
export function unitTicks(unit: GridUnit, s: ProjectSettings): number | null {
  const r = rulerOf(s);
  switch (unit) {
    case 'ruler': return null;
    case 'beat': return beatTicks(r);
    case 'measure': return measureTicks(r);
    case 'frame': return nominalFrameTicks(s.rate);
    case 'sample': return sampleTicks(s.sampleRate);
    case 'second': return TICKS_PER_SECOND;
    case 'millisecond': return TICKS_PER_SECOND / 1000;
    case 'microsecond': return TICKS_PER_SECOND / 1_000_000;
    default: return beatTicks(r) * r.beatNote * NOTE[unit];
  }
}

/** A spacing (unit × count) in ticks, or null for ruler marks. */
export function spacingTicks(g: GridSpacing, s: ProjectSettings): number | null {
  const u = unitTicks(g.unit, s);
  return u === null ? null : u * g.count;
}

/** The k-th position of a series: the nearest tick to anchor + k × interval (never accumulated). */
export function seriesAt(anchor: Ticks, interval: number, k: number): Ticks {
  return anchor + Math.round(k * interval);
}

/** The grid position nearest `t` for an interval anchored at 0. */
export function nearestGrid(t: Ticks, interval: number): Ticks {
  return seriesAt(0, interval, Math.round(t / interval));
}

/** Grid positions in [t0, t1], at most `limit` of them (null when there would be more). */
export function gridLines(t0: Ticks, t1: Ticks, interval: number, limit = 2000): Ticks[] | null {
  const k0 = Math.ceil(t0 / interval);
  const k1 = Math.floor(t1 / interval);
  if (k1 - k0 + 1 > limit) return null;
  const out: Ticks[] = [];
  for (let k = Math.max(0, k0); k <= k1; k++) out.push(seriesAt(0, interval, k));
  return out;
}

// Formatting

const two = (n: number) => String(n).padStart(2, '0');
const three = (n: number) => String(n).padStart(3, '0');

/** Frames dropped per minute in drop-frame timecode: 2 at 29.97, 4 at 59.94; 0 where drop frame does not apply. */
export function dropFramesPerMinute(rate: Rate): number {
  if (rate.den !== 1001) return 0;
  if (rate.num === 30000) return 2;
  if (rate.num === 60000) return 4;
  return 0;
}

/** Drop-frame timecode hh:mm:ss;ff of frame number `frame` (SMPTE: frame numbers 0..d−1 skipped each minute except every tenth). */
export function formatDropFrame(frame: number, rate: Rate): string {
  const drop = dropFramesPerMinute(rate);
  const base = Math.round(rate.num / rate.den);
  const perMinute = base * 60 - drop;
  const per10 = perMinute * 10 + drop;
  const tens = Math.floor(frame / per10);
  const rem = frame % per10;
  let n = frame + 9 * drop * tens;
  if (rem > drop) n += drop * Math.floor((rem - drop) / perMinute);
  const ff = n % base;
  const totalSeconds = Math.floor(n / base);
  return `${two(Math.floor(totalSeconds / 3600))}:${two(Math.floor(totalSeconds / 60) % 60)}:${two(totalSeconds % 60)};${two(ff)}`;
}

/** Frame number of drop-frame timecode fields; null for labels drop frame skips. */
export function dropFrameNumber(hh: number, mm: number, ss: number, ff: number, rate: Rate): number | null {
  const drop = dropFramesPerMinute(rate);
  const base = Math.round(rate.num / rate.den);
  if (ff >= base || ss >= 60 || mm >= 60) return null;
  if (drop && ss === 0 && mm % 10 !== 0 && ff < drop) return null;
  const minutes = hh * 60 + mm;
  return base * 3600 * hh + base * 60 * mm + base * ss + ff - drop * (minutes - Math.floor(minutes / 10));
}

/** Measures & Beats: "measure.beat.tick" (1-based, 64 ticks per beat as VEGAS shows them). */
export function formatMeasures(t: Ticks, r: RulerSettings): string {
  const beat = beatTicks(r);
  const beats = Math.floor(t / beat + 1e-9);
  const tick = Math.floor(((t - beats * beat) / beat) * 64 + 1e-6);
  return `${Math.floor(beats / r.beatsPerMeasure) + 1}.${(beats % r.beatsPerMeasure) + 1}.${three(Math.min(63, tick))}`;
}

/** A project time as the ruler shows it (`format` defaults to the project's ruler format; the ruler start offset is added). */
export function formatRuler(t: Ticks, s: ProjectSettings, format: RulerFormat = rulerOf(s).format): string {
  const r = rulerOf(s);
  const shown = Math.max(0, t + (format === 'measures-beats' ? 0 : r.start));
  switch (format) {
    case 'frames': return String(frameAt(shown, s.rate));
    case 'time': {
      const ms = Math.floor((shown * 1000) / TICKS_PER_SECOND);
      return `${two(Math.floor(ms / 3_600_000))}:${two(Math.floor(ms / 60_000) % 60)}:${two(Math.floor(ms / 1000) % 60)}.${three(ms % 1000)}`;
    }
    case 'seconds': return (shown / TICKS_PER_SECOND).toFixed(3);
    case 'milliseconds': return (shown / (TICKS_PER_SECOND / 1000)).toFixed(3).replace(/\.?0+$/, '');
    case 'microseconds': return String(Math.round(shown / (TICKS_PER_SECOND / 1_000_000)));
    case 'samples': return String(Math.floor(shown / sampleTicks(s.sampleRate)));
    case 'measures-beats': return formatMeasures(shown, r);
    case 'smpte-drop':
      if (dropFramesPerMinute(s.rate)) return formatDropFrame(frameAt(shown, s.rate), s.rate);
      return formatTimecode(shown, s.rate);
    default: return formatTimecode(shown, s.rate);
  }
}

/**
 * Typed time in the ruler's format (or any unambiguous common form) as
 * project ticks, not snapped: "hh:mm:ss:ff" and "hh:mm:ss;ff" timecode,
 * "1.5" seconds, "M.B.T" measures (in Measures & Beats), a frame, sample,
 * millisecond or microsecond count in those formats. The ruler start offset
 * is subtracted. Null for anything else.
 */
export function parseRuler(text: string, s: ProjectSettings, format: RulerFormat = rulerOf(s).format): Ticks | null {
  const r = rulerOf(s);
  const t = text.trim().replace(',', '.');
  if (!t) return null;
  const offset = format === 'measures-beats' ? 0 : r.start;
  const back = (v: number | null) => (v === null || !Number.isFinite(v) ? null : v - offset);
  const count = /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
  switch (format) {
    case 'frames': return count === null ? null : back(frameStart(Math.round(count), s.rate));
    case 'samples': return count === null ? null : back(Math.round(count) * sampleTicks(s.sampleRate));
    case 'milliseconds': return count === null ? null : back(Math.round(count * (TICKS_PER_SECOND / 1000)));
    case 'microseconds': return count === null ? null : back(Math.round(count * (TICKS_PER_SECOND / 1_000_000)));
    case 'measures-beats': {
      const m = /^(\d+)(?:\.(\d+)(?:\.(\d+))?)?$/.exec(t);
      if (!m) break;
      const measure = Number(m[1]);
      const beat = m[2] === undefined ? 1 : Number(m[2]);
      const tick = m[3] === undefined ? 0 : Number(m[3]);
      if (measure < 1 || beat < 1 || beat > r.beatsPerMeasure || tick > 63) return null;
      return Math.round(((measure - 1) * r.beatsPerMeasure + beat - 1 + tick / 64) * beatTicks(r));
    }
    case 'smpte-drop': {
      const m = /^(\d+):(\d+):(\d+)[;:.](\d+)$/.exec(t);
      if (m && dropFramesPerMinute(s.rate)) {
        const n = dropFrameNumber(Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4]), s.rate);
        return n === null ? null : back(frameStart(n, s.rate));
      }
      break;
    }
  }
  const tc = parseTimecode(t, s.rate, false);
  return back(tc);
}
