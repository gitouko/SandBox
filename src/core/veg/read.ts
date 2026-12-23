/**
 * Reads a `.veg` file into the intermediate VEGAS document (`document.ts`).
 *
 * Structures start with their own size, and VEGAS releases grew them over
 * time (an event header is 0x58 bytes in VEGAS 8 and 0x60 in Pro 11/12; the
 * audio event record 0x18 and 0x28). Fields are read at the offsets the
 * corpus established for each size; where a size changes the layout (not
 * just its tail) the reader chooses by size, never by guessing. A record
 * that does not fit its layout becomes an issue in the document and the rest
 * of the project is still read. See `docs/veg-format.md` for every record,
 * its evidence and its unknown parts.
 */

import { Block, VegFormatError, VegRangeError, kid, kids, listOf, lists, readChunks, type VegChunk } from './riff.ts';
import type { VegAudioFx, VegDocument, VegEffect, VegEnvelope, VegEvent, VegGenerator, VegIssue, VegMaster, VegMedia, VegMotion, VegMotionKey, VegPanCrop, VegParamKey, VegSettings, VegSubclip, VegTake, VegTrack, VegValue } from './document.ts';
import type { NativeMask, NativeMaskAnchor, NativeMaskKey, NativeMaskPath } from '../model.ts';

export const PROJECT_TYPE = '46C429EF-904A-11D2-8722-00C04F8EDB8A';

// Chunks as the file names them.
const G = {
  header: 'B28F2D5A-230F-11D2-86AF-00C04F8EDB8A',
  mediaList: 'B28F2D5B-230F-11D2-86AF-00C04F8EDB8A',
  media: 'B28F2D5D-230F-11D2-86AF-00C04F8EDB8A',
  groups: 'B8E73E18-7F4C-456B-93CD-6866B95E5F2B',
  group: 'E901E132-C677-4604-AC9D-DB0B87B4EEBD',
  tracks: '4D6C0747-2316-11D2-86B0-00C04F8EDB8A',
  track: '4D6C0748-2316-11D2-86B0-00C04F8EDB8A',
  trackHeader: '4D6C0749-2316-11D2-86B0-00C04F8EDB8A',
  event: '4D6C074A-2316-11D2-86B0-00C04F8EDB8A',
  eventHeader: '168D206A-2321-11D2-86B0-00C04F8EDB8A',
  take: '168D206D-2321-11D2-86B0-00C04F8EDB8A',
  eventEnvelopes: '84701B5A-6863-11D2-86FD-00C04F8EDB8A',
  // A video event's own, and those of its fade-out (as BananaV reads them; no project here has either).
  videoEnvelopes: '3277F926-B5D3-40A1-8203-0EE5FA443F4A', exitEnvelopes: 'EF72046C-3A19-40E8-B7E1-56BA79A825ED',
  envelope: '84701B5C-6863-11D2-86FD-00C04F8EDB8A',
  trackEnvelopes: '84701B5D-6863-11D2-86FD-00C04F8EDB8A',
  audioEvent: 'D54AD82A-EFA7-4C24-8C0C-316427A5F209',
  videoEventList: 'FC2B3BCE-7985-11D2-8711-00C04F8EDB8A',
  videoEvent: 'FC2B3BCF-7985-11D2-8711-00C04F8EDB8A',
  eventFx: '1AF0E4E4-6E7F-11D2-8705-00C04F8EDB8A',
  trackFx: '1AF0E4E5-6E7F-11D2-8705-00C04F8EDB8A',
  trackFx2: '20E4E6B9-4EEE-4D5A-9EDF-2E7AAC9672F4',
  effect: '1AF0E4E6-6E7F-11D2-8705-00C04F8EDB8A',
  outputFx: '6697A914-7B18-11D2-8713-00C04F8EDB8A',
  panCrop: '884BACFF-74EB-456C-88F3-739E8390BD07',
  audioTrackList: '69D46C26-7F0B-11D2-8717-00C04F8EDB8A',
  audioTrack: '69D46C27-7F0B-11D2-8717-00C04F8EDB8A',
  videoTrackList: '69D46C28-7F0B-11D2-8717-00C04F8EDB8A',
  videoTrack: '69D46C29-7F0B-11D2-8717-00C04F8EDB8A',
  audioTrackFx: 'F79298F4-5695-4B17-9DDB-19A0912D39F3',
  // The same chain as VEGAS 5 writes it: a list with one item per plug-in.
  audioTrackFxItems: '69D46C24-7F0B-11D2-8717-00C04F8EDB8A',
  audioTrackFxItem: '69D46C25-7F0B-11D2-8717-00C04F8EDB8A',
  audioEventFx: 'B66A95CE-5946-48AB-A4F4-F88C95ACDC1D',
  trackMotion: 'D24DF987-1842-4A39-B079-9E4379485A38',
  parentMotion: 'B12F5229-C44C-413E-84BD-A6EFF5746218',
  motion: 'CD6915D8-117A-45D6-8CCD-BE37A6C3BC9D',
  markers: '90020EF4-392D-11D2-86C7-00C04F8EDB8A',
  marker: 'ABF76256-392D-11D2-86C7-00C04F8EDB8A',
  buses: '220D2BE4-7FD3-11D2-8718-00C04F8EDB8A',
  bus: '72B8749D-14AB-4588-94A9-39343AEEF7CC',
  ofxHost: 'A2FC1A41-01F6-460E-AE5A-2BE4AF57B92E',
} as const;

/** Read limits for counts the file states (all far above anything VEGAS writes). */
const MAX = { params: 4096, keys: 1 << 16, chain: 256, envelopePoints: 1 << 20, groupIds: 1 << 20, transitions: 16 };

class Reader {
  readonly b: Uint8Array;
  readonly issues: VegIssue[] = [];
  constructor(b: Uint8Array) { this.b = b; }

