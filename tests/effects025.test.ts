/**
 * 0.2.5's Video FX as models: defaults that change nothing, presets in range, the effects that
 * replaced older ones, settings that follow others, Picture in Picture's geometry and what its
 * handles on the preview write, and the pixel rules that can be stated exactly. (GPU against CPU:
 * `tests/browser/effects.ts`; Deform against VEGAS's render: `tests/e2e/check_v025.py`.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyImage, createEffect, effectAt, EFFECT_INFO, EFFECT_SINCE, isRetired, upgradeEffect, type Effect, type Picture } from '../src/core/effects.ts';
import { KINDS_025, PIP_CORNERS, RETIRED, REVISED, linkedParams, pipQuad } from '../src/core/effects025Info.ts';
import { REVISED_026 } from '../src/core/effects026Info.ts';
import { COMPONENTS, componentById, componentsOf } from '../src/core/components.ts';
import { dragPip, effectSpace, pipHandles, pipOutline, through, trackMatrix } from '../src/core/pipEdit.ts';
import { insertGenerator, updateEvent } from '../src/core/edit.ts';
import { sourceSize, type Project, type VideoEvent } from '../src/core/model.ts';
import { createProject } from '../src/core/model.ts';
import { defaultPanCrop } from '../src/core/pancrop.ts';
import { createMotion } from '../src/core/motion.ts';
import type { Params } from '../src/core/params.ts';
import { FORMAT_VERSION, parseProjectFile, serializeProject } from '../src/core/projectFile.ts';

const [W, H] = [48, 32];
/** A premultiplied test picture: a gradient with a hard edge and a half-transparent corner. */
const picture = () => {
  const px = new Float64Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const a = x < 8 && y < 8 ? 0.5 : 1;
    const c = [x / (W - 1), y / (H - 1), x > W / 2 ? 0.9 : 0.2];
    for (let k = 0; k < 3; k++) px[(y * W + x) * 4 + k] = c[k] * a;
    px[(y * W + x) * 4 + 3] = a;
  }
  return { w: W, h: H, px };
};
const worst = (a: Picture, b: Picture) => { let m = 0; for (let i = 0; i < a.px.length; i++) m = Math.max(m, Math.abs(a.px[i] - b.px[i])); return m; };
const fx = (kind: string, params: Params = {}) => createEffect(kind as Effect['kind'], params as never);
const P = (f: Effect) => f.params as unknown as Params;
const near = (a: readonly number[], b: readonly number[], e = 1e-6) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= e);

test('Every new effect: an identity, a place in the catalog, presets in range, saved in format 11 and refused before', () => {
  assert.equal(KINDS_025.length, 17);
  for (const kind of KINDS_025) {
    const c = componentById(kind, 'video-fx')!;
    assert.ok(c && !!c.retired === isRetired(kind) && c.description.length > 20, kind);
    assert.equal(EFFECT_SINCE[kind], 11, kind);
    for (const preset of c.presets) {
      const e = fx(kind, preset.params);
      for (const [id, v] of Object.entries(preset.params)) assert.deepEqual(P(e)[id], v, `${kind}, ${preset.name}, ${id}: within its control's range`);
    }
    const p = insertGenerator(createProject(), 'solid-color', 0);
    const q = updateEvent<VideoEvent>(p.project, p.id, (e) => ({ ...e, effects: [fx(kind)] }));
    const text = serializeProject(q, 'test');
    assert.deepEqual(parseProjectFile(text).project, q);
    const old = JSON.parse(text); old.version = 10;
    assert.throws(() => parseProjectFile(JSON.stringify(old)), /kind/, `${kind} is not in format 10`);
  }
  assert.ok(!COMPONENTS.some((c) => c.presets.some((x) => /Add Sources|Real/.test(x.name) && c.id.startsWith('deform'))), 'no personal preset in the factory library');
});

