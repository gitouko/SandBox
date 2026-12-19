/**
 * Color Corrector (Secondary) as VEGAS's (0.3.3): the Color Corrector's corrections (a color added by
 * the Chrominance wheel, the hue turned, the saturation scaled, the luma's gamma, gain and offset, and
 * the alpha) on the parts of the picture its limits pick: a range of luminance, of saturation and of
 * hue, each softened by its Smooth. Show mask shows what is picked, white; Invert mask picks the rest.
 *
 * Adapted from BananaV's `color_corrector_secondary.rs` (GPL-3.0-or-later; see THIRD_PARTY_NOTICES.md),
 * whose authors measured it on VEGAS's pictures (its six factory presets): in Y′UV, BT.601's, as the
 * Color Corrector's, luminance is Y × 255, saturation |UV| × 255 (pure red's 0.632 is the slider's 162)
 * and hue the vectorscope's angle. Each limit is whole inside its range and falls away over Smooth
 * outside it, luminance's and saturation's as a smoothstep, hue's in a straight line, and the three's
 * product, squared, is the mask that mixes the corrected color in. The Y′UV, gamma and wheel arithmetic
 * are the Color Corrector's own (`colorMath026.ts`). `render/shaders026.ts` (`secondary`) mirrors
 * `secondaryColor` step by step.
 */

import { correctorGamma, correctorPower, fromYuv, yuv } from './colorMath026.ts';
import type { Params } from './params.ts';

/** The saturation slider's end: pure red's (and cyan's) |UV|, × 255. */
export const SATURATION_MAX = 162;
/** Below this chroma a color is gray: its hue 0°, as an 8-bit gray's. */
const GREY = 1e-6;

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const mod = (a: number, n: number) => a - n * Math.floor(a / n);
const RAD = Math.PI / 180;

/** 1 inside `lo`–`hi`, falling in a straight line to 0 over `smooth` beyond (at once without it). */
export function ramp(x: number, lo: number, hi: number, smooth: number): number {
  const d = Math.max(lo - x, x - hi);
  if (d <= 0) return 1;
  if (smooth <= 0) return 0;
  return Math.max(0, 1 - d / smooth);
}
const smoothstep = (t: number) => t * t * (3 - 2 * t);

/**
 * The numbers the pass works with, or null where the settings change no pixel: 0–3 luminance's switch,
 * low, high and smooth (0–1); 4–7 saturation's (0–1 of |UV|); 8–11 hue's switch, center, half its width
 * and smooth (degrees); 12 Invert mask; 13 Show mask; 14–15 Rotate hue's cosine and sine; 16–17 what
 * Chrominance adds to U and V; 18 saturation; 19 gamma's power; 20 gain; 21 offset (0–1); 22 alpha.
 */
export function secondaryNumbers(q: Params): number[] | null {
  const on = (id: string) => (q[id] === false ? 0 : 1);
  const [angle, magnitude] = Array.isArray(q.chrominance) ? q.chrominance.map((v) => num(v)) : [0, 0];
  const m = clamp(magnitude ?? 0, 0, 1);
  const rotate = num(q.rotateHue);
  const [saturation, gamma, gain, offset, alpha] = [num(q.saturation, 1), num(q.gamma, 1), num(q.gain, 1), num(q.offset), num(q.alpha, 1)];
  const show = q.showMask === true;
  if (!show && m === 0 && mod(rotate, 360) === 0 && saturation === 1 && gamma === 1 && gain === 1 && offset === 0 && alpha === 1) return null;
  const unit = (v: number) => v / 255;
  // The Color Corrector's wheel: half the magnitude's square, toward its angle.
  const a = 0.5 * m * m;
  return [
    on('lumaEnable'), unit(num(q.lumaLow)), unit(num(q.lumaHigh, 255)), unit(Math.max(0, num(q.lumaSmooth))),
    on('satEnable'), unit(num(q.satLow)), unit(num(q.satHigh, SATURATION_MAX)), unit(Math.max(0, num(q.satSmooth))),
    on('hueEnable'), num(q.hueCenter, 180), Math.max(0, num(q.hueWidth, 360)) / 2, Math.max(0, num(q.hueSmooth)),
    q.invertMask === true ? 1 : 0, show ? 1 : 0,
    Math.cos(rotate * RAD), Math.sin(rotate * RAD),
    a * Math.cos((angle ?? 0) * RAD), a * Math.sin((angle ?? 0) * RAD),
    Math.max(0, saturation), correctorPower(gamma), gain, offset / 255, clamp(alpha, 0, 1),
  ];
}

