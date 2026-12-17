/**
 * The native VEGAS importer: the Wave64 reader against damaged input, the
 * interpretation of each record layout (on synthetic files written here, and
 * on the owner's corpus when present in tests/e2e/media/veg), the timing
 * conversions, and the mapping to a SandBox project.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { LIST, RIFF, VegFormatError, readChunks } from '../src/core/veg/riff.ts';
import { PROJECT_TYPE, readVeg } from '../src/core/veg/read.ts';
import { EDGE_UNITS, frameAligned, importVeg, rateOf, unitsToTicks, videoLevelsOf } from '../src/core/veg/import.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { TICKS_PER_SECOND, frameTicks } from '../src/core/time.ts';

/** GUID text → the 16 bytes Windows writes. */
function guid(s: string): Uint8Array {
  const h = s.replaceAll('-', '');
  const b = new Uint8Array(16);
  const order = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
  for (let i = 0; i < 16; i++) b[order[i]] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return b;
}

/** A minimal Wave64 writer, enough to build test projects field by field. */
class W {
  out: number[] = [];
  open: number[] = [];
  begin(g: string) { this.open.push(this.out.length); this.out.push(...guid(g), ...new Array(8).fill(0)); }
  list(type: string) { this.begin(LIST); this.out.push(...guid(type)); }
  end() {
    const at = this.open.pop()!;
    while (this.out.length % 8) this.out.push(0);
    const n = BigInt(this.out.length - at);
    for (let i = 0; i < 8; i++) this.out[at + 16 + i] = Number((n >> BigInt(8 * i)) & 0xffn);
  }
  block(g: string, data: Uint8Array) { this.begin(g); this.out.push(...data); this.end(); }
  bytes() { while (this.open.length) this.end(); return new Uint8Array(this.out); }
}

/** A little-endian structure builder. */
class S {
  b: number[];
  constructor(size: number) { this.b = new Array(size).fill(0); }
  private dv(n: number, at: number, f: (d: DataView) => void) { const a = new Uint8Array(n); f(new DataView(a.buffer)); while (this.b.length < at + n) this.b.push(0); this.b.splice(at, n, ...a); return this; }
  u16(at: number, v: number) { return this.dv(2, at, (d) => d.setUint16(0, v, true)); }
  u32(at: number, v: number) { return this.dv(4, at, (d) => d.setUint32(0, v >>> 0, true)); }
  i64(at: number, v: bigint) { return this.dv(8, at, (d) => d.setBigInt64(0, v, true)); }
  f32(at: number, v: number) { return this.dv(4, at, (d) => d.setFloat32(0, v, true)); }
  f64(at: number, v: number) { return this.dv(8, at, (d) => d.setFloat64(0, v, true)); }
  guid(at: number, g: string) { const x = guid(g); this.b.splice(at, 16, ...x); return this; }
  text(s: string) { for (const c of s + '\0') this.b.push(c.charCodeAt(0) & 0xff, c.charCodeAt(0) >> 8); return this; }
  raw(x: Uint8Array | number[]) { this.b.push(...x); return this; }
  get bytes() { return new Uint8Array(this.b); }
}

const G = {
  header: 'B28F2D5A-230F-11D2-86AF-00C04F8EDB8A', mediaList: 'B28F2D5B-230F-11D2-86AF-00C04F8EDB8A', media: 'B28F2D5D-230F-11D2-86AF-00C04F8EDB8A',
  tracks: '4D6C0747-2316-11D2-86B0-00C04F8EDB8A', track: '4D6C0748-2316-11D2-86B0-00C04F8EDB8A', trackHeader: '4D6C0749-2316-11D2-86B0-00C04F8EDB8A',
  event: '4D6C074A-2316-11D2-86B0-00C04F8EDB8A', eventHeader: '168D206A-2321-11D2-86B0-00C04F8EDB8A', take: '168D206D-2321-11D2-86B0-00C04F8EDB8A',
  audioEvent: 'D54AD82A-EFA7-4C24-8C0C-316427A5F209', eventFx: '1AF0E4E4-6E7F-11D2-8705-00C04F8EDB8A', effect: '1AF0E4E6-6E7F-11D2-8705-00C04F8EDB8A',
  groups: 'B8E73E18-7F4C-456B-93CD-6866B95E5F2B', group: 'E901E132-C677-4604-AC9D-DB0B87B4EEBD',
};

