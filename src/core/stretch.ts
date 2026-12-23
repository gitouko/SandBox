/**
 * How an audio event's sound is stretched and transposed (0.3.4): the method of its own retiming
 * and pitch, apart from any Pitch Shift plug-in in its Audio Event FX.
 *
 * The methods are SandBox's: three settings of the same spectral processor that trade the reach of
 * low notes against the sharpness of attacks (blocks of 300, 150 and 60 ms), one that puts the sound
 * together from short pieces in one of nineteen window lengths, and none at all. None of them is
 * zplane's élastique: what a VEGAS project says it used is kept with the event and shown beside
 * the method that processes it here.
 */

import type { AudioEvent } from './model.ts';

export type StretchMethod = 'smooth' | 'deep' | 'quick' | 'pieces' | 'none';

export interface StretchSettings {
  /** Absent: 'smooth', which every version before 0.3.4 used. */
  method?: StretchMethod;
  /** 'pieces': which of the nineteen window lengths ('a01' to 'a19'); absent: `DEFAULT_PIECES`. */
  mode?: string;
  /** The voice's formants stay where they are while the pitch moves. Absent: they move with it. */
  keepFormants?: true;
  /** The formants moved by this many cents on top. */
  formantShift?: number;
}

export const STRETCH_METHODS: readonly { value: StretchMethod; label: string; help: string }[] = [
  { value: 'smooth', label: 'Smooth (most sounds)', help: 'Keeps the duration; steady pitch for music and mixed sound (blocks of 150 ms)' },
  { value: 'deep', label: 'Deep (chords, bass)', help: 'Keeps the duration; low chords stay in tune, each note moved by its own interval; a little of an attack is heard ahead of it (blocks of 300 ms)' },
  { value: 'quick', label: 'Quick (speech, single notes)', help: 'Keeps the duration; attacks stay sharpest, chords go out of tune sooner (blocks of 60 ms)' },
  { value: 'pieces', label: 'Pieces (classic)', help: 'Keeps the duration by putting the sound together from short pieces, in one of nineteen lengths; the way older editors stretched, with their echo or flutter' },
  { value: 'none', label: 'None (like a tape)', help: 'No correction: the pitch follows the playback rate, and the event\'s Pitch does nothing' },
];
/** Block length in seconds of the spectral methods. */
export const STRETCH_BLOCK: Readonly<Record<'smooth' | 'deep' | 'quick', number>> = { smooth: 0.15, deep: 0.3, quick: 0.06 };
/** 'A03. Music 3 (less echo)', the mode in the owner's reference. */
export const DEFAULT_PIECES = 'a03';
/** Formants may move two octaves either way. */
export const MAX_FORMANT_SHIFT = 2400;

export const methodOf = (e: Pick<AudioEvent, 'stretch'>): StretchMethod => e.stretch?.method ?? 'smooth';
/** Whether a method can treat formants apart from pitch. */
export const hasFormants = (m: StretchMethod): boolean => m === 'smooth' || m === 'deep' || m === 'quick';

/** The settings without what is as it would be anyway; undefined when nothing is left. */
export function cleanStretch(s: StretchSettings): StretchSettings | undefined {
  const out: StretchSettings = {
    ...(s.method && s.method !== 'smooth' ? { method: s.method } : {}),
    ...(s.method === 'pieces' && s.mode && s.mode !== DEFAULT_PIECES ? { mode: s.mode } : {}),
    ...(s.keepFormants ? { keepFormants: true as const } : {}),
    ...(s.formantShift ? { formantShift: s.formantShift } : {}),
  };
  return Object.keys(out).length ? out : undefined;
}

/** What of the settings changes the sound, as text for cache keys and comparisons. */
export function stretchKey(e: Pick<AudioEvent, 'stretch'>): string {
  const s = e.stretch;
  if (!s) return '';
  const m = methodOf(e);
  if (m === 'none') return 'none';
  if (m === 'pieces') return `pieces ${s.mode ?? DEFAULT_PIECES}`;
  return [m === 'smooth' ? '' : m, s.keepFormants ? 'keep' : '', s.formantShift ? `f${s.formantShift}` : ''].filter(Boolean).join(' ');
}
