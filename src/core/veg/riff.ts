/**
 * The container of VEGAS projects (`.veg`): Sony Wave64, a RIFF with 64-bit
 * sizes. Every chunk is a 16-byte GUID (its first three fields
 * little-endian, as Windows stores GUIDs), a little-endian u64 size that
 * includes this 24-byte header, then its data; chunks start on multiples of
 * 8 bytes from the start of the file, the padding counted in the size. The
 * file is one `riff` chunk whose data begins with the project type's GUID;
 * a `list` chunk's data begins with its type's GUID, followed by chunks.
 *
 * The file is untrusted: every offset and size is checked against the file
 * and its parent before use, sizes are read as 64-bit integers and refused
 * before conversion when they exceed the file, nesting and chunk counts are
 * bounded, and nothing is allocated from a size the file states. Structures
 * inside chunks are read through `Block`, whose reads throw `VegRangeError`
 * past the block's end, so a record that does not fit is reported, not
 * misread.
 */

export class VegFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VegFormatError';
  }
}

/** A read past the end of a structure: the record is shorter than its layout. */
export class VegRangeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VegRangeError';
  }
}

export const LIMITS = {
  /** A .veg is a timeline description, not media: hundreds of MiB means a wrong file. */
  fileBytes: 512 * 1024 * 1024,
  depth: 48,
  chunks: 2_000_000,
  /** UTF-16 text in records, in code units. */
  textUnits: 32768,
} as const;

export interface VegChunk {
  /** The chunk's GUID, or a list's (and the file's) type GUID, as `XXXXXXXX-XXXX-XXXX-XXXX-XXXXXXXXXXXX`. */
  guid: string;
  list: boolean;
  /** Absolute file offset of the chunk header. */
  at: number;
  /** Absolute offsets of its data: after the header, and after a list's type. */
  start: number;
  end: number;
  kids: VegChunk[];
}

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).toUpperCase().padStart(2, '0'));

/** The GUID at `at` in the text form Windows uses. */
export function guidAt(b: Uint8Array, at: number): string {
  if (at < 0 || at + 16 > b.length) throw new VegRangeError('GUID past the end');
  const x = (i: number) => HEX[b[at + i]];
  return `${x(3)}${x(2)}${x(1)}${x(0)}-${x(5)}${x(4)}-${x(7)}${x(6)}-${x(8)}${x(9)}-${x(10)}${x(11)}${x(12)}${x(13)}${x(14)}${x(15)}`;
}

export const RIFF = '66666972-912E-11CF-A5D6-28DB04C10000';
export const LIST = '7473696C-912F-11CF-A5D6-28DB04C10000';

export interface ChunkTree {
  root: VegChunk;
  /** Chunks in the file, lists included. */
  count: number;
  /** The riff's stated size disagreed with the file (some writers leave it short). */
  sizeMismatch: boolean;
  /** Bytes after the last chunk that do not form a chunk (padding or damage). */
  trailing: number;
}

/** Reads the chunk tree of a Wave64 file, refusing anything that does not fit together. */
export function readChunks(b: Uint8Array): ChunkTree {
  if (b.length > LIMITS.fileBytes) throw new VegFormatError('The file is too large to be a VEGAS project.');
  if (b.length < 40 || guidAt(b, 0) !== RIFF) throw new VegFormatError('This is not a VEGAS project (.veg): it is not a Wave64 RIFF file.');
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const stated = dv.getBigUint64(16, true);
  // The file's end bounds the riff; a riff that states less is honoured unless it is too short to hold its type.
  const end = stated >= 40n && stated <= BigInt(b.length) ? Number(stated) : b.length;
  let count = 0;
  let trailing = 0;
  const walk = (start: number, stop: number, depth: number): VegChunk[] => {
    if (depth > LIMITS.depth) throw new VegFormatError('The file nests its chunks too deeply.');
    const out: VegChunk[] = [];
    let at = start;
    while (at + 24 <= stop) {
      const guid = guidAt(b, at);
      const size = dv.getBigUint64(at + 16, true);
      if (size < 24n || size > BigInt(stop - at)) {
        // Zero padding up to the parent's end is tolerated; anything else is damage.
        if (b.subarray(at, stop).every((x) => x === 0)) { trailing += stop - at; return out; }
        throw new VegFormatError(`A chunk at byte ${at} states a size (${size}) that does not fit in its parent.`);
      }
      const chunkEnd = at + Number(size);
      if (++count > LIMITS.chunks) throw new VegFormatError('The file has too many chunks.');
      if (guid === LIST || guid === RIFF) {
        if (chunkEnd - at < 40) throw new VegFormatError(`A list at byte ${at} has no room for its type.`);
        out.push({ guid: guidAt(b, at + 24), list: true, at, start: at + 40, end: chunkEnd, kids: walk(at + 40, chunkEnd, depth + 1) });
      } else {
        out.push({ guid, list: false, at, start: at + 24, end: chunkEnd, kids: [] });
      }
      // The next chunk starts on the next multiple of 8 from the file's start.
      at = (chunkEnd + 7) & ~7;
    }
    if (at < stop) trailing += stop - at;
    return out;
  };
  const root: VegChunk = { guid: guidAt(b, 24), list: true, at: 0, start: 40, end, kids: walk(40, end, 0) };
  return { root, count, sizeMismatch: end !== Number(stated), trailing };
}

