/**
 * 0.2.2 waveform drawing: the peaks a stretch of an event shows follow its
 * source clock (rate, reverse, looping), as playback reads it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addAsset, contentRoom, insertMedia, setRate, setReverse, slipEvents, trimEvents } from '../src/core/edit.ts';
import { createProject, type AudioEvent, type Project } from '../src/core/model.ts';
import type { Peaks } from '../src/media/library.ts';
import { bucketRange, waveRange } from '../src/media/peaks.ts';
import { asset, events, S } from './helpers.ts';

/** 10 s of peaks at 200 per second: silence except a marker of height h at second h (h = 1..9 → 0.1..0.9). */
function markerPeaks(): Peaks {
  const rate = 200;
  const data = new Float32Array(10 * rate * 2);
  for (let sec = 1; sec <= 9; sec++) { const b = sec * rate; data[b * 2] = -sec / 10; data[b * 2 + 1] = sec / 10; }
  return { rate, data };
}

function project(loop = false): Project {
  let p = addAsset(createProject(), asset('snd', 'audio', 10, { video: undefined, loop }));
  p = insertMedia(p, 'snd', 0).project;
  return p;
}
const ev = (p: Project) => events(p).find((e) => e.type === 'audio')! as AudioEvent;
/** The marker heights seen at each whole local second [0, n). */
function seen(p: Project, n: number): number[] {
  const e = ev(p);
  const pk = markerPeaks();
  const out: number[] = [];
  for (let s = 0; s < n; s++) {
    const r = waveRange(e, p.assets.snd, pk, Math.round((s - 0.01) * S), Math.round((s + 0.01) * S));
    out.push(r ? Math.round(r[1] * 10) : -1);
  }
  return out;
}

test('bucketRange equals a scan over any range', () => {
  const data = new Float32Array(2 * 1237);
  let x = 7;
  for (let i = 0; i < data.length; i += 2) { x = (x * 1103515245 + 12345) % 2147483648; const v = x / 2147483648 - 0.5; data[i] = Math.min(0, v * 2); data[i + 1] = Math.max(0, v); }
  const pk: Peaks = { rate: 200, data };
  for (let k = 0; k < 2000; k++) {
    const a = (k * 7919) % 1300;
    const b = a + ((k * 104729) % 700);
    let lo = 0; let hi = 0;
    for (let i = Math.max(0, a); i < Math.min(1237, b); i++) { lo = Math.min(lo, data[i * 2]); hi = Math.max(hi, data[i * 2 + 1]); }
    assert.deepEqual(bucketRange(pk, a, b), [lo, hi], `[${a}, ${b})`);
  }
});

test('normal speed shows the source second by second', () => {
  assert.deepEqual(seen(project(), 10), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('double speed reads two source seconds per second; half speed one per two', () => {
  const p = project();
  const fast = setRate(p, [ev(p).id], 2);
  assert.deepEqual(seen(fast, 5), [0, 2, 4, 6, 8]);
  const slow = setRate(trimEvents(p, [ev(p).id], 'end', -5 * S), [ev(p).id], 0.5);
  assert.deepEqual(seen(slow, 10), [0, 0, 1, 0, 2, 0, 3, 0, 4, 0]);
});

test('reverse reads backward from the source anchor; reversing twice restores the drawing', () => {
  let p = trimEvents(project(), [ev(project()).id], 'end', 0);
  p = slipEvents(trimEvents(p, [ev(p).id], 'end', -4 * S), [ev(p).id], 2 * S).project; // reads 2–8 s
  const before = seen(p, 6);
  assert.deepEqual(before, [2, 3, 4, 5, 6, 7]);
  const rev = setReverse(p, [ev(p).id], true);
  const back = seen(rev, 6);
  // The source stays anchored at the event's start (8 s, read backward); ticks just before a marker
  // second land on it when going down.
  assert.equal(back[0], 8);
  assert.ok(back.slice(1).every((v, i) => v === 7 - i), JSON.stringify(back));
  assert.deepEqual(seen(setReverse(rev, [ev(rev).id], false), 6), before);
});

test('looping media wraps the drawing where the source wraps, also when retimed', () => {
  let p = project(true);
  p = trimEvents(p, [ev(p).id], 'end', 4 * S); // 14 s of a 10 s looping file
  assert.deepEqual(seen(p, 14), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 0, 1, 2, 3]);
  const fast = setRate(p, [ev(p).id], 2); // 7 s reading 14 s
  assert.deepEqual(seen(fast, 7), [0, 2, 4, 6, 8, 0, 2]);
});

test('outside the file is silence; the right-edge source limit follows the source clock', () => {
  const p = project();
  const e = ev(p);
  assert.equal(waveRange(e, p.assets.snd, markerPeaks(), 10 * S, 11 * S), null);
  // At normal speed the event reads the whole file: no room on the right.
  assert.equal(contentRoom(p, e)[1], 0);
  // Reversed from 10 s: it reads down to 0 s, so its end cannot extend either; trimmed shorter it can.
  const rev = setReverse(p, [e.id], true);
  assert.equal(contentRoom(rev, ev(rev))[1], 0);
  const shorter = trimEvents(rev, [e.id], 'end', -2 * S);
  assert.equal(contentRoom(shorter, ev(shorter))[1], 2 * S);
});
