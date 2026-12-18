/**
 * Prototype 0.2.7: transitions, generators, Video FX, audio corrections, missing plug-ins, regions,
 * takes, window layouts and format 13. GPU drawings are checked against these CPU references by
 * `tests/browser/effects.html` (check_effects.py); re-evaluation is in `revise027.test.ts`.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject } from '../src/core/model.ts';
import type { AudioEvent, NativeRecord, Project, VideoEvent } from '../src/core/model.ts';
import { addAsset, addMarker, addTake, cycleTakes, deleteTake, insertMedia, removeAsset, renameTake, setTransition, switchTake, updateMarkers } from '../src/core/edit.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { TRANSITION_INFO, applyTransition, createTransition, drawnProgress, sanitizeProgress, transitionProgress, type RGBA, MAX_PROGRESS_POINTS } from '../src/core/transitions.ts';
import { KINDS_027, INFO_027, plan027, pixel027 } from '../src/core/transitions027.ts';
import { TRANSITION_PRESETS_027 } from '../src/core/transitionPresets027.ts';
import { mapTransition, progressOf, transitionKindOf } from '../src/core/veg/nativeTransitions.ts';
import { NOISE_STYLES, creditGroups, creditLines, noisePixel, plainText, stopColor, TEXT_MORE } from '../src/core/generators027.ts';
import { generatePixel, generatorDefaults, sanitizeGeneratorParams } from '../src/core/generators.ts';
import { createEffect, applyImage, EFFECT_SINCE, type Effect } from '../src/core/effects.ts';
import { VIDEO_KINDS_027 } from '../src/core/effects026Info.ts';
import { plan026 } from '../src/core/effects026.ts';
import { componentById } from '../src/core/components.ts';
import { cutEffects, missingPlugins, shownChain } from '../src/core/missingPlugins.ts';
import { AUDIO_EFFECT_INFO, REVISED_AUDIO, createAudioEffect } from '../src/core/audioEffects.ts';
import { AUDIO_KINDS_027, CORRECTS_027, distortion2 } from '../src/core/audioFx027.ts';
import { shiftMarkers } from '../src/core/ripple.ts';
import { FACTORY_LAYOUTS, validLayout } from '../src/ui/layouts.ts';
import { WAV_DEPTHS, isWavBits, wavCodec } from '../src/engine/export.ts';
import { S, asset } from './helpers.ts';

const W = 48;
const H = 27;
const A: RGBA = [0.8, 0.1, 0.1, 1];
const B: RGBA = [0.1, 0.2, 0.9, 1];
const sa = () => A;
const sb = () => B;

const roundTrip = (p: Project) => parseProjectFile(serializeProject(p, 'test')).project;
const asVersion = (p: Project, version: number) => { const o = JSON.parse(serializeProject(p, 'test')); o.version = version; return JSON.stringify(o); };
const readAs = (p: Project, version: number) => parseProjectFile(asVersion(p, version)).project;
const withVideo = (): Project => insertMedia(addAsset(createProject(), asset('m', 'video', 10)), 'm', 0).project;
const firstVideo = (p: Project) => p.tracks.flatMap((t) => t.events).find((e) => e.type === 'video') as VideoEvent;

test('Nineteen new transitions, 25 in all: each starts on the outgoing picture, ends on the incoming one, and every preset is in range', () => {
  assert.equal(KINDS_027.length, 19);
  assert.equal(Object.keys(TRANSITION_INFO).length, 25);
  for (const kind of KINDS_027) {
    const presets = TRANSITION_PRESETS_027[kind].presets;
    assert.ok(presets.length >= 1 && TRANSITION_PRESETS_027[kind].description.length > 20, kind);
    for (const pr of presets) {
      const spec = createTransition(kind, pr.params);
      for (const [id, v] of Object.entries(pr.params)) assert.deepEqual(spec.params[id], v, `${kind}, ${pr.name}, ${id}: within its control's range`);
      for (const p of [0, 0.37, 0.5, 1]) {
        const plan = plan027(kind, spec.params, p, W, H);
        assert.ok(plan.p.every(Number.isFinite), `${kind}, ${pr.name}: finite numbers at ${p}`);
      }
      for (let y = 0.5; y < H; y += 6) for (let x = 0.5; x < W; x += 7) {
        assert.deepEqual(applyTransition(spec, 0, x, y, W, H, sa, sb), A, `${kind} ${pr.name} at 0`);
        assert.deepEqual(applyTransition(spec, 1, x, y, W, H, sa, sb), B, `${kind} ${pr.name} at 1`);
      }
    }
    // Halfway it is neither picture alone: both show side by side, or (Flash, Cross Effect on flat pictures) one color between them.
    const mid = createTransition(kind, presets[0].params);
    const seen = new Set<string>();
    for (let y = 0.5; y < H; y += 1) for (let x = 0.5; x < W; x += 1) seen.add(JSON.stringify(applyTransition(mid, 0.5, x, y, W, H, sa, sb).map((v) => Math.round(v * 20))));
    const only = (c: RGBA) => seen.size === 1 && seen.has(JSON.stringify(c.map((v) => Math.round(v * 20))));
    assert.ok(!only(A) && !only(B), `${kind}: halfway is not one of the pictures alone`);
  }
});

test('The CPU reference is deterministic: the same plan draws the same pixels', () => {
  for (const kind of KINDS_027) {
    const q = createTransition(kind, TRANSITION_PRESETS_027[kind].presets.at(-1)!.params).params;
    const a = plan027(kind, q, 0.42, W, H), b = plan027(kind, q, 0.42, W, H);
    for (const [x, y] of [[3.5, 4.5], [24.5, 13.5], [40.5, 20.5]]) assert.deepEqual(pixel027(a, x, y, W, H, sa, sb), pixel027(b, x, y, W, H, sa, sb), kind);
  }
});

test('A drawn progress curve replaces the fade\'s curve; it is sanitized, bounded and saved from format 13 on', () => {
  const pts = sanitizeProgress([{ u: 0, v: 0, interp: 'linear' }, { u: 0.5, v: 1, interp: 'hold' }, { u: 1, v: 0.25, interp: 'linear' }, { u: 2, v: -1, interp: 'nonsense' }, 'junk']);
  assert.ok(pts && pts.length >= 3 && pts.every((p) => p.u >= 0 && p.u <= 1 && p.v >= 0 && p.v <= 1), JSON.stringify(pts));
  const spec = { ...createTransition('barn-door'), progress: pts! };
  assert.equal(drawnProgress(pts!, 0.25), 0.5, 'linear halfway to the second point');
  assert.equal(drawnProgress(pts!, 0.75), 1, 'held');
  assert.ok((sanitizeProgress(Array.from({ length: 1000 }, (_, i) => ({ u: i / 999, v: i / 999, interp: 'linear' })))?.length ?? 0) <= MAX_PROGRESS_POINTS);
  let p = withVideo();
  const e = firstVideo(p);
  p = setTransition(p, e.id, 'in', { ...createTransition('star-wipe', { points: 7 }), progress: pts! });
  assert.deepEqual(roundTrip(p).tracks, p.tracks);
  assert.throws(() => parseProjectFile(asVersion(p, 12)), /kind|transition/, 'a 0.2.7 transition is not in format 12');
  assert.ok(transitionProgress(spec, 0.25) >= 0);
});

test('Native transitions: OFX names, VEGAS\'s choice orders, flipped points, factory presets, and the progress envelope', () => {
  const fx = (plugin: string, params: [string, unknown][] = [], preset = '') => ({ layout: 'ofx', structSize: 0x30, plugin, preset, bypass: false, beforePanCrop: false, context: 5, params, keys: [], nativeKeys: [], exact: true } as never);
  assert.equal(transitionKindOf({ plugin: 'com.vegascreativesoftware:3dflyinout' }), 'fly-3d');
  assert.equal(transitionKindOf({ plugin: 'com.sonycreativesoftware:PageRoll' }), 'page-roll');
  assert.equal(transitionKindOf({ plugin: 'com.example:pageroll' }), null, 'another vendor is not VEGAS\'s');
  const star = mapTransition(fx('com.vegascreativesoftware:starwipe', [['Center', { kind: 'numbers', value: [0.25, 0.25] }], ['Transition', { kind: 'numbers', value: [0.5] }], ['Unknown', { kind: 'numbers', value: [1] }]]), 'linear')!;
  assert.equal(star.spec.kind, 'star-wipe');
  assert.deepEqual(star.left, ['Unknown'], 'what it could not place is named');
  if ('center' in INFO_027['star-wipe'].defaults) assert.deepEqual(star.spec.params.center, [0.25, 0.75], 'OpenFX counts up from the bottom');
  const named = TRANSITION_PRESETS_027['page-peel'].presets[1];
  const byPreset = mapTransition(fx('com.vegascreativesoftware:pagepeel', [], named.name), 'smooth')!;
  assert.equal(byPreset.by, 'preset');
  assert.deepEqual(byPreset.spec, createTransition('page-peel', named.params, 'smooth'));
  // Points in millionths of the fade.
  const env = { kind: 200, points: [{ time: 0n, value: 0, curve: 0 }, { time: 250_000n, value: 1, curve: 0 }, { time: 1_000_000n, value: 0.2, curve: 0 }] };
  assert.deepEqual(progressOf(env, () => 'linear')?.map((p) => [p.u, p.v]), [[0, 0], [0.25, 1], [1, 0.2]]);
  assert.equal(progressOf({ kind: 200, points: [{ time: 0n, value: 0, curve: 0 }, { time: 1_000_000n, value: 1, curve: 0 }] }, () => 'linear'), undefined, 'a straight one is the fade itself');
});

test('Noise Texture is deterministic, Color Gradient stops interpolate, Credit Roll reads its lines', () => {
  for (const [style] of NOISE_STYLES) {
    const q = { ...generatorDefaults('noise-texture'), style };
    const a = noisePixel(q, 10.5, 7.5, 64, 36), b = noisePixel(q, 10.5, 7.5, 64, 36);
    assert.deepEqual(a, b, style);
    assert.ok(a.every((v) => Number.isFinite(v) && v >= 0 && v <= 1), style);
  }
  const q = generatorDefaults('noise-texture');
  const moved = { ...q, offset: [0.3, 0.1] };
  assert.notDeepEqual([1, 2, 3, 4].map((i) => noisePixel(q, i * 9.5, 5.5, 64, 36)), [1, 2, 3, 4].map((i) => noisePixel(moved, i * 9.5, 5.5, 64, 36)), 'the offset moves it');
  const stops = [0, 1, 0, 0, 1, 1, 0, 0, 1, 1];
  assert.deepEqual(stopColor(stops, 0).slice(0, 3), [1, 0, 0]);
  assert.deepEqual(stopColor(stops, 0.5).map((v) => Math.round(v * 100) / 100), [0.5, 0, 0.5, 1]);
  assert.deepEqual(stopColor(stops, 2).slice(0, 3), [0, 0, 1], 'held past the last');
  const grad = generatePixel('color-gradient', sanitizeGeneratorParams('color-gradient', { ...generatorDefaults('color-gradient'), mode: 'elliptical', stops }), 32, 18, 64, 36);
  assert.ok(grad.every(Number.isFinite));
  // VEGAS's text format: a leading space a header, a tab two columns, // a comment.
  const lines = creditLines(' Cast\nAlice\n// not shown\n\nRole\tBob\n\n');
  assert.deepEqual(lines, [{ kind: 'header', text: 'Cast' }, { kind: 'item', text: 'Alice' }, { kind: 'space' }, { kind: 'dual', text: 'Role', right: 'Bob' }]);
  const groups = creditGroups(lines, 'paginated');
  assert.equal(groups.flat().length <= lines.length, true);
});

test('Titles & Text: the new settings are saved where given, and earlier projects read as they were saved', () => {
  const base = generatorDefaults('text');
  assert.ok(plainText(base), 'defaults draw as the plain text earlier versions drew');
  assert.ok(!plainText({ ...base, outlineWidth: 2 }));
  assert.ok(!plainText({ ...base, background: [0, 0, 0, 0.5] }));
  const old = sanitizeGeneratorParams('text', { text: 'Hi', font: 'Impact', size: 64, color: '#ffffff', bold: false, italic: false, align: 'center' });
  for (const d of TEXT_MORE) assert.equal(d.id in old, false, `${d.id} is not added to earlier text`);
  const styled = sanitizeGeneratorParams('text', { ...base, tracking: 0.2, outlineWidth: 3 });
  assert.equal(styled.tracking, 0.2);
  assert.equal(styled.outlineWidth, 3);
});

test('Scene Rotation and Dual Fish Eye Stitching: 74 Video FX, format 13, an identity at no turn', () => {
  assert.deepEqual([...VIDEO_KINDS_027], ['scene-rotation', 'stitching']);
  for (const kind of VIDEO_KINDS_027) {
    assert.equal(EFFECT_SINCE[kind], 13, kind);
    const c = componentById(kind, 'video-fx')!;
    assert.ok(c && c.presets.length > 1 && c.description.length > 20, kind);
    for (const pr of c.presets) for (const pass of plan026(kind, createEffect(kind, pr.params).params as never, 640, 320)) assert.ok((pass.p ?? []).every(Number.isFinite), `${kind}, ${pr.name}`);
    const p = withVideo();
    const e = firstVideo(p);
    const q = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === e.id ? { ...x, effects: [createEffect(kind) as Effect] } : x)) })) } as Project;
    assert.deepEqual(roundTrip(q).tracks, q.tracks);
    assert.throws(() => parseProjectFile(asVersion(q, 12)), /kind/, `${kind} is not in format 12`);
  }
  assert.deepEqual(plan026('scene-rotation', createEffect('scene-rotation').params as never, 640, 320), [], 'no turn: nothing to draw');
  // Turned half way round: the picture's middle shows what was at its left and right edges.
  const w = 64, h = 32;
  const px = new Float64Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set([x / (w - 1), 0, 0, 1], (y * w + x) * 4);
  const out = applyImage({ w, h, px }, createEffect('scene-rotation', { yAngle: 180 }) as Effect);
  const mid = out.px[((h / 2) * w + w / 2) * 4];
  assert.ok(mid < 0.05 || mid > 0.95, `the middle shows an edge (${mid})`);
});

test('ExpressFX Distortion, Chorus, ExpressFX Chorus and Flange: corrected kinds, the earlier ones kept as they were', () => {
  for (const k of AUDIO_KINDS_027) {
    assert.equal(REVISED_AUDIO[CORRECTS_027[k]], k);
    assert.match(AUDIO_EFFECT_INFO[CORRECTS_027[k]].name, /\(0\.2\.6\)/, 'the earlier one is named for its version');
    assert.ok(createAudioEffect(k));
  }
  // Hard clipping with slew 1 is the sign function, as measured in CoolVEGReplace's render.
  const sign = distortion2({ hard: true, slew: 1, distortion: 0 });
  assert.deepEqual([0.001, -0.002, 0.5, -0.7].map(sign), [1, -1, 1, -1]);
  const soft = distortion2({ hard: false, slew: 0.5, distortion: 0.2 });
  assert.ok(Math.abs(soft(1) - 1) < 1e-12 && soft(0.5) > 0.5 && soft(-0.5) === -soft(0.5), 'soft: odd, full scale kept');
});

test('Missing plug-ins: left out by default; ending the chain only where the project says so', () => {
  const p0 = withVideo();
  const e0 = firstVideo(p0);
  const a = createEffect('invert') as Effect, b = createEffect('hsl') as Effect;
  const rec = (plugin: string, position: number, mapped?: string): NativeRecord => ({ kind: 'video-fx', plugin, name: plugin, layout: 'ofx', position, ...(mapped ? { mapped } : {}) });
  const ev: VideoEvent = { ...e0, effects: [a, b], panCropIndex: 0, native: { id: '1', records: [rec('com.vegascreativesoftware:invert', 0, a.id), rec('com.example:missing', 1), rec('com.vegascreativesoftware:hsladjust', 2, b.id)] } } as VideoEvent;
  const p = { ...p0, tracks: p0.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === e0.id ? ev : x)) })) } as Project;
  assert.deepEqual(shownChain(p, ev).effects.map((f) => f.kind), ['invert', 'hsl'], 'policy A: the missing one is left out');
  assert.deepEqual([...(cutEffects(ev, ['com.example:missing']) ?? [])], [b.id]);
  const stop: Project = { ...p, settings: { ...p.settings, chainStop: ['com.example:missing'] } };
  assert.deepEqual(shownChain(stop, ev).effects.map((f) => f.kind), ['invert'], 'policy B: the chain ends there');
  assert.deepEqual(missingPlugins(p).map((m) => [m.plugin, m.events, m.after]), [['com.example:missing', 1, 1]]);
  assert.deepEqual(roundTrip(stop).settings.chainStop, ['com.example:missing']);
  const tooMany = JSON.parse(serializeProject(stop, 'test'));
  tooMany.project.settings.chainStop = Array.from({ length: 65 }, (_, i) => `x${i}`);
  assert.throws(() => parseProjectFile(JSON.stringify(tooMany)), /chainStop/);
});

test('Regions: a length after the start, saved from format 13, moved by ripple at both ends', () => {
  let p = withVideo();
  p = addMarker(p, 2 * S, 'Verse', 3 * S).project;
  const m = p.markers![0];
  assert.equal(m.length, 3 * S);
  assert.deepEqual(roundTrip(p).markers, p.markers);
  assert.equal(readAs(p, 12).markers![0].length, undefined, 'format 12 has no regions: read as the marker 0.2.6 would read');
  const shifted = shiftMarkers(p.markers!, [{ at: 3 * S, delta: S }]);
  assert.deepEqual([shifted[0].time, shifted[0].length], [2 * S, 4 * S], 'an edit inside a region lengthens it');
  const before = shiftMarkers(p.markers!, [{ at: S, delta: S }]);
  assert.deepEqual([before[0].time, before[0].length], [3 * S, 3 * S], 'an edit before it moves it whole');
  const plain = updateMarkers(p, new Map([[m.id, { length: 0 }]]));
  assert.equal(plain.markers![0].length, undefined, 'a region of no length is a marker');
});

test('Takes: added, switched, cycled, renamed and deleted as one edit each; their media stay in use', () => {
  let p = addAsset(withVideo(), asset('alt', 'video', 8));
  const id = firstVideo(p).id;
  p = addTake(p, [id], 'alt', false, 0, 'Second');
  let e = firstVideo(p);
  assert.equal((e.source as { assetId: string }).assetId, 'm');
  assert.deepEqual(e.takes?.map((t) => [t.assetId, t.name]), [['alt', 'Second']]);
  assert.equal(removeAsset(p, 'alt'), p, 'a take reads it');
  const switched = switchTake(p, id, 0);
  e = firstVideo(switched);
  assert.equal((e.source as { assetId: string }).assetId, 'alt');
  assert.equal(e.takes?.[0].assetId, 'm', 'the take that played becomes an alternative');
  assert.deepEqual(firstVideo(cycleTakes(switched, [id], 1)).source, firstVideo(p).source, 'two takes: next is the other');
  assert.equal(firstVideo(renameTake(p, id, 0, 'Better')).takes?.[0].name, 'Better');
  assert.equal(firstVideo(deleteTake(p, id, 0)).takes, undefined);
  assert.deepEqual(roundTrip(p).tracks, p.tracks);
  assert.equal(firstVideo(readAs(p, 12)).takes, undefined, 'format 12 has no takes');
  const bad = JSON.parse(serializeProject(p, 'test'));
  bad.project.tracks.find((t: { type: string }) => t.type === 'video').events[0].takes[0].assetId = 'nowhere';
  assert.throws(() => parseProjectFile(JSON.stringify(bad)), /take/, 'a take reads media of the project');
  const audio = p.tracks.flatMap((t) => t.events).find((x) => x.type === 'audio') as AudioEvent | undefined;
  if (audio) assert.equal(firstVideo(addTake(p, [audio.id], 'alt', true)).takes?.length, 1, 'an audio event is changed on its own');
});

test('Window layouts: three factory layouts; stored ones are validated', () => {
  assert.deepEqual(FACTORY_LAYOUTS.map((l) => l.name), ['Default Editing', 'FX Editing', 'Audio Editing']);
  for (const l of FACTORY_LAYOUTS) assert.deepEqual(validLayout(JSON.parse(JSON.stringify(l))), l);
  assert.equal(validLayout({ name: '', side: 300 }), null);
  assert.equal(validLayout(null), null);
  assert.equal(validLayout({ ...FACTORY_LAYOUTS[0], name: 'x'.repeat(500) })?.name.length, 60, 'a long name is cut');
  const odd = validLayout({ ...FACTORY_LAYOUTS[0], name: 'Mine', upper: 7, side: -40 });
  assert.ok(!odd || (odd.upper <= 1 && odd.side >= 0), 'numbers kept in range');
});

test('WAV: 16-bit and 24-bit integers, 32-bit floating point', () => {
  assert.deepEqual(WAV_DEPTHS.map(([b, c]) => [b, c]), [[16, 'pcm-s16'], [24, 'pcm-s24'], [32, 'pcm-f32']]);
  assert.equal(wavCodec(undefined), 'pcm-s16');
  assert.equal(wavCodec(24), 'pcm-s24');
  assert.ok(isWavBits(32) && !isWavBits(8) && !isWavBits('24'));
});