/** How much of the correction a color of luma `y` and chroma `u`, `v` takes. */
export function secondaryMask(p: ArrayLike<number>, y: number, u: number, v: number): number {
  let e = 1;
  if (p[0]) e *= smoothstep(ramp(clamp(y, 0, 1), p[1], p[2], p[3]));
  const chroma = Math.hypot(u, v);
  if (p[4]) e *= smoothstep(ramp(Math.min(chroma, SATURATION_MAX / 255), p[5], p[6], p[7]));
  if (p[8]) {
    // A gray's hue is 0° (its rounding's would be anything).
    const h = chroma < GREY ? 0 : Math.atan2(v, u) / RAD;
    e *= ramp(Math.abs(mod(h - p[9] + 180, 360) - 180), 0, p[10], p[11]);
  }
  const m = e * e;
  return p[12] ? 1 - m : m;
}

/** A straight color and its alpha, corrected where the mask says (the colors are not clipped here). */
export function secondaryColor(p: ArrayLike<number>, s: ArrayLike<number>): [number, number, number, number] {
  const [y, u, v] = yuv(s);
  const m = secondaryMask(p, y, u, v);
  if (p[13]) return [m, m, m, s[3]];
  const [c, sn] = [p[14], p[15]];
  const u1 = (u * c - v * sn + p[16]) * p[18];
  const v1 = (u * sn + v * c + p[17]) * p[18];
  const y1 = p[20] * correctorGamma(y, p[19]) + p[21];
  const out = fromYuv(y + m * (y1 - y), u + m * (u1 - u), v + m * (v1 - v));
  return [out[0], out[1], out[2], s[3] * (1 + m * (p[22] - 1))];
}

/** The limits picked colors span: luminance's and saturation's lowest and highest (0–255 steps), the hue's center and width (degrees; null when they are all gray). */
export interface Span { luma: [number, number]; saturation: [number, number]; hue: [number, number] | null }

/** The limits a set of straight colors (picked on the preview) spans; null without colors. */
export function secondarySpan(colors: readonly ArrayLike<number>[]): Span | null {
  const flat = new Float64Array(colors.length * 3);
  colors.forEach((c, i) => flat.set([c[0], c[1], c[2]], i * 3));
  return spanOfFlat(flat);
}

/** `secondarySpan` of colors one after another (red, green, blue, red, …), as a rectangle of the preview gives them. */
export function spanOfFlat(flat: ArrayLike<number>): Span | null {
  const n = Math.floor(flat.length / 3);
  if (!n) return null;
  const luma: [number, number] = [Infinity, -Infinity];
  const sat: [number, number] = [Infinity, -Infinity];
  let [cx, cy] = [0, 0];
  let colored = 0;
  const at = (i: number) => yuv([flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]]);
  for (let i = 0; i < n; i++) {
    const [y, u, v] = at(i);
    const chroma = Math.hypot(u, v);
    const l = clamp(y, 0, 1) * 255;
    const s = Math.min(chroma * 255, SATURATION_MAX);
    luma[0] = Math.min(luma[0], l); luma[1] = Math.max(luma[1], l);
    sat[0] = Math.min(sat[0], s); sat[1] = Math.max(sat[1], s);
    // The hues' mean, each as strong as its color.
    cx += u;
    cy += v;
    if (chroma * 255 >= 2) colored++;
  }
  // Grays' hues mean nothing: a hue only from colors (2 steps' chroma).
  let hue: [number, number] | null = null;
  if (colored && Math.hypot(cx, cy) > 1e-9) {
    const center = mod(Math.atan2(cy, cx) / RAD, 360);
    let reach = 0;
    for (let i = 0; i < n; i++) {
      const [, u, v] = at(i);
      if (Math.hypot(u, v) * 255 < 2) continue;
      reach = Math.max(reach, Math.abs(mod(Math.atan2(v, u) / RAD - center + 180, 360) - 180));
    }
    hue = [center, Math.min(2 * reach, 360)];
  }
  const round = (v: number) => Math.round(v * 1000) / 1000;
  return { luma: [round(luma[0]), round(luma[1])], saturation: [round(sat[0]), round(sat[1])], hue: hue && [round(hue[0]), round(hue[1])] };
}

/** The settings a span sets: each limit on, with its range (a hue only when there was one). */
export function spanParams(s: Span): Params {
  return {
    lumaEnable: true, lumaLow: s.luma[0], lumaHigh: s.luma[1],
    satEnable: true, satLow: s.saturation[0], satHigh: s.saturation[1],
    ...(s.hue ? { hueEnable: true, hueCenter: s.hue[0], hueWidth: s.hue[1] } : {}),
  };
}

/** The Chrominance a color picked on the preview sets: its hue, or (`complement`) the one across, as much as takes it away there. */
export function wheelFor(c: ArrayLike<number>, complement: boolean): [number, number] {
  const [, u, v] = yuv(c);
  const chroma = Math.hypot(u, v);
  if (chroma < 1e-6) return [0, 0];
  const angle = mod(Math.atan2(v, u) / RAD + (complement ? 180 : 0), 360);
  // The wheel adds half its magnitude's square (`secondaryNumbers`).
  const round = (x: number, k: number) => Math.round(x * k) / k;
  return [round(angle, 1000), round(Math.min(1, Math.sqrt(chroma / 0.5)), 100000)];
}
