/**
 * 0.2.5's video effects: the values the GPU receives (`pack025`) and the CPU reference the FX25
 * shader (`render/shaders025.ts`) mirrors, checked against it in `tests/browser/effects.html`.
 * Definitions and what they rest on are in `effects025Info.ts`.
 *
 * Pictures are premultiplied RGBA in 0..1; positions are frame pixels from the top left (pixel
 * centres at +0.5). `s` is render pixels per frame pixel (1 here: the reference works at the
 * frame's size); the shader gets the same numbers and its own scale.
 */

import { TICKS_PER_SECOND } from './time.ts';
import type { Params } from './params.ts';
import { blurPass, blurSigma, hslToRgb, sampleImage, type Picture, type RGB, type RGBA } from './effects.ts';
import { hash3 } from './effects024.ts';
import { CHANNEL_NAMES, DEFORM_IDS, KINDS_025, LEVEL_CHANNELS, NEWSPRINT_TYPES, RADIAL_TYPES, SOFT_EXTERIORS, WHEELS, pipQuad, type Kind025 } from './effects025Info.ts';

export { INFO_025, KINDS_025, isKind025, type Kind025 } from './effects025Info.ts';

export interface Packed025 { kind: number; p: number[]; c: number[]; time: number }
/** Numbers and colors a pass receives. */
export const P25 = 32;
export const C25 = 4;

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vec = (v: unknown): number[] => (Array.isArray(v) ? v.map((x) => num(x)) : [0.5, 0.5]);
const col = (v: unknown): number[] => { const a = vec(v); return [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 1]; };
const index = (list: readonly (readonly [string, ...unknown[]])[], v: unknown) => Math.max(0, list.findIndex(([x]) => x === v));
const rad = (d: number) => (d * Math.PI) / 180;

/** The straight line Brightness and Contrast sends each channel through: [slope, offset]. */
export function contrastLine(brightness: number, contrast: number, center: number): [number, number] {
  const k = contrast <= 0 ? 1 + contrast : 1 / Math.max(1e-4, 1 - contrast);
  return [k, center + (brightness - center) * k];
}

/** Sharpen's strength for Amount: what a pixel's difference from its neighbours' average is multiplied by. */
export const sharpenGain = (a: number) => 8 * a * a;

/** Newsprint's cell in frame pixels for VEGAS's Dot size (the control's unit, after BananaV's notes). */
export const newsprintCell = (dotSize: number, w: number, h: number) => (Math.max(w, h) * dotSize) / 20 + 3;

/** The σ of a Gaussian that has fallen to 1/255 at `reach`. */
export const reachSigma = (reach: number) => Math.max(0, reach) / Math.sqrt(2 * Math.log(255));

/** Starburst's streaks for settings on a w×h frame: each [dx, dy (frame px per step), reach px, weight]. */
export function starRays(q: Params, w: number, h: number): { dx: number; dy: number; reach: number; weight: number }[] {
  const R = (num(q.radius) / 100) * Math.max(w, h);
  if (R < 1) return [];
  const n = Math.max(2, Math.min(6, Math.round(num(q.points, 4))));
  const aspect = num(q.aspect, 1);
  const out: { dx: number; dy: number; reach: number; weight: number }[] = [];
  const ray = (deg: number, reach: number, weight: number) => {
    const x = Math.cos(rad(deg)) * aspect;
    const y = Math.sin(rad(deg));
    const l = Math.hypot(x, y);
    out.push({ dx: x / l, dy: y / l, reach: reach * l, weight });
  };
  for (let i = 0; i < n; i++) ray(num(q.orientation) + (360 * i) / n, R, 1);
  const burst = num(q.centerBurst) / 100;
  if (burst > 0) for (let i = 0; i < 8; i++) ray(num(q.orientation) + 22.5 + 45 * i, (R / 5) * (0.55 + 0.45 * hash3(i, 5, 25)), burst * 0.25);
  return out;
}

/** A streak's passes: four taps each, a step apart that grows fourfold, so three passes reach 63 pixels and four 255. */
export function streakPasses(reach: number): number[] {
  const steps: number[] = [];
  for (let step = 1, covered = 0; covered < reach && steps.length < 6; step *= 4) { steps.push(step); covered += 3 * step; }
  return steps;
}
/** How much of a streak is left per pixel: a thirtieth at its reach. */
export const streakDecay = (reach: number) => Math.exp(-Math.log(30) / Math.max(1, reach));
/** A pass's four weights together (each pass divides by it, so no target holds more than the picture did). */
export const streakSum = (reach: number, step: number) => { const d = streakDecay(reach) ** step; return 1 + d + d * d + d * d * d; };
/** What a whole streak is multiplied by: a light as long as the reach comes out at about itself, times `brilliance`. */
export const streakGain = (reach: number, weight: number, brilliance: number) => (streakPasses(reach).reduce((a, st) => a * streakSum(reach, st), 1) * weight * brilliance * Math.log(30)) / Math.max(1, reach);

