/**
 * The color arithmetic of 0.2.6's effects: Y′UV, CIE L*a*b*, light temperatures (Robertson's
 * isotemperature lines), and Color Grading's curves and matrices. Adapted from BananaV's
 * `looks.rs`, `color_corrector.rs`, `white_balance.rs` and `grading.rs` (GPL-3.0-or-later,
 * revision b90f413; see THIRD_PARTY_NOTICES.md).
 */

export type V3 = [number, number, number];
export type M3 = [V3, V3, V3];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

// Y′UV, BT.601's: luma weights and U and V's scales.
export const SU = 0.492111;
export const SV = 0.877283;
export const luma = (c: ArrayLike<number>): number => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
export const yuv = (c: ArrayLike<number>): V3 => { const y = luma(c); return [y, SU * (c[2] - y), SV * (c[0] - y)]; };
export function fromYuv(y: number, u: number, v: number): V3 {
  const r = y + v / SV;
  const b = y + u / SU;
  return [r, (y - 0.299 * r - 0.114 * b) / 0.587, b];
}

const toLight = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const toValue = (v: number) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
const WHITE: V3 = [0.95047, 1, 1.08883];

/** CIE L*a*b* (D65) of a color's sRGB values. */
export function lab(c: ArrayLike<number>): V3 {
  const [r, g, b] = [toLight(c[0]), toLight(c[1]), toLight(c[2])];
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / WHITE[0]);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / WHITE[2]);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
export function fromLab(l: number, a: number, b: number): V3 {
  const fy = (l + 16) / 116;
  const g = (t: number) => (t > 6 / 29 ? t * t * t : ((116 * t - 16) * 27) / 24389);
  const x = g(fy + a / 500) * WHITE[0];
  const y = g(fy);
  const z = g(fy - b / 200) * WHITE[2];
  return [toValue(3.2404542 * x - 1.5371385 * y - 0.4985314 * z), toValue(-0.969266 * x + 1.8760108 * y + 0.041556 * z), toValue(0.0556434 * x - 0.2040259 * y + 1.0572252 * z)];
}

// Temperatures.

/** Robertson's isotemperature lines: reciprocal megakelvin, u, v and the slope. */
const LINES: readonly (readonly [number, number, number, number])[] = [
  [0, 0.18006, 0.26352, -0.24341], [10, 0.18066, 0.26589, -0.25479], [20, 0.18133, 0.26846, -0.26876], [30, 0.18208, 0.27119, -0.28539], [40, 0.18293, 0.27407, -0.3047],
  [50, 0.18388, 0.27709, -0.32675], [60, 0.18494, 0.28021, -0.35156], [70, 0.18611, 0.28342, -0.37915], [80, 0.1874, 0.28668, -0.40955], [90, 0.1888, 0.28997, -0.44278],
  [100, 0.19032, 0.29326, -0.47888], [125, 0.19462, 0.30141, -0.58204], [150, 0.19962, 0.30921, -0.70471], [175, 0.20525, 0.31647, -0.84901], [200, 0.21142, 0.32312, -1.0182],
  [225, 0.21807, 0.32909, -1.2168], [250, 0.22511, 0.33439, -1.4512], [275, 0.23247, 0.33904, -1.7298], [300, 0.2401, 0.34308, -2.0637], [325, 0.24702, 0.34655, -2.4681],
  [350, 0.25591, 0.34951, -2.9641], [375, 0.264, 0.352, -3.5814], [400, 0.27218, 0.35407, -4.3633], [425, 0.28039, 0.35577, -5.3762], [450, 0.28863, 0.35714, -6.7262],
  [475, 0.29685, 0.35823, -8.5955], [500, 0.30505, 0.35907, -11.324], [525, 0.3132, 0.35968, -15.628], [550, 0.32129, 0.36011, -23.325], [575, 0.32931, 0.36038, -40.77], [600, 0.33724, 0.36051, -116.45],
];
const TINT_SCALE = -3000;

