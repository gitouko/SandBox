/**
 * VEGAS's own legacy (pre-OFX) video effects: how their settings records read into SandBox's
 * effects (0.2.5). Each record is the settings alone; keyframes hold a whole record each, and
 * where there are keyframes they are what plays (the ordinary settings are the last edit: the
 * controlled project's animated event stores Amount +1 there and −1 in its key at 0).
 *
 * What each layout rests on is in docs/veg-format.md ("Research notes (0.2.5)"): Deform on the
 * owner's controlled project and reference render; the others on the records themselves, whose
 * factory presets name what they hold ("50 %" stores 0.5; "Horizontal Only" has nothing in the
 * vertical fields; "Bad Sync" lowers two fields that are 1 otherwise; "Red" tints red), with the
 * order of the controls as VEGAS lists them. `basis` says which, and the report repeats it.
 *
 * Colors in these records are blue, green, red, alpha, as everywhere in VEGAS's files; a record
 * of 8-byte numbers pads what comes before them, and the padding holds whatever was in memory.
 */

import { curveInterp } from './curves.ts';
import type { Interp } from '../model.ts';
import type { Channels, Params, ParamValue } from '../params.ts';
import { createEffect, EFFECT_INFO, sanitizeChannels, type Effect, type EffectKind } from '../effects.ts';
import type { MapNote, NativeFx } from './nativeFx.ts';

export type LegacyKind = Extract<EffectKind, 'deform-2' | 'swirl-2' | 'pinch-punch-2' | 'threshold' | 'wave-2' | 'gradient-map-2' | 'light-rays-2' | 'soft-contrast-2' | 'tv-simulator-3' | 'film-effects-2' | 'newsprint-2'>;

interface Layout {
  kind: LegacyKind;
  /** The record's settings, or null when they do not fit the layout. `note` reports something left out. */
  read: (d: DataView, note: (code: string, title: string, status?: MapNote['status']) => void) => Params | null;
  basis: string;
}

const f64 = (d: DataView, at: number) => (at + 8 <= d.byteLength ? d.getFloat64(at, true) : NaN);
const f32 = (d: DataView, at: number) => (at + 4 <= d.byteLength ? d.getFloat32(at, true) : NaN);
const u32 = (d: DataView, at: number) => (at + 4 <= d.byteLength ? d.getUint32(at, true) : NaN);
const within = (v: number, lo: number, hi: number) => Number.isFinite(v) && v >= lo - 1e-6 && v <= hi + 1e-6;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
/** Four floats blue, green, red, alpha as RGBA; null when one is not a color's. */
const bgra = (d: DataView, at: number): number[] | null => { const v = [8, 4, 0, 12].map((o) => f32(d, at + o)); return v.every((x) => within(x, 0, 1)) ? v.map((x) => clamp(x, 0, 1)) : null; };

/** Amount, the centre from the frame's middle, the area's sizes and whether they go together (Swirl, Pinch/Punch). */
const twist = (kind: 'swirl-2' | 'pinch-punch-2'): Layout => ({
  kind,
  basis: 'its first number is 1 or −1 in its Maximum presets and its last three are the scaling; the center is a distance from the frame\'s middle, down positive (confirmed for Swirl on the owner\'s VEGAS render)',
  read: (d, note) => {
    if (d.byteLength < 44) return null;
    const [amount, cx, cy, w, h] = [0, 8, 16, 24, 32].map((o) => f64(d, o));
    if (!within(amount, -1, 1) || ![cx, cy].every((v) => within(v, -2, 2)) || ![w, h].every((v) => within(v, 0, 1))) return null;
    if (kind === 'pinch-punch-2' && (cx !== 0 || cy !== 0)) note('legacy-center', 'Pinch/Punch with its center moved: read like Swirl\'s (parts of the frame from its middle, down positive), which VEGAS\'s render confirms for Swirl only');
    return { amount: clamp(amount, -1, 1), center: [0.5 + cx, 0.5 + cy], width: clamp(w, 0, 1), height: clamp(h, 0, 1), proportional: u32(d, 40) !== 0 };
  },
});

/** Effects whose reading and drawing were compared with a VEGAS render (docs/veg-format.md, 0.2.6): a legacy record of theirs is reported as implemented, not inferred. */
export const COMPARED: ReadonlySet<string> = new Set<EffectKind>(['deform-2', 'swirl-2', 'threshold', 'gradient-map-2', 'light-rays-2', 'soft-contrast-2', 'newsprint-2', 'tv-simulator-3', 'wave-2',
  'invert', 'hsl', 'color-curves', 'mirror', 'spherize-2', 'convolution', 'gaussian-blur', 'bump-map-2', 'cookie-cutter-2', 'border-2', 'lens-flare-2', 'unsharp-mask-2']);

