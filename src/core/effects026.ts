/**
 * 0.2.6's video effects at work. Each effect is a list of passes (`plan026`): a pass reads the
 * picture and results of earlier passes, with numbers and a table worked out once here. The GPU
 * runs the same list (`render/shaders026.ts` has a body for every `run`), and `apply026` is the
 * CPU reference it is checked against in `tests/browser/effects.html`.
 *
 * Pictures are premultiplied RGBA in 0..1; positions are frame pixels from the top left (pixel
 * centres at +0.5). Where the arithmetic comes from: `effects026Info.ts`.
 */

import { hsl, balanceAffine, correctorGamma, correctorPower, fromHsl, fromLab, fromYuv, gammaScale, gradeBalance, lab, levelsCurve, levelsGamma, luma, rangeCurve, wheelWeights, yuv, type V3 } from './colorMath026.ts';
import { curvePoints, curveTable } from './curves.ts';
import { blurPass, sampleImage, type Picture, type RGBA } from './effects.ts';
import { hash3 } from './effects024.ts';
import { sampleOver } from './effects025.ts';
import { ACROSS, ALL_TONES, BEZIER_MASKS, DOWN, EFFECT_MASKS, FEATHER_STYLES, GLOWS, GRADE_CURVES, GRADE_RANGES, HSL_CURVES, IRISES, LEVELS_CHANNELS, LOOKS, MASK_SOURCES, NEWSPRINTS, PARTICLES, SHADOWS, TONES, WHEELS_026, WRAPS, fitMesh, meshAtRest, type Kind026 } from './effects026Info.ts';
import { COOKIE_CORNERS, cookieShape, flareRows, gradientRows } from './effects026Tables.ts';
import { applyLut, lutOf } from './lut.ts';
import { MAX_FEATHER, affineAbout, anchor, ellipsePath, maskCoverage, newPath, rectanglePath, transformPath, type MaskState } from './mask.ts';
import type { MaskPath } from './model.ts';
import { r250 } from './r250.ts';
import { secondaryColor, secondaryNumbers } from './secondary.ts';
import type { Params } from './params.ts';
import type { Rate } from './time.ts';

/** Numbers a pass receives. */
export const P26 = 40;

export interface Pass026 {
  /** Which shader body and CPU function; `blur`, `mesh` and `coverage` are the renderer's own. */
  run: string;
  /** The pictures it reads: 0 the effect's input, n the result of the nth pass. */
  from: number[];
  p?: number[];
  /** Rows of four numbers it reads by index. */
  table?: Float32Array;
  /** `coverage`: the masks it draws, in frame pixels. */
  mask?: MaskState;
  /** `text`: what it writes. */
  text?: string;
}

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vec = (v: unknown, n = 2, d = 0.5): number[] => (Array.isArray(v) && v.length >= n ? v.map((x) => num(x)) : new Array(n).fill(d));
const index = (list: readonly (readonly [string, ...unknown[]])[], v: unknown) => Math.max(0, list.findIndex(([x]) => x === v));
const rad = (d: number) => (d * Math.PI) / 180;
const pc = (v: unknown) => Math.min(100, Math.max(0, num(v))) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const mod = (a: number, n: number) => a - n * Math.floor(a / n);

/** The σ of VEGAS's Gaussian: it has fallen to 1/255 at `reach` and a pixel and a half. */
export const vegasSigma = (reach: number): number => Math.max(0.6, (Math.abs(reach) + 1.5) / Math.sqrt(2 * Math.log(255)));
/** A blur pass; `edge` 1 holds the picture's edges, 0 counts nothing beyond them. */
const blur = (from: number, sx: number, sy: number, edge = 1): Pass026 => ({ run: 'blur', from: [from], p: [sx, sy, edge] });

/** A table of four-number rows. Equal inputs give the same array, so the GPU keeps its texture. */
const tables = new Map<string, Float32Array>();
function table(key: string, rows: () => ArrayLike<number>): Float32Array {
  let t = tables.get(key);
  if (!t) {
    const r = rows();
    t = r instanceof Float32Array ? r : Float32Array.from(r);
    tables.set(key, t);
    if (tables.size > 24) tables.delete(tables.keys().next().value!);
  }
  return t;
}

/** Sharpen's gain for Amount: 16 over the kernel's sum, whose middle weight is a whole number by pieces, as in VEGAS. */
export function sharpenGain026(amount: number): number {
  const a = clamp01(amount);
  if (a <= 1e-5) return 0;
  const middle = a >= 0.25 ? 29 - Math.trunc(a * 16) : Math.trunc(a >= 0.125 ? 63 - a * 152 : a >= 0.063 ? 88.961538 - a * 269.230769 : 100.451613 - a * 451.612903);
  return 16 / (middle - 12);
}

/** Broadcast Colors' limits worked out once: a soft limit is a cubic knee between two values. */
export function broadcastNumbers(q: Params): number[] {
  const setup = q.setup !== false ? 7.5 : 0;
  const [black, white] = q.studio !== false ? [16, 235] : [0, 255];
  const k = (100 - setup) / (white - black);
  const ire = (c: number) => (c - black) * k + setup;
  const knee = (limit: number, room: number, smooth: number, inner: number, outer: number): [number, number] => {
    const up = room > limit;
    const d = Math.abs(room - limit);
    if (d <= 2 || smooth <= 0) return [limit, limit];
    const reach = Math.abs(limit - inner);
    const f = reach < d ? reach / d : 1;
    let near = up ? limit - f * d * smooth : limit + f * d * smooth;
    if (near === limit) return [limit, limit];
    near = up ? Math.max(near, inner) : Math.min(near, inner);
    const far = up ? Math.min(limit + d, outer) : Math.max(limit - d, outer);
    return [near, Math.abs(limit - near) <= Math.abs(far - near) / 3 ? near + (limit - near) * 3 : far];
  };
  const [ymin, ymax, cmax] = [num(q.lumaMin, -8), num(q.lumaMax, 110), num(q.chromaMax, 148)];
  const mid = (ymin + ymax) / 2;
  const chroma = cmax >= 1 ? knee(cmax, k * 2 * Math.sqrt(25999.20585), num(q.chromaSmooth), 1, 148) : [cmax, cmax];
  const composite = (smooth: number): [number, number] => {
    if (smooth <= 0) return [100, 100];
    const start = Math.max(1, 100 - smooth * 20);
    return [start, 100 - start <= (120 - start) / 3 ? (100 - start) * 3 + start : 120];
  };
  return [setup, black, k, ymin, ymax, ...knee(ymin, ire(0), num(q.lumaMinSmooth), mid, -8), ...knee(ymax, ire(255), num(q.lumaMaxSmooth), mid, 110), cmax, ...chroma, ...composite(num(q.compositeMinSmooth)), ...composite(num(q.compositeMaxSmooth)), num(q.compositeMin, -47), num(q.compositeMax, 148)];
}

/** Fill Light's light for each 8-bit brightness: a bump 0.3 high at the bias's tone, nothing at black and from 85 % up, in the light's color. */
function fillTable(q: Params): Float32Array {
  const [bias, hue, tint] = [num(q.bias), num(q.hue), num(q.tint)];
  return table(`fill:${bias}:${hue}:${tint}`, () => {
    const knee = bias * 0.0008 + 0.25;
    const t = tint * 0.001;
    const [s, c] = [Math.sin(rad(hue)), Math.cos(rad(hue))];
    const across = [(2 / 3) * c, -c / 3 + s / Math.sqrt(3), -c / 3 - s / Math.sqrt(3)];
    const lift = 0.299 - luma(across);
    const color = across.map((v) => 1 - t + (t * (v + lift)) / 0.299);
    const out: number[] = [];
    for (let i = 0; i < 256; i++) {
      const x = i / 255;
      const u = x < knee ? x / knee : (x - knee) / (0.85 - knee);
      const b = x < knee ? 0.3 * u * u * (3 - 2 * u) : x <= 0.85 ? 0.3 * (1 - u) ** 2 * (1 + 2 * u) : 0;
      out.push(...color.map((v) => clamp01(v * b)), 0);
    }
    return out;
  });
}

/** Film Grain's numbers for a frame: three tables of 64 × 64 normal numbers (red, green and blue of one row each). */
function grainTable(size: number, frame: number): Float32Array {
  const seed = (Math.trunc(size * 1000) + Math.round(frame)) | 0;
  return table(`grain:${seed}`, () => {
    const next = r250(seed);
    const out = new Float32Array(4096 * 4);
    for (let c = 0; c < 3; c++) for (let i = 0; i < 4096; i++) {
      let s = 0;
      let v = 0;
      do {
        const u = ((next() & 0xffff) / 65535) * 2 - 1;
        v = ((next() & 0xffff) / 65535) * 2 - 1;
        s = u * u + v * v;
      } while (s >= 1 || s === 0);
      out[i * 4 + c] = (Math.sqrt((Math.log(s) * -2) / s) * v + 5.28) / 10.56;
    }
    return out;
  });
}

/** Points Defocus reads for its iris, on the unit iris, each with its share of the light. */
const IRIS_POINTS = 256;
function irisTable(q: Params): Float32Array {
  const [shape, turn, curvature] = [index(IRISES, q.iris), num(q.orientation), num(q.curvature) / 100];
  return table(`iris:${shape}:${turn}:${curvature}`, () => {
    const sides = shape === 0 ? 0 : shape + 4;
    const apothem = sides ? Math.cos(Math.PI / sides) : 1;
    const d = 1 + (curvature >= 0 ? 0.25 : 0.4) * curvature;
    const rows: number[] = [];
    let sum = 0;
    // A sunflower's seeds cover a disc evenly; for a polygon each is moved in by how near its side is there.
    for (let i = 0; i < IRIS_POINTS; i++) {
      const r = Math.sqrt((i + 0.5) / IRIS_POINTS);
      const a = i * Math.PI * (3 - Math.sqrt(5));
      let reach = 1;
      let share = 1;
      if (sides) {
        // The first corner is a side's turn short of the top, turned by Orientation (up is −y here).
        const step = (2 * Math.PI) / sides;
        const b = mod(a + rad(turn) + Math.PI / 2, step) - step / 2;
        reach = apothem / Math.cos(b);
        share = reach * reach;
      }
      const t3 = r ** 3;
      const w = share * Math.trunc(clamp((d * (1 - t3) + t3) * 200, 0, 255));
      rows.push(Math.cos(a) * r * reach, Math.sin(a) * r * reach, w, 0);
      sum += w;
    }
    for (let i = 0; i < IRIS_POINTS; i++) rows[i * 4 + 2] /= sum;
    return rows;
  });
}

/** Film Effects' hairs and scratches in a frame: rows of kind (1 hair, 2 scratch), place and radius or width; then sweep or rows, gray and opacity. */
function filmMarks(type: number, amount: number, w: number, h: number, time: number): number[] {
  const out: number[] = [];
  const s = h / 480;
  const frame = Math.floor(time * 30 + 1e-6);
  const u = (k: number, n: number, f = frame) => hash3(k, n, f);
  if (type === 2) for (let k = 0, n = Math.round(amount * 4 * u(99, 0)); k < n; k++) out.push(1, u(k, 1) * w, u(k, 2) * h, (20 + 60 * u(k, 3)) * s, u(k, 4) * 2 * Math.PI, 0.5 + 1.5 * u(k, 5), 0.08, 0.85);
  if (type === 4) {
    // Scratches keep their places for a dozen frames, wavering a little from frame to frame.
    const span = Math.floor(frame / 12);
    for (let k = 0, n = Math.round(amount * 6); k < n; k++) {
      const top = u(k, 11, span) * h * 0.5;
      out.push(2, u(k, 10, span) * w + (2 * u(k, 14) - 1) * s, top, Math.max(1, s), top + h * (0.5 + 0.5 * u(k, 12, span)), 0, u(k, 13, span) < 0.6 ? 0.9 : 0.1, 0.35 + 0.35 * u(k, 15));
    }
  }
  return out;
}