  block(c: VegChunk): Block { return Block.of(this.b, c); }

  /** Runs `fn`, turning a structure that does not fit into an issue (and `fallback`). */
  guard<T>(where: string, fallback: T, fn: () => T): T {
    try {
      return fn();
    } catch (e) {
      if (!(e instanceof VegRangeError)) throw e;
      this.issues.push({ where, message: e.message });
      return fallback;
    }
  }
}

function settingsOf(r: Reader, h: Block): VegSettings {
  const cb = h.u32(0);
  // Four texts follow the structure: the project's path, two folders, and one more (usually empty).
  let at = cb;
  for (const o of [0x3c, 0x40, 0x44, 0x6c]) at += h.u32(o);
  const s: VegSettings = {
    width: 0, height: 0, fps: h.f64(0x10), pixelAspect: 1, pixelFormat: 0, sampleRate: h.u32(0x0c), timecode: h.u32(0x08),
    bpm: h.f64(0x18), beatNote: h.u16(0x28), beatsPerMeasure: h.u16(0x2a), videoItemSize: 0,
  };
  // The first of the video settings items is the project's (later ones are other settings of the same shape).
  r.guard('project video settings', undefined, () => {
    if (h.u32(0x38) < 1) return;
    const size = h.u32(at);
    s.videoItemSize = size;
    if (size < 0x48) return;
    const item = h.sub(at, Math.min(size, h.length - at));
    s.width = item.u32(0x04);
    s.height = item.u32(0x08);
    s.pixelFormat = item.u32(0x0c);
    const fps = item.f64(0x38);
    // The header's rate and the item's agree in every file seen; the item's is used when present.
    if (Number.isFinite(fps) && fps > 0) s.fps = fps;
    const par = item.f64(0x40);
    if (Number.isFinite(par) && par > 0) s.pixelAspect = par;
  });
  return s;
}

const SUBCLIP = /^META:\\SubClip\\\{(.*)\}\s*\((\d+)\)((?:\[[^\]]*\])*)$/i;

function subclipOf(path: string): VegSubclip | undefined {
  const m = SUBCLIP.exec(path);
  if (!m) return undefined;
  const fields = [...m[3].matchAll(/\[([^\]]*)\]/g)].map((x) => x[1]);
  const int = (s: string | undefined) => (s !== undefined && /^-?\d+$/.test(s) ? BigInt(s) : 0n);
  // Observed: [start][length][reverse] in 100 ns (one reversed subclip in the corpus).
  return { path: m[1], start: int(fields[0]), length: int(fields[1]), reverse: fields[2] === '1', fields };
}

function mediaOf(r: Reader, c: VegChunk, index: number): VegMedia | null {
  return r.guard(`media ${index + 1}`, null, () => {
    const b = r.block(c);
    const cb = b.u32(0);
    const path = b.utf16(cb, b.u32(0x24));
    const generated = /^META:\\/i.test(path);
    const m: VegMedia = { id: b.u32(0x3c), path, generated, structSize: cb };
    if (generated) {
      m.subclip = subclipOf(path);
      // A generated media's generator follows the four texts.
      let at = cb;
      for (const o of [0x24, 0x28, 0x2c, 0x40]) at += b.u32(o);
      if (!m.subclip) m.generator = r.guard(`generator of media ${m.id}`, undefined, () => generatorOf(r, b, at));
    }
    return m;
  });
}

function generatorOf(r: Reader, b: Block, at: number): VegGenerator | undefined {
  if (!b.has(at, 4) || b.u32(at) !== 0x224) return undefined;
  const g: VegGenerator = { name: b.utf16(at + 0x1c, 0x208), duration: b.i64(at + 0x08), width: 0, height: 0 };
  const s = at + 0x224;
  if (!b.has(s, 4) || b.u32(s) !== 0xb0) return g;
  g.width = b.i32(s + 0x0c);
  g.height = b.i32(s + 0x10);
  if (b.u32(s + 0xb0) > 0) {
    const fx = effectAt(r, b, s + 0xb4, 'generator');
    if (fx) g.effect = fx.fx;
  }
  return g;
}

/**
 * An effect record at `at`: the OFX host layout (0x30 and up), the native
 * layout (0x38: class, settings size, key count, instance, flags, preset
 * name) or VEGAS 8's native layout (0x34: the same fields without the
 * preset name). Returns where it ends.
 */