export const LEGACY_FX: Readonly<Record<string, Layout>> = {
  'F4205AB4-E8C1-468F-9AD2-4FEB8DF04538': {
    kind: 'deform-2',
    basis: 'every control isolated in the owner\'s VEGAS Pro 18 project; geometry compared with its render',
    read: (d, note) => {
      if (d.byteLength !== 112) return null;
      const amount = f64(d, 0);
      const centre = u32(d, 8);
      const v = [32, 40, 48, 56, 64, 72, 80, 88, 96, 104].map((o) => f64(d, o));
      if (!within(amount, -1, 1) || !(centre === 0 || centre === 1) || !v.every((x) => within(x, -1, 1))) return null;
      // Blue at 0x0C, then green, red and alpha; 0x1C pads the 8-byte numbers after it and means nothing.
      const color = bgra(d, 12);
      if (!color) note('deform-background', 'Deform\'s background color could not be read: transparent is used; its shape is carried over', 'partial');
      else if (color[3] > 0) note('deform-background-order', 'Deform\'s background color read as blue, green, red, alpha (the order fits the controlled red and green samples; a blue one was not available)', 'inferred');
      const [shH, shV, sT, sB, sL, sR, cT, cB, cL, cR] = v;
      return {
        amount, centerImage: centre === 1, background: color ?? [0, 0, 0, 0], shearHorizontal: shH, shearVertical: shV, squeezeTop: sT, squeezeBottom: sB, squeezeLeft: sL, squeezeRight: sR,
        curveTop: cT, curveBottom: cB, curveLeft: cL, curveRight: cR,
      };
    },
  },
  'B3A8C4CF-E5AD-4B2F-A603-2F0FCB3B546E': twist('swirl-2'),
  'C8E20570-4059-4EDF-9CAE-EEF966DF3B19': twist('pinch-punch-2'),
  'C3062BE8-E69D-11D1-9AA9-00A0C99B12C5': {
    kind: 'threshold',
    basis: 'one number, 0.4, 0.5 and 0.6 in its "40 %", "50 %" and "60 %" presets',
    read: (d) => { const v = f32(d, 0); return d.byteLength === 4 && within(v, 0, 1) ? { threshold: clamp(v, 0, 1), mode: 'channels' } : null; },
  },
  'EC1A2314-0C38-11D2-9AAC-00A0C99B12C5': {
    kind: 'wave-2',
    basis: 'its "Vertical Only" preset fills the first of each pair and "Horizontal Only" the second: waves, amplitudes, phases (phases read as radians, 2π being one wave)',
    read: (d) => {
      const [vw, hw, va, ha, vp, hp] = [0, 8, 16, 24, 32, 40].map((o) => f64(d, o));
      if (d.byteLength !== 48 || ![vw, hw].every((v) => within(v, 0, 1000)) || ![va, ha].every((v) => within(v, 0, 1)) || ![vp, hp].every((v) => within(v, -100, 100))) return null;
      return { verticalWaves: vw, horizontalWaves: hw, verticalAmplitude: va, horizontalAmplitude: ha, verticalPhase: vp / (2 * Math.PI), horizontalPhase: hp / (2 * Math.PI) };
    },
  },
  '300F2F5F-D7C7-48BE-B796-90FC740B654E': {
    kind: 'gradient-map-2',
    basis: 'a blend, the number of colors, then 32 bytes each: the color (blue, green, red, alpha) and its place from 0 to 1',
    read: (d, note) => {
      const blend = f64(d, 0);
      const count = u32(d, 12);
      if (d.byteLength < 16 + 64 || !within(blend, 0, 1) || !(count >= 2) || 16 + count * 32 > d.byteLength) return null;
      // The colors are stored in the order they were made, not by place (two records of THE EPICNESS OF FLIPPY).
      const stops: { color: number[]; place: number }[] = [];
      for (let i = 0; i < count; i++) {
        const at = 16 + i * 32;
        const color = bgra(d, at);
        const place = f64(d, at + 16);
        if (!color || !within(place, 0, 1)) return null;
        stops.push({ color, place: clamp(place, 0, 1) });
      }
      stops.sort((a, b) => a.place - b.place);
      const out: Params = { blend: clamp(blend, 0, 1), count: Math.min(9, count) };
      stops.slice(0, 9).forEach((s, i) => { out[`c${i + 1}`] = s.color; out[`p${i + 1}`] = s.place; });
      if (count > 9) note('legacy-gradient-stops', 'Gradient Map with more than nine colors keeps its first nine', 'partial');
      return out;
    },
  },
  '1EF9E213-8361-48F6-9911-7221ED1DBC4A': {
    kind: 'light-rays-2',
    basis: 'thirteen fields in the order of its controls: "Red" holds a red tint and its bound, "Sparkling" its noise',
    read: (d) => {
      if (d.byteLength !== 104) return null;
      const [x, y, sensitivity, strength] = [0, 8, 16, 24].map((o) => f64(d, o));
      const [rx, ry, feather, r, g, b, blend, noise] = [40, 48, 56, 64, 72, 80, 88, 96].map((o) => f64(d, o));
      if (![sensitivity, strength, rx, ry, feather, r, g, b, blend, noise].every((v) => within(v, 0, 1)) || ![x, y].every((v) => within(v, -2, 3))) return null;
      // Light source: the middle in every record seen, so its vertical direction is not exercised (read up positive, like VEGAS's points).
      return { lightSource: [x, 1 - y], sensitivity, strength, bound: u32(d, 32) !== 0, radiusX: rx, radiusY: ry, feather, tint: [r, g, b, 1], blend, noise };
    },
  },
  'B892D510-9487-4022-B261-738123B55E47': {
    kind: 'tv-simulator-3',
    basis: 'eight numbers in the order of its controls, each confirmed on the owner\'s VEGAS render of controlled settings (TV Simulator Research, 0.2.6); Detail zoom is stored as the size itself, 1 to 4',
    read: (d) => {
      const v = [0, 8, 16, 24, 32, 40, 48, 56].map((o) => f64(d, o));
      if (d.byteLength !== 64 || !within(v[0], 0, 4) || !v.slice(1).every((x) => within(x, 0, 1))) return null;
      return { detailZoom: clamp((v[0] - 1) / 3, 0, 1), apertureGrill: v[1], interlacing: v[2], lineSync: v[3], verticalSync: v[4], scanPhasing: v[5], phosphorescence: v[6], static: v[7] };
    },
  },
  '0065ED0E-1232-42BF-A455-133867EE9A4A': {
    kind: 'soft-contrast-2',
    basis: 'its settings are named XML; the numbers are fractions of its controls (Strength as Contrast, Diffusion as twice itself, Saturation and Hue as the tint)',
    read: (d, note) => {
      const bytes = new Uint8Array(d.buffer, d.byteOffset, d.byteLength);
      const start = bytes.indexOf(0x3c);
      if (start < 0 || d.byteLength > 65536) return null;
      const text = new TextDecoder('utf-8').decode(bytes.subarray(start)).replace(/\0[\s\S]*$/, '');
      if (!/<Softlight[\s>]/.test(text)) return null;
      const cut = text.indexOf('<VignetteEffect');
      const head = cut < 0 ? text : text.slice(0, cut);
      const tail = cut < 0 ? '' : text.slice(cut);
      const mask = tail.slice(Math.max(0, tail.indexOf('<VignetteMask')));
      const get = (s: string, name: string) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(s)?.[1]?.trim();
      const n = (s: string, name: string, def: number) => { const v = Number(get(s, name)); return Number.isFinite(v) ? clamp(v, 0, 1) : def; };
      if (get(head, 'Strength') === undefined) return null;
      const out: Params = {
        stretchRange: n(head, 'Stretch', 0) * 100, contrast: n(head, 'Strength', 0) * 100, diffusion: clamp(n(head, 'Diffusion', 0) * 200, 0, 100), lowTrim: n(head, 'LowTrim', 0) * 100, highTrim: n(head, 'HighTrim', 0) * 100,
        tint: n(head, 'Saturation', 0) * 100, hue: n(head, 'Hue', 0) * 360, exterior: 'none',
      };
      if (tail && /<Enabled>true<\/Enabled>/.test(tail.slice(0, 200))) {
        const type = (get(tail, 'ExteriorEffectType') ?? '').toLowerCase();
        const known = ['blur', 'black', 'white', 'transparent'].includes(type);
        if (!known && type && type !== 'none') note('legacy-vignette', `Soft Contrast's vignette effect "${type.slice(0, 40)}" is not one SandBox knows: left out`, 'partial');
        Object.assign(out, {
          exterior: known ? type : 'none', vignetteStrength: n(tail, 'Strength', 1) * 100, shape: /ellip|oval/i.test(get(tail, 'MaskType') ?? get(tail, 'maskType') ?? '') ? 'ellipse' : 'rectangle',
          softness: n(mask, 'Blur', 0.2) * 100, width: n(mask, 'Width', 0.8) * 100, height: n(mask, 'Height', 0.8) * 100, cornerRadius: n(mask, 'CornerRadius', 0) * 100, position: [n(mask, 'XPosition', 0.5), n(mask, 'YPos', 0.5)],
        });
        if (known && get(mask, 'Inverted') === 'false') note('legacy-vignette', 'Soft Contrast\'s vignette that is not inverted is read as the usual one (its inside untouched)', 'partial');
      }
      return out;
    },
  },
  'D9A65BA3-0D06-11D2-9AAC-00A0C99B12C5': {
    kind: 'film-effects-2',
    basis: 'grain, grayscale, tint amount and tint color (blue, green, red) at VEGAS\'s values for its preset',
    read: (d, note) => {
      const [grain, tint, b, g, r] = [0, 16, 24, 32, 40].map((o) => f64(d, o));
      if (d.byteLength < 56 || ![grain, tint, r, g, b].every((v) => within(v, 0, 1))) return null;
      // Then a list of 32-byte particle types (three numbers and a switch), whose order and units are not established.
      let on = 0;
      for (let at = 56; at + 32 <= d.byteLength; at += 32) if (u32(d, at + 24) === 1) on++;
      if (on) note('legacy-particles', 'Film Effects\' particles (dust, hairs, scratches and the like) are kept, not drawn: their order and units are not established', 'partial');
      return { grain, tint, color: [r, g, b, 1], grayscale: u32(d, 8) !== 0, particles: false };
    },
  },
  'F32240A5-0996-475C-973A-BFCCF166E472': {
    kind: 'newsprint-2',
    basis: 'its first number is the Dot size VEGAS Pro 18 reports; type 0, which all 21 records of THE EPICNESS OF FLIPPY hold, is what VEGAS reports as Monochrome',
    read: (d, note) => {
      const size = f64(d, 0);
      const type = u32(d, 8);
      if (d.byteLength !== 16 || !within(size, 0, 1)) return null;
      if (type !== 0) note('newsprint-type', `Newsprint of a stored type SandBox cannot name yet (${type}): shown as Monochrome`, 'partial');
      return { dotSize: clamp(size, 0, 1), type: 'monochrome' };
    },
  },
};

