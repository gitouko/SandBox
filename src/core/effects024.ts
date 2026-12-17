/**
 * 0.2.4's nineteen video effects: the values the GPU receives (`pack`) and the
 * CPU reference the FX24 shader (`render/shaders.ts`) mirrors line by line,
 * checked against it in `tests/browser/effects.html`. Definitions and the
 * notes on what they follow are in `effects024Info.ts`.
 */

import type { Params } from './params.ts';
import { blurPass, blurSigma, hslToRgb, rgbToHsl, sampleImage, type Picture, type RGB, type RGBA } from './effects.ts';
import { COOKIE_SHAPES, KINDS_024, LENS_TYPES, type Kind024 } from './effects024Info.ts';

export { INFO_024, KINDS_024, TIME_KINDS, isKind024, type Kind024 } from './effects024Info.ts';

// The values the GPU receives (FX24): numbers in `p`, colors in `c`, elements in `el`.

export interface Packed { kind: number; p: number[]; c: number[]; el: number[]; time: number }

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vec = (v: unknown): number[] => (Array.isArray(v) ? v.map((x) => num(x)) : [0, 0, 0, 0]);
const col = (v: unknown): number[] => { const a = vec(v); return [a[0] ?? 0, a[1] ?? 0, a[2] ?? 0, a[3] ?? 1]; };

