/**
 * Compositor plug-ins of native projects (0.2.7): VEGAS's legacy Displacement Map, stored among a
 * track's effects after its Composite point, as the track's custom compositor (`compositors.ts`).
 *
 * The record (48 bytes): two f64, the horizontal and the vertical scale, then eight i32 switches.
 * The scales are established by CoolVEGReplace's four keyframes, whose second scale goes from 0 to
 * 1 where VEGAS's render starts to repeat the picture down as well as across. Of the switches one
 * combination is known, the one that record has (0, 2, 1, 0, 1, 1, 1, 0): against the render it
 * draws the track's picture (not what is below) with what is below as the map, wrapped round at
 * the frame's edges, moved across by the map's red the other way round and down by its blue. The
 * tiles' seams, at 422 and 851 of 1280 pixels and 241 and 482 of 720, settle both directions: 8-bit
 * steps make the two ways differ by 3 pixels. Which number is which switch is not settled by one
 * sample, so a record with other switches is not read.
 */
import { COMPOSITOR_INFO, sanitizeCompositorParams, type CompositorKind } from '../compositors.ts';
import type { Channels, Params } from '../params.ts';
import { curveInterp } from './curves.ts';
import type { MapNote, NativeFx } from './nativeFx.ts';

const KNOWN: { switches: readonly number[]; params: Params }[] = [
  { switches: [0, 2, 1, 0, 1, 1, 1, 0], params: { edge: 'wrap', xChannel: 'red', xInvert: true, yChannel: 'blue', yInvert: false, alphaScales: false, flip: true } },
];

/** One record's settings, or null where it does not fit or its switches are not known. */
function displacementOf(b: Uint8Array | undefined): Params | null {
  if (!b || b.length !== 48) return null;
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const scales = [dv.getFloat64(0, true), dv.getFloat64(8, true)];
  if (!scales.every((v) => v >= 0 && v <= 1)) return null;
  const switches = Array.from({ length: 8 }, (_, i) => dv.getInt32(16 + 4 * i, true));
  const known = KNOWN.find((k) => k.switches.every((v, i) => v === switches[i]));
  return known ? { ...known.params, scaleH: scales[0], scaleV: scales[1] } : null;
}

/** A native compositor as SandBox's, or null when its settings cannot be read. */
export function mapCompositor(kind: CompositorKind, fx: NativeFx, notes: MapNote[]): { kind: CompositorKind; params: Params; anim?: Channels } | null {
  if (kind !== 'displacement-map') return null;
  const keys = [...fx.nativeKeys].sort((a, b) => a.time - b.time).filter((k, i, all) => !i || k.time !== all[i - 1].time);
  const states = keys.map((k) => displacementOf(k.data));
  if (states.some((s) => !s)) return null;
  // Keyframes are what plays; the ordinary settings beside them are the last edit.
  const first = states[0] ?? displacementOf(fx.data);
  if (!first) return null;
  const params = sanitizeCompositorParams(kind, { ...COMPOSITOR_INFO[kind].defaults, ...first });
  const anim: Channels = {};
  if (keys.length > 1) for (const id of ['scaleH', 'scaleV']) {
    if (new Set(states.map((s) => s![id])).size > 1) anim[id] = keys.map((k, i) => ({ time: k.time, interp: curveInterp(k.curve).interp, value: states[i]![id] }));
  }
  notes.push({ code: 'compositor-displacement', status: 'implemented', title: 'Displacement Map after the track\'s Composite point: the track\'s picture moved by what is below it, scales and keyframes as stored, the switches as the owner\'s VEGAS render of CoolVEGReplace shows them' });
  return { kind, params, ...(Object.keys(anim).length ? { anim } : {}) };
}