const CURVE_ROWS = 512;
/** Color Grading's numbers and its tables: rows 0–511 the RL wheels and color curves per channel, 512–1023 all together, then two of HSL curves. */
function gradeNumbers(q: Params): { p: number[]; table: Float32Array } {
  const w = (id: string, rest: number) => { const v = vec(q[id], 4, rest); return v.slice(0, 4); };
  const [lift, gamma, gain, offset] = [w('lift', 0), w('gamma', 1), w('gain', 1), w('offset', 0)];
  const ranges = GRADE_RANGES.map(([id]) => w(id, 0));
  const [t1, t2] = [num(q.lowThreshold, 0.25), num(q.highThreshold, 0.5)];
  const key = JSON.stringify([ranges, t1, t2, GRADE_CURVES.map(([id]) => q[id]), HSL_CURVES.map(([id]) => q[id])]);
  const t = table(`grade:${key}`, () => {
    const n = CURVE_ROWS;
    const straight = Float32Array.from({ length: n }, (_, i) => i / (n - 1));
    const through = (a: Float32Array, v: number) => { const x = clamp01(v) * (n - 1); const i = Math.min(n - 2, Math.floor(x)); return a[i] + (a[i + 1] - a[i]) * (x - i); };
    const curve = (id: string): Float32Array => curveTable(curvePoints(Array.isArray(q[id]) ? (q[id] as number[]) : [0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0], 6), true, 0, 1, n);
    const range = (c: number): Float32Array => {
      const v = ranges.map((r) => r[c]);
      if (v.every((x) => x === 0)) return straight;
      const base = curveTable(curvePoints(rangeCurve(v[0], v[1], v[2], t1, t2), 6), true, 0, 1, n);
      // Offset moves the curve sideways.
      return v[3] === 0 ? base : Float32Array.from({ length: n }, (_, i) => through(base, (i + n * 0.9875 * v[3]) / (n - 1)));
    };
    const then = (a: Float32Array, b: Float32Array) => a.map((v) => through(b, v));
    const out = new Float32Array(n * 4 * 4);
    const put = (at: number, c: number, v: Float32Array) => { for (let i = 0; i < n; i++) out[(at + i) * 4 + c] = v[i]; };
    const together = range(3);
    ['curveR', 'curveG', 'curveB'].forEach((id, c) => put(0, c, then(then(range(c), together), curve(id))));
    put(0, 3, curve('curveY'));
    HSL_CURVES.forEach(([id], i) => put(i < 4 ? n : 2 * n, i % 4, curve(id)));
    return out;
  });
  const touched = HSL_CURVES.map(([id]) => ((q[id] as number[] | undefined)?.some((v, i) => i % 6 !== 0 && i % 6 !== 2 && i % 6 !== 4 && v !== (i % 6 === 1 ? 0.5 : 0)) ? 1 : 0));
  const balance = Math.abs(num(q.temperature)) > 1e-6 || Math.abs(num(q.tint)) > 1e-6 ? gradeBalance(num(q.temperature), num(q.tint)) : [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const span = num(q.inMax, 1) - num(q.inMin);
  const k = (num(q.outMax, 1) - num(q.outMin)) / (Math.abs(span) < 1e-6 ? 1e-6 : span);
  const power = (g: number) => 1 / gammaScale(Math.max(1e-6, g));
  const c = num(q.contrast);
  return {
    table: t,
    p: [...balance.flat(), num(q.outMin) - num(q.inMin) * k, k, ...[0, 1, 2].map((i) => lift[i] + lift[3]), ...gain.slice(0, 3), gain[3], ...[0, 1, 2].map((i) => offset[i] + offset[3]), ...[0, 1, 2, 3].map((i) => power(gamma[i])),
      num(q.saturation, 1), 2 ** num(q.exposure), num(q.brightness), c > 0 ? 1 / (1.000001 - c) - 1 : c, num(q.contrastCenter, 0.5), num(q.hue), num(q.sat, 1), num(q.val, 1),
      touched.reduce<number>((a, v, i) => a + v * 2 ** i, 0)],
  };
}

/** The numbers of Glint's and Rays' mask: mode, shape, the half sizes, corner, middle, turn, softness, strength, the wipe's reach; `aspect` the frame's. */
function maskNumbers(q: Params, w: number, h: number): number[] {
  const grow = pc(q.maskProgress ?? 50) * 2;
  const at = vec(q.maskPosition);
  const a = rad(num(q.maskAngle));
  const hx = pc(q.maskWidth ?? 50) * 0.5 * w * grow;
  const hy = pc(q.maskHeight ?? 50) * 0.5 * h * grow;
  return [['disabled', 'effect', 'source', 'show'].indexOf(String(q.maskMode ?? 'disabled')), index(EFFECT_MASKS, q.maskType), hx, hy, pc(q.maskCornerRadius) * Math.min(hx, hy), at[0] * w, at[1] * h, Math.cos(a), Math.sin(a),
    pc(q.maskSoftness) * 0.25 * h, pc(q.maskStrength ?? 100), (grow - 1) * (Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * h) * 0.5];
}

/** Bézier Masking's masks as paths in frame pixels. */
export function bezierMaskState(q: Params, w: number, h: number): MaskState {
  const paths: MaskPath[] = [];
  for (let n = 1; n <= BEZIER_MASKS; n++) {
    if (q[`enable${n}`] !== true) continue;
    const id = `m${n}`;
    const type = q[`type${n}`];
    const curve = (q[`curve${n}`] as number[] | undefined) ?? [];
    let path: MaskPath;
    if (type === 'oval') path = ellipsePath(id, -0.5, -0.5, 0.5, 0.5);
    else if (type === 'diamond') path = newPath(id, [[0, -0.5], [0.5, 0], [0, 0.5], [-0.5, 0]].map(([x, y], i) => anchor(`${i + 1}`, x, y)));
    else if (type === 'curve') {
      if (curve.length < 12) continue;
      path = newPath(id, Array.from({ length: curve.length / 6 }, (_, i) => anchor(`${i + 1}`, curve[6 * i], curve[6 * i + 1], 'split', curve[6 * i + 2], curve[6 * i + 3], curve[6 * i + 4], curve[6 * i + 5])));
    } else path = rectanglePath(id, -0.5, -0.5, 0.5, 0.5);
    const at = vec(q[`location${n}`]);
    path = transformPath(path, affineAbout(0, 0, num(q[`width${n}`], 0.5) * w, num(q[`height${n}`], 0.5) * h, num(q[`angle${n}`]), at[0] * w, at[1] * h));
    const featherAmount = Math.min(MAX_FEATHER, pc(q[`feather${n}`]));
    paths.push({ ...path, opacity: clamp01(num(q[`opacity${n}`], 1)), featherAmount, feather: featherAmount > 0 ? FEATHER_STYLES[index(FEATHER_STYLES, q[`featherStyle${n}`])][0] : 'none' });
  }
  return { paths, applyToFx: false, featherBase: Math.min(w, h) };
}

/** Timecode's text for seconds on the ruler, `fps` frames a second for the formats without a rate of their own. */
export function timecodeText(format: string, seconds: number, fps: number): string {
  const sign = seconds < 0 ? '-' : '';
  const s = Math.abs(seconds);
  const two = (v: number) => String(v).padStart(2, '0');
  const hms = (v: number) => `${two(Math.floor(v / 3600))}:${two(Math.floor(v / 60) % 60)}:${two(v % 60)}`;
  const whole = (v: number) => Math.floor(v + 1e-6);
  const smpte = (rate: Rate, dropFrame: boolean, count?: Rate) => {
    const f = whole((s * rate.num) / rate.den);
    const nominal = Math.round((count ?? rate).num / (count ?? rate).den);
    let n = f;
    if (dropFrame) { const ten = Math.floor(f / 17982); const rest = f % 17982; n = f + 18 * ten + (rest >= 2 ? 2 * Math.floor((rest - 2) / 1798) : 0); }
    return `${sign}${hms(Math.floor(n / nominal))}${dropFrame ? ';' : ':'}${two(n % nominal)}`;
  };
  switch (format) {
    case 'time': { const ms = Math.round(s * 1000); return `${sign}${hms(Math.floor(ms / 1000))}.${String(ms % 1000).padStart(3, '0')}`; }
    case 'seconds': return `${sign}${s.toFixed(3)}`;
    case 'time-frames': return `${sign}${hms(whole(s))}.${two(whole((s - whole(s)) * fps))}`;
    case 'frames': return `${sign}${(s * fps).toFixed(3)}`;
    case 'feet16': case 'feet35': { const per = format === 'feet16' ? 40 : 16; const f = whole(s * fps); return `${sign}${Math.floor(f / per)}+${two(f % per)}`; }
    case 'smpte-ivtc': return smpte({ num: 24000, den: 1001 }, false, { num: 24, den: 1 });
    case 'smpte-24': return smpte({ num: 24, den: 1 }, false);
    case 'smpte-25': return smpte({ num: 25, den: 1 }, false);
    case 'smpte-ndf': return smpte({ num: 30000, den: 1001 }, false, { num: 30, den: 1 });
    case 'smpte-30': return smpte({ num: 30, den: 1 }, false);
    default: return smpte({ num: 30000, den: 1001 }, true, { num: 30, den: 1 });
  }
}

/** Passes for the least or greatest value within `rx` and `ry` pixels: steps that double, so a wide reach takes few. `sign` −1 for the least. */
function extremes(first: number, start: number, rx: number, ry: number, round: boolean, sign: 1 | -1): Pass026[] {
  const out: Pass026[] = [];
  let cur = first;
  const add = (run: string, p: number[]) => { out.push({ run, from: [cur], p }); cur = start + out.length; };
  if (round && rx >= 1 && ry >= 1) {
    // Rings: what is within r grows by a ring of sixteen points at 1.2 r.
    let r = 1;
    add('ring', [1 / rx >= 1 ? rx : 1, Math.min(1, ry), sign, 0]);
    const reach = Math.max(rx, ry);
    while (r < reach) { const d = Math.min(reach - r, Math.max(1, 1.2 * r)); add('ring', [(d * rx) / reach, (d * ry) / reach, sign, 0]); r += d; }
    return out;
  }
  for (const [dx, dy, reach] of [[1, 0, Math.round(rx)], [0, 1, Math.round(ry)]] as [number, number, number][]) {
    for (let have = 0; have < reach;) { const step = Math.min(reach - have, 2 * have + 1); add('extreme', [dx * step, dy * step, sign]); have += step; }
  }
  return out;
}

/** An effect's passes on a w×h frame, or none when it changes nothing. The last pass's result is the effect's. */
export function plan026(kind: Kind026, q: Params, w: number, h: number): Pass026[] {
  const longer = Math.max(w, h);
  const time = num(q.time);
  const one = (run: string, p: number[] = [], t?: Float32Array): Pass026[] => [{ run, from: [0], p, ...(t ? { table: t } : {}) }];
  switch (kind) {
    case 'tv-simulator-3': {
      const z = 1 + 3 * num(q.detailZoom);
      const [grill, lines, lineSync, vertical, scan, glow, snow] = [num(q.apertureGrill), num(q.interlacing), num(q.lineSync, 1), num(q.verticalSync, 1), num(q.scanPhasing), num(q.phosphorescence), num(q.static)];
      if (!grill && !lines && lineSync === 1 && vertical === 1 && !scan && !glow && !snow) return [];
      const roll = mod(Math.floor((1 / Math.max(vertical, 0.001) - 1) * z * h * time + 1e-9), h);
      const band = 0.35 * h * z;
      const beat = Math.round(time * 6000);
      // How far a tear moves per line is counted as on the 1920 × 1080 frames it was measured on, so a small preview darkens as the full picture does.
      const steep = ((1920 / w) * h) / 1080;
      return one('tv', [roll, (1 - lineSync) * 0.3255 * w, 4.567 / (h * z), 6 * time, 0.75 * Math.max(grill, snow), ((12.82 / 1920) * w * z) / 4, (12.0172 / 1080) * h * z, snow, lines,
        mod(3 * scan * time, 1) * h * z + (h - z * h) / 2 - band / 2, scan > 0 ? band : 0, glow, glow > 0 ? -0.04 + 0.125 * hash3(beat, 7, 26) : 0, beat, steep]);
    }
    case 'levels-2': {
      const c = index(LEVELS_CHANNELS, q.channel);
      const span = num(q.inputEnd, 1) - num(q.inputStart);
      const p = [c, num(q.inputStart), Math.abs(span) < 1 / 255 ? 1 / 255 : span, num(q.outputStart), num(q.outputEnd, 1), ...levelsGamma(num(q.gamma, 1))];
      return p[1] === 0 && span === 1 && p[3] === 0 && p[4] === 1 && num(q.gamma, 1) === 1 ? [] : one('levels', p);
    }
    case 'color-corrector-2': {
      const shifts = WHEELS_026.flatMap(([id]) => { const m = clamp01(num(q[`${id}Magnitude`])); const a = rad(num(q[`${id}Angle`])); return [0.5 * m * m * Math.cos(a), 0.5 * m * m * Math.sin(a)]; });
      const rest = [num(q.saturation, 1), correctorPower(num(q.gamma, 1)), num(q.gain, 1), num(q.offset) / 255];
      return shifts.every((v) => v === 0) && rest[0] === 1 && num(q.gamma, 1) === 1 && rest[2] === 1 && rest[3] === 0 ? [] : one('corrector', [...shifts, ...rest]);
    }
    case 'color-corrector-secondary-2': { const p = secondaryNumbers(q); return p ? one('secondary', p) : []; }
    case 'chroma-keyer-2': {
      const k = vec(q.color, 4, 0).slice(0, 3);
      const [low, high] = [num(q.low), num(q.high, 1)];
      const p = [...k, ...hsl(k), low, high, Math.abs(high - low) >= 1e-6 ? 1 / (high - low) : 0, k[2] > k[1] && k[2] > k[0] ? 2 : k[1] > k[2] && k[1] > k[0] ? 1 : 0, q.showMask === true ? 1 : 0];
      const reach = clamp01(num(q.blur)) * longer * 0.25;
      const sigma = (reach + 1.5) / Math.sqrt(2 * Math.log(255));
      const out: Pass026[] = [{ run: 'key', from: [0], p }];
      if (sigma > 0.6) out.push(blur(1, sigma, sigma));
      out.push({ run: 'keyed', from: [0, out.length], p });
      return out;
    }
    case 'sharpen-2': { const g = sharpenGain026(num(q.amount)); return g ? one('sharpen', [g]) : []; }
    case 'newsprint-2': {
      const dot = num(q.dotSize);
      const cell = (longer * dot) / 20 + 3;
      const half = (h - h / cell) / 2;
      return [blur(0, cell * 0.28868, cell * 0.28868), { run: 'newsprint', from: [0, 1], p: [cell, index(NEWSPRINTS, q.type), dot < 0.15 ? 1 - dot / 0.15 : 0, -mod((w - w / cell) / 2, 1), -mod(half, 1), mod(~Math.trunc(half), 2)] }];
    }
    case 'film-effects-2': {
      const amount = q.particles === true ? clamp01(num(q.amount)) : 0;
      const type = amount > 0 ? index(PARTICLES, q.type) : -1;
      const frame = Math.floor(time * 30 + 1e-6);
      const s = h / 480;
      const u = (n: number) => hash3(n, 3, frame);
      const marks = filmMarks(type, amount, w, h, time);
      const shake = type === 3 ? [Math.round(amount * 2 * s * (2 * u(1) - 1)), Math.round(amount * 6 * s * (2 * u(2) - 1))] : [0, 0];
      return one('film', [num(q.grain), num(q.tint), ...vec(q.color, 4, 1).slice(0, 3), q.grayscale === true ? 1 : 0, frame, ...shake, type === 1 ? 1 + amount * 0.3 * (2 * u(0) - 1) : 1, marks.length / 8, type === 0 ? amount : 0, 62 * s, s], marks.length ? Float32Array.from(marks) : undefined);
    }
    case 'color-balance': {
      const k = [num(q.red), num(q.green), num(q.blue)];
      const mean = (k[0] + k[1] + k[2]) / 3;
      const p = q.preserve !== false ? k.map((v) => 1.5 * (v - mean)) : k;
      return p.every((v) => Math.abs(v) < 1e-9) ? [] : one('balance', [...p, index(TONES, q.type)]);
    }
    case 'white-balance': {
      const { m, o } = balanceAffine(num(q.temperature, 5999), num(q.tint, 10), num(q.amount), num(q.brightness, 1));
      const p = [...m.flat(), ...o];
      if (q.equalize !== true) return num(q.brightness, 1) === 1 && o.every((v) => Math.abs(v) < 1e-9) ? [] : one('affine', [...p, 0]);
      const out: Pass026[] = [{ run: 'affine', from: [0], p: [...p, 1] }];
      const reach = (sign: 1 | -1) => { out.push(...extremes(1, out.length, w, h, false, sign)); return out.length; };
      const lo = reach(-1);
      const hi = reach(1);
      out.push({ run: 'equalize', from: [1, lo, hi] });
      return out;
    }
    case 'saturation-adjust': {
      const p = [num(q.amount), num(q.center, 0.5), Math.max(1e-6, num(q.spread, 0.5) / 2), num(q.low), num(q.high)];
      return p[0] === 0 && p[3] === 0 && p[4] === 0 ? [] : one('saturation', p);
    }
    case 'lut-filter': {
      const l = lutOf(q.lut);
      const k = num(q.strength, 1);
      return l && k > 0 ? one('lut', [l.size, l.dims, q.interpolation === 'tetrahedral' ? 1 : 0, k, ...l.min, ...l.max], l.data) : [];
    }
    case 'lab-adjust': {
      const p = [num(q.lightness, 1), num(q.channelA) * 100, num(q.channelB) * 100, 1 - num(q.desaturate), q.invert === true ? 1 : 0];
      return p[0] === 1 && p[1] === 0 && p[2] === 0 && p[3] === 1 && !p[4] ? [] : one('lab', p);
    }
    case 'black-restore': return one('black', [num(q.threshold)]);
    case 'broadcast-colors': return one('broadcast', broadcastNumbers(q));
    case 'fill-light': {
      const k = num(q.strength) / 200;
      if (k <= 0.00005) return [];
      const reach = num(q.softness) * 0.002;
      const t = fillTable(q);
      const out: Pass026[] = [{ run: 'fill', from: [0], p: [], table: t }];
      if (reach > 0.0001) { const s = vegasSigma(reach * longer); out.push(blur(1, s, s)); }
      out.push({ run: 'filled', from: [0, out.length], p: [k] });
      return out;
    }
    case 'looks': { const i = index(LOOKS, q.look); return i > 0 && num(q.strength, 1) > 0 ? one('look', [i, num(q.strength, 1)]) : []; }
    case 'denoise': {
      const [y, c] = [num(q.luminance), num(q.chrominance)];
      const out: Pass026[] = y > 0 || c > 0 ? [{ run: 'denoise', from: [0], p: [y / 255, c / 255] }] : [];
      const g = sharpenGain026(num(q.amount));
      if (g) out.push({ run: 'sharpen', from: [out.length], p: [g] });
      return out;
    }
    case 'defocus': {
      const r = Math.trunc(longer * num(q.radius) * 0.01 * 0.95);
      const out: Pass026[] = [];
      if (q.reduceFlicker === true) out.push({ run: 'binomial', from: [0] });
      if (longer * num(q.radius) * 0.01 < 1.1) return out;
      const t = clamp(num(q.threshold, 95), 50, 100) / 100;
      out.push({ run: 'bloom', from: [out.length], p: [t, t < 254 / 255 ? (clamp(num(q.strength, 1), 1, 50) - t) / (1 - t) : 0] });
      // The gaps between the iris's readings are closed by a little blur first.
      const gap = (0.6 * r) / Math.sqrt(IRIS_POINTS / Math.PI);
      if (gap > 0.3) out.push(blur(out.length, gap, gap));
      out.push({ run: 'iris', from: [out.length], p: [r], table: irisTable(q) });
      return out;
    }
    case 'quick-blur': return num(q.blend) > 1e-6 ? one('box', [num(q.blend)]) : [];
    case 'median': {
      const [rx, ry, k] = [num(q.rangeX) * 0.05 * longer, num(q.rangeY) * 0.05 * longer, num(q.offset, 0.5)];
      if (k <= 0 || k >= 1) return extremes(0, 0, rx, ry, q.circular === true, k <= 0 ? -1 : 1);
      return Math.round(rx) < 1 && Math.round(ry) < 1 ? [] : one('rank', [Math.round(rx), Math.round(ry), k, q.circular === true ? 1 : 0]);
    }
    case 'min-max': return extremes(0, 0, num(q.rangeX) * 0.05 * longer, num(q.rangeY) * 0.05 * longer, q.circular === true, q.operation === 'minimum' ? -1 : 1);
    case 'offset-wrap': {
      const o = vec(q.offset, 2, 0);
      const c = num(q.count, 1);
      return o[0] === 0 && o[1] === 0 && c === 1 ? [] : one('wrap', [o[0], o[1], c, index(WRAPS, q.wrapX), index(WRAPS, q.wrapY)]);
    }
    case 'black-bar-fill': {
      const layer = (at: number[], scale: number) => [at[0] * w, at[1] * h, 1 / Math.max(1e-3, scale)];
      const out: Pass026[] = [{ run: 'layer', from: [0], p: layer(vec(q.backLocation), num(q.backScale, 1)) }];
      const b = num(q.blur) * longer;
      if (b > 0) { const s = vegasSigma(b); out.push(blur(out.length, s, s)); }
      const back = out.length;
      out.push({ run: 'layer', from: [0], p: layer(vec(q.location), num(q.scale, 1)) });
      const front = out.length;
      const s = 0.022 * w * num(q.shadow);
      if (s > 0.1) out.push(blur(out.length, s, s, 0));
      out.push({ run: 'bars', from: [back, front, out.length], p: [s > 0.1 ? 0.95 : 0] });
      return out;
    }
    case 'lens-correction': {
      const [k1, k2, k3, scale] = [num(q.k1), num(q.k2), num(q.k3), num(q.scale, 1)];
      const c = vec(q.center);
      const p = [c[0] * w, c[1] * h, 2 / Math.min(w, h), k1, k2, k3, 1 / scale, q.model === 'polynomial' ? 1 : 0];
      if (q.show === true) return one('lensgrid', [...p.slice(0, 6), scale, 0]);
      return k1 === 0 && k2 === 0 && k3 === 0 && scale === 1 ? [] : one('lens', p);
    }
    case 'scene-rotation': {
      // Turns about x, then y (its angle the other way, as VEGAS reads it), then z: (Rx · Ry) · Rz.
      const [a, b, c] = [rad(num(q.xAngle)), -rad(num(q.yAngle)), rad(num(q.zAngle))];
      const mul = (m: number[][], n: number[][]) => m.map((r) => [0, 1, 2].map((j) => r[0] * n[0][j] + r[1] * n[1][j] + r[2] * n[2][j]));
      const R = mul(mul([[1, 0, 0], [0, Math.cos(a), -Math.sin(a)], [0, Math.sin(a), Math.cos(a)]], [[Math.cos(b), 0, Math.sin(b)], [0, 1, 0], [-Math.sin(b), 0, Math.cos(b)]]), [[Math.cos(c), Math.sin(c), 0], [-Math.sin(c), Math.cos(c), 0], [0, 0, 1]]);
      return R.flat().every((v, i) => Math.abs(v - (i % 4 === 0 ? 1 : 0)) < 1e-12) ? [] : one('sphereTurn', [...R.flat(), q.stereo === 'top-bottom' ? 1 : q.stereo === 'side-by-side' ? 2 : 0]);
    }
    case 'stitching': {
      // After BananaV's reading of VEGAS's stitcher (stitching.rs): the field of view, how far along the
      // lenses' axis both see a direction, the vignetting, Center and Radius as parts, each lens's turn.
      const fov = rad(num(q.fov, 180));
      const rot = rad(num(q.rotation) / 100);
      const quarter: Record<string, number> = { '-90': -Math.PI / 2, '180': Math.PI, '90': Math.PI / 2 };
      const turn = (o: unknown) => { const a = rot + (quarter[String(o)] ?? 0); return [Math.cos(a), Math.sin(a)]; };
      const on = q.falloffUse !== false;
      return one('stitch', [fov, Math.abs(Math.sin((fov - Math.PI) / 2)), on ? num(q.falloffFactor, 20) / 100 : 0, on ? num(q.falloffRange, 40) / 100 : 0, num(q.center) / 100, num(q.narrowing, 100) / 100, ...turn(q.orientLeft), ...turn(q.orientRight)]);
    }
    case 'tiny-planet': { const a = rad(num(q.latitude)) - Math.PI / 2; return one('planet', [Math.sin(a), Math.cos(a), mod(rad(num(q.longitude)), 2 * Math.PI), num(q.z, 20) / (2 * w)]); }
    case 'add-noise': {
      const level = num(q.level);
      return level > 0 ? one('noise', [q.gaussian === true ? (2 / 3) * level * (1 - level / 4) : (2 / 3) * level, q.gaussian === true ? 1 : 0, q.monochromatic === false ? 1 : 0, q.animate === false ? 0 : 1 + Math.round(time * 6000)]) : [];
    }
    case 'film-grain': {
      if (num(q.amount) <= 0) return [];
      const size = Math.max(1, ((num(q.granularity) * 2 + 1) * h) / 240);
      return one('grain', [num(q.amount), num(q.chromaticity), size], grainTable(size, time * num(q.fps, 30)));
    }
    case 'glint': {
      const m = maskNumbers(q, w, h);
      if (m[0] === 3) return one('maskshow', m);
      const out: Pass026[] = q.reduceFlicker === true ? [{ run: 'binomial', from: [0] }] : [];
      out.push({ run: 'glints', from: [out.length], p: [pc(q.threshold), 1 + pc(q.boost) * 3, ...m] });
      const lights = out.length;
      const n = clamp(Math.round(num(q.streaks, 2)), 1, 8);
      let sum = -1;
      for (let k = 0; k < 2 * n; k++) {
        const a = rad(num(q.orientation)) + (k * Math.PI) / n;
        const [dx, dy] = [Math.cos(a), Math.sin(a)];
        const reach = Math.hypot(dx * pc(q.radiusX) * 0.25 * w, dy * pc(q.radiusY) * 0.25 * h);
        if (reach < 1) continue;
        // The light averaged over a step along the ray, then read at every step of it.
        const step = reach / GLINT_STEPS;
        out.push({ run: 'smear', from: [lights], p: [dx * step, dy * step] });
        out.push({ run: 'streak', from: sum < 0 ? [out.length] : [out.length, sum], p: [dx * step, dy * step, num(q.hue), num(q.hueSweep), pc(q.saturation), sum < 0 ? 0 : 1] });
        sum = out.length;
      }
      if (sum < 0) return [];
      out.push({ run: 'added', from: [0, sum], p: [q.effectOnly === true ? 0 : 1, 1, ...m] });
      return out;
    }
    case 'rays': {
      const m = maskNumbers(q, w, h);
      if (m[0] === 3) return one('maskshow', m);
      const out: Pass026[] = q.reduceFlicker === true ? [{ run: 'binomial', from: [0] }] : [];
      const at = vec(q.position);
      out.push({ run: 'raylights', from: [out.length], p: [pc(q.threshold), q.keyAlpha === true ? 1 : 0, ...m] });
      out.push({ run: 'rays', from: [out.length], p: [at[0] * w, at[1] * h, pc(q.amount), clamp(num(q.aspect, 1), 0.25, 4), 2 ** (num(q.boost) / 25), pc(q.peak ?? 100), pc(q.noise), num(q.hue), num(q.hueSweep), pc(q.saturation), 4 + Math.round(num(q.quality, 1) * 60)] });
      out.push({ run: 'added', from: [0, out.length], p: [q.effectOnly === true ? 0 : 1, 1, ...m] });
      return out;
    }
    case 'mask-generator': {
      const [lo, hi] = [num(q.lowIn), num(q.highIn, 1)];
      return one('maskof', [index(MASK_SOURCES, q.type), q.invert === true ? 1 : 0, lo, hi, num(q.lowOut), num(q.highOut, 1), hi - lo > 1e-7 ? 1 / (hi - lo) : 1]);
    }
    case 'layer-dimensionality': return layerPlan(q, w, h);
    case 'timecode': return [{ run: 'text', from: [0], p: [index(ACROSS, q.horizontal), index(DOWN, q.vertical), num(q.width, 1), num(q.height, 1)], text: timecodeText(String(q.format ?? ''), num(q.ruler, time), num(q.fps, 30)) }];
    case 'mesh-warp': {
      const [nx, ny] = [Math.round(num(q.gridX, 8)), Math.round(num(q.gridY, 8))];
      // Between two keys the grid may have changed and the mesh not yet: it is then put on the grid.
      const m = q.mesh ? fitMesh(q.mesh as number[], nx, ny) : undefined;
      if (q.enable === false || !m || m.length !== 2 * (nx + 1) * (ny + 1) || m.every((v, i) => Math.abs(v - meshAtRest(nx, ny)[i]) < 1e-7)) return [];
      return [{ run: 'mesh', from: [0], p: [nx, ny], table: Float32Array.from(m.flatMap((v, i) => (i % 2 ? [] : [v * w, m[i + 1] * h, 0, 0]))) }];
    }
    case 'bezier-masking': {
      const mask = bezierMaskState(q, w, h);
      // No mask in use (or its curve not drawn yet): the picture stays.
      if (!mask.paths.length) return [];
      return [{ run: 'coverage', from: [], mask }, { run: 'masked', from: [0, 1], p: [q.invert === true ? 1 : 0, clamp01(num(q.blend))] }];
    }
    case 'color-match': {
      const [sm, ss, tm, ts] = ['sourceMean', 'sourceSpread', 'targetMean', 'targetSpread'].map((id) => vec(q[id], 3, 0));
      const k = num(q.strength, 1);
      // Without both images, or with one of a single color, the picture stays.
      if (k <= 0 || [ss, ts].some((s) => s[1] < 1e-6 || s[2] < 1e-6)) return [];
      return one('match', [...tm, ...ss.map((s, i) => (ts[i] > 0 ? s / ts[i] : 1)), ...sm, q.matchBrightness === true ? 1 : 0, k]);
    }
    case 'flicker-control': {
      const p = [index(ALL_TONES, q.type), q.mask === true ? 1 : 0, 0];
      if (q.mode === 'addition') {
        p[2] = flickerLight(num(q.frequency, 55), num(q.sensitivity, 1), num(q.fps, 30), time);
        return one('flicker', p);
      }
      // The frames round this one come as pictures 1 to n (`flickerFrames`), each with its weight.
      const weights = (q.weights as number[] | undefined) ?? [];
      return weights.length > 1 ? [{ run: 'temporal', from: weights.map((_, i) => (i ? -i : 0)), p: [p[0], p[1], weights.length, 0, ...weights] }] : p[1] ? one('flicker', p) : [];
    }
    case 'swirl-2': case 'pinch-punch-2': case 'spherize-2': {
      const a = clamp(num(q.amount), -1, 1);
      const sx = clamp01(num(q.width, 1));
      const sy = q.proportional === false ? clamp01(num(q.height, 1)) : sx;
      if (Math.abs(a) < 1e-6 || (sx < 1e-6 && sy < 1e-6)) return [];
      const c = vec(q.center);
      // About a whole pixel, and a hair more than the size, as VEGAS lays the area out.
      return one('warp', [Math.trunc(c[0] * w) + 0.5, Math.trunc(c[1] * h) + 0.5, ((sx + 1e-4) * w) / 2, ((sy + 1e-4) * h) / 2, kind === 'swirl-2' ? 0 : kind === 'pinch-punch-2' ? 1 : 2, a]);
    }
    case 'wave-2': {
      const half = 3.141; // (VEGAS's π here)
      return one('wave', [(num(q.verticalWaves) * half) / h, 2 * Math.PI * num(q.verticalPhase), w * num(q.verticalAmplitude), (num(q.horizontalWaves) * half) / w, 2 * Math.PI * num(q.horizontalPhase), h * num(q.horizontalAmplitude)]);
    }
    case 'gradient-map-2': {
      if (num(q.blend) <= 0) return [];
      const stops = Object.keys(q).filter((k) => /^[pc]\d$/.test(k)).map((k) => q[k]);
      return [{ run: 'gradient', from: [0], p: [Math.max(2, Math.min(9, Math.round(num(q.count, 2)))), clamp01(num(q.blend))], table: table(`gradient ${q.count} ${JSON.stringify(stops)}`, () => gradientRows(q)) }];
    }
    case 'bump-map-2': {
      const at = vec(q.source, 3, 0);
      const aim = vec(q.destination, 2, 0);
      const type = q.light === 'spotlight' ? 1 : q.light === 'omni' ? 2 : 0;
      const d = [at[0] - (type === 1 ? aim[0] : 0), at[1] - (type === 1 ? aim[1] : 0), at[2]];
      const n = Math.hypot(...d);
      const cone = Math.cos((num(q.focus) * Math.PI) / 4);
      const lift = Math.max(w, h) * 0.0015625 * num(q.height) ** 2 * 0.0625 * 255 * (q.whiteIsHigh === false ? -1 : 1);
      return one('bump', [...(n <= 1e-7 ? [0, 0, 1] : d.map((v) => v / n)), lift, ...at.slice(0, 3), type, cone, Math.max(1e-5, 1 - cone), num(q.intensity), num(q.shininess), num(q.ambience),
        Math.max(0, ['red', 'green', 'blue', 'alpha'].indexOf(String(q.channel))), 2 / Math.max(w, h)]);
    }
    case 'cookie-cutter-2': {
      const c = vec(q.center);
      return one('cookie', [...cookieShape(String(q.shape)), q.method === 'cut' ? 1 : 0, Math.max(0, num(q.feather)), Math.max(0, num(q.border)), clamp(Math.round(num(q.repeatX, 1)), 1, 20), clamp(Math.round(num(q.repeatY, 1)), 1, 20),
        Math.max(0, num(q.size)), c[0], c[1], ...vec(q.color, 3, 1).slice(0, 3)]);
    }
    case 'border-2': {
      const width = (clamp01(num(q.size)) * w) / 2;
      if (width <= 0) return [];
      const color = vec(q.color, 4, 1).map(clamp01);
      // Each facet's light by the angle between its side and the light's.
      const shades = [0, 1, 2, 3].flatMap((i) => { const k = 1.05 + 0.7 * Math.cos(rad(90 * i - num(q.angle))); return color.slice(0, 3).map((v) => v * k); });
      return one('border', [q.type === 'blurred' ? 0 : q.type === 'beveled' ? 1 : 2, width, 0.446 * width, Math.min(width, w / 2), Math.min(width, h / 2), ...color, ...shades]);
    }
    case 'lens-flare-2': {
      const { count, rows } = flareRows(q, w, h);
      return num(q.blend, 1) > 0 ? [{ run: 'flare', from: [0], p: [count, clamp01(num(q.blend, 1))], table: table(`flare ${w} ${h} ${[q.lensType, q.lightPosition, q.lightColor, q.tint, q.intensity, q.size, q.perspective].join(' ')}`, () => rows) }] : [];
    }
    case 'unsharp-mask-2': {
      const reach = clamp01(num(q.radius)) * longer;
      if (!num(q.amount) || reach <= 1e-6 || num(q.threshold) >= 0.998) return [];
      return [blur(0, vegasSigma(reach), vegasSigma(reach)), { run: 'unsharp', from: [0, 1], p: [num(q.amount), num(q.threshold)] }];
    }
    case 'color-grading': {
      const g = gradeNumbers(q);
      const out = one('grade', g.p, g.table);
      const l = lutOf(q.lut);
      if (l && num(q.lutStrength, 1) > 0) out.push({ run: 'lut', from: [1], p: [l.size, l.dims, 1, num(q.lutStrength, 1), ...l.min, ...l.max], table: l.data });
      return out;
    }
    default: return [];
  }
}

const GLINT_STEPS = 24;

/** What Flicker Control's Addition adds at a time: a sine a tenth of Sensitivity deep, or at 1 Hz and below a light that comes and goes at random by the second. */
function flickerLight(frequency: number, sensitivity: number, fps: number, time: number): number {
  const frame = Math.floor(time * fps + 1e-6);
  if (frequency > 1) return Math.sin((frequency * 2 * Math.PI * frame) / fps) * sensitivity * 0.1;
  return hash3(Math.floor(frame / fps), 5, 61) < 0.5 ? 0 : sensitivity * (0.07 + 0.06 * hash3(frame, 9, 62));
}

/** Flicker Control's Reduction: which frames round this one are mixed (0 is this one, always first) and how much each counts. */
export function flickerFrames(window: number, sensitivity: number): { offset: number; weight: number }[] {
  const n = clamp(Math.round(window), 0, 8);
  const s = clamp01(sensitivity);
  const before = Math.floor(n / 2);
  const choose = (k: number) => { let c = 1; for (let i = 1; i <= k; i++) c = (c * (n - k + i)) / i; return c; };
  const even = 1 / (n + 1);
  const w = Array.from({ length: n + 1 }, (_, k) => {
    const b = n === 1 ? [0.666, 0.333][k] : choose(Math.min(k, n - k));
    if (s >= 0.5) { const d = even - 2 * b; return d * s + (even - d); }
    if (k === before) { const d = b - 2; return d * s + (b - d * 0.5); }
    return b * s + b * 0.5;
  });
  const sum = w.reduce((a, b) => a + b, 0);
  const out = w.map((v, k) => ({ offset: k - before, weight: v / sum }));
  return [out[before], ...out.filter((x) => x.offset !== 0)];
}

/** Layer Dimensionality: the alpha blurred for the shadow, the glows and the bevel, then everything put together. */
function layerPlan(q: Params, w: number, h: number): Pass026[] {
  const shadow = index(SHADOWS, q.shadow);
  const glow = index(GLOWS, q.glow);
  const light = vec(q.light, 3, 0);
  const rise = shadow === 2 ? 0 : num(q.foreground);
  const ground = shadow === 1 ? 0 : num(q.background);
  const embossed = rise !== 0 || ground !== 0;
  if (!shadow && !glow && !embossed && num(q.opacity, 1) === 1) return [];
  const out: Pass026[] = [];
  const of = (sigma: number): number => {
    if (sigma < 0.3) return 0;
    out.push(blur(0, sigma, sigma, 0));
    return out.length;
  };
  const height = num(q.shadowHeight);
  const sigma = shadow === 1 ? 0.023 * num(q.shadowBlur) : Math.hypot(0.0086 * num(q.shadowBlur), 0.0045 * height * light[2]);
  const cast = shadow ? of(sigma * w) : 0;
  const around = glow === 1 || glow === 3 || glow === 4 ? of((0.0006 + 0.031 * num(q.glowAmount)) * w) : 0;
  const inside = glow === 2 || glow === 4 ? of(0.046 * num(q.glowAmount) * w) : 0;
  const bevelSigma = (0.0012 + 0.01 * num(q.roundness)) * w;
  const bevel = embossed ? of(bevelSigma) : 0;
  const k = (shadow === 1 ? height : height / 10) / Math.max(1e-6, light[2]);
  const far = shadow && light[2] > 1e-6 ? [Math.round(-light[0] * w * k), Math.round(light[1] * h * k)] : [0, 0];
  const l = Math.hypot(light[0], light[1], light[2]);
  const dir = l < 1e-9 ? [0, 0, 1] : light.map((v) => v / l);
  out.push({
    run: 'dimension', from: [0, cast, around, inside, bevel],
    p: [shadow, ...far, clamp01(num(q.shadowOpacity, 1)), around ? 1 : 0, inside ? 1 : 0, ...vec(q.glowColor, 4, 1).slice(0, 3), rise, ground, num(q.intensity, 0.5), num(q.ambience, 0.1), num(q.shininess, 0.5), clamp01(num(q.opacity, 1)), ...dir, Math.max(1, bevelSigma) * 6],
  });
  return out;
}

// CPU reference. Each function is one output pixel of a pass; `shaders026.ts` has the same steps.

interface Ctx { in: Picture[]; p: number[]; t: Float32Array; w: number; h: number; img: Picture }
type Fn = (c: Ctx, x: number, y: number) => ArrayLike<number>;

const NONE: RGBA = [0, 0, 0, 0];
const straight = (c: ArrayLike<number>): RGBA => (c[3] > 1e-6 ? [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]] : [0, 0, 0, 0]);
const premul = (c: ArrayLike<number>, a: number): RGBA => [clamp01(c[0]) * a, clamp01(c[1]) * a, clamp01(c[2]) * a, a];
const own = (c: Ctx, x: number, y: number, k = 0): RGBA => { const i = (Math.floor(y) * c.w + Math.floor(x)) * 4; const p = c.in[k].px; return [p[i], p[i + 1], p[i + 2], p[i + 3]]; };
/** A straight color changed, its alpha kept; transparent pixels stay so. */
const each = (fn: (c: Ctx, s: RGBA) => ArrayLike<number>): Fn => (c, x, y) => { const s = straight(own(c, x, y)); return s[3] <= 0 ? NONE : premul(fn(c, s), s[3]); };
const hueOf = (deg: number): V3 => [0, 120, 240].map((k) => { const x = mod(deg - k + 180, 360) - 180; return clamp01(2 - Math.abs(x) / 60); }) as V3;
const tone = (type: number, i: number) => (type === 0 ? i * (2 - i) : type === 1 ? 4 * i * (1 - i) : type === 2 ? 1 - i * i : 1);