function effectAt(r: Reader, b: Block, at: number, where: string): { fx: VegEffect; end: number } | null {
  const cb = b.u32(at);
  if (cb === 0x38 || cb === 0x34) {
    const size = b.u32(at + 0x14);
    const nkeys = b.u32(at + 0x18);
    const nameBytes = cb === 0x38 ? b.u32(at + 0x34) : 0;
    const fx: VegEffect = {
      layout: cb === 0x38 ? 'native' : 'native-legacy', structSize: cb, plugin: b.guid(at + 4),
      preset: cb === 0x38 ? b.utf16(at + 0x38, nameBytes) : '',
      bypass: false, beforePanCrop: false, context: 0, params: [], keys: [], nativeKeys: [], exact: false,
      raw: { flags: b.u32(at + 0x2c), field30: b.u32(at + 0x30), instance: b.u32(at + 0x20) },
    };
    let end = at + cb + nameBytes;
    fx.data = b.bytes(end, size);
    end += size;
    for (let k = 0; k < Math.min(nkeys, MAX.keys); k++) {
      if (!b.has(end, 0x1c) || b.u32(end) !== 0x1c) break;
      const bytes = b.u32(end + 0x18);
      fx.nativeKeys.push({ time: b.i64(end + 4), curve: b.u32(end + 0x0c), data: b.bytes(end + 0x1c, bytes) });
      end += 0x1c + bytes;
    }
    fx.exact = fx.nativeKeys.length === nkeys;
    // The flags word's bit 0 is bypass in the OFX layout; for native records it is unverified, so it is only recorded.
    return { fx, end };
  }
  if (cb >= 0x30 && cb <= 0x100 && b.guid(at + 4) === G.ofxHost) {
    const len0 = b.u32(at + 0x28);
    const len1 = b.u32(at + 0x2c);
    const id = b.utf16(at + cb, len0);
    const preset = b.utf16(at + cb + len0, len1);
    const flags = b.u32(at + 0x20);
    const plugin = id.replace(/^\{/, '').replace(/\}$/, '').replace(/^[^:]*:/, '');
    const fx: VegEffect = {
      layout: 'ofx', structSize: cb, plugin, preset, bypass: (flags & 1) !== 0, beforePanCrop: (flags & 0x80) !== 0,
      context: b.u32(at + 0x14), params: [], keys: [], nativeKeys: [], exact: false, raw: { flags },
    };
    let end = at + cb + len0 + len1;
    if (b.has(end, 8)) {
      const bytes = b.u32(end);
      const n = b.u32(end + 4);
      const stop = end + 8 + bytes;
      const got = paramsAt(b, end + 8, Math.min(n, MAX.params), stop);
      fx.params = got.params;
      fx.keys = got.keys;
      if (got.unread.length) fx.unread = got.unread;
      fx.exact = got.read === n && got.end === stop;
      end = Math.min(stop, b.length);
    }
    return { fx, end };
  }
  r.issues.push({ where, message: `An effect record of an unknown layout (size field 0x${cb.toString(16)}) was kept as unreadable.` });
  return null;
}

/** OFX parameter value layouts: the value's bytes, a keyframe's bytes, how many numbers carry Bézier handles. */
const PARAM_SHAPES: [number, number, number][] = [[4, 16, 0], [8, 52, 1], [16, 92, 2], [24, 132, 3], [24, 36, 0], [32, 44, 0]];

function paramsAt(b: Block, at: number, n: number, stop: number): { params: [string, VegValue][]; keys: [string, VegParamKey[]][]; unread: [string, Uint8Array][]; read: number; end: number } {
  const params: [string, VegValue][] = [];
  const keys: [string, VegParamKey[]][] = [];
  const unread: [string, Uint8Array][] = [];
  let read = 0;
  for (; read < n; read++) {
    if (!b.has(at, 8) || at >= stop) break;
    const size = b.u32(at);
    const len = b.u32(at + 4);
    const valueAt = at + 8 + len;
    if (len === 0 || len % 2 || len > 512 || !b.has(valueAt, size) || valueAt + size > stop) break;
    const name = b.utf16(at + 8, len);
    if (!/^[\x20-\x7e]+$/.test(name)) break;
    const { value, keys: k } = paramBody(b, valueAt, size);
    if (k.length) keys.push([name, k]);
    if (value) params.push([name, value]);
    else if (!k.length) unread.push([name, b.bytes(valueAt, size)]);
    at = valueAt + size;
  }
  return { params, keys, unread, read, end: at };
}

function numbersAt(b: Block, at: number, bytes: number): number[] {
  if (bytes === 4) return [b.i32(at)];
  const out: number[] = [];
  for (let k = 0; k < bytes / 8; k++) out.push(b.f64(at + 8 * k));
  return out;
}

/**
 * A text parameter with keyframes (0.2.6): the ordinary text, the count of keys, then per key its
 * frame (f64), its interpolation (i32) and its text, each text as its byte count and its bytes
 * with the terminator: the order every other OFX value has. Confirmed by both such records seen,
 * the animated Color Curves of CoolVEGReplace.veg (three keys of different lengths) and THE
 * EPICNESS OF FLIPPY, which it uses up exactly; anything it does not use up is kept as stored
 * (`VegEffect.unread`).
 */
function keyedText(b: Block, at: number, size: number): { value: VegValue; keys: VegParamKey[] } | null {
  const end = at + size;
  const textAt = (p: number): { text: string; next: number } | null => {
    if (p + 4 > end) return null;
    const len = b.u32(p);
    if (len < 2 || len % 2 || p + 4 + len > end || b.u16(p + 4 + len - 2) !== 0) return null;
    return { text: b.utf16(p + 4, len), next: p + 4 + len };
  };
  const first = textAt(at);
  if (!first || first.next + 4 > end) return null;
  const n = b.u32(first.next);
  if (n < 1 || n > MAX.keys || first.next + 4 + n * 18 > end) return null;
  const keys: VegParamKey[] = [];
  let p = first.next + 4;
  for (let k = 0; k < n; k++) {
    if (p + 12 > end) return null;
    const frame = b.f64(p);
    const t = textAt(p + 12);
    if (!t || !Number.isFinite(frame) || (k && frame <= keys[k - 1].frame)) return null;
    keys.push({ frame, interpolation: b.i32(p + 8), value: [], text: t.text });
    p = t.next;
  }
  return p === end ? { value: { kind: 'text', value: first.text }, keys } : null;
}

export function paramBody(b: Block, at: number, size: number): { value: VegValue | null; keys: VegParamKey[] } {
  if (size < 4) return { value: null, keys: [] };
  // Text: its byte count, the text with its terminator, then a zero count of keys.
  const len = b.u32(at);
  if (len >= 2 && len % 2 === 0 && len + 8 === size && b.u16(at + 4 + len - 2) === 0 && b.u32(at + size - 4) === 0) {
    return { value: { kind: 'text', value: b.utf16(at + 4, len) }, keys: [] };
  }
  const text = keyedText(b, at, size);
  if (text) return text;
  let valueBytes: number | null = null;
  const keys: VegParamKey[] = [];
  for (const [value, key] of PARAM_SHAPES) {
    if (value + 4 > size) continue;
    const n = b.u32(at + value);
    if (n === 0 || value + 4 + n * key !== size) continue;
    valueBytes = value;
    for (let k = 0; k < n; k++) {
      const p = at + value + 4 + k * key;
      keys.push({ frame: b.f64(p), interpolation: b.i32(p + 8), value: numbersAt(b, p + 12, value) });
    }
    break;
  }
  if (valueBytes === null && b.u32(at + size - 4) === 0) valueBytes = size - 4;
  let value: VegValue | null = null;
  if (valueBytes === 4) value = { kind: 'integer', value: b.i32(at) };
  else if (valueBytes === 8) value = { kind: 'number', value: b.f64(at) };
  else if (valueBytes !== null && valueBytes > 8 && valueBytes % 8 === 0) value = { kind: 'numbers', value: numbersAt(b, at, valueBytes) };
  return { value, keys };
}