/** An effect's packed values for a w×h frame. */
export function pack025(kind: Kind025, q: Params, w: number, h: number): Packed025 {
  const p: number[] = new Array(P25).fill(0);
  const c: number[] = new Array(C25 * 4).fill(0);
  const setC = (i: number, v: number[]) => { for (let j = 0; j < 4; j++) c[i * 4 + j] = v[j]; };
  const longer = Math.max(w, h);
  switch (kind) {
    case 'deform-2': {
      const a = num(q.amount);
      const [shH, shV, sT, sB, sL, sR, cT, cB, cL, cR] = DEFORM_IDS.map((id) => num(q[id]));
      const hw = w / 2;
      const hh = h / 2;
      p[0] = a;
      // Two equal squeezes facing each other only scale the picture: VEGAS then reads one point per pixel (measured).
      p[1] = shH === 0 && shV === 0 && cT === 0 && cB === 0 && cL === 0 && cR === 0 && sT === sB && sL === sR ? 1 : 0;
      p[2] = h > 1 ? (w * shH * a) / (h - 1) : 0;
      p[3] = w > 1 ? (h * shV * a) / (w - 1) : 0;
      p[4] = (1 - a * sT) * hw;
      p[5] = (1 - a * sB) * hw;
      p[6] = (1 - a * sL) * hh;
      p[7] = (1 - a * sR) * hh;
      p[8] = a * cT * hh;
      p[9] = a * cB * hh;
      p[10] = -a * cL * hw;
      p[11] = -a * cR * hw;
      if (q.centerImage === true) {
        // Where the middle goes through the same steps; the picture is moved back by the difference.
        let my = (h - p[9] + p[8]) * 0.5 - p[8];
        const b = ((my - hh) * (my - hh)) / (hh * hh);
        const l = b * p[10] - p[10];
        let mx = (b * p[11] - p[11] + w - l) * 0.5 + l;
        my = ((mx * ((p[7] - p[6]) / w) + p[6]) * (my - hh)) / hh + hh;
        mx = ((my * ((p[5] - p[4]) / h) + p[4]) * (mx - hw)) / hw + hw;
        mx += my * p[2];
        my += mx * p[3];
        p[12] = hw - mx;
        p[13] = hh - my;
      }
      setC(0, col(q.background));
      break;
    }
    case 'picture-in-picture': {
      const m = pipInverse(pipQuad(q, w, h), w, h);
      if (m) for (let i = 0; i < 9; i++) p[i] = m[i];
      p[9] = num(q.opacity, 1);
      p[10] = m ? 1 : 0;
      break;
    }
    case 'newsprint': {
      const d = num(q.dotSize);
      p[0] = newsprintCell(d, w, h); p[1] = index(NEWSPRINT_TYPES, q.type); p[2] = Math.min(1, d / 0.15);
      p[3] = p[0] * 0.22;
      break;
    }
    case 'crop': {
      const l = vec(q.location);
      p[0] = l[0] * w; p[1] = l[1] * h; p[2] = (num(q.xCrop, 1) * w) / 2; p[3] = (num(q.yCrop, 1) * h) / 2; p[4] = Math.cos(rad(num(q.angle))); p[5] = Math.sin(rad(num(q.angle))); p[6] = num(q.opacity, 1);
      p[7] = num(q.xCrop, 1) > 0 && num(q.yCrop, 1) > 0 ? 1 : 0;
      break;
    }
    case 'levels': {
      p[0] = index(LEVEL_CHANNELS, q.channel); p[1] = num(q.inputStart); p[2] = Math.max(1 / 255, num(q.inputEnd, 1) - num(q.inputStart)); p[3] = num(q.outputStart); p[4] = num(q.outputEnd, 1);
      p[5] = 1 / Math.max(0.1, num(q.gamma, 1));
      break;
    }
    case 'brightness-contrast': [p[0], p[1]] = contrastLine(num(q.brightness), num(q.contrast), num(q.center, 0.5)); break;
    case 'color-corrector':
      WHEELS.forEach(([id], i) => {
        const m = num(q[`${id}Magnitude`]);
        const a = rad(num(q[`${id}Angle`]));
        p[i * 2] = WHEEL_REACH * m * Math.cos(a);
        p[i * 2 + 1] = WHEEL_REACH * m * Math.sin(a);
      });
      p[6] = num(q.saturation, 1); p[7] = 1 / Math.max(0.05, num(q.gamma, 1)); p[8] = num(q.gain, 1); p[9] = num(q.offset) / 255;
      break;
    case 'chroma-keyer': {
      const k = col(q.color);
      const [U, V, Y] = colorDifference(k);
      const chroma = Math.hypot(U, V);
      setC(0, k);
      p[0] = U; p[1] = V; p[2] = Y;
      p[3] = num(q.low); p[4] = Math.max(1e-4, num(q.high, 1) - num(q.low));
      // Distances are counted in the key's own colorfulness, so gray is 1 away; a key without color goes by brightness.
      p[8] = 1 / Math.max(0.1, chroma); p[9] = 1 - 0.75 * Math.min(1, chroma / 0.1);
      // The channel that leads the key: in what stays it is held to the stronger of the other two.
      p[5] = k[2] > k[0] && k[2] > k[1] ? 2 : k[1] > k[0] && k[1] > k[2] ? 1 : 0;
      p[6] = q.showMask === true ? 1 : 0;
      const b = num(q.blur);
      p[7] = b > 0 ? Math.max(0.6, b * longer * 0.03) : 0;
      break;
    }
    case 'channel-blend':
      CHANNEL_NAMES.forEach((o, r) => {
        const weights = CHANNEL_NAMES.map((i) => num(q[`${o}${i}`]));
        const sum = weights.reduce((a, b) => a + b, 0);
        const k = q.normalize === true && Math.abs(sum) > 1e-9 ? 1 / sum : 1;
        weights.forEach((v, i) => { p[r * 5 + i] = v * k; });
        p[r * 5 + 4] = num(q[`${o}o`]) * k;
      });
      break;
    case 'black-white': p[0] = num(q.amount, 1); break;
    case 'chroma-blur': p[0] = reachSigma(num(q.horizontal) + 1.5); p[1] = reachSigma(num(q.vertical) + 1.5); break;
    case 'sharpen': { const a = num(q.amount); p[0] = a < 1e-5 ? 0 : sharpenGain(a); break; }
    case 'radial-blur': { const ce = vec(q.center); p[0] = ce[0] * w; p[1] = ce[1] * h; p[2] = index(RADIAL_TYPES, q.type); p[3] = p[2] === 0 ? num(q.strength) * 0.5 : num(q.strength) * longer * 0.1; break; }
    case 'starburst-2': {
      const soft = num(q.softenEdges) / 100;
      p[0] = num(q.threshold) / 100; p[1] = Math.max(1, num(q.brilliance, 100) / 100); p[2] = num(q.strength) / 100; p[3] = q.reduceFlicker === true ? 1 : 0; p[4] = q.effectOnly === true ? 1 : 0;
      p[5] = soft * 0.1; p[6] = (soft * num(q.radius) * longer) / 400;
      break;
    }
    case 'light-rays-2': {
      const l = vec(q.lightSource);
      p[0] = l[0] * w; p[1] = l[1] * h; p[2] = num(q.sensitivity); p[3] = num(q.strength); p[4] = q.bound === true ? 1 : 0;
      p[5] = Math.max(1e-3, num(q.radiusX) * w); p[6] = Math.max(1e-3, num(q.radiusY) * h); p[7] = num(q.feather); p[8] = num(q.blend); p[9] = num(q.noise);
      setC(0, col(q.tint));
      break;
    }
    case 'tv-simulator-2': {
      const d = num(q.detailZoom);
      const z = 0.25 + 0.75 * d;
      p[0] = num(q.apertureGrill); p[1] = num(q.interlacing); p[2] = (1 - num(q.lineSync, 1)) * 0.1 * w; p[3] = (1 - num(q.verticalSync, 1)) * 2; p[4] = num(q.scanPhasing);
      p[5] = num(q.phosphorescence); p[6] = num(q.static); p[7] = 3 * Math.round(1 + 3 * d); p[8] = 2 * Math.round(1 + 2 * d); p[9] = 3 / z; p[10] = 0.25 * h; p[11] = Math.round(1 + 2 * d);
      break;
    }
    case 'soft-contrast-2': {
      p[0] = num(q.contrast) / 100; p[1] = num(q.stretchRange) / 100; p[2] = num(q.lowTrim) / 100; p[3] = num(q.highTrim) / 100; p[4] = num(q.tint) / 100;
      const hue = hslToRgb([num(q.hue) / 360, 1, 0.5]);
      const l = Math.max(0.1, luma(hue));
      setC(0, [hue[0] / l, hue[1] / l, hue[2] / l, 1]);
      p[5] = num(q.diffusion) / 100;
      p[6] = reachSigma(w * 0.05);
      p[7] = index(SOFT_EXTERIORS, q.exterior); p[8] = num(q.vignetteStrength, 100) / 100; p[9] = q.shape === 'ellipse' ? 1 : 0;
      const hx = Math.max(1e-3, (num(q.width, 80) / 200) * w);
      const hy = Math.max(1e-3, (num(q.height, 80) / 200) * h);
      p[10] = hx; p[11] = hy; p[12] = Math.max(0.5, (num(q.softness, 20) / 100) * Math.min(w, h) * 0.5); p[13] = (num(q.cornerRadius) / 100) * Math.min(hx, hy);
      const at = vec(q.position);
      p[14] = at[0] * w; p[15] = at[1] * h;
      p[16] = reachSigma((num(q.horizontalBlur) / 100) * w * 0.1); p[17] = reachSigma((num(q.verticalBlur) / 100) * w * 0.1);
      break;
    }
    default:
  }
  return { kind: KINDS_025.indexOf(kind), p, c, time: num(q.time) };
}

