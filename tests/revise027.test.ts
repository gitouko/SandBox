/**
 * Re-evaluate Native Compatibility, 0.2.7's parts (`veg/revise.ts`): each is made only where the
 * project still has what an earlier import made, is counted where it was edited since, and doing
 * it twice changes nothing. The Missing plug-ins policy is never switched on here.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, type Asset, type Project, type TimelineEvent, type VideoEvent } from '../src/core/model.ts';
import { defaultPanCrop } from '../src/core/pancrop.ts';
import { createEffect, type Effect } from '../src/core/effects.ts';
import { createTransition } from '../src/core/transitions.ts';
import { REVISION_PARTS, reviseNative, type RevisionPart } from '../src/core/veg/revise.ts';
import { TICKS_PER_SECOND as S } from '../src/core/time.ts';

const ALL = new Set<RevisionPart>(REVISION_PARTS.map((p) => p.id));
const asset = (id: string, over: Partial<Asset> = {}): Asset => ({ id, kind: 'video', name: `${id}.mp4`, size: 1, lastModified: 0, fingerprint: id, duration: 60 * S, origin: `C:\\${id}.mp4`, video: { width: 640, height: 360, codec: 'avc', fps: 30, rotation: 0 }, audio: { sampleRate: 44100, channels: 2, codec: 'aac' }, ...over });
const fade = createTransition('dissolve', {}, 'smooth');
const video = (more: Partial<VideoEvent> = {}): VideoEvent => ({
  id: 'e1', type: 'video', start: 0, length: 4 * S, offset: 0, groupId: null, source: { kind: 'media', assetId: 'm' }, panCrop: { ...defaultPanCrop([640, 360], [1280, 720]), fit: 'stretch' }, effects: [], opacity: 1,
  fadeIn: S, transition: fade, native: { id: '7' }, ...more,
} as VideoEvent);
const generated = (more: Partial<VideoEvent> = {}): VideoEvent => video({ id: 'g1', start: 5 * S, source: { kind: 'generated', generator: 'solid-color', params: { color: [0, 0, 0, 0] } }, fadeIn: undefined, transition: undefined, native: { id: '9', notes: ['generator-unsupported'] }, ...more } as Partial<VideoEvent>);
const project = (events: TimelineEvent[], more: Partial<Project> = {}, assets: Asset[] = [asset('m')]): Project => {
  const p = createProject();
  return { ...p, assets: Object.fromEntries(assets.map((a) => [a.id, a])), native: { file: 'old.veg' } as never, tracks: [{ id: 'v', type: 'video', name: 'V', mute: false, solo: false, volume: 1, events } as never], ...more };
};

/** What an earlier version made of a project. */
const earlier = () => project([video(), generated()], { markers: [{ id: 'k', time: 2 * S, name: 'Verse' }] }, [asset('m', { loop: true })]);
/** What 0.2.7 reads from its file. */
const original = () => {
  const keys = defaultPanCrop([640, 360], [1280, 720]).keys.map((k) => ({ ...k, px: 100, py: 50, smoothness: 0.5 }));
  const swirl = createEffect('invert') as Effect;
  const e = video({ panCrop: { ...defaultPanCrop([640, 360], [1280, 720]), fit: 'stretch', fill: false, keys }, transition: createTransition('star-wipe', { points: 6 }, 'smooth'), takes: [{ assetId: 'alt', start: 0, name: 'Second' }] });
  const g = generated({ source: { kind: 'generated', generator: 'noise-texture', params: { style: 'smooth' } }, native: { id: '9' } } as Partial<VideoEvent>);
  const p = project([e, g], { markers: [{ id: 'r', time: 2 * S, name: 'Verse', length: 3 * S }] }, [asset('m'), asset('alt')]);
  return { ...p, tracks: p.tracks.map((t) => ({ ...t, postEffects: [swirl] })) } as Project;
};
const v = (p: Project, id = 'e1') => p.tracks[0].events.find((e) => e.id === id) as VideoEvent;

