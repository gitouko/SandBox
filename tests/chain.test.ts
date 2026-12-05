import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PAN_CROP, addEffect, chainOrder, duplicateEvents, insertMedia, moveChainItem, removeEffect, splitEvents, updateEvent } from '../src/core/edit.ts';
import { animateEffect, setEffectParamsAt } from '../src/core/effects.ts';
import type { Project, VideoEvent } from '../src/core/model.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { S, sampleProject } from './helpers.ts';

function withChain(): { p: Project; id: string; fx: string[] } {
  const { project, ids } = insertMedia(sampleProject(), 'av', 0);
  let p = project;
  const fx: string[] = [];
  for (const kind of ['hsl', 'invert', 'vignette'] as const) {
    const r = addEffect(p, [ids[0]], kind);
    p = r.project;
    fx.push(r.added.get(ids[0])!);
  }
  return { p, id: ids[0], fx };
}
const ev = (p: Project, id: string) => p.tracks.flatMap((t) => t.events).find((e) => e.id === id) as VideoEvent;

test('Pan/Crop starts first; effects are added after it', () => {
  const { p, id, fx } = withChain();
  assert.deepEqual(chainOrder(ev(p, id)), [PAN_CROP, ...fx]);
  assert.equal(ev(p, id).panCropIndex, undefined);
});

test('reordering moves effects across Pan/Crop and keeps each instance (and its keys)', () => {
  let { p, id, fx } = withChain();
  p = updateEvent<VideoEvent>(p, id, (e) => ({ ...e, effects: e.effects.map((f) => (f.id === fx[2] ? setEffectParamsAt(animateEffect(f, 0), S, { outer: 2 }) : f)) }));
  const animated = ev(p, id).effects.find((f) => f.id === fx[2]);
  p = moveChainItem(p, id, fx[2], 0);
  assert.deepEqual(chainOrder(ev(p, id)), [fx[2], PAN_CROP, fx[0], fx[1]]);
  assert.equal(ev(p, id).panCropIndex, 1);
  assert.equal(ev(p, id).effects.find((f) => f.id === fx[2]), animated, 'the same instance, animation attached');
  p = moveChainItem(p, id, PAN_CROP, 3);
  assert.deepEqual(chainOrder(ev(p, id)), [fx[2], fx[0], fx[1], PAN_CROP]);
  assert.equal(ev(p, id).panCropIndex, 3);
  assert.equal(moveChainItem(p, id, fx[0], 1), p, 'moving to the same place changes nothing');
  // Removing an effect before Pan/Crop keeps Pan/Crop after the others.
  p = removeEffect(p, id, fx[0]);
  assert.deepEqual(chainOrder(ev(p, id)), [fx[2], fx[1], PAN_CROP]);
  p = removeEffect(p, id, fx[2]);
  p = removeEffect(p, id, fx[1]);
  assert.deepEqual(chainOrder(ev(p, id)), [PAN_CROP]);
  assert.equal(ev(p, id).panCropIndex, undefined);
});

test('split, duplicate and save keep the chain order', () => {
  let { p, id, fx } = withChain();
  p = moveChainItem(p, id, PAN_CROP, 2);
  const split = splitEvents(p, null, 4 * S);
  const right = ev(split.project, split.rightIds.find((r) => ev(split.project, r))!);
  assert.equal(right.panCropIndex, 2);
  assert.deepEqual(right.effects.map((f) => f.kind), ['hsl', 'invert', 'vignette']);
  const dup = duplicateEvents(p, [id]);
  const copy = ev(dup.project, dup.ids.find((x) => ev(dup.project, x))!);
  assert.equal(copy.panCropIndex, 2);
  const loaded = parseProject(serializeProject(p, 't'));
  assert.deepEqual(chainOrder(ev(loaded, id)), [fx[0], fx[1], PAN_CROP, fx[2]]);
});
