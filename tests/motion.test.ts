/**
 * 0.2.2 Track Motion: the box's transform (position, size, flips, orientation, rotation about an
 * offset center), halos, keyframes in project time, storage and the neutral fast path.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addAsset, insertMedia, setTrackMotion } from '../src/core/edit.ts';
import { createProject, type Project } from '../src/core/model.ts';
import {
  IDENTITY_BOX, DEFAULT_SHADOW, addMotionKey, apply, boxAt, boxCenter, boxMatrix, boxOf, compose, createHalo, createMotion, haloMatrix,
  invert, isNeutralMotion, motionAt, setBoxAt, type MotionBox, type TrackMotion,
} from '../src/core/motion.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { asset, S } from './helpers.ts';

const F: [number, number] = [1920, 1080];
const near = (a: [number, number], b: [number, number], msg = '') => assert.ok(Math.hypot(a[0] - b[0], a[1] - b[1]) < 1e-6, `${msg} ${a} ≠ ${b}`);
const box = (b: Partial<MotionBox>): MotionBox => ({ ...IDENTITY_BOX, ...b });

test('the identity box leaves the picture where it is', () => {
  const m = boxMatrix(IDENTITY_BOX, F);
  for (const p of [[0, 0], [1920, 0], [960, 540], [1920, 1080], [13, 700]] as [number, number][]) near(apply(m, ...p), p);
});

test('position is from the frame center with y up; size scales about the box center', () => {
  near(apply(boxMatrix(box({ w: 0.5, h: 0.5 }), F), 0, 0), [480, 270], 'half size');
  near(apply(boxMatrix(box({ x: 0.25 }), F), 960, 540), [1440, 540], 'right');
  near(apply(boxMatrix(box({ y: 0.1 }), F), 960, 540), [960, 432], 'up');
  near(apply(boxMatrix(box({ w: -1 }), F), 0, 0), [1920, 0], 'flipped horizontally');
  near(apply(boxMatrix(box({ h: -1 }), F), 0, 0), [0, 1080], 'flipped vertically');
});

test('angles turn counterclockwise on screen, in pixels (the picture keeps its shape)', () => {
  // The middle of the picture's right edge, turned a quarter counterclockwise, points up.
  near(apply(boxMatrix(box({ orientation: 90 }), F), 1920, 540), [960, 540 - 960], 'orientation');
  near(apply(boxMatrix(box({ rotation: 90 }), F), 1920, 540), [960, 540 - 960], 'rotation about the box center');
});

test('rotation turns about the rotation center; orientation about the box center', () => {
  const b = box({ px: 0.25, rotation: 180 });
  near(boxCenter(b, F), [1920, 540], 'the box center swings around the offset center');
  near(boxCenter(box({ px: 0.25, orientation: 180 }), F), [960, 540], 'orientation does not move the center');
  // Combined: orientation first (in place), then the rotation about the offset center.
  const both = boxMatrix(box({ orientation: 30, rotation: 60, px: 0.1, py: -0.2 }), F);
  const manual = (() => {
    const c = [0.1 * 1920, -0.2 * 1080];
    const turn = (v: number[], d: number) => { const r = (d * Math.PI) / 180; return [v[0] * Math.cos(r) - v[1] * Math.sin(r), v[0] * Math.sin(r) + v[1] * Math.cos(r)]; };
    const p = [1920 - 960, 540 - 0]; // picture corner (1920, 0), centered, y up
    const o = turn(p, 30);
    const r = turn([o[0] - c[0], o[1] - c[1]], 60);
    return [960 + c[0] + r[0], 540 - (c[1] + r[1])] as [number, number];
  })();
  near(apply(both, 1920, 0), manual, 'orientation, then rotation about the center offset');
});

test('a halo moves and scales about the drawn box center', () => {
  const b = box({ x: 0.1, w: 0.5, h: 0.5 });
  const look = { ...DEFAULT_SHADOW, x: 0.05, y: -0.05, sx: 2, sy: 2 };
  const m = compose(haloMatrix(b, look, F), boxMatrix(b, F));
  const c = boxCenter(b, F);
  near(apply(m, 960, 540), [c[0] + 96, c[1] + 54], 'offset');
  // A corner twice as far from the center as the box's own corner.
  const corner = apply(boxMatrix(b, F), 0, 0);
  near(apply(m, 0, 0), [c[0] + 96 + 2 * (corner[0] - c[0]), c[1] + 54 + 2 * (corner[1] - c[1])], 'scale');
  assert.equal(invert([1, 0, 0, 0, 0, 0]), null, 'a box of no area has no inverse (shows nothing)');
});

test('keys: one key is static, editing at another time adds a key there exactly', () => {
  let m = createMotion();
  m = setBoxAt(m, 5 * S, box({ x: 0.2 }));
  assert.equal(m.keys.length, 1, 'static: the only key is edited wherever the cursor is');
  assert.equal(boxAt(m, 0).x, 0.2);
  m = { ...m, keys: addMotionKey(m.keys, 2 * S, boxOf) };
  m = setBoxAt(m, 2 * S, box({ x: 0.6 }));
  assert.ok(Math.abs(boxAt(m, 1 * S).x - 0.4) < 1e-12, 'linear between the keys');
  assert.equal(boxAt(m, 3 * S).x, 0.6, 'after the last key it holds');
  const before = boxAt(m, 1.5 * S);
  const split = setBoxAt(m, 1.5 * S, before);
  assert.equal(split.keys.length, 3);
  for (const t of [0, 0.5, 1, 1.25, 1.75, 2.5].map((x) => x * S)) assert.ok(Math.abs(boxAt(split, t).x - boxAt(m, t).x) < 1e-12, 'a key holding the evaluated value changes nothing');
});

test('neutral motion is no motion: the fast path, and nothing stored', () => {
  assert.ok(isNeutralMotion(undefined));
  assert.ok(isNeutralMotion(createMotion()));
  assert.equal(motionAt(createMotion(), 0), null);
  const halo: TrackMotion = { ...createMotion(), shadow: { ...createHalo(DEFAULT_SHADOW), on: true } };
  assert.ok(!isNeutralMotion(halo));
  assert.ok(motionAt(halo, 0)?.shadow);
  assert.equal(motionAt({ ...createMotion(), shadow: createHalo(DEFAULT_SHADOW) }, 0), null, 'a halo that is off draws nothing');
  let p = createProject();
  const v = p.tracks[0].id;
  p = setTrackMotion(p, v, false, createMotion());
  assert.equal(p.tracks[0].motion, undefined, 'an untouched motion is not kept');
  p = setTrackMotion(p, v, false, setBoxAt(createMotion(), 0, box({ w: 0.5 })));
  assert.equal(p.tracks[0].motion?.keys[0].w, 0.5);
  assert.equal(setTrackMotion(p, p.tracks[1].id, false, halo).tracks[1].motion, undefined, 'audio tracks have no motion');
});

function withMotion(): Project {
  let p = addAsset(createProject(), asset('av', 'video', 10));
  p = insertMedia(p, 'av', 0).project;
  const m: TrackMotion = {
    keys: [{ time: 0, interp: 'smooth', ...box({ x: 0.1, w: 0.5, h: -0.5, orientation: 12 }), smoothness: 25 }, { time: 2 * S, interp: 'linear', ...box({ rotation: 45, px: 0.05 }) }],
    shadow: { on: true, keys: [{ time: 0, interp: 'linear', ...DEFAULT_SHADOW }] },
  };
  p = setTrackMotion(p, p.tracks[0].id, false, m);
  return setTrackMotion(p, p.tracks[0].id, true, setBoxAt(createMotion(), 0, box({ y: -0.2 })));
}

test('motion and parent motion save and reopen exactly (format 8)', () => {
  const p = withMotion();
  const back = parseProjectFile(serializeProject(p, 'test')).project;
  assert.deepEqual(back.tracks[0].motion, p.tracks[0].motion);
  assert.deepEqual(back.tracks[0].parentMotion, p.tracks[0].parentMotion);
});

test('a format 7 file has no motion, whatever it holds; malformed motion is refused', () => {
  const doc = JSON.parse(serializeProject(withMotion(), 'test'));
  doc.version = 7;
  const old = parseProjectFile(JSON.stringify(doc)).project;
  assert.equal(old.tracks[0].motion, undefined);
  assert.equal(old.tracks[0].parentMotion, undefined);
  const bad = JSON.parse(serializeProject(withMotion(), 'test'));
  bad.project.tracks[0].motion.keys[0].w = 'wide';
  assert.throws(() => parseProjectFile(JSON.stringify(bad)), /motion\.keys\[0\]\.w/);
  const dup = JSON.parse(serializeProject(withMotion(), 'test'));
  dup.project.tracks[0].motion.keys[1].time = 0;
  assert.throws(() => parseProjectFile(JSON.stringify(dup)), /duplicate keyframe times/);
  const color = JSON.parse(serializeProject(withMotion(), 'test'));
  color.project.tracks[0].motion.shadow.keys[0].color = [0, 0, 2, 1];
  assert.throws(() => parseProjectFile(JSON.stringify(color)), /color\[2\]/);
});
