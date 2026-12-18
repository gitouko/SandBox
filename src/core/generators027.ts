/**
 * 0.2.7's generated media: Noise Texture, the many-colored Color Gradient and the Credit Roll's
 * layout, and the further settings of Titles & Text.
 *
 * Names, settings, ranges and presets of Noise Texture and Credit Roll are VEGAS's, as BananaV's
 * panels list them (crates/effects/src/generators.rs, credit_roll.rs, GPL-3.0-or-later; see
 * THIRD_PARTY_NOTICES.md). The noise itself is SandBox's own: a gradient noise in three dimensions
 * on a lattice whose directions come from an integer hash, the same on every machine and on the
 * GPU. VEGAS's own lattice is not in SandBox, so a texture has the same character and settings as
 * VEGAS's but not its exact pattern.
 */

import type { ParamDef, Params } from './params.ts';

type RGBA = [number, number, number, number];
type Num = Extract<ParamDef, { type: 'number' }>;
const n = (id: string, label: string, min: number, max: number, step: number, digits: number, help?: string, extra: Partial<Num> = {}): Num => ({ id, label, type: 'number', min, max, step, digits, ...(help ? { help } : {}), ...extra });
const choice = (id: string, label: string, options: readonly (readonly [string, string])[], help?: string): ParamDef => ({ id, label, type: 'choice', options: options.map(([value, l]) => ({ value, label: l })), help });

export const NOISE_STYLES: readonly (readonly [string, string])[] = [['smooth', 'Fractal - smooth'], ['turbulent', 'Fractal - turbulent'], ['marble-light', 'Marble - light grain'], ['marble-heavy', 'Marble - heavy grain'], ['jagged', 'Jagged lines'], ['contours', 'Contours'], ['rings', 'Rings']];

