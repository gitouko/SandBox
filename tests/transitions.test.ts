import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deleteEvents, dropTransition, duplicateEvents, insertMedia, moveEvents, setCrossfade, setFade, setOverlap, setTransition, splitEvents, transitionSelection, trimEvents } from '../src/core/edit.ts';
import type { Project, VideoEvent } from '../src/core/model.ts';
import { eventFades, fadeInProgress, videoFades, videoLayers } from '../src/core/timeline.ts';
import { TRANSITION_KINDS, applyTransition, createTransition, maskShare, transitionProgress, type RGBA } from '../src/core/transitions.ts';
import { S, sampleProject } from './helpers.ts';

const W = 64;
const H = 36;
const A: RGBA = [0.8, 0.1, 0.1, 1];
const B: RGBA = [0.1, 0.2, 0.9, 1];
const sa = () => A;
const sb = () => B;

test('every transition starts exactly on the outgoing picture and ends on the incoming one', () => {
  for (const kind of TRANSITION_KINDS) {
    for (const params of [{}, { reverse: true }, { direction: 'ccw' }, { direction: 'in' }, { direction: 'up' }, { mode: 'out' }] as Record<string, string | boolean>[]) {
      const spec = createTransition(kind, params);
      for (let y = 0.5; y < H; y += 5) for (let x = 0.5; x < W; x += 7) {
        assert.deepEqual(applyTransition(spec, 0, x, y, W, H, sa, sb), A, `${kind} ${JSON.stringify(params)} at 0`);
        assert.deepEqual(applyTransition(spec, 1, x, y, W, H, sa, sb), B, `${kind} ${JSON.stringify(params)} at 1`);
      }
    }
  }
});

test('mask transitions reveal monotonically and cover about the progress halfway', () => {
  for (const kind of ['dissolve', 'linear-wipe', 'clock-wipe', 'iris'] as const) {
    const spec = createTransition(kind, { feather: 0 });
    let prev = -1;
    for (let p = 0; p <= 1.0001; p += 0.1) {
      let sum = 0;
      for (let y = 0.5; y < H; y++) for (let x = 0.5; x < W; x++) {
        const m = maskShare(spec, Math.min(1, p), x, y, W, H);
        assert.ok(m >= 0 && m <= 1);
        sum += m;
      }
      const share = sum / (W * H);
      assert.ok(share >= prev - 1e-9, `${kind} reveals monotonically`);
      prev = share;
    }
  }
  const half = (kind: 'linear-wipe' | 'clock-wipe') => {
    let sum = 0;
    for (let y = 0.5; y < H; y++) for (let x = 0.5; x < W; x++) sum += maskShare(createTransition(kind, { feather: 0 }), 0.5, x, y, W, H);
    return sum / (W * H);
  };
  assert.ok(Math.abs(half('linear-wipe') - 0.5) < 0.02);
  assert.ok(Math.abs(half('clock-wipe') - 0.5) < 0.03);
});

test('wipe geometry: angle 0 comes from the left, clock wipes start at twelve, iris grows from its center', () => {
  const lw = createTransition('linear-wipe', { angle: 0, feather: 0 });
  assert.equal(maskShare(lw, 0.3, 2.5, 18, W, H), 1);
  assert.equal(maskShare(lw, 0.3, 60.5, 18, W, H), 0);
  const top = createTransition('linear-wipe', { angle: 90, feather: 0 });
  assert.equal(maskShare(top, 0.3, 30, 1.5, W, H), 1);
  assert.equal(maskShare(top, 0.3, 30, 34.5, W, H), 0);
  const cw = createTransition('clock-wipe', { feather: 0 });
  assert.equal(maskShare(cw, 0.25, 40.5, 6.5, W, H), 1, 'just after twelve, clockwise');
  assert.equal(maskShare(cw, 0.25, 22.5, 6.5, W, H), 0, 'just before twelve');
  const ccw = createTransition('clock-wipe', { feather: 0, direction: 'ccw' });
  assert.equal(maskShare(ccw, 0.25, 22.5, 6.5, W, H), 1);
  const iris = createTransition('iris', { feather: 0, center: [0.25, 0.5] });
  assert.equal(maskShare(iris, 0.2, 16.5, 18.5, W, H), 1);
  assert.equal(maskShare(iris, 0.2, 60.5, 18.5, W, H), 0);
  const irisIn = createTransition('iris', { feather: 0, direction: 'in' });
  assert.equal(maskShare(irisIn, 0.2, 32.5, 18.5, W, H), 0, 'iris in: the old picture stays in the middle');
  assert.equal(maskShare(irisIn, 0.2, 0.5, 0.5, W, H), 1);
  // Reverse runs the wipe backwards: the edge starts at the far side.
  const rev = createTransition('linear-wipe', { angle: 0, feather: 0, reverse: true });
  assert.equal(maskShare(rev, 0.3, 60.5, 18, W, H), 1);
});