function effectsOf(r: Reader, list: VegChunk | undefined, where: string): VegEffect[] {
  const out: VegEffect[] = [];
  for (const [i, c] of kids(list, G.effect).entries()) {
    const fx = r.guard(`${where}, effect ${i + 1}`, null, () => {
      const b = r.block(c);
      const got = effectAt(r, b, 0, `${where}, effect ${i + 1}`);
      if (got && got.end < b.length && b.bytes(got.end, b.length - got.end).some((x) => x !== 0)) got.fx.exact = false;
      return got?.fx ?? null;
    });
    if (fx) out.push(fx);
  }
  return out;
}

/**
 * An audio plug-in chain: a header (kind, version, a plug-in class and name,
 * two numbers, a WAVEFORMATEX and its extra bytes, a number), the plug-in
 * count and a number, then per plug-in its class, bypass word, name, its
 * class again, its settings' size (twice) and the settings. Null where it
 * does not fit.
 */
function audioChain(b: Block): VegAudioFx[] | null {
  if (b.length < 0x28) return null;
  const nameBytes = b.u32(0x24);
  if (nameBytes > 1024) return null;
  const format = 0x28 + nameBytes + 8;
  let at = format + 18 + b.u16(format + 16) + 4;
  const count = b.u32(at);
  at += 8;
  const out: VegAudioFx[] = [];
  for (let k = 0; k < Math.min(count, MAX.chain); k++) {
    const plugin = b.guid(at);
    const bypass = b.u32(at + 16) !== 0;
    const len = b.u32(at + 20);
    if (len > 1024) return null;
    const name = b.utf16(at + 24, len);
    const p = at + 24 + len;
    if (b.guid(p) !== plugin) return null;
    const size = b.u32(p + 16);
    out.push({ plugin, name, bypass, settings: b.bytes(p + 24, size) });
    at = p + 24 + size;
  }
  return out;
}

/**
 * One plug-in of the older Audio Track FX list (0.3.4; VEGAS 5, format 0x50000): `0x00` 8, `0x04`
 * the bytes from 0x0C on, `0x0C` the bytes from 0x14 on, `0x14` the plug-in's class, `0x24` its
 * name's length in code units and the name with its terminator, the settings' size twice, the
 * settings (as in the later chain: a format GUID first). Both sizes agree in all 13 items of the
 * project this was read from, and place the end of the settings exactly.
 *
 * The chunk of an item can end up to a few bytes before that: VEGAS wrote 32 bytes of ExpressFX
 * Delay settings into a chunk with room for 30 (chunks are multiples of 8, and its size was not
 * rounded up). What is there is kept as it is, with the count of what is missing; nothing is read
 * from the next chunk and nothing is made up. Throws where the item does not fit its own sizes.
 */
function audioItem(b: Block, at: number): VegAudioFx {
  const bad = (why: string): never => { throw new VegRangeError(why); };
  if (b.u32(0) !== 8) bad(`An audio plug-in item of an unknown layout (0x${b.u32(0).toString(16)}).`);
  const stated = b.u32(0x04) + 0x0c;
  if (b.u32(0x0c) + 0x14 !== stated) bad('The two sizes of an audio plug-in item disagree.');
  const plugin = b.guid(0x14);
  const units = b.u32(0x24);
  if (units > 512) bad('The name of an audio plug-in item is too long.');
  const sizes = 0x28 + units * 2 + 2;
  if (b.u16(sizes - 2) !== 0) bad('The name of an audio plug-in item has no end.');
  const size = b.u32(sizes);
  if (b.u32(sizes + 4) !== size) bad('The two sizes of an audio plug-in\'s settings disagree.');
  const from = sizes + 8;
  if (from + size !== stated) bad('An audio plug-in\'s settings do not fill their item.');
  const missing = Math.max(0, stated - b.length);
  // Rounding a chunk down to a multiple of 8 loses at most 7 bytes; more is damage.
  if (missing > 7) bad(`An audio plug-in item states ${missing} bytes more than the file holds.`);
  return { plugin, name: b.utf16(0x28, units * 2), bypass: false, settings: b.bytes(from, size - missing), item: { at, words: [b.u32(0x08), b.u32(0x10)], missing } };
}

/** The older Audio Track FX list in chain order; an item that does not read keeps its place, its bytes and the reason. */
function audioItems(r: Reader, list: VegChunk | undefined, where: string): VegAudioFx[] {
  const out: VegAudioFx[] = [];
  const items = kids(list, G.audioTrackFxItem);
  if (items.length > MAX.chain) r.issues.push({ where, message: `Only the first ${MAX.chain} of ${items.length} audio plug-ins were read.` });
  for (const c of items.slice(0, MAX.chain)) {
    const b = r.block(c);
    try {
      out.push(audioItem(b, c.at));
    } catch (e) {
      if (!(e instanceof VegRangeError)) throw e;
      r.issues.push({ where: `${where}, plug-in ${out.length + 1}`, message: e.message });
      out.push({ plugin: b.has(0x14, 16) ? b.guid(0x14) : '00000000-0000-0000-0000-000000000000', name: '', bypass: false, settings: b.bytes(0, b.length), item: { at: c.at, words: [0, 0], missing: 0 }, unread: e.message });
    }
  }
  return out;
}