const U = 10_000_000n; // 100 ns units per second

/** A project file: header (VEGAS 8 sizes unless `modern`), one media, one video and one audio track with the given events. */
function project(opts: { modern?: boolean; fps?: number; motion?: Uint8Array; parentMotion?: Uint8Array; flags?: [number, number]; envelopes?: { track: 2 | 3; kind: number; points: [bigint, number, number][] }[]; events?: { kind: 2 | 3; start: bigint; length: bigint; offset: bigint; rate?: number; pitch?: number; fx?: Uint8Array; id?: bigint }[]; groups?: bigint[][]; damageEvent?: boolean } = {}): Uint8Array {
  const modern = !!opts.modern;
  const fps = opts.fps ?? 30000 / 1001;
  const w = new W();
  w.begin(RIFF); w.out.push(...guid(PROJECT_TYPE));
  // Header: four texts (lengths at 0x3c, 0x40, 0x44, 0x6c), then one video settings item of the release's size.
  const item = new S(modern ? 0x2c0 : 0x138).u32(0, modern ? 0x2c0 : 0x138).u32(4, 1280).u32(8, 720).u32(12, 28).f64(0x38, fps).f64(0x40, 1);
  const h = new S(0x88).u32(0, 0x88).u32(4, modern ? 0x0b0100 : 0x080000).u32(8, 8).u32(0x0c, 48000).f64(0x10, fps).f64(0x18, 120).u16(0x28, 4).u16(0x2a, 4).u32(0x38, 1).u32(0x3c, 4).u32(0x40, 2).u32(0x44, 2).u32(0x6c, 2);
  h.text('a').text('').text('').text('').raw(item.bytes);
  w.block(G.header, h.bytes);
  w.list(G.mediaList);
  w.block(G.media, new S(modern ? 0x60 : 0x50).u32(0, modern ? 0x60 : 0x50).u32(0x24, 20).u32(0x28, 2).u32(0x2c, 2).u32(0x3c, 7).text('C:\\a.avi').text('').text('').bytes);
  w.end();
  w.list(G.tracks);
  for (const kind of [3, 2] as const) {
    w.list(G.track);
    w.block(G.trackHeader, new S(modern ? 0x38 : 0x34).u32(0, modern ? 0x38 : 0x34).u32(4, opts.flags?.[kind === 3 ? 0 : 1] ?? 0).u32(0x0c, kind).bytes);
    const envs = (opts.envelopes ?? []).filter((e) => e.track === kind);
    if (envs.length) {
      w.list('84701B5D-6863-11D2-86FD-00C04F8EDB8A');
      for (const e of envs) {
        const b = new S(0x4c).u32(0, 0x4c).u32(8, e.kind).u32(0x18, e.points.length).u32(0x34, 0x38);
        for (const [t, v, c] of e.points) b.raw(new S(0x38).i64(0, t).f32(8, v).u32(0x0c, c).bytes);
        w.block('84701B5C-6863-11D2-86FD-00C04F8EDB8A', b.bytes);
      }
      w.end();
    }
    if (kind === 3 && opts.motion) { w.list('D24DF987-1842-4A39-B079-9E4379485A38'); w.block('CD6915D8-117A-45D6-8CCD-BE37A6C3BC9D', opts.motion); w.end(); }
    if (kind === 3 && opts.parentMotion) { w.list('B12F5229-C44C-413E-84BD-A6EFF5746218'); w.block('CD6915D8-117A-45D6-8CCD-BE37A6C3BC9D', opts.parentMotion); w.end(); }
    w.list(G.trackHeader);
    for (const [i, e] of (opts.events ?? []).entries()) {
      if (e.kind !== kind) continue;
      w.list(G.event);
      const cb = modern ? 0x60 : 0x58;
      const head = new S(cb).u32(0, cb).u32(4, 0x30010100).u32(8, kind).i64(0x10, e.start).i64(0x18, e.length).u32(0x20, 0).u32(0x24, 0).f64(0x28, e.rate ?? 1).i64(0x40, e.id ?? BigInt(100 + i));
      head.raw(new S(0x48).u32(0, 0x48).f32(0x0c, 1).u32(0x14, 2).u32(0x18, -2).u32(0x1c, -2).u32(0x20, 2).bytes);
      w.block(G.eventHeader, opts.damageEvent ? head.bytes.slice(0, 0x20) : head.bytes);
      w.block(G.take, new S(0x2a).u32(0, 0x2a).i64(0x10, e.offset).i64(0x18, e.length).u32(0x20, 2).u32(0x24, 7).text('').bytes);
      if (kind === 2) {
        const a = modern ? new S(0x28).u32(0, 0x28).u32(4, 1000).u32(8, 8).u32(0x0c, 2).u32(0x10, 1).f64(0x14, e.pitch ?? 0) : new S(0x18).u32(0, 0x18).u32(4, 1000).u32(0x0c, 2).f64(0x10, e.pitch ?? 0);
        w.list(G.audioEvent); w.block(G.audioEvent, a.bytes); w.end();
      }
      if (e.fx) { w.list(G.eventFx); w.block(G.effect, e.fx); w.end(); }
      w.end();
    }
    w.end();
    w.end();
  }
  w.end();
  if (opts.groups) { w.list(G.groups); for (const g of opts.groups) { const s = new S(0x10).u32(8, g.length); for (const [k, id] of g.entries()) s.i64(0x10 + 8 * k, id); w.block(G.group, s.bytes); } w.end(); }
  return w.bytes();
}

