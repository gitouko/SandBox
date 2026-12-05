import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addEffect, adjustPitch, duplicateEvents, insertMedia, setPitch, splitEvents, trimEvents, updateEffect, updateEvent } from '../src/core/edit.ts';
import { animateEffect, createEffect, effectAt, effectParams, setEffectParamsAt, stopAnimation, type Effect, type VignetteParams } from '../src/core/effects.ts';
import type { AudioEvent, Project, VideoEvent } from '../src/core/model.ts';
import { animTime } from '../src/core/model.ts';
import { addKey, evalPan, setKeyInterp, setPanAt } from '../src/core/pancrop.ts';
import { S, sampleProject } from './helpers.ts';

const F = S / 60;

/** A 10 s clip whose Pan/Crop moves with smooth interpolation and whose HSL hue is animated. */
function animated(): { project: Project; id: string } {
  const { project, ids } = insertMedia(sampleProject(), 'av', 0);
  const id = ids[0];
  const p = updateEvent<VideoEvent>(project, id, (e) => {
    let pc = addKey(e.panCrop, 8 * S);
    pc = setPanAt(pc, 8 * S, { ...evalPan(pc, 8 * S), x: 1500, rotation: 270, flipH: true });
    pc = setKeyInterp(pc, 0, 'smooth');
    let fx = animateEffect(createEffect('hsl'), 0);
    fx = setEffectParamsAt(fx, 6 * S, { hue: 0.8, saturation: 0.5, lightness: 1.2 });
    fx = { ...fx, anim: Object.fromEntries(Object.entries(fx.anim!).map(([id, keys]) => [id, keys.map((k) => (k.time === 0 ? { ...k, interp: 'sharp' } : k))])) } as Effect;
    return { ...e, panCrop: pc, effects: [fx, createEffect('invert')] };
  });
  return { project: p, id };
}

const video = (p: Project, id: string) => p.tracks.flatMap((t) => t.events).find((e) => e.id === id) as VideoEvent;

test('a split right half starts with an editable keyframe holding exactly the animated state', () => {
  const { project, id } = animated();
  const before = video(project, id);
  const { project: split, rightIds } = splitEvents(project, null, 3 * S + 7 * F);
  const right = video(split, rightIds.find((r) => video(split, r))!);
  const left = video(split, id);
  const at = right.offset;
  assert.ok(right.panCrop.keys.some((k) => k.time === at), 'Pan/Crop key at the right half\'s first frame');
  assert.ok(Object.values(right.effects[0].anim!).every((keys) => keys.some((k) => k.time === at)), 'a key at the right half\'s first frame in every animated parameter');
  assert.equal(right.effects[1].anim, undefined, 'static effects stay static');
  assert.deepEqual(left.panCrop, before.panCrop, 'the left half is unchanged');
  // Both halves evaluate exactly as the unsplit event did, frame by frame.
  for (let t = 0; t < 10 * S; t += 5 * F) {
    const e = t < 3 * S + 7 * F ? left : right;
    const a = evalPan(before.panCrop, animTime(before, t));
    const b = evalPan(e.panCrop, animTime(e, t));
    for (const k of ['x', 'y', 'w', 'h', 'rotation'] as const) assert.ok(Math.abs(a[k] - b[k]) < 1e-9, `${k} at ${t}`);
    assert.equal(a.flipH, b.flipH);
    const pa = effectParams(before.effects[0], animTime(before, t));
    const pb = effectParams(e.effects[0], animTime(e, t));
    for (const k of ['hue', 'saturation', 'lightness'] as const) assert.ok(Math.abs((pa as never)[k] - (pb as never)[k]) < 1e-9, `${k} at ${t}`);
  }
});

test('splitting on an existing keyframe or a static event adds no keys; repeated splits stay exact', () => {
  const { project, id } = animated();
  const onKey = splitEvents(project, null, 8 * S);
  const right = video(onKey.project, onKey.rightIds.find((r) => video(onKey.project, r))!);
  assert.equal(right.panCrop.keys.length, video(project, id).panCrop.keys.length, 'no duplicate key at 8 s');
  const { project: plain, ids } = insertMedia(sampleProject(), 'av', 0);
  const s2 = splitEvents(plain, null, 4 * S);
  const r2 = video(s2.project, s2.rightIds.find((r) => video(s2.project, r))!);
  assert.equal(r2.panCrop.keys.length, 1, 'static Pan/Crop stays static');
  assert.ok(ids.length);
  let p = project;
  const original = video(project, id);
  for (const at of [1 * S, 2 * S + 3 * F, 2 * S + 4 * F, 5 * S, 9 * S]) p = splitEvents(p, null, at).project;
  for (const e of p.tracks[0].events as VideoEvent[]) {
    for (let t = e.start; t < e.start + e.length; t += 3 * F) {
      const a = evalPan(original.panCrop, animTime(original, t));
      const b = evalPan(e.panCrop, animTime(e, t));
      assert.ok(Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.rotation - b.rotation) < 1e-9);
    }
  }
});