/**
 * The map from a w×h frame's pixels back to the picture's, for the picture pinned by its corners
 * (fractions of the frame: top left, top right, bottom left, bottom right): nine numbers, row by
 * row (x = (a x + b y + c) / (g x + h y + i)); null where the corners make no area.
 */
export function pipInverse(quad: readonly [number, number][], w: number, h: number): number[] | null {
  const [p0, p1, p2, p3] = [quad[0], quad[1], quad[3], quad[2]].map(([x, y]) => [x * w, y * h]);
  // Unit square → quadrilateral (p0 (0,0), p1 (1,0), p2 (1,1), p3 (0,1)).
  const sx = p0[0] - p1[0] + p2[0] - p3[0];
  const sy = p0[1] - p1[1] + p2[1] - p3[1];
  let m: number[];
  if (Math.abs(sx) < 1e-9 && Math.abs(sy) < 1e-9) m = [p1[0] - p0[0], p2[0] - p1[0], p0[0], p1[1] - p0[1], p2[1] - p1[1], p0[1], 0, 0, 1];
  else {
    const dx1 = p1[0] - p2[0];
    const dx2 = p3[0] - p2[0];
    const dy1 = p1[1] - p2[1];
    const dy2 = p3[1] - p2[1];
    const den = dx1 * dy2 - dx2 * dy1;
    if (Math.abs(den) < 1e-6) return null;
    const g = (sx * dy2 - dx2 * sy) / den;
    const k = (dx1 * sy - sx * dy1) / den;
    m = [p1[0] - p0[0] + g * p1[0], p3[0] - p0[0] + k * p3[0], p0[0], p1[1] - p0[1] + g * p1[1], p3[1] - p0[1] + k * p3[1], p0[1], g, k, 1];
  }
  // Picture pixels → unit square first.
  m = [m[0] / w, m[1] / h, m[2], m[3] / w, m[4] / h, m[5], m[6] / w, m[7] / h, m[8]];
  const [a, b, c, d, e, f, g, i, j] = m;
  const A = e * j - f * i;
  const B = f * g - d * j;
  const C = d * i - e * g;
  const det = a * A + b * B + c * C;
  // Area of the picture on the frame under a hundredth of a pixel, or a folded quadrilateral: nothing to draw.
  if (!Number.isFinite(det) || Math.abs(det) * w * h < 1e-2) return null;
  const inv = [A, c * i - b * j, b * f - c * e, B, a * j - c * g, c * d - a * f, C, b * g - a * i, a * e - b * d].map((v) => v / det);
  return inv.every(Number.isFinite) ? inv : null;
}

