import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLOOR_DB, fromDb, parseNumber, toDb } from '../src/ui/dom.ts';

test('typed numbers: empty or malformed text is no value, never zero', () => {
  for (const bad of ['', '  ', 'abc', '1,2,3', '--4', '1e', '.', '+', 'NaN', 'Infinity', '0x10', '1 2']) assert.equal(parseNumber(bad), null, JSON.stringify(bad));
  assert.equal(parseNumber('0'), 0);
  assert.equal(parseNumber(' 12.3456 '), 12.3456);
  assert.equal(parseNumber('1,5'), 1.5);
  assert.equal(parseNumber('-.25'), -0.25);
  assert.equal(parseNumber('+3'), 3);
  assert.equal(parseNumber('2e3'), 2000);
});

test('decibel fields convert exactly and treat the floor as silence', () => {
  for (const v of [1, 0.5, 2, 1e-3]) assert.ok(Math.abs(fromDb(toDb(v)) - v) < 1e-12);
  assert.equal(toDb(0), FLOOR_DB);
  assert.equal(fromDb(FLOOR_DB), 0);
  assert.ok(Math.abs(toDb(2) - 6.0206) < 1e-4);
});
