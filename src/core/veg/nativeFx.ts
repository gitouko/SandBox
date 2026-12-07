/**
 * Native (VEGAS) effects as SandBox components: how each plug-in SandBox has
 * reads into its parameters and keyframes. Shared by import (`import.ts`,
 * from the parsed file) and by Re-evaluate Native Compatibility
 * (`recover.ts`, from the native records a project kept).
 *
 * Video: OFX plug-ins name their parameters; each mapped parameter (and its
 * keyframes, counted in project frames from the effect's start, converted to
 * animation time by the caller) becomes SandBox's. Positions given in OFX
 * coordinates (origin lower left, y up) are turned to SandBox's (origin top
 * left). Parameters that only hold a group's open/closed state in VEGAS's UI
 * are ignored; any other parameter SandBox's version lacks is reported.
 *
 * Audio: DirectX plug-in records (a 16-byte format GUID, then 4-byte
 * little-endian numbers); the field layouts of Distortion, ExpressFX
 * Distortion and Pitch Shift follow BananaV's tables (facts about the
 * format, revision b90f413), confirmed against the corpus where presets with
 * known values exist (ExpressFX Distortion "Mangle": 0, 1000, 1, 1000).
 */

import type { Interp, NativeRecord } from '../model.ts';
import type { Ticks } from '../time.ts';
import { createEffect, EFFECT_INFO, type Effect, type EffectKind } from '../effects.ts';
import { createAudioEffect, type AudioEffect } from '../audioEffects.ts';
import type { Channels, ParamKey, ParamValue, Params } from '../params.ts';
import { decodeColorCurves, fromBase64 } from './colorCurves.ts';
import { componentById } from '../components.ts';

export type NativeValue = number | string | number[];

/** A named OFX parameter's keyframe, at animation time. */
export interface NativeParamKey { time: Ticks; interp: number; value: number[] }

/** A native effect, from the file or from a kept record. */
export interface NativeFx {
  plugin: string;
  layout: string;
  bypass: boolean;
  preset?: string;
  params: Record<string, NativeValue>;
  keys: Record<string, NativeParamKey[]>;
  /** Legacy layouts: the settings record and keyframes (animation time). */
  data?: Uint8Array;
  nativeKeys: { time: Ticks; curve: number; data: Uint8Array }[];
}

export interface MapNote {
  code: string;
  status: 'implemented' | 'partial' | 'inferred';
  title: string;
  native?: string;
}

export type SandboxVideoKind = Extract<EffectKind, 'hsl' | 'invert' | 'color-curves' | 'convolution' | 'mirror' | 'spherize' | 'bump-map'>;

/** OFX keyframe interpolation numbers as SandBox curves (Bézier keys become linear, reported). */
export function ofxInterp(n: number): { interp: Interp; bezier: boolean } {
  switch (n) {
    case 1: return { interp: 'linear', bezier: false };
    case 2: return { interp: 'fast', bezier: false };
    case 3: return { interp: 'slow', bezier: false };
    case 4: return { interp: 'smooth', bezier: false };
    case 5: return { interp: 'sharp', bezier: false };
    case 7: case 8: case 9: case 10: return { interp: 'linear', bezier: true };
    default: return { interp: 'hold', bezier: false };
  }
}

const num = (v: NativeValue | undefined): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const nums = (v: NativeValue | undefined, n: number): number[] | undefined => (Array.isArray(v) && v.length >= n && v.slice(0, n).every(Number.isFinite) ? v.slice(0, n) : undefined);
/** OFX's lower-left origin to SandBox's top-left one. */
const flipY = (v: number[]): number[] => [v[0], 1 - v[1]];

/** One native parameter: SandBox's parameter it sets, the value read from the native one, and (for keyframes) from a key's numbers. */
interface Rule {
  id: string;
  read: (v: NativeValue) => ParamValue | undefined;
  /** A keyframe's value; absent: the parameter's keys are not carried over. */
  key?: (v: number[]) => ParamValue | undefined;
}

const scalar = (id: string, scale = 1): Rule => ({ id, read: (v) => { const x = num(v); return x === undefined ? undefined : x * scale; }, key: (v) => (Number.isFinite(v[0]) ? v[0] * scale : undefined) });
const flag = (id: string): Rule => ({ id, read: (v) => { const x = num(v); return x === undefined ? undefined : x !== 0; }, key: (v) => (Number.isFinite(v[0]) ? v[0] !== 0 : undefined) });
const point = (id: string): Rule => ({ id, read: (v) => { const x = nums(v, 2); return x && flipY(x); }, key: (v) => (v.length >= 2 ? flipY(v) : undefined) });
const vector = (id: string, n: number): Rule => ({ id, read: (v) => nums(v, n), key: (v) => (v.length >= n ? v.slice(0, n) : undefined) });
const choice = (id: string, options: string[]): Rule => ({ id, read: (v) => { const x = num(v); return x === undefined ? undefined : options[Math.round(x)]; }, key: (v) => options[Math.round(v[0])] });