// CPU reference.

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const luma = (c: ArrayLike<number>) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const straight = (c: ArrayLike<number>): RGBA => (c[3] > 1e-6 ? [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]] : [0, 0, 0, 0]);
const premul = (rgb: ArrayLike<number>, a: number): RGBA => [clamp01(rgb[0]) * a, clamp01(rgb[1]) * a, clamp01(rgb[2]) * a, a];
const frac = (x: number) => x - Math.floor(x);
const pixel = (img: Picture, i: number): RGBA => [img.px[i * 4], img.px[i * 4 + 1], img.px[i * 4 + 2], img.px[i * 4 + 3]];

/** The most sub-samples along one side of a pixel (a picture squeezed 256 times). */
export const WALK_MAX = 256;

/**
 * Deform's map from a place on the frame to the picture's, both counted in whole pixels (the first
 * pixel's middle is 0), as VEGAS counts them (measured). Null where the shape has no picture.
 */
export function deformBack(p: ArrayLike<number>, w: number, h: number, x: number, y: number): [number, number] | null {
  const hw = w / 2;
  const hh = h / 2;
  x -= p[12];
  y -= p[13];
  const t = x * p[3];
  x -= y * p[2];
  y -= t;
  const across = y * ((p[5] - p[4]) / h) + p[4];
  if (across <= 1e-6) return null;
  x = ((x - hw) * hw) / across + hw;
  const up = x * ((p[7] - p[6]) / w) + p[6];
  if (up <= 1e-6) return null;
  y = ((y - hh) * hh) / up + hh;
  const v = ((y - hh) * (y - hh)) / (hh * hh);
  const l = v * p[10] - p[10];
  const r = v * p[11] - p[11] + w;
  if (r - l <= 1e-6) return null;
  x = ((x - l) / (r - l)) * w;
  const u = ((x - hw) * (x - hw)) / (hw * hw);
  const tt = u * p[8] - p[8];
  const bb = u * p[9] - p[9] + h;
  if (bb - tt <= 1e-6) return null;
  return [x, ((y - tt) / (bb - tt)) * h];
}

/** The picture at a place counted in frame pixels, read between its four nearest pixels, going over to `bg` (premultiplied) within a pixel of its edges. */
export function sampleOver(img: Picture, x: number, y: number, bg: ArrayLike<number>): RGBA {
  const k = clamp01(x + 0.5) * clamp01(img.w - x + 0.5) * clamp01(y + 0.5) * clamp01(img.h - y + 0.5);
  if (k <= 0) return [bg[0], bg[1], bg[2], bg[3]];
  const c = sampleImage(img, x, y);
  return k >= 1 ? c : [c[0] * k + bg[0] * (1 - k), c[1] * k + bg[1] * (1 - k), c[2] * k + bg[2] * (1 - k), c[3] * k + bg[3] * (1 - k)];
}

/**
 * Deform at one pixel. VEGAS (measured on the owner's reference render): the map is undone in
 * whole-pixel coordinates; equal squeezes facing each other read one point; otherwise the pixel
 * is walked from side to side and from top to bottom, one picture pixel at a time (counted
 * across for the first line and down for the second), and all readings are averaged.
 */
export function deformPixel(img: Picture, u: Packed025, px: number, py: number, w: number, h: number): RGBA {
  const b = u.c;
  const bg: RGBA = [b[0] * b[3], b[1] * b[3], b[2] * b[3], b[3]];
  const back = (x: number, y: number) => deformBack(u.p, w, h, x - 0.5, y - 0.5);
  if (u.p[1] > 0.5) { const q = back(px, py); return q ? sampleOver(img, q[0] + 0.5, q[1] + 0.5, bg) : bg; }
  const acc = [0, 0, 0, 0];
  let n = 0;
  for (let axis = 0; axis < 2; axis++) {
    const A = axis ? back(px, py - 0.5) : back(px - 0.5, py);
    const B = axis ? back(px, py + 0.5) : back(px + 0.5, py);
    if (!A || !B) { for (let i = 0; i < 4; i++) acc[i] += bg[i]; n++; continue; }
    const dx = B[0] - A[0];
    const dy = B[1] - A[1];
    const len = Math.abs(axis ? dy : dx);
    const count = Math.min(WALK_MAX, Math.floor(len + 1e-3) + 1);
    const step = len > 1e-6 ? 1 / len : 0;
    n += count;
    if ((A[0] < -1 && B[0] < -1) || (A[1] < -1 && B[1] < -1) || (A[0] > w && B[0] > w) || (A[1] > h && B[1] > h)) { for (let i = 0; i < 4; i++) acc[i] += bg[i] * count; continue; }
    for (let k = 0; k < count; k++) {
      const c = sampleOver(img, A[0] + dx * step * k + 0.5, A[1] + dy * step * k + 0.5, bg);
      for (let i = 0; i < 4; i++) acc[i] += c[i];
    }
  }
  return [acc[0] / n, acc[1] / n, acc[2] / n, acc[3] / n];
}

/** Picture in Picture at one pixel: the average of as many readings as the picture shrinks there (up to 8 × 8), transparent past its edges. */
function pipPixel(img: Picture, u: Packed025, px: number, py: number): RGBA {
  const p = u.p;
  if (p[10] < 0.5 || p[9] <= 0) return [0, 0, 0, 0];
  const map = (x: number, y: number): [number, number, number] => { const z = p[6] * x + p[7] * y + p[8]; return [(p[0] * x + p[1] * y + p[2]) / z, (p[3] * x + p[4] * y + p[5]) / z, z]; };
  const q = map(px, py);
  if (q[2] <= 1e-6) return [0, 0, 0, 0];
  const a = map(px + 1, py);
  const b = map(px, py + 1);
  const n = Math.max(1, Math.min(8, Math.ceil(Math.max(Math.hypot(a[0] - q[0], a[1] - q[1]), Math.hypot(b[0] - q[0], b[1] - q[1])) - 1e-3)));
  const acc = [0, 0, 0, 0];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const m = map(px + (i + 0.5) / n - 0.5, py + (j + 0.5) / n - 0.5);
    if (m[2] <= 1e-6) continue;
    const c = sampleOver(img, m[0], m[1], [0, 0, 0, 0]);
    for (let k = 0; k < 4; k++) acc[k] += c[k];
  }
  const k = p[9] / (n * n);
  return [acc[0] * k, acc[1] * k, acc[2] * k, acc[3] * k];
}

