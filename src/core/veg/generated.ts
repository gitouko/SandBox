/**
 * Native generated media as SandBox generators (0.2.5), for import and for Re-evaluate: VEGAS's
 * legacy Solid Color and Test Pattern records and its OFX Solid Color, with their keyframes. The
 * color is the file's own value, never a preset's name; a generator whose settings SandBox cannot
 * read gives null and stays kept.
 */

import type { GeneratedSource } from '../model.ts';
import { GENERATED_SIZE } from '../model.ts';
import { TEST_PATTERNS, generatorDefaults } from '../generators.ts';
import type { ParamKey } from '../params.ts';
import { generatorIdentity, testPatternOf } from './catalog.ts';
import { curveInterp } from './curves.ts';
import { ofxInterp, type MapNote, type NativeFx } from './nativeFx.ts';

type Color = [number, number, number, number];
const unit = (v: number) => (Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : NaN);

/** Four floats, blue, green, red, alpha (the channel order of VEGAS's color records), as RGBA. */
function legacyColor(b: Uint8Array | undefined): Color | null {
  if (!b || b.length < 16) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const c = [8, 4, 0, 12].map((o) => unit(dv.getFloat32(o, true)));
  return c.every((v) => !Number.isNaN(v)) ? (c as Color) : null;
}
function ofxColor(v: unknown): Color | null {
  if (!Array.isArray(v) || v.length < 3) return null;
  const c = [v[0], v[1], v[2], v[3] ?? 1].map((x) => unit(Number(x)));
  return c.every((x) => !Number.isNaN(x)) ? (c as Color) : null;
}

/** A generated picture's own size when it is one SandBox can keep and not the frame's. */
export function ownSize(w: number | undefined, h: number | undefined, frame: [number, number]): [number, number] | undefined {
  if (!w || !h || !Number.isInteger(w) || !Number.isInteger(h)) return undefined;
  const [lo, hi] = GENERATED_SIZE;
  return w >= lo && h >= lo && w <= hi && h <= hi && (w !== frame[0] || h !== frame[1]) ? [w, h] : undefined;
}

/** The SandBox generator of a native one, with what to report; null when its settings are not read. */
export function mapGenerator(fx: NativeFx, name: string, notes: MapNote[]): GeneratedSource | null {
  const ident = generatorIdentity(fx.plugin, name);
  if (ident.sandbox === 'solid-color') {
    const ofx = fx.layout === 'ofx';
    const keys: ParamKey[] = [];
    if (ofx) for (const k of [...(fx.keys.Color ?? [])].sort((a, b) => a.time - b.time)) {
      const value = ofxColor(k.value);
      if (value && keys.at(-1)?.time !== k.time) keys.push({ time: k.time, interp: ofxInterp(k.interp).interp, value });
    } else for (const k of [...fx.nativeKeys].sort((a, b) => a.time - b.time)) {
      const value = legacyColor(k.data);
      if (value && keys.at(-1)?.time !== k.time) keys.push({ time: k.time, interp: curveInterp(k.curve).interp, value });
    }
    // Keyframes are what plays; the ordinary value stands when there are none.
    const color = (keys[0]?.value as Color | undefined) ?? (ofx ? ofxColor(fx.params.Color) : legacyColor(fx.data));
    if (!color) return null;
    const source: GeneratedSource = { kind: 'generated', generator: 'solid-color', params: { color } };
    if (keys.length > 1 && new Set(keys.map((k) => JSON.stringify(k.value))).size > 1) source.anim = { color: keys };
    notes.push({ code: 'gen-solid', status: 'implemented', title: ofx ? 'Solid Color generated media (VEGAS\'s OFX generator: the color as the file names it)' : 'Solid Color generated media' });
    return source;
  }
  if (ident.sandbox === 'test-pattern') {
    const tp = fx.layout === 'ofx' ? null : testPatternOf(fx.nativeKeys[0]?.data ?? fx.data);
    if (!tp) return null;
    notes.push({ code: 'gen-test-pattern', status: 'inferred', title: `Test Pattern generated media: pattern number ${tp.value} read as ${TEST_PATTERNS.find(([v]) => v === tp.pattern)![1]} (the number VEGAS stores with its preset of that name in this corpus); SandBox draws the pattern its own way, not compared with VEGAS renders`, native: ident.name });
    if (fx.nativeKeys.length > 1) notes.push({ code: 'gen-animated', status: 'partial', title: 'Animated generator settings were taken from their first keyframe', native: ident.name });
    return { kind: 'generated', generator: 'test-pattern', params: { ...generatorDefaults('test-pattern'), pattern: tp.pattern } };
  }
  return null;
}