/** A deterministic 32-bit hash (the GLSL `hash3` computes the same with uint arithmetic). */
export function hash3(x: number, y: number, z: number): number {
  let h = (Math.imul(x | 0, 0x8da6b343) ^ Math.imul(y | 0, 0xd8163841) ^ Math.imul(z | 0, 0xcb1ab31f)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

/** Lens Flare's reflections: along the line from the light through the centre, each [t, radius, level, hue]. */
export function lensElements(type: string, size: number, perspective: number): number[] {
  const idx = Math.max(0, LENS_TYPES.findIndex(([v]) => v === type));
  const n = LENS_TYPES[idx][2];
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const t = (-0.4 + 2.2 * hash3(idx, i, 1)) * (1 + perspective * 0.8);
    const r = (0.015 + 0.09 * hash3(idx, i, 2) ** 2) * size;
    const level = 0.08 + 0.25 * hash3(idx, i, 3);
    out.push(t, r, level, hash3(idx, i, 4));
  }
  return out;
}

/** An effect's packed values for a w×h frame (also what the CPU reference reads). */
export function pack(kind: Kind024, q: Params, w: number, h: number): Packed {
  const k = KINDS_024.indexOf(kind);
  const p: number[] = new Array(24).fill(0);
  const c: number[] = new Array(24).fill(0);
  let el: number[] = [];
  const setC = (i: number, v: number[]) => { for (let j = 0; j < 4; j++) c[i * 4 + j] = v[j]; };
  const longer = Math.max(w, h);
  switch (kind) {
    case 'swirl': case 'pinch-punch': {
      const ce = vec(q.center);
      const prop = q.proportional === true;
      p[0] = ce[0] * w; p[1] = ce[1] * h; p[2] = Math.max(1e-6, (num(q.width) * w) / 2); p[3] = Math.max(1e-6, ((prop ? num(q.width) : num(q.height)) * h) / 2); p[4] = num(q.amount);
      break;
    }
    case 'gradient-map': {
      const n = Math.max(2, Math.min(9, Math.round(num(q.count, 2))));
      const stops = [1, 2, 3, 4, 5, 6, 7, 8, 9].slice(0, n).map((i) => ({ pos: num(q[`p${i}`]), color: col(q[`c${i}`]) })).sort((a, b) => a.pos - b.pos);
      // Places in p[8…], colors in the elements (nine fit; before 0.2.5 five, in the colors).
      stops.forEach((s, i) => { p[8 + i] = s.pos; el.push(...s.color); });
      p[5] = n; p[6] = num(q.blend, 1);
      break;
    }
    case 'light-rays': { const o = vec(q.origin); p[0] = o[0] * w; p[1] = o[1] * h; p[2] = num(q.intensity); p[3] = num(q.length); p[4] = num(q.threshold); setC(0, col(q.color)); break; }
    case 'soft-contrast': p[0] = num(q.contrast); p[1] = num(q.saturation, 1); p[2] = num(q.vignette); p[3] = num(q.vignetteSize); break;
    case 'threshold': p[0] = num(q.threshold); p[1] = q.mode === 'luma' ? 1 : 0; setC(0, col(q.low)); setC(1, col(q.high)); break;
    case 'wave': p[0] = num(q.verticalWaves); p[1] = num(q.horizontalWaves); p[2] = num(q.verticalAmplitude) * h; p[3] = num(q.horizontalAmplitude) * w; p[4] = num(q.verticalPhase); p[5] = num(q.horizontalPhase); break;
    case 'cookie-cutter': {
      const rx = Math.max(1, Math.round(num(q.repeatX, 1)));
      const ry = Math.max(1, Math.round(num(q.repeatY, 1)));
      const ce = vec(q.center);
      const cw = w / rx;
      const chh = h / ry;
      const R = Math.max(1e-3, num(q.size) * chh);
      p[0] = ce[0] * w; p[1] = ce[1] * h; p[2] = cw; p[3] = chh; p[4] = R; p[5] = Math.max(0, COOKIE_SHAPES.findIndex(([v]) => v === q.shape)); p[6] = q.method === 'cut' ? 1 : 0; p[7] = num(q.feather) * R; p[8] = num(q.border) * R;
      setC(0, col(q.color));
      break;
    }
    case 'radial-pixelate': { const ce = vec(q.center); p[0] = ce[0] * w; p[1] = ce[1] * h; p[2] = q.type === 'circular' ? 1 : 0; p[3] = num(q.strength); p[4] = Math.hypot(w, h) / 2; break; }
    case 'tv-simulator': p[0] = num(q.stripes); p[1] = Math.max(1, num(q.lineSize, 3)); p[2] = num(q.noise); p[3] = num(q.roll); p[4] = num(q.jitter); p[5] = num(q.bleed); p[6] = num(q.glow); break;
    case 'unsharp-mask': p[0] = num(q.amount); p[1] = blurSigma(num(q.radius) * longer * 0.2); p[2] = num(q.threshold); break;
    case 'pixelate': { const bw = Math.max(1, (num(q.horizontal) * w) / 10); p[0] = bw; p[1] = q.proportional === true ? bw : Math.max(1, (num(q.vertical) * w) / 10); break; }
    case 'glow': p[0] = num(q.threshold); p[1] = blurSigma(num(q.radius) * longer * 0.1); p[2] = num(q.intensity); setC(0, col(q.color)); break;
    case 'film-effects': p[0] = num(q.grain); p[1] = num(q.jitter) * h * 0.01; p[2] = num(q.flicker); p[3] = num(q.specks); p[4] = num(q.lines); p[5] = num(q.tintAmount); p[6] = q.grayscale === true ? 1 : 0; setC(0, col(q.tint)); break;
    case 'color-corrector-secondary': {
      const s = col(q.select);
      const [sh, ss, sl] = rgbToHsl([s[0], s[1], s[2]]);
      p[0] = sh; p[1] = ss; p[2] = sl; p[3] = num(q.hueRange) / 360; p[4] = num(q.satMin); p[5] = num(q.satMax); p[6] = num(q.lumMin); p[7] = num(q.lumMax); p[8] = num(q.smoothness);
      p[9] = num(q.hueShift) / 360; p[10] = num(q.saturation, 1); p[11] = num(q.gain, 1); p[12] = num(q.offset); p[13] = Math.max(0.1, num(q.gamma, 1)); p[14] = q.invert === true ? 1 : 0; p[15] = q.showMask === true ? 1 : 0;
      break;
    }
    case 'sepia': p[0] = num(q.amount, 1); setC(0, col(q.color)); break;
    case 'starburst': p[0] = num(q.threshold); p[1] = Math.max(2, Math.min(16, Math.round(num(q.rays, 4)))); p[2] = num(q.length) * longer * 0.2; p[3] = (num(q.rotation) * Math.PI) / 180; p[4] = num(q.intensity); setC(0, col(q.color)); break;
    case 'lens-flare': {
      const lp = vec(q.lightPosition);
      p[0] = lp[0] * w; p[1] = lp[1] * h; p[2] = num(q.tint); p[3] = num(q.intensity, 1); p[4] = num(q.blend, 1); p[5] = num(q.size, 1) * longer; p[6] = w / 2; p[7] = h / 2;
      el = lensElements(String(q.lensType), num(q.size, 1), num(q.perspective));
      p[8] = el.length / 4;
      setC(0, col(q.lightColor));
      break;
    }
    case 'border': p[0] = q.type === 'blurred' ? 0 : q.type === 'beveled' ? 1 : 2; p[1] = Math.max(1e-6, num(q.size) * Math.min(w, h) * 0.1); p[2] = (num(q.angle) * Math.PI) / 180; setC(0, col(q.color)); break;
    default:
  }
  while (el.length < 96) el.push(0);
  return { kind: k, p, c, el, time: num(q.time) };
}

// CPU reference.

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (a: number, b: number, x: number) => { const t = clamp01((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const luma = (c: ArrayLike<number>) => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
const straight = (c: RGBA): RGBA => (c[3] > 1e-6 ? [c[0] / c[3], c[1] / c[3], c[2] / c[3], c[3]] : [0, 0, 0, 0]);
const premul = (rgb: ArrayLike<number>, a: number): RGBA => [clamp01(rgb[0]) * a, clamp01(rgb[1]) * a, clamp01(rgb[2]) * a, a];
const frac = (x: number) => x - Math.floor(x);
const C = (u: Packed, i: number): RGBA => [u.c[i * 4], u.c[i * 4 + 1], u.c[i * 4 + 2], u.c[i * 4 + 3]];

/** Cookie Cutter's shapes as signed distances in shape units (negative inside). */
export function shapeSd(kind: number, x: number, y: number): number {
  const box = (bx: number, by: number) => { const qx = Math.abs(x) - bx; const qy = Math.abs(y) - by; return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0); };
  // An equilateral triangle pointing up (y down: its tip at y = −1), turned for the other directions.
  const tri = (dir: number, sx: number, sy: number) => {
    let a = sx;
    let b = sy;
    if (dir === 1) { a = -sy; b = sx; } else if (dir === 2) { b = -sy; } else if (dir === 3) { a = sy; b = -sx; }
    const k = Math.sqrt(3);
    const qx = Math.abs(a);
    const qy = -b - 0.25;
    return Math.max(qx * k * 0.5 + qy * 0.5, -qy) - 0.5;
  };
  switch (kind) {
    case 0: return Math.hypot(x, y) - 1;
    case 1: return (Math.hypot(x / 1.5, y) - 1) * 1.2;
    case 2: return (Math.hypot(x, y / 1.5) - 1) * 1.2;
    case 3: return box(1.5, 1);
    case 4: return (Math.abs(x) + Math.abs(y) - 1) / Math.SQRT2;
    case 5: return box(1, 1);
    case 6: case 7: case 8: case 9: return tri(kind - 6, x, y);
    default: {
      // Arrowheads: a triangle with a notch cut from its base.
      const d = kind - 10;
      return Math.max(tri(d, x, y), -tri(d, x * 1.7 + (d === 1 ? 1.1 : d === 3 ? -1.1 : 0), y * 1.7 + (d === 0 ? 1.1 : d === 2 ? -1.1 : 0)));
    }
  }
}

/** One output pixel at frame position (x, y) of a single-pass effect (premultiplied). */
export function pixel024(img: Picture, u: Packed, x: number, y: number, w: number, h: number): RGBA {
  const at = (sx: number, sy: number) => sampleImage(img, sx, sy);
  const own = at(x, y);
  const p = u.p;
  const k = KINDS_024[u.kind];
  switch (k) {
    case 'swirl': case 'pinch-punch': {
      const dx = (x - p[0]) / p[2];
      const dy = (y - p[1]) / p[3];
      const rho = Math.hypot(dx, dy);
      if (rho >= 1 || rho < 1e-9) return own;
      if (k === 'swirl') {
        const th = p[4] * 2 * Math.PI * (1 - rho) * (1 - rho);
        const cs = Math.cos(th);
        const sn = Math.sin(th);
        return at(p[0] + (dx * cs + dy * sn) * p[2], p[1] + (-dx * sn + dy * cs) * p[3]);
      }
      const a = Math.max(-1, Math.min(1, p[4]));
      const rs = a >= 0 ? rho ** (1 + a) : rho ** (1 / (1 - a));
      return at(p[0] + (dx / rho) * rs * p[2], p[1] + (dy / rho) * rs * p[3]);
    }
    case 'gradient-map': {
      const s = straight(own);
      if (s[3] <= 0) return [0, 0, 0, 0];
      const l = luma(s);
      const n = p[5];
      const stop = (i: number) => u.el.slice(i * 4, i * 4 + 4) as RGBA;
      let g = stop(0);
      if (l >= p[8 + n - 1]) g = stop(n - 1);
      else for (let i = 0; i + 1 < n; i++) {
        if (l >= p[8 + i] && l <= p[9 + i]) {
          const t = p[9 + i] - p[8 + i] > 1e-6 ? (l - p[8 + i]) / (p[9 + i] - p[8 + i]) : 1;
          const a = stop(i);
          const b = stop(i + 1);
          g = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
          break;
        }
      }
      const m = p[6] * g[3];
      return premul([s[0] + (g[0] - s[0]) * m, s[1] + (g[1] - s[1]) * m, s[2] + (g[2] - s[2]) * m], s[3]);
    }
    case 'light-rays': {
      const s = straight(own);
      if (s[3] <= 0) return [0, 0, 0, 0];
      let acc = 0;
      const steps = 48;
      for (let j = 1; j <= steps; j++) {
        const f = (p[3] * j) / steps;
        const q = straight(at(x + (p[0] - x) * f, y + (p[1] - y) * f));
        acc += (Math.max(0, luma(q) - p[4]) / Math.max(1e-3, 1 - p[4])) * q[3] * (1 - j / (steps + 1));
      }
      const amt = (acc / steps) * p[2] * 2;
      const lc = C(u, 0);
      return premul([s[0] + lc[0] * lc[3] * amt, s[1] + lc[1] * lc[3] * amt, s[2] + lc[2] * lc[3] * amt], s[3]);
    }
    case 'soft-contrast': {
      const s = straight(own);
      if (s[3] <= 0) return [0, 0, 0, 0];
      const curve = (v: number) => {
        const c = clamp01(v);
        if (p[0] >= 0) return c + (c * c * (3 - 2 * c) - c) * p[0];
        const inv = 0.5 - Math.sin(Math.asin(Math.max(-1, Math.min(1, 1 - 2 * c))) / 3);
        return c + (inv - c) * -p[0];
      };
      let r = [curve(s[0]), curve(s[1]), curve(s[2])];
      const l = luma(r);
      r = r.map((v) => l + (v - l) * p[1]);
      const vx = (x - w / 2) / (w / 2);
      const vy = (y - h / 2) / (h / 2);
      const v = smooth(p[3], 1.0001, Math.hypot(vx, vy) / Math.SQRT2) * p[2];
      return premul(r.map((c) => c * (1 - v)), s[3]);
    }
    case 'threshold': {
      const s = straight(own);
      if (s[3] <= 0) return [0, 0, 0, 0];
      if (p[1] > 0.5) { const o = luma(s) >= p[0] ? C(u, 1) : C(u, 0); return premul(o, s[3]); }
      return premul([s[0] >= p[0] ? 1 : 0, s[1] >= p[0] ? 1 : 0, s[2] >= p[0] ? 1 : 0], s[3]);
    }
    case 'wave': {
      const dx = p[3] * Math.sin(2 * Math.PI * (p[1] * (y / h) + p[5]));
      const dy = p[2] * Math.sin(2 * Math.PI * (p[0] * (x / w) + p[4]));
      return at(x - dx, y - dy);
    }
    case 'cookie-cutter': {
      const lx = ((x - p[0] + p[2] / 2) % p[2] + p[2]) % p[2] - p[2] / 2;
      const ly = ((y - p[1] + p[3] / 2) % p[3] + p[3]) % p[3] - p[3] / 2;
      const sd = shapeSd(p[5], lx / p[4], ly / p[4]) * p[4];
      const f = Math.max(0.5, p[7]);
      const inside = 1 - smooth(-f, f, sd);
      const band = p[8] > 0 ? smooth(-0.5, 0.5, sd) * (1 - smooth(p[8] - 0.5, p[8] + 0.5, sd)) : 0;
      const bc = C(u, 0);
      const border: RGBA = [bc[0], bc[1], bc[2], 1];
      if (p[6] < 0.5) return [own[0] * inside + border[0] * band, own[1] * inside + border[1] * band, own[2] * inside + border[2] * band, own[3] * inside + band];
      const keep = 1 - inside;
      return [own[0] * keep * (1 - band) + border[0] * band, own[1] * keep * (1 - band) + border[1] * band, own[2] * keep * (1 - band) + border[2] * band, own[3] * keep * (1 - band) + band];
    }
    case 'radial-pixelate': {
      if (p[3] <= 0) return own;
      const dx = x - p[0];
      const dy = y - p[1];
      const r = Math.hypot(dx, dy);
      const phi = Math.atan2(dy, dx);
      if (p[2] < 0.5) {
        const n = Math.max(3, Math.round(720 * (1 - p[3]) + 6 * p[3]));
        const step = (2 * Math.PI) / n;
        const q = (Math.floor(phi / step) + 0.5) * step;
        return at(p[0] + r * Math.cos(q), p[1] + r * Math.sin(q));
      }
      const ring = Math.max(1, p[3] * p[4] * 0.25);
      const rq = (Math.floor(r / ring) + 0.5) * ring;
      return at(p[0] + rq * Math.cos(phi), p[1] + rq * Math.sin(phi));
    }
    case 'tv-simulator': {
      const frame = Math.floor(u.time * 60);
      let sy = y + p[3] * u.time * h;
      sy -= Math.floor(sy / h) * h;
      const line = Math.floor(sy / 2);
      const sx = x + p[4] * w * 0.02 * (hash3(line, frame, 7) - 0.5) * 2;
      const b = 2;
      let c = straight(at(sx, sy));
      const l0 = straight(at(sx - b, sy));
      const r0 = straight(at(sx + b, sy));
      const m = p[5] * 0.5;
      c = [c[0] + ((l0[0] + r0[0]) / 2 - c[0]) * m, c[1] + ((l0[1] + r0[1]) / 2 - c[1]) * m, c[2] + ((l0[2] + r0[2]) / 2 - c[2]) * m, c[3]];
      const scan = 1 - p[0] * 0.5 * (1 + Math.cos((2 * Math.PI * y) / p[1]));
      const n = (hash3(Math.floor(x), Math.floor(y), frame) - 0.5) * p[2];
      const out = [0, 1, 2].map((i) => { const v = c[i]; return (v + p[6] * v * v) * scan + n; });
      return premul(out, c[3]);
    }
    case 'pixelate': {
      const X = (Math.floor(x / p[0]) + 0.5) * p[0];
      const Y = (Math.floor(y / p[1]) + 0.5) * p[1];
      return at(Math.min(w - 0.5, X), Math.min(h - 0.5, Y));
    }
    case 'film-effects': {
      const frame = Math.floor(u.time * 24);
      const jy = p[1] * (hash3(frame, 1, 11) - 0.5) * 2;
      const s = straight(at(x, y + jy));
      if (s[3] <= 0) return [0, 0, 0, 0];
      const t = C(u, 0);
      if (p[6] > 0.5) { const m = (s[0] + s[1] + s[2]) / 3; s[0] = m; s[1] = m; s[2] = m; }
      const l = luma(s);
      let c = [s[0] + (l * t[0] - s[0]) * p[5], s[1] + (l * t[1] - s[1]) * p[5], s[2] + (l * t[2] - s[2]) * p[5]];
      const fl = 1 + p[2] * 0.3 * (hash3(frame, 2, 11) - 0.5) * 2;
      const g = p[0] * 0.25 * (hash3(Math.floor(x), Math.floor(y), frame) - 0.5);
      // Dust: in 32-pixel cells, sometimes a dark speck of 1–3 pixels.
      const cx = Math.floor(x / 32);
      const cy = Math.floor(y / 32);
      let dust = 0;
      if (hash3(cx, cy, frame + 101) < p[3] * 0.05) {
        const px = (cx + hash3(cx, cy, frame + 102)) * 32;
        const py = (cy + hash3(cx, cy, frame + 103)) * 32;
        const r = 1 + 2 * hash3(cx, cy, frame + 104);
        dust = 1 - smooth(r - 0.5, r + 0.5, Math.hypot(x - px, y - py));
      }
      // Scratches: up to three vertical lines a frame.
      let scratch = 0;
      for (let i = 0; i < 3; i++) {
        if (hash3(frame, i, 21) < p[4] * 0.5) {
          const lx = hash3(frame, i, 22) * w;
          scratch = Math.max(scratch, 1 - smooth(0.5, 1.5, Math.abs(x - lx)));
        }
      }
      c = c.map((v) => (v * fl + g) * (1 - 0.8 * dust) * (1 - 0.5 * scratch));
      return premul(c, s[3]);
    }
    case 'color-corrector-secondary': {
      const s = straight(own);
      if (s[3] <= 0) return [0, 0, 0, 0];
      const [hh, ss, ll] = rgbToHsl([clamp01(s[0]), clamp01(s[1]), clamp01(s[2])]);
      const sm = p[8];
      let dh = Math.abs(hh - p[0]);
      dh = Math.min(dh, 1 - dh);
      const mh = 1 - smooth(p[3], p[3] + sm / 6 + 1e-4, dh);
      const band = (v: number, lo: number, hi: number) => smooth(lo - sm * 0.1 - 1e-4, lo, v) * (1 - smooth(hi, hi + sm * 0.1 + 1e-4, v));
      let m = mh * band(ss, p[4], p[5]) * band(ll, p[6], p[7]);
      if (p[14] > 0.5) m = 1 - m;
      if (p[15] > 0.5) return premul([m, m, m], s[3]);
      let r: RGB = hslToRgb([frac(hh + p[9]), ss * p[10], ll]);
      r = r.map((v) => Math.max(0, clamp01(v) * p[11] + p[12]) ** (1 / p[13])) as RGB;
      return premul([s[0] + (r[0] - s[0]) * m, s[1] + (r[1] - s[1]) * m, s[2] + (r[2] - s[2]) * m], s[3]);
    }
    case 'sepia': {
      const s = straight(own);
      if (s[3] <= 0) return [0, 0, 0, 0];
      const l = clamp01(luma(s));
      const t = C(u, 0);
      const tone = [0, 1, 2].map((i) => (l < 0.5 ? 2 * l * t[i] : t[i] + (2 * l - 1) * (1 - t[i])));
      return premul([s[0] + (tone[0] - s[0]) * p[0], s[1] + (tone[1] - s[1]) * p[0], s[2] + (tone[2] - s[2]) * p[0]], s[3]);
    }
    case 'starburst': {
      const s = straight(own);
      let acc = 0;
      const rays = Math.round(p[1]);
      const steps = 16;
      for (let r = 0; r < rays; r++) {
        const a = p[3] + (2 * Math.PI * r) / rays;
        const dx = Math.cos(a);
        const dy = Math.sin(a);
        for (let j = 1; j <= steps; j++) {
          const d = (p[2] * j) / steps;
          const q = straight(at(x - dx * d, y - dy * d));
          acc += (Math.max(0, luma(q) - p[0]) / Math.max(1e-3, 1 - p[0])) * q[3] * (1 - j / (steps + 1));
        }
      }
      const amt = (acc / steps) * p[4];
      const sc = C(u, 0);
      const a = clamp01(s[3] + amt * sc[3]);
      return [clamp01(own[0] + sc[0] * sc[3] * amt), clamp01(own[1] + sc[1] * sc[3] * amt), clamp01(own[2] + sc[2] * sc[3] * amt), a];
    }
    case 'lens-flare': {
      const lc = C(u, 0);
      const lx = p[0];
      const ly = p[1];
      // The light's glow, then each reflection on the line from the light through the centre.
      let add = [0, 0, 0];
      const d0 = Math.hypot(x - lx, y - ly) / Math.max(1, p[5] * 0.08);
      const glow = Math.exp(-d0 * d0) + 0.25 * Math.exp(-d0 * 0.8);
      add = add.map((_, i) => lc[i] * glow);
      const n = Math.round(p[8]);
      for (let i = 0; i < n; i++) {
        const t = u.el[i * 4];
        const ex = lx + (p[6] - lx) * (1 + t);
        const ey = ly + (p[7] - ly) * (1 + t);
        const r = u.el[i * 4 + 1] * p[5] * 0.5 + 1;
        const d = Math.hypot(x - ex, y - ey);
        const disc = (1 - smooth(r * 0.7, r, d)) * u.el[i * 4 + 2];
        const hue = hslToRgb([u.el[i * 4 + 3], 0.6, 0.6]);
        for (let ch = 0; ch < 3; ch++) add[ch] += disc * (hue[ch] + (lc[ch] - hue[ch]) * p[2]);
      }
      const m = p[3] * p[4];
      return [clamp01(own[0] + add[0] * m), clamp01(own[1] + add[1] * m), clamp01(own[2] + add[2] * m), clamp01(own[3] + Math.max(add[0], add[1], add[2]) * m)];
    }
    case 'border': {
      const d = Math.min(x, y, w - x, h - y);
      const bc = C(u, 0);
      if (p[0] > 1.5) {
        const m = (1 - smooth(p[1] - 0.5, p[1] + 0.5, d)) * bc[3];
        return [own[0] + (bc[0] - own[0]) * m, own[1] + (bc[1] - own[1]) * m, own[2] + (bc[2] - own[2]) * m, own[3] + (1 - own[3]) * m];
      }
      if (p[0] < 0.5) {
        const m = (1 - smooth(0, p[1], d)) * bc[3];
        return [own[0] + (bc[0] - own[0]) * m, own[1] + (bc[1] - own[1]) * m, own[2] + (bc[2] - own[2]) * m, own[3] + (1 - own[3]) * m];
      }
      // Beveled: the band lit by its edge's facing to the light.
      if (d >= p[1]) return own;
      const nx = d === x ? -1 : d === w - x ? 1 : 0;
      const ny = d === y ? -1 : d === h - y ? 1 : 0;
      const shade = nx * Math.cos(p[2]) + ny * -Math.sin(p[2]);
      const s = straight(own);
      const k = 1 + 0.6 * shade * (1 - d / p[1]);
      return premul([s[0] * k, s[1] * k, s[2] * k], s[3]);
    }
    default:
      return own;
  }
}

/** A whole picture through one of these effects (premultiplied in and out): the CPU reference of the GPU's passes. */
export function apply024(img: Picture, kind: Kind024, q: Params): Picture {
  const { w, h } = img;
  const u = pack(kind, q, w, h);
  const out = new Float64Array(w * h * 4);
  if (kind === 'unsharp-mask' || kind === 'glow') {
    let base = img;
    if (kind === 'glow') {
      // The bright parts, tinted.
      const ex = new Float64Array(w * h * 4);
      const gc = C(u, 0);
      for (let i = 0; i < w * h; i++) {
        const c = straight([img.px[i * 4], img.px[i * 4 + 1], img.px[i * 4 + 2], img.px[i * 4 + 3]]);
        const b = (Math.max(0, luma(c) - u.p[0]) / Math.max(1e-3, 1 - u.p[0])) * c[3] * gc[3];
        ex.set([clamp01(c[0] * gc[0]) * b, clamp01(c[1] * gc[1]) * b, clamp01(c[2] * gc[2]) * b, b], i * 4);
      }
      base = { w, h, px: ex };
    }
    const blurred = blurPass(blurPass(base, [1, 0], u.p[1]), [0, 1], u.p[1]);
    for (let i = 0; i < w * h; i++) {
      const o = [img.px[i * 4], img.px[i * 4 + 1], img.px[i * 4 + 2], img.px[i * 4 + 3]] as RGBA;
      const b = [blurred.px[i * 4], blurred.px[i * 4 + 1], blurred.px[i * 4 + 2], blurred.px[i * 4 + 3]] as RGBA;
      out.set(kind === 'glow' ? combineGlow(o, b, u) : combineUnsharp(o, b, u), i * 4);
    }
    return { w, h, px: out };
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out.set(pixel024(img, u, x + 0.5, y + 0.5, w, h), (y * w + x) * 4);
  return { w, h, px: out };
}

/** Unsharp Mask: the picture plus `amount` × its difference from the blurred picture, where that difference reaches the threshold. */
export function combineUnsharp(o: RGBA, b: RGBA, u: Packed): RGBA {
  const s = straight(o);
  if (s[3] <= 0) return [0, 0, 0, 0];
  const bs = straight(b);
  const diff = luma(s) - luma(bs);
  if (Math.abs(diff) < u.p[2]) return o;
  return premul([s[0] + u.p[0] * (s[0] - bs[0]), s[1] + u.p[0] * (s[1] - bs[1]), s[2] + u.p[0] * (s[2] - bs[2])], s[3]);
}

/** Glow: the picture plus `intensity` × the blurred bright parts (alpha too, so glow reaches past the picture's edge). */
export function combineGlow(o: RGBA, b: RGBA, u: Packed): RGBA {
  const k = u.p[2];
  return [clamp01(o[0] + b[0] * k), clamp01(o[1] + b[1] * k), clamp01(o[2] + b[2] * k), clamp01(o[3] + b[3] * k)];
}