const INKS: RGB[] = [[0, 1, 1], [1, 0, 1], [1, 1, 0]];

/** Newsprint at one pixel: `mean` is the picture averaged over about a cell. Dots sit on a grid whose every other row is half a cell over. */
function newsprintPixel(own: RGBA, mean: Picture, u: Packed025, px: number, py: number, w: number, h: number): RGBA {
  const s = straight(own);
  if (s[3] <= 0) return [0, 0, 0, 0];
  const cell = u.p[0];
  const type = u.p[1];
  let out: RGB = [1, 1, 1];
  const layers = type > 1.5 ? 3 : 1;
  for (let ink = 0; ink < layers; ink++) {
    // Off the pixel grid, so no pixel is exactly between two dots.
    const ox = w / 2 + 0.137 + (layers === 3 ? (cell * ink) / 3 : 0);
    const oy = h / 2 + 0.071 + (layers === 3 ? (cell * ink) / 6 : 0);
    const row = Math.floor((py - oy) / (cell / 2));
    for (let j = row; j <= row + 1; j++) {
      const shift = (((j % 2) + 2) % 2) * 0.5;
      const i = Math.round((px - ox) / cell - shift);
      const x = ox + (i + shift) * cell;
      const y = oy + j * (cell / 2);
      const m = straight(sampleImage(mean, x, y));
      const dark = type < 0.5 ? 1 - Math.min(m[0], m[1], m[2]) : type < 1.5 ? 1 - luma(m) : 1 - m[ink];
      const r = 0.5 * cell * Math.sqrt(clamp01(dark));
      const cover = clamp01(r - Math.hypot(px - x, py - y) + 0.5) * Math.min(1, 2 * r);
      const inkColor: RGB = type < 0.5 ? (dark > 1e-6 ? [clamp01(1 - (1 - m[0]) / dark), clamp01(1 - (1 - m[1]) / dark), clamp01(1 - (1 - m[2]) / dark)] : [1, 1, 1]) : type < 1.5 ? [0, 0, 0] : INKS[ink];
      out = layers === 3 ? [out[0] * (1 - cover * (1 - inkColor[0])), out[1] * (1 - cover * (1 - inkColor[1])), out[2] * (1 - cover * (1 - inkColor[2]))]
        : [out[0] + (inkColor[0] - out[0]) * cover, out[1] + (inkColor[1] - out[1]) * cover, out[2] + (inkColor[2] - out[2]) * cover];
    }
  }
  const t = u.p[2];
  const g = luma(s);
  const under = type > 0.5 && type < 1.5 ? [s[0] + (g - s[0]) * Math.min(1, t * 8), s[1] + (g - s[1]) * Math.min(1, t * 8), s[2] + (g - s[2]) * Math.min(1, t * 8)] : s;
  return premul([under[0] + (out[0] - under[0]) * t, under[1] + (out[1] - under[1]) * t, under[2] + (out[2] - under[2]) * t], s[3]);
}

/** A level through Levels' input range, gamma and output range. */
export function level(p: ArrayLike<number>, v: number): number {
  const t = clamp01((v - p[1]) / p[2]);
  return clamp01(p[3] + (p[4] - p[3]) * (p[5] === 1 ? t : t ** p[5]));
}

/** A straight color's color differences (B − Y′ and R − Y′, scaled as in Y′UV) and its BT.601 luma. */
function colorDifference(c: ArrayLike<number>): RGB {
  const y = luma(c);
  return [0.492 * (c[2] - y), 0.877 * (c[0] - y), y];
}
/** How far a wheel at full magnitude moves the color differences. */
const WHEEL_REACH = 0.25;

/**
 * A straight color through the Color Corrector: each wheel adds its color to the tones it is for
 * (dark to middle, middle, middle to light: three shares that add up to one), Saturation scales
 * the color, Gamma and Gain act on the luma and Offset adds to it.
 */
export function correct(p: ArrayLike<number>, c: ArrayLike<number>): RGB {
  const [u, v, y] = colorDifference(c);
  const low = 1 - smooth(0, 0.5, y);
  const high = smooth(0.5, 1, y);
  const mid = 1 - low - high;
  const U = (u + p[0] * low + p[2] * mid + p[4] * high) * p[6];
  const V = (v + p[1] * low + p[3] * mid + p[5] * high) * p[6];
  const Y = p[8] * (p[7] === 1 ? y : Math.max(0, y) ** p[7]) + p[9];
  const B = Y + U / 0.492;
  const R = Y + V / 0.877;
  return [clamp01(R), clamp01((Y - 0.299 * R - 0.114 * B) / 0.587), clamp01(B)];
}

/** Chroma Keyer's mask of a straight color: 0 at the key, 1 where it has none of the key's color. */
export function keyMask(u: Packed025, s: ArrayLike<number>): number {
  const [U, V, Y] = colorDifference(s);
  const d = Math.hypot(Math.hypot(U - u.p[0], V - u.p[1]) * u.p[8], (Y - u.p[2]) * u.p[9]);
  return Math.min(s[3], clamp01((d - u.p[3]) / u.p[4]));
}
function keyApply(u: Packed025, s: RGBA, mask: number): RGBA {
  const k = clamp01(mask);
  if (u.p[6] > 0.5) return [k, k, k, 1];
  const c = [s[0], s[1], s[2]];
  if (u.p[5] > 1.5) c[2] = Math.min(c[2], Math.max(c[0], c[1]));
  else if (u.p[5] > 0.5) c[1] = Math.min(c[1], Math.max(c[0], c[2]));
  return premul(c, Math.min(s[3], k));
}

