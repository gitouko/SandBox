/**
 * Native records of the audio plug-ins SandBox has since 0.2.6: which class is which effect, and
 * where its settings lie. The layouts are BananaV's (GPL-3.0-or-later,
 * `crates/timeline/src/veg/audio.rs`; see THIRD_PARTY_NOTICES.md). None of the projects SandBox
 * was tested on holds one, so every effect read here is reported as inferred.
 *
 * - DirectX plug-ins: after a GUID, a record of numbers; each setting by its place in VEGAS's order
 *   (`ORDER_026`) is the number at a byte divided by a scale. Paragraphic EQ's widths are read from
 *   consecutive words, as its gains and centers are (BananaV reads three of them from one word).
 * - The studio set: a program of values from 0 to 1, big-endian, each bent so that its middle lands
 *   at a given part of the control's range.
 */

import { AUDIO_INFO_026, ORDER_026, valuesOf, type AudioKind026 } from '../audioFx026Info.ts';
import type { Params } from '../params.ts';
import { NOTES } from '../tempo.ts';

/** The byte of a setting, its scale, its number's type where it is not a whole one (float, double), and what is added. */
type Field = readonly [at: number, div: number, type?: 'i' | 'f' | 'd', add?: number];
const DIRECTX: Readonly<Record<string, { kind: AudioKind026; bypass?: number; fields?: readonly Field[] }>> = {
  '0000000C-0F56-11D2-9887-00A0C969725B': { kind: 'express-audio-restoration', fields: [[0, 1], [4, 10], [8, 1], [12, 1], [16, 1], [20, 10]] },
  '260DF3E1-AC77-11D2-9E93-00C04F68BE44': { kind: 'dither', fields: [[0, 1], [4, 1], [8, 1]] },
  '00000005-0F56-11D2-9887-00A0C969725B': { kind: 'express-amplitude-modulation', fields: [[20, 10], [16, 1000], [32, 1000]] },
  '00000008-0F56-11D2-9887-00A0C969725B': { kind: 'express-dynamics', fields: [[0, 10], [4, 10], [8, 10], [12, 10], [16, 1]] },
  '00000003-0F56-11D2-9887-00A0C969725B': { kind: 'express-eq', fields: [[8, 10], [4, 10], [12, 10], [0, 1000]] },
  '00000009-0F56-11D2-9887-00A0C969725B': { kind: 'express-graphic-eq', fields: [[4, 10], [8, 10], [12, 10], [16, 10], [20, 10], [24, 10], [28, 10], [32, 10], [36, 10], [40, 10], [44, 10], [0, 1]] },
  '0000000A-0F56-11D2-9887-00A0C969725B': { kind: 'express-noise-gate', fields: [[8, 10], [0, 1], [4, 1]] },
  '00000006-0F56-11D2-9887-00A0C969725B': { kind: 'express-reverb', fields: [[12, 1], [20, 90, 'i', -0.1111111], [24, 200], [44, 1000]] },
  '00000007-0F56-11D2-9887-00A0C969725B': { kind: 'express-stutter', fields: [[0, 100], [4, 100], [8, 1], [12, 1000]] },
  '0000000B-0F56-11D2-9887-00A0C969725B': { kind: 'express-time-stretch', fields: [[8, 1], [0, 100, 'd']] },
  'F09F6980-7845-11D0-AEBC-00A0C9053912': { kind: 'flange-wah-wah', bypass: 28, fields: [[0, 1], [4, 10], [8, 10], [12, 1000], [16, 100], [20, 1], [24, 100], [40, 1], [36, 1000], [32, 1]] },
  'F3B8E880-B4E0-11D0-AEBC-00A0C9053912': { kind: 'graphic-dynamics', bypass: 160 },
  '8B7226EE-4584-11D1-B4CB-00A0C9270A10': { kind: 'graphic-eq' },
  '026D0AA0-9BB9-11D0-AEBC-00A0C9053912': { kind: 'multi-band-dynamics', bypass: 208, fields: [[0, 10], [132, 1], [136, 1], [192, 1], [20, 1], [116, 1], [100, 10], [4, 10], [36, 10], [84, 10], [52, 10], [68, 10], [140, 1], [196, 1], [24, 1], [120, 1], [104, 10], [8, 10], [40, 10], [88, 10], [56, 10], [72, 10], [144, 1], [200, 1], [28, 1], [124, 1], [108, 10], [12, 10], [44, 10], [92, 10], [60, 10], [76, 10], [148, 1], [204, 1], [32, 1], [128, 1], [112, 10], [16, 10], [48, 10], [96, 10], [64, 10], [80, 10]] },
  '7298A3E0-78EE-11D0-AEBC-00A0C9053912': { kind: 'multi-tap-delay', fields: [[112, 10], [104, 10], [100, 10], [128, 10], [124, 100], [108, 100], [116, 1], [120, 1], [96, 1], [32, 100], [0, 1], [64, -100], [36, 100], [4, 1], [68, -100], [40, 100], [8, 1], [72, -100], [44, 100], [12, 1], [76, -100], [48, 100], [16, 1], [80, -100], [52, 100], [20, 1], [84, -100], [56, 100], [24, 1], [88, -100], [60, 100], [28, 1], [92, -100]] },
  'B97C0F23-196D-11D1-B99B-00A0C9053912': { kind: 'noise-gate', fields: [[8, 10], [0, 1], [4, 1]] },
  'D616F3E0-D622-11CE-AAC5-0020AF0B99A3': { kind: 'paragraphic-eq', fields: [[0, 10], [4, 10], [8, 10], [24, 10], [40, 1], [12, 10], [28, 10], [44, 1], [16, 10], [32, 10], [48, 1], [20, 10], [36, 10], [52, 1], [56, 1], [64, 1], [72, 10], [60, 1], [68, 1], [76, 10]] },
  'A6A78627-D619-48BF-AD26-0C6B44B5C7D8': { kind: 'resonant-filter', fields: [[0, 1, 'f'], [4, 100, 'f'], [20, 100, 'f'], [8, 1, 'f'], [12, 1, 'f']] },
  'B97C0F22-196D-11D1-B99B-00A0C9053912': { kind: 'time-stretch', fields: [[8, 1], [0, 100, 'd']] },
  '8010C341-6D4C-4390-B828-E4D246C3DDB2': { kind: 'wave-hammer', fields: [[0, 1], [8, 10], [16, 10], [12, 10], [40, 1], [32, 1], [28, 1], [44, 1], [20, 10], [24, 10], [36, 1], [4, 1], [48, 10], [52, 10], [60, 1], [56, 10], [88, 1], [92, 1], [96, 1], [100, 1], [104, 1], [108, 1], [112, 1], [116, 1], [120, 1], [124, 1], [128, 1], [132, 1]] },
};
/** The place of a setting, of its value in the program, and where in its range the value's middle falls. */
const STUDIO: Readonly<Record<string, { kind: AudioKind026; values: readonly (readonly [number, number, number])[] }>> = {
  '4D583231-8A7A-478E-024A-0007E95D36FA': { kind: 'chorus-flanger', values: [[0, 1, 0.5], [1, 3, 0.5], [2, 4, 0.5], [3, 5, 0.125], [4, 6, 0.25], [5, 7, 0.25], [6, 8, 0.5], [7, 20, 0.125], [8, 9, 0.5]] },
  '4D583237-3C15-7005-024A-0007E95D36FA': { kind: 'studio-compressor', values: [[0, 3, 0.5], [1, 4, 0.5], [2, 6, 0.5], [3, 7, 0.25], [4, 8, 0.03065], [5, 9, 0.066], [6, 20, 0.25], [7, 21, 0.5], [8, 11, 0.5], [9, 22, 0.5], [10, 15, 0.5], [11, 5, 0.1], [12, 10, 0.5]] },
  '4D583238-1767-B5FF-024A-0007E95D36FA': { kind: 'deesser', values: [[0, 3, 0.5], [1, 4, 0.5], [2, 5, 0.5], [3, 6, 0.5], [4, 20, 0.1], [5, 10, 0.5]] },
  '4D583239-72C1-E1B5-024A-0007E95D36FA': { kind: 'studio-gate', values: [[0, 3, 0.5], [1, 4, 0.5], [2, 6, 0.7333], [3, 7, 0.1333], [4, 8, 0.0995], [5, 9, 0.0965], [6, 17, 0.5], [7, 11, 0.5], [8, 20, 0.1], [9, 15, 0.5], [10, 5, 0.1], [11, 10, 0.5], [12, 21, 0.1]] },
  '4D583241-CEE4-D900-024A-0007E95D36FA': { kind: 'studio-limiter', values: [[0, 3, 0.5], [1, 4, 0.875], [2, 5, 0.6], [3, 6, 0.049], [4, 7, 0.5], [5, 20, 0.1], [6, 21, 0.5], [7, 22, 0.5], [8, 23, 0.5], [9, 24, 0.5], [10, 25, 0.2], [11, 26, 0.5]] },
  '4D583232-8725-70EB-024A-0007E95D36FA': { kind: 'phaser', values: [[0, 1, 0.5], [1, 3, 0.5], [2, 4, 0.5], [3, 5, 0.5], [4, 6, 0.5], [5, 7, 0.25], [6, 8, 0.5], [7, 20, 0.2], [8, 9, 0.5]] },
  '4D583233-BDF1-E94D-024A-0007E95D36FA': { kind: 'studio-reverb', values: [[0, 1, 0.5], [1, 3, 0.5], [2, 4, 0.5], [3, 5, 0.5], [4, 6, 0.5], [5, 7, 0.25], [6, 8, 0.5], [7, 20, 0.15], [8, 21, 0.5], [9, 22, 0.25], [10, 9, 0.5]] },
  '4D583234-D195-D4C0-024A-0007E95D36FA': { kind: 'stereo-delay', values: [[0, 1, 0.5], [1, 3, 0.5], [2, 4, 0.5], [3, 5, 0.04545], [4, 6, 0.04545], [5, 10, 0.5], [8, 8, 0.5], [9, 7, 0.5], [10, 20, 0.2], [11, 9, 0.5], [12, 22, 0.5], [13, 23, 0.5], [14, 24, 0.25], [15, 21, 0.3333]] },
  '4D583332-97F3-37C3-024A-0007E95D36FA': { kind: 'tremolo-pan', values: [[0, 3, 0.5], [1, 4, 0.5], [2, 5, 0.00214], [3, 6, 0.5], [4, 7, 0.25], [5, 8, 0.25]] },
  '4D583242-9D12-E479-024A-0007E95D36FA': { kind: 'tube-stage', values: [[0, 3, 0.5], [1, 4, 0.5], [2, 5, 0.5], [3, 6, 0.5], [4, 7, 0.5], [5, 10, 0.5], [6, 15, 0.5], [7, 16, 0.5]] },
  '4D583330-F3CB-88E9-024A-0007E95D36FA': { kind: 'vocal-strip', values: [[0, 3, 0.5], [1, 4, 0.5], [2, 5, 0.1667], [3, 6, 0.7333], [4, 7, 0.5], [5, 8, 0.5], [6, 9, 0.5], [7, 20, 0.5], [8, 22, 0.25], [9, 23, 0.25], [10, 21, 0.5]] },
};