/** Classic 2D gradient noise: unit gradients by hash, eased by 3t² − 2t³. */
function gradientNoise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const [u, v] = [x - i, y - j];
  const g = (a: number, b: number) => { const t = 2 * Math.PI * hash3(i + a, j + b, 4567); return Math.cos(t) * (u - a) + Math.sin(t) * (v - b); };
  const s = (t: number) => t * t * (3 - 2 * t);
  const top = g(0, 0) + (g(1, 0) - g(0, 0)) * s(u);
  const low = g(0, 1) + (g(1, 1) - g(0, 1)) * s(u);
  return top + (low - top) * s(v);
}
/** How far TV Simulator's row y is torn sideways, in pixels. */
const tear = (p: number[], row: number) => { let s = 0; for (let k = 0; k < 5; k++) s += 0.5 ** k * gradientNoise(row * p[2] * 2 ** k, p[3] * 2 ** k); return s * p[1]; };
const LINE = [0.8, 1.2, 1.2, 1.2, 1.2, 0.8, 0.5, 0.2, 0.2, 0.5];
const BAND = [1, 1.7, 2.5, 1.7, 1];
const along = (t: readonly number[], x: number) => { const i = Math.floor(x); return t[mod(i, t.length)] + (t[mod(i + 1, t.length)] - t[mod(i, t.length)]) * (x - i); };