test('Defaults and "Reset to None" change nothing where the effect has a neutral setting', () => {
  const src = picture();
  for (const kind of ['deform-2', 'picture-in-picture', 'crop', 'levels', 'brightness-contrast', 'color-corrector', 'channel-blend']) {
    const c = componentById(kind, 'video-fx')!;
    const none = c.presets.find((x) => x.name === 'Reset to None' || x.name === 'Whole Frame') ?? c.presets[0];
    assert.ok(worst(applyImage(src, fx(kind, none.params)), src) < 1e-6, `${kind}: ${none.name}`);
  }
  const none = componentById('deform-2', 'video-fx')!.presets.find((x) => x.name === 'Reset to None')!;
  const e = P(fx('deform-2', none.params));
  assert.deepEqual([e.amount, e.centerImage], [0, true]);
  assert.ok(['shearHorizontal', 'shearVertical', 'squeezeTop', 'squeezeBottom', 'squeezeLeft', 'squeezeRight', 'curveTop', 'curveBottom', 'curveLeft', 'curveRight'].every((k) => e[k] === 0));
});

test('Effects that were replaced render projects as before and are not offered; the current version comes on request', () => {
  assert.deepEqual([...RETIRED].sort(), Object.keys(REVISED).sort());
  const offered = new Set(componentsOf('video-fx').map((c) => c.id));
  for (const [old, now] of Object.entries(REVISED)) {
    const latest = REVISED_026[now] ?? now;
    assert.ok(isRetired(old) && !isRetired(latest) && !offered.has(old) && offered.has(latest), old);
    assert.ok(/\(0\.2\.[24]\)/.test(EFFECT_INFO[old as Effect['kind']].name), 'its name says which version it is');
    const e = { ...fx(old), bypass: true };
    const up = upgradeEffect(e, 0);
    assert.deepEqual([up.id, up.kind, up.bypass], [e.id, latest, true]);
  }
  // Deform keeps every setting and keyframe.
  const d = { ...fx('deform', { amount: 0.5, curveTop: 0.25 }), anim: { amount: [{ time: 0, interp: 'linear', value: 0 }, { time: 100, interp: 'linear', value: 1 }] } } as Effect;
  const up = upgradeEffect(d, 50);
  assert.deepEqual([P(up).amount, P(up).curveTop, up.anim], [0.5, 0.25, d.anim]);
  assert.equal(upgradeEffect(up, 0), up, 'a current effect stays as it is');
});

test('Picture in Picture: corners of every mode; the picture lands between them', () => {
  const quad = pipQuad({ mode: 'fixed-shape', location: [0.25, 0.75], scaleX: 0.5, scaleY: 9, angle: 0, shear: 9 }, 160, 90);
  assert.ok(near(quad.flat(), [0, 0.5, 0.5, 0.5, 0, 1, 0.5, 1]), 'Fixed Shape has one scale and no slant');
  const turned = pipQuad({ mode: 'fixed-shape', location: [0.5, 0.5], scaleX: 1, angle: 90 }, 100, 100);
  assert.ok(near(turned.flat(), [1, 0, 1, 1, 0, 0, 0, 1], 1e-9), 'clockwise: the top left goes to the top right');
  const slant = pipQuad({ mode: 'parallelogram', location: [0.5, 0.5], scaleX: 1, scaleY: 0.5, angle: 0, shear: 0.5 }, 100, 100);
  assert.ok(near(slant.flat(), [0, 0, 1, 0.5, 0, 0.5, 1, 1]), 'the right side lower by half the width');
  // Pixels: half size in the lower right quarter, at half opacity.
  const src = { w: 40, h: 40, px: new Float64Array(40 * 40 * 4).fill(1) };
  const out = applyImage(src, fx('picture-in-picture', { location: [0.75, 0.75], scaleX: 0.5, scaleY: 0.5, opacity: 0.5 }));
  const at = (x: number, y: number) => out.px[(y * 40 + x) * 4 + 3];
  assert.deepEqual([at(5, 5), at(30, 30), at(21, 39)].map((v) => Math.round(v * 100) / 100), [0, 0.5, 0.5]);
  // Free Form: a picture pinned to a trapezoid covers it and nothing else.
  const trapezoid = applyImage(src, fx('picture-in-picture', { mode: 'free-form', topLeft: [0.25, 0], topRight: [0.75, 0], bottomLeft: [0, 1], bottomRight: [1, 1] }));
  const t = (x: number, y: number) => trapezoid.px[(y * 40 + x) * 4 + 3];
  assert.ok(t(20, 20) > 0.99 && t(2, 2) === 0 && t(38, 2) === 0 && t(3, 37) > 0.99);
});

