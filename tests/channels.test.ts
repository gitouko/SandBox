/** Event › Channels: Both, Left Only, Right Only, Combine (halved sum) and Swap, through the mixer and format 6. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mixInto } from '../src/audio/mixer.ts';
import type { PcmCache } from '../src/audio/pcm.ts';
import { addAsset, insertMedia } from '../src/core/edit.ts';
import { createProject, type AudioChannels, type Project, type TimelineEvent } from '../src/core/model.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { asset } from './helpers.ts';

const SR = 48000;
const left = (i: number) => 0.5 * Math.sin(i / 7);
const right = (i: number) => 0.3 * Math.cos(i / 11);

function pcm(): PcmCache {
  const chunk = { l: new Float32Array(SR).map((_, i) => left(i)), r: new Float32Array(SR).map((_, i) => right(i)), lastUsed: 0 };
  return { rateOf: () => SR, load: async () => {}, chunkAt: (_: string, i: number) => (i >= 0 && i < SR ? { chunk, base: 0 } : null) } as unknown as PcmCache;
}

function project(channels?: AudioChannels): Project {
  let p = addAsset(createProject(), asset('a', 'audio', 1, { video: undefined, audio: { sampleRate: SR, channels: 2, codec: 'pcm' } }));
  p = { ...p, settings: { ...p.settings, sampleRate: SR } };
  p = insertMedia(p, 'a', 0).project;
  return channels ? { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, channels }) as TimelineEvent) })) } : p;
}

function mix(channels?: AudioChannels) {
  const l = new Float32Array(2000);
  const r = new Float32Array(2000);
  assert.equal(mixInto(project(channels), pcm(), 0, 2000, l, r), false);
  return { l, r };
}

test('each channel setting routes the source channels as VEGAS does', () => {
  const both = mix();
  // The centered track's gain per side, from Both.
  const k = both.l[100] / left(100);
  assert.ok(Math.abs(both.r[100] / right(100) - k) < 1e-5);
  const close = (a: Float32Array, f: (i: number) => number) => [100, 555, 1999].every((i) => Math.abs(a[i] - f(i) * k) < 1e-5);
  const l = mix('left');
  assert.ok(close(l.l, left) && close(l.r, left), 'Left Only: the left channel on both sides');
  const r = mix('right');
  assert.ok(close(r.l, right) && close(r.r, right), 'Right Only: the right channel on both sides');
  const c = mix('combine');
  const half = (i: number) => (left(i) + right(i)) / 2;
  assert.ok(close(c.l, half) && close(c.r, half), 'Combine: the sum halved, on both sides');
  const s = mix('swap');
  assert.ok(close(s.l, right) && close(s.r, left), 'Swap: the sides exchanged');
});

test('the channel setting is saved in format 6 and refused when unknown', () => {
  const p = project('combine');
  const text = serializeProject(p, 'test');
  assert.deepEqual(parseProject(text), JSON.parse(JSON.stringify(p)));
  const bad = JSON.parse(text);
  bad.project.tracks.flatMap((t: { events: object[] }) => t.events)[0].channels = 'mono';
  assert.throws(() => parseProject(JSON.stringify(bad)), /channels/);
});
