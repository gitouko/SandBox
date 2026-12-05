import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History } from '../src/core/history.ts';

test('commit, undo, redo and branch truncation', () => {
  const h = new History({ v: 0 });
  const s1 = { v: 1 };
  const s2 = { v: 2 };
  assert.ok(h.commit(s1, 'one'));
  assert.ok(h.commit(s2, 'two'));
  assert.ok(h.undo());
  assert.equal(h.present, s1);
  assert.equal(h.redoLabel, 'two');
  assert.ok(h.redo());
  assert.equal(h.present, s2);
  h.undo();
  h.commit({ v: 3 }, 'three');
  assert.equal(h.canRedo, false);
  assert.equal(h.commit(h.present, 'same'), false, 'no-op edits are not recorded');
});

test('a drag transaction records one undo step', () => {
  const start = { v: 0 };
  const h = new History(start);
  h.begin();
  for (let i = 1; i <= 50; i++) h.update({ v: i });
  assert.equal(h.canUndo, false, 'undo is unavailable mid-drag');
  assert.ok(h.end('drag'));
  assert.equal(h.present.v, 50);
  h.undo();
  assert.equal(h.present, start);
  assert.equal(h.canUndo, false);
});

test('an unchanged or cancelled transaction leaves no entry', () => {
  const start = { v: 0 };
  const h = new History(start);
  h.begin();
  assert.equal(h.end('click'), false);
  h.begin();
  h.update({ v: 9 });
  h.cancel();
  assert.equal(h.present, start);
  assert.equal(h.canUndo, false);
});

test('the undo stack is bounded', () => {
  const h = new History(0, 3);
  for (let i = 1; i <= 10; i++) h.commit(i, String(i));
  let n = 0;
  while (h.undo()) n++;
  assert.equal(n, 3);
  assert.equal(h.present, 7);
});