function envelopeOf(b: Block): VegEnvelope {
  const cb = b.u32(0);
  const n = b.u32(0x18);
  const stride = b.u32(0x34) || 0x38;
  if (stride < 0x10) throw new VegRangeError('An envelope point record is too small.');
  const points: VegEnvelope['points'] = [];
  for (let k = 0; k < Math.min(n, MAX.envelopePoints); k++) {
    const at = cb + k * stride;
    if (!b.has(at, 0x10)) break;
    points.push({ time: b.i64(at), value: b.f32(at + 8), curve: b.i32(at + 0x0c) });
  }
  return { kind: b.i32(8), points };
}

function envelopesOf(r: Reader, list: VegChunk | undefined, where: string): VegEnvelope[] {
  return kids(list, G.envelope).flatMap((c, i) => r.guard(`${where}, envelope ${i + 1}`, [], () => [envelopeOf(r.block(c))]));
}

/** The 32-bit RIFF inside a Pan/Crop chunk: four-letter names, u32 sizes, chunks on 4-byte steps. */
function inner(b: Block): { name: string; type?: string; body: Block }[] {
  const out: { name: string; type?: string; body: Block }[] = [];
  let at = 0;
  while (b.has(at, 8)) {
    const name = String.fromCharCode(...b.bytes(at, 4));
    if (name === '\0\0\0\0') break;
    const size = b.u32(at + 4);
    if (!b.has(at + 8, size)) throw new VegRangeError(`A Pan/Crop record "${name}" is longer than its chunk.`);
    const body = b.sub(at + 8, size);
    if (name === 'LIST' && size >= 4) out.push({ name, type: String.fromCharCode(...body.bytes(0, 4)), body: body.sub(4) });
    else out.push({ name, body });
    at = (at + 8 + size + 3) & ~3;
  }
  return out;
}

function panCropOf(b: Block): VegPanCrop | undefined {
  const root = inner(b).find((c) => c.type === 'EPCP');
  if (!root) return undefined;
  const all = inner(root.body);
  const s = all.find((c) => !c.type && c.name === 'EPCS')?.body;
  if (!s) return undefined;
  const flags = s.u32(0);
  const keys = (() => {
    const l = all.find((c) => c.type === 'POSL');
    if (!l) return [];
    return inner(l.body).filter((c) => c.name === 'POSK' && c.body.length >= 0x54).map(({ body: k }) => ({
      time: k.i64(0), curve: k.u32(0x10), width: k.f64(0x14), height: k.f64(0x1c), cx: k.f64(0x24), cy: k.f64(0x2c),
      angle: k.f64(0x34), px: k.f64(0x3c), py: k.f64(0x44), smoothness: k.f64(0x4c),
    }));
  })();
  const masks = all.some((c) => c.type === 'MSKL' && inner(c.body).length > 0) && !!all.find((c) => c.name === 'KFRS' && c.body.length >= 4 && c.body.u32(0) !== 0);
  const mask = maskOf(all, flags);
  return { keepAspect: (flags & 1) !== 0, fill: (flags & 2) !== 0, size: [s.u32(0x2c), s.u32(0x30)], keys, masks, ...(mask ? { mask } : {}) };
}

/** Bounds on a kept mask (a mask beyond them keeps what fits and its raw list when small enough). */
export const MASK_LIMITS = { keys: 2000, paths: 64, anchors: 2000, raw: 256 * 1024 };

/**
 * The Pan/Crop masks (0.2.2, for preservation; mapped to editable masks since
 * 0.2.3): every mask keyframe (MSKK: MSKB time i64 at 0, curve u32 at 0x10),
 * its paths (PATH: PTHB id i64 at 0, feather amount f64 at 0x10, flags u32 at
 * 0x18 — 1 closed, 2 antialias, 4 negative in older files — feather kind i32
 * at 0x1C, opacity f64 at 0x20, mode i32 at 0x28) and their anchors (ANCP: id
 * i64 at 0, point f64×2 at 0x08, incoming and outgoing tangent ends f64×2 at
 * 0x18 and 0x28, kind i32 at 0x38). Layout as BananaV b90f413 reads it,
 * confirmed on the corpus. Ids and times are kept as decimal text, so 64-bit
 * values survive exactly. Whatever the bounds leave out (more keys, paths or
 * anchors, records too short to read) marks the mask `truncated` — never a
 * silent cut. Undefined when there is no mask.
 */
export function maskOf(all: { name: string; type?: string; body: Block }[], flags: number): NativeMask | undefined {
  const list = all.find((c) => c.type === 'MSKL');
  const on = !!all.find((c) => c.name === 'KFRS' && c.body.length >= 4 && c.body.u32(0) !== 0);
  if (!list) return undefined;
  return maskList(list.body, on, (flags & 4) !== 0);
}

