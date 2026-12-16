/**
 * 0.2.3 Bézier masks: geometry (exact subdivision, shapes, transforms),
 * coverage (fill, anti-aliasing, modes in order, opacity, feathering),
 * animation (correspondence by id, exact keys, splits), replaced media, the
 * format 9 file (validation, lossless native ids, format 8 migration) and
 * native masks (the reader, the mapper, the owner's THE EPICNESS OF FLIPPY).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  KAPPA, addMaskKey, addPath, activePath, createMask, cubicPoint, ellipsePath, evalMask, flattenPath, insertAnchor, insidePath, maskAt, maskCoverage,
  nearestOnPath, newPath, anchor, pathsToSource, rectanglePath, removeAnchors, removeMaskKeys, segment, setAnchorKind, setHandle, splitCubic, splitSegment,
  transformPath, affineAbout, writeMaskAt, type Cubic, type MaskState,
} from '../src/core/mask.ts';
import { createProject, type MaskPath, type NativeMask, type PanMask, type VideoEvent } from '../src/core/model.ts';
import { addAsset, insertMedia, replaceAsset, splitEvents } from '../src/core/edit.ts';
import { parseProject, parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { mapNativeMask, maskFindings } from '../src/core/veg/nativeMask.ts';
import { maskList, readVeg } from '../src/core/veg/read.ts';
import { Block } from '../src/core/veg/riff.ts';
import { importVeg } from '../src/core/veg/import.ts';
import { currentCompatibility } from '../src/core/veg/current.ts';
import { asset, S } from './helpers.ts';

const close = (a: number, b: number, eps = 1e-9) => Math.abs(a - b) <= eps;

test('exact subdivision: both halves trace the original cubic; an inserted anchor keeps the path\'s curve', () => {
  const c: Cubic = [0, 0, 30, -40, 70, 90, 100, 10];
  const [l, r] = splitCubic(c, 0.3);
  for (let k = 0; k <= 20; k++) {
    const u = k / 20;
    const a = cubicPoint(l, u);
    const b = cubicPoint(c, 0.3 * u);
    assert.ok(close(a[0], b[0]) && close(a[1], b[1]));
    const d = cubicPoint(r, u);
    const e = cubicPoint(c, 0.3 + 0.7 * u);
    assert.ok(close(d[0], e[0]) && close(d[1], e[1]));
  }
  const p = ellipsePath('p', 0, 0, 200, 100);
  const q = splitSegment(p, 1, 0.4, 'n');
  assert.equal(q.anchors.length, 5);
  assert.equal(q.anchors[2].id, 'n');
  assert.equal(q.anchors[2].kind, 'smooth');
  // Segment 1 of p is segments 1 and 2 of q.
  for (let k = 0; k <= 10; k++) {
    const u = k / 10;
    const a = cubicPoint(segment(q, 1), u);
    const b = cubicPoint(segment(p, 1), 0.4 * u);
    assert.ok(close(a[0], b[0], 1e-7) && close(a[1], b[1], 1e-7));
    const c2 = cubicPoint(segment(q, 2), u);
    const d2 = cubicPoint(segment(p, 1), 0.4 + 0.6 * u);
    assert.ok(close(c2[0], d2[0], 1e-7) && close(c2[1], d2[1], 1e-7));
  }
  // A straight segment stays straight and the new anchor is a corner.
  const rect = rectanglePath('r', 0, 0, 10, 10);
  const r2 = splitSegment(rect, 0, 0.5, 'm');
  assert.deepEqual([r2.anchors[1].x, r2.anchors[1].y, r2.anchors[1].kind, r2.anchors[1].ox], [5, 0, 'corner', 0]);
});

test('shapes: rectangles and ellipses (four even anchors within 0.03 % of a circle); transforms map the curve exactly', () => {
  const e = ellipsePath('e', -50, -50, 50, 50);
  assert.ok(e.anchors.every((a) => a.kind === 'even'));
  let worst = 0;
  for (let i = 0; i < 4; i++) for (let k = 0; k <= 32; k++) worst = Math.max(worst, Math.abs(Math.hypot(...cubicPoint(segment(e, i), k / 32)) - 50) / 50);
  assert.ok(worst < 3e-4, `radius error ${worst}`);
  assert.ok(Math.abs(KAPPA - 0.5523) < 1e-4);
  const m = affineAbout(10, 20, 2, 0.5, 30, 5, -7);
  const t = transformPath(e, m);
  for (let i = 0; i < 4; i++) for (let k = 0; k <= 8; k++) {
    const [x, y] = cubicPoint(segment(e, i), k / 8);
    const [X, Y] = cubicPoint(segment(t, i), k / 8);
    assert.ok(close(X, m[0] * x + m[2] * y + m[4], 1e-7) && close(Y, m[1] * x + m[3] * y + m[5], 1e-7));
  }
  assert.ok(insidePath(rectanglePath('r', 0, 0, 10, 10), 5, 5));
  assert.ok(!insidePath(rectanglePath('r', 0, 0, 10, 10), 15, 5));
  const near = nearestOnPath(e, 0, -80)!;
  assert.ok(close(near.x, 0, 1e-3) && close(near.y, -50, 1e-3), 'the top of the circle');
});

test('handles keep their anchor\'s kind: even mirrors, smooth stays in line with its own length, split is free, a corner becomes even', () => {
  const a = anchor('a', 0, 0, 'smooth', -3, 0, 6, 0);
  const s = setHandle(a, 'out', 0, 8);
  assert.ok(close(s.ix, 0) && close(s.iy, -3));
  const ev = setHandle({ ...a, kind: 'even' }, 'in', 2, 2);
  assert.deepEqual([ev.ox, ev.oy], [-2, -2]);
  const sp = setHandle({ ...a, kind: 'split' }, 'out', 0, 5);
  assert.deepEqual([sp.ix, sp.iy], [-3, 0]);
  const co = setHandle(anchor('c', 0, 0), 'out', 4, 0);
  assert.deepEqual([co.kind, co.ix, co.iy], ['even', -4, -0]);
  assert.deepEqual([setAnchorKind(a, 'corner').ox, setAnchorKind(a, 'corner').ix], [0, 0]);
  const evened = setAnchorKind(a, 'even');
  assert.ok(close(evened.ox, 4.5) && close(evened.ix, -4.5));
});

const state = (paths: MaskPath[], base = 100): MaskState => ({ applyToFx: false, paths, featherBase: base });
const at = (c: { data: Float32Array; w: number }, x: number, y: number) => c.data[y * c.w + x];

test('coverage: exact pixel fill, anti-aliased edges as area, centres without anti-aliasing; even-odd', () => {
  const rect = rectanglePath('r', 2, 2, 6, 5);
  const c = maskCoverage(state([rect]), [10, 10], 10, 10);
  assert.equal(at(c, 3, 3), 1);
  assert.equal(at(c, 1, 3), 0);
  assert.equal(at(c, 6, 3), 0);
  let sum = 0;
  for (const v of c.data) sum += v;
  assert.ok(close(sum, 12, 1e-5), `area ${sum}`);
  const half = maskCoverage(state([rectanglePath('h', 2.5, 2, 6, 5)]), [10, 10], 10, 10);
  assert.ok(close(at(half, 2, 3), 0.5, 1e-6), 'half a pixel covered');
  const hard = maskCoverage(state([{ ...rectanglePath('h', 2.4, 2, 6, 5), antialias: false }]), [10, 10], 10, 10);
  assert.equal(at(hard, 2, 3), 1, 'centre 2.5 is inside');
  assert.ok([...hard.data].every((v) => v === 0 || v === 1));
  // A doubled-back (self-overlapping) path: even-odd leaves the overlap empty.
  const fig: MaskPath = newPath('f', [anchor('1', 0, 0), anchor('2', 10, 0), anchor('3', 10, 10), anchor('4', 0, 10), anchor('5', 0, 0), anchor('6', 5, 0), anchor('7', 5, 10), anchor('8', 0, 10)]);
  const ff = maskCoverage(state([fig]), [10, 10], 10, 10);
  assert.equal(at(ff, 2, 5), 0);
  assert.equal(at(ff, 7, 5), 1);
  // The raster's own scale: a 10 × 10 source at 20 × 20.
  const big = maskCoverage(state([rect]), [10, 10], 20, 20);
  let s2 = 0;
  for (const v of big.data) s2 += v;
  assert.ok(close(s2, 48, 1e-4));
});

test('modes in order: positive adds, negative takes away (a first negative starts from everything), opacity scales, disabled and open paths mask nothing', () => {
  const big = rectanglePath('a', 0, 0, 10, 10);
  const hole: MaskPath = { ...rectanglePath('b', 3, 3, 7, 7), mode: 'negative' };
  const c = maskCoverage(state([big, hole]), [10, 10], 10, 10);
  assert.deepEqual([at(c, 1, 1), at(c, 5, 5)], [1, 0]);
  const neg = maskCoverage(state([hole]), [10, 10], 10, 10);
  assert.deepEqual([at(neg, 1, 1), at(neg, 5, 5)], [1, 0], 'a negative path first: everything but its inside');
  const half: MaskPath = { ...rectanglePath('c', 0, 0, 10, 10), opacity: 0.25 };
  assert.ok(close(at(maskCoverage(state([half]), [10, 10], 10, 10), 5, 5), 0.25, 1e-6));
  const twice = maskCoverage(state([half, { ...half, id: 'd' }]), [10, 10], 10, 10);
  assert.ok(close(at(twice, 5, 5), 0.5, 1e-6), 'positive paths add up');
  assert.ok(close(at(maskCoverage(state([big, { ...hole, opacity: 0.5 }]), [10, 10], 10, 10), 5, 5), 0.5, 1e-6));
  assert.equal(activePath({ ...big, mode: 'disabled' }), false);
  assert.equal(activePath({ ...big, closed: false }), false);
  // A mask with no active path changes nothing: maskAt says so (the renderer keeps its plain path).
  const m: PanMask = createMask(0, [{ ...big, closed: false }]);
  assert.equal(maskAt({ keepAspect: true, keys: [], mask: m }, 0, [10, 10]), null);
  assert.equal(maskAt({ keepAspect: true, keys: [], mask: { ...createMask(0, [big]), enabled: false } }, 0, [10, 10]), null);
  assert.ok(maskAt({ keepAspect: true, keys: [], mask: createMask(0, [big]) }, 0, [10, 10]));
});

test('feathering: Both centres the edge at one half, Out keeps the inside and fades outside, In fades inside; reach follows the shorter side', () => {
  const W = 200;
  const p = (feather: MaskPath['feather']): MaskPath => ({ ...rectanglePath('r', 50, 0, 150, 200), feather, featherAmount: 0.1 });
  // featherBase 200 → reach 20 px.
  const row = (f: MaskPath['feather']) => { const c = maskCoverage(state([p(f)], 200), [W, W], W, W); return (x: number) => at(c, x, 100); };
  const both = row('both');
  assert.ok(close(both(49) + both(50), 1, 0.02), 'symmetric about the edge');
  assert.ok(both(100) > 0.999 && both(10) < 1e-3);
  const out = row('out');
  assert.ok(out(50) > 0.99 && out(60) > 0.999, 'inside kept');
  assert.ok(out(45) > 0.2 && out(45) < 0.99 && out(28) < 0.01, 'fades outside within the reach');
  const inn = row('in');
  assert.ok(inn(49) === 0 && inn(51) < 0.2 && inn(75) > 0.99, 'nothing outside, fades inside');
});

const tri = (id: string, dx: number): MaskPath => newPath(id, [anchor('1', 0 + dx, 0), anchor('2', 10 + dx, 0), anchor('3', 5 + dx, 10)]);

test('animation: anchors correspond by id (never by position); discrete settings switch at the next key; a mismatched shape holds', () => {
  let m = createMask(0, [tri('p', 0)]);
  m = { ...m, keys: [...m.keys, { time: 100, interp: 'linear', paths: [{ ...tri('p', 20), opacity: 0.5, mode: 'negative' }] }] };
  const mid = evalMask(m, 50)[0];
  assert.equal(mid.anchors[0].x, 10);
  assert.equal(mid.opacity, 0.75);
  assert.equal(mid.mode, 'positive', 'discrete until the key');
  assert.equal(evalMask(m, 100)[0].mode, 'negative');
  // Same anchors in another order: not the same topology, so no morph through unrelated points.
  const swapped = { ...m, keys: [m.keys[0], { ...m.keys[1], paths: [{ ...m.keys[1].paths[0], anchors: [...m.keys[1].paths[0].anchors].reverse() }] }] };
  assert.equal(evalMask(swapped, 50)[0].anchors[0].x, 0, 'held');
  // Paths match by id even when listed in another order.
  let two = createMask(0, [tri('a', 0), tri('b', 100)]);
  two = { ...two, keys: [...two.keys, { time: 10, interp: 'linear', paths: [tri('b', 110), tri('a', 10)] }] };
  const at5 = evalMask(two, 5);
  assert.deepEqual(at5.map((p) => [p.id, p.anchors[0].x]), [['a', 5], ['b', 105]]);
});

test('keys: adding one never changes the motion (exact, curves included), removing it restores the keys; writing at the cursor', () => {
  let m = createMask(0, [tri('p', 0)]);
  m = { ...m, keys: [{ ...m.keys[0], interp: 'smooth' }, { time: 1000, interp: 'linear', paths: [tri('p', 40)] }] };
  const added = addMaskKey(m, 370);
  for (let t = 0; t <= 1000; t += 37) assert.ok(close(evalMask(added, t)[0].anchors[1].x, evalMask(m, t)[0].anchors[1].x, 1e-9), `t=${t}`);
  assert.deepEqual(removeMaskKeys(added, new Set([370])), m);
  // Static: edited wherever the cursor is.
  const s = writeMaskAt(createMask(0, [tri('p', 0)]), 500, (ps) => ps.map((p) => ({ ...p, opacity: 0.3 })));
  assert.equal(s.keys.length, 1);
  assert.equal(s.keys[0].paths[0].opacity, 0.3);
  // Animated: the key at the cursor is made exactly, then edited.
  const w = writeMaskAt(m, 500, (ps) => ps.map((p) => ({ ...p, opacity: 0.3 })));
  assert.equal(w.keys.length, 3);
  assert.ok(close(evalMask(w, 500)[0].anchors[0].x, evalMask(m, 500)[0].anchors[0].x));
});

test('topology edits reach every key: an inserted anchor splits each key\'s own segment (each shape kept), removal too', () => {
  let m = createMask(0, [ellipsePath('e', 0, 0, 100, 100)]);
  m = addPath(m, rectanglePath('r', 0, 0, 5, 5));
  m = { ...m, keys: [...m.keys, { time: 100, interp: 'linear', paths: m.keys[0].paths.map((p) => transformPath(p, affineAbout(50, 50, 2, 2, 0))) }] };
  const ins = insertAnchor(m, 'e', '2', 0.5, 'x');
  for (const k of [0, 1]) {
    const before = m.keys[k].paths[0];
    const after = ins.keys[k].paths[0];
    assert.equal(after.anchors[2].id, 'x');
    const a = cubicPoint(segment(after, 1), 1);
    const b = cubicPoint(segment(before, 1), 0.5);
    assert.ok(close(a[0], b[0], 1e-9) && close(a[1], b[1], 1e-9));
  }
  assert.equal(evalMask(ins, 50)[0].anchors.length, 5, 'still interpolates: same anchors at both keys');
  const rem = removeAnchors(ins, 'e', new Set(['x', '1']));
  assert.deepEqual(rem.keys.map((k) => k.paths[0].anchors.map((a) => a.id)), [['2', '3', '4'], ['2', '3', '4']]);
});

function maskedProject() {
  let p = createProject();
  p = addAsset(p, asset('v', 'video', 10));
  p = insertMedia(p, 'v', 0).project;
  const mask: PanMask = { enabled: true, applyToFx: true, keys: [
    { time: 0, interp: 'smooth', paths: [ellipsePath('e', 100, 100, 500, 400)] },
    { time: 8 * S, interp: 'linear', paths: [ellipsePath('e', 900, 300, 1500, 900)] },
  ] };
  p = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, panCrop: { ...e.panCrop, mask } } : e)) })) };
  return p;
}

test('a split changes nothing: the right half starts with an exact mask key and every instant shows the same mask', () => {
  const p = maskedProject();
  const ev = p.tracks.flatMap((t) => t.events).find((e) => e.type === 'video') as VideoEvent;
  const { project } = splitEvents(p, null, 3 * S + 12345);
  const [l, r] = project.tracks.flatMap((t) => t.events).filter((e) => e.type === 'video') as VideoEvent[];
  assert.ok(r.panCrop.mask!.keys.some((k) => k.time === r.offset), 'a key at the right half\'s first frame');
  for (let t = 0; t < 10 * S; t += S / 7) {
    const e = t < r.start ? l : r;
    const local = e.offset + (t - e.start);
    const a = maskAt(e.panCrop, local, [1920, 1080])!;
    const b = maskAt(ev.panCrop, ev.offset + t, [1920, 1080])!;
    a.paths[0].anchors.forEach((x, i) => assert.ok(close(x.x, b.paths[0].anchors[i].x, 1e-6) && close(x.oy, b.paths[0].anchors[i].oy, 1e-6)));
  }
});

test('replaced media: the mask follows the Pan/Crop reference (fitted, centred), anchors are never rewritten, so replacing back is exact', () => {
  const p = maskedProject();
  const q = replaceAsset(p, 'v', asset('n', 'video', 10, { video: { width: 640, height: 480, codec: 'avc', fps: 30, rotation: 0 } }), false);
  const ev = q.tracks.flatMap((t) => t.events).find((e) => e.type === 'video') as VideoEvent;
  assert.deepEqual(ev.panCrop.ref, [1920, 1080]);
  assert.deepEqual(ev.panCrop.mask, (p.tracks.flatMap((t) => t.events).find((e) => e.type === 'video') as VideoEvent).panCrop.mask, 'stored as made');
  const s = maskAt(ev.panCrop, 0, [640, 480])!;
  // k = min(1920/640, 1080/480) = 2.25; 640 × 2.25 = 1440 wide, centred (240 on each side).
  const top = s.paths[0].anchors[0];
  assert.ok(close(top.x, (300 - 240) / 2.25, 1e-9) && close(top.y, 100 / 2.25, 1e-9));
  assert.ok(close(s.featherBase, 1080 / 2.25, 1e-9), 'the feather reach is the reference picture\'s, in current pixels');
  const back = replaceAsset(q, 'v', asset('v2', 'video', 10), false);
  const ev2 = back.tracks.flatMap((t) => t.events).find((e) => e.type === 'video') as VideoEvent;
  assert.equal(ev2.panCrop.ref, undefined);
  assert.deepEqual(maskAt(ev2.panCrop, 0, [1920, 1080])!.paths, maskAt((p.tracks.flatMap((t) => t.events).find((e) => e.type === 'video') as VideoEvent).panCrop, 0, [1920, 1080])!.paths);
  assert.deepEqual(pathsToSource([], undefined, [1, 1]), []);
});

test('format 9: masks round-trip exactly; malformed masks are refused; format 8 native masks become lossless text and stay unapplied', () => {
  const p = maskedProject();
  const text = serializeProject(p, 'test');
  assert.ok(JSON.parse(text).version >= 9, 'format 9 or later');
  assert.deepEqual(parseProject(text), p);
  const bad = (f: (d: { project: { tracks: { events: { panCrop: { mask: PanMask } }[] }[] } }) => void) => {
    const d = JSON.parse(text);
    f(d);
    assert.throws(() => parseProject(JSON.stringify(d)));
  };
  const ve = (d: { project: { tracks: { events: { panCrop: { mask: PanMask } }[] }[] } }) => d.project.tracks.flatMap((t) => t.events).find((e) => e.panCrop)!.panCrop.mask;
  bad((d) => { ve(d).keys[0].paths[0].mode = 'sideways' as never; });
  bad((d) => { ve(d).keys[0].paths[0].anchors[1].id = ve(d).keys[0].paths[0].anchors[0].id; });
  bad((d) => { ve(d).keys[0].paths.push({ ...ve(d).keys[0].paths[0] }); });
  bad((d) => { ve(d).keys[0].paths[0].featherAmount = 0.9; });
  bad((d) => { ve(d).keys[0].paths[0].anchors[0].x = Number.NaN; });
  bad((d) => { ve(d).keys[1].time = ve(d).keys[0].time; });
  bad((d) => { ve(d).keys[0].paths[0].id = 'no spaces'; });
  // A format 8 file: numbers for native ids and times; no editable mask (its events showed unmasked).
  const doc = JSON.parse(text);
  doc.version = 8;
  const e = doc.project.tracks.flatMap((t: { events: { type: string }[] }) => t.events).find((x: { type: string }) => x.type === 'video');
  delete e.panCrop.mask;
  e.native = { id: '1', mask: { enabled: true, applyToFx: false, keys: [{ time: 0, curve: 0, paths: [{ id: 7, closed: true, antialias: true, mode: 1, opacity: 1, feather: 3, featherAmount: 0.02, flags: 3, anchors: [{ id: 12, x: 1, y: 2, inX: 1, inY: 2, outX: 1, outY: 2, kind: -1 }] }] }] } };
  const old = parseProjectFile(JSON.stringify(doc));
  const oe = old.project.tracks.flatMap((t) => t.events).find((x) => x.type === 'video') as VideoEvent;
  assert.equal(old.version, 8);
  assert.equal(oe.panCrop.mask, undefined, 'opening never applies a kept mask');
  assert.deepEqual([oe.native!.mask!.keys[0].time, oe.native!.mask!.keys[0].paths[0].id, oe.native!.mask!.keys[0].paths[0].anchors[0].id], ['0', '7', '12']);
  // A format 8 file cannot carry an editable mask (it is dropped as unknown, never trusted).
  const d8 = JSON.parse(text);
  d8.version = 8;
  const back8 = parseProject(JSON.stringify(d8));
  assert.equal((back8.tracks.flatMap((t) => t.events).find((x) => x.type === 'video') as VideoEvent).panCrop.mask, undefined);
});

/** A 32-bit RIFF chunk as Pan/Crop records hold them (4-byte steps). */
function chunk(name: string, body: Uint8Array): Uint8Array {
  const pad = (4 - (body.length % 4)) % 4;
  const out = new Uint8Array(8 + body.length + pad);
  out.set([...name].map((c) => c.charCodeAt(0)), 0);
  new DataView(out.buffer).setUint32(4, body.length, true);
  out.set(body, 8);
  return out;
}
const list = (type: string, ...kids: Uint8Array[]) => chunk('LIST', concat(new Uint8Array([...type].map((c) => c.charCodeAt(0))), ...kids));
function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
function rec(size: number, f: (v: DataView) => void): Uint8Array {
  const b = new Uint8Array(size);
  f(new DataView(b.buffer));
  return b;
}

