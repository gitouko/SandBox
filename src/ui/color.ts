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

/** The interface's backgrounds the accent is drawn against (see styles.css). */
export const SURFACES = { bg: [0x19, 0x1b, 0x1e] as Rgb, panel: [0x24, 0x27, 0x2b] as Rgb, panel2: [0x2c, 0x30, 0x35] as Rgb };
const WHITE: Rgb = [255, 255, 255];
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
 * Shades for any color. A dark or dull choice keeps its hue but is lightened where it is drawn as a
 * line or text on the dark panels, so focus and selection never disappear; a light one gets dark
 * text on its fills.
 */
export function accentShades(hex: string): AccentShades {
  const c = toRgb(normalizeHex(hex) ?? '#769ddc');
  const onFill = contrast(c, INK_DARK) >= contrast(c, WHITE) ? toHex(INK_DARK) : '#ffffff';
  // Hover moves away from the text color, so the label stays readable.
  const hover = toHex(onFill === '#ffffff' ? mix(c, [0, 0, 0], 0.15) : mix(c, WHITE, 0.18));
  let ink = c;
  for (let t = 0.1; contrast(ink, SURFACES.panel2) < 3 && t <= 1.0001; t += 0.1) ink = mix(c, WHITE, t);
  return { fill: toHex(c), onFill, hover, ink: toHex(ink), inkRgb: ink.map(Math.round).join(', ') };
}
