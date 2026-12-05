/**
 * Measurement (not a test): how cleanly the mixer converts a 44.1 kHz source
 * to a 48 kHz project, as in the owner's fredcrazy.mp4. For each sine
 * frequency it reports the level of the strongest spurious component
 * (imaging/aliasing products of the interpolator) relative to the tone, and the
 * tone's own gain. Run with: node tests/bench/resampling.ts
 */
import { mixInto } from '../../src/audio/mixer.ts';
import type { PcmCache } from '../../src/audio/pcm.ts';
import { addAsset, insertMedia } from '../../src/core/edit.ts';
import { createProject } from '../../src/core/model.ts';
import { asset } from '../helpers.ts';

const SRC = 44100;
const OUT = 48000;
const N = 32768;

function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(a * k), wi = Math.sin(a * k);
      const xr = re[i + k + len / 2] * wr - im[i + k + len / 2] * wi;
      const xi = re[i + k + len / 2] * wi + im[i + k + len / 2] * wr;
      re[i + k + len / 2] = re[i + k] - xr; im[i + k + len / 2] = im[i + k] - xi;
      re[i + k] += xr; im[i + k] += xi;
    }
  }
}

for (const freq of [1000, 5000, 10000, 15000, 18000, 20000]) {
  const seconds = 2;
  const src = new Float32Array(SRC * seconds);
  for (let i = 0; i < src.length; i++) src[i] = 0.5 * Math.sin((2 * Math.PI * freq * i) / SRC);
  const chunk = { l: src, r: src, lastUsed: 0 };
  const pcm = { rateOf: () => SRC, chunkAt: (_: string, i: number) => (i >= 0 && i < src.length ? { chunk, base: 0 } : null) } as unknown as PcmCache;
  let p = createProject({ width: 1920, height: 1080, rate: { num: 30, den: 1 }, sampleRate: OUT, autoCrossfade: true });
  p = addAsset(p, asset('s', 'audio', seconds, { video: undefined, audio: { sampleRate: SRC, channels: 1, codec: 'pcm' } }));
  p = insertMedia(p, 's', 0).project;
  const l = new Float32Array(N);
  const r = new Float32Array(N);
  mixInto(p, pcm, 4800, N, l, r);
  const re = new Float64Array(N);
  const im = new Float64Array(N);
  // Blackman-Harris window: sidelobes below -92 dB, so measured spurs are the resampler's.
  let wsum = 0;
  for (let i = 0; i < N; i++) {
    const x = (2 * Math.PI * i) / (N - 1);
    const w = 0.35875 - 0.48829 * Math.cos(x) + 0.14128 * Math.cos(2 * x) - 0.01168 * Math.cos(3 * x);
    re[i] = l[i] * w;
    wsum += w;
  }
  fft(re, im);
  const mag = (k: number) => (2 * Math.hypot(re[k], im[k])) / wsum;
  const k0 = Math.round((freq * N) / OUT);
  let tone = 0;
  for (let k = k0 - 4; k <= k0 + 4; k++) tone = Math.max(tone, mag(k));
  let spur = 0;
  let spurK = 0;
  for (let k = 1; k < N / 2; k++) if (Math.abs(k - k0) > 8 && mag(k) > spur) { spur = mag(k); spurK = k; }
  console.log(`${String(freq).padStart(5)} Hz: tone ${(20 * Math.log10(tone / 0.5)).toFixed(2)} dB, strongest spur ${(20 * Math.log10(spur / tone)).toFixed(1)} dBc at ${((spurK * OUT) / N / 1000).toFixed(2)} kHz`);
}
