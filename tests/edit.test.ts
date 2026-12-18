import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addTrack, copyEvents, deleteEvents, duplicateEvents, groupEvents, insertMedia, insertText, moveEvents, moveTrack, pasteEvents, removeTrack, splitEvents, trimEvents, ungroupEvents, updateEvent } from '../src/core/edit.ts';
import { animTime, eventEnd, findEvent, type Project, type VideoEvent } from '../src/core/model.ts';
import { addKey, evalPan, setPanAt } from '../src/core/pancrop.ts';
import { FRAME30, S, events, sampleProject } from './helpers.ts';

test('A/V media creates linked video and audio events of the media length', () => {
  const { project, ids } = insertMedia(sampleProject(), 'av', 2 * S);
  const ev = events(project);
  assert.equal(ev.length, 2);
  assert.deepEqual(ev.map((e) => [e.type, e.start, e.length, e.offset]), [['video', 2 * S, 10 * S, 0], ['audio', 2 * S, 10 * S, 0]]);
  assert.ok(ev[0].groupId && ev[0].groupId === ev[1].groupId);
  assert.deepEqual(new Set(ids), new Set(ev.map((e) => e.id)));
});

test('stills get a default length; audio-only media creates one audio event', () => {
  let { project } = insertMedia(sampleProject(), 'img', 0);
  ({ project } = insertMedia(project, 'snd', 0));
  const ev = events(project);
  assert.deepEqual(ev.map((e) => [e.type, e.length, e.groupId]), [['video', 5 * S, null], ['audio', 4 * S, null]]);
});

test('split preserves total duration, source alignment and links each half', () => {
  const { project } = insertMedia(sampleProject(), 'av', 1 * S);
  const at = 4 * S + 7 * FRAME30;
  const { project: p2, rightIds } = splitEvents(project, null, at);
  const ev = events(p2);
  assert.equal(ev.length, 4);
  assert.equal(rightIds.length, 2);
  for (const type of ['video', 'audio']) {
    const [l, r] = ev.filter((e) => e.type === type);
    assert.equal(l.length + r.length, 10 * S);
    assert.equal(eventEnd(l), r.start);
    assert.equal(r.offset, l.offset + l.length);
    // Every timeline time maps to the same source time as before.
    for (const t of [at - 1, at, at + 1]) {
      const e = t < at ? l : r;
      assert.equal(e.offset + (t - e.start), t - 1 * S);
    }
  }
  const lefts = ev.filter((e) => e.start === 1 * S);
  const rights = ev.filter((e) => e.start === at);
  assert.equal(lefts[0].groupId, lefts[1].groupId);
  assert.equal(rights[0].groupId, rights[1].groupId);
  assert.notEqual(lefts[0].groupId, rights[0].groupId);
});

test('split with selection splits only the selection and its group', () => {
  let { project } = insertMedia(sampleProject(), 'av', 0);
  ({ project } = insertMedia(project, 'snd', 0));
  const vid = events(project).find((e) => e.type === 'video')!;
  const { project: p2 } = splitEvents(project, [vid.id], 2 * S);
  assert.equal(events(p2).length, 5);
  assert.equal(events(p2).filter((e) => e.source.kind === 'media' && e.source.assetId === 'snd').length, 1);
});

test('split keeps the visible Pan/Crop animation continuous', () => {
  const { project } = insertMedia(sampleProject(), 'img', 0);
  let p = project;
  const id = events(p)[0].id;
  p = updateEvent<VideoEvent>(p, id, (e) => {
    let pc = addKey(e.panCrop, 4 * S);
    pc = setPanAt(pc, 4 * S, { ...evalPan(pc, 4 * S), x: 100, rotation: 90 });
    return { ...e, panCrop: pc };
  });
  const before = (t: number) => evalPan((events(p)[0] as VideoEvent).panCrop, animTime(events(p)[0], t));
  const { project: p2 } = splitEvents(p, null, 2 * S + 3 * FRAME30);
  const [l, r] = events(p2) as unknown as VideoEvent[];
  for (const t of [S, 2 * S + 3 * FRAME30 - 1, 2 * S + 3 * FRAME30, 3 * S, 4.5 * S]) {
    const e = t < r.start ? l : r;
    assert.deepEqual(evalPan(e.panCrop, animTime(e, t)), before(t));
  }
});