test('the native reader keeps 64-bit ids and times exactly and marks what its bounds leave out', () => {
  const big = 9007199254740993n; // 2^53 + 1: not a JavaScript number
  const anc = (id: bigint, x: number) => chunk('ANCP', rec(0x40, (v) => { v.setBigInt64(0, id, true); v.setFloat64(8, x, true); v.setFloat64(16, 5, true); for (const o of [0x18, 0x28]) { v.setFloat64(o, x, true); v.setFloat64(o + 8, 5, true); } v.setInt32(0x38, -1, true); }));
  const path = list('PATH', chunk('PTHB', rec(0x30, (v) => { v.setBigInt64(0, -5n, true); v.setFloat64(0x10, 0.02, true); v.setUint32(0x18, 3, true); v.setInt32(0x1c, 3, true); v.setFloat64(0x20, 1, true); v.setInt32(0x28, 1, true); })), list('ANCL', anc(big, 1), anc(big + 1n, 2), anc(-big, 3)));
  const key = list('MSKK', chunk('MSKB', rec(0x18, (v) => { v.setBigInt64(0, 123456789012345678n, true); v.setUint32(0x10, 4, true); })), list('PTHL', path));
  const body = concat(key, chunk('ANCP', new Uint8Array(4)));
  const m = maskList(new Block(body, 0, body.length), true, false)!;
  assert.equal(m.keys[0].time, '123456789012345678');
  assert.equal(m.keys[0].paths[0].id, '-5');
  assert.deepEqual(m.keys[0].paths[0].anchors.map((a) => a.id), ['9007199254740993', '9007199254740994', '-9007199254740993']);
  assert.equal(m.truncated, undefined, 'a stray short record outside a path list is not part of the mask');
  // A short anchor inside a path is: kept out, and the mask says it is incomplete.
  const short = list('PATH', chunk('PTHB', rec(0x30, () => {})), list('ANCL', anc(1n, 1), chunk('ANCP', new Uint8Array(8))));
  const k2 = list('MSKK', chunk('MSKB', rec(0x18, () => {})), list('PTHL', short));
  const m2 = maskList(new Block(k2, 0, k2.length), false, false)!;
  assert.equal(m2.truncated, true);
  assert.equal(m2.keys[0].paths[0].anchors.length, 1);
});

