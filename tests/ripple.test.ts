/** Auto Ripple (post-edit ripple) and Ignore Event Grouping. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { grouping, insertMedia, pasteEvents, copyEvents, moveEvents, trimEvents } from '../src/core/edit.ts';
import { rippleDelete, rippleInsert, rippleMove, rippleTrim } from '../src/core/ripple.ts';
import type { Project } from '../src/core/model.ts';
import { events, sampleProject, S } from './helpers.ts';

/** Three 2 s A/V events back to back at 0, 2 and 4 s (each a linked video+audio group), and a marker at 5 s. */
function row(): Project {
  let p = sampleProject();
  for (const at of [0, 2, 4]) p = insertMedia(p, 'av', at * S).project;
  p = { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, length: 2 * S })) })), markers: [{ id: 'm', time: 5 * S, name: '' }] };
  return p;
}

const starts = (p: Project, type: 'video' | 'audio') => events(p).filter((e) => e.type === type).map((e) => e.start / S);
const middle = (p: Project) => events(p).filter((e) => e.type === 'video')[1].id;

test('delete with ripple closes the gap on the affected tracks; markers follow only in the wider modes', () => {
  const p = row();
  const a = rippleDelete(p, [middle(p)], 'tracks');
  assert.deepEqual(starts(a, 'video'), [0, 2]);
  assert.deepEqual(starts(a, 'audio'), [0, 2], 'the linked audio went with its video and its track closed up too');
  assert.equal(a.markers![0].time, 5 * S);
  const b = rippleDelete(p, [middle(p)], 'tracks-markers');
  assert.equal(b.markers![0].time, 3 * S);
});

test('only the tracks where the edit happened ripple, unless all tracks are asked for', () => {
  grouping.ignored = true;
  try {
    const p = row();
    const a = rippleDelete(p, [middle(p)], 'tracks');
    assert.deepEqual(starts(a, 'video'), [0, 2]);
    assert.deepEqual(starts(a, 'audio'), [0, 2, 4], 'grouping ignored: the audio track had no edit');
    const b = rippleDelete(p, [middle(p)], 'all');
    assert.deepEqual(starts(b, 'audio'), [0, 2, 2], 'all tracks: what follows the gap moves, what started inside it stays');
    assert.equal(b.markers![0].time, 3 * S);
  } finally {
    grouping.ignored = false;
  }
});

test('trimming an end ripples what follows by the change; trimming a start keeps the event where it began', () => {
  const p = row();
  const id = middle(p);
  const shorter = rippleTrim(p, [id], 'end', -S / 2, 'tracks');
  assert.deepEqual(starts(shorter, 'video'), [0, 2, 3.5]);
  const start = rippleTrim(p, [id], 'start', S / 2, 'tracks');
  const v = events(start).filter((e) => e.type === 'video');
  assert.deepEqual(v.map((e) => e.start / S), [0, 2, 3.5]);
  assert.equal(v[1].length, 1.5 * S);
  assert.equal(v[1].offset, S / 2, 'the content is trimmed');
  // Without ripple the same trim leaves a gap.
  assert.deepEqual(starts(trimEvents(p, [id], 'start', S / 2), 'video'), [0, 2.5, 4]);
});

test('moving with ripple takes what follows along; pasting with ripple makes room', () => {
  const p = row();
  const moved = rippleMove(p, [middle(p)], S, 'tracks');
  assert.deepEqual(starts(moved, 'video'), [0, 3, 5]);
  assert.deepEqual(starts(moveEvents(p, [middle(p)], S), 'video'), [0, 3, 4]);
  const clip = copyEvents(p, [events(p).find((e) => e.type === 'video')!.id])!;
  const pasted = pasteEvents(p, clip, 2 * S);
  const rippled = rippleInsert(pasted.project, pasted.ids, 'tracks-markers');
  assert.deepEqual(starts(rippled, 'video'), [0, 2, 4, 6]);
  assert.equal(rippled.markers![0].time, 7 * S);
});

test('Ignore Event Grouping: edits act on the event alone, and the group is kept', () => {
  const p = row();
  const id = middle(p);
  const groupId = events(p).find((e) => e.id === id)!.groupId;
  assert.ok(groupId);
  grouping.ignored = true;
  try {
    const q = moveEvents(p, [id], S / 2);
    const moved = events(q).filter((e) => e.groupId === groupId);
    assert.deepEqual(moved.map((e) => [e.type, e.start / S]).sort(), [['audio', 2], ['video', 2.5]]);
  } finally {
    grouping.ignored = false;
  }
  assert.deepEqual(events(moveEvents(p, [id], S / 2)).filter((e) => e.groupId === groupId).map((e) => e.start / S), [2.5, 2.5]);
});
