import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMPOSITE_MODES, canMakeChild, compositePixel, compositeTree, compositingFamily, makeCompositingChild, makeCompositingParent, normalizeCompositing, playingVideoTracks, trackDepth, type CompositeMode, type RGBA } from '../src/core/compositing.ts';
import { addTrack, moveTrack, removeTrack, setTrack } from '../src/core/edit.ts';
import { createProject, createTrack, type Project, type Track } from '../src/core/model.ts';
import { videoLayers, videoTree } from '../src/core/timeline.ts';
import { insertGenerator } from '../src/core/edit.ts';
import { S } from './helpers.ts';

const close = (a: readonly number[], b: readonly number[], eps = 1e-9, msg = '') => {
  assert.equal(a.length, b.length);
  for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) <= eps, `${msg} [${i}] ${a[i]} vs ${b[i]}`);
};
const pre = (c: [number, number, number], a: number): RGBA => [c[0] * a, c[1] * a, c[2] * a, a];

test('every mode: opaque pixels follow the defining formula, independently written out', () => {
  // Straight colors chosen to hit both branches of the piecewise modes.
  const s: [number, number, number] = [0.2, 0.6, 0.9];
  const b: [number, number, number] = [0.7, 0.3, 0.15];
  const top = pre(s, 1);
  const under = pre(b, 1);
  const expect: Record<CompositeMode, number[]> = {
    'source-alpha': s,
    cut: [0, 0, 0],
    multiply: [0.7 * 0.2, 0.3 * 0.6, 0.15 * 0.9],
    darken: [0.2, 0.3, 0.15],
    burn: [1 - Math.min(1, 0.3 / 0.2), 1 - Math.min(1, 0.7 / 0.6), 1 - Math.min(1, 0.85 / 0.9)],
    add: [0.9, 0.9, 1],
    screen: [0.7 + 0.2 - 0.14, 0.3 + 0.6 - 0.18, 0.15 + 0.9 - 0.135],
    lighten: [0.7, 0.6, 0.9],
    dodge: [Math.min(1, 0.7 / 0.8), Math.min(1, 0.3 / 0.4), Math.min(1, 0.15 / 0.1)],
    // Overlay decides by the backdrop: b > 0.5 screens, b <= 0.5 multiplies by 2b.
    overlay: [1 - (1 - 0.2) * (1 - (2 * 0.7 - 1)), 0.6 * 2 * 0.3, 0.9 * 2 * 0.15],
    // Hard Light decides by the picture.
    'hard-light': [0.7 * 2 * 0.2, 0.3 + (2 * 0.6 - 1) - 0.3 * (2 * 0.6 - 1), 0.15 + (2 * 0.9 - 1) - 0.15 * (2 * 0.9 - 1)],
    'soft-light': [
      0.7 - (1 - 0.4) * 0.7 * 0.3,
      0.3 + (1.2 - 1) * (Math.sqrt(0.3) - 0.3),
      0.15 + (1.8 - 1) * (((16 * 0.15 - 12) * 0.15 + 4) * 0.15 - 0.15),
    ],
    difference: [0.5, 0.3, 0.75],
    subtract: [0.5, 0, 0],
    // VEGAS: the difference, squared (0.1.5).
    'difference-squared': [0.25, 0.09, 0.5625],
  };
  for (const m of COMPOSITE_MODES) {
    const out = compositePixel(m, top, under);
    // Cut removes the shape; Multiply (Mask) keeps the backdrop's alpha scaled by the picture's luma.
    const alpha = m === 'cut' ? 0 : m === 'multiply' ? 0.2126 * 0.2 + 0.7152 * 0.6 + 0.0722 * 0.9 : 1;
    close(out, [...expect[m], alpha], 1e-12, m);
  }
});

