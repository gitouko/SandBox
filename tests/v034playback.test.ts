/**
 * 0.3.4: what playback holds and how often it works. Decoders of events that have passed are closed
 * (or go on for the next piece of the same clip), processed segments of tracks with memory are made
 * once, when what they read is there, and the sound they give is the same as when made late.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameProvider } from '../src/media/frames.ts';
import { PcmCache } from '../src/audio/pcm.ts';
import { mixInto, warmSegment } from '../src/audio/mixer.ts';
import type { PitchCache } from '../src/audio/pitch.ts';
import { createAudioEffect } from '../src/core/audioEffects.ts';
import { setPitch, setTrack } from '../src/core/edit.ts';
import type { MediaLibrary } from '../src/media/library.ts';
import { audibleTime } from '../src/audio/output.ts';
import { oneEvent, pcmOf } from './audio024.ts';
import { S } from './helpers.ts';

/** A file of 25 frames a second, a keyframe every 2 s, that counts what is open and what was decoded. */
function reel() {
  const open = new Set<object>();
  const n = { starts: 0, decoded: 0, returned: 0 };
  const frame = (k: number): object => {
    const f = { timestamp: k / 25, duration: 1 / 25, close() { open.delete(f); }, clone() { return frame(k); } };
    open.add(f);
    return f;
  };
  const sink = {
    async *samples(t: number) {
      n.starts++;
      try {
        for (let k = Math.floor(t / 2) * 50; ; k++) { n.decoded++; if (k / 25 + 1 / 25 > t + 1e-7) yield frame(k); }
      } finally { n.returned++; }
    },
  };
  const library = { generation: () => 1, resource: (id: string) => id, get: () => ({ video: {} }) } as unknown as MediaLibrary;
  const frames = new FrameProvider(library);
  (frames as unknown as { sinks: Map<string, object> }).sinks.set('a', { generation: 1, sink });
  return { frames, open, n };
}

test('a decoder is closed with the first picture its event is not in', async () => {
  const { frames, open, n } = reel();
  // Sixty events of four frames each, from places far apart (no piece goes on where another stopped).
  for (let e = 0; e < 60; e++) for (let k = 0; k < 4; k++) {
    const t = ((e * 7) % 60) * 3 + k / 25;
    frames.expect(new Set([`e${e}`]));
    frames.beginDraw();
    const f = await frames.sequential(`e${e}`, 'a', t);
    frames.endDraw();
    assert.ok(Math.abs(f!.timestamp - t) < 1e-9);
    f!.close();
    await new Promise((r) => setTimeout(r));
    assert.ok(open.size <= 3, `${open.size} frames open at event ${e}`);
  }
  assert.equal(n.starts, 60);
  frames.dispose();
  await new Promise((r) => setTimeout(r, 1));
  assert.equal(open.size, 0);
  assert.equal(n.returned, 60);
});

test('the next piece of a cut clip goes on with the decoder of the last, and shows the same frames', async () => {
  const cut = reel();
  const whole = reel();
  for (let k = 0; k < 100; k++) {
    const key = `e${Math.floor(k / 5)}`;
    cut.frames.expect(new Set([key]));
    cut.frames.beginDraw();
    const a = await cut.frames.sequential(key, 'a', k / 25);
    cut.frames.endDraw();
    const b = await whole.frames.sequential(`other${Math.floor(k / 5)}`, 'a', k / 25);
    assert.equal(a!.timestamp, b!.timestamp);
    a!.close();
    b!.close();
  }
  assert.equal(cut.n.starts, 1, 'twenty pieces, one decoder');
  assert.equal(whole.n.starts, 20);
  assert.ok(whole.n.decoded > 4 * cut.n.decoded);
});

test('a decoder still needed by its own event is never given away', async () => {
  const { frames, n } = reel();
  const draw = async (at: [string, number][]) => {
    frames.expect(new Set(at.map(([k]) => k)));
    frames.beginDraw();
    const got = await Promise.all(at.map(([k, t]) => frames.sequential(k, 'a', t)));
    frames.endDraw();
    got.forEach((f, i) => { assert.ok(Math.abs(f!.timestamp - at[i][1]) < 1e-9); f!.close(); });
  };
  await draw([['x', 1]]);
  // A second event reads the same place of the same file while the first is still shown.
  await draw([['y', 1.04], ['x', 1.04]]);
  await draw([['y', 1.08], ['x', 1.08]]);
  assert.equal(n.starts, 2);
});

test('the sample cache answers for what is there now, not for what was', () => {
  const library = { epoch: 0, gen: 1, resource: (id: string) => id, generation() { return this.gen; }, get: () => ({ audio: { sampleRate: 100 } }) };
  const pcm = new PcmCache(library as unknown as MediaLibrary);
  const chunks = (pcm as unknown as { chunks: Map<string, object> }).chunks;
  const chunk = (v: number) => ({ l: new Float32Array(400).fill(v), r: new Float32Array(400), lastUsed: 0 });
  chunks.set('a@1:0', chunk(1));
  chunks.set('a@1:1', chunk(2));
  assert.equal(pcm.chunkAt('a', 5, 100)!.chunk.l[0], 1);
  assert.equal(pcm.chunkAt('a', 399, 100)!.base, 0);
  assert.equal(pcm.chunkAt('a', 400, 100)!.chunk.l[0], 2);
  assert.deepEqual([pcm.resident('a', 0, 800), pcm.resident('a', 0, 801)], [true, false]);
  // The entry reads another file now.
  library.gen = 2;
  library.epoch++;
  assert.equal(pcm.chunkAt('a', 400, 100), null);
  library.gen = 1;
  library.epoch++;
  assert.ok(pcm.chunkAt('a', 400, 100));
  pcm.forget('a');
  assert.equal(pcm.chunkAt('a', 400, 100), null);
});