test('trim respects source bounds, minimum length and group sync', () => {
  const { project } = insertMedia(sampleProject(), 'av', 2 * S);
  const vid = events(project)[0];
  // Extending the start past the media start clamps at offset 0.
  assert.equal(trimEvents(project, [vid.id], 'start', -S), project);
  // Trimming the start keeps the remaining content in place.
  const p2 = trimEvents(project, [vid.id], 'start', 3 * S);
  for (const e of events(p2)) assert.deepEqual([e.start, e.offset, e.length], [5 * S, 3 * S, 7 * S]);
  // Extending the end past the media end clamps.
  const p3 = trimEvents(p2, [vid.id], 'end', 50 * S);
  assert.equal(p3, p2);
  // Shrinking past the minimum keeps one frame.
  const p4 = trimEvents(p2, [vid.id], 'end', -100 * S);
  for (const e of events(p4)) assert.equal(e.length, FRAME30);
  // Re-extending the start restores the original content alignment.
  const p5 = trimEvents(p2, [vid.id], 'start', -3 * S);
  for (const e of events(p5)) assert.deepEqual([e.start, e.offset, e.length], [2 * S, 0, 10 * S]);
});

test('stills and text can be extended without source limits', () => {
  const { project, id } = insertText(sampleProject(), 0);
  const p = trimEvents(project, [id], 'end', 100 * S);
  assert.equal(findEvent(p, id)!.event.length, 105 * S);
});

test('move preserves source offsets, clamps at zero and moves groups together', () => {
  const { project } = insertMedia(sampleProject(), 'av', 2 * S);
  const vid = events(project)[0];
  const p = moveEvents(project, [vid.id], -5 * S);
  for (const e of events(p)) assert.deepEqual([e.start, e.offset], [0, 0]);
  const p2 = moveEvents(project, [vid.id], 3 * S);
  for (const e of events(p2)) assert.equal(e.start, 5 * S);
});

test('vertical moves change only the dragged type and stay within compatible tracks', () => {
  let { project } = insertMedia(sampleProject(), 'av', 0);
  project = addTrack(project, 'video', 1).project;
  const vid = events(project).find((e) => e.type === 'video')!;
  const p = moveEvents(project, [vid.id], 0, 5, 'video');
  assert.equal(p.tracks[1].events[0]?.id, vid.id);
  assert.equal(p.tracks[0].events.length, 0);
  assert.equal(p.tracks.find((t) => t.type === 'audio')!.events.length, 1);
  assert.equal(moveEvents(p, [vid.id], 0, 1, 'video'), p);
});

test('duplicate and paste create independent copies with new links', () => {
  const { project } = insertMedia(sampleProject(), 'av', 0);
  const vid = events(project)[0];
  const { project: p2, ids } = duplicateEvents(project, [vid.id]);
  const ev = events(p2);
  assert.equal(ev.length, 4);
  const copies = ev.filter((e) => ids.includes(e.id));
  assert.ok(copies.every((e) => e.start === 10 * S));
  assert.equal(copies[0].groupId, copies[1].groupId);
  assert.notEqual(copies[0].groupId, vid.groupId);
  const clip = copyEvents(p2, [vid.id])!;
  const { project: p3 } = pasteEvents(p2, clip, 30 * S);
  assert.equal(events(p3).length, 6);
  // Editing a copy leaves the original untouched.
  const p4 = updateEvent<VideoEvent>(p3, copies.find((e) => e.type === 'video')!.id, (e) => ({ ...e, opacity: 0.5 }));
  assert.equal((findEvent(p4, vid.id)!.event as VideoEvent).opacity, 1);
});

test('delete removes groups; ungroup unlinks; group links', () => {
  const { project } = insertMedia(sampleProject(), 'av', 0);
  const [v, a] = events(project);
  assert.equal(events(deleteEvents(project, [v.id])).length, 0);
  const un = ungroupEvents(project, [v.id, a.id]);
  assert.equal(events(deleteEvents(un, [v.id])).length, 1);
  const re = groupEvents(un, [v.id, a.id]);
  assert.equal(events(deleteEvents(re, [a.id])).length, 0);
});

test('track management keeps unchanged tracks by identity', () => {
  const p = sampleProject();
  const { project, trackId } = addTrack(p, 'video', 0);
  assert.equal(project.tracks[0].id, trackId);
  assert.equal(project.tracks[1], p.tracks[0]);
  const moved = moveTrack(project, trackId, 5);
  assert.equal(moved.tracks.at(-1)!.id, trackId);
  assert.equal(removeTrack(moved, trackId).tracks.length, 2);
});

test('edits never mutate the previous project', () => {
  const { project } = insertMedia(sampleProject(), 'av', 0);
  const frozen = structuredClone(project);
  const vid = events(project)[0];
  splitEvents(project, null, S);
  moveEvents(project, [vid.id], S, 1, 'video');
  trimEvents(project, [vid.id], 'start', S);
  duplicateEvents(project, [vid.id]);
  assert.deepEqual(project, frozen);
});