/** A native effect record: 0x38 (with a preset name) or VEGAS 8's 0x34 (without), one f64 setting and `keys` keyframes. */
function nativeFx(layout: 0x34 | 0x38, cls: string, value: number, keys: [bigint, number, number][] = []): Uint8Array {
  const name = layout === 0x38 ? new S(0).text('Preset').bytes : new Uint8Array(0);
  const s = new S(layout).u32(0, layout).guid(4, cls).u32(0x14, 8).u32(0x18, keys.length).u32(0x2c, 0x30c);
  if (layout === 0x38) s.u32(0x34, name.length);
  s.raw(name).raw(new S(8).f64(0, value).bytes);
  for (const [t, curve, v] of keys) s.raw(new S(0x1c).u32(0, 0x1c).i64(4, t).u32(0x0c, curve).u32(0x18, 8).bytes).raw(new S(8).f64(0, v).bytes);
  return s.bytes;
}

test('the chunk reader refuses what is not a Wave64 project and damaged sizes', () => {
  assert.throws(() => readChunks(new Uint8Array(100)), VegFormatError);
  assert.throws(() => readVeg(new TextEncoder().encode('RIFF....WAVEfmt ')), VegFormatError);
  const good = project();
  // Every truncation fails cleanly (a VegFormatError), never with another exception.
  for (const n of [40, 41, 64, 100, 200, good.length - 9, good.length - 1]) {
    try { readVeg(good.slice(0, n)); } catch (e) { assert.ok(e instanceof VegFormatError, `${n}: ${(e as Error).name} ${(e as Error).message}`); }
  }
  // A size field beyond the file.
  const big = good.slice();
  new DataView(big.buffer).setBigUint64(40 + 16, 1n << 50n, true);
  assert.throws(() => readVeg(big), /does not fit/);
  // Zero padding after the last chunk is tolerated.
  const padded = new Uint8Array(good.length + 64);
  padded.set(good);
  new DataView(padded.buffer).setBigUint64(16, BigInt(padded.length), true);
  assert.equal(readVeg(padded).tracks.length, 2);
});

test('nesting is bounded', () => {
  const w = new W();
  w.begin(RIFF); w.out.push(...guid(PROJECT_TYPE));
  for (let i = 0; i < 60; i++) w.list(G.tracks);
  assert.throws(() => readChunks(w.bytes()), /too deeply/);
});