/** Glint's and Rays' mask at a place: 1 where the effect shows whole. `m` from `maskNumbers`. */
export function effectMaskAt(m: ArrayLike<number>, x: number, y: number): number {
  const [px, py] = [x - m[5], y - m[6]];
  const [rx, ry] = [m[7] * px + m[8] * py, m[7] * py - m[8] * px];
  let d: number;
  if (m[1] < 0.5) { const qx = Math.abs(rx) - (m[2] - m[4]); const qy = Math.abs(ry) - (m[3] - m[4]); d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - m[4]; } else if (m[1] < 1.5) d = Math.abs(ry) - m[3];
  else if (m[1] < 2.5) d = rx - m[11];
  else { const [hx, hy] = [Math.max(1e-3, m[2]), Math.max(1e-3, m[3])]; d = (Math.hypot(rx / hx, ry / hy) - 1) * Math.min(hx, hy); }
  const soft = Math.max(0.5, m[9]);
  return 1 - m[10] * (1 - clamp01((soft - d) / (2 * soft)));
}

const NLM_STEP = 2;
const NLM_SIDE = 3;

const RUN: Record<string, Fn> = {
  tv: (c, x, y) => {
    const { p, w, h, in: [img] } = c;
    const row = Math.floor(y);
    const col = Math.floor(x);
    const sy = mod(row + p[0], h);
    const at = (k: number) => { const i = (sy * w + mod(k, w)) * 4; return [img.px[i], img.px[i + 1], img.px[i + 2], img.px[i + 3]]; };
    let s = at(col);
    let dark = 1;
    if (p[1] > 0) {
      const a = tear(p, row);
      const b = tear(p, row - 1);
      const u = col - (a + ((b - a) * col) / w);
      const i = Math.floor(u);
      const [l, r] = [at(i), at(i + 1)];
      s = l.map((v, k) => v + (r[k] - v) * (u - i));
      dark = 1 - 0.18 * Math.max(0, Math.abs(b - a) * p[14] - 3.4);
    }
    const o = straight(s);
    let v = [o[0], o[1], o[2]].map((t) => t * Math.max(0, dark));
    if (p[4] > 0) {
      const q = mod(col / p[5], 4);
      const r = mod(row / p[6], 1);
      const down = Math.min(1, 5 * Math.min(r, 1 - r));
      let snow = 0;
      if (p[7] > 0) {
        const [gx, gy] = [col / p[5], (row / p[6]) * 2];
        const [i, j] = [Math.floor(gx), Math.floor(gy)];
        const n = (a: number, b: number) => 4 * hash3(i + a, j + b, p[13]) - 2;
        const top = n(0, 0) + (n(1, 0) - n(0, 0)) * (gx - i);
        snow = p[7] * (top + (n(0, 1) + (n(1, 1) - n(0, 1)) * (gx - i) - top) * (gy - j));
      }
      v = v.map((t, k) => { const g = 0.746 * down * Math.max(0, 1 - Math.abs(mod(q - (3 - k) + 2, 4) - 2)) + snow; return t * (1 - p[4]) + p[4] * (0.25 * g + 1.9921875 * t * g); });
    }
    let gain = p[8] * along(LINE, (row / (2 * p[6])) * 10) + 1 - p[8];
    if (p[10] > 0) { const k = ((row - p[9]) / p[10]) * 4; if (k >= 0 && k <= 4) { const i = Math.min(3, Math.floor(k)); gain *= BAND[i] + (BAND[i + 1] - BAND[i]) * (k - i); } }
    v = v.map((t, k) => clamp01(t * gain) ** (1 - p[11] * ([0.15, 0.5, 0.6][k] - p[12])));
    return premul(v, o[3]);
  },
  levels: (c, x, y) => {
    const { p } = c;
    const o = own(c, x, y);
    const f = (v: number) => clamp01(p[3] + (p[4] - p[3]) * levelsCurve(clamp01((v - p[1]) / p[2]), p.slice(5, 9)));
    const s = straight(o);
    if (p[0] === 4) return premul(s, f(o[3]));
    return s[3] <= 0 ? NONE : premul([0, 1, 2].map((i) => (p[0] === 0 || p[0] === i + 1 ? f(s[i]) : s[i])), s[3]);
  },
  corrector: each(({ p }, s) => {
    const [y, u, v] = yuv(s);
    const k = wheelWeights(y);
    return fromYuv(p[8] * correctorGamma(y, p[7]) + p[9], (u + k[0] * p[0] + k[1] * p[2] + k[2] * p[4]) * p[6], (v + k[0] * p[1] + k[1] * p[3] + k[2] * p[5]) * p[6]);
  }),
  secondary: (c, x, y) => {
    const s = straight(own(c, x, y));
    if (s[3] <= 0) return NONE;
    const r = secondaryColor(c.p, s);
    return premul(r, r[3]);
  },
  key: (c, x, y) => {
    const { p } = c;
    const s = straight(own(c, x, y));
    const [h, sa, l] = hsl(s);
    let dh = Math.abs(h - p[3]);
    if (dh > 0.5) dh = 1 - dh;
    const d = (Math.hypot(s[0] - p[0], s[1] - p[1], s[2] - p[2]) * Math.sqrt(3) + (2 * dh + Math.abs(sa - p[4]) + Math.abs(l - p[5])) / 3) / 2;
    const m = Math.min(s[3], d < p[6] ? 0 : d > p[7] - 1e-6 ? 1 : clamp01((d - p[6]) * p[8]));
    return [m, m, m, 1];
  },
  keyed: (c, x, y) => {
    const m = clamp01(own(c, x, y, 1)[0]);
    if (c.p[10] > 0) return [m, m, m, 1];
    const s = straight(own(c, x, y));
    if (c.p[9] === 2) s[2] = Math.min(s[2], s[1]); else if (c.p[9] === 1) s[1] = Math.min(s[1], s[0]);
    return premul(s, Math.min(m, s[3]));
  },
  sharpen: (c, x, y) => {
    const o = own(c, x, y);
    const m = binomial(c, x, y);
    return [0, 1, 2].map((i) => clamp(o[i] + c.p[0] * (o[i] - m[i]), 0, o[3])).concat(o[3]);
  },
  binomial: (c, x, y) => binomial(c, x, y),
  newsprint: (c, x, y) => {
    const { p } = c;
    const o = own(c, x, y);
    const cell = p[0];
    const paper = [1, 1, 1];
    const [ci, cj] = [Math.floor(x / cell - p[3]), Math.floor(y / cell - p[4])];
    for (let j = cj - 1; j <= cj + 2; j++) for (let i = ci - 2; i <= ci + 2; i++) {
      const gx = i + (mod(j + p[5], 2) > 0.5 ? 0.5 : 0) + p[3];
      const gy = j + p[4];
      const m = straight(sampleImage(c.in[1], gx * cell, gy * cell));
      const r = cell * 0.625 * (1 - luma(m));
      if (r <= 1 / 255) continue;
      const dot = (dx: number, dy: number, ink: ArrayLike<number>) => { const k = clamp01(r - Math.hypot(x - gx * cell - dx, y - gy * cell - dy) + 0.5) * Math.min(1, 2 * r); for (let n = 0; n < 3; n++) paper[n] -= (1 - ink[n]) * k; };
      if (p[1] === 1) dot(0, 0, [0, 0, 0]);
      else if (p[1] === 0) dot(0, 0, m);
      else { const s = r / 4; dot(-s, -s, [1, 1, m[2]]); dot(s, -s, [1, m[1], 1]); dot(0, s, [m[0], 1, 1]); }
    }
    const s = straight(o);
    const g = luma(s);
    return s[3] <= 0 ? NONE : premul([0, 1, 2].map((n) => clamp01(paper[n]) + ((p[1] === 1 ? g : s[n]) - clamp01(paper[n])) * p[2]), s[3]);
  },
  film: (c, x, y) => {
    const { p, t } = c;
    const [sx, sy] = [x - p[7], y - p[8]];
    const s = sx < 0 || sy < 0 || sx > c.w || sy > c.h ? [0, 0, 0, own(c, x, y)[3]] : straight(own(c, sx, sy));
    if (s[3] <= 0) return NONE;
    let v = [s[0], s[1], s[2]];
    if (p[5] > 0.5) { const g = (v[0] + v[1] + v[2]) / 3; v = [g, g, g]; }
    const n = (hash3(Math.floor(x), Math.floor(y), p[6]) - 0.5) * p[0];
    v = v.map((a, i) => { const b = a + n; return (b + (p[2 + i] - b) * p[1]) * p[9]; });
    const lay = (g: number, k: number) => { v = v.map((a) => a + (g - a) * k); };
    if (p[11] > 0) {
      const [ci, cj] = [Math.floor(x / p[12]), Math.floor(y / p[12])];
      for (let j = cj - 1; j <= cj + 1; j++) for (let i = ci - 1; i <= ci + 1; i++) {
        const u = (k: number) => hash3(i * 8 + k, j, p[6]);
        if (u(0) >= p[11]) continue;
        const r = (0.6 + 2.4 * u(3) ** 3) * p[13];
        lay(u(4) < 0.2 ? 0.9 : 0.15, clamp01(r + 0.5 - Math.hypot(x - (i + u(1)) * p[12], y - (j + u(2)) * p[12])) * (0.5 + 0.45 * u(5)));
      }
    }
    for (let k = 0; k < p[10]; k++) {
      const m = t.subarray(k * 8, k * 8 + 8);
      if (m[0] === 1) {
        const [dx, dy] = [x - m[1], y - m[2]];
        if (mod(Math.atan2(dy, dx) - m[4], 2 * Math.PI) <= m[5]) lay(m[6], clamp01(0.75 - Math.abs(Math.hypot(dx, dy) - m[3])) * m[7]);
      } else if (y >= m[2] && y <= m[4]) lay(m[6], clamp01(m[3] / 2 + 0.5 - Math.abs(x - m[1])) * m[7]);
    }
    return premul(v, s[3]);
  },
  balance: each(({ p }, s) => { const k = tone(p[3], clamp01((s[0] + s[1] + s[2]) / 3)); return [s[0] + p[0] * k, s[1] + p[1] * k, s[2] + p[2] * k]; }),
  affine: each(({ p }, s) => [0, 1, 2].map((i) => p[i * 3] * s[0] + p[i * 3 + 1] * s[1] + p[i * 3 + 2] * s[2] + p[9 + i])),
  extreme: (c, x, y) => { const s = c.p[2]; const r = [-1, 0, 1].map((k) => sampleImage(c.in[0], x + c.p[0] * k, y + c.p[1] * k)); return [0, 1, 2, 3].map((i) => s * Math.max(...r.map((v) => s * v[i]))); },
  ring: (c, x, y) => {
    const s = c.p[2];
    const o = [...own(c, x, y)].map((v) => v * s);
    for (let k = 0; k < 16; k++) { const a = (k * Math.PI) / 8; const v = sampleImage(c.in[0], x + c.p[0] * Math.cos(a), y + c.p[1] * Math.sin(a)); for (let i = 0; i < 4; i++) o[i] = Math.max(o[i], s * v[i]); }
    return o.map((v) => v * s);
  },
  equalize: (c, x, y) => {
    const s = straight(own(c, x, y));
    if (s[3] <= 0) return NONE;
    const [lo, hi] = [own(c, x, y, 1), own(c, x, y, 2)];
    const v = [0, 1, 2].map((i) => (hi[i] - lo[i] > 1e-6 ? clamp01((s[i] - lo[i]) / (hi[i] - lo[i])) : s[i]));
    return premul([Math.min(v[0], v[2]), Math.min(v[1], v[2]), v[2]], s[3]);
  },
  saturation: each(({ p }, s) => {
    const y = luma(s);
    const d = [s[0] - y, s[1] - y, s[2] - y];
    const at = Math.hypot(...d) / 0.927204;
    const t = clamp01(1 - Math.abs(at - p[1]) / p[2]);
    const k = t * t * (3 - 2 * t);
    const g = 1 + p[0] * k + (at < p[1] ? p[3] : p[4]) * (1 - k);
    return d.map((v) => y + g * v);
  }),
  lut: each(({ p, t }, s) => { const l = { title: '', dims: p[1] as 1 | 3, size: p[0], min: [p[4], p[5], p[6]] as V3, max: [p[7], p[8], p[9]] as V3, data: t }; const r = applyLut(l, s, p[2] > 0); return [0, 1, 2].map((i) => s[i] + (r[i] - s[i]) * p[3]); }),
  lab: each(({ p }, s) => { const [l, a, b] = lab(s); return fromLab((p[4] > 0 ? 100 - l : l) * p[0], (a + p[1]) * p[3], (b + p[2]) * p[3]); }),
  black: each(({ p }, s) => (Math.max(s[0], s[1], s[2]) > p[0] ? s : [0, 0, 0])),
  broadcast: each(({ p }, s) => broadcast(p, s)),
  fill: (c, x, y) => { const s = straight(own(c, x, y)); const i = Math.min(255, Math.floor(luma([0, 1, 2].map((k) => Math.floor(clamp01(s[k]) * 255 + 0.5))) + 0.5)) * 4; return [c.t[i], c.t[i + 1], c.t[i + 2], 1]; },
  filled: (c, x, y) => { const s = straight(own(c, x, y)); const l = own(c, x, y, 1); return premul([0, 1, 2].map((i) => s[i] + c.p[0] * l[i]), s[3]); },
  look: each(({ p }, s) => { const r = look(p[0], s); return [0, 1, 2].map((i) => s[i] + (clamp01(r[i]) - s[i]) * p[1]); }),
  denoise: (c, x, y) => {
    const o = own(c, x, y);
    const yu = (dx: number, dy: number) => yuv(sampleImage(c.in[0], x + dx, y + dy));
    const patch: V3[] = [];
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) patch.push(yu(i, j));
    const sum = [0, 0, 0];
    const total = [0, 0];
    for (let j = -NLM_SIDE; j <= NLM_SIDE; j++) for (let i = -NLM_SIDE; i <= NLM_SIDE; i++) {
      const [dx, dy] = [i * NLM_STEP, j * NLM_STEP];
      let d = 0;
      let e = 0;
      let mid: V3 = [0, 0, 0];
      for (let k = 0; k < 9; k++) {
        const v = yu(dx + (k % 3) - 1, dy + Math.floor(k / 3) - 1);
        if (k === 4) mid = v;
        d += Math.abs(v[0] - patch[k][0]) / 9;
        e += (Math.abs(v[1] - patch[k][1]) + Math.abs(v[2] - patch[k][2])) / 18;
      }
      const weigh = (a: number, g: number) => (g <= 0 ? (i === 0 && j === 0 ? 1 : 0) : Math.exp(-Math.max(a - 2 * g * g * 255, 0) / (g * g * 255)));
      const [a, b] = [weigh(d, c.p[0]), weigh(e, c.p[1])];
      sum[0] += a * mid[0];
      sum[1] += b * mid[1];
      sum[2] += b * mid[2];
      total[0] += a;
      total[1] += b;
    }
    return fromYuv(sum[0] / total[0], sum[1] / total[1], sum[2] / total[1]).map((v) => clamp(v, 0, o[3])).concat(o[3]);
  },
  bloom: (c, x, y) => { const o = own(c, x, y); return [0, 1, 2].map((i) => (o[i] > c.p[0] ? o[i] + (o[i] - c.p[0]) * c.p[1] : o[i])).concat(o[3]); },
  iris: (c, x, y) => {
    const a = [0, 0, 0, 0];
    for (let i = 0; i < c.t.length; i += 4) { const v = sampleImage(c.in[0], x + c.t[i] * c.p[0], y + c.t[i + 1] * c.p[0]); for (let k = 0; k < 4; k++) a[k] += v[k] * c.t[i + 2]; }
    const al = clamp01(a[3]);
    return [clamp(a[0], 0, al), clamp(a[1], 0, al), clamp(a[2], 0, al), al];
  },
  box: (c, x, y) => { const o = own(c, x, y); const a = [0, 0, 0, 0]; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const v = sampleImage(c.in[0], x + i, y + j); for (let k = 0; k < 4; k++) a[k] += v[k] / 9; } return o.map((v, k) => v + (a[k] - v) * c.p[0]); },
  rank: (c, x, y) => {
    // All pixels of areas up to 15 across; wider ones are read at 15 × 15 places spread over them.
    const { p } = c;
    const [nx, ny] = [Math.min(7, p[0]), Math.min(7, p[1])];
    const v: RGBA[] = [];
    for (let j = -ny; j <= ny; j++) for (let i = -nx; i <= nx; i++) {
      const [dx, dy] = [nx ? Math.round((i * p[0]) / nx) : 0, ny ? Math.round((j * p[1]) / ny) : 0];
      if (p[3] > 0 && (dx / (p[0] + 0.5)) ** 2 + (dy / (p[1] + 0.5)) ** 2 > 1) continue;
      if (x + dx < 0 || y + dy < 0 || x + dx > c.w || y + dy > c.h) continue;
      v.push(sampleImage(c.in[0], x + dx, y + dy));
    }
    const at = Math.min(v.length - 1, Math.floor((v.length - 1) * p[2] + 0.5));
    const r = [0, 1, 2, 3].map((k) => v.map((s) => s[k]).sort((a, b) => a - b)[at]);
    return [Math.min(r[0], r[3]), Math.min(r[1], r[3]), Math.min(r[2], r[3]), r[3]];
  },
  wrap: (c, x, y) => {
    const { p, w, h } = c;
    const at = (t: number, m: number) => (m === 0 ? mod(t, 1) : m === 1 ? 1 - Math.abs(mod(t, 2) - 1) : t);
    const u = at(0.5 + (x / w - 0.5) * p[2] - p[0], p[3]);
    const v = at(0.5 + (y / h - 0.5) * p[2] - p[1], p[4]);
    return u < 0 || v < 0 || u > 1 || v > 1 ? NONE : sampleImage(c.in[0], u * w, v * h);
  },
  layer: (c, x, y) => {
    // Shrunk pictures are read at up to 4 × 4 places a pixel.
    const { p, w, h } = c;
    const n = clamp(Math.ceil(p[2] - 1e-6), 1, 4);
    const a = [0, 0, 0, 0];
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const v = sampleOver(c.in[0], w / 2 + (x + (i + 0.5) / n - 0.5 - p[0]) * p[2], h / 2 + (y + (j + 0.5) / n - 0.5 - p[1]) * p[2], NONE); for (let k = 0; k < 4; k++) a[k] += v[k] / (n * n); }
    return a;
  },
  bars: (c, x, y) => { const b = own(c, x, y); const f = own(c, x, y, 1); const k = own(c, x, y, 2)[3] * c.p[0]; return f.map((v, i) => v + ((i < 3 ? b[i] * (1 - k) : k + b[3] * (1 - k))) * (1 - f[3])); },
  lens: (c, x, y) => { const s = lensAt(c.p, c.w, c.h, x, y); return sampleOver(c.in[0], s[0], s[1], NONE); },
  lensgrid: (c, x, y) => {
    const o = own(c, x, y);
    const s = lensAt(c.p, c.w, c.h, x, y);
    const line = (v: number, n: number) => { const t = (v * n) % 1; return Math.abs(t < 0.5 ? t : t - 1) / n; };
    const d = Math.min(line(s[0] / c.w, 15) * c.w, line(s[1] / c.h, 8) * c.h);
    const k = s[0] < -1 || s[1] < -1 || s[0] > c.w + 1 || s[1] > c.h + 1 ? 0 : clamp01(1.5 - d);
    return [o[0] + (1 - o[0]) * k, o[1] + (1 - o[1]) * k, o[2] * (1 - k), o[3] + (1 - o[3]) * k];
  },
  warp: (c, x, y) => {
    const { p } = c;
    const [u, v] = [(x - p[0]) / p[2], (y - p[1]) / p[3]];
    const r = Math.hypot(u, v);
    if (r >= 1) return own(c, x, y);
    if (p[4] < 0.5) {
      const t = 15 * p[5] * (1 - r) * (1 - r);
      const [sn, cs] = [Math.sin(t), Math.cos(t)];
      return sampleImage(c.in[0], p[0] + (cs * u + sn * v) * p[2], p[1] + (cs * v - sn * u) * p[3]);
    }
    const k = p[4] < 1.5 ? 1 - (Math.cos(Math.PI * r) + 1) * p[5] * 0.4 : 1 - Math.cos((r * Math.PI) / 2) * p[5] * 0.8;
    return sampleImage(c.in[0], p[0] + (x - p[0]) * k, p[1] + (y - p[1]) * k);
  },
  wave: ({ p, in: [img] }, x, y) => sampleImage(img, x + Math.sin((y - 0.5) * p[0] + p[1]) * p[2], y + Math.sin((x - 0.5) * p[3] + p[4]) * p[5]),
  gradient: (c, x, y) => {
    const { p } = c;
    const { t } = c;
    const o = own(c, x, y);
    const l = luma(o);
    let i = 0;
    while (i < p[0] && t[i * 4] <= l) i++;
    const at = 36 + i * 20;
    const span = t[at + 1] - t[at];
    const s = span > 0 ? (l - t[at]) / span : 0;
    const bez = (k: number) => { const [a, b, d, e] = [0, 1, 2, 3].map((j) => t[at + 4 * k + j]); const r = 1 - s; return r * r * r * a + 3 * r * r * s * b + 3 * r * s * s * d + s * s * s * e; };
    const a = clamp01(bez(1));
    const k = a * p[1];
    return [...[0, 1, 2].map((j) => o[j] * (1 - k) + clamp(bez(2 + j), 0, a) * k), Math.min(1, o[3] + k)];
  },
  bump: (c, x, y) => {
    const { p, w, h, in: [img] } = c;
    const at = (i: number, j: number) => sampleImage(img, x + i, y + j)[p[13]];
    let [gx, gy] = [0, 0];
    for (let k = -1; k <= 1; k++) { gx += at(-1, k) - at(1, k); gy += at(k, 1) - at(k, -1); }
    const len = Math.hypot(gx * p[3], gy * p[3], 1);
    const n = [(gx * p[3]) / len, (gy * p[3]) / len, 1 / len];
    let l = [p[0], p[1], p[2]];
    let reach = 1;
    if (p[7] > 0.5) {
      const v = [p[4] - (x - 0.5 - w / 2) * p[14], p[5] - (h / 2 - (y - 0.5)) * p[14], p[6]];
      const far = Math.max(1e-6, Math.hypot(...v));
      const beam = p[7] < 1.5 ? clamp01(((v[0] * p[0] + v[1] * p[1] + v[2] * p[2]) / far - p[8]) / p[9]) : 1;
      l = v.map((q) => q / far);
      reach = (2 / far) * (p[7] < 1.5 ? 2 * beam * beam : 1);
    }
    const d = n[0] * l[0] + n[1] * l[1] + n[2] * l[2];
    const shine = Math.max(0.01, 2 * n[2] * d - l[2]) ** (p[11] * 8 + 4);
    const k = Math.max(0, (shine * p[11] * 0.5 + d * (0.6 - p[11] * 0.2)) * p[10] * 8 * reach + 2 * p[12]);
    const o = own(c, x, y);
    return [Math.min(o[0] * k, o[3]), Math.min(o[1] * k, o[3]), Math.min(o[2] * k, o[3]), o[3]];
  },
  cookie: (c, x, y) => {
    const { p, w, h } = c;
    const [u, v] = [mod((x / w) * p[5], 1), mod((y / h) * p[6], 1)];
    // Each repeat is a small frame with its own diagonal: a circle stays round where the repeats across
    // and down differ (VEGAS's render of 4 × 3). From the shape's middle, up positive.
    const [cw, ch] = [w / p[5], h / p[6]];
    const d = cookieInside(p[0], p[1], (u - p[8]) * cw, (p[9] - v) * ch, p[7], cw, ch);
    const soft = Math.max((p[3] * cw) / 3, 1) / 2;
    const step = (e: number) => { const t = clamp01((e + soft) / (2 * soft)); return t * t * (3 - 2 * t); };
    const [shape, core] = [step(d), step(d - (p[4] * cw) / 2)];
    const o = own(c, x, y);
    const k = p[2] > 0 ? 1 - shape : core;
    return [0, 1, 2].map((i) => o[i] * k + p[10 + i] * (shape - core)).concat(o[3] * k + shape - core);
  },
  border: (c, x, y) => {
    const { p, w, h } = c;
    const o = own(c, x, y);
    if (p[0] < 0.5) {
      const axis = (t: number, len: number) => Math.max(0, phi((t - p[1]) / p[2]) - phi((t - (len - p[1])) / p[2]));
      const k = axis(x, w) * axis(y, h);
      return [0, 1, 2, 3].map((i) => o[i] * k);
    }
    if (p[0] < 1.5) {
      const d = [y / p[4], (w - x) / p[3], (h - y) / p[4], x / p[3]];
      const i = d.indexOf(Math.min(...d));
      return d[i] >= 1 ? o : [0, 1, 2].map((k) => Math.min(o[3], o[k] * p[9 + 3 * i + k])).concat(o[3]);
    }
    const axis = (t: number, len: number) => clamp01(Math.min(t + 0.5, len - p[1]) - Math.max(t - 0.5, p[1]));
    const k = axis(x, w) * axis(y, h);
    const rim = (1 - k) * p[8];
    return [0, 1, 2].map((i) => o[i] * k + p[5 + i] * rim).concat(o[3] * k + rim);
  },
  flare: (c, x, y) => {
    const { t } = c;
    const o = own(c, x, y);
    if (o[3] <= 1e-6) return NONE;
    const add = [0, 0, 0];
    for (let i = 0; i < c.p[0]; i++) {
      const at = 64 + i * 8;
      const [u, v] = [(t[at] - (x - 0.5)) / t[at + 2], (t[at + 1] - (y - 0.5)) / t[at + 3]];
      const k = flareShape(t, t[at + 4], u, v);
      for (let j = 0; j < 3; j++) add[j] += t[at + 5 + j] * k;
    }
    return [0, 1, 2].map((j) => Math.min(o[3], o[j] + add[j] * c.p[1] * o[3])).concat(o[3]);
  },
  unsharp: (c, x, y) => {
    const [o, d] = [own(c, x, y), own(c, x, y, 1)];
    const s = [0, 1, 2, 3].map((i) => { const v = o[i] + (o[i] - d[i]) * c.p[0]; return Math.abs(v - d[i]) <= c.p[1] ? o[i] : clamp01(v); });
    return [Math.min(s[0], s[3]), Math.min(s[1], s[3]), Math.min(s[2], s[3]), s[3]];
  },
  sphereTurn: (c, x, y) => {
    const { p, w, h } = c;
    // Each eye's half on its own in a stereoscopic frame.
    const [hw, hh] = p[9] === 2 ? [w / 2, h] : p[9] === 1 ? [w, h / 2] : [w, h];
    const [ox, oy] = [x >= hw ? hw : 0, y >= hh ? hh : 0];
    const lon = ((x - ox) / hw - 0.5) * 2 * Math.PI;
    const lat = (0.5 - (y - oy) / hh) * Math.PI;
    const d = [Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon)];
    const q = [0, 1, 2].map((i) => p[i * 3] * d[0] + p[i * 3 + 1] * d[1] + p[i * 3 + 2] * d[2]);
    const u = mod(Math.atan2(q[0], q[2]) / (2 * Math.PI) + 0.5, 1);
    const v = 0.5 - Math.asin(Math.max(-1, Math.min(1, q[1]))) / Math.PI;
    return sampleImage(c.in[0], ox + u * hw, oy + v * hh);
  },
  stitch: (c, x, y) => {
    const { p, w, h } = c;
    // The frame read: at most half as high as wide, its top rows. Columns span −180° to 180° and rows
    // 90° to −90° from the first pixel's middle to the last's, as VEGAS works them out.
    const used = Math.min(h, Math.floor(w / 2));
    const lon = ((2 * (x - 0.5)) / Math.max(1, w - 1) - 1) * Math.PI;
    const lat = (1 - (2 * (y - 0.5)) / Math.max(1, h - 1)) * (Math.PI / 2);
    const d = [Math.cos(lon) * Math.cos(lat), Math.sin(lat), Math.sin(lon) * Math.cos(lat)];
    // Straight across the lenses' axis (the seams at 180°, the poles) the back lens is read, in any precision.
    if (Math.abs(d[0]) < 1e-6) d[0] = 0;
    const project = (v: number[], front: boolean): [number, number, number] => {
      const rho = Math.hypot(v[2], v[1]);
      const r = (2 * Math.atan2(rho, v[0])) / p[0];
      const shift = r * p[4];
      const rr = (r - shift) * p[5];
      const [px, py] = rho > 0 ? [(v[2] / rho) * rr, (v[1] / rho) * rr] : [rr, 0];
      const [ca, sa] = front ? [p[8], p[9]] : [p[6], p[7]];
      const u = ca * px - sa * py;
      return [(front ? u + 1 + shift : u - 1 - shift) * 0.5, ca * py + sa * px, Math.abs(rr)];
    };
    const read = ([u, v, radius]: [number, number, number]): number[] => {
      const s = sampleImage(c.in[0], 0.5 + ((w - 1) * (clamp(u, -1, 1) + 1)) / 2, 0.5 + ((used - 1) * (1 - clamp(v, -1, 1))) / 2);
      let o = [s[0], s[1], s[2]];
      if (p[2] > 0 && p[3] !== 0 && 1 - p[3] <= radius) {
        const f = (radius - (1 - p[3])) / p[3];
        const e = 1 - f * p[2] * f;
        o = o.map((k) => (k > 0 ? Math.min(1, Math.pow(k, e)) : e === 0 ? 1 : 0));
      }
      return o;
    };
    const t = p[1];
    let o: number[];
    if (t <= Math.abs(d[0])) {
      const front = d[0] > -t;
      o = read(project(front ? d : [Math.abs(d[0]), d[1], -d[2]], front));
    } else {
      const a = read(project(d, true)), b = read(project([-d[0], d[1], -d[2]], false));
      const k = d[0] > 0 ? (Math.abs(d[0]) / t + 1) * 0.5 : d[0] < 0 ? (1 - Math.abs(d[0]) / t) * 0.5 : 0.5;
      // Mixed in Y′UV, as VEGAS mixes them.
      const ya = a[1] * 0.587 + a[0] * 0.299 + a[2] * 0.114, yb = b[1] * 0.587 + b[0] * 0.299 + b[2] * 0.114;
      const yy = yb * (1 - k) + ya * k;
      const vv = ((b[0] - yb) / 0.701) * 0.615 * (1 - k) + ((a[0] - ya) / 0.701) * 0.615 * k;
      const uu = ((b[2] - yb) / 0.886) * 0.436 * (1 - k) + ((a[2] - ya) / 0.886) * 0.436 * k;
      o = [clamp01(vv * 1.14 + yy), clamp01(yy - uu * 0.395 - vv * 0.581), clamp01(uu * 2.033 + yy)];
    }
    return [o[0], o[1], o[2], 1];
  },
  planet: (c, x, y) => {
    const { p, w, h } = c;
    const [dx, dy] = [x - w / 2, h / 2 - y];
    const r = Math.hypot(dx, dy);
    const t = r * p[3];
    const [sc, cc] = [(2 * t) / (1 + t * t), (1 - t * t) / (1 + t * t)];
    if (r <= 1e-6) return sampleImage(c.in[0], w / 2, h);
    const up = (sc * dy * p[1]) / r + cc * p[0];
    const east = (sc * dx) / r;
    const north = p[1] * cc - (p[0] * dy * sc) / r;
    const phi = Math.atan2(up, Math.hypot(east, north));
    const u = mod(Math.atan2(east, north) + p[2] + Math.PI, 2 * Math.PI) / (2 * Math.PI);
    return sampleImage(c.in[0], 0.5 + u * (w - 1), 0.5 + (0.5 - phi / Math.PI) * (h - 1));
  },
  noise: (c, x, y) => {
    const s = straight(own(c, x, y));
    if (s[3] <= 0) return NONE;
    const n = (k: number) => {
      const u = (i: number) => hash3(Math.floor(x), Math.floor(y) * 8 + k * 2 + i, c.p[3]);
      return c.p[1] > 0 ? Math.sqrt(-2 * Math.log(Math.max(1e-7, u(0)))) * Math.cos(2 * Math.PI * u(1)) : u(0) - 0.5;
    };
    // What goes past black or white comes back the other way, as in VEGAS.
    return premul([0, 1, 2].map((i) => { const v = mod(s[i] + c.p[0] * n(c.p[2] > 0 ? i : 0), 2); return v > 1 ? 2 - v : v; }), s[3]);
  },
  grain: (c, x, y) => {
    const { p, t } = c;
    const o = own(c, x, y);
    const [gx, gy] = [Math.floor(x) / p[2], Math.floor(y) / p[2]];
    const [i, j] = [Math.floor(gx), Math.floor(gy)];
    const at = (a: number, b: number, k: number) => t[(mod(j + b, 64) * 64 + mod(i + a, 64)) * 4 + k];
    const g = [0, 1, 2].map((k) => { const top = at(0, 0, k) + (at(1, 0, k) - at(0, 0, k)) * (gx - i); const low = at(0, 1, k) + (at(1, 1, k) - at(0, 1, k)) * (gx - i); return top + (low - top) * (gy - j); });
    return [0, 1, 2].map((k) => { const n = k ? g[0] + (g[k] - g[0]) * p[1] : g[0]; return clamp(o[k] + (n * 1.3 * o[k] - o[k]) * p[0], 0, o[3]); }).concat(o[3]);
  },
  glints: (c, x, y) => { const o = own(c, x, y); const t = clamp01((luma(straight(o)) - c.p[0]) / Math.max(1e-4, 1 - c.p[0])); const m = c.p[2] === 2 ? effectMaskAt(c.p.slice(2), x, y) : 1; const l = luma(o) * t * t * (3 - 2 * t) * c.p[1] * m; return [l, l, l, 1]; },
  smear: (c, x, y) => { let a = 0; for (let k = 0; k < 8; k++) a += sampleOver(c.in[0], x - c.p[0] * ((k + 0.5) / 8 - 0.5), y - c.p[1] * ((k + 0.5) / 8 - 0.5), NONE)[0] / 8; return [a, a, a, 1]; },
  streak: (c, x, y) => {
    const { p } = c;
    const out = p[5] > 0 ? [...own(c, x, y, 1)] : [0, 0, 0, 1];
    for (let k = 0; k < GLINT_STEPS; k++) {
      const t = (k + 0.5) / GLINT_STEPS;
      const l = sampleOver(c.in[0], x - p[0] * (k + 0.5), y - p[1] * (k + 0.5), NONE)[0] * ((3 * (1 - t) * (1 - t)) / GLINT_STEPS);
      const h = hueOf(p[2] + p[3] * t);
      const g = luma(h);
      for (let i = 0; i < 3; i++) out[i] += l * (1 + (h[i] - g) * p[4] * 1.5);
    }
    return out;
  },
  added: (c, x, y) => {
    const o = own(c, x, y);
    const l = own(c, x, y, 1);
    const m = c.p[2] === 1 ? effectMaskAt(c.p.slice(2), x, y) : 1;
    const add = [0, 1, 2].map((i) => Math.max(0, l[i]) * m * c.p[1]);
    const a = clamp01(o[3] * c.p[0] + Math.max(...add));
    return [0, 1, 2].map((i) => clamp(o[i] * c.p[0] + add[i], 0, a)).concat(a);
  },
  maskshow: (c, x, y) => { const m = effectMaskAt(c.p, x, y); return [m, m, m, 1]; },
  raylights: (c, x, y) => { const o = own(c, x, y); const l = c.p[1] > 0 ? o[3] : luma(straight(o)); const k = clamp01((l - c.p[0]) / Math.max(1e-4, 1 - c.p[0])) * (c.p[2] === 2 ? effectMaskAt(c.p.slice(2), x, y) : 1); return [o[0] * k, o[1] * k, o[2] * k, 1]; },
  rays: (c, x, y) => {
    const { p, w, h } = c;
    const [dx, dy] = [p[0] - x, p[1] - y];
    const a = Math.atan2(dy, dx);
    const far = p[2] * Math.min(1, Math.hypot(p[3] * Math.cos(a), Math.sin(a)) / Math.max(1, p[3]));
    const sum = [0, 0, 0];
    for (let k = 0; k < p[10]; k++) { const t = (far * k) / p[10]; const v = sampleImage(c.in[0], x + dx * t, y + dy * t); for (let i = 0; i < 3; i++) sum[i] += v[i]; }
    let strength = p[4] / p[10];
    if (p[6] > 0) { const t = (mod(a, 2 * Math.PI) / (2 * Math.PI)) * 128; const k = Math.floor(t); const r = (n: number) => hash3(mod(n, 128), 31361, 15445); strength *= 1 - p[6] * (r(k) + (r(k + 1) - r(k)) * (t - k)); }
    const hue = hueOf(p[7] + (p[8] * Math.hypot(dx, dy)) / Math.hypot(w, h));
    return [0, 1, 2].map((i) => Math.min(p[5], sum[i] * strength * (1 + (hue[i] - 1) * p[9]))).concat(1);
  },
  maskof: (c, x, y) => { const { p } = c; const o = own(c, x, y); let v = p[0] === 0 ? (o[0] + o[1] + o[2]) / 3 : p[0] === 4 ? o[3] : o[p[0] - 1]; if (p[1] > 0) v = 1 - v; v = (v <= p[2] ? 0 : v < p[3] ? (v - p[2]) * p[6] : 1) * (p[5] - p[4]) + p[4]; return [v, v, v, v]; },
  dimension: (c, x, y) => dimension(c, x, y),
  masked: (c, x, y) => { const o = own(c, x, y); let m = clamp01(own(c, x, y, 1)[0]); if (c.p[0] > 0) m = 1 - m; m += (1 - m) * c.p[1]; return o.map((v) => v * m); },
  match: each(({ p }, s) => { const v = lab(s); const m = (k: number) => p[3 + k] * (v[k] - p[k]) + p[6 + k]; const r = fromLab(p[9] > 0 ? m(0) : v[0], m(1), m(2)); return [0, 1, 2].map((i) => s[i] + (clamp01(r[i]) - s[i]) * p[10]); }),
  flicker: (c, x, y) => { const o = own(c, x, y); const d = tone(c.p[0], Math.max(o[0], o[1], o[2])) * c.p[2] * o[3]; return flickerOut(c, o, [0, 1, 2].map((i) => clamp(o[i] + d, 0, o[3]))); },
  temporal: (c, x, y) => {
    const { p } = c;
    const o = own(c, x, y);
    const sum = [0, 0, 0];
    let total = 0;
    for (let k = 0; k < p[2]; k++) { const v = k ? own(c, x, y, k) : o; const w = p[4 + k] * (k ? tone(p[0], clamp01(Math.max(v[0], v[1], v[2]))) : 1); total += w; for (let i = 0; i < 3; i++) sum[i] += w * v[i]; }
    return flickerOut(c, o, sum.map((v) => clamp(v / total, 0, o[3])));
  },
  grade: each(({ p, t }, s) => grade(p, t, s)),
};