export const legacyKind = (plugin: string): LegacyKind | null => LEGACY_FX[plugin.toUpperCase()]?.kind ?? null;

/**
 * A legacy effect as SandBox's: its settings (or, with keyframes, theirs), a channel for every
 * parameter that differs between keyframes, its bypass. Null when the record does not fit its layout.
 */
export function mapLegacyFx(fx: NativeFx, notes: MapNote[]): Effect | null {
  const layout = LEGACY_FX[fx.plugin.toUpperCase()];
  if (!layout) return null;
  const said = new Set<string>();
  const note = (code: string, title: string, status: MapNote['status'] = 'inferred') => { if (!said.has(code)) { said.add(code); notes.push({ code, status, title, native: fx.plugin }); } };
  const read = (b: Uint8Array | undefined) => (b?.length ? layout.read(new DataView(b.buffer, b.byteOffset, b.byteLength), note) : null);
  const keys: { time: number; interp: Interp; value: Params }[] = [];
  let bad = 0;
  for (const k of [...fx.nativeKeys].sort((a, b) => a.time - b.time)) {
    if (keys.length && keys[keys.length - 1].time === k.time) continue;
    const value = read(k.data);
    if (!value) { bad++; continue; }
    const { interp, known } = curveInterp(k.curve);
    if (!known) note('fx-curve-unknown', `An effect keyframe with a curve number SandBox does not know (${k.curve}) is linear`, 'partial');
    keys.push({ time: k.time, interp, value });
  }
  // Keys that cannot be read must not be replaced by the ordinary settings: those are not what plays.
  if (bad && !keys.length) return null;
  if (bad) note('fx-keys-unread', 'Some keyframes of a legacy effect did not fit its layout and were left out', 'partial');
  // With keyframes the first one's settings play, whatever the ordinary ones say (`Deform Research`, event 20).
  const first = keys[0]?.value ?? read(fx.data);
  if (!first) return null;
  const e = createEffect(layout.kind, first as never);
  e.bypass = fx.bypass;
  if (keys.length > 1) {
    const anim: Channels = {};
    for (const def of EFFECT_INFO[layout.kind].params) {
      if (def.type === 'text' || def.type === 'curve' || def.fixed) continue;
      const base = EFFECT_INFO[layout.kind].defaults[def.id];
      const values: ParamValue[] = keys.map((k) => k.value[def.id] ?? base);
      if (new Set(values.map((v) => JSON.stringify(v))).size < 2) continue;
      // Switches and choices change exactly at a keyframe; numbers and colors go over by its curve.
      anim[def.id] = keys.map((k, i) => ({ time: k.time, interp: k.interp, value: values[i] }));
    }
    // Within the controls' ranges, as a saved project is read back (one record holds 2π rounded up).
    const kept = Object.keys(anim).length ? sanitizeChannels(layout.kind, anim) : undefined;
    if (kept) e.anim = kept;
  }
  return e;
}
