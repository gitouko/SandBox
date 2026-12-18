/**
 * Native generated media as SandBox generators (0.2.5), for import and for Re-evaluate: VEGAS's
 * legacy Solid Color and Test Pattern records and its OFX Solid Color, with their keyframes. The
 * color is the file's own value, never a preset's name; a generator whose settings SandBox cannot
 * read gives null and stays kept.
 */

import type { GeneratedSource } from '../model.ts';
import { GENERATED_SIZE } from '../model.ts';
import { TEST_PATTERNS, generatorDefaults, sanitizeGeneratorParams } from '../generators.ts';
import { NOISE_STYLES } from '../generators027.ts';
import type { ParamKey, Params } from '../params.ts';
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
    notes.push({ code: 'gen-test-pattern', status: 'inferred', title: `Test Pattern generated media: pattern number ${tp.value} read as ${TEST_PATTERNS.find(([v]) => v === tp.pattern)![1]} (the number VEGAS stores with its preset of that name in this corpus), drawn as BananaV measured VEGAS\'s; its gradient agrees with the tiles it makes as a displacement map in the owner\'s render`, native: ident.name });
    if (fx.nativeKeys.length > 1) notes.push({ code: 'gen-animated', status: 'partial', title: 'Animated generator settings were taken from their first keyframe', native: ident.name });
    return { kind: 'generated', generator: 'test-pattern', params: { ...generatorDefaults('test-pattern'), pattern: tp.pattern } };
  }
  if (fx.layout === 'ofx' && (ident.sandbox === 'noise-texture' || ident.sandbox === 'color-gradient' || ident.sandbox === 'checkerboard')) return byNames(fx, ident.sandbox, ident.name, notes);
  return null;
}

/** 0.2.7's OpenFX generators: settings found by their native names (as BananaV lists them), the rest of the record kept. Null when none of them fits. */
function byNames(fx: NativeFx, kind: 'noise-texture' | 'color-gradient' | 'checkerboard', name: string, notes: MapNote[]): GeneratedSource | null {
  const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const given = new Map(Object.entries(fx.params).map(([k, v]) => [plain(k), v]));
  const list = (k: string): number[] | null => { const v = given.get(plain(k)); return typeof v === 'number' ? [v] : Array.isArray(v) && v.every((x) => Number.isFinite(x)) ? v : null; };
  const one = (k: string, d: number): number => list(k)?.[0] ?? d;
  const color = (k: string, d: number[]): number[] => { const v = list(k); return v && v.length >= 3 ? [v[0], v[1], v[2], v[3] ?? 1] : d; };
  let params: Params;
  if (kind === 'noise-texture') {
    if (!list('noiseStyle') && !list('frequencyX')) return null;
    params = {
      style: NOISE_STYLES[Math.round(one('noiseStyle', 0))]?.[0] ?? 'smooth', layers: one('numberOfLayers', 1), swap: one('swapcolors', 0) !== 0, color1: color('color1', [0, 0, 0, 1]), color2: color('color2', [1, 1, 1, 1]),
      frequency: [one('frequencyX', 10), one('frequencyY', 10)], offset: [one('offsetX', 0), one('offsetY', 0)], progress: one('offsetprogressinDegrees', 0) * 36, min: one('noiseParametersMin', 0), max: one('noiseParametersMax', 1),
      bias: one('noiseParametersBias', 0), amplitude: one('noiseParametersAmplitude', 1), grain: one('noiseParametersGrainAmplitudeFalloff', 0.5),
    };
    notes.push({ code: 'gen-noise', status: 'partial', title: 'Noise Texture generated media: its settings carried over; the noise is SandBox\'s own, so the pattern is like VEGAS\'s but not the same', native: name });
  } else if (kind === 'color-gradient') {
    const count = Math.min(9, Math.max(0, Math.round(one('controlPoints', 0))));
    const c = list('center');
    if (count < 1) return null;
    const type = Math.round(one('gradientType', 0));
    const stops = Array.from({ length: count }, (_, i) => [type === 0 ? one(`distance${i + 1}`, 0) + 0.5 : Math.abs(one(`distance${i + 1}`, 0)) * 2, ...color(`color${i + 1}`, [1, 1, 1, 1])]).sort((a, b) => a[0] - b[0]);
    if (stops.length === 1) stops.push([...stops[0]]);
    // OpenFX counts up, and turns the other way.
    params = { mode: (['linear', 'elliptical', 'rectangular'] as const)[type] ?? 'linear', stops: stops.flat(), angle: (360 - (one('aspectRatioAngle', 0) % 360)) % 360, center: c && c.length >= 2 ? [c[0], 1 - c[1]] : [0.5, 0.5], size: 1 };
    notes.push({ code: 'gen-gradient', status: 'inferred', title: 'Color Gradient generated media: type, points, colors, angle and center by their names (no project here has one to compare with)', native: name });
  } else {
    if (!list('width') && !list('color1')) return null;
    params = { color1: color('color1', [1, 1, 1, 1]), color2: color('color2', [0, 0, 0, 1]) };
    notes.push({ code: 'gen-checkerboard', status: 'partial', title: 'Checkerboard generated media: its colors carried over; tile sizes, blending and offset are kept, not used', native: name });
  }
  const animated = Object.values(fx.keys).some((k) => k.length > 1);
  if (animated) notes.push({ code: 'gen-animated', status: 'partial', title: 'Animated generator settings were taken from their ordinary values', native: name });
  return { kind: 'generated', generator: kind, params: sanitizeGeneratorParams(kind, { ...generatorDefaults(kind), ...params }) };
}