/** The nine pixels round a place averaged 1 2 1 each way. */
function binomial(c: Ctx, x: number, y: number): RGBA {
  const a = [0, 0, 0, 0];
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const v = sampleImage(c.in[0], x + i, y + j); const k = ((2 - Math.abs(i)) * (2 - Math.abs(j))) / 16; for (let n = 0; n < 4; n++) a[n] += v[n] * k; }
  return a as RGBA;
}

const flickerOut = (c: Ctx, o: RGBA, v: number[]): number[] => {
  if (c.p[1] <= 0) return [...v, o[3]];
  const d = clamp01(5 * Math.max(...v.map((a, i) => Math.abs(a - o[i])))) * o[3];
  return [d, d, d, o[3]];
};

/** Where Lens Correction reads for a place, in pixels. */
function lensAt(p: number[], w: number, h: number, x: number, y: number): [number, number] {
  const [dx, dy] = [x - p[0], y - p[1]];
  if (p[7] > 0) { const [u, v] = [dx / w, dy / h]; const r = u * u + v * v; const f = ((r * p[5] + p[4]) * r + p[3]) * r + 1; return [p[0] + dx * f, p[1] + dy * f]; }
  const r = Math.hypot(dx, dy) * p[2];
  const f = (((r * p[3] + p[4]) * r + p[5]) * r + 1 - p[3] - p[4] - p[5]) * p[6];
  return [p[0] + dx * f, p[1] + dy * f];
}