const nativeMask = (over: Partial<NativeMask['keys'][number]['paths'][number]> = {}, time = '0'): NativeMask => ({
  enabled: true, applyToFx: true, keys: [{ time, curve: 4, paths: [{ id: '9007199254740993', closed: true, antialias: true, mode: 2, opacity: 0.5, feather: 1, featherAmount: 0.05, flags: 3, anchors: [
    { id: '1', x: 10, y: 10, inX: 10, inY: 10, outX: 10, outY: 10, kind: -1 },
    { id: '2', x: 100, y: 10, inX: 90, inY: 5, outX: 110, outY: 15, kind: 1 },
    { id: '3', x: 50, y: 80, inX: 60, inY: 80, outX: 40, outY: 80, kind: 2 },
  ], ...over }] }],
});

test('native → editable: handles become relative, kinds, modes, feathering and Apply to FX carry; ids stay exact; keys at the event\'s animation time', () => {
  const r = mapNativeMask(nativeMask(), 1000)!;
  assert.deepEqual(r.notes, []);
  const k = r.mask.keys[0];
  assert.equal(k.time, 1000);
  assert.equal(k.interp, 'smooth');
  const p = k.paths[0];
  assert.deepEqual([p.id, p.mode, p.opacity, p.feather, p.featherAmount, p.antialias, r.mask.applyToFx], ['9007199254740993', 'negative', 0.5, 'in', 0.05, true, true]);
  assert.deepEqual(p.anchors.map((a) => [a.kind, a.ix, a.iy, a.ox, a.oy]), [['corner', 0, 0, 0, 0], ['smooth', -10, -5, 10, 5], ['even', 10, 0, -10, 0]]);
  // 1 s later in native units: 10,000,000 → 141,120,000 ticks.
  assert.equal(mapNativeMask(nativeMask({}, '10000000'), 0)!.mask.keys[0].time, S);
  // Older layout: below-zero fields from their older encoding.
  const old = mapNativeMask(nativeMask({ mode: -1, flags: 7, feather: -1, featherAmount: -0.04, opacity: -1 }), 0)!;
  assert.deepEqual([old.mask.keys[0].paths[0].mode, old.mask.keys[0].paths[0].feather, old.mask.keys[0].paths[0].featherAmount, old.mask.keys[0].paths[0].opacity, old.notes], ['negative', 'in', 0.04, 1, ['older-layout']]);
  // Changing anchors between keys: reported, held.
  const two: NativeMask = { ...nativeMask(), keys: [...nativeMask().keys, { time: '5000000', curve: 0, paths: [{ ...nativeMask().keys[0].paths[0], anchors: nativeMask().keys[0].paths[0].anchors.slice(1) }] }] };
  assert.deepEqual(mapNativeMask(two, 0)!.notes, ['topology']);
  assert.equal(mapNativeMask({ ...nativeMask(), keys: [{ time: '0', curve: 0, paths: [] }] }, 0), null);
  assert.deepEqual(mapNativeMask({ ...nativeMask(), truncated: true }, 0)!.notes, ['truncated']);
});