test('push moves both pictures; slide moves one over the other', () => {
  const push = createTransition('push', { direction: 'left' });
  // Halfway, the left half of the frame shows the right half of A, the right half the left half of B.
  const gradA = (x: number): RGBA => [x / W, 0, 0, 1];
  const gradB = (x: number): RGBA => [0, x / W, 0, 1];
  const out = applyTransition(push, 0.5, 10.5, 5, W, H, (x) => gradA(x), (x) => gradB(x));
  assert.deepEqual(out, gradA(42.5));
  const out2 = applyTransition(push, 0.5, 40.5, 5, W, H, (x) => gradA(x), (x) => gradB(x));
  assert.deepEqual(out2, gradB(8.5));
  const slide = createTransition('slide', { direction: 'left', mode: 'in' });
  assert.deepEqual(applyTransition(slide, 0.5, 10.5, 5, W, H, sa, sb), B, 'in from the left: B covers the left half');
  assert.deepEqual(applyTransition(slide, 0.5, 40.5, 5, W, H, sa, sb), A);
  const out3 = createTransition('slide', { direction: 'right', mode: 'out' });
  assert.deepEqual(applyTransition(out3, 0.5, 10.5, 5, W, H, sa, sb), B, 'out to the right: A uncovers B on the left');
  assert.deepEqual(applyTransition(out3, 0.5, 40.5, 5, W, H, sa, sb), A);
});

test('transition progress follows the chosen curve', () => {
  assert.equal(transitionProgress(undefined, 0.25), 0.25);
  assert.equal(transitionProgress(createTransition('dissolve', {}, 'slow'), 0.5), 0.25);
  assert.equal(transitionProgress(createTransition('dissolve', {}, 'hold'), 0.99), 0);
});

// Ownership

function clips(starts: number[]): Project {
  let p = sampleProject();
  for (const s of starts) ({ project: p } = insertMedia(p, 'av', s * S));
  return p;
}
const vids = (p: Project) => p.tracks[0].events as VideoEvent[];
const off = (p: Project) => ({ ...p, settings: { ...p.settings, autoCrossfade: false } });

test('a three-way overlap: each overlap has its own relationship, created by the setting at that time', () => {
  // A [0,10) then B [8,18) with crossfades on; C [9,19) added with crossfades off.
  let p = clips([0, 8]);
  ({ project: p } = insertMedia(off(p), 'av', 9 * S));
  const [a, b, c] = vids(p);
  assert.deepEqual(b.crossfadeFrom, [a.id]);
  assert.equal(c.crossfadeFrom, undefined);
  assert.equal(eventFades(p.tracks[0], b.id).fadeIn, 2 * S, 'the earlier crossfade is untouched (0.1.2 turned it off through the shared flag)');
  assert.equal(eventFades(p.tracks[0], a.id).fadeOut, 2 * S);
  // Turning on one overlap touches no other.
  const q = setCrossfade(p, a.id, c.id, true);
  assert.deepEqual(vids(q)[2].crossfadeFrom, [a.id]);
  assert.deepEqual(vids(q)[1], b);
  assert.equal(eventFades(q.tracks[0], c.id).fadeIn, 1 * S);
});