test('Picture in Picture modes: changing the mode keeps the picture where it is', () => {
  const q: Params = { ...P(fx('picture-in-picture', { mode: 'parallelogram', location: [0.3, 0.6], scaleX: 0.4, scaleY: 0.7, angle: 33, shear: 0.2 })) };
  const free = { ...q, ...linkedParams('picture-in-picture', q, { mode: 'free-form' }, 1280, 720) } as Params;
  assert.ok(near(pipQuad(free, 1280, 720).flat(), pipQuad(q, 1280, 720).flat(), 2e-6));
  const back = { ...free, ...linkedParams('picture-in-picture', free, { mode: 'parallelogram' }, 1280, 720) } as Params;
  assert.ok(near(pipQuad(back, 1280, 720).flat(), pipQuad(q, 1280, 720).flat(), 1e-3), 'a parallelogram comes back as it was');
});

test('Crop: the anchor stays where it is when the crop changes', () => {
  const before: Params = { ...P(fx('crop', { xCrop: 1, yCrop: 1, location: [0.5, 0.5], anchor: 'top-left' })) };
  const patch = linkedParams('crop', before, { xCrop: 0.5 }, 1920, 1080);
  assert.deepEqual(patch.location, [0.25, 0.5], 'the left side stays');
  assert.deepEqual(linkedParams('crop', { ...before, anchor: 'center' }, { xCrop: 0.5 }, 1920, 1080).location, [0.5, 0.5]);
  assert.equal(linkedParams('crop', before, { location: [0.1, 0.1] }, 1920, 1080).xCrop, undefined);
});

test('The modes the handles know are the effect\'s own', () => {
  const modes = EFFECT_INFO['picture-in-picture'].params.find((d) => d.id === 'mode') as unknown as { options: { value: string }[] };
  const handles = Object.fromEntries(modes.options.map((o) => { const q = P(fx('picture-in-picture', { mode: o.value })); assert.equal(q.mode, o.value); return [o.value, pipHandles(q, 100, 100).length]; }));
  assert.deepEqual(handles, { 'fixed-shape': 4, parallelogram: 8, 'free-form': 4 }, 'sides only where each way sizes on its own');
});

test('Handles on the preview write the effect\'s own settings: moving, sizing, turning, corners', () => {
  const [w, h] = [1280, 720];
  const q: Params = { ...P(fx('picture-in-picture', { location: [0.5, 0.5], scaleX: 0.5, scaleY: 0.5 })) };
  assert.deepEqual(dragPip('move', q, w, h, [640, 360], [768, 288]), { location: [0.6, 0.4] });
  assert.deepEqual(dragPip('move', q, w, h, [640, 360], [768, 300], 0, true), { location: [0.6, 0.5] }, 'Shift: along one axis');
  // A corner pulled to twice its distance from the middle doubles the picture.
  assert.deepEqual(dragPip('se', q, w, h, [960, 540], [1280, 720]), { scaleX: 1, scaleY: 1 });
  assert.deepEqual(dragPip('rotate', q, w, h, [0, 0], [0, 0], 47.123), { angle: 47.12 });
  assert.deepEqual(dragPip('rotate', q, w, h, [0, 0], [0, 0], 400, true), { angle: 405 }, 'past a whole turn, in 15° steps');
  // Fixed Parallelogram: a side sizes one way, along the picture's own sides when it is turned.
  const turned: Params = { ...q, mode: 'parallelogram', angle: 90 };
  const [, right] = [0, pipHandles(turned, w, h).find((x) => x.handle === 'e')!.at];
  assert.ok(near(right, [640, 360 + 320]), 'turned a quarter, the right side is below');
  assert.deepEqual(dragPip('e', turned, w, h, right, [640, 360 + 480]), { scaleX: 0.75 });
  assert.deepEqual(pipHandles(q, w, h).map((x) => x.handle), ['nw', 'ne', 'se', 'sw'], 'Fixed Shape has corners only');
  // Free Form: each corner alone; moving takes all four.
  const free: Params = { ...q, ...linkedParams('picture-in-picture', q, { mode: 'free-form' }, w, h) };
  assert.deepEqual(dragPip('ne', free, w, h, [960, 180], [1088, 108]), { topRight: [0.85, 0.15] });
  assert.deepEqual(Object.keys(dragPip('move', free, w, h, [0, 0], [10, 0])).sort(), [...PIP_CORNERS].sort());
  // What a drag writes is what the effect then shows: the dragged corner is under the pointer.
  const after = { ...free, ...dragPip('ne', free, w, h, [960, 180], [1000, 90]) } as Params;
  assert.ok(near(pipOutline(after, w, h)[1], [1000, 90], 0.02));
});

