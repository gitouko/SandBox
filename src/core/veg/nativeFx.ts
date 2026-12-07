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

export type SandboxVideoKind = Extract<EffectKind, 'hsl' | 'invert' | 'color-curves' | 'convolution' | 'mirror' | 'spherize' | 'bump-map' | 'gaussian-blur' | 'linear-blur'>;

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
  gaussianblur: ['Channels'],
};

const RULES: Record<SandboxVideoKind, Record<string, Rule>> = {
  hsl: { AddToHue: scalar('hue'), Saturation: scalar('saturation'), Luminance: scalar('lightness') },
  invert: { BlendAmount: scalar('amount') },
  mirror: { Angle: scalar('angle'), Center: point('center'), Background: vector('background', 4) },
  spherize: {
    Center: point('center'), Amount: scalar('amount'), ScalingProportional: flag('proportional'),
    ScalingHorizontal: scalar('width'), ScalingVertical: scalar('height'),
  },
  convolution: {
    Rotation: scalar('rotation'), Scale: scalar('scale'), Offset: scalar('offset'), AutoNormalize: flag('normalize'),
    // Each weight is its own parameter with its own keyframes (0.2.2).
    ...Object.fromEntries([1, 2, 3].flatMap((r) => [1, 2, 3].map((c) => [`Row${r}Column${c}`, scalar(`r${r}c${c}`)]))),
  },
  'bump-map': {
    LocationSrc: vector('source', 3), LocationDst: vector('destination', 2), Type: choice('light', ['directional', 'spotlight', 'omni']),
    Intensity: scalar('intensity'), Focus: scalar('focus'), Ambience: scalar('ambience'), Shininess: scalar('shininess'),
    BumpHeight: scalar('height'), BumpChannel: choice('channel', ['red', 'green', 'blue', 'alpha']), WhiteIsHigh: flag('whiteIsHigh'),
  },
  'color-curves': { Property: { id: 'curves', read: () => undefined } },
  'gaussian-blur': { HorizontalRange: scalar('horizontal'), VerticalRange: scalar('vertical'), R: flag('red'), G: flag('green'), B: flag('blue'), A: flag('alpha') },
  'linear-blur': { Angle: scalar('angle'), Amount: scalar('amount') },
};

/** The short plug-in name (`com.sonycreativesoftware:mirror` → `mirror`). */
export const shortName = (plugin: string): string => plugin.replace(/^.*:/, '').toLowerCase();

/**
 * A native video effect as SandBox's `kind`: parameters, keyframes (animation time), bypass.
 * Notes describe what was not carried over exactly.
 */