test('transparency: an empty picture leaves what is below in every mode; nothing below shows the picture (Cut and Subtract excepted)', () => {
  const under = pre([0.4, 0.5, 0.6], 0.8);
  const top = pre([0.9, 0.1, 0.3], 0.5);
  for (const m of COMPOSITE_MODES) {
    close(compositePixel(m, [0, 0, 0, 0], under), under, 1e-12, `${m} over`);
    const alone = compositePixel(m, top, [0, 0, 0, 0]);
    if (m === 'cut' || m === 'subtract') close(alone, [0, 0, 0, 0], 1e-12, m);
    else if (m === 'multiply') close(alone, [0, 0, 0, 0], 1e-12, m);
    else close(alone, top, 1e-12, `${m} alone`);
  }
});

test('partial alpha follows the W3C general formula for separable modes', () => {
  const top = pre([0.8, 0.2, 0.5], 0.6);
  const under = pre([0.3, 0.9, 0.5], 0.5);
  const out = compositePixel('screen', top, under);
  const sa = 0.6, da = 0.5;
  const exp = [0, 1, 2].map((i) => {
    const cs = top[i] / sa, cb = under[i] / da;
    return top[i] * (1 - da) + under[i] * (1 - sa) + sa * da * (cb + cs - cb * cs);
  });
  close(out, [...exp, sa + da * (1 - sa)], 1e-12);
});

test('Multiply (Mask): white keeps, black hides (to transparency), transparency leaves; level softens the mask', () => {
  const below = pre([0.2, 0.4, 0.6], 1);
  close(compositePixel('multiply', [1, 1, 1, 1], below), below, 1e-12);
  close(compositePixel('multiply', [0, 0, 0, 1], below), [0, 0, 0, 0], 1e-12);
  // A black mask at level 0.5 (premultiplied: color and alpha halved) lets half through.
  close(compositePixel('multiply', [0, 0, 0, 0.5], below), [0.1, 0.2, 0.3, 0.5], 1e-12);
});

test('results stay valid premultiplied pixels: color within 0..alpha, Add clipped at white, burn and dodge singularities finite', () => {
  const values = [0, 0.001, 0.25, 0.5, 0.75, 0.999, 1];
  for (const m of COMPOSITE_MODES) for (const a of values) for (const b of values) for (const sa of [0, 0.3, 1]) for (const da of [0, 0.7, 1]) {
    const out = compositePixel(m, pre([a, b, 1 - a], sa), pre([b, a, a], da));
    for (let i = 0; i < 3; i++) assert.ok(Number.isFinite(out[i]) && out[i] >= 0 && out[i] <= out[3] + 1e-12, `${m} ${a} ${b} ${sa} ${da}`);
    assert.ok(out[3] >= 0 && out[3] <= 1);
  }
});

// Hierarchy

function tracks(...depths: number[]): Project {
  let p = createProject();
  p = { ...p, tracks: depths.map((d, i) => ({ ...createTrack('video', `V${i}`), id: `v${i}`, ...(d ? { compositeDepth: d } : {}) })) };
  return p;
}
const depths = (p: Project) => p.tracks.map(trackDepth);

test('depths normalize: first track 0, never more than one level below the track above; audio tracks do not count', () => {
  const p = tracks(2, 3, 1, 5);
  assert.deepEqual(normalizeCompositing(p.tracks).map(trackDepth), [0, 1, 1, 2]);
  const mixed: Track[] = [{ ...createTrack('video', 'a'), id: 'a' }, { ...createTrack('audio', 'x'), id: 'x' }, { ...createTrack('video', 'b'), id: 'b', compositeDepth: 1 }];
  assert.deepEqual(normalizeCompositing(mixed).map(trackDepth), [0, 0, 1]);
  const same = tracks(0, 1, 1);
  assert.equal(normalizeCompositing(same.tracks), same.tracks, 'consistent tracks keep their identity');
});

