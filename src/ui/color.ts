/**
 * Interface color math (0.3.0): the accent the person chooses, read from text and turned into the
 * set of shades the interface draws with. Pure functions; `theme.ts` applies them to the page and to
 * canvas drawing. Contrast follows WCAG 2's relative luminance.
 */

export type Rgb = [number, number, number];

/**
 * A color typed as #rgb, #rrggbb (with or without #), rgb(r, g, b) or "r, g, b" (0–255), as
 * lower-case #rrggbb; null when it is not one.
 */
export function normalizeHex(text: string | null | undefined): string | null {
  if (typeof text !== 'string') return null;
  const t = text.trim().toLowerCase();
  let m = /^#?([0-9a-f]{6})$/.exec(t);
  if (m) return `#${m[1]}`;
  m = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(t);
  if (m) return `#${m[1]}${m[1]}${m[2]}${m[2]}${m[3]}${m[3]}`;
  m = /^(?:rgb\()?\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*[,\s]\s*(\d{1,3})\s*\)?$/.exec(t);
  if (m) {
    const c = [m[1], m[2], m[3]].map(Number);
    if (c.every((v) => v <= 255)) return toHex(c as Rgb);
  }
  return null;
}

export const toRgb = (hex: string): Rgb => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
export const toHex = (c: readonly number[]): string => `#${c.map((v) => Math.round(Math.min(255, Math.max(0, v))).toString(16).padStart(2, '0')).join('')}`;
export const mix = (a: Rgb, b: Rgb, t: number): Rgb => a.map((v, i) => v + (b[i] - v) * t) as Rgb;