test('trimming keeps keyframes outside the event, so extending it again restores the animation', () => {
  const { project, id } = animated();
  const short = trimEvents(project, [id], 'end', -5 * S);
  assert.deepEqual(video(short, id).panCrop, video(project, id).panCrop);
  const back = trimEvents(short, [id], 'end', 5 * S);
  assert.deepEqual(video(back, id), video(project, id));
});

test('duplicates get independent effect instances and keys', () => {
  const { project, id } = animated();
  const d = duplicateEvents(project, [id]);
  const copy = video(d.project, d.ids.find((x) => video(d.project, x))!);
  const orig = video(d.project, id);
  assert.notEqual(copy.effects[0].id, orig.effects[0].id);
  const edited = updateEffect(d.project, copy.id, copy.effects[0].id, (fx) => setEffectParamsAt(fx, copy.offset, { hue: 0.1, saturation: 1, lightness: 1 }));
  assert.deepEqual(video(edited, id).effects, orig.effects, 'editing the copy leaves the original alone');
});

test('effect animation: static until enabled, keys at the cursor once animated, off keeps the values at the cursor', () => {
  const fx = createEffect('vignette');
  const moved = setEffectParamsAt(fx, 5 * S, { ...fx.params, outer: 2 });
  assert.equal(moved.anim, undefined);
  assert.equal((effectParams(moved, 0) as VignetteParams).outer, 2);
  let a = animateEffect(fx, 0);
  a = setEffectParamsAt(a, 4 * S, { ...fx.params, outer: 2, color: [1, 0, 0, 1], invert: true });
  assert.equal(a.anim!.outer.length, 2);
  assert.equal(a.anim!.inner.length, 1, 'parameters that did not change get no key');
  const mid = effectParams(a, 2 * S) as VignetteParams;
  assert.ok(Math.abs(mid.outer - 1.5) < 1e-12);
  assert.deepEqual(mid.color, [0.5, 0, 0, 1]);
  assert.equal(mid.invert, false, 'switches change at the next key');
  assert.equal((effectParams(a, 4 * S) as VignetteParams).invert, true);
  const rendered = effectAt(a, 2 * S);
  assert.equal(rendered.anim, undefined);
  const off = stopAnimation(a, 2 * S);
  assert.equal(off.anim, undefined);
  assert.deepEqual(off.params, mid);
});

test('adding an effect to several events gives each its own instance and skips audio', () => {
  let { project, ids } = insertMedia(sampleProject(), 'av', 0);
  const second = insertMedia(project, 'av', 10 * S);
  project = second.project;
  const all = [...ids, ...second.ids];
  const { project: p, added } = addEffect(project, all, 'invert');
  assert.equal(added.size, 2);
  assert.equal(new Set(added.values()).size, 2);
  for (const e of p.tracks.flatMap((t) => t.events)) {
    if (e.type === 'video') assert.equal(e.effects.length, 1);
    else assert.ok(!('effects' in e));
  }
});

test('pitch changes each audio event from its own value, clamped on its own, and never touches video', () => {
  let { project, ids } = insertMedia(sampleProject(), 'av', 0);
  const more = insertMedia(project, 'av', 10 * S);
  const third = insertMedia(more.project, 'snd', 20 * S);
  project = third.project;
  const audio = [...ids, ...more.ids, ...third.ids].filter((x) => project.tracks.some((t) => t.type === 'audio' && t.events.some((e) => e.id === x)));
  const [a, b, c] = audio;
  project = setPitch(project, [a], -500);
  project = setPitch(project, [b], 400);
  project = setPitch(project, [c], 2000);
  const up = adjustPitch(project, [...ids, ...more.ids, ...third.ids], 1200);
  const pitch = (p: Project, x: string) => (p.tracks.flatMap((t) => t.events).find((e) => e.id === x) as AudioEvent).pitch;
  assert.deepEqual([pitch(up, a), pitch(up, b), pitch(up, c)], [700, 1600, 2400]);
  assert.deepEqual(up.tracks.filter((t) => t.type === 'video'), project.tracks.filter((t) => t.type === 'video'));
  assert.equal(adjustPitch(up, [c], 100), up, 'already at the limit: no change, no undo step');
  assert.equal(pitch(adjustPitch(up, [a], 1), a), 701);
  assert.equal(pitch(setPitch(up, [a, b, c], 0), b), 0);
});