/** The keys of an `MSKL` list's body (also re-read from a kept mask's raw bytes by recovery). */
export function maskList(body: Block, on: boolean, applyToFx: boolean): NativeMask | undefined {
  const keys: NativeMaskKey[] = [];
  let truncated = false;
  const allKeys = inner(body).filter((c) => c.type === 'MSKK');
  if (allKeys.length > MASK_LIMITS.keys) truncated = true;
  for (const k of allKeys.slice(0, MASK_LIMITS.keys)) {
    const parts = inner(k.body);
    const hd = parts.find((c) => c.name === 'MSKB' && !c.type)?.body;
    if (!hd || !hd.has(0, 0x14)) { truncated = true; continue; }
    const paths: NativeMaskPath[] = [];
    const pl = parts.find((c) => c.type === 'PTHL');
    const allPaths = pl ? inner(pl.body).filter((c) => c.type === 'PATH') : [];
    if (allPaths.length > MASK_LIMITS.paths) truncated = true;
    for (const pc of allPaths.slice(0, MASK_LIMITS.paths)) {
      const pp = inner(pc.body);
      const ph = pp.find((c) => c.name === 'PTHB' && !c.type)?.body;
      if (!ph || !ph.has(0, 0x2c)) { truncated = true; continue; }
      const al = pp.find((c) => c.type === 'ANCL');
      const allAnchors = al ? inner(al.body).filter((c) => c.name === 'ANCP') : [];
      if (allAnchors.length > MASK_LIMITS.anchors || allAnchors.some((c) => !c.body.has(0, 0x3c))) truncated = true;
      const anchors: NativeMaskAnchor[] = allAnchors.filter((c) => c.body.has(0, 0x3c)).slice(0, MASK_LIMITS.anchors).map(({ body: a }) => ({
        id: a.i64(0).toString(), x: a.f64(0x08), y: a.f64(0x10), inX: a.f64(0x18), inY: a.f64(0x20), outX: a.f64(0x28), outY: a.f64(0x30), kind: a.i32(0x38),
      }));
      const pf = ph.u32(0x18);
      paths.push({ id: ph.i64(0).toString(), closed: (pf & 1) !== 0, antialias: (pf & 2) !== 0, mode: ph.i32(0x28), opacity: ph.f64(0x20), feather: ph.i32(0x1c), featherAmount: ph.f64(0x10), flags: pf, anchors });
    }
    keys.push({ time: hd.i64(0).toString(), curve: hd.u32(0x10), paths });
  }
  // Every Pan/Crop can hold an empty mask list: only paths (or the switch on) make a mask.
  if (!keys.some((k) => k.paths.length) && !on) return undefined;
  const bytes = body.bytes(0, body.length);
  const raw = bytes.length <= MASK_LIMITS.raw ? base64(bytes) : undefined;
  return { enabled: on, applyToFx, keys, ...(raw ? { raw } : {}), ...(truncated ? { truncated: true } : {}) };
}

function base64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * A Track Motion record: a header (its size, switches, the project aspect at
 * 0x14, the list count at 0x1C), then up to three lists (Position, 2D Shadow,
 * 2D Glow), each a count and keys that start with their own size. Keys are
 * read by their size field: at least 0xB8 bytes (the vectors and a
 * smoothness at 0xB0); halo keys of 0xD8 and more hold a color at 0xB0, blur
 * 0xC0, intensity 0xC8 and smoothness 0xD0.
 */
function motionOf(b: Block): VegMotion {
  const headerSize = b.u32(0);
  if (headerSize < 0x20 || headerSize > b.length) throw new VegRangeError(`A Track Motion record has an unexpected header size (${headerSize}).`);
  const m: VegMotion = { headerSize, flags: b.u32(4), aspect: b.f64(0x14), lists: [], bytes: b.bytes(0, b.length), exact: false };
  const count = Math.min(b.u32(0x1c), 3);
  let at = headerSize;
  const vec = (o: number) => [b.f64(o), b.f64(o + 8), b.f64(o + 16), b.f64(o + 24)];
  let complete = true;
  for (let l = 0; l < count; l++) {
    if (!b.has(at, 4)) { complete = false; break; }
    const n = b.u32(at);
    at += 4;
    const keys: VegMotionKey[] = [];
    for (let k = 0; k < Math.min(n, MAX.keys); k++) {
      const size = b.has(at, 4) ? b.u32(at) : 0;
      if (size < 0xb8 || !b.has(at, size)) { complete = false; break; }
      const key: VegMotionKey = {
        size, curve: b.i32(at + 4), time: b.i64(at + 8),
        pivot: vec(at + 0x10), position: vec(at + 0x30), scale: vec(at + 0x50), rotation: vec(at + 0x70), extra: vec(at + 0x90),
        smoothness: b.f64(at + 0xb0),
      };
      if (l > 0 && size >= 0xd8) {
        key.color = [b.f32(at + 0xb0), b.f32(at + 0xb4), b.f32(at + 0xb8), b.f32(at + 0xbc)];
        key.blur = b.f64(at + 0xc0);
        key.intensity = b.f64(at + 0xc8);
        key.smoothness = b.f64(at + 0xd0);
      }
      keys.push(key);
      at += size;
    }
    if (keys.length < n) complete = false;
    m.lists.push(keys);
  }
  m.exact = complete && (at === b.length || (at < b.length && b.bytes(at, b.length - at).every((x) => x === 0)));
  return m;
}

function takeOf(b: Block): VegTake {
  const cb = b.u32(0);
  return { mediaId: b.u32(0x24), stream: b.u32(0x08), offset: b.i64(0x10), remain: b.i64(0x18), name: b.utf16(cb, b.u32(0x20)) };
}