test('Where handles are drawn: through Pan/Crop before it, through Track Motion after it', () => {
  const made = insertGenerator(createProject(), 'solid-color', 0);
  let p: Project = made.project;
  const id = p.tracks.find((t) => t.events.length)!.id;
  const e = () => p.tracks.find((t) => t.id === id)!.events[0] as VideoEvent;
  assert.deepEqual(effectSpace(p, e(), id, false, 0), { size: [1920, 1080], toFrame: [1, 0, 0, 1, 0, 0] });
  assert.equal(effectSpace(p, e(), id, false, e().length), null, 'past the event there is nothing to handle');
  // A source of its own size (0.2.5): handles before Pan/Crop are in its pixels, its middle at the frame's.
  p = updateEvent<VideoEvent>(p, e().id, (x) => ({ ...x, source: { ...x.source, size: [4096, 2304] } as VideoEvent['source'], panCrop: defaultPanCrop([4096, 2304], [1920, 1080]) }));
  assert.deepEqual(sourceSize(p, e()), [4096, 2304]);
  const s = effectSpace(p, e(), id, true, 0)!;
  assert.deepEqual(s.size, [4096, 2304]);
  assert.ok(near(through(s.toFrame, [2048, 1152]), [960, 540], 1e-6));
  // Track Motion moves what comes after it.
  const m = createMotion();
  p = { ...p, tracks: p.tracks.map((t) => (t.id === id ? { ...t, motion: { ...m, keys: [{ ...m.keys[0], x: 0.25, w: 0.5, h: 0.5 }] } } : t)) };
  assert.ok(near(through(trackMatrix(p, id, 0), [960, 540]), [960 + 480, 540], 1e-6));
  assert.ok(near(through(trackMatrix(p, id, 0), [0, 540]), [960, 540], 1e-6));
});

test('Generated pictures keep their own size in projects; formats before 11 never had one', () => {
  const made = insertGenerator(createProject(), 'checkerboard', 0);
  const p = updateEvent<VideoEvent>(made.project, made.id, (x) => ({ ...x, source: { ...x.source, size: [640, 360] } as VideoEvent['source'] }));
  const text = serializeProject(p, 'test');
  assert.equal(JSON.parse(text).version, FORMAT_VERSION);
  assert.deepEqual(parseProjectFile(text).project, p);
  const bad = JSON.parse(text);
  bad.project.tracks.flatMap((t: { events: { source: unknown }[] }) => t.events)[0].source.size = [640, 1e9];
  assert.throws(() => parseProjectFile(JSON.stringify(bad)), /size/);
  const old = JSON.parse(text); old.version = 10;
  assert.equal((parseProjectFile(JSON.stringify(old)).project.tracks.flatMap((t) => t.events)[0] as VideoEvent).source.kind, 'generated');
  assert.equal((parseProjectFile(JSON.stringify(old)).project.tracks.flatMap((t) => t.events)[0] as unknown as { source: { size?: unknown } }).source.size, undefined);
});