/** The normal distribution, by Abramowitz and Stegun's 7.1.26. */
function phi(z: number): number {
  const x = Math.abs(z / Math.SQRT2);
  const t = 1 / (1 + 0.3275911 * x);
  const e = 1 - t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
  return 0.5 * (1 + (z < 0 ? -e : e));
}

/** How far (x, y), up positive from its middle, lies inside Cookie Cutter's shape, in pixels; below 0 outside. */
function cookieInside(shape: number, turns: number, x0: number, y0: number, size: number, w: number, h: number): number {
  const [x, y] = turns === 1 ? [-y0, x0] : turns === 2 ? [-x0, -y0] : turns === 3 ? [y0, -x0] : [x0, y0];
  const r = size * Math.hypot(w, h);
  const square = (r * Math.sqrt(Math.PI)) / 2;
  const box = (a: number, b: number) => { const [p, q] = [Math.abs(x) - a, Math.abs(y) - b]; return -(Math.hypot(Math.max(p, 0), Math.max(q, 0)) + Math.min(Math.max(p, q), 0)); };
  const oval = (a: number, b: number) => (1 - Math.hypot(x / Math.max(a, 1e-9), y / Math.max(b, 1e-9))) * Math.min(a, b);
  if (shape === 0) return r - Math.hypot(x, y);
  if (shape === 1) return oval((size * w * w) / h, size * w);
  if (shape === 2) return oval(size * w, (size * w * w) / h);
  if (shape === 3) return box(size * w, size * h);
  if (shape === 4) return (square * Math.SQRT2 - Math.abs(x) - Math.abs(y)) / Math.SQRT2;
  if (shape === 5) return box(square, square);
  const v = COOKIE_CORNERS[shape - 6].map(([a, b]) => [a * r, b * r]);
  let d = Infinity;
  let inside = false;
  for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
    const [ex, ey] = [v[j][0] - v[i][0], v[j][1] - v[i][1]];
    const [wx, wy] = [x - v[i][0], y - v[i][1]];
    const t = clamp01((wx * ex + wy * ey) / Math.max(1e-12, ex * ex + ey * ey));
    d = Math.min(d, (wx - ex * t) ** 2 + (wy - ey * t) ** 2);
    const side = [y >= v[i][1], y < v[j][1], ex * wy > ey * wx];
    if (side.every((b) => b) || side.every((b) => !b)) inside = !inside;
  }
  return inside ? Math.sqrt(d) : -Math.sqrt(d);
}