export const NOISE_INFO = {
  name: 'Noise Texture',
  params: [
    choice('style', 'Noise style', NOISE_STYLES, 'How the noise is shaped: clouds, smoke, veins of marble, lines, contours or rings'),
    n('layers', 'Number of layers', 1, 5, 0.1, 2, 'How many layers of finer noise, each twice as fine; a part of one fades it in'),
    { id: 'swap', label: 'Swap colors', type: 'bool', help: 'Color 1 and Color 2 change places' },
    { id: 'color1', label: 'Color 1', type: 'color', help: 'The color of the noise\'s low values' },
    { id: 'color2', label: 'Color 2', type: 'color', help: 'The color of the noise\'s high values' },
    { id: 'frequency', label: 'Frequency', type: 'vector', components: [{ label: 'X', min: 0.001, max: 30, step: 0.1, digits: 3 }, { label: 'Y', min: 0.001, max: 30, step: 0.1, digits: 3 }], help: 'How many ripples across and down' },
    { id: 'offset', label: 'Offset', type: 'vector', components: [{ label: 'X', min: -5, max: 5, step: 0.01, digits: 3 }, { label: 'Y', min: -5, max: 5, step: 0.01, digits: 3 }], help: 'The pattern moved across and down' },
    n('progress', 'Progress', 0, 360, 1, 2, 'The pattern moved through its depth: animate it and the noise flows', { unit: '°' }),
    n('min', 'Min', 0, 1, 0.01, 3, 'The noise\'s value that takes Color 1'),
    n('max', 'Max', 0, 1, 0.01, 3, 'The noise\'s value that takes Color 2'),
    n('bias', 'Bias', -1, 1, 0.01, 3, 'Added to the noise: below 0 toward Color 1, above toward Color 2'),
    n('amplitude', 'Amplitude', 0, 10, 0.1, 3, 'The noise multiplied: more contrast between the colors'),
    n('grain', 'Grain (amplitude falloff)', 0, 1, 0.01, 3, 'How strong each finer layer is next to the one before'),
    n('seed', 'Seed', 0, 999_999, 1, 0, 'Another number, another pattern'),
  ] as ParamDef[],
  defaults: { style: 'smooth', layers: 3, swap: false, color1: [0, 0, 0, 1], color2: [1, 1, 1, 1], frequency: [10, 10], offset: [0, 0], progress: 0, min: 0, max: 1, bias: 0, amplitude: 1, grain: 0.5, seed: 1 } as Params,
};

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** One lattice corner's slope toward (x, y, z): one of sixteen directions, from the hash of its place. */
function corner(ix: number, iy: number, iz: number, x: number, y: number, z: number, seed: number): number {
  let h = (Math.imul(ix, 0x27d4eb2d) ^ Math.imul(iy, 0x165667b1) ^ Math.imul(iz, 0x9e3779b1) ^ Math.imul(seed, 0x85ebca77)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  const k = ((h ^ (h >>> 15)) >>> 0) & 15;
  const u = k < 8 ? x : y;
  const v = k < 4 ? y : k === 12 || k === 14 ? x : z;
  return (k & 1 ? -u : u) + (k & 2 ? -v : v);
}

/** Gradient noise in three dimensions, about −1 to 1. */
export function noise3(x: number, y: number, z: number, seed: number): number {
  const [i, j, k] = [Math.floor(x), Math.floor(y), Math.floor(z)];
  const [fx, fy, fz] = [x - i, y - j, z - k];
  const [u, v, w] = [fade(fx), fade(fy), fade(fz)];
  const c = (a: number, b: number, d: number) => corner(i + a, j + b, k + d, fx - a, fy - b, fz - d, seed);
  return lerp(lerp(lerp(c(0, 0, 0), c(1, 0, 0), u), lerp(c(0, 1, 0), c(1, 1, 0), u), v), lerp(lerp(c(0, 0, 1), c(1, 0, 1), u), lerp(c(0, 1, 1), c(1, 1, 1), u), v), w);
}

/** What the shader needs of a Noise Texture: style, layers, seed, grain | frequency, offset | depth, min, max, bias | amplitude. */
export function noiseNumbers(q: Params): { c1: RGBA; c2: RGBA; a: RGBA; b: RGBA; c: RGBA; amplitude: number } {
  const [c1, c2] = q.swap ? [q.color2, q.color1] : [q.color1, q.color2];
  const f = q.frequency as number[];
  const o = q.offset as number[];
  return {
    c1: c1 as RGBA, c2: c2 as RGBA,
    a: [Math.max(0, NOISE_STYLES.findIndex(([v]) => v === q.style)), num(q.layers, 3), Math.round(num(q.seed, 1)), num(q.grain, 0.5)],
    b: [f[0], f[1], o[0], o[1]],
    c: [num(q.progress) / 36, num(q.min), num(q.max, 1), num(q.bias)],
    amplitude: num(q.amplitude, 1),
  };
}

/** Noise Texture at a frame point (premultiplied). The colors mix premultiplied. */
export function noisePixel(q: Params, x: number, y: number, w: number, h: number): RGBA {
  const s = noiseNumbers(q);
  const [style, layers, seed, grain] = s.a;
  const px = (x / w - 0.5 + s.b[2]) * s.b[0];
  const py = (y / h - 0.5 + s.b[3]) * s.b[1];
  const folded = style === 1 || style === 2 || style === 3;
  let sum = 0;
  let total = 0;
  let amp = 1;
  for (let i = 0; i < 5; i++) {
    const part = Math.min(1, Math.max(0, layers - i));
    if (part <= 0) break;
    const k = 2 ** i;
    const v = noise3(px * k + i * 17.3, py * k + i * 9.1, s.c[0] * k + i * 3.7, seed);
    sum += (folded ? Math.abs(v) : v) * amp * part;
    total += amp * part;
    amp *= grain;
  }
  const t = sum / total;
  let v: number;
  if (style === 0) v = 0.5 + 0.75 * t;
  else if (style === 1) v = t * 1.6;
  else if (style === 2) v = 0.5 + 0.5 * Math.sin(px * 2 + t * 6);
  else if (style === 3) v = 0.5 + 0.5 * Math.sin(px * 2 + t * 18);
  else if (style === 4) v = (1 - Math.min(1, Math.abs(t) * 2.5)) ** 2;
  else if (style === 5) { const c = (0.5 + 0.75 * t) * 8; v = c - Math.floor(c); }
  else v = 0.5 + 0.5 * Math.sin((Math.hypot(px, py) + t * 1.5) * 2 * Math.PI);
  const [, min, max, bias] = s.c;
  const k = clamp01(max > min ? ((v - min) / (max - min)) * s.amplitude + bias : ((min + max) / 2) * s.amplitude + bias);
  const p = (c: RGBA): RGBA => [c[0] * c[3], c[1] * c[3], c[2] * c[3], c[3]];
  const [a, b] = [p(s.c1), p(s.c2)];
  return [0, 1, 2, 3].map((i) => a[i] + (b[i] - a[i]) * k) as RGBA;
}

// Color Gradient's points: five numbers each, the place (0 the gradient's start, 1 its end) and a color.

export const STOP = 5;
/** The color (straight) at place `t` between points. */
export function stopColor(stops: readonly number[], t: number): RGBA {
  const count = stops.length / STOP;
  let i = 0;
  while (i < count && stops[i * STOP] <= t) i++;
  const at = (k: number): RGBA => [stops[k * STOP + 1], stops[k * STOP + 2], stops[k * STOP + 3], stops[k * STOP + 4]];
  if (i === 0) return at(0);
  if (i === count) return at(count - 1);
  const [a, b] = [stops[(i - 1) * STOP], stops[i * STOP]];
  const u = b > a ? (t - a) / (b - a) : 1;
  const [c, d] = [at(i - 1), at(i)];
  return [0, 1, 2, 3].map((k) => c[k] + (d[k] - c[k]) * u) as RGBA;
}

// Credit Roll.

const WAYS_IN: readonly (readonly [string, string])[] = [['none', 'None'], ['fade', 'Fade in'], ['fast-fade', 'Fast fade in'], ['left', 'Enter from left'], ['right', 'Enter from right'], ['top', 'Enter from top'], ['bottom', 'Enter from bottom'], ['zoom', 'Zoom in'], ['wipe', 'Wipe in']];
const WAYS_OUT: readonly (readonly [string, string])[] = [['none', 'None'], ['fade', 'Fade out'], ['fast-fade', 'Fast fade out'], ['left', 'Exit to left'], ['right', 'Exit to right'], ['top', 'Exit to top'], ['bottom', 'Exit to bottom'], ['zoom', 'Zoom out'], ['wipe', 'Wipe out']];
const DISPLAY: readonly (readonly [string, string])[] = [['header', 'Up to the next header'], ['one', 'One line at a time'], ['pair', 'A header and a single line'], ['block', 'Up to the next header or single line']];
const CONNECTORS: readonly (readonly [string, string])[] = [['none', 'Spaces'], ['dots', 'Dots'], ['underline', 'Underline'], ['dashes', 'Dashes'], ['circles', 'Centered circles'], ['middots', 'Centered dots']];
const style = (id: string, label: string): ParamDef[] => [
  { id: `${id}Font`, label: `${label} font`, type: 'text', maxLength: 200, group: label },
  n(`${id}Size`, `${label} size`, 1, 1000, 1, 1, undefined, { unit: 'px', group: label }),
  { id: `${id}Bold`, label: `${label} bold`, type: 'bool', fixed: true, group: label },
  { id: `${id}Italic`, label: `${label} italic`, type: 'bool', fixed: true, group: label },
  { id: `${id}Color`, label: `${label} color`, type: 'color', group: label },
  n(`${id}Tracking`, `${label} tracking`, -0.5, 2, 0.01, 3, 'Space between the letters, in parts of the size', { group: label }),
  n(`${id}Above`, `${label} space above`, 0, 4, 0.05, 2, 'Room above each line, in parts of the size', { group: label }),
];
export const CREDIT_INFO = {
  name: 'Credit Roll',
  params: [
    { id: 'text', label: 'Credits', type: 'text', maxLength: 20_000, multiline: true, help: 'One entry a line. A line that begins with a space is a header, a tab (or two or more spaces) parts two columns, an empty line leaves room, // begins a comment' },
    choice('effect', 'Effect', [['scroll', 'Scrolling credits'], ['sequence', 'Timed sequence']], 'Scrolling: everything passes by over the event\'s length. Timed sequence: one group after another, each as long as the others'),
    choice('direction', 'Direction', [['up', 'Bottom to top'], ['down', 'Top to bottom']]),
    choice('wayIn', 'In (sequence)', WAYS_IN), choice('wayOut', 'Out (sequence)', WAYS_OUT), choice('display', 'Display (sequence)', DISPLAY, 'What is shown together'),
    n('left', 'Left margin', 0, 0.45, 0.01, 3, 'A part of the frame\'s width'), n('right', 'Right margin', 0, 0.45, 0.01, 3, 'A part of the frame\'s width'), n('top', 'Top (sequence)', 0, 0.9, 0.01, 3, 'Where the lines begin, a part of the frame\'s height'),
    { id: 'background', label: 'Background', type: 'color' },
    choice('headerAlign', 'Headers', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']]), choice('itemAlign', 'Single lines', [['left', 'Left'], ['center', 'Center'], ['right', 'Right']]),
    n('gap', 'Space between columns', 0, 0.8, 0.01, 3, 'A part of the width between the margins'), choice('connector', 'Connector', CONNECTORS, 'What fills the space between columns'),
    ...style('header', 'Header'), ...style('item', 'Line'), ...style('dual', 'Column'),
  ] as ParamDef[],
  defaults: {
    text: ' SANDBOX\nA sample credit roll\n\n Cast\nThe Cat\tHerself\nThe Dog\tHimself\n\n Music\nA Friend', effect: 'scroll', direction: 'up', wayIn: 'fade', wayOut: 'fade', display: 'header', left: 0.1, right: 0.1, top: 0.3,
    background: [0, 0, 0, 0], headerAlign: 'center', itemAlign: 'center', gap: 0.1, connector: 'none',
    headerFont: 'sans-serif', headerSize: 64, headerBold: true, headerItalic: false, headerColor: [1, 1, 1, 1], headerTracking: 0, headerAbove: 0.8,
    itemFont: 'sans-serif', itemSize: 44, itemBold: false, itemItalic: false, itemColor: [1, 1, 1, 1], itemTracking: 0, itemAbove: 0.3,
    dualFont: 'sans-serif', dualSize: 40, dualBold: false, dualItalic: false, dualColor: [1, 1, 1, 1], dualTracking: 0, dualAbove: 0.3,
  } as Params,
};

export type CreditLine = { kind: 'header' | 'item'; text: string } | { kind: 'dual'; text: string; right: string } | { kind: 'space' };
/** Credits typed as lines (VEGAS's text format): a leading space a header, a tab or a run of spaces two columns, // a comment, quotation marks round an entry keep its spaces. */
export function creditLines(text: string): CreditLine[] {
  const bare = (s: string) => { const t = s.trim(); return t.length >= 2 && t.startsWith('"') && t.endsWith('"') ? t.slice(1, -1) : t; };
  const out: CreditLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.trimStart().startsWith('//')) continue;
    if (!raw.trim()) { out.push({ kind: 'space' }); continue; }
    if (/^[ \t]/.test(raw) && !raw.startsWith('\t')) { out.push({ kind: 'header', text: bare(raw) }); continue; }
    const m = /^(.*?\S)?(?:\t+| {2,})(\S.*)$/.exec(raw);
    out.push(m ? { kind: 'dual', text: bare(m[1] ?? ''), right: bare(m[2]) } : { kind: 'item', text: bare(raw) });
  }
  while (out.length && out[out.length - 1].kind === 'space') out.pop();
  return out;
}

