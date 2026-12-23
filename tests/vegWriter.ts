/**
 * A small Wave64 / VEGAS project writer for tests: synthetic files built field by field from the
 * layouts in docs/veg-format.md, so the reader is tested without anyone's project.
 */
import { LIST, RIFF } from '../src/core/veg/riff.ts';
import { PROJECT_TYPE } from '../src/core/veg/read.ts';

/** GUID text → the 16 bytes Windows writes. */
export function guid(s: string): Uint8Array {
  const h = s.replaceAll('-', '');
  const b = new Uint8Array(16);
  const order = [3, 2, 1, 0, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13, 14, 15];
  for (let i = 0; i < 16; i++) b[order[i]] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return b;
}

/** A minimal Wave64 writer, enough to build test projects field by field. */
export class W {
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
  /** A chunk of exactly these bytes: its size says so, and the padding after it is not counted. */
  exact(g: string, data: Uint8Array) {
    const at = this.out.length;
    this.out.push(...guid(g), ...new Array(8).fill(0), ...data);
    const n = BigInt(this.out.length - at);
    for (let i = 0; i < 8; i++) this.out[at + 16 + i] = Number((n >> BigInt(8 * i)) & 0xffn);
    while (this.out.length % 8) this.out.push(0);
  }
  bytes() { while (this.open.length) this.end(); return new Uint8Array(this.out); }
}