const reverbed = () => {
  const p = oneEvent(6);
  const id = p.tracks.find((t) => t.type === 'audio')!.id;
  return setTrack(p, id, { audioEffects: [createAudioEffect('reverb', { decay: 1 })] });
};
const mix = (p: ReturnType<typeof reverbed>, pcm: PcmCache, from = 0, pitch: PitchCache | null = null) => { const l = new Float32Array(2048); const r = new Float32Array(2048); mixInto(p, pcm, from, 2048, l, r, pitch); return l; };

test('segments made ahead are the ones the mix uses, sample for sample', () => {
  const pcm = pcmOf({ a: { seconds: 6, f: (i) => Math.sin(i / 7) * (i % 24000 < 6000 ? 0.7 : 0) } });
  const late = reverbed();
  const early = structuredClone(late);
  let made = 0;
  while (warmSegment(early, pcm, null, null, 0, 5 * S) === 'made') made++;
  assert.ok(made >= 2);
  assert.equal(warmSegment(early, pcm, null, null, 0, 5 * S), 'done');
  for (const at of [0, 48000, 190000, 196000]) assert.deepEqual(mix(early, pcm, at), mix(late, pcm, at));
});

test('a segment waits for pitched sound still being processed, and is not made over and over meanwhile', () => {
  const real = performance.now;
  let clock = 1e6;
  performance.now = () => clock;
  try {
    const base = reverbed();
    const p = setPitch(base, base.tracks.flatMap((t) => t.events.map((e) => e.id)), 300);
    let reads = 0;
    const pcm = pcmOf({ a: { seconds: 6, f: () => 0.5 } });
    // One run of the whole event in three parts, none of them there yet.
    const run = { l: new Float32Array(6 * 48000).fill(0.25), r: new Float32Array(6 * 48000).fill(0.25), n: 6 * 48000, i0: 0, chunk: 2 * 48000, pre: 0, ahead: 0, complete: new Uint8Array(3), filled: new Int32Array(3), joined: new Uint8Array(3), error: null as Error | null };
    const pitch = { lookup: () => { reads++; return run; } } as unknown as PitchCache;
    assert.equal(warmSegment(p, pcm, pitch, null, 0, S), 'waiting');
    assert.equal(reads, 1, 'asked, not made');
    warmSegment(p, pcm, pitch, null, 0, S);
    assert.equal(reads, 1, 'and not asked again at once');
    // Due before it is ready: made with what is there (nothing), once.
    assert.equal(mix(p, pcm, 0, pitch)[100], 0);
    const first = reads;
    for (let k = 0; k < 30; k++) { clock += 25; mix(p, pcm, k * 1200, pitch); }
    assert.ok(reads - first <= 4, `${reads - first} looks in 750 ms`);
    run.complete.fill(1);
    run.filled.fill(2 * 48000);
    clock += 300;
    assert.equal(warmSegment(p, pcm, pitch, null, 0, S), 'made');
    assert.ok(Math.abs(mix(p, pcm, 4800, pitch)[100]) > 0.01, 'heard as soon as it is there');
  } finally { performance.now = real; }
});

test('the playback clock does not follow a browser\'s impossible timestamp', () => {
  const ctx = (currentTime: number, contextTime: number, performanceTime: number, outputLatency = 0) => ({ currentTime, baseLatency: 0.01, outputLatency, getOutputTimestamp: () => ({ contextTime, performanceTime }) });
  // An honest one: 40 ms behind what is rendered, asked 5 ms later.
  assert.ok(Math.abs(audibleTime(ctx(2, 1.96, 5000), 5005) - 1.965) < 1e-9);
  // Bluetooth.
  assert.ok(Math.abs(audibleTime(ctx(2, 1.6, 5000, 0.4), 5000) - 1.6) < 1e-9);
  // WebKit 26 as measured (contextTime 1.0293, performanceTime 2872 at 1843): the time it gives is always 0.
  assert.ok(Math.abs(audibleTime(ctx(1.032, 1.029333333, 2872), 1843) - 1.022) < 1e-3);
  assert.ok(audibleTime(ctx(5.0853, 5.0827, 10979), 5896) > 5);
  // One from before an interruption.
  assert.ok(Math.abs(audibleTime(ctx(3, 2.9, 1000), 60000) - 2.99) < 1e-9);
  // None at all.
  assert.ok(Math.abs(audibleTime({ ...ctx(3, 0, 0), getOutputTimestamp: undefined as never }, 1) - 2.99) < 1e-9);
});