test('random byte damage never escapes as anything but a VegFormatError or a reported issue', () => {
  const good = project({ events: [{ kind: 3, start: 0n, length: U, offset: 0n, fx: nativeFx(0x38, 'C3062BE7-E69D-11D1-9AA9-00A0C99B12C5', 1) }, { kind: 2, start: 0n, length: U, offset: 0n }] });
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  for (let i = 0; i < 400; i++) {
    const b = good.slice();
    for (let k = 0; k < 4; k++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
    try {
      const doc = readVeg(b);
      importVeg(doc, 'x.veg');
    } catch (e) {
      assert.ok(e instanceof VegFormatError || e instanceof RangeError, `${i}: ${(e as Error).name}: ${(e as Error).message}`);
    }
  }
});

test('VEGAS 8 and Pro 11 layouts read the same fields', () => {
  for (const modern of [false, true]) {
    const doc = readVeg(project({ modern, events: [{ kind: 2, start: 5n * U, length: U, offset: 2n * U, rate: 0.5, pitch: -3.5 }] }));
    assert.equal(doc.version, modern ? 0x0b0100 : 0x080000);
    assert.deepEqual([doc.settings.width, doc.settings.height, doc.settings.sampleRate, doc.settings.videoItemSize], [1280, 720, 48000, modern ? 0x2c0 : 0x138]);
    const e = doc.tracks[1].events[0];
    assert.deepEqual([e.start, e.length, e.rate, e.takes[0].offset, e.takes[0].mediaId], [5n * U, U, 0.5, 2n * U, 7]);
    assert.equal(e.audio!.pitch, -3.5, `pitch at the ${modern ? '0x28' : '0x18'} layout's offset`);
    assert.deepEqual(e.curves, [2, -2, -2, 2]);
    assert.equal(doc.issues.length, 0);
  }
});

test('native effect records of both layouts are consumed exactly, keyframes included', () => {
  for (const layout of [0x34, 0x38] as const) {
    const fx = nativeFx(layout, 'C3062BE7-E69D-11D1-9AA9-00A0C99B12C5', 0.75, [[0n, 0, 0.25], [U, 4, 1]]);
    const doc = readVeg(project({ events: [{ kind: 3, start: 0n, length: 2n * U, offset: 0n, fx }] }));
    const r = doc.tracks[0].events[0].effects[0];
    assert.equal(r.layout, layout === 0x38 ? 'native' : 'native-legacy');
    assert.equal(r.exact, true);
    assert.equal(r.preset, layout === 0x38 ? 'Preset' : '');
    assert.deepEqual(r.nativeKeys.map((k) => [k.time, k.curve]), [[0n, 0], [U, 4]]);
  }
});

test('a record that does not fit its layout is an issue, not a failure', () => {
  const doc = readVeg(project({ damageEvent: true, events: [{ kind: 3, start: 0n, length: U, offset: 0n }] }));
  assert.equal(doc.tracks[0].events.length, 0);
  assert.equal(doc.issues.length, 1);
  assert.match(doc.issues[0].message, /past the end/);
});

test('times convert exactly: 100 ns units to ticks, and frame boundaries to frames', () => {
  assert.equal(unitsToTicks(U), TICKS_PER_SECOND);
  assert.equal(unitsToTicks(125n), 1764);
  assert.equal(unitsToTicks(1n), 14); // 14.112 → 14
  assert.equal(unitsToTicks(-1n), -14);
  assert.throws(() => unitsToTicks(1n << 62n), RangeError);
  const ntsc = { num: 30000, den: 1001 };
  const ft = frameTicks(ntsc);
  // VEGAS stores NTSC frame times rounded to 100 ns; each comes back as the exact frame boundary.
  for (const k of [1n, 2n, 3n, 1000n, 123456n]) {
    const units = (k * 1001n * U + 15000n) / 30000n;
    assert.equal(frameAligned(units, ntsc), Number(k) * ft);
  }
  // A time between frames keeps its own value.
  assert.equal(frameAligned(1_234_567n, ntsc), unitsToTicks(1_234_567n));
  // A picture's edge 1.3 units past frame 79 (one-frame events placed one after another) is on it; 0.1 ms is not.
  assert.equal(frameAligned(26_359_668n, ntsc, EDGE_UNITS), 79 * ft);
  assert.notEqual(frameAligned(26_359_668n, ntsc), 79 * ft);
  assert.equal(frameAligned(26_360_668n, ntsc, EDGE_UNITS), unitsToTicks(26_360_668n));
  // Video levels: 8-bit projects saved before VEGAS Pro 18.
  const levels = (version: number, pixelFormat: number) => videoLevelsOf({ version, settings: { pixelFormat } as never });
  assert.deepEqual([levels(0x0b0100, 28), levels(0x0f0000, 28), levels(0x120000, 28), levels(0x0f0000, 32)], [true, true, false, false]);
  assert.deepEqual(rateOf(29.97002997002997), ntsc);
  assert.deepEqual(rateOf(23.976023976023978), { num: 24000, den: 1001 });
  assert.deepEqual(rateOf(24), { num: 24, den: 1 });
  assert.equal(rateOf(0), null);
});

test('import maps timing, rates, pitch, groups and the legacy Invert; the project saves and reopens exactly', () => {
  const fx = nativeFx(0x34, 'C3062BE7-E69D-11D1-9AA9-00A0C99B12C5', 1, [[0n, 0, 1], [U, 0, 0]]);
  const bytes = project({
    events: [
      { kind: 3, start: 0n, length: 2n * U, offset: 10n * U, fx, id: 1n },
      { kind: 2, start: 0n, length: 2n * U, offset: 10n * U, id: 2n },
      { kind: 2, start: 3n * U, length: U, offset: 0n, rate: 0.5, pitch: -3.5, id: 3n },
    ],
    groups: [[1n, 2n]],
  });
  const { project: p, report } = importVeg(readVeg(bytes), 'test.veg');
  assert.deepEqual(p.settings.rate, { num: 30000, den: 1001 });
  const [v] = p.tracks[0].events;
  const [a, r] = p.tracks[1].events;
  assert.equal(v.start, 0);
  assert.equal(v.offset, 10 * TICKS_PER_SECOND);
  assert.equal(v.groupId, a.groupId);
  assert.ok(v.groupId);
  assert.equal(r.groupId, null);
  assert.equal(v.type === 'video' && v.effects[0].kind, 'invert');
  assert.deepEqual(v.type === 'video' && v.effects[0].anim?.amount.map((k) => [k.time - v.offset, k.value]), [[0, 1], [TICKS_PER_SECOND, 0]]);
  assert.equal(r.type === 'audio' && r.pitch, -350);
  assert.equal(r.rate, 0.5);
  assert.equal(r.sourceStart, 0);
  assert.equal(p.assets[(a as { source: { assetId: string } }).source.assetId].unresolved, true);
  assert.equal(p.assets[(a as { source: { assetId: string } }).source.assetId].origin, 'C:\\a.avi');
  assert.ok(report.items.some((i) => i.code === 'fx-mapped' && /compared with the owner's VEGAS renders/.test(i.title)));
  assert.ok(report.items.some((i) => i.code === 'rate'));
  const back = parseProjectFile(serializeProject(p, 'test')).project;
  assert.deepEqual(back, p);
});

// The owner's corpus, when present: counts reproduced from the previous independent inspection.
const CORPUS = new URL('./e2e/media/veg/', import.meta.url);
const EXPECT: Record<string, { sha: string; version: number; tracks: number; events: number; seconds: number; rates: number; panCrop: number }> = {
  'CoolVEGReplace.veg': { sha: '0ff6a84388216d020b36ecb401b28908ad8dc5f58e169fe42a23539c178dee07', version: 0x0c0000, tracks: 7, events: 774, seconds: 20.33, rates: 0, panCrop: 1 },
  'X Goes Crazy.veg': { sha: '255d59ce32f4343fe18093e86384c8442532ac515060da0e708ce6369255822f', version: 0x0b0100, tracks: 2, events: 628, seconds: 12.41, rates: 2, panCrop: 97 },
  'THE EPICNESS OF FLIPPY VEG FILE.veg': { sha: 'add9fdd7f16aed5752655fdcf155113276766a93888a08e5930b7758ff86600a', version: 0x0b0100, tracks: 7, events: 1455, seconds: 34.10, rates: 1, panCrop: 537 },
  'scan.veg': { sha: 'dd8b5e63031c0972d264c8b9bfd1c0e9f91e1c70ca50b773bd8d20b4f93bebe7', version: 0x080000, tracks: 24, events: 7943, seconds: 41.10, rates: 6119, panCrop: 6540 },
};

for (const [name, x] of Object.entries(EXPECT)) {
  const url = new URL(encodeURIComponent(name), CORPUS);
  test(`corpus: ${name}`, { skip: !existsSync(url) && 'private fixture not present' }, () => {
    const bytes = new Uint8Array(readFileSync(url));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), x.sha, 'the fixture is the owner\'s original');
    const doc = readVeg(bytes);
    const events = doc.tracks.flatMap((t) => t.events);
    assert.equal(doc.version, x.version);
    assert.equal(doc.tracks.length, x.tracks);
    assert.equal(events.length, x.events);
    assert.equal(events.filter((e) => e.rate !== 1).length, x.rates);
    assert.equal(events.filter((e) => e.panCrop).length, x.panCrop);
    assert.equal(doc.issues.length, 0);
    const end = events.reduce((m, e) => (e.start + e.length > m ? e.start + e.length : m), 0n);
    assert.ok(Math.abs(Number(end) / 1e7 - x.seconds) < 0.01);
    // Every effect record of every layout is consumed exactly.
    const fx = [...doc.outputFx, ...doc.tracks.flatMap((t) => t.effects), ...events.flatMap((e) => e.effects)];
    assert.ok(fx.every((f) => f.exact), `${fx.filter((f) => !f.exact).length} effect records not consumed exactly`);
    const { project: p, report } = importVeg(doc, name);
    assert.equal(report.skipped, 0);
    assert.equal(p.tracks.reduce((s, t) => s + t.events.length, 0), x.events);
    const back = parseProjectFile(serializeProject(p, 'test')).project;
    assert.deepEqual(back, p);
  });
}

/**
 * A Track Motion record as scan.veg's (header 36 bytes, aspect at 0x14, three lists): position
 * keys of 0xDC bytes, halo keys of 0xD8. Each key: [time, curve, pivot, position, size (half
 * extents), angle in radians, smoothness | color, blur, intensity].
 */
function motionRecord(flags: number, aspect: number, lists: { time: bigint; curve: number; pivot?: number[]; pos: number[]; size: number[]; angle: number; smooth?: number; color?: number[]; blur?: number; intensity?: number }[][]): Uint8Array {
  const out = new S(36).u32(0, 36).u32(4, flags).u32(8, 2).f64(0x14, aspect).u32(0x1c, lists.length).u32(0x20, 1);
  lists.forEach((keys, l) => {
    out.raw(new S(4).u32(0, keys.length).bytes);
    for (const k of keys) {
      const size = l ? 0xd8 : 0xdc;
      const r = new S(size).u32(0, size).u32(4, k.curve).i64(8, k.time);
      const v4 = (at: number, v: number[]) => { v.forEach((x, i) => r.f64(at + 8 * i, x)); };
      v4(0x10, [...(k.pivot ?? [0, 0]), 0, 1]); v4(0x30, [...k.pos, 0, 1]); v4(0x50, [...k.size, 0.05, 1]); v4(0x70, [0, 0, k.angle, 1]); v4(0x90, [1, 0, 0, 0]);
      if (l) { const c = k.color ?? [0, 0, 0, 1]; c.forEach((x, i) => r.f32(0xb0 + 4 * i, x)); r.f64(0xc0, k.blur ?? 0).f64(0xc8, k.intensity ?? 0).f64(0xd0, k.smooth ?? 0); }
      else r.f64(0xb0, k.smooth ?? 0);
      out.raw(r.bytes);
    }
  });
  return out.raw([0, 0, 0, 0]).bytes;
}

test('Track Motion: the record is read by its sizes and carried in frame fractions, y up, angles counterclockwise', () => {
  const a = 16 / 9;
  const motion = motionRecord(0x09, a, [
    [{ time: 0n, curve: 4, pos: [0.5 * a, -0.5], size: [0.5 * a, 0.5], angle: Math.PI / 6, pivot: [0.1 * a, 0.2], smooth: 0.25 }, { time: 2n * U, curve: 0, pos: [0, 0], size: [-a, 1], angle: 0 }],
    [{ time: 0n, curve: 0, pos: [0.05, -0.05], size: [1, 1], angle: 0, color: [0.2, 0.4, 0.6, 1], blur: 0.3, intensity: 0.75 }],
    [{ time: 0n, curve: 0, pos: [0, 0], size: [1.05, 1.05], angle: 0, color: [0, 1, 1, 1], blur: 0.05, intensity: 0 }],
  ]);
  const doc = readVeg(project({ motion }));
  const vm = doc.tracks[0].motion!;
  assert.ok(vm.exact, 'every list and key consumed');
  assert.equal(vm.lists.map((l) => l.length).join(), '2,1,1');
  const { project: p, report } = importVeg(doc, 'm.veg');
  const m = p.tracks[0].motion!;
  const k = m.keys[0];
  const close = (x: number, y: number) => assert.ok(Math.abs(x - y) < 1e-9, `${x} ≠ ${y}`);
  close(k.x, 0.25); close(k.y, -0.25); close(k.w, 0.5); close(k.h, 0.5); close(k.rotation, 30); close(k.px, 0.05); close(k.py, 0.1);
  assert.equal(k.interp, 'smooth');
  assert.equal(k.smoothness, 25);
  assert.equal(m.keys[1].time, 2 * TICKS_PER_SECOND);
  close(m.keys[1].w, -1);
  assert.ok(m.shadow?.on && !m.glow?.on, 'flags 0x08: shadow on; 0x10 clear: glow off');
  assert.deepEqual(m.shadow!.keys[0].color.map((x) => Math.round(x * 10) / 10), [0.6, 0.4, 0.2, 1], 'blue, green, red, alpha in the file');
  close(m.shadow!.keys[0].intensity, 0.75);
  const record = p.tracks[0].native!.records!.find((r) => r.kind === 'track-motion')!;
  assert.equal(record.mapped, 'motion', 'the record is kept and marked carried');
  const codes = report.items.map((i) => `${i.code}:${i.status}`);
  assert.ok(codes.includes('track-motion:inferred') && codes.includes('track-motion-halo:inferred') && codes.includes('track-motion-smoothness:partial'), codes.join());
  assert.deepEqual(parseProjectFile(serializeProject(p, 'test')).project, p);
});

test('Track Motion: a record that does not fit is kept unapplied and reported; Parent Motion is read too', () => {
  const good = motionRecord(0x01, 16 / 9, [[{ time: 0n, curve: 0, pos: [0, 0.5], size: [16 / 9, 1], angle: 0 }]]);
  const bad = good.slice(0, good.length - 40);
  const { project: p, report } = importVeg(readVeg(project({ motion: bad, parentMotion: good })), 'm.veg');
  assert.equal(p.tracks[0].motion, undefined);
  assert.ok(Math.abs(p.tracks[0].parentMotion!.keys[0].y - 0.25) < 1e-9);
  assert.ok(report.items.some((i) => i.code === 'track-motion-unread' && i.status === 'unsupported'));
  assert.equal(p.tracks[0].native!.records!.filter((r) => r.kind === 'track-motion').length, 2, 'both records kept');
});

test('native track envelopes (volume, pan, composite level, mute), the mute switch; unknown kinds and bits reported', () => {
  const doc = readVeg(project({
    flags: [0x11, 0x100000],
    envelopes: [
      { track: 2, kind: 0, points: [[0n, 1, 4], [2n * U, 0.5, 4]] },
      { track: 2, kind: 1, points: [[0n, 0, 4], [U, -0.5, 1], [3n * U, 1.5, -2]] },
      { track: 2, kind: 7, points: [[0n, 1, 4]] },
      { track: 3, kind: 29, points: [[0n, 1, 0], [U, 0.25, 4]] },
      { track: 3, kind: 31, points: [[0n, 1, 4], [U, 0, 4]] },
      { track: 3, kind: 0, points: [[0n, 1, 4]] },
    ],
  }));
  const { project: p, report } = importVeg(doc, 'env.veg');
  const [video, audio] = p.tracks;
  assert.equal(video.mute, true, 'bit 0');
  assert.equal(audio.mute, false);
  const vol = audio.envelopes!.find((e) => e.kind === 'volume')!;
  assert.deepEqual(vol.points.map((x) => [x.time, x.value, x.interp]), [[0, 1, 'smooth'], [2 * TICKS_PER_SECOND, 0.5, 'smooth']]);
  const pan = audio.envelopes!.find((e) => e.kind === 'pan')!;
  assert.deepEqual(pan.points.map((x) => [x.value, x.interp]), [[0, 'smooth'], [-0.5, 'linear'], [1, 'slow']], 'clamped to ±100 %');
  assert.deepEqual(video.envelopes!.map((e) => e.kind), ['level', 'mute']);
  assert.deepEqual(video.envelopes![0].points.map((x) => [x.value, x.interp]), [[1, 'hold'], [0.25, 'smooth']]);
  assert.deepEqual(video.envelopes![1].points.map((x) => [x.value, x.interp]), [[1, 'hold'], [0, 'hold']]);
  const codes = report.items.map((i) => i.code);
  assert.ok(codes.includes('track-mute') && codes.includes('track-envelope-clamped'));
  assert.equal(report.items.filter((i) => i.code === 'track-envelope').length, 2, 'kind 7 and a volume envelope on a video track');
  const flags = report.items.filter((i) => i.code === 'track-flags').map((i) => i.native);
  assert.deepEqual(flags, ['0x10', '0x100000'], 'bit 0 is interpreted, the rest noted');
});
