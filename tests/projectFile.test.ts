import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertMedia, insertText, setPitch, splitEvents, updateEvent } from '../src/core/edit.ts';
import { animateEffect, createEffect, setEffectParamsAt } from '../src/core/effects.ts';
import type { VideoEvent } from '../src/core/model.ts';
import { addKey, setKeyInterp } from '../src/core/pancrop.ts';
import { ProjectFileError, parseProject, serializeProject } from '../src/core/projectFile.ts';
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
  bad((d) => { d.project.settings.rate = { num: 11, den: 1 }; }, /frame rate/);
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

test('version 2 round-trips curves, effect keys, pitch, looping, reference sizes and crossfade flags', () => {
  let p = richProject();
  const vid = p.tracks[0].events[0] as VideoEvent;
  p = updateEvent<VideoEvent>(p, vid.id, (e) => {
    let pc = setKeyInterp(e.panCrop, e.panCrop.keys[0].time, 'sharp');
    pc = { ...addKey(pc, S / 2), ref: [624, 352] };
    let fx = animateEffect(e.effects[0], 0);
    fx = setEffectParamsAt(fx, S, { hue: 0.5, saturation: 1, lightness: 1 });
    return { ...e, panCrop: pc, effects: [fx, e.effects[1]], crossfadeIn: false };
  });
  const aud = p.tracks.find((t) => t.type === 'audio')!.events[0];
  p = setPitch(p, [aud.id], -1234);
  p = { ...p, assets: { ...p.assets, snd: { ...p.assets.snd, loop: true } } };
  const text = serializeProject(p, 'test');
  assert.equal(JSON.parse(text).version, 2);
  const loaded = parseProject(text);
  assert.deepEqual(loaded, JSON.parse(text).project);
  const e = loaded.tracks[0].events[0] as VideoEvent;
  assert.ok(e.panCrop.keys[0].span, 'the subdivided sharp curve keeps its span');
  assert.equal(e.effects[0].keys!.length, 2);
});

test('version 1 projects migrate to what they meant', () => {
  for (const auto of [true, false]) {
    const doc = JSON.parse(serializeProject(richProject(), 'test'));
    doc.version = 1;
    doc.project.settings.autoCrossfade = auto;
    for (const t of doc.project.tracks) for (const ev of t.events) { delete ev.crossfadeIn; delete ev.crossfadeOut; delete ev.pitch; }
    const p = parseProject(JSON.stringify(doc));
    for (const ev of p.tracks.flatMap((t) => t.events)) {
      assert.equal(ev.crossfadeIn, auto);
      assert.equal(ev.crossfadeOut, auto);
      if (ev.type === 'audio') assert.equal(ev.pitch, 0);
      else assert.ok(ev.effects.every((fx) => fx.keys === undefined));
    }
  }
  // Fields version 1 could not hold are not read from a version 1 file.
  const doc = JSON.parse(serializeProject(richProject(), 'test'));
  doc.version = 1;
  doc.project.tracks[0].events[0].panCrop.keys[0].interp = 'smooth';
  assert.throws(() => parseProject(JSON.stringify(doc)), /interp/);
});

test('version 2 values are validated', () => {
  const doc = JSON.parse(serializeProject(richProject(), 'test'));
  const bad = (mutate: (d: any) => void, pattern: RegExp) => {
    const d = structuredClone(doc);
    mutate(d);
    assert.throws(() => parseProject(JSON.stringify(d)), pattern);
  };
  const audio = (d: any) => d.project.tracks.find((t: any) => t.type === 'audio').events[0];
  bad((d) => { d.project.tracks[0].events[0].panCrop.keys[0].interp = 'bounce'; }, /interp/);
  bad((d) => { d.project.tracks[0].events[0].panCrop.keys[0].span = [0.5, 0.2]; }, /span/);
  bad((d) => { d.project.tracks[0].events[0].panCrop.keys[0].span = [0, 2]; }, /span/);
  bad((d) => { d.project.tracks[0].events[0].panCrop.ref = [0, 100]; }, /ref/);
  bad((d) => { audio(d).pitch = 2401; }, /pitch/);
  bad((d) => { audio(d).pitch = 1.5; }, /pitch/);
  bad((d) => { delete audio(d).crossfadeIn; }, /crossfadeIn/);
  bad((d) => { d.project.tracks[0].events[0].effects[0].keys = []; }, /at least one keyframe/);
  bad((d) => { d.project.tracks[0].events[0].effects[0].keys = [{ time: 0, interp: 'linear', params: {} }, { time: 0, interp: 'linear', params: {} }]; }, /duplicate/);
  bad((d) => { d.project.assets.img.loop = true; }, /loop/);
  bad((d) => { d.version = 3; }, /newer SandBox/);
  // Effect key parameters are clamped like static ones.
  const d = structuredClone(doc);
  d.project.tracks[0].events[0].effects[0].keys = [{ time: 0, interp: 'fast', params: { hue: 7, saturation: 'x' } }];
  const fx = (parseProject(JSON.stringify(d)).tracks[0].events[0] as VideoEvent).effects[0];
  assert.deepEqual(fx.keys![0].params, { hue: 1, saturation: 1, lightness: 1 });
});