test('make child / make parent, families, and the tree in drawing order', () => {
  let p = tracks(0, 0, 0, 0);
  assert.equal(canMakeChild(p, 'v0'), false, 'the top track has nobody above');
  p = makeCompositingChild(p, 'v1');
  p = makeCompositingChild(p, 'v2');
  p = makeCompositingChild(p, 'v2');
  assert.deepEqual(depths(p), [0, 1, 2, 0]);
  assert.deepEqual(compositingFamily(p.tracks, 'v0'), [0, 1, 2]);
  assert.deepEqual(compositingFamily(p.tracks, 'v1'), [1, 2]);
  const tree = compositeTree(p.tracks, trackDepth);
  // Bottom first: v3, then v0's group (with v1, which holds v2).
  assert.deepEqual(tree.map((n) => n.item.id), ['v3', 'v0']);
  assert.deepEqual(tree[1].children.map((n) => n.item.id), ['v1']);
  assert.deepEqual(tree[1].children[0].children.map((n) => n.item.id), ['v2']);
  // Make parent brings the children one level out with it.
  p = makeCompositingParent(p, 'v1');
  assert.deepEqual(depths(p), [0, 0, 1, 0]);
});

test('deleting a parent keeps its children one group; moving a parent moves its family; a moved track joins the siblings where it lands', () => {
  let p = tracks(0, 1, 2, 2, 0);
  // Removing v1 (child of v0, parent of v2 and v3): v2 and v3 become v0's children.
  const r = removeTrack(p, 'v1');
  assert.deepEqual(r.tracks.map((t) => t.id), ['v0', 'v2', 'v3', 'v4']);
  assert.deepEqual(depths(r), [0, 1, 1, 0]);
  // Moving v1 (with v2, v3) below v4: the family stays together at the top level.
  p = moveTrack(p, 'v1', 2);
  assert.deepEqual(p.tracks.map((t) => t.id), ['v0', 'v4', 'v1', 'v2', 'v3']);
  assert.deepEqual(depths(p), [0, 0, 0, 1, 1]);
  // A track dropped above a child joins that child's siblings.
  let q = tracks(0, 1, 0);
  q = moveTrack(q, 'v2', 1);
  assert.deepEqual(q.tracks.map((t) => t.id), ['v0', 'v2', 'v1']);
  assert.deepEqual(depths(q), [0, 1, 1]);
  // A new track inserted inside a group joins it.
  const added = addTrack(tracks(0, 1), 'video', 1);
  assert.deepEqual(depths(added.project), [0, 1, 1]);
});

test('mute and solo act within each set of compositing siblings (manual: muting or soloing a parent)', () => {
  // v0 parent of v1..v5; v3 parent of v4, v5; v6 top level.
  const base = tracks(0, 1, 1, 1, 2, 2, 0);
  const ids = (p: Project) => [...playingVideoTracks(p)].sort();
  assert.deepEqual(ids(setTrack(base, 'v0', { mute: true })), ['v6']);
  assert.deepEqual(ids(setTrack(base, 'v3', { mute: true })), ['v0', 'v1', 'v2', 'v6']);
  // Soloing v3: its siblings v1 and v2 are bypassed; v0 and v6 play normally.
  assert.deepEqual(ids(setTrack(base, 'v3', { solo: true })), ['v0', 'v3', 'v4', 'v5', 'v6']);
  // Without a hierarchy, solo wins over mute as before.
  const flat = setTrack(setTrack(tracks(0, 0, 0), 'v1', { solo: true }), 'v1', { mute: true });
  assert.deepEqual(ids(flat), ['v1']);
});

test('the frame tree: a parent with no event at the time still carries its group; videoLayers flattens it', () => {
  let p = tracks(0, 1);
  ({ project: p } = insertGenerator(p, 'solid-color', 0, 'v1'));
  const tree = videoTree(p, S);
  assert.equal(tree.length, 1);
  assert.equal(tree[0].track.id, 'v0');
  assert.equal(tree[0].layers.length, 0);
  assert.equal(tree[0].children[0].track.id, 'v1');
  assert.deepEqual(videoLayers(p, S).map((x) => x.track.id), ['v1']);
  // Level 0 hides a track's own picture only.
  assert.equal(videoTree(setTrack(p, 'v1', { volume: 0 }), S).length, 0);
});