export const audioKind026 = (plugin: string): AudioKind026 | null => (DIRECTX[plugin.toUpperCase()] ?? STUDIO[plugin.toUpperCase()])?.kind ?? null;

export interface NativeAudio026 { kind: AudioKind026; params: Params; bypass: boolean; /** A tempo sync was on. */ synced: boolean }

/** A plug-in's settings (as its chain keeps them, the format's GUID or the program's mark first); null where they do not fit. */
export function readAudio026(plugin: string, settings: Uint8Array): NativeAudio026 | null {
  const g = plugin.toUpperCase();
  const dx = DIRECTX[g];
  if (dx) return settings.length > 20 ? directx(dx, settings.subarray(16)) : null;
  return STUDIO[g] ? studio(STUDIO[g], settings) : null;
}

function directx(p: (typeof DIRECTX)[string], rec: Uint8Array): NativeAudio026 | null {
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  const r = (k: number): number => (4 * k + 4 <= rec.length ? dv.getInt32(4 * k, true) : NaN);
  let values: number[];
  if (p.kind === 'graphic-dynamics') {
    // Output gain, attack, release (tenths), auto gain, sync, then 16 points (tenths of dB) and how many of them are used.
    const n = points(r(37), 16);
    if (!n) return null;
    values = [n, ...Array.from({ length: 2 * n }, (_, i) => r(5 + i) / 10), r(1) / 10, r(2) / 10, r(0) / 10, r(3), r(4)];
  } else if (p.kind === 'graphic-eq') {
    const n = points(r(149), 32);
    if (!n) return null;
    values = [n, ...Array.from({ length: n }, (_, i) => [eqHz(r(21 + 2 * i)), eqDb(r(22 + 2 * i))]).flat(), r(150) / 10, r(0)];
  } else {
    values = p.fields!.map(([at, div, type, add = 0]) => {
      const size = type === 'd' ? 8 : 4;
      if (at + size > rec.length) return NaN;
      return (type === 'd' ? dv.getFloat64(at, true) : type === 'f' ? dv.getFloat32(at, true) : dv.getInt32(at, true)) / div + add;
    });
  }
  if (values.some((v) => !Number.isFinite(v))) return null;
  const params = valuesOf(p.kind, values);
  return { kind: p.kind, params, bypass: p.bypass !== undefined && (r(p.bypass / 4) || 0) > 0, synced: params.sync === true && 'note' in AUDIO_INFO_026[p.kind].defaults };
}
const points = (n: number, most: number): number => (Number.isInteger(n) && n >= 2 && n <= most ? n : 0);
/** The Graphic EQ's graph: 0 to 10000 along octaves from about 17.84 Hz to 22.3 kHz, … */
const eqHz = (v: number): number => Math.min(20000, Math.max(20, 17.84 * 1250 ** (v / 10000)));
/** … and its levels: 0 is 0 dB, 202 about +6 dB, −500 silence. */
const eqDb = (v: number): number => { const a = v / 500 + 1; return a <= 0 ? -60 : Math.max(-60, (20 * Math.log10(a)) / 0.49); };

