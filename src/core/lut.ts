/**
 * Color look-up tables (0.2.6): `.cube` files read into a parameter value (a text), so a table
 * travels with its effect — in projects, presets and copies — and the file is not needed again.
 *
 * The value is `cube:` and a JSON header (title, size, dimensions, domain, range), a line break,
 * and the numbers as base64 of little-endian 16-bit steps of the table's own range (red changing
 * fastest). Files are untrusted: sizes are bounded before anything is allocated, and every number
 * must be finite. Project files keep equal tables once (`projectFile.ts`).
 */

export const LUT_PREFIX = 'cube:';
/** 3D tables up to this many points a side, 1D ones up to this many entries (the .cube specification's limits are 256 and 65536). */
export const MAX_LUT_3D = 65;
export const MAX_LUT_1D = 4096;
export const MAX_CUBE_BYTES = 24 * 1024 * 1024;
/** No value is longer than this (a 65-point table is 2.2 MB of text). */
export const MAX_LUT_TEXT = 2_400_000;

export interface Lut {
  title: string;
  dims: 1 | 3;
  size: number;
  min: [number, number, number];
  max: [number, number, number];
  /** RGBA for each entry (the fourth number unused), red changing fastest. */
  data: Float32Array;
}

export class LutError extends Error {}

/** A `.cube` file's text as a table. Throws a `LutError` saying what is wrong. */
export function parseCube(text: string, name = ''): Lut {
  let title = '';
  let dims: 1 | 3 | 0 = 0;
  let size = 0;
  const min: [number, number, number] = [0, 0, 0];
  const max: [number, number, number] = [1, 1, 1];
  let data: Float32Array | null = null;
  let n = 0;
  let at = 0;
  let line = 0;
  const fail = (why: string): never => { throw new LutError(`${name || 'The file'} is not a .cube table SandBox can use: ${why}${line ? ` (line ${line})` : ''}.`); };
  const numbers = (parts: string[], count: number) => {
    const v = parts.map(Number);
    return v.length === count && v.every((x) => Number.isFinite(x) && Math.abs(x) <= 1e6) ? v : fail(`expected ${count} numbers`);
  };
  while (at < text.length) {
    let end = text.indexOf('\n', at);
    if (end < 0) end = text.length;
    const s = text.slice(at, Math.min(end, at + 1000)).trim();
    at = end + 1;
    line++;
    if (!s || s.startsWith('#')) continue;
    if (/^[-+.\d]/.test(s)) {
      if (!data) fail('numbers before its size');
      const v = numbers(s.split(/\s+/), 3);
      if (n >= data!.length / 4) fail('more entries than its size says');
      data!.set(v, n * 4);
      n++;
      continue;
    }
    const [key, ...rest] = s.split(/\s+/);
    if (key === 'TITLE') title = s.slice(5).trim().replace(/^"|"$/g, '').slice(0, 120);
    else if (key === 'LUT_3D_SIZE' || key === 'LUT_1D_SIZE') {
      if (dims) fail('two tables in one file (a shaper with a cube) are not supported');
      dims = key === 'LUT_3D_SIZE' ? 3 : 1;
      size = numbers(rest, 1)[0];
      const most = dims === 3 ? MAX_LUT_3D : MAX_LUT_1D;
      if (!Number.isInteger(size) || size < 2 || size > most) fail(`a size of 2 to ${most} is supported`);
      data = new Float32Array(4 * (dims === 3 ? size ** 3 : size));
    } else if (key === 'DOMAIN_MIN') numbers(rest, 3).forEach((v, i) => { min[i] = v; });
    else if (key === 'DOMAIN_MAX') numbers(rest, 3).forEach((v, i) => { max[i] = v; });
    else if (key === 'LUT_3D_INPUT_RANGE' || key === 'LUT_1D_INPUT_RANGE') { const [a, b] = numbers(rest, 2); min.fill(a); max.fill(b); } else if (!/^[A-Z_0-9]+$/.test(key)) fail('a line that is neither a keyword nor three numbers');
  }
  line = 0;
  if (!data || !dims) return fail('it has no LUT_3D_SIZE or LUT_1D_SIZE');
  if (n !== data.length / 4) fail(`it has ${n} entries instead of ${data.length / 4}`);
  if (min.some((v, i) => !(max[i] > v))) fail('its domain is empty');
  return { title: title || name.replace(/\.cube$/i, ''), dims, size, min, max, data };
}

function toBase64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A table as a parameter value. */
export function lutValue(l: Lut): string {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < l.data.length; i++) if (i % 4 < 3) { lo = Math.min(lo, l.data[i]); hi = Math.max(hi, l.data[i]); }
  const span = hi > lo ? hi - lo : 1;
  const n = l.data.length / 4;
  const out = new Uint8Array(n * 6);
  const dv = new DataView(out.buffer);
  for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) dv.setUint16(6 * i + 2 * c, Math.round(((l.data[4 * i + c] - lo) / span) * 65535), true);
  return `${LUT_PREFIX}${JSON.stringify({ title: l.title.replace(/\s+/g, ' '), dims: l.dims, size: l.size, min: l.min, max: l.max, range: [lo, lo + span] })}\n${toBase64(out)}`;
}