test('mask findings: applied, recovered, switched off, removed by the user, kept beside the event\'s own mask', () => {
  const n = nativeMask();
  const m = mapNativeMask(n, 0)!.mask;
  assert.equal(maskFindings({ ...n, mapped: 'import' }, m)[0].code, 'pan-mask-mapped');
  assert.equal(maskFindings({ ...n, mapped: 'import' }, m)[0].status, 'implemented');
  assert.equal(maskFindings({ ...n, mapped: 'recovered' }, m)[0].code, 'pan-mask-recovered');
  assert.equal(maskFindings({ ...n, mapped: 'import' }, { ...m, enabled: false })[0].code, 'pan-mask-off');
  assert.equal(maskFindings({ ...n, mapped: 'import' }, undefined)[0].code, 'pan-mask-removed');
  assert.equal(maskFindings(n, undefined)[0].code, 'pan-mask');
  assert.equal(maskFindings(n, m)[0].code, 'pan-mask-own');
  assert.deepEqual(maskFindings({ ...n, mapped: 'import', mappedNotes: ['topology'] }, m).map((f) => f.status), ['partial', 'partial']);
});

const FLIPPY = new URL('./e2e/media/veg/THE%20EPICNESS%20OF%20FLIPPY%20VEG%20FILE.veg', import.meta.url);