test('changing one event\'s transition never changes another overlap', () => {
  const p = clips([0, 8, 16]);
  const [, b, c] = vids(p);
  const q = setTransition(p, b.id, 'in', createTransition('clock-wipe'));
  assert.equal(vids(q)[1].transition!.kind, 'clock-wipe');
  assert.deepEqual(vids(q)[2], c);
  const layers = videoLayers(q, 9 * S)[0].layers;
  assert.equal(layers[1].mode, 'transition');
  assert.equal(layers[1].steps![0].spec.kind, 'clock-wipe');
  assert.ok(Math.abs(layers[1].steps![0].p - 0.5) < 1e-12);
  assert.equal(videoLayers(q, 17 * S)[0].layers[1].mode, 'dissolve', 'the next overlap still dissolves');
});

test('moving, trimming and recreating overlaps; deletion drops relationships', () => {
  const p = clips([0, 8]);
  const [a, b] = vids(p);
  const trimmed = trimEvents(off(p), [b.id], 'start', 1 * S);
  assert.deepEqual(vids(trimmed)[1].crossfadeFrom, [a.id], 'an existing overlap keeps its crossfade when its length changes');
  assert.equal(eventFades(trimmed.tracks[0], b.id).fadeIn, 1 * S);
  const apart = moveEvents(off(p), [b.id], 5 * S);
  assert.equal(vids(apart)[1].crossfadeFrom, undefined, 'separated: the relationship is dropped');
  const back = moveEvents(apart, [b.id], -5 * S);
  assert.equal(eventFades(back.tracks[0], b.id).fadeIn, 0, 'overlapping again with crossfades off is a new overlap without one');
  const gone = deleteEvents(p, [a.id]);
  assert.equal(vids(gone)[0].crossfadeFrom, undefined);
});

test('splits keep each half on its own edges; duplicates make new overlaps', () => {
  let p = clips([0, 8]);
  const [a, b] = vids(p);
  p = setTransition(p, b.id, 'in', createTransition('iris'));
  p = setFade(p, b.id, 'out', 2 * S);
  // Split the earlier event before the overlap: the right half carries the crossfade.
  const s1 = splitEvents(p, [a.id], 5 * S);
  const right = vids(s1.project).find((e) => e.id === s1.rightIds[0])!;
  assert.ok(vids(s1.project).find((e) => e.id === b.id)!.crossfadeFrom!.includes(right.id));
  assert.equal(eventFades(s1.project.tracks[0], b.id).fadeIn, 2 * S);
  // Split the later event after its fade-in: the left half keeps the transition, the right half the exit fade.
  const s2 = splitEvents(p, [b.id], 14 * S);
  const left2 = vids(s2.project).find((e) => e.id === b.id)!;
  const right2 = vids(s2.project).find((e) => e.id === s2.rightIds[0])!;
  assert.equal(left2.fadeOut, undefined);
  assert.equal(right2.fadeOut, 2 * S);
  assert.equal(videoFades(s2.project.tracks[0], left2).fadeIn, 2 * S);
  // The right half shares the chain's windows (anchored at the left half's start): no fade-in inside it.
  assert.equal(fadeInProgress(right2, videoFades(s2.project.tracks[0], right2), right2.start), 1);
  const d = duplicateEvents(p, [a.id, b.id]);
  const copies = vids(d.project).filter((e) => d.ids.includes(e.id));
  assert.equal(eventFades(d.project.tracks[0], copies[1].id).fadeIn, 2 * S, 'the copies\' overlap is new and crossfades (setting on)');
});