const decoded = new Map<string, Lut | null>();

/** The table a value holds, or null for none or a damaged one. The last few are kept. */
export function lutOf(value: unknown): Lut | null {
  if (typeof value !== 'string' || !value.startsWith(LUT_PREFIX)) return null;
  const known = decoded.get(value);
  if (known !== undefined) return known;
  const l = decode(value);
  decoded.set(value, l);
  if (decoded.size > 12) decoded.delete(decoded.keys().next().value!);
  return l;
}

function decode(value: string): Lut | null {
  try {
    const cut = value.indexOf('\n');
    if (value.length > MAX_LUT_TEXT || cut < 0 || cut > 1000) return null;
    const h = JSON.parse(value.slice(LUT_PREFIX.length, cut)) as { title?: unknown; dims?: unknown; size?: unknown; min?: unknown; max?: unknown; range?: unknown };
    const three = (v: unknown): v is [number, number, number] => Array.isArray(v) && v.length === 3 && v.every((x) => Number.isFinite(x));
    const dims = h.dims;
    const size = h.size;
    if ((dims !== 1 && dims !== 3) || typeof size !== 'number' || !Number.isInteger(size) || size < 2 || size > (dims === 3 ? MAX_LUT_3D : MAX_LUT_1D)) return null;
    if (!three(h.min) || !three(h.max) || h.min.some((v, i) => !((h.max as number[])[i] > v)) || !Array.isArray(h.range) || h.range.length !== 2 || !h.range.every((x) => Number.isFinite(x))) return null;
    const [lo, hi] = h.range as [number, number];
    const n = dims === 3 ? size ** 3 : size;
    const bytes = atob(value.slice(cut + 1));
    if (bytes.length !== n * 6) return null;
    const data = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) for (let c = 0; c < 3; c++) { const k = 6 * i + 2 * c; data[4 * i + c] = lo + ((hi - lo) * (bytes.charCodeAt(k) | (bytes.charCodeAt(k + 1) << 8))) / 65535; }
    return { title: String(h.title ?? '').slice(0, 120), dims, size, min: h.min, max: h.max, data };
  } catch {
    return null;
  }
}

/** A color through a table, held within its domain. The CPU reference of the GPU's. */
export function applyLut(l: Lut, c: ArrayLike<number>, tetrahedral: boolean): [number, number, number] {
  const n = l.size;
  const p = [0, 1, 2].map((i) => Math.min(1, Math.max(0, (c[i] - l.min[i]) / (l.max[i] - l.min[i]))) * (n - 1));
  if (l.dims === 1) return [0, 1, 2].map((i) => { const k = Math.min(n - 2, Math.floor(p[i])); const a = l.data[4 * k + i]; return a + (l.data[4 * (k + 1) + i] - a) * (p[i] - k); }) as [number, number, number];
  const b = p.map((v) => Math.min(n - 2, Math.floor(v)));
  const f = p.map((v, i) => v - b[i]);
  const at = (r: number, g: number, bl: number, i: number) => l.data[4 * ((b[2] + bl) * n * n + (b[1] + g) * n + b[0] + r) + i];
  return [0, 1, 2].map((i) => {
    if (!tetrahedral) {
      const x = (g: number, bl: number) => at(0, g, bl, i) + (at(1, g, bl, i) - at(0, g, bl, i)) * f[0];
      const y = (bl: number) => x(0, bl) + (x(1, bl) - x(0, bl)) * f[1];
      return y(0) + (y(1) - y(0)) * f[2];
    }
    const [r, g, bl] = f;
    const c0 = at(0, 0, 0, i);
    const c1 = at(1, 1, 1, i);
    if (r >= g) {
      if (g >= bl) return c0 + r * (at(1, 0, 0, i) - c0) + g * (at(1, 1, 0, i) - at(1, 0, 0, i)) + bl * (c1 - at(1, 1, 0, i));
      if (r >= bl) return c0 + r * (at(1, 0, 0, i) - c0) + bl * (at(1, 0, 1, i) - at(1, 0, 0, i)) + g * (c1 - at(1, 0, 1, i));
      return c0 + bl * (at(0, 0, 1, i) - c0) + r * (at(1, 0, 1, i) - at(0, 0, 1, i)) + g * (c1 - at(1, 0, 1, i));
    }
    if (bl >= g) return c0 + bl * (at(0, 0, 1, i) - c0) + g * (at(0, 1, 1, i) - at(0, 0, 1, i)) + r * (c1 - at(0, 1, 1, i));
    if (bl >= r) return c0 + g * (at(0, 1, 0, i) - c0) + bl * (at(0, 1, 1, i) - at(0, 1, 0, i)) + r * (c1 - at(0, 1, 1, i));
    return c0 + g * (at(0, 1, 0, i) - c0) + r * (at(1, 1, 0, i) - at(0, 1, 0, i)) + bl * (c1 - at(1, 1, 0, i));
  }) as [number, number, number];
}