/** TV Simulator's tearing: waves down the screen (times the zoom), how fast each runs and its share. */
const TEARS: readonly RGB[] = [[1, 0.9, 0.6], [2.7, 1.7, 0.3], [6.1, 2.3, 0.1]];

const RADIAL_STEPS = 32;
const RAY_STEPS = 40;

/** Soft Contrast's tone: the luminance's curve, the trims and the tint on a straight color. */
function softTone(u: Packed025, s: RGBA): RGB {
  const p = u.p;
  const y = clamp01(luma(s));
  const soft = y + (y * y * (3 - 2 * y) - y) * p[0] * 0.6;
  const stretched = Math.min(1, soft * (1 + 0.35 * p[1] * soft));
  const Y = 0.3 * p[2] + stretched * (1 - 0.3 * p[2] - 0.3 * p[3]);
  const t = p[4] * Y;
  return [0, 1, 2].map((i) => { const v = clamp01(s[i] + Y - y); return v + (clamp01(Y * u.c[i]) - v) * t; }) as RGB;
}
/** How much of the vignette's inside a place is: 1 inside, 0 outside. */
function softInside(p: ArrayLike<number>, x: number, y: number): number {
  const dx = Math.abs(x - p[14]);
  const dy = Math.abs(y - p[15]);
  let d: number;
  if (p[9] > 0.5) { const e = Math.hypot(dx / p[10], dy / p[11]); d = (e - 1) * Math.min(p[10], p[11]); } else {
    const qx = dx - p[10] + p[13];
    const qy = dy - p[11] + p[13];
    d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - p[13];
  }
  return 1 - smooth(-p[12], p[12], d);
}