function eventOf(r: Reader, list: VegChunk, where: string): VegEvent | null {
  const hc = kid(list, G.eventHeader);
  if (!hc) { r.issues.push({ where, message: 'An event without its header was skipped.' }); return null; }
  return r.guard(where, null, () => {
    const h = r.block(hc);
    const cb = h.u32(0);
    const nameBytes = h.u32(0x24);
    const rate = h.f64(0x28);
    const e: VegEvent = {
      id: h.u64(0x40), kind: h.u32(0x08), flags: h.u32(0x04), start: h.i64(0x10), length: h.i64(0x18),
      name: h.utf16(cb, nameBytes), rate: Number.isFinite(rate) && rate > 0 ? rate : 1, activeTake: h.i32(0x20),
      takes: kids(list, G.take).map((c, i) => r.guard(`${where}, take ${i + 1}`, null, () => takeOf(r.block(c)))).filter((t): t is VegTake => !!t),
      level: 1, fadeIn: 0n, fadeOut: 0n, curves: [1, 1, 1, 1], effects: effectsOf(r, listOf(list, G.eventFx), where),
      audioFx: [], audioFxUnread: false, envelopes: [...envelopesOf(r, listOf(list, G.eventEnvelopes), where), ...envelopesOf(r, listOf(list, G.videoEnvelopes), where), ...envelopesOf(r, listOf(list, G.exitEnvelopes), where).map((x) => ({ ...x, exit: true as const }))], headerSize: cb,
    };
    if (rate !== e.rate) r.issues.push({ where, message: `An invalid playback rate (${rate}) was read as 1.` });
    // The fade and level structure follows the name.
    const tail = cb + nameBytes;
    if (h.has(tail, 0x38) && h.u32(tail) === 0x48) {
      const level = h.f32(tail + 0x0c);
      if (Number.isFinite(level) && level >= 0) e.level = level;
      e.curves = [h.i32(tail + 0x14), h.i32(tail + 0x18), h.i32(tail + 0x1c), h.i32(tail + 0x20)];
      e.fadeIn = h.i64(tail + 0x28);
      e.fadeOut = h.i64(tail + 0x30);
      // Normalize (flag 0x200): the gain it computed is kept beside the level.
      if (e.flags & 0x200) {
        const g = h.f32(tail + 0x10);
        if (Number.isFinite(g) && g > 0) e.normalize = g;
      }
    }
    const pc = kid(list, G.panCrop);
    if (pc) e.panCrop = r.guard(`${where}, Pan/Crop`, undefined, () => panCropOf(r.block(pc)));
    const afx = listOf(list, G.audioEventFx);
    if (afx) {
      const c = kid(afx, G.audioEventFx);
      const chain = c ? r.guard(`${where}, audio FX`, null, () => audioChain(r.block(c))) : null;
      if (chain) e.audioFx = chain;
      else e.audioFxUnread = true;
    }
    const ae = kid(listOf(list, G.audioEvent), G.audioEvent);
    if (ae) {
      r.guard(`${where}, audio properties`, undefined, () => {
        const a = r.block(ae);
        const size = a.u32(0);
        // VEGAS 8 (0x18): channels, flags, method, pitch at 0x10. Pro 11/12 (0x28) insert a word at 0x10 and move pitch to 0x14.
        const pitchAt = size >= 0x1c ? 0x14 : 0x10;
        const pitch = a.f64(pitchAt);
        e.audio = { channels: a.u32(0x04), flags: a.u32(0x08), method: a.u32(0x0c), pitch: Number.isFinite(pitch) ? pitch : 0, structSize: size, lockToStretch: size >= 0x1c ? a.u32(0x10) : undefined };
        // What follows the pitch (12 bytes in Pro 11 and later), kept as it is: perhaps the stretch attribute and the formants.
        const rest = a.has(pitchAt + 8, 1) ? a.bytes(pitchAt + 8, Math.min(size, a.length) - pitchAt - 8) : new Uint8Array(0);
        if (rest.length) e.audio.rest = [...rest].map((x) => x.toString(16).padStart(2, '0')).join('');
      });
    }
    const vl = listOf(list, G.videoEventList);
    const ve = kid(vl, G.videoEvent);
    if (ve) {
      r.guard(`${where}, video properties`, undefined, () => {
        const v = r.block(ve);
        const flags = v.u32(0x04);
        const under = v.f64(0x78);
        e.video = { flags, keepAspect: (flags & 1) !== 0, undersample: Number.isFinite(under) && under > 0 && under <= 1 ? under : 1 };
        // Its fade-in and fade-out transitions follow the structure.
        let at = v.u32(0);
        for (const [count, slot] of [[v.u32(0x70), 'transitionIn'], [v.u32(0x74), 'transitionOut']] as const) {
          for (let k = 0; k < Math.min(count, MAX.transitions); k++) {
            const got = effectAt(r, v, at, `${where}, transition`);
            if (!got) break;
            at = got.end;
            if (k === 0) e.video![slot] = got.fx;
            else (e.video!.moreTransitions ??= []).push({ exit: slot === 'transitionOut', fx: got.fx });
          }
        }
      });
    }
    return e;
  });
}