test('slipping moves the content of a group under it, clamped to the source', async () => {
  const { slipEvents } = await import('../src/core/edit.ts');
  const { project, ids } = insertMedia(sampleProject(), 'av', 2 * S);
  const short = trimEvents(project, ids, 'end', -6 * S);
  const r = slipEvents(short, [ids[0]], 3 * S);
  assert.equal(r.applied, 3 * S);
  for (const e of events(r.project)) assert.deepEqual([e.start, e.length, e.offset], [2 * S, 4 * S, 3 * S]);
  const clamped = slipEvents(short, [ids[1]], 100 * S);
  assert.equal(clamped.applied, 6 * S, 'stops at the end of the 10 s source');
  assert.equal(slipEvents(short, ids, -1).applied, 0, 'cannot read before the source start');
});

test('replacing media keeps every event property, records the reference size, and needs the streams in use', async () => {
  const { replaceAsset, replacementPlan, setAssetLoop } = await import('../src/core/edit.ts');
  const { asset } = await import('./helpers.ts');
  let { project } = insertMedia(sampleProject(), 'av', 0);
  project = trimEvents(project, events(project).map((e) => e.id), 'start', 2 * S);
  const v = asset('new', 'video', 4, { video: { width: 640, height: 480, codec: 'vp9', fps: 25, rotation: 0 } });
  const plan = replacementPlan(project, 'av', v);
  assert.deepEqual(plan.errors, []);
  assert.ok(plan.tooShort, 'events read up to 10 s of a 4 s file');
  assert.ok(plan.notes.some((n) => n.includes('shape differs')));
  const r = replaceAsset(project, 'av', v, true);
  // 0.2.1: the logical entry keeps its id and its own name; it now reads the new file.
  assert.equal(r.assets.new, undefined);
  assert.equal(r.assets.av.name, 'new.bin');
  assert.equal(r.assets.av.fingerprint, 'fp-new');
  assert.equal(r.assets.av.original, 'av.bin');
  assert.equal(r.assets.av.loop, true);
  for (const [a, b] of events(project).map((e, i) => [e, events(r)[i]] as const)) {
    assert.deepEqual({ ...b, panCrop: null }, { ...a, panCrop: null });
    assert.equal((b.source as { assetId: string }).assetId, 'av');
    // 0.2.7: an event that only shows its whole picture shows the new one whole, as VEGAS does.
    if (b.type === 'video') { assert.equal(b.panCrop.ref, undefined); assert.deepEqual(b.panCrop.keys.map((k) => [Math.round(k.w * 1e6) / 1e6, k.h]), [[Math.round(((480 * 16) / 9) * 1e6) / 1e6, 480]], 'its default box: the whole picture, in the frame\'s shape'); }
  }
  // A box of its own keeps its values and records the size they were made for.
  const zoomed: Project = { ...project, tracks: project.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' ? { ...e, panCrop: { ...e.panCrop, keys: e.panCrop.keys.map((k) => ({ ...k, w: k.w / 2, h: k.h / 2 })) } } : e)) })) };
  const rz = replaceAsset(zoomed, 'av', v, true);
  for (const [a, b] of events(zoomed).map((e, i) => [e, events(rz)[i]] as const)) {
    if (b.type === 'video') { assert.deepEqual(b.panCrop.ref, [1920, 1080]); assert.deepEqual(b.panCrop.keys, (a as VideoEvent).panCrop.keys); }
  }
  // Replacing back to the original size drops the reference.
  assert.ok(events(replaceAsset(rz, 'av', { ...asset('again', 'video', 10), loop: undefined }, false)).every((e) => e.type !== 'video' || !e.panCrop.ref));
  const back = replaceAsset(r, 'av', { ...asset('again', 'video', 10), loop: undefined }, false);
  assert.ok(events(back).every((e) => e.type !== 'video' || !e.panCrop.ref));
  assert.equal(back.assets.av.original, 'av.bin', 'the entry keeps the name it was created with');
  assert.ok(replacementPlan(project, 'av', asset('mute', 'video', 20, { audio: undefined })).errors.length, 'audio events need sound');
  assert.ok(replacementPlan(project, 'av', asset('blind', 'audio', 20, { video: undefined })).errors.length, 'video events need a picture');
  assert.equal(setAssetLoop(r, 'av', false), null, 'cannot stop looping while events read past the end');
  assert.equal(setAssetLoop(back, 'av', true)!.assets.av.loop, true);
});