function studio(s: (typeof STUDIO)[string], program: Uint8Array): NativeAudio026 | null {
  const dv = new DataView(program.buffer, program.byteOffset, program.byteLength);
  const text = (at: number) => String.fromCharCode(...program.subarray(at, at + 4));
  if (program.length < 60 || text(0) !== 'CcnK' || text(8) !== 'FxCk') return null;
  const count = dv.getUint32(24);
  const value = (k: number): number => (k < count && 60 + 4 * k <= program.length ? dv.getFloat32(56 + 4 * k) : NaN);
  const defs = AUDIO_INFO_026[s.kind].params;
  const order = ORDER_026[s.kind];
  const values: number[] = order.map(() => NaN);
  for (const [i, place, middle] of s.values) {
    const v = value(place);
    if (!Number.isFinite(v) || v < -1e-3 || v > 1 + 1e-3) return null;
    const below = (1 - 1 / middle) * (v - 1) + v;
    const share = Math.abs(below) < 1e-9 ? 0 : v / below;
    const d = defs.find((x) => x.id === order[i])!;
    // Tube Stage's drive goes down as far as up in the plug-in; its stages count from 1.
    const [min, max] = s.kind === 'tube-stage' && d.id === 'drive' ? [-24, 24] : d.type === 'number' ? [d.min!, d.max!] : d.type === 'choice' ? (d.id === 'stages' && s.kind === 'tube-stage' ? [1, 2] : [0, d.options.length - 1]) : [0, 1];
    values[i] = min + (max - min) * share;
    if (s.kind === 'tube-stage' && d.id === 'drive') values[i] = Math.max(0, values[i]);
  }
  const params = valuesOf(s.kind, values);
  if (s.kind === 'stereo-delay') {
    // Its program keeps times, not notes: the nearest note at 120 beats a minute, the plug-in's own tempo.
    for (const side of ['left', 'right']) params[`${side}Note`] = NOTES.slice(0, 18).reduce((a, b) => (Math.abs(b.quarters * 500 - Number(params[side])) < Math.abs(a.quarters * 500 - Number(params[side])) ? b : a)).id;
  }
  const on = value(0);
  return { kind: s.kind, params, bypass: Number.isFinite(on) && on < 0.5, synced: params.sync === true };
}