function trackOf(r: Reader, list: VegChunk, index: number): VegTrack | null {
  const where = `track ${index + 1}`;
  const hc = kid(list, G.trackHeader);
  if (!hc) { r.issues.push({ where, message: 'A track without its header was skipped.' }); return null; }
  return r.guard(where, null, () => {
    const h = r.block(hc);
    const cb = h.u32(0);
    const t: VegTrack = {
      kind: h.u32(0x0c), name: h.utf16(cb, h.u32(0x10)), flags: h.u32(0x04), headerSize: cb,
      // Two lists: X Goes Crazy's Deform, a plain effect, is in the first; CoolVEGReplace's Displacement Map, which takes
      // the track's picture and what is below it, in the second. VEGAS's chain has its Composite button between them.
      effects: effectsOf(r, listOf(list, G.trackFx), `${where} FX`), postEffects: effectsOf(r, listOf(list, G.trackFx2), `${where} FX after Composite`),
      audioFx: [], audioFxUnread: false, envelopes: envelopesOf(r, listOf(list, G.trackEnvelopes), where),
      events: [],
    };
    for (const [list2, key, label] of [[G.trackMotion, 'motion', 'Track Motion'], [G.parentMotion, 'parentMotion', 'Parent Motion']] as const) {
      const ml = listOf(list, list2);
      if (!ml) continue;
      const c = kid(ml, G.motion);
      if (!c) { r.issues.push({ where: `${where} ${label}`, message: `A ${label} list without its record was skipped.` }); continue; }
      const got = r.guard(`${where} ${label}`, undefined, () => motionOf(r.block(c)));
      if (got) t[key] = got;
    }
    const evList = listOf(list, G.trackHeader);
    t.events = lists(evList, G.event).map((c, i) => eventOf(r, c, `event ${i + 1} of ${where}`)).filter((e): e is VegEvent => !!e);
    const afx = kid(listOf(list, G.audioTrackFx), G.audioTrackFx);
    if (afx) {
      const chain = r.guard(`${where} audio FX`, null, () => audioChain(r.block(afx)));
      if (chain) t.audioFx = chain;
      else t.audioFxUnread = true;
    }
    // No file seen holds both forms. Should one, the later form is the track's chain (what a newer VEGAS reads) and the
    // older is only noted; an empty or unreadable later form does not hide the older.
    const older = audioItems(r, listOf(list, G.audioTrackFxItems), `${where} audio FX`);
    if (older.length && t.audioFx.length) t.audioFxOlder = older;
    else if (older.length) t.audioFx = older;
    const at = kid(listOf(list, G.audioTrackList), G.audioTrack);
    if (at) r.guard(`${where} audio settings`, undefined, () => {
      const a = r.block(at);
      const v = a.f32(0x0c);
      const p = a.f32(0x10);
      if (Number.isFinite(v) && v >= 0) t.volume = v;
      if (Number.isFinite(p)) t.pan = Math.max(-1, Math.min(1, p));
      t.audioSettingsSize = a.length;
      // Polarity (BananaV b90f413 reads a word at 0x1FC as Invert Phase; not observed set in the corpus).
      if (a.has(0x1fc, 4)) t.invertPhase = a.u32(0x1fc) !== 0;
    });
    const vt = kid(listOf(list, G.videoTrackList), G.videoTrack);
    if (vt) r.guard(`${where} video settings`, undefined, () => {
      const v = r.block(vt);
      t.compositeMode = v.u32(0x64);
      // Custom compositing names its compositor plug-in by class right after the level.
      if (t.compositeMode === 0xffffffff && v.has(0x6c, 16)) { const g = v.guid(0x6c); if (g !== '00000000-0000-0000-0000-000000000000') t.compositor = g; }
      const level = v.f32(0x68);
      if (Number.isFinite(level)) t.compositeLevel = Math.max(0, Math.min(1, level));
      t.compositeDepth = Math.min(16, v.u32(0xac));
    });
    return t;
  });
}

function markerOf(b: Block): { time: bigint; length: bigint; flags: number; label: string } {
  const cb = b.u32(0);
  return { time: b.i64(0x08), length: b.i64(0x10), flags: b.u32(0x1c), label: b.utf16(cb, b.u32(0x20)) };
}

/**
 * The Master Bus (0.2.5): among the bus records the one numbered 2 and named "Master" (the
 * Preview bus is 7). Two 64-bit gains at 0x18 and 0x20 are its faders: 1 in five of the owner's
 * projects and 10^(−2/20), exactly −2 dB, twice in New MAD VEG 3 Remake. The mute word (0x5C,
 * BananaV's reading) is 0 in all of them. Its effects and automation follow in a layout that no
 * project here exercises; the whole record is kept.
 */
function masterOf(b: Block): VegMaster | null {
  if (b.u32(0x0c) !== 2) return null;
  const [left, right] = [b.f64(0x18), b.f64(0x20)];
  if (![left, right].every((g) => Number.isFinite(g) && g >= 0 && g <= 1000)) return null;
  return { left, right, muted: b.u32(0x5c) !== 0, data: b.bytes(0, b.length) };
}

/** Reads a `.veg` file. Throws `VegFormatError` when the file is not a VEGAS project at all. */
export function readVeg(file: Uint8Array): VegDocument {
  const tree = readChunks(file);
  if (tree.root.guid !== PROJECT_TYPE) throw new VegFormatError('This Wave64 file is not a VEGAS project.');
  const r = new Reader(file);
  const hc = kid(tree.root, G.header);
  if (!hc) throw new VegFormatError('The project has no header: it is damaged or not a VEGAS project.');
  const h = r.block(hc);
  let version: number;
  let settings: VegSettings;
  try {
    version = h.u32(0x04);
    settings = settingsOf(r, h);
  } catch (e) {
    if (e instanceof VegRangeError) throw new VegFormatError(`The project header is damaged: ${e.message}`);
    throw e;
  }
  const media = kids(listOf(tree.root, G.mediaList), G.media).map((c, i) => mediaOf(r, c, i)).filter((m): m is VegMedia => !!m);
  const tracks = lists(listOf(tree.root, G.tracks), G.track).map((c, i) => trackOf(r, c, i)).filter((t): t is VegTrack => !!t);
  const groups = kids(listOf(tree.root, G.groups), G.group).map((c, i) => r.guard(`group ${i + 1}`, [] as bigint[], () => {
    const b = r.block(c);
    const n = Math.min(b.u32(0x08), MAX.groupIds);
    const ids: bigint[] = [];
    for (let k = 0; k < n && b.has(0x10 + k * 8, 8); k++) ids.push(b.u64(0x10 + k * 8));
    return ids;
  }));
  const markers = kids(listOf(tree.root, G.markers), G.marker).flatMap((c, i) => r.guard(`marker ${i + 1}`, [], () => {
    const m = markerOf(r.block(c));
    return [{ time: m.time, length: m.length, region: (m.flags & 1) !== 0, label: m.label }];
  }));
  const doc: VegDocument = {
    version, settings, media, tracks, groups, markers,
    outputFx: effectsOf(r, listOf(tree.root, G.outputFx), 'Video Output FX'),
    issues: r.issues, chunks: tree.count,
  };
  for (const c of kids(listOf(tree.root, G.buses), G.bus)) {
    const m = r.guard('Master Bus', null, () => masterOf(r.block(c)));
    if (m) { doc.master = m; break; }
  }
  return doc;
}