/** One output pixel of the single-pass effects. `aux` is a prepared second picture where an effect needs one. */
export function pixel025(img: Picture, u: Packed025, x: number, y: number, w: number, h: number, aux: Picture | null = null): RGBA {
  const p = u.p;
  const own = sampleImage(img, x, y);
  switch (KINDS_025[u.kind]) {
    case 'deform-2': return p[0] === 0 ? own : deformPixel(img, u, x, y, w, h);
    case 'picture-in-picture': return pipPixel(img, u, x, y);
    case 'newsprint': return p[2] <= 0 ? own : newsprintPixel(own, aux!, u, x, y, w, h);
    case 'crop': {
      if (p[7] < 0.5) return [0, 0, 0, 0];
      // Whole pixels, by their middles: the window's edge is not smoothed.
      const dx = x - p[0];
      const dy = y - p[1];
      const lx = dx * p[4] + dy * p[5];
      const ly = -dx * p[5] + dy * p[4];
      if (Math.abs(lx) > p[2] + 1e-3 || Math.abs(ly) > p[3] + 1e-3) return [0, 0, 0, 0];
      return [own[0] * p[6], own[1] * p[6], own[2] * p[6], own[3] * p[6]];
    }
    case 'levels': {
      const s = straight(own);
      if (s[3] <= 0) return p[0] === 4 ? [0, 0, 0, level(p, 0)] : [0, 0, 0, 0];
      if (p[0] === 4) return premul(s, level(p, s[3]));
      return premul([0, 1, 2].map((i) => (p[0] === 0 || p[0] === i + 1 ? level(p, s[i]) : s[i])), s[3]);
    }
    case 'brightness-contrast': { const s = straight(own); return premul([s[0] * p[0] + p[1], s[1] * p[0] + p[1], s[2] * p[0] + p[1]], s[3]); }
    case 'color-corrector': { const s = straight(own); return s[3] <= 0 ? [0, 0, 0, 0] : premul(correct(p, [s[0], s[1], s[2]]), s[3]); }
    case 'chroma-keyer': { const s = straight(own); return keyApply(u, s, aux ? sampleImage(aux, x, y)[0] : keyMask(u, s)); }
    case 'channel-blend': {
      const r = [0, 1, 2, 3].map((o) => own[0] * p[o * 5] + own[1] * p[o * 5 + 1] + own[2] * p[o * 5 + 2] + own[3] * p[o * 5 + 3] + p[o * 5 + 4]);
      const a = clamp01(r[3]);
      return [Math.min(a, Math.max(0, r[0])), Math.min(a, Math.max(0, r[1])), Math.min(a, Math.max(0, r[2])), a];
    }
    case 'black-white': { const s = straight(own); const g = (s[0] + s[1] + s[2]) / 3; return premul([s[0] + (g - s[0]) * p[0], s[1] + (g - s[1]) * p[0], s[2] + (g - s[2]) * p[0]], s[3]); }
    case 'chroma-blur': {
      const s = straight(own);
      const m = straight(sampleImage(aux!, x, y));
      const d = luma(s) - luma(m);
      return premul([m[0] + d, m[1] + d, m[2] + d], s[3]);
    }
    case 'sharpen': {
      if (p[0] === 0) return own;
      const m = [0, 0, 0];
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const c = sampleImage(img, x + i, y + j); const k = (2 - Math.abs(i)) * (2 - Math.abs(j)) / 16; for (let n = 0; n < 3; n++) m[n] += c[n] * k; }
      return [0, 1, 2].map((n) => Math.min(own[3], Math.max(0, own[n] + (own[n] - m[n]) * p[0]))).concat(own[3]) as RGBA;
    }
    case 'radial-blur': {
      const dx = p[0] - x;
      const dy = p[1] - y;
      const len = Math.hypot(dx, dy);
      const reach = p[2] < 0.5 ? p[3] : len > 1e-6 ? Math.min(p[3], len) / len : 0;
      if (reach <= 0) return own;
      const acc = [0, 0, 0, 0];
      let total = 0;
      for (let k = 0; k < RADIAL_STEPS; k++) {
        const t = k / (RADIAL_STEPS - 1);
        const weight = p[2] > 1.5 ? Math.exp(-4.5 * t * t) : 1;
        const c = sampleImage(img, x + dx * reach * t, y + dy * reach * t);
        for (let i = 0; i < 4; i++) acc[i] += c[i] * weight;
        total += weight;
      }
      return [acc[0] / total, acc[1] / total, acc[2] / total, acc[3] / total];
    }
    case 'light-rays-2': {
      const bound = (bx: number, by: number) => { if (p[4] < 0.5) return 1; const e = Math.hypot((bx - p[0]) / p[5], (by - p[1]) / p[6]); return p[7] <= 1e-3 ? (e < 1 ? 1 : 0) : 1 - smooth(1 - p[7], 1, e); };
      const frame = Math.floor(u.time * 30 + 1e-6);
      const at = (sx: number, sy: number): RGBA => {
        const k = bound(sx, sy) * (p[9] > 0 ? 1 + p[9] * (2 * hash3(Math.floor(sx), Math.floor(sy), frame) - 1) : 1);
        const c = sampleImage(img, sx, sy);
        return [c[0] * k, c[1] * k, c[2] * k, c[3] * bound(sx, sy)];
      };
      const o = at(x, y);
      const base = luma(o);
      const acc = [...o];
      let total = 1;
      if (p[3] > 0) for (let k = 1; k <= RAY_STEPS; k++) {
        const f = (p[3] * k) / RAY_STEPS;
        const c = at(x + (p[0] - x) * f, y + (p[1] - y) * f);
        const darker = smooth(0, 0.1, base - luma(c));
        const weight = (1 - k / (RAY_STEPS + 1)) * (1 - p[2] * darker);
        for (let i = 0; i < 4; i++) acc[i] += c[i] * weight;
        total += weight;
      }
      const r = acc.map((v) => v / total);
      const t = u.c;
      const out = [0, 1, 2].map((i) => { const v = r[i] * t[i]; return v + (own[i] - v) * p[8]; });
      const a = clamp01(r[3] + (own[3] - r[3]) * p[8]);
      return [Math.min(a, Math.max(0, out[0])), Math.min(a, Math.max(0, out[1])), Math.min(a, Math.max(0, out[2])), a];
    }
    case 'tv-simulator-2': {
      const t = u.time;
      let sy = y - frac(p[3] * t) * h;
      sy = ((sy % h) + h) % h;
      let sx = x;
      if (p[2] !== 0) for (const [cycles, speed, share] of TEARS) sx += p[2] * share * Math.sin(2 * Math.PI * (p[9] * cycles * (y / h) + frac(t * speed)));
      const s = straight(sx < 0 || sx > w ? [0, 0, 0, own[3]] : sampleImage(img, sx, sy));
      let c = [s[0], s[1], s[2]];
      if (p[6] > 0) { const n = hash3(Math.floor(x / p[11]), Math.floor(y / p[11]), Math.floor(t * 30 + 1e-6)); c = c.map((v) => v + (n - v) * p[6]); }
      c = c.map((v, i) => clamp01(v) ** (1 - p[5] * [0.25, 0.4, 0.55][i]));
      const line = 1 - p[1] * 0.5 * (1 - Math.cos((2 * Math.PI * Math.floor(y)) / p[8]));
      const stripe = Math.floor((Math.floor(x) - p[7] * Math.floor(Math.floor(x) / p[7])) / (p[7] / 3));
      const top = frac((0.1 + 0.4 * p[4]) * t) * (h + p[10]) - p[10];
      const band = p[4] > 0 && y >= top && y < top + p[10] ? 0.35 * p[4] * Math.sin((Math.PI * (y - top)) / p[10]) : 0;
      return premul(c.map((v, i) => v * line * (i === stripe ? 1 : 1 - 0.75 * p[0]) * (1 + band)), s[3]);
    }
    default: return own;
  }
}

/** A streak of a picture along one direction (dx, dy a unit step): each pixel gathers what lies behind it, fading by `decay` a pixel. */
export function streak(img: Picture, dx: number, dy: number, reach: number): Picture {
  const { w, h } = img;
  let cur = img;
  const decay = streakDecay(reach);
  for (const step of streakPasses(reach)) {
    const out = new Float64Array(w * h * 4);
    const total = streakSum(reach, step);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      for (let k = 0; k < 4; k++) {
        const sx = x + 0.5 - dx * step * k;
        const sy = y + 0.5 - dy * step * k;
        if (sx < 0 || sy < 0 || sx > w || sy > h) break;
        const c = sampleImage(cur, sx, sy);
        const weight = decay ** (step * k) / total;
        for (let i = 0; i < 4; i++) out[(y * w + x) * 4 + i] += c[i] * weight;
      }
    }
    cur = { w, h, px: out };
  }
  return cur;
}

/** Starburst's lights: each channel under the threshold gone, the brightest strengthened (stored over the most Brilliance can give), fading near the edges. */
export function starLights(img: Picture, u: Packed025): Picture {
  const { w, h } = img;
  const p = u.p;
  const px = new Float64Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let c = pixel(img, y * w + x);
    if (p[3] > 0.5) {
      const m: RGBA = [0, 0, 0, 0];
      for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) { const q = sampleImage(img, x + i + 0.5, y + j + 0.5); const k = (2 - Math.abs(i)) * (2 - Math.abs(j)) / 16; for (let n = 0; n < 4; n++) m[n] += q[n] * k; }
      c = m;
    }
    const s = straight(c);
    const l = [0, 1, 2].map((i) => (s[i] >= p[0] ? s[i] : 0));
    const b = (1 + (p[1] - 1) * luma(l) ** 4) / p[1];
    let edge = 1;
    if (p[5] > 0) { const ramp = Math.max(1, p[6]); edge = clamp01((Math.min(x + 0.5, w - x - 0.5) - p[5] * w * 0.5) / ramp + 0.5) * clamp01((Math.min(y + 0.5, h - y - 0.5) - p[5] * h * 0.5) / ramp + 0.5); }
    px.set([l[0] * b * s[3] * edge, l[1] * b * s[3] * edge, l[2] * b * s[3] * edge, 1], (y * w + x) * 4);
  }
  return { w, h, px };
}