/** A little-endian structure builder. */
export class S {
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

export const G = {
  header: 'B28F2D5A-230F-11D2-86AF-00C04F8EDB8A', mediaList: 'B28F2D5B-230F-11D2-86AF-00C04F8EDB8A', media: 'B28F2D5D-230F-11D2-86AF-00C04F8EDB8A',
  tracks: '4D6C0747-2316-11D2-86B0-00C04F8EDB8A', track: '4D6C0748-2316-11D2-86B0-00C04F8EDB8A', trackHeader: '4D6C0749-2316-11D2-86B0-00C04F8EDB8A',
  event: '4D6C074A-2316-11D2-86B0-00C04F8EDB8A', eventHeader: '168D206A-2321-11D2-86B0-00C04F8EDB8A', take: '168D206D-2321-11D2-86B0-00C04F8EDB8A',
  audioEvent: 'D54AD82A-EFA7-4C24-8C0C-316427A5F209', eventFx: '1AF0E4E4-6E7F-11D2-8705-00C04F8EDB8A', effect: '1AF0E4E6-6E7F-11D2-8705-00C04F8EDB8A',
  videoEventList: 'FC2B3BCE-7985-11D2-8711-00C04F8EDB8A', videoEvent: 'FC2B3BCF-7985-11D2-8711-00C04F8EDB8A',
  audioFx: 'F79298F4-5695-4B17-9DDB-19A0912D39F3', audioFxItems: '69D46C24-7F0B-11D2-8717-00C04F8EDB8A', audioFxItem: '69D46C25-7F0B-11D2-8717-00C04F8EDB8A',
  groups: 'B8E73E18-7F4C-456B-93CD-6866B95E5F2B', group: 'E901E132-C677-4604-AC9D-DB0B87B4EEBD',
};

export const U = 10_000_000n; // 100 ns units per second

/** A project file: header (VEGAS 8 sizes unless `modern`), one media, one video and one audio track with the given events. */
export function project(opts: { modern?: boolean; fps?: number; motion?: Uint8Array; parentMotion?: Uint8Array; flags?: [number, number]; envelopes?: { track: 2 | 3; kind: number; points: [bigint, number, number][] }[]; events?: { kind: 2 | 3; start: bigint; length: bigint; offset: bigint; rate?: number; pitch?: number; fx?: Uint8Array; id?: bigint; media?: number; flags?: number; normalize?: number; takes?: { media: number; offset: bigint; remain?: bigint; name?: string }[]; active?: number; video?: { flags: number; undersample: number }; sound?: { method: number; rest?: number[] } }[]; media?: { id: number; path: string }[]; groups?: bigint[][]; damageEvent?: boolean; version?: number; audioItems?: Uint8Array[]; audioChain?: Uint8Array } = {}): Uint8Array {
  const modern = !!opts.modern;
  const fps = opts.fps ?? 30000 / 1001;
  const w = new W();
  w.begin(RIFF); w.out.push(...guid(PROJECT_TYPE));
  // Header: four texts (lengths at 0x3c, 0x40, 0x44, 0x6c), then one video settings item of the release's size.
  const item = new S(modern ? 0x2c0 : 0x138).u32(0, modern ? 0x2c0 : 0x138).u32(4, 1280).u32(8, 720).u32(12, 28).f64(0x38, fps).f64(0x40, 1);
  const h = new S(0x88).u32(0, 0x88).u32(4, opts.version ?? (modern ? 0x0b0100 : 0x080000)).u32(8, 8).u32(0x0c, 48000).f64(0x10, fps).f64(0x18, 120).u16(0x28, 4).u16(0x2a, 4).u32(0x38, 1).u32(0x3c, 4).u32(0x40, 2).u32(0x44, 2).u32(0x6c, 2);
  h.text('a').text('').text('').text('').raw(item.bytes);
  w.block(G.header, h.bytes);
  w.list(G.mediaList);
  w.block(G.media, new S(modern ? 0x60 : 0x50).u32(0, modern ? 0x60 : 0x50).u32(0x24, 20).u32(0x28, 2).u32(0x2c, 2).u32(0x3c, 7).text('C:\\a.avi').text('').text('').bytes);
  for (const m of opts.media ?? []) w.block(G.media, new S(modern ? 0x60 : 0x50).u32(0, modern ? 0x60 : 0x50).u32(0x24, m.path.length * 2 + 2).u32(0x28, 2).u32(0x2c, 2).u32(0x3c, m.id).text(m.path).text('').text('').bytes);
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
    if (kind === 2 && opts.audioItems) { w.list(G.audioFxItems); for (const x of opts.audioItems) w.exact(G.audioFxItem, x); w.end(); }
    if (kind === 2 && opts.audioChain) { w.list(G.audioFx); w.block(G.audioFx, opts.audioChain); w.end(); }
    w.list(G.trackHeader);
    for (const [i, e] of (opts.events ?? []).entries()) {
      if (e.kind !== kind) continue;
      w.list(G.event);
      const cb = modern ? 0x60 : 0x58;
      const head = new S(cb).u32(0, cb).u32(4, e.flags ?? 0x30010100).u32(8, kind).i64(0x10, e.start).i64(0x18, e.length).u32(0x20, e.active ?? 0).u32(0x24, 0).f64(0x28, e.rate ?? 1).i64(0x40, e.id ?? BigInt(100 + i));
      head.raw(new S(0x48).u32(0, 0x48).f32(0x0c, 1).f32(0x10, e.normalize ?? 0).u32(0x14, 2).u32(0x18, -2).u32(0x1c, -2).u32(0x20, 2).bytes);
      w.block(G.eventHeader, opts.damageEvent ? head.bytes.slice(0, 0x20) : head.bytes);
      for (const t of e.takes ?? [{ media: e.media ?? 7, offset: e.offset, name: '' }]) w.block(G.take, new S(0x2a).u32(0, 0x2a).i64(0x10, t.offset).i64(0x18, (t as { remain?: bigint }).remain ?? e.length).u32(0x20, (t.name ?? '').length * 2 + 2).u32(0x24, t.media).text(t.name ?? '').bytes);
      if (kind === 2) {
        const a = modern ? new S(0x28).u32(0, 0x28).u32(4, 1000).u32(8, 8).u32(0x0c, e.sound?.method ?? 2).u32(0x10, 1).f64(0x14, e.pitch ?? 0) : new S(0x18).u32(0, 0x18).u32(4, 1000).u32(0x0c, e.sound?.method ?? 2).f64(0x10, e.pitch ?? 0);
        if (modern) (e.sound?.rest ?? []).forEach((v, k) => a.u32(0x1c + 4 * k, v));
        w.list(G.audioEvent); w.block(G.audioEvent, a.bytes); w.end();
      }
      if (kind === 3 && e.video) { w.list(G.videoEventList); w.block(G.videoEvent, new S(0x80).u32(0, 0x80).u32(4, e.video.flags).f64(0x78, e.video.undersample).bytes); w.end(); }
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

/** One item of VEGAS 5's Audio Track FX list, its settings cut by `short` bytes as VEGAS cut one. */
export function audioItem(plugin: string, name: string, settings: Uint8Array, o: { short?: number; words?: [number, number] } = {}): Uint8Array {
  const end = 0x28 + name.length * 2 + 2;
  const total = end + 8 + settings.length;
  const s = new S(0x28).u32(0, 8).u32(4, total - 0x0c).u32(8, o.words?.[0] ?? 0).u32(0x0c, total - 0x14).u32(0x10, o.words?.[1] ?? 0).guid(0x14, plugin).u32(0x24, name.length);
  s.text(name).u32(end, settings.length).u32(end + 4, settings.length).raw(settings);
  return s.bytes.slice(0, total - (o.short ?? 0));
}

/** The later form: one record with the whole chain. */
export function audioChain(items: { plugin: string; name: string; settings: Uint8Array; bypass?: boolean }[]): Uint8Array {
  const s = new S(0x28).u32(0x24, 0).raw(new S(8 + 18 + 4).bytes).raw(new S(8).u32(0, items.length).bytes);
  for (const i of items) {
    s.raw(guid(i.plugin)).raw(new S(8).u32(0, i.bypass ? 1 : 0).u32(4, i.name.length * 2 + 2).bytes).text(i.name);
    s.raw(guid(i.plugin)).raw(new S(8).u32(0, i.settings.length).u32(4, i.settings.length).bytes).raw(i.settings);
  }
  return s.bytes;
}