/** Parameters of VEGAS's UI only (a group's open/closed state): ignored. */
const UI_ONLY: Record<string, string[]> = {
  convolutionkernel: ['Row1', 'Row2', 'Row3'],
  spherize: ['Scaling'],
  bumpmapfilter: ['Location'],
};

const RULES: Record<SandboxVideoKind, Record<string, Rule>> = {
  hsl: { AddToHue: scalar('hue'), Saturation: scalar('saturation'), Luminance: scalar('lightness') },
  invert: { BlendAmount: scalar('amount') },
  mirror: { Angle: scalar('angle'), Center: point('center'), Background: vector('background', 4) },
  spherize: {
    Center: point('center'), Amount: scalar('amount'), ScalingProportional: flag('proportional'),
    // Two native numbers make SandBox's size vector: handled together below.
    ScalingHorizontal: { id: 'size', read: () => undefined }, ScalingVertical: { id: 'size', read: () => undefined },
  },
  convolution: {
    Rotation: scalar('rotation'), Scale: scalar('scale'), Offset: scalar('offset'), AutoNormalize: flag('normalize'),
    ...Object.fromEntries([1, 2, 3].flatMap((r) => [1, 2, 3].map((c) => [`Row${r}Column${c}`, { id: `row${r}`, read: () => undefined }]))),
  },
  'bump-map': {
    LocationSrc: vector('source', 3), LocationDst: vector('destination', 2), Type: choice('light', ['directional', 'spotlight', 'omni']),
    Intensity: scalar('intensity'), Focus: scalar('focus'), Ambience: scalar('ambience'), Shininess: scalar('shininess'),
    BumpHeight: scalar('height'), BumpChannel: choice('channel', ['red', 'green', 'blue', 'alpha']), WhiteIsHigh: flag('whiteIsHigh'),
  },
  'color-curves': { Property: { id: 'curves', read: () => undefined } },
};

/** The short plug-in name (`com.sonycreativesoftware:mirror` → `mirror`). */
export const shortName = (plugin: string): string => plugin.replace(/^.*:/, '').toLowerCase();

/**
 * A native video effect as SandBox's `kind`: parameters, keyframes (animation time), bypass.
 * Notes describe what was not carried over exactly.
 */