/** The temperature and tint of chromaticity xy. */
function temperatureTint(x: number, y: number): [number, number] {
  const d = 1.5 - x + 6 * y;
  const u = (2 * x) / d;
  const v = (3 * y) / d;
  let lastT = 0;
  let lastU = 0;
  let lastV = 0;
  for (let i = 1; i < LINES.length; i++) {
    const len = Math.hypot(1, LINES[i][3]);
    const du = 1 / len;
    const dv = LINES[i][3] / len;
    let dt = -(u - LINES[i][1]) * dv + (v - LINES[i][2]) * du;
    if (dt <= 0 || i === LINES.length - 1) {
      dt = -Math.min(0, dt);
      const f = i === 1 ? 0 : dt / (lastT + dt);
      const of = (k: number) => LINES[i - 1][k] * f + LINES[i][k] * (1 - f);
      const a = du * (1 - f) + lastU * f;
      const b = dv * (1 - f) + lastV * f;
      const n = Math.hypot(a, b);
      return [1e6 / of(0), (((u - of(1)) * a) / n + ((v - of(2)) * b) / n) * TINT_SCALE];
    }
    lastT = dt;
    lastU = du;
    lastV = dv;
  }
  return [6500, 0];
}

/** The chromaticity of a light of this temperature and tint. */
export function chromaticity(temperature: number, tint: number): [number, number] {
  const r = 1e6 / Math.max(1, temperature);
  let i = 0;
  while (i < LINES.length - 2 && !(r < LINES[i + 1][0])) i++;
  const a = LINES[i];
  const b = LINES[i + 1];
  const f = (b[0] - r) / (b[0] - a[0]);
  const la = Math.hypot(1, a[3]);
  const lb = Math.hypot(1, b[3]);
  const du = f / la + (1 - f) / lb;
  const dv = (f * a[3]) / la + ((1 - f) * b[3]) / lb;
  const n = Math.hypot(du, dv);
  const u = a[1] * f + b[1] * (1 - f) + ((du / n) * tint) / TINT_SCALE;
  const v = a[2] * f + b[2] * (1 - f) + ((dv / n) * tint) / TINT_SCALE;
  const d = u - 4 * v + 2;
  return [(1.5 * u) / d, v / d];
}

// White Balance: the neutral color's numbers count as ACES (AP0) RGB, whose white is D60 (mid gray: 5999 K, 10).
const AP0: M3 = [[0.9525523959, 0, 0.0000936786], [0.3439664498, 0.7281660966, -0.0721325464], [0, 0, 1.0088251844]];
const AP0_INV: M3 = [[1.0498110175, 0, -0.0000974845], [-0.4959030231, 1.3733130458, 0.0982400361], [0, 0, 0.9912520182]];
export const mul = (m: M3, v: ArrayLike<number>): V3 => [0, 1, 2].map((i) => m[i][0] * v[0] + m[i][1] * v[1] + m[i][2] * v[2]) as V3;

export const TEMPERATURES: [number, number] = [1700, 15000];
export const TINTS: [number, number] = [-100, 100];

/** The temperature and tint of a light whose color should be gray; null for black. */
export function temperatureOf(neutral: ArrayLike<number>): [number, number] | null {
  const [x, y, z] = mul(AP0, neutral);
  const sum = x + y + z;
  if (!(sum > 1e-9 && y > 1e-9)) return null;
  const [t, tint] = temperatureTint(x / sum, y / sum);
  return [clamp(t, ...TEMPERATURES), clamp(tint, ...TINTS)];
}
/** The color of a light of this temperature and tint at half luminance. */
export function neutralOf(temperature: number, tint: number): V3 {
  const [x, y] = chromaticity(temperature, tint);
  return mul(AP0_INV, [(0.5 * x) / y, 0.5, (0.5 * (1 - x - y)) / y]).map((v) => Math.max(0, v)) as V3;
}
/** The amount of correction that takes a color exactly to gray. */
export function amountFor(c: ArrayLike<number>): number {
  const [, u, v] = yuv(c);
  return Math.min(1, Math.sqrt(2 * Math.hypot(u, v)));
}
/** White Balance as a matrix and an offset (negatives are cut after it). */
export function balanceAffine(temperature: number, tint: number, amount: number, brightness: number): { m: M3; o: V3 } {
  const [, u, v] = yuv(neutralOf(clamp(temperature, ...TEMPERATURES), clamp(tint, ...TINTS)));
  const size = Math.hypot(u, v);
  const a = clamp(amount, 0, 1);
  const k = size > 1e-9 ? (-a * a) / 2 / size : 0;
  const b = Math.max(0, brightness) - 1;
  const w = [0.299, 0.587, 0.114];
  return { m: [0, 1, 2].map((i) => [0, 1, 2].map((j) => (i === j ? 1 : 0) + b * w[j])) as M3, o: fromYuv(0, k * u, k * v) };
}

