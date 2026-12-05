import { test } from 'node:test';
import assert from 'node:assert/strict';
import { insertMedia, insertText, splitEvents, updateEvent } from '../src/core/edit.ts';
import { createEffect } from '../src/core/effects.ts';
import type { VideoEvent } from '../src/core/model.ts';
import { addKey } from '../src/core/pancrop.ts';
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