export function luminance([r, g, b]: Rgb): number {
  const lin = (v: number) => { const s = v / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** The dark theme's backgrounds, which the accent is drawn against unless told otherwise. */
export const SURFACES = { bg: [0x19, 0x1b, 0x1e] as Rgb, panel: [0x24, 0x27, 0x2b] as Rgb, panel2: [0x2c, 0x30, 0x35] as Rgb };
const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
const INK_DARK: Rgb = [0x0f, 0x13, 0x19];

export interface AccentShades {
  /** The chosen color, for fills: primary buttons, checked boxes, the selected event. */
  fill: string;
  /** Text and icons on `fill`: near black or white, whichever reads better. */
  onFill: string;
  /** Fill when hovered. */
  hover: string;
  /** The accent as lines, text, focus rings and markers on the dark panels: lightened until it stands out (3:1). */
  ink: string;
  /** `ink`'s components, for translucent tints ("r, g, b"). */
  inkRgb: string;
}

/**
 * Shades for any color. A choice too near the panels keeps its hue but is moved toward the text's end
 * (lighter on a dark interface, darker on a light one) where it is drawn as a line or text, so focus
 * and selection never disappear; its fills get dark or light text, whichever reads better.
 */
export function accentShades(hex: string, on: readonly Rgb[] = [SURFACES.panel2], least = 3, pole: Rgb = WHITE): AccentShades {
  const c = toRgb(normalizeHex(hex) ?? '#769ddc');
  // (Of the grays in the middle, only full black reads well enough.)
  const onFill = Math.max(contrast(c, INK_DARK), contrast(c, WHITE)) < 4.5 ? '#000000' : contrast(c, INK_DARK) >= contrast(c, WHITE) ? toHex(INK_DARK) : '#ffffff';
  // Hover moves away from the text color, so the label stays readable.
  const hover = toHex(onFill === '#ffffff' ? mix(c, [0, 0, 0], 0.15) : mix(c, WHITE, 0.18));
  const ink = legible(c, on, least, pole);
  return { fill: toHex(c), onFill, hover, ink: toHex(ink), inkRgb: ink.map(Math.round).join(', ') };
}

/** `c`, moved toward `pole` in tenths until it stands out from every color of `on` by `least`:1. */
export function legible(c: Rgb, on: readonly Rgb[], least: number, pole: Rgb): Rgb {
  let out = c;
  for (let t = 0.1; on.some((s) => contrast(out, s) < least) && t <= 1.0001; t += 0.1) out = mix(c, pole, t);
  return out;
}

export type ThemeName = 'dark' | 'light' | 'custom' | 'system';

/** The dark theme's own values: SandBox's palette since 0.1.0. The other themes work each of these out from one background color. */
const DARK = {
  bg: '#191b1e', panel: '#24272b', panel2: '#2c3035', input: '#1e2124', line: '#383d44',
  /** Edges of what is typed in, and of boxes to check. */
  field: '#383d44', check: '#59616c', hover: '#31363c', hoverLine: '#4a5260',
  text: '#e5e7ea', dim: '#9aa1ab',
  /** Quieter than `dim`: scale labels; a mark that is off. */
  faint: '#6f7782', mid: '#8a929c', mark: '#5a606a',
  danger: '#d97b7b', warn: '#d9ad66', good: '#8fc79a', yes: '#8bc06a', alert: '#ff8a80', over: '#ff6b6b', caution: '#e0a030',
  goodLine: '#3d5a43', warnLine: '#5f5332', accentLine: '#34465f', dangerLine: '#5f3434',
  /** Thin lines between rows of a list. */
  rule: '#2c3035', ruleSoft: '#2a2e33',
  /** Sunk areas: scroll bars, meters; behind thumbnails; round the picture. */
  well: '#16181b', pit: '#111316', stage: '#121416', stageInk: '#e5e7ea', stageLine: '#5b636e', stageFrame: '#2c3035',
  scroll: '#3b4048', scrollHover: '#4b525c', thumb: '#3a4048', thumbHover: '#4b535d', thumbOff: '#2f343a', grip: '#5b636e',
  keyLeft: '#1b1d20', focusRow: '#23282f', active: '#2a2f35', dragging: '#2f3540', child: '#2f3a4a', selected: '#2b3647',
  knobLine: '#101214', fader: '#c8ccd2', faderLine: '#0d0f11', faderMark: '#6d737b',
  laneA: '#1c1f22', laneB: '#1a1c1f', markerBar: '#1f2226', marker: '#e8a63e', region: '#62a874', regionText: '#dcefe1', pick: '#ffe28c',
  /** Drawing boards of curves and meshes. */
  grid: '#555555', gridSoft: '#444444', gridInk: '#bbbbbb', gridPoint: '#dddddd', gridOn: '#ffffff',
};

export type Surfaces = { readonly [K in keyof typeof DARK]: string } & {
  /** What the browser's own controls and scroll bars go by. */
  scheme: 'dark' | 'light';
  /** The end of the scale the text is on. */
  pole: Rgb;
};

export const DARK_SURFACES: Surfaces = { ...DARK, scheme: 'dark', pole: WHITE };
/** The Light theme's background; its other colors are worked out like a custom one's. */
export const LIGHT_BACKGROUND = '#dcdfe4';

const gray = (c: Rgb): Rgb => { const l = luminance(c); const s = l <= 0.0031308 ? l * 12.92 : 1.055 * l ** (1 / 2.4) - 0.055; return [s * 255, s * 255, s * 255]; };

/**
 * Every surface and mark of the interface from one background color of any kind. The text is on the
 * side with more contrast, and the raised and sunk surfaces step in the direction that keeps it: lighter
 * where there is room, else darker. Text keeps 4.5:1 and what has to be seen to be used 3:1 on every
 * surface it is drawn on; the hue of warnings and marks bends toward the text's end for that.
 */
export function surfacesFrom(background: string): Surfaces {
  const bg = toRgb(normalizeHex(background) ?? DARK.bg);
  const light = contrast(bg, WHITE) < contrast(bg, BLACK);
  const [pole, far] = light ? [BLACK, WHITE] : [WHITE, BLACK];
  // Raised surfaces are lighter; not where white text would lose its contrast or white leaves no room.
  const up = light ? luminance(bg) < 0.86 : contrast(WHITE, mix(bg, WHITE, 0.14)) >= 5.4;
  const step = (t: number): Rgb => (up ? mix(bg, WHITE, light ? Math.min(1, t * 7) : t) : mix(bg, BLACK, light ? t * 0.8 : t * 1.4));
  const [panel, panel2, input, hover] = [step(0.05), step(0.085), step(0.022), step(0.115)];
  const surfaces = [bg, panel, panel2, input, hover];
  const soft: Rgb = light ? [0x1a, 0x1d, 0x22] : [0xe5, 0xe7, 0xea];
  const text = surfaces.every((s) => contrast(soft, s) >= 7) ? soft : pole;
  let dim = text;
  for (let t = 0.44; t > 0; t -= 0.02) { const c = mix(text, panel, t); if (surfaces.every((s) => contrast(c, s) >= 4.6)) { dim = c; break; } }
  const seen = (c: Rgb | string, least = 3.1, on: readonly Rgb[] = surfaces) => toHex(legible(typeof c === 'string' ? toRgb(c) : c, on, least, pole));
  // (A little over the aims of 4.5 and 3, which rounding to whole levels takes back.)
  const words = (onDark: string, onLight: string) => seen(light ? onLight : onDark, 4.6);
  // Between a surface and the text: lines and quiet marks.
  const ink = (t: number, from: Rgb = panel) => toHex(mix(from, text, t));
  // A surface that stands out for a state: toward the text, or away from it where the text would suffer.
  const tint = (t: number, from: Rgb = panel) => { const c = mix(from, text, t); return toHex(contrast(text, c) >= 4.6 ? c : mix(from, far, t)); };
  const sunk = (t: number) => mix(bg, BLACK, light ? t * 0.7 : t);
  // Round the picture no color, only its lightness: what surrounds a picture changes how its colors are seen.
  const stage = gray(mix(bg, BLACK, light ? 0.12 : 0.28));
  const stageInk: Rgb = contrast(stage, WHITE) >= contrast(stage, BLACK) ? (contrast(stage, soft) >= 6 && !light ? soft : WHITE) : contrast(stage, [0x14, 0x17, 0x1b]) >= 6 ? [0x14, 0x17, 0x1b] : BLACK;
  const board = mix(stage, stageInk, 0.36);
  const [laneA, laneB] = [step(0.018), step(0.006)];
  const line = seen(mix(panel, text, light ? 0.2 : 0.13), 1.35, [panel]);
  const edge = seen(mix(panel, text, 0.3), 3.1, [panel, input, panel2]);
  const [good, warn, danger] = [words('#8fc79a', '#1f7a3a'), words('#d9ad66', '#8a5a00'), words('#d97b7b', '#b42318')];
  return {
    bg: toHex(bg), panel: toHex(panel), panel2: toHex(panel2), input: toHex(input), line, field: edge, check: edge, hover: toHex(hover), hoverLine: ink(0.4),
    text: toHex(text), dim: toHex(dim), faint: seen(mix(dim, panel, 0.25), 4.6, [input, panel]), mid: seen(mix(dim, panel, 0.2)), mark: seen(mix(dim, panel, 0.4), 3.1, [input, panel2]),
    danger, warn, good, yes: words('#8bc06a', '#3f7d1f'), alert: words('#ff8a80', '#c62828'), over: words('#ff6b6b', '#d11a1a'), caution: words('#e0a030', '#9a5b00'),
    goodLine: toHex(mix(toRgb(good), panel, 0.5)), warnLine: toHex(mix(toRgb(warn), panel, 0.5)), accentLine: ink(0.35), dangerLine: toHex(mix(toRgb(danger), panel, 0.5)),
    rule: ink(light ? 0.11 : 0.06), ruleSoft: ink(light ? 0.09 : 0.05),
    well: toHex(contrast(text, sunk(0.1)) >= 4.6 ? sunk(0.1) : mix(bg, WHITE, 0.12)), pit: toHex(sunk(0.25)), stage: toHex(stage), stageInk: toHex(stageInk), stageLine: toHex(board), stageFrame: toHex(mix(stage, stageInk, 0.12)),
    scroll: seen(mix(bg, text, 0.3), 1.9, [bg]), scrollHover: seen(mix(bg, text, 0.45), 3, [bg]), thumb: seen(mix(sunk(0.1), text, 0.3), 1.9, [sunk(0.1)]), thumbHover: seen(mix(sunk(0.1), text, 0.45), 3, [sunk(0.1)]), thumbOff: ink(0.12, bg), grip: seen(mix(panel, text, 0.35)),
    keyLeft: toHex(input), focusRow: tint(0.07, input), active: tint(0.07), dragging: tint(0.13), child: ink(0.25), selected: tint(0.15),
    knobLine: toHex(mix(far, bg, 0.15)), fader: ink(0.8), faderLine: toHex(mix(far, bg, 0.15)), faderMark: ink(0.35),
    laneA: toHex(laneA), laneB: toHex(laneB), markerBar: toHex(step(0.03)), marker: seen(light ? '#c77700' : '#e8a63e', 3.1, [laneA, laneB, step(0.03)]), region: seen(light ? '#2f8a4a' : '#62a874', 3.1, [laneA, laneB, step(0.03)]), regionText: toHex(text), pick: seen(light ? '#b8860b' : '#ffe28c', 3.1, [input, panel2]),
    grid: toHex(mix(stage, stageInk, 0.32)), gridSoft: ink(0.22, input), gridInk: toHex(mix(stage, stageInk, 0.7)), gridPoint: toHex(text), gridOn: toHex(stageInk),
    scheme: light ? 'light' : 'dark', pole,
  };
}

/** The surfaces of a theme. `systemLight`: what the device asks for, for `system`. */
export function surfacesOf(theme: ThemeName, background: string, systemLight = false): Surfaces {
  if (theme === 'custom') return surfacesFrom(background);
  return theme === 'light' || (theme === 'system' && systemLight) ? LIGHT_SURFACES : DARK_SURFACES;
}

export const LIGHT_SURFACES: Surfaces = surfacesFrom(LIGHT_BACKGROUND);