test('entrance and exit fades: windows, steps and their order', () => {
  let p = clips([0]);
  const [a] = vids(p);
  p = setFade(p, a.id, 'in', 2 * S);
  p = setFade(p, a.id, 'out', 3 * S);
  p = setTransition(p, a.id, 'out', createTransition('linear-wipe'));
  const at = (t: number) => videoLayers(p, t * S)[0].layers[0];
  assert.deepEqual([at(1).mode, at(1).weight], ['dissolve', 0.5]);
  assert.equal(at(5).mode, 'over');
  assert.equal(at(8.5).mode, 'transition');
  assert.deepEqual(at(8.5).steps!.map((s) => [s.spec.kind, s.exit]), [['linear-wipe', true]]);
  assert.ok(Math.abs(at(8.5).steps![0].p - 0.5) < 1e-12);
  assert.equal(setFade(p, a.id, 'in', 99 * S).tracks[0].events[0].type === 'video' && (setFade(p, a.id, 'in', 99 * S).tracks[0].events[0] as VideoEvent).fadeIn, 10 * S, 'clamped to the event');
});

test('a cut becomes an overlap centered on it where media allows, with linked audio kept in sync', () => {
  // A reads all of its 10 s clip and ends at 10 s; B starts there reading from 1 s, so only B can extend.
  let p = sampleProject();
  ({ project: p } = insertMedia(p, 'av', 0));
  ({ project: p } = insertMedia(p, 'av', 10 * S));
  let [a, b] = vids(p);
  p = trimEvents(p, [b.id], 'start', 1 * S);
  p = moveEvents(p, [b.id], -1 * S);
  [a, b] = vids(p);
  assert.equal(b.start, 10 * S);
  const r = setOverlap(p, a.id, b.id, 1 * S);
  assert.equal(r.length, 1 * S);
  const [a2, b2] = vids(r.project);
  assert.equal(a2.start + a2.length, 10 * S, 'A has no media after its end');
  assert.equal(b2.start, 9 * S, 'so B starts earlier by the whole second');
  assert.equal(b2.offset, 0);
  assert.deepEqual(b2.crossfadeFrom, [a.id]);
  const audioB = r.project.tracks.find((t) => t.type === 'audio')!.events.find((e) => e.groupId === b.groupId)!;
  assert.equal(audioB.start, b2.start, 'linked audio moved its edge with the video');
  assert.equal(audioB.offset, b2.offset);
  // Symmetric when both sides have media: the meeting point stays centered.
  let q = sampleProject();
  ({ project: q } = insertMedia(q, 'av', 0));
  ({ project: q } = insertMedia(q, 'av', 8 * S));
  let [c, d] = vids(q);
  q = trimEvents(q, [c.id], 'end', -2 * S);
  q = trimEvents(q, [d.id], 'start', 2 * S);
  q = moveEvents(q, [d.id], -2 * S);
  [c, d] = vids(q);
  assert.deepEqual([c.start + c.length, d.start], [8 * S, 8 * S]);
  const r2 = setOverlap(q, c.id, d.id, 2 * S);
  const [c2, d2] = vids(r2.project);
  assert.deepEqual([c2.start + c2.length, d2.start], [9 * S, 7 * S]);
  // Too little media: as much as possible, with a note.
  const r3 = setOverlap(r2.project, c.id, d.id, 10 * S);
  assert.ok(r3.length < 10 * S && r3.note);
});

test('dropping a transition: into a fade-in, onto an overlap, a cut, and free edges', () => {
  const spec = createTransition('linear-wipe', { angle: 90 });
  // Into an existing crossfade: that fade-in's transition.
  let p = clips([0, 8]);
  let [, b] = vids(p);
  let r = dropTransition(p, b.id, 9 * S, spec, S);
  assert.deepEqual(r.target, { id: b.id, edge: 'in' });
  assert.equal(vids(r.project)[1].transition!.kind, 'linear-wipe');
  // Onto an overlap that does not crossfade: it starts crossfading.
  p = clips([0]);
  ({ project: p } = insertMedia(off(p), 'av', 8 * S));
  [, b] = vids(p);
  r = dropTransition(p, b.id, 9 * S, spec, S);
  assert.deepEqual(vids(r.project)[1].crossfadeFrom, [vids(p)[0].id]);
  // A free start edge: an entrance fade of the given length.
  p = clips([0]);
  const [a] = vids(p);
  r = dropTransition(p, a.id, 1 * S, spec, 1 * S);
  assert.deepEqual(r.target, { id: a.id, edge: 'in' });
  assert.equal(vids(r.project)[0].fadeIn, 1 * S);
  // A free end edge: an exit fade.
  r = dropTransition(p, a.id, 9 * S, spec, 1 * S);
  assert.deepEqual(r.target, { id: a.id, edge: 'out' });
  assert.equal(vids(r.project)[0].fadeOut, 1 * S);
  assert.equal(vids(r.project)[0].transitionOut!.kind, 'linear-wipe');
  // A cut without media to overlap is refused with a reason, nothing changes.
  p = clips([0, 10]);
  const [c] = vids(p);
  r = dropTransition(p, c.id, 9 * S, spec, S);
  assert.equal(r.project, p);
  assert.equal(r.target, null);
  assert.ok(r.note);
});