// Color Corrector.

/** The power Gamma raises the luma to, in BT.709's encoding of it (two lines through the measured points). */
export const correctorPower = (gamma: number): number => (gamma < 1 ? 1 + 1.663 * (1 - Math.max(0.01, gamma)) : Math.max(0.01, 1 - 0.7262 * (gamma - 1)));
export function correctorGamma(y: number, power: number): number {
  if (power === 1) return y;
  const v = (y < 0.018 ? 4.5 * Math.max(0, y) : 1.099 * y ** 0.45 - 0.099) ** power;
  return v < 0.081 ? v / 4.5 : ((v + 0.099) / 1.099) ** (1 / 0.45);
}
/** How much of Low, Mid and High a color of luma y takes. */
export function wheelWeights(y: number): V3 {
  const t = clamp(y, 0, 1);
  return [2 ** -((t * 3) ** 2), 2 ** -(((t - 0.5) * 5) ** 2), 2 ** -(((t - 1) * 3) ** 2)];
}

// Levels.

/** Levels' gamma: a straight line near black, then the power 1 ⁄ γ, joined where the line ends. [slope, reach, offset, power]. */
export function levelsGamma(gamma: number): [number, number, number, number] {
  const g = clamp(gamma, 0.45, 5);
  if (Math.abs(g - 1) < 1e-6) return [1, 2, 0, 1];
  const reach = 0.0381838 * g ** -0.941805;
  const slope = g ** 1.88361;
  const p = 1 / g;
  if (g > 1) { const tp = reach ** p; return [slope, reach, (slope * reach - tp) / (tp - 1), p]; }
  const st = (slope * reach) ** g;
  return [slope, reach, (reach - st) / (st - 1), p];
}
export function levelsCurve(t: number, [slope, reach, o, p]: readonly number[]): number {
  if (t < reach) return slope * t;
  return p < 1 ? (1 + o) * t ** p - o : ((t + o) / (1 + o)) ** p;
}

// HSL as VEGAS's Chroma Keyer and Color Grading measure it: hue in turns.
export function hsl(c: ArrayLike<number>): V3 {
  const [r, g, b] = [c[0], c[1], c[2]];
  const hi = Math.max(r, g, b);
  const lo = Math.min(r, g, b);
  const l = (hi + lo) / 2;
  const d = hi - lo;
  if (l <= 0 || d <= 0) return [0, 0, l];
  const s = d / (l > 0.5 ? 2 - hi - lo : hi + lo);
  const h = r === hi ? (g - b) / d : g === hi ? 2 + (b - r) / d : 4 + (r - g) / d;
  return [(h < 0 ? h + 6 : h) / 6, s, l];
}
export function fromHsl(h: number, s: number, l: number): V3 {
  const t = h - Math.floor(h);
  const q = l > 0.5 ? l + s - l * s : (s + 1) * l;
  if (q <= 0) return [0, 0, 0];
  const p = 2 * l - q;
  return [5, 3, 1].map((k) => { const x = (k + t * 6) % 6; return p + (q - p) * clamp(Math.min(x, 4 - x), 0, 1); }) as V3;
}

// Color Grading.

const XYZ: M3 = [[0.412456, 0.357576, 0.180437], [0.212673, 0.715152, 0.072175], [0.019334, 0.119192, 0.950304]];
const CONES: M3 = [[0.8951, -0.7502, 0.0389], [0.2664, 1.7135, 0.0685], [-0.1614, 0.0367, 1.0296]];
const product = (a: M3, b: M3): M3 => [0, 1, 2].map((r) => [0, 1, 2].map((c) => a[r][0] * b[0][c] + a[r][1] * b[1][c] + a[r][2] * b[2][c])) as M3;
export function inverse(m: M3): M3 {
  const co = (r: number, k: number) => m[(r + 1) % 3][(k + 1) % 3] * m[(r + 2) % 3][(k + 2) % 3] - m[(r + 1) % 3][(k + 2) % 3] * m[(r + 2) % 3][(k + 1) % 3];
  const det = m[0][0] * co(0, 0) + m[0][1] * co(0, 1) + m[0][2] * co(0, 2);
  return [0, 1, 2].map((r) => [0, 1, 2].map((k) => co(k, r) / det)) as M3;
}
/** Color Grading's Temperature and Tint, on linear light. */
export function gradeBalance(temperature: number, tint: number): M3 {
  const [x, y] = chromaticity(temperature + 6502.082197, tint + 9.766656463);
  const d: M3 = [[x / y / 0.95047, 0, 0], [0, 1, 0], [0, 0, (1 - x - y) / y / 1.08883]];
  const m = product(product(product(product(XYZ, inverse(CONES)), d), CONES), inverse(XYZ));
  return [0, 1, 2].map((r) => [0, 1, 2].map((c) => m[c][r])) as M3;
}
/** What Gamma's setting divides the exponent by. */
export function gammaScale(g: number): number {
  const e = g > 1.7 ? g - (2.462 - g * 0.86) : g >= 1 ? g - 1 : g >= 0.8 ? g - (1.55 - g * 0.55) : g - (g * 0.1111 + 1.0211);
  return Math.exp(e);
}