test('THE EPICNESS OF FLIPPY: its 7 masks are applied at import, as read (6 × 17 anchors feathered both ways by 2 %, 1 × 59 anchors feathered out by 3 %)', { skip: !existsSync(FLIPPY) && 'private fixture not present' }, () => {
  const { project, report } = importVeg(readVeg(new Uint8Array(readFileSync(FLIPPY))), 'THE EPICNESS OF FLIPPY VEG FILE.veg');
  const masked = project.tracks.flatMap((t) => t.events).filter((e): e is VideoEvent => e.type === 'video' && !!e.panCrop.mask);
  assert.equal(masked.length, 7);
  const shapes = masked.map((e) => { const p = e.panCrop.mask!.keys[0].paths[0]; return `${p.anchors.length} ${p.feather} ${p.featherAmount} ${p.mode} ${p.closed} ${p.antialias}`; }).sort();
  assert.deepEqual(shapes, [...Array(6).fill('17 both 0.02 positive true true'), '59 out 0.03 positive true true'].sort());
  for (const e of masked) {
    assert.equal(e.native!.mask!.mapped, 'import');
    assert.equal(e.panCrop.mask!.keys.length, 1);
    assert.equal(e.panCrop.mask!.keys[0].time, e.offset, 'the key sits at the event\'s animation origin');
    assert.equal(e.panCrop.mask!.applyToFx, false);
    const st = maskAt(e.panCrop, e.offset, [480, 360])!;
    const c = maskCoverage(st, [480, 360], 480, 360);
    let sum = 0;
    for (const v of c.data) sum += v;
    assert.ok(sum > 100 && sum < 480 * 360 / 2, `a region of the picture is kept (${sum.toFixed(0)} px)`);
  }
  const count = (items: { code: string; count: number }[], code: string) => items.filter((i) => i.code === code).reduce((n, i) => n + i.count, 0);
  assert.equal(count(report.items, 'pan-mask-mapped'), 7);
  assert.equal(report.items.some((i) => i.code === 'pan-mask'), false, 'nothing reported as kept unapplied');
  const back = parseProject(serializeProject(project, 'test'));
  assert.deepEqual(back, project);
  assert.equal(count(currentCompatibility(back)!.items, 'pan-mask-mapped'), 7);
  assert.ok(flattenPath(masked[0].panCrop.mask!.keys[0].paths[0], 0.25).length >= 34);
});