test('applying to a selection sets every existing fade, and nothing where there is none', () => {
  let p = clips([0, 8]);
  const [a, b] = vids(p);
  p = setFade(p, a.id, 'in', S);
  const spec = createTransition('iris');
  const r = transitionSelection(p, [a.id, b.id], spec);
  assert.equal(r.count, 2);
  assert.equal(vids(r.project)[0].transition!.kind, 'iris');
  assert.equal(vids(r.project)[1].transition!.kind, 'iris');
  assert.equal(vids(r.project)[0].transitionOut, undefined, 'A has no exit fade (its crossfade out belongs to B)');
  assert.equal(transitionSelection(clips([0]), [vids(clips([0]))[0].id], spec).count, 0);
});

test('a transition with missing or invalid parameters is stored complete and in range', () => {
  const p = clips([0, 8]);
  const [, b] = vids(p);
  const q = setTransition(p, b.id, 'in', { kind: 'iris', interp: 'smooth', params: { shape: 'oval', feather: 9 } });
  const t = vids(q)[1].transition!;
  assert.deepEqual(t.params.center, [0.5, 0.5]);
  assert.equal(t.params.shape, 'oval');
  assert.ok((t.params.feather as number) <= 1);
  assert.equal(t.interp, 'smooth');
  assert.equal(setTransition(p, b.id, 'in', { kind: 'nope' as never, interp: 'linear', params: {} }), p);
});

test('splitting exactly at the start or end of a crossfade keeps it, picture and sound', () => {
  // A [0,10) and B [8,18) crossfade over [8,10) with a clock wipe.
  let p = clips([0, 8]);
  const [a, b] = vids(p);
  p = setTransition(p, b.id, 'in', createTransition('clock-wipe'));
  const look = (q: Project, t: number) => videoLayers(q, t * S).map((x) => x.layers.map((l) => [l.mode, l.weight, l.steps?.map((st) => [st.spec.kind, st.p, st.exit])]));
  const gains = (q: Project, t: number) => {
    const tr = q.tracks.find((x) => x.type === 'audio')!;
    return tr.events.filter((e) => e.start <= t * S && t * S < e.start + e.length).map((e) => eventFades(tr, e.id));
  };
  for (const [id, at] of [[a.id, 8], [b.id, 10]] as const) {
    const r = splitEvents(p, [id], at * S);
    for (const t of [7.9, 8, 8.5, 9, 9.99, 10, 11]) assert.deepEqual(look(r.project, t), look(p, t), `split at ${at} s, frame at ${t} s`);
    const fadeLens = (q: Project, t: number) => gains(q, t).map((f) => f.fadeIn + f.fadeOut).sort();
    for (const t of [8.5, 9.5]) assert.deepEqual(fadeLens(r.project, t), fadeLens(p, t), `audio fades at ${t} s after a split at ${at} s`);
  }
  // 0.1.5: a split strictly inside the overlap keeps it too (the halves form a split chain).
  for (const id of [a.id, b.id]) {
    const inside = splitEvents(p, [id], 9 * S);
    for (const t of [8, 8.5, 8.999, 9, 9.5, 9.99, 10]) assert.deepEqual(look(inside.project, t), look(p, t), `split inside at 9 s, frame at ${t} s`);
  }
});
