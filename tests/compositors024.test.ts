/**
 * 0.2.4 custom compositors (Displacement Map, Height Map, Bump Map): the
 * reference's geometry on labeled coordinate grids (direction, reach, edges,
 * neutral values, alpha, inputs flipped, Level), Height Map's slopes and
 * smoothing, Bump Map's lighting, persistence (format 10 only), editing and
 * the native catalog's treatment of VEGAS's legacy compositor classes.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPOSITOR_INFO, compositePicture, compositorNumbers, createCompositor, heightSigma, heightTaps, smoothPass, type CompositorKind } from '../src/core/compositors.ts';
import { bumpLight, effectInfo, type Picture, type BumpMapParams } from '../src/core/effects.ts';
import type { Params } from '../src/core/params.ts';
import { createProject, type Project } from '../src/core/model.ts';
import { duplicateTrack, setTrack } from '../src/core/edit.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { compositorIdentity } from '../src/core/veg/catalog.ts';
import { componentById } from '../src/core/components.ts';

const W = 64;
const H = 40;

/** A labeled grid: red = x / 255, green = y / 255 (pixel indices), opaque. */
function grid(w = W, h = H): Picture {
  const px = new Float64Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([x / 255, y / 255, 0.5, 1], (y * w + x) * 4);
  return { w, h, px };
}
/** A uniform map of straight color `c` (premultiplied by its alpha). */
function uniform(c: [number, number, number, number], w = W, h = H): Picture {
  const px = new Float64Array(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set([c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]], i * 4);
  return { w, h, px };
}
const at = (img: Picture, x: number, y: number) => Array.from(img.px.subarray((y * img.w + x) * 4, (y * img.w + x) * 4 + 4));
const run = (kind: CompositorKind, q: Params, below: Picture, map: Picture, level = 1) => compositePicture(kind, { ...COMPOSITOR_INFO[kind].defaults, ...q }, below, map, level);
const close = (a: number, b: number, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} vs ${b}`);

test('Displacement Map: 128 gray and a transparent map leave the picture exactly as it is', () => {
  const g = grid();
  for (const map of [uniform([128 / 255, 128 / 255, 128 / 255, 1]), uniform([1, 1, 1, 0])]) {
    const out = run('displacement-map', { scaleH: 0.5, scaleV: 0.5 }, g, map);
    assert.deepEqual(Array.from(out.px), Array.from(g.px));
  }
});

test('Displacement Map: brighter brings pixels from the right and from below, by the reach', () => {
  const g = grid();
  // Red 255: (255 − 128) / 128 of 10 % of the width = 0.9921875 × 6.4 px.
  const reach = (127 / 128) * 0.1 * W;
  const out = run('displacement-map', { scaleH: 0.1, scaleV: 0 }, g, uniform([1, 128 / 255, 0, 1]));
  for (const x of [0, 10, 30]) close(at(out, x, 5)[0] * 255, x + reach, 1e-9);
  const down = run('displacement-map', { scaleH: 0, scaleV: 0.25 }, g, uniform([128 / 255, 1, 0, 1]));
  close(at(down, 7, 3)[1] * 255, 3 + (127 / 128) * 0.25 * H);
  // Darker: from the left / above; inverted axes go the other way.
  const left = run('displacement-map', { scaleH: 0.1, scaleV: 0 }, g, uniform([0, 0, 0, 1]));
  close(at(left, 30, 5)[0] * 255, 30 - 0.1 * W);
  const inv = run('displacement-map', { scaleH: 0.1, scaleV: 0, xInvert: true }, g, uniform([1, 0, 0, 1]));
  close(at(inv, 30, 5)[0] * 255, 30 - reach);
});

test('Displacement Map: outside the frame is transparent, or tiled with Wrap pixels around', () => {
  const g = grid();
  const map = uniform([1, 128 / 255, 0, 1]);
  const out = run('displacement-map', { scaleH: 0.5, scaleV: 0 }, g, map);
  assert.deepEqual(at(out, W - 1, 0), [0, 0, 0, 0]);
  const wrapped = run('displacement-map', { scaleH: 1, scaleV: 0, edge: 'wrap' }, g, uniform([0, 128 / 255, 0, 1]));
  // Black moves a whole width: every pixel shows itself again.
  for (const x of [0, 17, W - 1]) close(at(wrapped, x, 2)[0], g.px[(2 * W + x) * 4]);
});

test('Displacement Map: channels choose the axes; alpha scales; flipped inputs swap the roles', () => {
  const g = grid();
  // Blue 255 across.
  const blue = run('displacement-map', { scaleH: 0.1, scaleV: 0, xChannel: 'blue' }, g, uniform([0, 0, 1, 1]));
  close(at(blue, 10, 1)[0] * 255, 10 + (127 / 128) * 0.1 * W);
  // Half alpha with "alpha scales": half the move (relative to 128 gray).
  const half = run('displacement-map', { scaleH: 0.2, scaleV: 0, alphaScales: true }, g, uniform([1, 0.5, 0, 0.5]));
  const full = (255 * (128 / 255 + (1 - 128 / 255) * 0.5) - 128) / 128;
  close(at(half, 10, 1)[0] * 255, 10 + full * 0.2 * W);
  // Without it, the straight color moves fully.
  const straight = run('displacement-map', { scaleH: 0.2, scaleV: 0 }, g, uniform([1, 0.5, 0, 0.5]));
  close(at(straight, 10, 1)[0] * 255, 10 + (127 / 128) * 0.2 * W);
  // Flip: the track's picture (the grid) is drawn as what is below (uniform white) guides it.
  const flipped = run('displacement-map', { scaleH: 0.1, scaleV: 0, flip: true }, uniform([1, 1, 1, 1]), g);
  close(at(flipped, 20, 4)[0] * 255, 20 + (127 / 128) * 0.1 * W);
});

test('Level mixes the result with what is below; 0 leaves it exactly', () => {
  const g = grid();
  const map = uniform([1, 1, 1, 1]);
  assert.deepEqual(Array.from(run('displacement-map', { scaleH: 0.3 }, g, map, 0).px), Array.from(g.px));
  const full = run('displacement-map', { scaleH: 0.3, scaleV: 0 }, g, map, 1);
  const half = run('displacement-map', { scaleH: 0.3, scaleV: 0 }, g, map, 0.5);
  close(at(half, 5, 5)[0], (at(full, 5, 5)[0] + at(g, 5, 5)[0]) / 2);
});

test('Height Map: a flat surface moves nothing; a slope moves pixels by depth × slope', () => {
  const g = grid();
  assert.deepEqual(Array.from(run('height-map', { elevation: 0.5 }, g, uniform([0.6, 0.6, 0.6, 1])).px), Array.from(g.px));
  // Heights rising across: intensity = x / (W − 1) (the map's red, green and blue alike).
  const px = new Float64Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = x / (W - 1); px.set([v, v, v, 1], (y * W + x) * 4); }
  const ramp: Picture = { w: W, h: H, px };
  const q = { amplitude: 0.1, elevation: 0.2, heightScale: 1, smoothness: 1 };
  const out = run('height-map', q, g, ramp);
  const L = Math.max(W, H);
  // In the middle, smoothing a straight ramp keeps it straight: slope = amplitude·L / (W − 1).
  const x = 32;
  const slope = (0.1 * L) / (W - 1);
  const depth = (x / (W - 1)) * 0.1 * L + 0.2 * L;
  close(at(out, x, 20)[0] * 255, x + slope * depth, 1e-6);
  // Inverted: the slope reverses.
  const inv = run('height-map', { ...q, invert: true }, g, ramp);
  close(at(inv, x, 20)[0] * 255, x - slope * ((1 - x / (W - 1)) * 0.1 * L + 0.2 * L), 1e-6);
});

test('Height Map: smoothing is a Gaussian of four box passes\' variance, normalized, edges held', () => {
  assert.equal(heightSigma(14, [1920, 1080]), Math.sqrt((4 * (75 * 75 - 1)) / 12));
  assert.equal(heightSigma(1, [64, 40]), Math.sqrt((4 * (3 * 3 - 1)) / 12));
  assert.ok(heightTaps(400).n <= 128);
  const flat = new Float64Array(50).fill(0.3);
  smoothPass(flat, 10, 5, 3, true).forEach((v) => close(v, 0.3, 1e-12));
});

test('Bump Map (compositor): the map\'s bumps light what is below, with the Video FX\'s lighting', () => {
  const g = grid();
  const q = COMPOSITOR_INFO['bump-map'].defaults as unknown as BumpMapParams;
  const out = run('bump-map', {}, g, uniform([0.2, 0.7, 0.1, 1]));
  const { diffuse, specular } = bumpLight(() => 0.7, 10.5, 10.5, W, H, q);
  const k = q.ambience + 4 * q.intensity * diffuse;
  const add = 4 * q.intensity * specular;
  close(at(out, 10, 10)[0], Math.min(1, (10 / 255) * k + add));
  // A map with bumps changes the light where it slopes.
  const bumps = grid();
  const lit = run('bump-map', { channel: 'red', height: 1 }, uniform([0.5, 0.5, 0.5, 1]), bumps);
  assert.notEqual(at(lit, 20, 10)[0], at(run('bump-map', { channel: 'red', height: 1 }, uniform([0.5, 0.5, 0.5, 1]), uniform([0.5, 0.5, 0.5, 1])), 20, 10)[0]);
});

test('Numbers: reach in frame pixels, signed by invert; Height Map in frame pixels of the longer side', () => {
  const n = compositorNumbers('displacement-map', { ...COMPOSITOR_INFO['displacement-map'].defaults, scaleH: 0.2, yInvert: true }, [1920, 1080]);
  assert.deepEqual(n.a.slice(0, 2), [384, -108]);
  const hn = compositorNumbers('height-map', COMPOSITOR_INFO['height-map'].defaults, [1920, 1080]);
  assert.deepEqual(hn.c.slice(0, 3), [192, 192, 1]);
});

test('Compositors are components with presets, edited through the effect windows as compositor:<kind>', () => {
  for (const k of ['displacement-map', 'height-map', 'bump-map'] as const) {
    const c = componentById(`compositor:${k}`, 'compositor');
    assert.ok(c && c.presets.length >= 4, k);
    assert.equal(effectInfo(`compositor:${k}`).name, COMPOSITOR_INFO[k].name);
  }
  // The Video FX Bump Map keeps its own id.
  assert.equal(componentById('bump-map')?.type, 'video-fx');
});

function withCompositor(): Project {
  let p = createProject();
  const v = p.tracks.find((t) => t.type === 'video')!;
  p = setTrack(p, v.id, { compositor: { ...createCompositor('height-map', 'c1', { smoothness: 5 }), anim: { amplitude: [{ time: 0, interp: 'linear', value: 0.1 }, { time: 141_120_000, interp: 'linear', value: 0.3 }] } } });
  return p;
}

test('Persistence: format 10 keeps the compositor (kind, values, keyframes, bypass); older formats refuse it', () => {
  const p = withCompositor();
  const back = parseProjectFile(serializeProject(p, 'test')).project;
  const t = back.tracks.find((x) => x.type === 'video')!;
  assert.equal(t.compositor?.kind, 'height-map');
  assert.equal(t.compositor?.params.smoothness, 5);
  assert.equal(t.compositor?.anim?.amplitude.length, 2);
  const json = JSON.parse(serializeProject(p, 'test'));
  json.version = 9;
  assert.throws(() => parseProjectFile(JSON.stringify(json)), /compositor/);
  // Out-of-range values are clamped, unknown fields dropped.
  const bad = JSON.parse(serializeProject(p, 'test'));
  const vt = bad.project.tracks.find((x: { type: string }) => x.type === 'video');
  vt.compositor.params = { smoothness: 99, amplitude: -3, bogus: 1 };
  const fixed = parseProjectFile(JSON.stringify(bad)).project.tracks.find((x) => x.type === 'video')!.compositor!;
  assert.equal(fixed.params.smoothness, 31);
  assert.equal(fixed.params.amplitude, 0);
  assert.ok(!('bogus' in fixed.params));
});

test('Editing: only video tracks keep a compositor; duplicating a track copies it with a new id', () => {
  let p = withCompositor();
  const a = p.tracks.find((t) => t.type === 'audio')!;
  p = setTrack(p, a.id, { compositor: createCompositor('displacement-map', 'x') });
  assert.equal(p.tracks.find((t) => t.id === a.id)!.compositor, undefined);
  const v = p.tracks.find((t) => t.type === 'video')!;
  const r = duplicateTrack(p, v.id);
  const copy = r.project.tracks.find((t) => t.id === r.trackId)!;
  assert.equal(copy.compositor?.kind, 'height-map');
  assert.notEqual(copy.compositor?.id, v.compositor?.id);
});

test('Native: VEGAS\'s legacy compositor classes are identified but never applied with guessed settings', () => {
  const d = compositorIdentity('A0EA25A6-851F-481D-ABE4-9359422497C2');
  assert.equal(d?.compositor, 'displacement-map');
  assert.ok(!d?.settingsKnown && !d?.mode);
  assert.equal(compositorIdentity('784AC605-39D0-4AA0-9CEF-1BD943BA4442')?.compositor, 'height-map');
});