export const kids = (c: VegChunk | undefined, guid: string): VegChunk[] => c ? c.kids.filter((k) => !k.list && k.guid === guid) : [];
export const kid = (c: VegChunk | undefined, guid: string): VegChunk | undefined => c?.kids.find((k) => !k.list && k.guid === guid);
export const lists = (c: VegChunk | undefined, guid: string): VegChunk[] => c ? c.kids.filter((k) => k.list && k.guid === guid) : [];
export const listOf = (c: VegChunk | undefined, guid: string): VegChunk | undefined => c?.kids.find((k) => k.list && k.guid === guid);

/**
 * A structure inside a chunk: reads at offsets relative to its start, each
 * checked against its end. 64-bit integers are returned as bigint; callers
 * convert them only through checked conversions.
 */
export class Block {
  readonly b: Uint8Array;
  readonly start: number;
  readonly end: number;
  private readonly dv: DataView;

  constructor(b: Uint8Array, start: number, end: number) {
    if (start < 0 || end > b.length || start > end) throw new VegRangeError('A structure lies outside the file.');
    this.b = b;
    this.start = start;
    this.end = end;
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  }

  static of(b: Uint8Array, c: VegChunk): Block {
    return new Block(b, c.start, c.end);
  }

  get length(): number {
    return this.end - this.start;
  }

  /** Whether `n` bytes at `o` lie inside the block. */
  has(o: number, n: number): boolean {
    return Number.isSafeInteger(o) && o >= 0 && n >= 0 && o + n <= this.length;
  }

  private at(o: number, n: number): number {
    if (!this.has(o, n)) throw new VegRangeError(`A field at +0x${o.toString(16)} (${n} bytes) lies past the end of a ${this.length}-byte structure.`);
    return this.start + o;
  }

  /** The part of this block from `o` on (or `o`…`o + n`). */
  sub(o: number, n = this.length - o): Block {
    const a = this.at(o, n);
    return new Block(this.b, a, a + n);
  }

  u8(o: number): number { return this.b[this.at(o, 1)]; }
  u16(o: number): number { return this.dv.getUint16(this.at(o, 2), true); }
  u32(o: number): number { return this.dv.getUint32(this.at(o, 4), true); }
  i32(o: number): number { return this.dv.getInt32(this.at(o, 4), true); }
  i64(o: number): bigint { return this.dv.getBigInt64(this.at(o, 8), true); }
  u64(o: number): bigint { return this.dv.getBigUint64(this.at(o, 8), true); }
  f32(o: number): number { return this.dv.getFloat32(this.at(o, 4), true); }
  f64(o: number): number { return this.dv.getFloat64(this.at(o, 8), true); }
  guid(o: number): string { return guidAt(this.b, this.at(o, 16)); }
  bytes(o: number, n: number): Uint8Array { const a = this.at(o, n); return this.b.slice(a, a + n); }

  /** A u64 count or size as a number, refused when it cannot be one of this block's. */
  size(o: number): number {
    const v = this.u64(o);
    if (v > BigInt(this.length)) throw new VegRangeError(`A size at +0x${o.toString(16)} (${v}) exceeds its structure.`);
    return Number(v);
  }

  /** UTF-16LE text of `bytes` bytes at `o`, up to its first zero unit. */
  utf16(o: number, bytes: number): string {
    if (bytes <= 0) return '';
    if (bytes > LIMITS.textUnits * 2) throw new VegRangeError('A text is longer than any VEGAS text.');
    const a = this.at(o, bytes & ~1);
    const units: number[] = [];
    for (let i = 0; i + 1 < (bytes & ~1); i += 2) {
      const u = this.b[a + i] | (this.b[a + i + 1] << 8);
      if (u === 0) break;
      units.push(u);
    }
    let s = '';
    for (let i = 0; i < units.length; i += 4096) s += String.fromCharCode(...units.slice(i, i + 4096));
    return s.toWellFormed();
  }
}