/** The RL Color Wheels' tone curve as Bézier points (x, y, in dx, in dy, out dx, out dy) for shadows, midtones and highlights between two thresholds. */
export function rangeCurve(s: number, m: number, h: number, t1: number, t2: number): number[] {
  const k: number[][] = [];
  const toward = (len: number, a: number): [number, number] => [len * Math.cos(a), len * Math.sin(a)];
  if (t1 > 0) {
    if (s < 0) {
      const x0 = t1 - Math.max(0.035, (s + 1) * t1);
      if (x0 > 0) {
        k.push([0, 0, 0, 0, x0 / 3, 0]);
        k.push([x0, 0, -x0 / 3, 0, ...toward(Math.hypot(t1 - x0, t1) / 3, Math.atan2(t1, t1 - x0))]);
      } else k.push([0, 0, 0, 0, t1 / 3, t1 / 3]);
    } else { const y0 = s * t1; k.push([0, y0, 0, 0, ...toward(Math.hypot(t1, t1 - y0) / 3, Math.atan2(t1 - y0, t1))]); }
  }
  // The midtones, from the first threshold to the second.
  const d = Math.max(0, (t2 - t1) * 0.9875);
  let into: [number, number] = [0, 0];
  let x = 0;
  const p = k[k.length - 1];
  if (p) { x = t1; into = toward(Math.hypot(p[0] - t1, p[1] - t1) / 3, Math.atan2(p[1] - t1, p[0] - t1)); }
  k.push([x, t1, ...into, ...(m > 0 ? [0, Math.max(1e-6, d * m)] : m < 0 ? [Math.max(1e-6, -m * d), 0] : [d / 3, d / 3])]);
  if (t1 < t2) k.push([t2, t2, ...(m === 0 ? [-d / 3, -d / 3] : m < 0 ? [0, -Math.max(0.035, -m * d)] : [-Math.max(0.035, m * d), 0]), 0, 0]);
  if (t2 < 1) {
    const last = k[k.length - 1];
    const [lx, ly] = last;
    const r = 1 - ly;
    if (h === 0) k.push([1, 1, lx - 1, ly - 1, 0, 0]);
    else if (h < 0) { const end = 1 + h * r; k.push([1, end, lx - 1, ly - end, 0, 0]); } else {
      const f = r * h - 0.035;
      if (f < 0) { last[4] = (1 - lx) / 3; last[5] = r / 3; } else k.push([1 - f, 1, lx - (1 - f), ly - 1, f, 0]);
      k.push([1, 1, -Math.max(1e-6, f), 0, 0, 0]);
    }
  }
  return k.flat();
}

/** A picture's colors as Color Match keeps them: their means and spreads in L*a*b*, from its 8-bit values (transparent pixels left out). */
export function pictureColors(px: ArrayLike<number>): { mean: V3; spread: V3 } | null {
  const mean: V3 = [0, 0, 0];
  const squares: V3 = [0, 0, 0];
  let n = 0;
  for (let i = 0; i + 3 < px.length; i += 4) {
    if (px[i + 3] < 128) continue;
    const v = lab([px[i] / 255, px[i + 1] / 255, px[i + 2] / 255]);
    n++;
    for (let k = 0; k < 3; k++) { const d = v[k] - mean[k]; mean[k] += d / n; squares[k] += d * (v[k] - mean[k]); }
  }
  return n ? { mean, spread: squares.map((s) => (n > 1 ? Math.sqrt(s / (n - 1)) : 0)) as V3 } : null;
}