export function mapVideoFx(fx: NativeFx, kind: SandboxVideoKind, notes: MapNote[]): Effect | null {
  if (fx.layout !== 'ofx') return kind === 'invert' ? legacyInvert(fx) : null;
  const rules = RULES[kind];
  const params: Params = {};
  const anim: Channels = {};
  const native = fx.plugin;
  for (const [name, value] of Object.entries(fx.params)) {
    const rule = rules[name];
    if (!rule) {
      if (!UI_ONLY[shortName(fx.plugin)]?.includes(name)) notes.push({ code: 'fx-param-unmapped', status: 'partial', title: 'An effect parameter SandBox\'s version lacks was left out', native: `${native}: ${name}` });
      continue;
    }
    const v = rule.read(value);
    if (v !== undefined) params[rule.id] = v;
    const keys = fx.keys[name];
    if (keys && keys.length > 1) {
      if (!rule.key) { notes.push({ code: 'fx-keys-static', status: 'partial', title: 'Keyframes of a parameter SandBox reads as part of another were not carried over (its first value is used)', native: `${native}: ${name}` }); continue; }
      const out: ParamKey[] = [];
      for (const k of [...keys].sort((a, b) => a.time - b.time)) {
        const value = rule.key(k.value);
        if (value === undefined || (out.length && out[out.length - 1].time === k.time)) continue;
        const { interp, bezier } = ofxInterp(k.interp);
        if (bezier) notes.push({ code: 'fx-bezier', status: 'partial', title: 'Bézier keyframes became linear', native });
        out.push({ time: k.time, interp, value });
      }
      if (out.length > 1) anim[rule.id] = out;
    }
  }
  if (kind === 'spherize') {
    const h = num(fx.params.ScalingHorizontal);
    const v = num(fx.params.ScalingVertical);
    if (h !== undefined || v !== undefined) params.size = [h ?? 1, v ?? h ?? 1];
    if ((fx.keys.ScalingHorizontal?.length ?? 0) > 1 || (fx.keys.ScalingVertical?.length ?? 0) > 1) notes.push({ code: 'fx-keys-static', status: 'partial', title: 'Spherize size keyframes were not carried over (the first value is used)', native });
  } else if (kind === 'convolution') {
    for (const r of [1, 2, 3]) {
      const row = [1, 2, 3].map((c) => num(fx.params[`Row${r}Column${c}`]));
      if (row.some((x) => x !== undefined)) params[`row${r}`] = row.map((x, i) => x ?? (r === 2 && i === 1 ? 1 : 0));
      if ([1, 2, 3].some((c) => (fx.keys[`Row${r}Column${c}`]?.length ?? 0) > 1)) notes.push({ code: 'fx-keys-static', status: 'partial', title: 'Convolution weight keyframes were not carried over (the first values are used)', native });
    }
  } else if (kind === 'color-curves') {
    const text = fx.params.Property;
    const decoded = typeof text === 'string' ? decodeColorCurves(text) : null;
    const preset = !decoded && text === undefined && fx.preset ? componentById('color-curves', 'video-fx')?.presets.find((p) => p.name === fx.preset) : undefined;
    if (preset) {
      Object.assign(params, structuredClone(preset.params));
      notes.push({ code: 'curves-preset', status: 'inferred', title: 'Color Curves without stored curves: the curves of the preset it names were used (SandBox\'s copy of that VEGAS preset)', native: `${native} — preset "${fx.preset}"` });
    } else if (!decoded && text === undefined && (!fx.preset || fx.preset === '(Default)')) {
      // Nothing stored and the default preset: straight curves, which is what the default is.
    } else if (!decoded) {
      notes.push({ code: 'curves-unreadable', status: 'partial', title: 'Color Curves settings could not be read (straight curves used)', native: fx.preset ? `${native} — preset "${fx.preset}"` : native });
    } else {
      [params.red, params.green, params.blue, params.alpha] = decoded.curves;
      notes.push({ code: 'curves-read', status: 'inferred', title: 'Color Curves: the four curves read as red, green, blue and alpha with VEGAS\'s Bézier handles (channel order and curve shape inferred from the file layout; not yet compared with VEGAS renders)', native });
      if (decoded.dropped) notes.push({ code: 'curves-points', status: 'partial', title: 'Color Curves with more than 32 points per curve were simplified', native });
    }
    if ((fx.keys.Property?.length ?? 0) > 1) notes.push({ code: 'fx-keys-static', status: 'partial', title: 'Animated Color Curves were not carried over (the first curves are used)', native });
  }
  const e = createEffect(kind, params as never);
  e.bypass = fx.bypass;
  // Channels only for parameters SandBox animates (all of these do).
  const defs = new Set(EFFECT_INFO[kind].params.map((d) => d.id));
  const kept = Object.fromEntries(Object.entries(anim).filter(([id]) => defs.has(id)));
  if (Object.keys(kept).length) e.anim = kept;
  return e;
}

/** The legacy Invert: one 64-bit amount per keyframe. */
function legacyInvert(fx: NativeFx): Effect {
  const amount = (d: Uint8Array | undefined) => (d && d.length >= 8 ? new DataView(d.buffer, d.byteOffset, d.byteLength).getFloat64(0, true) : undefined);
  const curves: Interp[] = ['linear', 'fast', 'slow', 'smooth', 'hold', 'sharp'];
  const keys = fx.nativeKeys.map((key) => ({ time: key.time, interp: curves[key.curve] ?? 'linear', value: amount(key.data) })).filter((x): x is { time: number; interp: Interp; value: number } => x.value !== undefined && Number.isFinite(x.value));
  const value = keys[0]?.value ?? amount(fx.data) ?? 1;
  const e = createEffect('invert', { amount: Math.max(0, Math.min(1, value)) } as never);
  e.bypass = fx.bypass;
  if (keys.length > 1) e.anim = { amount: keys.map((x) => ({ ...x, value: Math.max(0, Math.min(1, x.value)) })).sort((a, b) => a.time - b.time).filter((x, i, a) => i === 0 || x.time !== a[i - 1].time) };
  return e;
}

// Audio.

export const DISTORTION = '39224540-6F92-11D0-AEBC-00A0C9053912';
export const EXPRESS_DISTORTION = '00000002-0F56-11D2-9887-00A0C969725B';
export const PITCH_SHIFT = 'ED1B4100-93BE-11D0-AEBC-00A0C9053912';