// 0.2.3 resource optimization: the coverage is computed inside each path's window only. The
// reference below is the whole-picture computation it replaced; the two must agree exactly.
import { MAX_FEATHER as MAXF, activePath as active, featherSigma as sigmaOf, fillPolygon as fill, flattenPath as flatten, maskCoverage as coverage, type MaskState as State } from '../src/core/mask.ts';

/** The blur over the whole picture, as maskCoverage did it before it worked inside windows (an independent copy). */
function wholePictureBlur(data: Float32Array, w: number, h: number, sigma: number): void {
  if (!(sigma > 0.2)) return;
  const wIdeal = Math.sqrt((12 * sigma * sigma) / 3 + 1);
  let wl = Math.floor(wIdeal);
  if (wl % 2 === 0) wl--;
  const m = Math.round((12 * sigma * sigma - 3 * wl * wl - 12 * wl - 9) / (-4 * wl - 4));
  const sizes = [0, 1, 2].map((i) => (i < m ? wl : wl + 2));
  const line = new Float32Array(Math.max(w, h)), tmp = new Float32Array(Math.max(w, h));
  const box = (n: number, r: number) => {
    let sum = 0;
    for (let i = 0; i < Math.min(r, n); i++) sum += line[i];
    const k = 1 / (2 * r + 1);
    for (let i = 0; i < n; i++) { if (i + r < n) sum += line[i + r]; if (i - r - 1 >= 0) sum -= line[i - r - 1]; tmp[i] = sum * k; }
    line.set(tmp.subarray(0, n));
  };
  for (let y = 0; y < h; y++) { for (let x = 0; x < w; x++) line[x] = data[y * w + x]; for (const s of sizes) box(w, (s - 1) >> 1); for (let x = 0; x < w; x++) data[y * w + x] = line[x]; }
  for (let x = 0; x < w; x++) { for (let y = 0; y < h; y++) line[y] = data[y * w + x]; for (const s of sizes) box(h, (s - 1) >> 1); for (let y = 0; y < h; y++) data[y * w + x] = line[y]; }
}

