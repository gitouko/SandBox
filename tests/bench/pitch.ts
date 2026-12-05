/**
 * Measurement (not a test): accuracy, timing, short-event quality and cost of
 * the pitch shifter (`src/audio/stretch.ts`) on synthetic signals.
 * Run with: node tests/bench/pitch.ts
 */
import { readFileSync } from 'node:fs';
import { createStretchModule, shiftSegment, stretchLatency, transposeRatio } from '../../src/audio/stretch.ts';

const SR = 44100;
const mod = await createStretchModule(readFileSync(new URL('../../src/audio/stretch/stretch.wasm', import.meta.url)));
const mono = (n: number, f: (i: number) => number) => new Float32Array(n).map((_, i) => f(i));
const rms = (x: Float32Array, a = 0, b = x.length) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)); };

/** Frequency from the mean period between rising zero crossings in [a, b). */
function freq(x: Float32Array, a: number, b: number): number {
  const zc: number[] = [];
  for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) zc.push(i - 1 + x[i - 1] / (x[i - 1] - x[i]));
  return SR / ((zc[zc.length - 1] - zc[0]) / (zc.length - 1));
}

function fftMag(x: Float64Array): Float64Array {
  const n = x.length;
  const re = Float64Array.from(x);
  const im = new Float64Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) [re[i], re[j]] = [re[j], re[i]];
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    for (let i = 0; i < n; i += len) for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(ang * k), wi = Math.sin(ang * k);
      const ar = re[i + k + len / 2], ai = im[i + k + len / 2];
      const tr = ar * wr - ai * wi, ti = ar * wi + ai * wr;
      re[i + k + len / 2] = re[i + k] - tr; im[i + k + len / 2] = im[i + k] - ti;
      re[i + k] += tr; im[i + k] += ti;
    }
  }
  return Float64Array.from({ length: n / 2 }, (_, i) => Math.hypot(re[i], im[i]));
}

/** Cosine similarity of magnitude spectra (1 = same spectrum). */
function similarity(a: Float32Array, b: Float32Array): number {
  const n = 1 << 15;
  const pa = new Float64Array(n), pb = new Float64Array(n);
  pa.set(a.subarray(0, n)); pb.set(b.subarray(0, n));
  const ma = fftMag(pa), mb = fftMag(pb);
  let s = 0, sa = 0, sb = 0;
  for (let i = 0; i < ma.length; i++) { s += ma[i] * mb[i]; sa += ma[i] ** 2; sb += mb[i] ** 2; }
  return s / Math.sqrt(sa * sb);
}

console.log(`latency compensated: ${stretchLatency(mod, 2, SR)} samples (${((stretchLatency(mod, 2, SR) / SR) * 1000).toFixed(1)} ms) at ${SR} Hz`);

// Pitch accuracy on steady sines.
let worst = 0, sum = 0, count = 0, worstAt = '';
for (const f of [82.4, 110, 146.8, 196, 261.6, 349.2, 440, 587.3, 784, 1046.5, 1568]) {
  for (const c of [-2400, -1200, -700, -100, -1, 1, 100, 700, 1200, 2400]) {
    const x = mono(3 * SR, (i) => 0.5 * Math.sin((2 * Math.PI * f * i) / SR));
    const [y] = shiftSegment(mod, [x], SR, c);
    const err = Math.abs(1200 * Math.log2(freq(y, SR, Math.round(2.5 * SR)) / (f * transposeRatio(c))));
    sum += err; count++;
    if (err > worst) { worst = err; worstAt = `${f} Hz ${c > 0 ? '+' : ''}${c} c`; }
  }
}
console.log(`pitch error, sines 82 Hz–1.6 kHz, ±1 cent to ±2 octaves: mean ${(sum / count).toFixed(2)} c, worst ${worst.toFixed(2)} c (${worstAt})`);

// Duration and timing: a burst keeps its place.
for (const c of [-1200, 700, 1200]) {
  const x = mono(2 * SR, (i) => (i >= SR && i < 1.3 * SR ? 0.3 * Math.sin((2 * Math.PI * 300 * (i - SR)) / SR) + 0.1 * Math.sin((2 * Math.PI * 900 * (i - SR)) / SR) : 0));
  const [y] = shiftSegment(mod, [x], SR, c);
  const ref = rms(y, Math.round(1.1 * SR), Math.round(1.2 * SR));
  let on = 0;
  for (let i = Math.round(0.9 * SR); i < y.length - 64; i++) if (rms(y, i, i + 64) > 0.5 * ref) { on = i; break; }
  console.log(`${c > 0 ? '+' : ''}${c / 100} st: same length ${y.length === x.length}, onset at ${(((on - SR) / SR) * 1000).toFixed(2)} ms from the input onset`);
}

// Short gated notes against an ideally shifted harmonic tone.
const harmonic = (f0: number, n: number) => mono(n, (i) => { let v = 0; for (let k = 1; k <= 8; k++) v += Math.sin(2 * Math.PI * f0 * k * (i / SR) + 0.3 * k) / k; return 0.25 * v; });
for (const ms of [1000 / 60, 1000 / 30, 100, 500]) {
  const n = Math.round((ms / 1000) * SR);
  let s = 0, r = 0, c = 0;
  for (const f0 of [110, 220, 440]) for (const cents of [-1200, -500, 700, 1200]) {
    const x = harmonic(f0, n);
    const [y] = shiftSegment(mod, [x], SR, cents);
    s += similarity(y, harmonic(f0 * transposeRatio(cents), n)); r += rms(y) / rms(x); c++;
  }
  console.log(`${ms.toFixed(1)} ms notes: spectrum similarity to an ideal shift ${(s / c).toFixed(3)}, level ${(20 * Math.log10(r / c)).toFixed(2)} dB`);
}

// Cost and determinism.
const long = [mono(30 * SR, (i) => 0.3 * Math.sin(i * 0.031) + 0.2 * Math.sin(i * 0.17)), mono(30 * SR, (i) => 0.3 * Math.sin(i * 0.029))];
let t0 = performance.now();
const a = shiftSegment(mod, long, SR, 700);
const dt = performance.now() - t0;
const b = shiftSegment(mod, long, SR, 700);
console.log(`30 s stereo: ${dt.toFixed(0)} ms (${((30 * 1000) / dt).toFixed(1)}× real time); repeat bit-identical ${a.every((ch, k) => ch.every((v, i) => v === b[k][i]))}`);
const note = [long[0].slice(0, 1470), long[1].slice(0, 1470)];
t0 = performance.now();
for (let i = 0; i < 200; i++) shiftSegment(mod, note, SR, 100 * ((i % 24) - 12) || 1);
console.log(`33 ms stereo notes: ${((performance.now() - t0) / 200).toFixed(2)} ms each`);