/** Which SandBox audio effect a DirectX class is (null: none yet). */
export function audioFxKind(plugin: string): AudioEffect['kind'] | null {
  const g = plugin.toUpperCase();
  return g === DISTORTION ? 'distortion' : g === EXPRESS_DISTORTION ? 'express-distortion' : g === PITCH_SHIFT ? 'pitch-shift-fx' : null;
}

/** A DirectX plug-in's settings record (format GUID first) as SandBox's effect; null when it cannot be read. */
export function mapAudioFx(plugin: string, settings: Uint8Array, bypass: boolean, notes: MapNote[]): AudioEffect | null {
  const kind = audioFxKind(plugin);
  if (!kind || settings.length < 16 + 4) return null;
  const rec = settings.subarray(16);
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  const words = Math.floor(rec.length / 4);
  const r = (i: number): number | undefined => (i < words ? dv.getInt32(i * 4, true) : undefined);
  let fx: AudioEffect;
  if (kind === 'express-distortion') {
    const [d, s, h, m] = [r(0), r(1), r(2), r(3)];
    if (d === undefined || s === undefined || h === undefined || m === undefined) return null;
    fx = createAudioEffect(kind, { distortion: d / 1000, slew: s / 1000, hard: h !== 0, mix: m / 1000 });
  } else if (kind === 'pitch-shift-fx') {
    const [semi, cents, acc, preserve, mode] = [r(0), r(1), r(2), r(3), r(4)];
    if (semi === undefined || cents === undefined) return null;
    const anti = r(8);
    fx = createAudioEffect(kind, { semitones: semi, cents, accuracy: acc ?? 2, preserve: !!preserve, mode: `a${String(Math.min(19, Math.max(1, (mode ?? 0) + 1))).padStart(2, '0')}`, antiAlias: !!anti });
    if (preserve && (semi || cents)) notes.push({ code: 'pitch-preserve-method', status: 'partial', title: 'Pitch Shift with Preserve duration uses SandBox\'s pitch processor, not VEGAS\'s stretch mode (the mode is kept)', native: 'Pitch Shift' });
  } else {
    // Distortion: low-pass on, its frequency, dry and wet (tenths of dB), slew on, slew amount;
    // then each half's point count and points (tenths of dB), positive at word 8, negative at 73.
    const half = (at: number) => {
      const n = Math.min(32, Math.max(0, r(at) ?? 0));
      const pts: number[] = [];
      for (let k = 0; k < n; k++) {
        const x = r(at + 1 + 2 * k);
        const y = r(at + 2 + 2 * k);
        if (x === undefined || y === undefined) break;
        pts.push(x / 10, y / 10);
      }
      return pts.length >= 4 ? pts : null;
    };
    const pos = half(8);
    const neg = half(73);
    const [lp, freq, dry, wet, slew, amount] = [r(0), r(1), r(2), r(3), r(4), r(5)];
    if (dry === undefined || wet === undefined || !pos) return null;
    fx = createAudioEffect(kind, {
      dry: dry / 10, wet: wet / 10, positive: pos, negative: neg ?? pos,
      slew: !!slew, slewAmount: amount ?? 100, lowPass: !!lp, lowFreq: freq ?? 400,
    });
    // The plug-in's own bypass switch (word 138 of the record: byte 552).
    if ((r(138) ?? 0) !== 0) fx.bypass = true;
  }
  if (bypass) fx.bypass = true;
  return fx;
}

// Records.

/** A kept native record as a `NativeFx` (named OFX keyframes from 0.2.1 records; legacy data). */
export function fromRecord(r: NativeRecord): NativeFx {
  const keys: Record<string, NativeParamKey[]> = {};
  for (const [name, list] of Object.entries(r.ofxKeys ?? {})) keys[name] = list.map((k) => ({ time: k.time, interp: k.interp, value: k.value }));
  return {
    plugin: r.plugin, layout: r.layout ?? '', bypass: !!r.bypass, preset: r.preset,
    params: { ...(r.params ?? {}) }, keys,
    data: r.data ? safeBytes(r.data) : undefined,
    nativeKeys: (r.keys ?? []).map((k) => ({ time: k.time, curve: k.curve, data: safeBytes(k.data) ?? new Uint8Array(0) })),
  };
}

function safeBytes(b64: string): Uint8Array | undefined {
  try {
    return fromBase64(b64);
  } catch {
    return undefined;
  }
}