function wholePictureCoverage(state: State, src: [number, number], w: number, h: number): Float32Array {
  const sx = w / src[0], sy = h / src[1];
  const out = new Float32Array(w * h), tmp = new Float32Array(w * h);
  let first = true;
  for (const p of state.paths) {
    if (!active(p)) continue;
    const negative = p.mode === 'negative';
    if (first && negative) out.fill(1);
    first = false;
    if (!(p.opacity > 0)) continue;
    const poly = flatten(p, 0.2 / Math.max(sx, sy, 1e-9));
    for (let i = 0; i < poly.length; i += 2) { poly[i] *= sx; poly[i + 1] *= sy; }
    tmp.fill(0);
    fill(poly, tmp, w, h, p.antialias ? 8 : 1);
    const reach = p.feather === 'none' ? 0 : Math.max(0, Math.min(MAXF, p.featherAmount)) * state.featherBase * Math.min(sx, sy);
    if (reach > 0) {
      wholePictureBlur(tmp, w, h, sigmaOf(reach));
      if (p.feather === 'out') for (let i = 0; i < tmp.length; i++) tmp[i] = Math.min(1, 2 * tmp[i]);
      else if (p.feather === 'in') for (let i = 0; i < tmp.length; i++) tmp[i] = Math.max(0, 2 * tmp[i] - 1);
    }
    const o = Math.min(1, p.opacity);
    if (negative) for (let i = 0; i < out.length; i++) { const v = out[i] - tmp[i] * o; out[i] = v < 0 ? 0 : v; }
    else for (let i = 0; i < out.length; i++) { const v = out[i] + tmp[i] * o; out[i] = v > 1 ? 1 : v; }
  }
  return out;
}