test('0.2.7\'s parts: placement, loops by whole samples, Pan/Crop centers, Track FX after Composite, transitions, regions, takes, generators', () => {
  const p = earlier();
  const r = reviseNative(p, { parts: ALL, original: original(), media: new Map([['m', {}]]) });
  const q = r.project;
  assert.equal(q.settings.placement, 'vegas');
  assert.equal(q.settings.chainStop, undefined, 'the Missing plug-ins policy stays the person\'s choice');
  assert.equal(q.assets.m.audio?.wholeLoop, true);
  const e = v(q);
  assert.equal(e.panCrop.fill, false);
  assert.deepEqual(e.panCrop.keys.map((k) => [k.px, k.py, k.smoothness]), [[100, 50, 0.5]]);
  assert.equal(e.transition?.kind, 'star-wipe');
  assert.deepEqual(e.takes?.map((t) => [q.assets[t.assetId]?.origin, t.name]), [['C:\\alt.mp4', 'Second']], 'the take\'s media entry comes with it');
  assert.deepEqual(q.markers?.map((m) => [m.time, m.length]), [[2 * S, 3 * S]]);
  assert.equal(q.tracks[0].postEffects?.[0]?.kind, 'invert');
  const g = v(q, 'g1');
  assert.equal(g.source.kind === 'generated' && g.source.generator, 'noise-texture');
  assert.ok(!g.native?.notes?.includes('generator-unsupported'));
  for (const part of ['placement', 'sound', 'pancrop', 'trackfx', 'transitions', 'regions', 'takes', 'generators'] as const) assert.ok(r.changed.has(part), part);
  // Twice: nothing more.
  const again = reviseNative(q, { parts: ALL, original: original(), media: new Map([['m', {}]]) });
  assert.equal(again.project, q);
  assert.equal(again.changed.size, 0);
});

test('Without the file only what the project itself shows is corrected; each part can be left out', () => {
  const p = earlier();
  const r = reviseNative(p, { parts: ALL });
  assert.deepEqual([...r.changed.keys()].sort(), ['placement']);
  const none = reviseNative(p, { parts: new Set<RevisionPart>(['effects']), original: original() });
  assert.equal(none.project, p);
});

test('What was edited since stays as it is and is counted', () => {
  const p = earlier();
  const edited = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === 'e1' ? { ...e, transition: createTransition('linear-wipe', {}, 'smooth'), panCrop: { ...(e as VideoEvent).panCrop, keys: (e as VideoEvent).panCrop.keys.map((k) => ({ ...k, x: k.x + 40 })) } } : e.id === 'g1' ? { ...e, source: { kind: 'generated', generator: 'solid-color', params: { color: [1, 0, 0, 1] } } } : e)) })) } as Project;
  const r = reviseNative(edited, { parts: ALL, original: original() });
  const e = v(r.project);
  assert.equal(e.transition?.kind, 'linear-wipe');
  assert.equal(e.panCrop.keys[0].px, undefined);
  assert.equal(v(r.project, 'g1').source.kind === 'generated' && (v(r.project, 'g1').source as { generator: string }).generator, 'solid-color');
  for (const part of ['transitions', 'pancrop', 'generators'] as const) assert.equal(r.edited.get(part), 1, part);
  // A marker moved since is not the region's start any more.
  const moved = { ...p, markers: [{ id: 'k', time: 3 * S, name: 'Verse' }] };
  assert.equal(reviseNative(moved, { parts: new Set<RevisionPart>(['regions']), original: original() }).project, moved);
});

test('Framing of replaced media covers Maintain aspect ratio too, once', () => {
  const e = video({ fit: undefined, panCrop: { ...defaultPanCrop([640, 360], [1280, 720]), ref: [480, 360] } } as Partial<VideoEvent>);
  const p = project([e]);
  const r = reviseNative(p, { parts: new Set<RevisionPart>(['framing']) });
  assert.equal(v(r.project).panCrop.fit, 'stretch');
  assert.equal(reviseNative(r.project, { parts: new Set<RevisionPart>(['framing']) }).project, r.project);
});