/** How strong a flare's element is at (u, v) of its box (−1 to 1); the star's rays are the table's first 64 numbers. */
function flareShape(t: ArrayLike<number>, shape: number, u: number, v: number): number {
  const d = Math.hypot(u, v);
  if (d >= 1) return 0;
  const hex = Math.max(Math.abs(u) * 0.8660254 + Math.abs(v) * 0.5, Math.abs(v));
  if (shape === 0) return 1 - clamp01((d - 0.8) / 0.2);
  if (shape === 1) return Math.max(0, 1 - Math.abs(d - 0.85) / 0.15);
  if (shape === 2) return (1 - d) * (1 - d);
  if (shape === 3) return hex >= 1 ? 0 : hex < 0.2 ? hex / 0.2 : (1 - hex) / 0.8;
  if (shape === 4) return (1 - Math.min(1, hex)) ** 2;
  const a = mod(Math.atan2(v, u) / (2 * Math.PI), 1) * 64;
  const k = Math.floor(a) % 64;
  const ray = t[k] + (t[(k + 1) % 64] - t[k]) * (a - Math.floor(a));
  const core = Math.min(1, d / 0.3);
  return Math.max(0, 1 - d / (1 - core + core * ray)) ** 3;
}

/** A cubic knee from `a` to `b` that lands on `limit`. */
function knee(a: number, b: number, limit: number, x: number): number {
  const d = a - b;
  if (d === 0) return limit;
  const e = a - limit;
  const t = x - b;
  return t * t * t * ((e - d / 2) / (d * d * d * -0.5)) + t * t * ((e - d / 3) / ((d * d) / 3)) + limit;
}
function broadcast(p: number[], s: ArrayLike<number>): number[] {
  const [R, G, B] = [s[0] * 255, s[1] * 255, s[2] * 255];
  const k = p[2];
  const ire = (luma([R, G, B]) - p[1]) * k + p[0];
  const y = ire < p[6] ? p[3] : ire < p[5] ? knee(p[5], p[6], p[3], ire) : ire < p[7] ? ire : ire < p[8] ? knee(p[7], p[8], p[4], ire) : p[4];
  let u = -0.147 * R - 0.289 * G + 0.436 * B;
  let v = 0.615 * R - 0.515 * G - 0.1 * B;
  const size = Math.hypot(u, v) * k;
  let f = 1;
  const pp = 2 * size;
  if (pp > p[10]) f = (pp >= p[11] ? p[9] : knee(p[10], p[11], p[9], pp)) / pp;
  const [up, down] = [p[17] - y, y - p[16]];
  const low = down < up;
  const room = Math.max(1e-6, low ? down : up);
  const [a, b] = low ? [p[12], p[13]] : [p[14], p[15]];
  const at = (100 * size * f) / room;
  if (at > a) f *= (at >= b ? 100 : knee(a, b, 100, at)) / at;
  if (y === ire && f === 1) return [s[0], s[1], s[2]];
  u = (u * f) / 255;
  v = (v * f) / 255;
  const n = ((y - p[0]) / k + p[1]) / 255;
  return [n + 1.14 * v, n - 0.394 * u - 0.581 * v, n + 2.032 * u];
}