export function mapVideoFx(fx: NativeFx, kind: SandboxVideoKind, notes: MapNote[]): Effect | null {
  if (fx.layout !== 'ofx') return kind === 'invert' ? legacyInvert(fx) : kind === 'linear-blur' ? legacyLinearBlur(fx) : null;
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
  if (kind === 'spherize' && params.width !== undefined && params.height === undefined) params.height = params.width;
  if (kind === 'color-curves') {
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

/**
 * The legacy Linear Blur candidate (class 8DBE8301…): two 64-bit numbers per
 * record and keyframe, read as Angle and Amount (inferred; see the catalog).
 * Each keyframe holds both, so both animate on the keys' times.
 */
function legacyLinearBlur(fx: NativeFx): Effect | null {
  const pair = (d: Uint8Array | undefined): [number, number] | undefined => {
    if (!d || d.length < 16) return undefined;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const a = v.getFloat64(0, true);
    const b = v.getFloat64(8, true);
    return Number.isFinite(a) && Number.isFinite(b) ? [((a % 360) + 360) % 360, Math.max(0, Math.min(1, b))] : undefined;
  };
  const curves: Interp[] = ['linear', 'fast', 'slow', 'smooth', 'hold', 'sharp'];
  const keys = fx.nativeKeys.map((k) => ({ time: k.time, interp: curves[k.curve] ?? 'linear', value: pair(k.data) }))
    .filter((x): x is { time: number; interp: Interp; value: [number, number] } => !!x.value)
    .sort((a, b) => a.time - b.time).filter((x, i, a) => i === 0 || x.time !== a[i - 1].time);
  const first = keys[0]?.value ?? pair(fx.data);
  if (!first) return null;
  const e = createEffect('linear-blur', { angle: first[0], amount: first[1] } as never);
  e.bypass = fx.bypass;
  if (keys.length > 1) {
    const anim: Channels = {};
    if (new Set(keys.map((k) => k.value[0])).size > 1) anim.angle = keys.map((k) => ({ time: k.time, interp: k.interp, value: k.value[0] }));
    if (new Set(keys.map((k) => k.value[1])).size > 1) anim.amount = keys.map((k) => ({ time: k.time, interp: k.interp, value: k.value[1] }));
    if (Object.keys(anim).length) e.anim = anim;
  }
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

export const TRACK_NOISE_GATE = '869419DD-501F-11D3-8CDC-00C04F6B8E4C';
export const TRACK_EQ = '8CB69A0A-10E8-11D2-9B89-00104B8D13C2';
export const TRACK_COMPRESSOR = '23C9F225-40EC-11D2-9D36-00C04F8EDC1E';

/** Which SandBox audio effect a DirectX class is (null: none yet). */
export function audioFxKind(plugin: string): AudioEffect['kind'] | null {
  const g = plugin.toUpperCase();
  return g === DISTORTION ? 'distortion' : g === EXPRESS_DISTORTION ? 'express-distortion' : g === PITCH_SHIFT ? 'pitch-shift-fx'
    : g === TRACK_NOISE_GATE ? 'track-gate' : g === TRACK_EQ ? 'track-eq' : g === TRACK_COMPRESSOR ? 'track-compressor' : null;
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
  const f32 = (i: number): number | undefined => (i < words ? dv.getFloat32(i * 4, true) : undefined);
  if (kind === 'track-gate') {
    // Attack (ms), release (ms), threshold (tenths of dB), the plug-in's own bypass word (BananaV's layout; the corpus holds VEGAS's defaults).
    const [attack, release, thr] = [r(0), r(1), r(2)];
    if (attack === undefined || release === undefined || thr === undefined) return null;
    fx = createAudioEffect(kind, { threshold: thr / 10, attack, release });
    // Every record ends with a −1 word; the bypass word exists only before it (not in VEGAS 8's shorter record).
    if (words >= 5 && (r(3) ?? 0) !== 0) fx.bypass = true;
  } else if (kind === 'track-compressor') {
    // Input, output, threshold (dB), ratio, attack, release (ms) as floats; auto gain and smooth saturation words.
    const v = [0, 1, 2, 3, 4, 5].map(f32);
    if (v.some((x) => x === undefined || !Number.isFinite(x))) return null;
    const [input, output, threshold, ratio, attack, release] = v as number[];
    fx = createAudioEffect(kind, { input, output, threshold, ratio, attack, release, autoGain: (r(6) ?? 1) !== 0, smooth: (r(7) ?? 0) !== 0 });
  } else if (kind === 'track-eq') {
    // Per band (words 0–3 gain ×10, 4–7 bandwidth ×10, 8–11 frequency, 12–15 mode + 1, 16–19 rolloff + 1, 20–23 on), bypass at word 25.
    if (words < 24) return null;
    const modes = ['low', 'band', 'high'];
    const params: Record<string, number | boolean | string> = {};
    for (let b = 0; b < 4; b++) {
      const n = b + 1;
      params[`b${n}gain`] = r(b)! / 10;
      params[`b${n}width`] = r(4 + b)! / 10;
      params[`b${n}freq`] = r(8 + b)!;
      params[`b${n}mode`] = modes[r(12 + b)! - 1] ?? 'band';
      params[`b${n}rolloff`] = ['6', '12', '18', '24'][r(16 + b)! - 1] ?? '12';
      params[`b${n}on`] = r(20 + b)! !== 0;
    }
    fx = createAudioEffect(kind, params);
    if (words >= 27 && (r(25) ?? 0) !== 0) fx.bypass = true;
    if (words < 27 && params.b1on !== undefined) notes.push({ code: 'track-eq-legacy', status: 'inferred', title: 'Track EQ from an older record layout (VEGAS 8): its rolloff words read as in later releases (inferred)', native: 'Track EQ' });
    if (words >= 32 && [26, 27, 28, 29, 30, 31].some((i) => r(i) === 0)) notes.push({ code: 'track-eq-channels', status: 'partial', title: 'Track EQ channel switches are not applied (every channel is processed)', native: 'Track EQ' });
  } else if (kind === 'express-distortion') {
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