/** A timed sequence's groups: indices of the lines shown together. */
export function creditGroups(lines: readonly CreditLine[], display: string): number[][] {
  const out: number[][] = [];
  let now: number[] = [];
  let header = -1;
  const flush = () => { if (now.length) out.push(now); now = []; };
  lines.forEach((l, i) => {
    if (l.kind === 'space') return;
    if (display === 'one') { out.push([i]); return; }
    if (l.kind === 'header') { flush(); header = i; now = display === 'pair' ? [] : [i]; if (display === 'pair' && (lines[i + 1]?.kind ?? 'header') === 'header') out.push([i]); return; }
    if (display === 'pair') { out.push(header >= 0 ? [header, i] : [i]); return; }
    if (display === 'block' && l.kind === 'item' && now.length > (now[0] === header ? 1 : 0)) flush();
    now.push(i);
  });
  flush();
  return out;
}

// Titles & Text's further settings.

const vector = (id: string, label: string, min: number, max: number, step: number, digits: number, unit: string | undefined, help: string): ParamDef => ({ id, label, type: 'vector', help, components: ['X', 'Y'].map((l) => ({ label: l, min, max, step, digits, ...(unit ? { unit } : {}) })) });
export const TEXT_MORE: ParamDef[] = [
  n('tracking', 'Tracking', -0.5, 4, 0.01, 3, 'Space between the letters, in parts of the size'),
  n('lineSpacing', 'Line spacing', 0.2, 5, 0.05, 2, 'From one line to the next, in parts of the size'),
  vector('location', 'Location', -2, 3, 0.01, 3, undefined, 'Where the text\'s middle lies, as fractions of the picture from the top left'),
  n('textScale', 'Scale', 0, 20, 0.05, 3, 'The text enlarged about its location'),
  n('textRotation', 'Rotation', -3600, 3600, 1, 2, undefined, { unit: '°' }),
  n('textOpacity', 'Text opacity', 0, 1, 0.01, 1, undefined, { unit: '%', scale: 100 }),
  n('reveal', 'Shown letters', 0, 1, 0.01, 1, 'The share of the letters that is shown, from the first: animate it and the text types itself', { unit: '%', scale: 100 }),
  { id: 'background', label: 'Background', type: 'color' },
  n('outlineWidth', 'Outline width', 0, 200, 0.5, 1, undefined, { unit: 'px' }),
  { id: 'outlineColor', label: 'Outline color', type: 'color' },
  { id: 'shadow', label: 'Shadow', type: 'bool' },
  vector('shadowOffset', 'Shadow offset', -1000, 1000, 1, 1, 'px', 'How far right and down the shadow lies'),
  n('shadowBlur', 'Shadow blur', 0, 200, 0.5, 1, undefined, { unit: 'px' }),
  { id: 'shadowColor', label: 'Shadow color', type: 'color' },
];
export const TEXT_MORE_DEFAULTS: Params = {
  tracking: 0, lineSpacing: 1.2, location: [0.5, 0.5], textScale: 1, textRotation: 0, textOpacity: 1, reveal: 1, background: [0, 0, 0, 0], outlineWidth: 0, outlineColor: [0, 0, 0, 1], shadow: false, shadowOffset: [6, 6], shadowBlur: 6, shadowColor: [0, 0, 0, 0.75],
};
/** Whether a text has only the settings it had before 0.2.7 (it is then drawn exactly as it was). */
export const plainText = (q: Params): boolean => {
  const same = (id: string) => { const v = q[id]; const d = TEXT_MORE_DEFAULTS[id]; return v === undefined || (Array.isArray(v) && Array.isArray(d) ? v.length === d.length && v.every((x, i) => x === d[i]) : v === d); };
  return ['tracking', 'lineSpacing', 'location', 'textScale', 'textRotation', 'textOpacity', 'reveal', 'outlineWidth', 'shadow'].every(same) && ((q.background as number[] | undefined)?.[3] ?? 0) === 0;
};