/** A whole picture through one of these effects (premultiplied in and out): the CPU reference of the GPU's passes. */
export function apply025(img: Picture, kind: Kind025, q: Params): Picture {
  const { w, h } = img;
  const u = pack025(kind, q, w, h);
  const each = (src: Picture, fn: (i: number, x: number, y: number) => ArrayLike<number>): Picture => {
    const px = new Float64Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) px.set(fn(y * w + x, x + 0.5, y + 0.5), (y * w + x) * 4);
    void src;
    return { w, h, px };
  };
  const blur = (p: Picture, sx: number, sy: number) => blurPass(blurPass(p, [1, 0], sx), [0, 1], sy);
  if (kind === 'starburst-2') {
    const lights = starLights(img, u);
    const sum = new Float64Array(w * h * 4);
    for (const r of u.p[2] > 0 ? starRays(q, w, h) : []) {
      const s = streak(lights, r.dx, r.dy, r.reach);
      const k = streakGain(r.reach, r.weight, u.p[1]);
      for (let i = 0; i < sum.length; i++) sum[i] += s.px[i] * k;
    }
    return each(img, (i) => {
      const o = u.p[4] > 0.5 ? [0, 0, 0, 0] : pixel(img, i);
      const add = [0, 1, 2].map((n) => sum[i * 4 + n] * u.p[2]);
      const a = clamp01(o[3] + Math.max(...add));
      return [Math.min(a, clamp01(o[0] + add[0])), Math.min(a, clamp01(o[1] + add[1])), Math.min(a, clamp01(o[2] + add[2])), a];
    });
  }
  if (kind === 'soft-contrast-2') {
    const p = u.p;
    let cur = each(img, (i) => { const s = straight(pixel(img, i)); return premul(softTone(u, s), s[3]); });
    if (p[5] > 0) {
      const glow = blur(cur, p[6], p[6]);
      cur = each(cur, (i) => {
        const s = straight(pixel(cur, i));
        const g = straight(pixel(glow, i));
        const k = luma(g) * p[5];
        return premul([0, 1, 2].map((n) => 1 - (1 - s[n]) * (1 - clamp01(g[n] * k))), s[3]);
      });
    }
    if (p[7] > 0.5 && p[8] > 0) {
      const base = cur;
      const soft = p[7] < 1.5 ? blur(base, p[16], p[17]) : null;
      cur = each(base, (i, x, y) => {
        const c = pixel(base, i);
        const k = (1 - softInside(p, x, y)) * p[8];
        const e = p[7] < 1.5 ? pixel(soft!, i) : p[7] < 2.5 ? [0, 0, 0, c[3]] : p[7] < 3.5 ? [c[3], c[3], c[3], c[3]] : [0, 0, 0, 0];
        return [0, 1, 2, 3].map((n) => c[n] + (e[n] - c[n]) * k);
      });
    }
    return cur;
  }
  let aux: Picture | null = null;
  if (kind === 'newsprint' && u.p[2] > 0) aux = blur(img, u.p[3], u.p[3]);
  else if (kind === 'chroma-blur') aux = blur(img, u.p[0], u.p[1]);
  else if (kind === 'chroma-keyer' && u.p[7] > 0) aux = blur(each(img, (i) => { const m = keyMask(u, straight(pixel(img, i))); return [m, m, m, 1]; }), u.p[7], u.p[7]);
  return each(img, (_i, x, y) => pixel025(img, u, x, y, w, h, aux));
}

/** Whether an effect leaves every picture as it is at these settings (it is then skipped). */
export function neutral025(kind: Kind025, q: Params): boolean {
  const v = (id: string, d = 0) => num(q[id], d);
  switch (kind) {
    case 'deform-2': return v('amount') === 0 || DEFORM_IDS.every((id) => v(id) === 0);
    case 'newsprint': return v('dotSize') === 0;
    case 'crop': { const l = vec(q.location); return v('xCrop', 1) >= 1 && v('yCrop', 1) >= 1 && l[0] === 0.5 && l[1] === 0.5 && v('angle') === 0 && v('opacity', 1) === 1; }
    case 'levels': return v('inputStart') === 0 && v('inputEnd', 1) === 1 && v('outputStart') === 0 && v('outputEnd', 1) === 1 && v('gamma', 1) === 1;
    case 'brightness-contrast': return v('brightness') === 0 && v('contrast') === 0;
    case 'color-corrector': return WHEELS.every(([id]) => v(`${id}Magnitude`) === 0) && v('saturation', 1) === 1 && v('gamma', 1) === 1 && v('gain', 1) === 1 && v('offset') === 0;
    case 'black-white': return v('amount', 1) === 0;
    case 'sharpen': return v('amount') < 1e-5;
    case 'radial-blur': return v('strength') === 0;
    case 'starburst-2': return (v('strength') === 0 || v('radius') === 0) && q.effectOnly !== true;
    case 'tv-simulator-2': return v('apertureGrill') === 0 && v('interlacing') === 0 && v('lineSync', 1) === 1 && v('verticalSync', 1) === 1 && v('scanPhasing') === 0 && v('phosphorescence') === 0 && v('static') === 0;
    default: return false;
  }
}

/** Animation ticks to the seconds an effect's noise and rolling use. */
export const effectSeconds = (t: number) => t / TICKS_PER_SECOND;
export { blurSigma };