test('Color effects: the stated arithmetic', () => {
  const one = (kind: string, params: Params, rgb: number[]) => [...applyImage({ w: 1, h: 1, px: new Float64Array([...rgb, 1]) }, fx(kind, params)).px].slice(0, 3);
  assert.ok(near(one('levels', { inputStart: 0.2, inputEnd: 0.6 }, [0.2, 0.4, 0.7]), [0, 0.5, 1], 1e-5));
  assert.ok(near(one('levels', { outputStart: 0.25, outputEnd: 0.75 }, [0, 0.5, 1]), [0.25, 0.5, 0.75], 1e-5));
  const [lo, mid, hi] = one('brightness-contrast', { contrast: 0.5 }, [0.25, 0.5, 0.75]);
  assert.ok(lo < 0.25 && Math.abs(mid - 0.5) < 1e-6 && hi > 0.75, 'contrast about the middle');
  assert.ok(one('brightness-contrast', { brightness: 0.5 }, [0.4, 0.4, 0.4])[0] > 0.4);
  const gray = one('black-white', {}, [1, 0, 0]);
  assert.ok(Math.abs(gray[0] - gray[1]) < 1e-6 && Math.abs(gray[1] - gray[2]) < 1e-6);
  const swap = Object.fromEntries(['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb'].map((k) => [k, { rb: 1, gg: 1, br: 1 }[k] ?? 0]));
  assert.ok(near(one('channel-blend', swap, [0.9, 0.5, 0.1]), [0.1, 0.5, 0.9], 1e-5), 'red and blue exchanged');
});

test('Time: effects that change by themselves give the same picture at the same time', () => {
  for (const kind of ['light-rays-2', 'tv-simulator-2']) {
    const e = fx(kind, kind === 'light-rays-2' ? { noise: 0.5 } : { static: 0.5, verticalSync: 0.5 });
    const at = (t: number) => applyImage(picture(), effectAt(e, t));
    assert.equal(worst(at(141_120_000), at(141_120_000)), 0);
    if (kind === 'tv-simulator-2') assert.ok(worst(at(0), at(70_560_000)) > 0.01, 'and another at another');
  }
});

test('Chroma Keyer: the key goes, colors without it stay, its shadow goes partly; Levels and Color Corrector gamma are plain powers', () => {
  const key = { color: [0.1, 0.8, 0.2, 1] };
  const pixel = (kind: string, q: Params, c: number[]) => [...applyImage({ w: 1, h: 1, px: new Float64Array([...c, 1]) }, fx(kind, q)).px];
  const alpha = (q: Params, c: number[]) => pixel('chroma-keyer', q, c)[3];
  assert.ok(alpha(key, [0.1, 0.8, 0.2]) < 1e-6);
  for (const c of [[1, 1, 1], [0.5, 0.5, 0.5], [0.85, 0.65, 0.5], [0.9, 0.1, 0.1], [0.1, 0.2, 0.9]]) assert.ok(alpha(key, c) > 0.999, String(c));
  const shadow = alpha(key, [0.05, 0.4, 0.1]);
  assert.ok(shadow > 0.2 && shadow < 0.8, String(shadow));
  // A key without color goes by brightness.
  assert.ok(alpha({ color: [0, 0, 0, 1] }, [0, 0, 0]) < 1e-6 && alpha({ color: [0, 0, 0, 1] }, [1, 1, 1]) > 0.999);
  assert.ok(near(pixel('levels', { gamma: 2 }, [0.25, 0.49, 1]), [0.5, 0.7, 1, 1], 1e-5));
  assert.ok(near(pixel('color-corrector', { gamma: 0.5 }, [0.5, 0.5, 0.5]), [0.25, 0.25, 0.25, 1], 1e-5));
});
