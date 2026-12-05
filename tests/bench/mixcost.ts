/**
 * Measurement (not a test): main-thread cost of mixing, the work playback does
 * for every 2048-sample block. Ten simultaneous 44.1 kHz events into a 48 kHz
 * project. Run with: node tests/bench/mixcost.ts
 */
import { mixInto } from '../../src/audio/mixer.ts';
import type { PcmCache } from '../../src/audio/pcm.ts';
import { addAsset, insertMedia } from '../../src/core/edit.ts';
import { createProject } from '../../src/core/model.ts';
import { asset } from '../helpers.ts';

const SRC = 44100;
const src = new Float32Array(SRC * 4).map((_, i) => 0.3 * Math.sin(i * 0.05));
const chunkLen = SRC * 4;
const pcm = { rateOf: () => SRC, chunkAt: (_: string, i: number) => (i >= 0 && i < chunkLen ? { chunk: { l: src, r: src }, base: 0 } : null) } as unknown as PcmCache;
let p = createProject({ width: 1920, height: 1080, rate: { num: 30, den: 1 }, sampleRate: 48000, autoCrossfade: true });
p = addAsset(p, asset('s', 'audio', 4, { video: undefined, audio: { sampleRate: SRC, channels: 2, codec: 'pcm' } }));
for (let k = 0; k < 10; k++) p = insertMedia(p, 's', 0).project; // all on one track: summed
const l = new Float32Array(2048);
const r = new Float32Array(2048);
for (let i = 0; i < 50; i++) mixInto(p, pcm, 4800 + i * 2048, 2048, l, r);
const n = 400;
const t0 = performance.now();
for (let i = 0; i < n; i++) mixInto(p, pcm, 4800 + (i % 40) * 2048, 2048, l, r);
const ms = (performance.now() - t0) / n;
console.log(`10 events: ${ms.toFixed(3)} ms per 2048-sample block (${((ms / (2048 / 48000 * 1000)) * 100).toFixed(1)}% of real time)`);