/** BananaV's looks by number. */
function look(i: number, c: ArrayLike<number>): number[] {
  const l = luma(c);
  const sat = (v: number[], k: number) => v.map((x) => l + (x - l) * k);
  const curve = (v: number, k: number) => v + k * (v * v * (3 - 2 * v) - v);
  const a = [c[0], c[1], c[2]];
  switch (i) {
    case 1: return sat(a.map((v) => curve(v, 0.3)), 1.25);
    case 2: return sat(a.map((v) => curve(v, 0.7)), 0.4);
    case 3: return [curve(a[0], 0.5) * 1.05, a[1] * 1.1 + 0.03, a[2] * 0.75 + 0.12];
    case 4: return [a[0] * 1.12 + 0.03, a[1] * 1.03 + 0.01, a[2] * 0.85];
    case 5: return sat([a[0] * 0.8, a[1] * 0.92, a[2] * 1.15 + 0.04], 0.8);
    case 6: return sat(a.map((v) => 0.08 + v * 0.86), 0.75);
    case 7: return a.map((v) => curve(v, 1));
    case 8: { const g = curve(l, 0.8); return [g, g, g]; }
    case 9: { const g = (a[1] + a[2]) / 2; return [a[0], g * 0.95, g]; }
    default: return sat([a[0] * 1.1 + 0.02, a[1] * 0.9, a[2] * 1.15 + 0.02], 1.6);
  }
}

function dimension(c: Ctx, x: number, y: number): number[] {
  const { p } = c;
  const o = own(c, x, y);
  const px = [o[0], o[1], o[2]];
  const a = o[3];
  const at = (k: number, sx: number, sy: number) => sampleOver(c.in[k], sx, sy, NONE)[3];
  const shade = (rise: number): [number, number] => {
    const n = [-(at(4, x + 1, y) - at(4, x - 1, y)) * 0.5 * rise * p[18], (at(4, x, y + 1) - at(4, x, y - 1)) * 0.5 * rise * p[18], 1];
    const l = Math.hypot(...n);
    const lit = p[12] + (p[11] * (n[0] * p[15] + n[1] * p[16] + p[17])) / l;
    const flat = Math.max(0.05, p[12] + p[11] * p[17]);
    const hl = Math.hypot(p[15], p[16], p[17] + 1);
    const e = 4 + 60 * p[13];
    const spec = (nx: number, ny: number, nz: number) => Math.max(0, (nx * p[15] + ny * p[16] + nz * (p[17] + 1)) / hl) ** e;
    return [clamp(lit / flat, 0, 3), 0.25 * p[13] * Math.max(0, spec(n[0] / l, n[1] / l, 1 / l) - spec(0, 0, 1))];
  };
  let under = [0, 0, 0, 0];
  if (p[9] !== 0 && a > 0) { const [k, s] = shade(p[9]); for (let i = 0; i < 3; i++) px[i] = Math.max(0, px[i] * k + s * a); }
  if (p[10] !== 0 && a < 1) { const [k, s] = shade(-p[10]); const dark = clamp01(1 - k) * 0.35 * (1 - a); const light = Math.min(1, (Math.max(0, k - 1) + s) * 0.35) * (1 - a); under = [light, light, light, light + dark * (1 - light)]; }
  const cast = p[0] > 0 ? at(1, x - p[1], y - p[2]) : 0;
  if (p[0] === 2) { const k = clamp01((1 - cast) * p[3]); for (let i = 0; i < 3; i++) px[i] *= 1 - k; }
  if (p[5] > 0) { const k = clamp01(1 - at(3, x, y)); for (let i = 0; i < 3; i++) px[i] += (p[6 + i] * a - px[i]) * k; }
  if (p[0] === 1) { const k = cast * p[3]; under = [under[0] * (1 - k), under[1] * (1 - k), under[2] * (1 - k), k + under[3] * (1 - k)]; }
  if (p[4] > 0) { const k = Math.min(1, at(2, x, y)); under = under.map((v, i) => (i < 3 ? p[6 + i] : 1) * k + v * (1 - k)); }
  const f = [...px, a].map((v) => v * p[14]);
  const r = f.map((v, i) => v + under[i] * (1 - f[3]));
  return [clamp(r[0], 0, r[3]), clamp(r[1], 0, r[3]), clamp(r[2], 0, r[3]), r[3]];
}

/** Color Grading's steps on a straight color: HSL curves, white balance, levels, the wheels' and curves' tables, lift, gain, offset and gamma, then the adjustments. */
function grade(p: number[], t: Float32Array, s: ArrayLike<number>): number[] {
  const n = CURVE_ROWS;
  const look1 = (at: number, c: number, v: number) => { const x = clamp01(v) * (n - 1); const i = Math.min(n - 2, Math.floor(x)); const a = t[(at + i) * 4 + c]; return a + (t[(at + i + 1) * 4 + c] - a) * (x - i); };
  let c = [s[0], s[1], s[2]];
  const hold = () => { c = c.map(clamp01); };
  const on = (i: number) => Math.floor(p[33] / 2 ** i) % 2 > 0.5;
  const WHITE_L = 95.580666;
  if (on(0)) { const [h, a, b] = hsl(c); c = fromHsl(h - (look1(n, 0, h) - 0.5), a, b); hold(); }
  for (let i = 1; i < 6; i++) {
    if (!on(i)) continue;
    const [h, a, b] = hsl(c);
    const v = look1(i < 4 ? n : 2 * n, i % 4, i < 3 ? h : i < 5 ? a : lab(c)[0] / WHITE_L);
    if (i === 2) {
      const l = lab(c);
      let weight = l[0] > 30 ? (l[0] > 60 ? -l[0] / 35.6 + 2.68 : l[0] / 30 - 1) : 0;
      const chroma = (b <= 0.5 ? Math.min(a, 2 * b) : Math.min(a, 2 - 2 * b)) - 1;
      weight *= 1.75 / (1 + 18 * chroma * chroma);
      c = fromLab(clamp(l[0] * (1 - (1 - (2.25 * v - 0.125)) * weight), 0, WHITE_L), l[1], l[2]);
    } else if (i === 4) { const l = lab(c); c = fromLab(clamp(l[0] * 2 * v, 0, WHITE_L), l[1], l[2]); } else c = fromHsl(h, clamp01(a * 2 * v), b);
    hold();
  }
  if (p[0] !== 1 || p[4] !== 1 || p[8] !== 1) { const l = c.map((v) => Math.max(0, v) ** 2.4); c = [0, 1, 2].map((i) => Math.max(0, p[i * 3] * l[0] + p[i * 3 + 1] * l[1] + p[i * 3 + 2] * l[2]) ** (1 / 2.4)); }
  c = c.map((v) => p[9] + v * p[10]);
  c = c.map((v, i) => look1(0, 3, look1(0, i, v)));
  hold();
  c = c.map((v, i) => p[11 + i] + v * (1 - p[11 + i]));
  const power = (v: number, e: number) => (v > 0 ? v ** e : v);
  c = c.map((v, i) => power(v * p[14 + i] + p[18 + i], p[21 + i])).map((v) => power(v * p[17], p[24]));
  hold();
  const y = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  c = c.map((v) => { const b = (y + p[25] * (v - y)) * p[26] + p[27]; return b + p[28] * (b - p[29]); });
  if (p[30] !== 0 || p[31] !== 1 || p[32] !== 1) { hold(); const [h, a, b] = hsl(c); c = fromHsl(h + p[30], clamp01(a * p[31]), clamp01(b * p[32])); }
  hold();
  return c;
}

/** Mesh Warp on the CPU: each cell as two triangles along its shorter diagonal, the picture drawn where they go. */
function meshPicture(img: Picture, pass: Pass026, w: number, h: number): Picture {
  const px = new Float64Array(w * h * 4);
  for (const [a, b, c] of meshTriangles(pass)) {
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1]);
    if (Math.abs(area) < 1e-9) continue;
    const [x0, x1, y0, y1] = [Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), Math.min(w, Math.ceil(Math.max(a[0], b[0], c[0]))), Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), Math.min(h, Math.ceil(Math.max(a[1], b[1], c[1])))];
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const u = ((x + 0.5 - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (y + 0.5 - a[1])) / area;
      const v = ((b[0] - a[0]) * (y + 0.5 - a[1]) - (x + 0.5 - a[0]) * (b[1] - a[1])) / area;
      if (u < 0 || v < 0 || u + v > 1) continue;
      px.set(sampleImage(img, (a[2] + u * (b[2] - a[2]) + v * (c[2] - a[2])) * w, (a[3] + u * (b[3] - a[3]) + v * (c[3] - a[3])) * h), (y * w + x) * 4);
    }
  }
  return { w, h, px };
}

/** Mesh Warp's triangles: corners as [x, y in frame pixels, u, v in the picture]. */
export function meshTriangles(pass: Pass026): number[][][] {
  const [nx, ny] = pass.p!;
  const t = pass.table!;
  const at = (i: number, j: number) => { const k = (j * (nx + 1) + i) * 4; return [t[k], t[k + 1], i / nx, j / ny]; };
  const out: number[][][] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const [a, b, c, d] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
    if (Math.hypot(a[0] - d[0], a[1] - d[1]) <= Math.hypot(b[0] - c[0], b[1] - c[1])) out.push([a, b, d], [a, d, c]);
    else out.push([a, b, c], [b, d, c]);
  }
  return out;
}

/** A whole picture through one of these effects (premultiplied in and out): the CPU reference. `frames` are the pictures round this one Flicker Control mixes. */
export function apply026(img: Picture, kind: Kind026, q: Params, frames: readonly Picture[] = []): Picture {
  const { w, h } = img;
  const plan = plan026(kind, q, w, h);
  const done: Picture[] = [img];
  for (const pass of plan) {
    const inputs = pass.from.map((k) => (k < 0 ? frames[-k - 1] : done[k]));
    const p = pass.p ?? [];
    if (pass.run === 'blur') { const edge = inputs[0]; done.push(p[2] ? blurPass(blurPass(edge, [1, 0], p[0]), [0, 1], p[1]) : openBlur(edge, p[0], p[1])); continue; }
    if (pass.run === 'mesh') { done.push(meshPicture(inputs[0], pass, w, h)); continue; }
    if (pass.run === 'coverage') { const m = maskCoverage(pass.mask!, [w, h], w, h); const px = new Float64Array(w * h * 4); for (let i = 0; i < w * h; i++) px.fill(m.data[i], i * 4, i * 4 + 4); done.push({ w, h, px }); continue; }
    if (pass.run === 'text') { done.push(inputs[0]); continue; } // Letters are drawn by the browser (`render/text.ts`).
    const fn = RUN[pass.run];
    if (!fn) throw new Error(`No CPU reference for ${pass.run}`);
    const ctx: Ctx = { in: inputs, p, t: pass.table ?? new Float32Array(0), w, h, img };
    const px = new Float64Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(fn(ctx, x + 0.5, y + 0.5), (y * w + x) * 4);
    done.push({ w, h, px });
  }
  return done[done.length - 1];
}

/** A blur with nothing beyond the picture's edges: the picture on a wider, empty one. */
function openBlur(img: Picture, sx: number, sy: number): Picture {
  const m = Math.ceil(3.5 * Math.max(sx, sy)) + 1;
  const [w, h] = [img.w + 2 * m, img.h + 2 * m];
  const px = new Float64Array(w * h * 4);
  for (let y = 0; y < img.h; y++) px.set(img.px.subarray(y * img.w * 4, (y + 1) * img.w * 4), ((y + m) * w + m) * 4);
  const b = blurPass(blurPass({ w, h, px }, [1, 0], sx), [0, 1], sy);
  const out = new Float64Array(img.w * img.h * 4);
  for (let y = 0; y < img.h; y++) out.set(b.px.subarray(((y + m) * w + m) * 4, ((y + m) * w + m + img.w) * 4), y * img.w * 4);
  return { w: img.w, h: img.h, px: out };
}

/** The runs that have a body in `shaders026.ts` (the renderer does the others itself). */
export const RUNS_026 = Object.keys(RUN);