test('coverage inside each path\'s window equals the whole-picture computation (random paths, feathers, modes, partly off the picture): same 8-bit coverage, differences below 1e-6', () => {
  let seed = 12345;
  const rnd = () => { seed = (seed * 1103515245 + 12345) >>> 0; return seed / 2 ** 32; };
  const pick = <T,>(a: readonly T[]): T => a[Math.floor(rnd() * a.length)];
  for (let trial = 0; trial < 40; trial++) {
    const src: [number, number] = [320 + Math.floor(rnd() * 400), 180 + Math.floor(rnd() * 300)];
    const paths: MaskPath[] = [];
    for (let k = 0, n = 1 + Math.floor(rnd() * 4); k < n; k++) {
      const x0 = rnd() * src[0] * 1.4 - src[0] * 0.2, y0 = rnd() * src[1] * 1.4 - src[1] * 0.2;
      const shape = pick(['rect', 'ellipse'] as const);
      const base = shape === 'rect' ? rectanglePath(`p${k}`, x0, y0, x0 + 1 + rnd() * src[0] * 0.6, y0 + 1 + rnd() * src[1] * 0.6) : ellipsePath(`p${k}`, x0, y0, x0 + 2 + rnd() * src[0] * 0.6, y0 + 2 + rnd() * src[1] * 0.6);
      paths.push({ ...base, mode: pick(['positive', 'negative', 'positive'] as const), feather: pick(['none', 'in', 'out', 'both'] as const), featherAmount: rnd() * 0.3, opacity: pick([1, 0.5, rnd()]), antialias: rnd() < 0.8 });
    }
    const state: State = { applyToFx: false, paths, featherBase: Math.min(src[0], src[1]) };
    const w = Math.round(src[0] * pick([1, 0.5, 0.75])), h = Math.round(src[1] * pick([1, 0.5, 0.75]));
    const got = coverage(state, src, w, h).data;
    const want = wholePictureCoverage(state, src, w, h);
    // Inside the window the arithmetic is the same; outside it the whole-picture running sums can
    // leave rounding residue (around 1e-8) where the windowed computation has exact zeros.
    let maxDiff = 0, bytes = 0;
    for (let i = 0; i < want.length; i++) {
      maxDiff = Math.max(maxDiff, Math.abs(got[i] - want[i]));
      if (Math.round(got[i] * 255) !== Math.round(want[i] * 255)) bytes++;
    }
    assert.ok(maxDiff < 1e-6, `trial ${trial}: largest difference ${maxDiff}`);
    assert.equal(bytes, 0, `trial ${trial}: ${bytes} pixels differ once stored as 8-bit coverage`);
  }
});
