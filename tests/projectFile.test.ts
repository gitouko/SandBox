import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertGenerator, insertMedia, insertText, setPitch, splitEvents, updateEvent } from '../src/core/edit.ts';
import { animateEffect, createEffect, effectParams, setEffectParamsAt, type VignetteParams } from '../src/core/effects.ts';
import { evaluate } from '../src/core/anim.ts';
import { createTransition } from '../src/core/transitions.ts';
import type { VideoEvent } from '../src/core/model.ts';
import { addKey, setKeyInterp } from '../src/core/pancrop.ts';
import { FORMAT_VERSION, ProjectFileError, parseProject, parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { S, sampleProject } from './helpers.ts';

function richProject() {
  let { project } = insertMedia(sampleProject(), 'av', 0);
  ({ project } = insertMedia(project, 'snd', 3 * S));
  ({ project } = insertText(project, S));
  project = splitEvents(project, null, 2 * S).project;
  const vid = project.tracks[0].events[0] as VideoEvent;
  project = updateEvent<VideoEvent>(project, vid.id, (e) => ({ ...e, panCrop: addKey(e.panCrop, S), effects: [createEffect('hsl'), createEffect('vignette')] }));
  return project;
}

test('save and load round-trip the full project', () => {
  const p = richProject();
  const loaded = parseProject(serializeProject(p, 'test'));
  assert.deepEqual(loaded, JSON.parse(JSON.stringify(p)));
});

test('rejects non-projects, damaged JSON and newer formats with clear errors', () => {
  assert.throws(() => parseProject('{nope'), ProjectFileError);
  assert.throws(() => parseProject('{"format":"other","version":1}'), /not a SandBox project/);
  assert.throws(() => parseProject(JSON.stringify({ format: 'sandbox-project', version: 99, project: {} })), /newer SandBox/);
});

test('rejects invalid values instead of loading them', () => {
  const doc = JSON.parse(serializeProject(richProject(), 'test'));
  const bad = (mutate: (d: any) => void, pattern: RegExp) => {
    const d = structuredClone(doc);
    mutate(d);
    assert.throws(() => parseProject(JSON.stringify(d)), pattern);
  };
  bad((d) => { d.project.tracks[0].events[0].length = 0; }, /length/);
  bad((d) => { d.project.tracks[0].events[0].start = 1.5; }, /whole number/);
  bad((d) => { d.project.tracks[0].events[0].source.assetId = 'missing'; }, /unknown asset/);
  bad((d) => { d.project.settings.rate = { num: 241, den: 1 }; }, /frame rate/);
  bad((d) => { d.project.settings.rate = { num: 0, den: 1 }; }, /rate/);
  bad((d) => { d.project.tracks[0].events[0].panCrop.keys = []; }, /at least one keyframe/);
  bad((d) => { d.project.tracks[1].events.push(structuredClone(d.project.tracks[1].events[0])); }, /duplicate/);
  bad((d) => { d.project.tracks[0].events[0].id = '<script>'; }, /identifier/);
});

test('unknown fields are dropped and effect values are clamped', () => {
  const doc = JSON.parse(serializeProject(richProject(), 'test'));
  doc.project.tracks[0].events[0].onload = 'alert(1)';
  doc.project.tracks[0].events[0].effects[0].params.saturation = 99;
  const p = parseProject(JSON.stringify(doc));
  const e = p.tracks[0].events[0] as VideoEvent & { onload?: string };
  assert.equal(e.onload, undefined);
  assert.equal((e.effects[0].params as { saturation: number }).saturation, 2);
});

test('the current format round-trips chain order, channels, transitions, fades, generators and crossfade relationships', () => {
  let p = richProject();
  const vid = p.tracks[0].events[0] as VideoEvent;
  p = updateEvent<VideoEvent>(p, vid.id, (e) => {
    let pc = setKeyInterp(e.panCrop, e.panCrop.keys[0].time, 'sharp');
    pc = { ...addKey(pc, S / 2), ref: [624, 352] };
    let fx = animateEffect(e.effects[0], 0);
    fx = setEffectParamsAt(fx, S, { hue: 0.5 });
    return { ...e, panCrop: pc, panCropIndex: 1, effects: [fx, e.effects[1]], transition: createTransition('iris', { shape: 'diamond' }, 'smooth'), fadeOut: S / 2, transitionOut: createTransition('push') };
  });
  const aud = p.tracks.find((t) => t.type === 'audio')!.events[0];
  p = setPitch(p, [aud.id], -1234);
  p = { ...p, assets: { ...p.assets, snd: { ...p.assets.snd, loop: true } } };
  ({ project: p } = insertGenerator(p, 'checkerboard', 4 * S, null, { rotation: 30 }));
  const text = serializeProject(p, 'test', { timeSelection: [S, 3 * S] });
  assert.equal(JSON.parse(text).version, FORMAT_VERSION);
  const file = parseProjectFile(text);
  assert.deepEqual(file.project, JSON.parse(text).project);
  assert.deepEqual(file.session, { timeSelection: [S, 3 * S] });
  const e = file.project.tracks[0].events[0] as VideoEvent;
  assert.ok(e.panCrop.keys[0].span, 'the subdivided sharp curve keeps its span');
  assert.equal(e.effects[0].anim!.hue.length, 2);
  assert.equal(e.effects[0].anim!.saturation.length, 1);
  assert.equal(e.panCropIndex, 1);
  assert.equal(e.transition!.kind, 'iris');
  assert.ok(file.project.tracks.some((t) => t.events.some((x) => x.crossfadeFrom?.length)), 'crossfade relationships are saved');
});

test('version 1 projects migrate to what they meant', () => {
  for (const auto of [true, false]) {
    const doc = JSON.parse(serializeProject(richProject(), 'test'));
    doc.version = 1;
    doc.project.settings.autoCrossfade = auto;
    for (const t of doc.project.tracks) for (const ev of t.events) {
      delete ev.crossfadeFrom; delete ev.pitch;
      if (ev.source.kind === 'generated') ev.source = { kind: 'text', ...ev.source.params };
      for (const fx of ev.effects ?? []) if (fx.kind === 'vignette') { fx.params.cx = fx.params.center[0]; fx.params.cy = fx.params.center[1]; delete fx.params.center; }
    }
    const p = parseProject(JSON.stringify(doc));
    for (const track of p.tracks) {
      for (const ev of track.events) {
        // Every partial overlap crossfades exactly when the setting was on.
        const partners = track.events.filter((a) => ev.start > a.start && ev.start < a.start + a.length && ev.start + ev.length > a.start + a.length);
        assert.deepEqual(ev.crossfadeFrom ?? [], auto ? partners.map((a) => a.id) : []);
        if (ev.type === 'audio') assert.equal(ev.pitch, 0);
        else assert.ok(ev.effects.every((fx) => fx.anim === undefined));
      }
    }
    assert.ok(p.tracks.some((t) => t.events.some((ev) => ev.type === 'video' && ev.source.kind === 'generated' && ev.source.generator === 'text')), 'text becomes the text generator');
  }
  // Fields version 1 could not hold are not read from a version 1 file.
  const doc = JSON.parse(serializeProject(richProject(), 'test'));
  doc.version = 1;
  doc.project.tracks[0].events[0].panCrop.keys[0].interp = 'smooth';
  assert.throws(() => parseProject(JSON.stringify(doc)), /interp/);
});

test('version 2 projects migrate exactly: grouped effect keys become channels, flags become relationships, cx/cy a center', () => {
  // A version 2 track: A [0,10) B [8,20) C [9,15) D [14,30) with per-side flags, B and C overlapping A, D overlapping B and C.
  const ev = (id: string, start: number, length: number, inF: boolean, outF: boolean) => ({
    id, type: 'video', start: start * S, length: length * S, offset: 0, groupId: null, crossfadeIn: inF, crossfadeOut: outF,
    source: { kind: 'text', text: id, font: 'sans-serif', size: 96, color: '#ffffff', bold: true, italic: false, align: 'center' },
    panCrop: { keepAspect: true, keys: [{ time: 0, interp: 'linear', x: 960, y: 540, w: 1920, h: 1080, rotation: 0, flipH: false, flipV: false, crop: [0, 0, 0, 0] }] },
    effects: [], opacity: 1,
  });
  const vignetteKeys = [
    { time: 0, interp: 'sharp', span: [0.25, 1], params: { outer: 1, inner: 0, aspect: 1, cx: 0.2, cy: 0.5, rotation: 0, feather: 5, color: [1, 0, 0, 1], invert: false } },
    { time: 2 * S, interp: 'hold', params: { outer: 0.5, inner: 0.2, aspect: 2, cx: 0.8, cy: 0.4, rotation: 90, feather: 1, color: [0, 1, 0, 1], invert: true } },
    { time: 3 * S, interp: 'linear', params: { outer: 0.7, inner: 0, aspect: 1, cx: 0.5, cy: 0.5, rotation: 0, feather: 5, color: [0, 0, 1, 1], invert: false } },
  ];
  const a = { ...ev('A', 0, 10, true, true), effects: [{ id: 'fx1', kind: 'vignette', bypass: false, params: vignetteKeys[0].params, keys: vignetteKeys }] };
  const doc = {
    format: 'sandbox-project', version: 2, app: 'SandBox 0.1.2', savedAt: '', project: {
      settings: { width: 1920, height: 1080, rate: { num: 60, den: 1 }, sampleRate: 48000, autoCrossfade: true }, assets: {},
      tracks: [{ id: 't1', type: 'video', name: 'V', mute: false, solo: false, volume: 1, events: [a, ev('B', 8, 12, true, false), ev('C', 9, 6, true, true), ev('D', 14, 16, true, true)] }],
    },
  };
  const p = parseProject(JSON.stringify(doc));
  const byId = (id: string) => p.tracks[0].events.find((e) => e.id === id) as VideoEvent;
  assert.deepEqual(byId('B').crossfadeFrom, ['A'], 'A.out and B.in');
  assert.deepEqual(byId('C').crossfadeFrom, ['A'], 'C is contained in B: no crossfade with B');
  assert.deepEqual(byId('D').crossfadeFrom, ['C'], 'B.out is off, so only C (both sides set) crossfades into D');
  const fx = byId('A').effects[0];
  assert.deepEqual(Object.keys(fx.anim!).sort(), ['aspect', 'center', 'color', 'feather', 'inner', 'invert', 'outer', 'rotation']);
  for (let t = -S; t <= 4 * S; t += S / 7) {
    const old = evaluate(vignetteKeys as never[], t, (k: { params: Record<string, unknown> }) => k.params) as Record<string, any>;
    const now = effectParams(fx, t) as VignetteParams;
    assert.ok(Math.abs(now.outer - old.outer) < 1e-12 && Math.abs(now.center[0] - old.cx) < 1e-12 && Math.abs(now.center[1] - old.cy) < 1e-12, `at ${t}`);
    assert.deepEqual(now.color, old.color);
    assert.equal(now.invert, old.invert);
  }
});

test('version 3 values are validated', () => {
  let rich = richProject();
  rich = updateEvent<VideoEvent>(rich, rich.tracks[0].events[0].id, (e) => ({ ...e, effects: [animateEffect(e.effects[0], 0), e.effects[1]] }));
  const doc = JSON.parse(serializeProject(rich, 'test'));
  const bad = (mutate: (d: any) => void, pattern: RegExp) => {
    const d = structuredClone(doc);
    mutate(d);
    assert.throws(() => parseProject(JSON.stringify(d)), pattern);
  };
  const audio = (d: any) => d.project.tracks.find((t: any) => t.type === 'audio').events[0];
  const v0 = (d: any) => d.project.tracks[0].events[0];
  bad((d) => { v0(d).panCrop.keys[0].interp = 'bounce'; }, /interp/);
  bad((d) => { v0(d).panCrop.keys[0].span = [0.5, 0.2]; }, /span/);
  bad((d) => { v0(d).panCrop.ref = [0, 100]; }, /ref/);
  bad((d) => { audio(d).pitch = 3601; }, /pitch/);
  bad((d) => { d.version = 15; audio(d).pitch = 2401; }, /pitch/);
  bad((d) => { v0(d).effects[0].anim.hue = []; }, /at least one keyframe/);
  bad((d) => { v0(d).effects[0].anim.hue = [{ time: 0, interp: 'linear', value: 0 }, { time: 0, interp: 'linear', value: 0 }]; }, /duplicate/);
  bad((d) => { v0(d).effects[0].anim.hue[0].value = { evil: 1 }; }, /value/);
  bad((d) => { v0(d).effects[0].kind = 'shader:custom'; }, /kind/);
  bad((d) => { v0(d).panCropIndex = 3; }, /panCropIndex/);
  bad((d) => { v0(d).transition = { kind: 'page-curl', interp: 'linear', params: {} }; }, /transition/);
  bad((d) => { v0(d).crossfadeFrom = ['<x>']; }, /identifier/);
  bad((d) => { v0(d).fadeIn = -1; }, /fadeIn/);
  bad((d) => { d.project.assets.img.loop = true; }, /loop/);
  bad((d) => { d.version = FORMAT_VERSION + 1; }, /newer SandBox/);
  bad((d) => { d.project.tracks.find((t: any) => t.events.some((e: any) => e.source.kind === 'generated')).events.find((e: any) => e.source.kind === 'generated').source.generator = 'plasma'; }, /generator/);
  // Values are clamped like static ones; unknown parameters are dropped.
  const d = structuredClone(doc);
  v0(d).effects[0].anim.hue = [{ time: 0, interp: 'fast', value: 7 }];
  v0(d).effects[0].anim.bogus = [{ time: 0, interp: 'fast', value: 7 }];
  const fx = (parseProject(JSON.stringify(d)).tracks[0].events[0] as VideoEvent).effects[0];
  assert.equal(fx.anim!.hue[0].value, 1);
  assert.equal(fx.anim!.bogus, undefined);
  // Session information never fails a load.
  const s = structuredClone(doc);
  s.session = { timeSelection: [5, 2] };
  assert.deepEqual(parseProjectFile(JSON.stringify(s)).session, {});
});

test('format 7 Convolution rows and Spherize size become separate parameters, keys split exactly', async () => {
  const { createEffect } = await import('../src/core/effects.ts');
  const { parseProjectFile, serializeProject } = await import('../src/core/projectFile.ts');
  const base = richProject();
  const doc = JSON.parse(serializeProject(base, 'test'));
  doc.version = 7;
  const v = doc.project.tracks.find((t: { type: string }) => t.type === 'video');
  const conv = { ...createEffect('convolution'), params: { row1: [1, 2, 3], row2: [4, 5, 6], row3: [7, 8, 9], rotation: 0, scale: 1, offset: 0, normalize: false }, anim: { row2: [{ time: 0, interp: 'smooth', span: [0, 0.5], value: [4, 5, 6] }, { time: 1000, interp: 'linear', value: [0, 0, 0] }] } };
  const sph = { ...createEffect('spherize'), params: { center: [0.5, 0.5], amount: 1, size: [0.3, 0.7], proportional: false } };
  v.videoEffects = [conv, sph];
  const p = parseProjectFile(JSON.stringify(doc)).project;
  const [c, s] = p.tracks.find((t) => t.type === 'video')!.videoEffects!;
  assert.deepEqual(['r1c1', 'r1c2', 'r1c3', 'r2c1', 'r2c2', 'r2c3', 'r3c1', 'r3c2', 'r3c3'].map((k) => (c.params as Record<string, number>)[k]), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
  assert.deepEqual(c.anim?.r2c2, [{ time: 0, interp: 'smooth', span: [0, 0.5], value: 5 }, { time: 1000, interp: 'linear', value: 0 }]);
  assert.deepEqual(Object.keys(c.anim!).sort(), ['r2c1', 'r2c2', 'r2c3']);
  assert.deepEqual([(s.params as Record<string, number>).width, (s.params as Record<string, number>).height], [0.3, 0.7]);
  // Saved again as format 8, it reopens to itself.
  assert.deepEqual(parseProjectFile(serializeProject(p, 'test')).project, p);
});
