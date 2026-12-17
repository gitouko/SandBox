/**
 * VEGAS's keyframe curve numbers in its native records. One enumeration serves Pan/Crop, masks,
 * Track Motion and the legacy effects' keyframes (0.2.5: `nativeFx.ts` had a second, unsupported
 * order for the last; the corpus's legacy keyframes use 0 and 2 only, which both read alike, so
 * no import changes). OFX parameters number their curves differently (`ofxInterp`), and so do
 * fades and envelopes (`import.ts`).
 */

import type { Interp } from '../model.ts';

export const NATIVE_CURVES = ['linear', 'hold', 'slow', 'fast', 'smooth', 'sharp'] as const;

/** A native curve number as SandBox's curve; `known` false for a number outside the enumeration (linear). */
export function curveInterp(n: number): { interp: Interp; known: boolean } {
  const c = NATIVE_CURVES[n];
  return c ? { interp: c as Interp, known: true } : { interp: 'linear', known: false };
}
