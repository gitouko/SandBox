/**
 * 0.2.6's video effects: thirty new ones and seventeen whose earlier versions are replaced by ones
 * with measured arithmetic (`REVISED_026`). Definitions only: kinds, names, controls, defaults,
 * the settings that follow each other. What they do is in `effects026.ts` (the passes and their
 * CPU reference) and `render/shaders026.ts`.
 *
 * Evidence. TV Simulator is measured against the owner's VEGAS Pro 18 renders of controlled
 * settings (docs/veg-format.md, "Research notes (0.2.6)"). The other effects follow BananaV
 * (GPL-3.0-or-later, revision b90f413), whose authors measured most of them on VEGAS's pictures;
 * what was taken from each of its files is listed in THIRD_PARTY_NOTICES.md. They were not
 * compared with VEGAS renders by SandBox, and their fidelity is reported so.
 */

import type { ParamDef, Params } from './params.ts';
import { INFO_024, type Info024 } from './effects024Info.ts';
import { amountFor, neutralOf, temperatureOf, yuv } from './colorMath026.ts';
import { SATURATION_MAX } from './secondary.ts';

export const KINDS_026 = [
  'tv-simulator-3', 'levels-2', 'color-corrector-2', 'chroma-keyer-2', 'sharpen-2', 'newsprint-2', 'film-effects-2',
  'color-balance', 'white-balance', 'saturation-adjust', 'lut-filter', 'lab-adjust', 'black-restore', 'broadcast-colors', 'fill-light', 'looks', 'denoise',
  'defocus', 'quick-blur', 'median', 'min-max', 'offset-wrap', 'black-bar-fill', 'lens-correction', 'tiny-planet',
  'add-noise', 'film-grain', 'glint', 'rays', 'mask-generator', 'layer-dimensionality', 'timecode',
  'mesh-warp', 'bezier-masking', 'color-match', 'flicker-control', 'color-grading',
  'swirl-2', 'pinch-punch-2', 'spherize-2', 'gradient-map-2', 'wave-2', 'bump-map-2', 'cookie-cutter-2', 'border-2', 'lens-flare-2', 'unsharp-mask-2',
] as const;
/** 0.2.7's Video FX, drawn the same way (format 13). */
export const VIDEO_KINDS_027 = ['scene-rotation', 'stitching'] as const;
/** 0.3.3's, drawn the same way (format 15): VEGAS's Color Corrector (Secondary). */
export const VIDEO_KINDS_033 = ['color-corrector-secondary-2'] as const;
export type Kind026 = (typeof KINDS_026)[number] | (typeof VIDEO_KINDS_027)[number] | (typeof VIDEO_KINDS_033)[number];
export const isKind026 = (k: string): k is Kind026 => (KINDS_026 as readonly string[]).includes(k) || (VIDEO_KINDS_027 as readonly string[]).includes(k) || (VIDEO_KINDS_033 as readonly string[]).includes(k);

/** Effects whose picture changes by itself: they get the seconds since their event's start, the ruler's time and the frame rate. */
export const CLOCK_KINDS: readonly string[] = ['tv-simulator-3', 'film-effects-2', 'add-noise', 'film-grain', 'timecode', 'flicker-control'];

/** Old kind → the kind that replaced it in 0.2.6. The old one still renders the projects that have it. */
export const REVISED_026: Readonly<Record<string, Kind026>> = {
  'tv-simulator': 'tv-simulator-3', 'tv-simulator-2': 'tv-simulator-3', levels: 'levels-2', 'color-corrector': 'color-corrector-2', 'chroma-keyer': 'chroma-keyer-2', sharpen: 'sharpen-2',
  newsprint: 'newsprint-2', 'film-effects': 'film-effects-2',
  // Compared with the owner's VEGAS render of THE EPICNESS OF FLIPPY, frame by frame (docs/veg-format.md).
  swirl: 'swirl-2', 'pinch-punch': 'pinch-punch-2', spherize: 'spherize-2', 'gradient-map': 'gradient-map-2', wave: 'wave-2', 'bump-map': 'bump-map-2', 'cookie-cutter': 'cookie-cutter-2',
  border: 'border-2', 'lens-flare': 'lens-flare-2', 'unsharp-mask': 'unsharp-mask-2',
  // 0.3.3: VEGAS's controls and BananaV's measured processing, where 0.2.4's was SandBox's own HSL selection.
  'color-corrector-secondary': 'color-corrector-secondary-2',
};

const N = (id: string, label: string, min: number, max: number, digits: number, help?: string, extra: Partial<ParamDef> = {}): ParamDef =>
  ({ id, label, type: 'number', min, max, step: digits === 0 ? 1 : 10 ** -digits, digits, ...(help ? { help } : {}), ...extra } as ParamDef);
const POINT = (id: string, label: string, help: string, lo = -2, hi = 3): ParamDef =>
  ({ id, label, type: 'vector', components: [{ label: 'X', min: lo, max: hi, step: 0.001, digits: 4 }, { label: 'Y', min: lo, max: hi, step: 0.001, digits: 4 }], help });
const VEC = (id: string, label: string, names: string[], min: number, max: number, digits: number, help: string): ParamDef =>
  ({ id, label, type: 'vector', components: names.map((l) => ({ label: l, min, max, step: 10 ** -digits, digits })), help });
const COLOR = (id: string, label: string, help?: string): ParamDef => ({ id, label, type: 'color', ...(help ? { help } : {}) });
const CHOICE = (id: string, label: string, options: readonly (readonly [string, string])[], help?: string): ParamDef =>
  ({ id, label, type: 'choice', options: options.map(([value, l]) => ({ value, label: l })), ...(help ? { help } : {}) });
const BOOL = (id: string, label: string, help?: string): ParamDef => ({ id, label, type: 'bool', ...(help ? { help } : {}) });
/** An effect of 0.2.4 with the same controls, some explained anew. */
const withHelp = (kind: keyof typeof INFO_024, help: Record<string, string>): Info024 => ({ ...INFO_024[kind], params: INFO_024[kind].params.map((d) => (help[d.id] ? { ...d, help: help[d.id] } : d)) });
/** Puts parameters under a heading in the effect's window. */
const G = (group: string, ...defs: ParamDef[]): ParamDef[] => defs.map((d) => ({ ...d, group }));
const DEG = { unit: '°' } as Partial<ParamDef>;
const PC = { unit: '%' } as Partial<ParamDef>;
const HUE = { ...DEG, cyclic: true } as Partial<ParamDef>;
const FROM_TOP_LEFT = 'as fractions of the frame, from the top left';

export const TONES = [['highlights', 'Highlights'], ['midtones', 'Midtones'], ['shadow', 'Shadow']] as const;
export const ALL_TONES = [...TONES, ['all', 'All']] as const;
export const LEVELS_CHANNELS = [['all', 'All'], ['red', 'Red'], ['green', 'Green'], ['blue', 'Blue'], ['alpha', 'Alpha']] as const;
export const LOOKS = [['none', 'None'], ['restored', 'Restored'], ['bleach-bypass', 'Bleach Bypass'], ['cross-process', 'Cross Process'], ['warm-summer', 'Warm Summer'], ['cold-night', 'Cold Night'], ['faded-film', 'Faded Film'],
  ['high-contrast', 'High Contrast'], ['noir', 'Noir'], ['two-strip', 'Two-Strip Color'], ['neon', 'Neon']] as const;
export const IRISES = [['circle', 'Circle'], ['pentagon', 'Pentagon'], ['hexagon', 'Hexagon'], ['heptagon', 'Heptagon'], ['octagon', 'Octagon']] as const;
/** Dual Fish Eye Stitching's orientations, in VEGAS's order (0.2.7). */
export const ORIENTATIONS = [['0', '0°'], ['-90', '−90°'], ['180', '180°'], ['90', '90°']] as const;
export const WRAPS = [['repeat', 'Repeat'], ['mirror', 'Mirror'], ['off', 'Off']] as const;
export const MASK_SOURCES = [['luminance', 'Luminance'], ['red', 'Red'], ['green', 'Green'], ['blue', 'Blue'], ['alpha', 'Alpha']] as const;
export const NEWSPRINTS = [['color', 'Color'], ['monochrome', 'Monochrome'], ['offset', 'Offset color']] as const;
export const PARTICLES = [['dust', 'Dust'], ['flicker', 'Flicker'], ['hair', 'Hair'], ['jitter', 'Jitter'], ['scratches', 'Scratches']] as const;
export const SHADOWS = [['none', 'None'], ['drop', 'Drop'], ['inner', 'Inner']] as const;
export const GLOWS = [['none', 'None'], ['outer', 'Outer'], ['inner', 'Inner'], ['edge', 'Edge'], ['dual', 'Dual']] as const;
export const TIMECODES = [['time', 'Time'], ['seconds', 'Seconds'], ['time-frames', 'Time & Frames'], ['frames', 'Absolute Frames'], ['feet16', 'Feet and Frames 16mm (40 fpf)'], ['feet35', 'Feet and Frames 35mm (16 fpf)'],
  ['smpte-ivtc', 'SMPTE Film Sync IVTC (23.976 fps, Video)'], ['smpte-24', 'SMPTE Film Sync (24 fps, Film)'], ['smpte-25', 'SMPTE EBU (25 fps, Video)'], ['smpte-ndf', 'SMPTE Non-Drop (29.97 fps, Video)'],
  ['smpte-df', 'SMPTE Drop (29.97 fps, Video)'], ['smpte-30', 'SMPTE 30 (30 fps, Audio)']] as const;
export const ACROSS = [['left', 'Left'], ['middle', 'Middle'], ['right', 'Right']] as const;
export const DOWN = [['top', 'Top'], ['middle', 'Middle'], ['bottom', 'Bottom']] as const;
const MASK_MODES = [['disabled', 'Disabled'], ['effect', 'Effect'], ['source', 'Source'], ['show', 'Show mask only']] as const;
export const EFFECT_MASKS = [['rectangle', 'Rectangle'], ['bar', 'Bar'], ['wipe', 'Wipe'], ['ellipse', 'Ellipse']] as const;
export const MASK_SHAPES = [['oval', 'Oval'], ['rectangle', 'Rectangle'], ['diamond', 'Diamond'], ['curve', 'Curve']] as const;
export const FEATHER_STYLES = [['in', 'In'], ['out', 'Out'], ['both', 'Both']] as const;
export const BEZIER_MASKS = 5;
export const WHEELS_026 = [['low', 'Low'], ['mid', 'Mid'], ['high', 'High']] as const;
/** Most cells one side of Mesh Warp's grid has. VEGAS allows 60; this many points still animate and save well. */
export const MESH_MOST = 24;

/** The Mask group of Glint and Rays. */
const maskGroup = (): ParamDef[] => G('Mask',
  CHOICE('maskMode', 'Mask mode', MASK_MODES, 'Where the mask works: not at all, on the effect, on the lights it starts from, or shown alone'),
  CHOICE('maskType', 'Mask type', EFFECT_MASKS, 'The mask\'s shape'),
  N('maskProgress', 'Progress', 0, 100, 2, 'How far the wipe has gone, or how big the shape is (50: its size)', PC),
  N('maskSoftness', 'Softness', 0, 100, 2, 'How softly the mask\'s edge goes over', PC),
  N('maskWidth', 'Width', 0, 100, 2, 'The shape\'s width, of the frame\'s', PC),
  N('maskHeight', 'Height', 0, 100, 2, 'The shape\'s height (the bar\'s thickness), of the frame\'s', PC),
  N('maskCornerRadius', 'Corner radius', 0, 100, 2, 'The rectangle\'s corners rounded', PC),
  POINT('maskPosition', 'Position', `The mask's middle, ${FROM_TOP_LEFT}`),
  N('maskAngle', 'Angle', 0, 360, 2, 'The mask turned', HUE),
  N('maskStrength', 'Strength', 0, 100, 2, 'How much the mask holds the effect back', PC));
const MASK_DEFAULTS: Params = { maskMode: 'disabled', maskType: 'rectangle', maskProgress: 50, maskSoftness: 0, maskWidth: 50, maskHeight: 50, maskCornerRadius: 0, maskPosition: [0.5, 0.5], maskAngle: 0, maskStrength: 100 };

/** A straight line from (0, 0) to (1, 1), and the flat one the HSL curves start from, as stride-6 curve values. */
const STRAIGHT = [0, 0, -0.2, 0, 0.2, 0.2, 1, 1, -0.2, -0.2, 0.2, 0];
const FLAT = [0, 0.5, -0.2, 0, 0.2, 0, 1, 0.5, -0.2, 0, 0.2, 0];
const CURVE = (id: string, label: string, help: string, xUnit = 'in', yUnit = 'out'): ParamDef => ({ id, label, type: 'curve', stride: 6, x: [0, 1], y: [0, 1], minPoints: 2, maxPoints: 32, pinned: true, xUnit, yUnit, digits: 3, help });

export const GRADE_WHEELS = [['lift', 'Lift', -1, 1, 0], ['gamma', 'Gamma', 0, 5, 1], ['gain', 'Gain', 0, 2, 1], ['offset', 'Offset', -1, 1, 0]] as const;
export const GRADE_RANGES = [['shadows', 'Shadows'], ['midtones', 'Midtones'], ['highlights', 'Highlights'], ['master', 'Offset']] as const;
export const GRADE_CURVES = [['curveR', 'Red'], ['curveG', 'Green'], ['curveB', 'Blue'], ['curveY', 'All']] as const;
export const HSL_CURVES = [['hueHue', 'Hue by hue', 'hue', 'turn'], ['hueSat', 'Saturation by hue', 'hue', 'sat'], ['hueLum', 'Luminance by hue', 'hue', 'lum'], ['satSat', 'Saturation by saturation', 'sat', 'sat'], ['satLum', 'Luminance by saturation', 'sat', 'lum'], ['lumSat', 'Saturation by luminance', 'lum', 'sat']] as const;
const RGBY = ['Red', 'Green', 'Blue', 'Y'];

/** The grid at rest of `nx` × `ny` cells: each point's place (across, down), row by row from the top. */
export function meshAtRest(nx: number, ny: number): number[] {
  const out: number[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) out.push(i / nx, j / ny);
  return out;
}

const LIKE_VEGAS_LEVELS: ParamDef[] = [
  CHOICE('channel', 'Channel', LEVELS_CHANNELS, 'What is remapped'),
  N('inputStart', 'Input start', 0, 1, 3, 'Values up to this become Output start'),
  N('inputEnd', 'Input end', 0, 1, 3, 'Values from this up become Output end'),
  N('outputStart', 'Output start', 0, 1, 3),
  N('outputEnd', 'Output end', 0, 1, 3),
  N('gamma', 'Gamma', 0.45, 5, 3, 'The curve between them: above 1 brighter, below 1 darker, straight near black as VEGAS\'s'),
];

/** Settings of the Mesh Warp's own editor, not of its picture. */
const DRAG_AID = 'It only says how the mesh follows a point you drag; the picture has nothing of it';

export const INFO_026: Record<Kind026, Info024> = {
  'tv-simulator-3': {
    name: 'TV Simulator',
    params: [
      N('detailZoom', 'Detail zoom', 0, 1, 3, 'How large the screen\'s stripes and lines are, how broad the tears and how fast the roll'),
      N('apertureGrill', 'Aperture grill', 0, 1, 3, 'How visible the red, green and blue stripes are'),
      N('interlacing', 'Interlacing', 0, 1, 3, 'How visible the horizontal lines are'),
      N('lineSync', 'Line sync', 0, 1, 3, 'Below 1 the lines are torn across'),
      N('verticalSync', 'Vertical sync', 0, 1, 3, 'Below 1 the picture rolls, faster and faster toward 0'),
      N('scanPhasing', 'Scan phasing', 0, 1, 3, 'A bright band running down the screen: this is its speed (0: none)'),
      N('phosphorescence', 'Phosphorescence', 0, 1, 3, 'The phosphors\' glow: dark parts lifted, blue most'),
      N('static', 'Static', 0, 1, 3, 'Snow, as with poor reception'),
    ],
    defaults: { detailZoom: 0.2, apertureGrill: 0.32, interlacing: 0.66, lineSync: 1, verticalSync: 1, scanPhasing: 0.15, phosphorescence: 0.5, static: 0 },
  },
  'levels-2': { name: 'Levels', params: LIKE_VEGAS_LEVELS, defaults: { channel: 'all', inputStart: 0, inputEnd: 1, outputStart: 0, outputEnd: 1, gamma: 1 } },
  'color-corrector-2': {
    name: 'Color Corrector',
    params: [
      ...WHEELS_026.flatMap(([id, label]) => G(label,
        N(`${id}Angle`, `${label} angle`, 0, 360, 2, 'The hue added, as a vectorscope shows it (red at 103°, green at 241°, blue at 347°)', HUE),
        N(`${id}Magnitude`, `${label} magnitude`, 0, 1, 3, 'How much of it: the square counts, as in VEGAS'))),
      ...G('Light and color',
        N('saturation', 'Saturation', 0, 3, 3, '0 leaves grays, 1 the colors as they are'),
        N('gamma', 'Gamma', 0.01, 10, 3, 'Above 1 brighter, below 1 darker, black and white kept'),
        N('gain', 'Gain', 0, 10, 3, 'Multiplies the light'),
        N('offset', 'Offset', -254, 254, 2, 'Added to the light, in 8-bit steps')),
    ],
    defaults: { lowAngle: 0, lowMagnitude: 0, midAngle: 0, midMagnitude: 0, highAngle: 0, highMagnitude: 0, saturation: 1, gamma: 1, gain: 1, offset: 0 },
  },
  'chroma-keyer-2': {
    name: 'Chroma Keyer',
    params: [
      COLOR('color', 'Color', 'The color made transparent'),
      N('low', 'Low threshold', 0, 1, 3, 'Colors this near the key or nearer are transparent'),
      N('high', 'High threshold', 0, 1, 3, 'Colors this far from the key or farther are opaque'),
      N('blur', 'Blur amount', 0, 1, 3, 'How much the mask\'s edges are blurred'),
      BOOL('showMask', 'Show mask only', 'The mask alone: white where the picture stays'),
    ],
    defaults: { color: [0.094118, 0.278431, 0.945098, 1], low: 0, high: 1, blur: 0, showMask: false },
  },
  'sharpen-2': { name: 'Sharpen', params: [N('amount', 'Amount', 0, 1, 3, 'Edges and detail made crisper, in VEGAS\'s steps')], defaults: { amount: 0.5 } },
  'newsprint-2': {
    name: 'Newsprint',
    params: [
      N('dotSize', 'Dot size', 0, 1, 3, 'How big the printing dots are: cells of 3 pixels plus a twentieth of the longer side at 1. Under 0.15 the picture shows through'),
      CHOICE('type', 'Type', NEWSPRINTS, 'Dots of each place\'s own color, black dots by its brightness, or three inks a little apart, as an offset press prints'),
    ],
    defaults: { dotSize: 0.25, type: 'color' },
  },
  'film-effects-2': {
    name: 'Film Effects',
    params: [
      N('grain', 'Grain', 0, 1, 3, 'How grainy the film is'),
      N('tint', 'Tint', 0, 1, 3, 'How far the picture\'s colors go toward Color'),
      COLOR('color', 'Color', 'The film\'s tone'),
      BOOL('grayscale', 'Convert to grayscale', 'Black and white film: each pixel the average of its colors'),
      ...G('Particles',
        BOOL('particles', 'Enable particles', 'Marks of old film over the picture'),
        CHOICE('type', 'Type', PARTICLES, 'Specks of dust, the light flickering, hairs, the picture shaking, or scratches (SandBox\'s own drawing: VEGAS\'s was not measured)'),
        N('amount', 'Amount', 0, 1, 3, 'How many marks, or how strong')),
    ],
    defaults: { grain: 0.15, tint: 0.35, color: [0.352941, 0.717647, 0.74902, 1], grayscale: true, particles: false, type: 'dust', amount: 0 },
  },
  'color-balance': {
    name: 'Color Balance',
    params: [
      N('red', 'Red', -0.5, 0.5, 3, 'Toward red (above 0) or away from it'),
      N('green', 'Green', -0.5, 0.5, 3, 'Toward green or away from it'),
      N('blue', 'Blue', -0.5, 0.5, 3, 'Toward blue or away from it'),
      CHOICE('type', 'Type', TONES, 'Which tones move most'),
      BOOL('preserve', 'Preserve luminosity', 'Each slider takes half its move from the other two colors, so the brightness stays'),
    ],
    defaults: { red: 0, green: 0, blue: 0, type: 'midtones', preserve: true },
  },
  'white-balance': {
    name: 'White Balance',
    params: [
      COLOR('neutral', 'Neutral color', 'What should be gray; it sets the temperature, the tint and the amount'),
      N('temperature', 'Temperature', 1700, 15000, 0, 'The light\'s color temperature', { unit: 'K', step: 50 } as Partial<ParamDef>),
      N('tint', 'Tint', -100, 100, 2, 'The light toward green or magenta'),
      N('amount', 'Amount of correction', 0, 1, 3, 'How far the colors move against the light (set by the light when it changes)'),
      N('brightness', 'Brightness', 0, 4, 3, 'Multiplies the light'),
      BOOL('equalize', 'Equalize histogram', 'Each color channel stretched over the whole range it has in the frame, then red and green held under blue, as VEGAS does'),
    ],
    defaults: { neutral: [0.5, 0.5, 0.5, 1], temperature: 5999, tint: 10, amount: 0, brightness: 1, equalize: false },
  },
  'saturation-adjust': {
    name: 'Saturation Adjust',
    params: [
      N('amount', 'Amount', -1, 1, 3, 'How much colors as saturated as Center change: −1 takes the color away, 1 doubles it'),
      N('center', 'Center', 0, 1, 3, 'The saturation Amount works on'),
      N('spread', 'Spread', 0, 1, 3, 'How wide the range round Center is'),
      N('low', 'Low', -1, 1, 3, 'How much less saturated colors change'),
      N('high', 'High', -1, 1, 3, 'How much more saturated colors change'),
    ],
    defaults: { amount: 0, center: 0.5, spread: 0.5, low: 0, high: 0 },
  },
  'lut-filter': {
    name: 'LUT Filter',
    params: [
      { id: 'lut', label: 'Table', type: 'lut', help: 'A .cube file from this computer (3D up to 65 points a side, or 1D). Its numbers are kept in the project; the file is not needed again' },
      CHOICE('interpolation', 'Interpolation', [['linear', 'Linear (good)'], ['tetrahedral', 'Tetrahedral (best)']], 'How colors between the table\'s points are worked out'),
      N('strength', 'Strength', 0, 1, 3, 'How much of the table\'s colors shows'),
    ],
    defaults: { lut: '', interpolation: 'linear', strength: 1 },
  },
  'lab-adjust': {
    name: 'LAB Adjust',
    params: [
      N('lightness', 'Lightness', 0, 2, 3, 'The lightness times this'),
      N('channelA', 'Channel a', -1, 1, 3, 'Toward green (below 0) or magenta'),
      N('channelB', 'Channel b', -1, 1, 3, 'Toward blue (below 0) or yellow'),
      BOOL('invert', 'Invert luminance', 'The lightness turned round, the colors kept'),
      N('desaturate', 'Desaturate', 0, 1, 3, '1 takes all the color away'),
    ],
    defaults: { lightness: 1, channelA: 0, channelB: 0, invert: false, desaturate: 0 },
  },
  'black-restore': { name: 'Black Restore', params: [N('threshold', 'Threshold', 0, 1, 4, 'Pixels whose red, green and blue are all at or under it become black')], defaults: { threshold: 0 } },
  'broadcast-colors': {
    name: 'Broadcast Colors',
    params: [
      ...G('Luma',
        N('lumaMin', 'Luma min', -8, 40, 2, 'The lowest luminance kept', { unit: 'IRE' } as Partial<ParamDef>), N('lumaMinSmooth', 'Luma min smoothness', 0, 1, 3, '0 cuts at the value; more bends toward it'),
        N('lumaMax', 'Luma max', 60, 110, 2, 'The highest luminance kept', { unit: 'IRE' } as Partial<ParamDef>), N('lumaMaxSmooth', 'Luma max smoothness', 0, 1, 3)),
      ...G('Chroma', N('chromaMax', 'Chroma max', 0, 148, 2, 'The most color kept, peak to peak', { unit: 'IRE' } as Partial<ParamDef>), N('chromaSmooth', 'Chroma smoothness', 0, 1, 3)),
      ...G('Composite',
        N('compositeMin', 'Composite min', -47, -8, 2, 'The lowest luminance less color kept', { unit: 'IRE' } as Partial<ParamDef>), N('compositeMinSmooth', 'Composite min smoothness', 0, 1, 3),
        N('compositeMax', 'Composite max', 100, 148, 2, 'The highest luminance plus color kept', { unit: 'IRE' } as Partial<ParamDef>), N('compositeMaxSmooth', 'Composite max smoothness', 0, 1, 3)),
      BOOL('setup', '7.5 IRE setup', 'Black at 7.5 IRE, as NTSC video in the United States'),
      BOOL('studio', 'Studio RGB (16 to 235)', 'Black is 16 and white 235'),
    ],
    defaults: { lumaMin: -8, lumaMinSmooth: 0, lumaMax: 110, lumaMaxSmooth: 0, chromaMax: 148, chromaSmooth: 0, compositeMin: -47, compositeMinSmooth: 0, compositeMax: 148, compositeMaxSmooth: 0, setup: true, studio: true },
  },
  'fill-light': {
    name: 'Fill Light',
    params: [
      N('hue', 'Hue', 0, 360, 2, 'The hue Tint brings into the light', HUE),
      N('strength', 'Strength', 0, 100, 2, 'How much light is added', PC),
      N('bias', 'Bias', -100, 100, 2, 'Which tones get most of it: below 0 darker, above 0 lighter', PC),
      N('tint', 'Tint', 0, 100, 2, 'How much of the hue the light takes', PC),
      N('softness', 'Softness', 0, 100, 2, 'How far the light spreads round the dark parts', PC),
    ],
    defaults: { hue: 33.42, strength: 52.13, bias: 0, tint: 0, softness: 3.33 },
  },
  looks: {
    name: 'Looks',
    params: [CHOICE('look', 'Look', LOOKS, 'A film\'s, a genre\'s or a style\'s colors (BananaV\'s looks, not VEGAS\'s tables)'), N('strength', 'Strength', 0, 1, 3, 'How strong the look is')],
    defaults: { look: 'none', strength: 1 },
  },
  denoise: {
    name: 'Denoise',
    params: [
      N('luminance', 'Luminance', 0, 100, 2, 'How much brightness noise is smoothed (useful up to about 20)'),
      N('chrominance', 'Chrominance', 0, 100, 2, 'How much color noise is smoothed'),
      N('amount', 'Sharpening', 0, 1, 3, 'How much the result is sharpened'),
    ],
    defaults: { luminance: 3, chrominance: 3, amount: 0 },
  },
  defocus: {
    name: 'Defocus',
    params: [
      N('radius', 'Radius', 0, 10, 2, 'The iris\'s radius, in hundredths of the longer side', PC),
      CHOICE('iris', 'Iris shape', IRISES, 'The shape of the blooms of light'),
      N('orientation', 'Orientation', 0, 360, 2, 'The iris turned', HUE),
      N('curvature', 'Disc curvature', -100, 100, 2, 'Below 0 the blooms\' rim is brighter, above 0 their middle', PC),
      N('threshold', 'Bloom threshold', 50, 100, 2, 'How bright a light must be to bloom', PC),
      N('strength', 'Bloom strength', 1, 50, 2, 'How bright the brightest lights bloom'),
      BOOL('reduceFlicker', 'Reduce flicker', 'The picture smoothed a little first'),
    ],
    defaults: { radius: 5.6, iris: 'circle', orientation: 0, curvature: 0, threshold: 94.97, strength: 10.51, reduceFlicker: false },
  },
  'quick-blur': { name: 'Quick Blur', params: [N('blend', 'Blend amount', 0, 1, 3, 'How much of the picture averaged over 3 × 3 pixels shows')], defaults: { blend: 1 } },
  median: {
    name: 'Median',
    params: [
      N('rangeX', 'Horizontal range', 0, 1, 3, 'How far across each pixel\'s area reaches: 1 is a twentieth of the longer side each way'),
      N('rangeY', 'Vertical range', 0, 1, 3, 'How far up and down it reaches'),
      N('offset', 'Offset', 0, 1, 3, 'Which of the area\'s values is taken: 0 the darkest, 0.5 the middle one, 1 the brightest'),
      BOOL('circular', 'Circular area processing', 'A round area instead of a rectangle'),
    ],
    defaults: { rangeX: 0.1, rangeY: 0.1, offset: 0.5, circular: false },
  },
  'min-max': {
    name: 'Min and Max',
    params: [
      CHOICE('operation', 'Operation', [['minimum', 'Minimum'], ['maximum', 'Maximum']], 'Each pixel takes its area\'s darkest or its brightest value'),
      N('rangeX', 'Horizontal range', 0, 1, 3, 'How far across each pixel\'s area reaches: 1 is a twentieth of the longer side each way'),
      N('rangeY', 'Vertical range', 0, 1, 3, 'How far up and down it reaches'),
      BOOL('circular', 'Circular area processing', 'A round area instead of a rectangle'),
    ],
    defaults: { operation: 'maximum', rangeX: 0.08, rangeY: 0.08, circular: false },
  },
  'offset-wrap': {
    name: 'Offset and Wrap',
    params: [
      VEC('offset', 'Offset', ['X', 'Y'], -1000, 1000, 4, 'How far the picture moves right and down: 1 is the frame\'s width (or height)'),
      N('count', 'Count', 0, 50, 3, 'How many times the picture fits across'),
      CHOICE('wrapX', 'Horizontal wrap', WRAPS, 'Past the left and right edges: the picture repeated, mirrored or nothing'),
      CHOICE('wrapY', 'Vertical wrap', WRAPS, 'Past the top and bottom edges'),
    ],
    defaults: { offset: [0, 0], count: 1, wrapX: 'repeat', wrapY: 'repeat' },
  },
  'black-bar-fill': {
    name: 'Black Bar Fill',
    params: [
      ...G('Foreground', POINT('location', 'Location', `Where the picture's middle is, ${FROM_TOP_LEFT}`), N('scale', 'Scale', 0.01, 10, 3, 'The picture\'s size'), N('shadow', 'Shadow blur', 0, 1, 3, 'How soft and wide its shadow is (0: none)')),
      ...G('Background', POINT('backLocation', 'Background location', `Where the enlarged picture's middle is, ${FROM_TOP_LEFT}`), N('backScale', 'Background scale', 0.01, 10, 3, 'The enlarged picture\'s size'), N('blur', 'Background blur', 0, 1, 3, 'How blurred it is')),
    ],
    defaults: { location: [0.5, 0.5], scale: 1, shadow: 0.2, backLocation: [0.5, 0.5], backScale: 3.185, blur: 0.071 },
  },
  'lens-correction': {
    name: 'Lens Correction',
    params: [
      CHOICE('model', 'Model', [['ptlens', 'ptLens'], ['polynomial', 'Polynomial']], 'How k1, k2 and k3 bend the picture: the PanoTools polynomial a, b, c of the distance, or 1 + k1 r² + k2 r⁴ + k3 r⁶'),
      POINT('center', 'Distortion center', `For a lens that is off center, ${FROM_TOP_LEFT}`, 0, 1),
      N('k1', 'Radial distortion k1', -1, 1, 5), N('k2', 'Radial distortion k2', -1, 1, 5), N('k3', 'Radial distortion k3', -1, 1, 5),
      N('scale', 'Scale', 0.1, 10, 3, 'The corrected picture\'s size'),
      BOOL('show', 'Show distortion', 'Leaves the picture and draws over it the grid the settings bend, to match the curved lines that were filmed. It is part of the picture: turn it off to render'),
    ],
    defaults: { model: 'ptlens', center: [0.5, 0.5], k1: 0, k2: 0, k3: 0, scale: 1, show: false },
  },
  'color-corrector-secondary-2': {
    name: 'Color Corrector (Secondary)',
    // Its fields show every digit, as VEGAS's do.
    params: ([
      { id: 'chrominance', label: 'Chrominance', type: 'vector', wheel: true, help: 'The color added to what the limits pick: its hue (the angle, as a vectorscope shows it: red at 103°, green at 241°, blue at 347°) and how much of it (the magnitude)',
        components: [{ label: 'Angle', min: 0, max: 360, step: 0.1, digits: 1, unit: '°' }, { label: 'Magnitude', min: 0, max: 1, step: 0.001, digits: 3 }] },
      N('rotateHue', 'Rotate hue', 0, 360, 1, 'Turns the hues of what the limits pick, in degrees around the vectorscope', HUE),
      N('saturation', 'Saturation', 0, 10, 3, 'The strength of the picked colors: 0 leaves grays, 1 the colors as they are', { slider: [0, 3] }),
      N('gamma', 'Gamma', 0.01, 10, 3, 'The brightness of what the limits pick: above 1 brighter, below 1 darker', { slider: [0.01, 2] }),
      N('gain', 'Gain', 0, 10, 3, 'Multiplies the light of what the limits pick', { slider: [0, 2] }),
      N('offset', 'Offset', -254, 254, 1, 'Adds to the brightness of what the limits pick, in 8-bit steps'),
      N('alpha', 'Alpha', 0, 1, 3, 'How opaque what the limits pick stays: 0 makes it see-through'),
      BOOL('showMask', 'Show mask', 'Shows what the limits pick in white, the rest in black'),
      BOOL('invertMask', 'Invert mask', 'Corrects what the limits leave out instead'),
      ...G('Limit luminance',
        BOOL('lumaEnable', 'Limit luminance', 'Picks by brightness'),
        N('lumaLow', 'Luminance low', 0, 255, 1, 'The darkest luminance picked (0–255)', { short: 'Low' }),
        N('lumaHigh', 'Luminance high', 0, 255, 1, 'The lightest luminance picked (0–255)', { short: 'High' }),
        N('lumaSmooth', 'Luminance smooth', 0, 255, 1, 'How far beyond the range the pick fades away', { short: 'Smooth' })),
      ...G('Limit saturation',
        BOOL('satEnable', 'Limit saturation', 'Picks by how saturated the colors are'),
        N('satLow', 'Saturation low', 0, SATURATION_MAX, 1, 'The least saturation picked (162: pure red\'s)', { short: 'Low' }),
        N('satHigh', 'Saturation high', 0, SATURATION_MAX, 1, 'The most saturation picked (162: pure red\'s)', { short: 'High' }),
        N('satSmooth', 'Saturation smooth', 0, SATURATION_MAX, 1, 'How far beyond the range the pick fades away', { short: 'Smooth' })),
      ...G('Limit hue',
        BOOL('hueEnable', 'Limit hue', 'Picks by hue'),
        N('hueCenter', 'Hue center', 0, 360, 1, 'The hue in the middle of the range, in degrees around the vectorscope', { ...HUE, short: 'Center' }),
        N('hueWidth', 'Hue width', 0, 360, 1, 'How wide the range of hues is, in degrees', { ...DEG, short: 'Width' }),
        N('hueSmooth', 'Hue smooth', 0, 180, 1, 'How many degrees beyond the range the pick fades away', { ...DEG, short: 'Smooth' })),
    ] as ParamDef[]).map((d) => (d.type === 'number' ? { ...d, digitsKept: true } : d)),
    defaults: {
      chrominance: [0, 0], rotateHue: 0, saturation: 1, gamma: 1, gain: 1, offset: 0, alpha: 1, showMask: false, invertMask: false,
      lumaEnable: true, lumaLow: 0, lumaHigh: 255, lumaSmooth: 0, satEnable: true, satLow: 0, satHigh: SATURATION_MAX, satSmooth: 0, hueEnable: true, hueCenter: 180, hueWidth: 360, hueSmooth: 0,
    },
  },
  'scene-rotation': {
    name: 'Scene Rotation',
    params: [
      N('xAngle', 'X angle', -360, 360, 2, 'Turns the 360° picture\'s view up or down', DEG),
      N('yAngle', 'Y angle', -360, 360, 2, 'Turns it left or right', DEG),
      N('zAngle', 'Z angle', -360, 360, 2, 'Tilts it about the line of sight', DEG),
      CHOICE('stereo', 'Stereoscopic 3D', [['none', 'None'], ['top-bottom', 'Top and bottom'], ['side-by-side', 'Side by side']], 'Two eyes\' pictures in one frame: each half is turned on its own'),
    ],
    defaults: { xAngle: 0, yAngle: 0, zAngle: 0, stereo: 'none' },
  },
  stitching: {
    name: 'Dual Fish Eye Stitching',
    params: [
      N('fov', 'Field of view', 180, 220, 2, 'How wide each fish-eye lens sees: past 180° the two overlap and are blended there', DEG),
      CHOICE('orientLeft', 'Left fisheye', ORIENTATIONS, 'How the circle on the left half (the back lens) is turned in the footage'),
      CHOICE('orientRight', 'Right fisheye', ORIENTATIONS, 'How the circle on the right half (the front lens) is turned in the footage'),
      BOOL('falloffUse', 'Remove vignetting', 'Brightens the circles\' darker rims'),
      N('falloffFactor', 'Intensity', 0, 100, 2, 'The most the rims are brightened'),
      N('falloffRange', 'Range', 0, 100, 2, 'How far in from each circle\'s rim, in percent of its radius'),
      N('center', 'Center', 0, 10, 2, 'How far each circle\'s middle lies off its half\'s middle'),
      N('narrowing', 'Radius', 70, 100, 2, 'Each circle\'s radius, in percent'),
      N('rotation', 'Rotation', -100, 100, 2, 'The turn between both circles, in hundredths of a degree'),
    ],
    defaults: { fov: 180, orientLeft: '0', orientRight: '0', falloffUse: true, falloffFactor: 20, falloffRange: 40, center: 0, narrowing: 100, rotation: 0 },
  },
  'tiny-planet': {
    name: 'Tiny Planet',
    params: [
      N('latitude', 'Latitude', -18000, 18000, 2, 'The sphere turned up or down: 0 looks at the floor, 90 at the horizon, 180 at the sky', DEG),
      N('longitude', 'Longitude', -36000, 36000, 2, 'The sphere turned left or right', DEG),
      N('z', 'Z', 0.1, 10000, 2, 'How near the sphere is: more shows less of it, bigger'),
    ],
    defaults: { latitude: 0, longitude: 0, z: 20 },
  },
  'add-noise': {
    name: 'Add Noise',
    params: [
      N('level', 'Noise level', 0, 1, 3, 'How strong the noise is'),
      BOOL('monochromatic', 'Monochromatic', 'The same noise in red, green and blue'),
      BOOL('gaussian', 'Gaussian noise', 'Spread as a bell curve instead of evenly'),
      BOOL('animate', 'Animate', 'New noise in every frame'),
    ],
    defaults: { level: 0.5, monochromatic: true, gaussian: false, animate: true },
  },
  'film-grain': {
    name: 'Film Grain',
    params: [
      N('amount', 'Amount', 0, 1, 3, 'How strong the grain is'),
      N('granularity', 'Granularity', 0, 1, 3, 'How big the grains are: at 0 a 240th of the height'),
      N('chromaticity', 'Chromaticity', 0, 1, 3, '0 the same grain for every color, 1 each color its own'),
    ],
    defaults: { amount: 0.312, granularity: 0.14, chromaticity: 0 },
  },
  glint: {
    name: 'Glint',
    params: [
      N('threshold', 'Threshold', 0, 100, 2, 'How bright a part must be to glint', PC), N('boost', 'Boost', 0, 100, 2, 'How bright the glints are', PC),
      N('radiusX', 'Horizontal radius', 0, 100, 2, 'How far the streaks reach across (100: a quarter of the width)', PC), N('radiusY', 'Vertical radius', 0, 100, 2, 'How far they reach up and down', PC),
      N('hue', 'Hue', 0, 360, 2, 'The streaks\' color', HUE), N('hueSweep', 'Hue sweep', -240, 240, 2, 'How far the color turns along them', DEG), N('saturation', 'Saturation', 0, 100, 2, 'How colored they are', PC),
      N('orientation', 'Orientation', 0, 360, 2, 'The streaks turned', HUE), N('streaks', 'Streaks', 1, 8, 0, 'How many lines of light cross at each glint'),
      BOOL('reduceFlicker', 'Reduce flicker', 'The picture smoothed a little first'), BOOL('effectOnly', 'Effect only', 'The glints without the picture'),
      ...maskGroup(),
    ],
    defaults: { threshold: 75, boost: 50, radiusX: 40, radiusY: 40, hue: 200, hueSweep: 60, saturation: 30, orientation: 45, streaks: 2, reduceFlicker: false, effectOnly: false, ...MASK_DEFAULTS },
  },
  rays: {
    name: 'Rays',
    params: [
      BOOL('keyAlpha', 'Key alpha channel', 'The rays start from the picture\'s alpha, not its brightness'),
      N('threshold', 'Threshold', 0, 100, 2, 'How bright a part must be to send rays', PC), N('amount', 'Amount', 0, 100, 2, 'How long the rays are, of the way to the light', PC),
      POINT('position', 'Position', `Where the light is, ${FROM_TOP_LEFT}`), N('aspect', 'Aspect', 0.25, 4, 3, 'The rays longer across (above 1) or up and down'),
      N('boost', 'Boost', -100, 100, 2, 'How bright the rays are'), N('peak', 'Peak', 0, 100, 2, 'How bright they may get at most', PC), N('noise', 'Noise', 0, 100, 2, 'Rays of uneven strength round the light', PC),
      N('hue', 'Hue', 0, 360, 2, 'The rays\' color', HUE), N('hueSweep', 'Hue sweep', -240, 240, 2, 'How far the color turns along them', DEG), N('saturation', 'Saturation', 0, 100, 2, 'How colored they are', PC),
      N('quality', 'Quality', 0, 1, 3, 'How many readings make each ray'),
      BOOL('reduceFlicker', 'Reduce flicker', 'The picture smoothed a little first'), BOOL('effectOnly', 'Effect only', 'The rays without the picture'),
      ...maskGroup(),
    ],
    defaults: { keyAlpha: false, threshold: 50, amount: 50, position: [0.5, 0.5], aspect: 1, boost: 25, peak: 100, noise: 0, hue: 40, hueSweep: 0, saturation: 0, quality: 1, reduceFlicker: false, effectOnly: false, ...MASK_DEFAULTS },
  },
  'mask-generator': {
    name: 'Mask Generator',
    params: [
      CHOICE('type', 'Type', MASK_SOURCES, 'What the mask is made of'), BOOL('invert', 'Invert', 'The values turned round first'),
      N('lowIn', 'Low in', 0, 1, 3, 'Values up to this give Low out'), N('highIn', 'High in', 0, 1, 3, 'Values from this up give High out'),
      N('lowOut', 'Low out', 0, 1, 3), N('highOut', 'High out', 0, 1, 3),
    ],
    defaults: { type: 'luminance', invert: false, lowIn: 0, highIn: 1, lowOut: 0, highOut: 1 },
  },
  'layer-dimensionality': {
    name: 'Layer Dimensionality',
    params: [
      ...G('Shadow', CHOICE('shadow', 'Shadow type', SHADOWS, 'Dropped behind the picture, or cast inside its edge as if it were a hole'), N('shadowHeight', 'Shadow height', 0, 1, 3, 'How far away from the light it falls'), N('shadowBlur', 'Shadow blur', 0, 1, 3), N('shadowOpacity', 'Shadow opacity', 0, 1, 3)),
      ...G('Glow', CHOICE('glow', 'Glow type', GLOWS, 'Round the picture, inside its edge, hugging the edge, or round and inside'), N('glowAmount', 'Glow amount', 0, 1, 3), COLOR('glowColor', 'Glow color')),
      ...G('Emboss',
        N('foreground', 'Foreground', -1, 1, 3, 'The picture raised (above 0) or pressed in'), N('background', 'Background', -1, 1, 3, 'What is round it raised or pressed in'),
        N('intensity', 'Light intensity', 0, 1, 3), N('ambience', 'Light ambience', 0, 1, 3), N('roundness', 'Roundness', 0, 1, 3, 'The bevel hard (0) or round'), N('shininess', 'Shininess', 0, 1, 3)),
      N('opacity', 'Foreground opacity', 0, 1, 3, 'The picture itself, without its shadow and glow'),
      { id: 'light', label: 'Light location', type: 'vector', components: [{ label: 'X', min: -3, max: 3, step: 0.01, digits: 3 }, { label: 'Y', min: -3, max: 3, step: 0.01, digits: 3 }, { label: 'Height', min: 0, max: 6, step: 0.01, digits: 3 }], help: 'Where the light is: across and up (−3 and 3 are the frame\'s edges), and how high' },
    ],
    defaults: { shadow: 'drop', shadowHeight: 0.02, shadowBlur: 0.2, shadowOpacity: 1, glow: 'none', glowAmount: 0.15, glowColor: [1, 0, 0, 1], foreground: 0, background: 0, intensity: 0.5, ambience: 0.1, roundness: 0.14, shininess: 0.5, opacity: 1, light: [-1, 1, 3] },
  },
  timecode: {
    name: 'Timecode',
    params: [
      CHOICE('format', 'Format', TIMECODES, 'How the ruler\'s time is written'), CHOICE('horizontal', 'Horizontal', ACROSS), CHOICE('vertical', 'Vertical', DOWN),
      N('width', 'Width', 0.05, 5, 3, 'The text\'s and box\'s width'), N('height', 'Height', 0.05, 5, 3, 'Their height'),
    ],
    defaults: { format: 'smpte-df', horizontal: 'right', vertical: 'bottom', width: 1, height: 1 },
  },
  'mesh-warp': {
    name: 'Mesh Warp',
    params: [
      { id: 'mesh', label: 'Mesh', type: 'mesh', help: 'Drag a point; the picture follows. Double-click puts a point back' },
      N('gridX', 'Grid size in X', 1, MESH_MOST, 0, 'Cells across (a change puts the mesh on the new grid)', { steps: true }), N('gridY', 'Grid size in Y', 1, MESH_MOST, 0, 'Cells down', { steps: true }),
      BOOL('enable', 'Enable warp effect'),
      { ...N('elasticity', 'Elasticity', 0, 3, 3, 'How strongly a dragged point pulls the others along (by their distance)'), fixed: DRAG_AID }, { ...BOOL('fixedBorder', 'Fixed border points', 'The border\'s points stay where they are'), fixed: DRAG_AID },
    ],
    defaults: { mesh: meshAtRest(8, 8), gridX: 8, gridY: 8, enable: true, elasticity: 0, fixedBorder: false },
  },
  'bezier-masking': {
    name: 'Bézier Masking',
    params: [
      BOOL('invert', 'Invert', 'What is outside the masks shows instead'), N('blend', 'Blend', 0, 1, 3, 'Brings back what the masks leave out'),
      ...Array.from({ length: BEZIER_MASKS }, (_, k) => k + 1).flatMap((n) => G(`Mask ${n}`,
        BOOL(`enable${n}`, `Enable ${n}`), CHOICE(`type${n}`, `Type ${n}`, MASK_SHAPES, 'An oval, a rectangle, a diamond, or the curve drawn below'),
        N(`width${n}`, `Width ${n}`, 0, 10, 4, 'Of the frame\'s width'), N(`height${n}`, `Height ${n}`, 0, 10, 4, 'Of the frame\'s height'), N(`angle${n}`, `Angle ${n}`, -3600, 3600, 2, 'Turned clockwise', DEG),
        POINT(`location${n}`, `Location ${n}`, `The mask's middle, ${FROM_TOP_LEFT}`), N(`opacity${n}`, `Opacity ${n}`, 0, 1, 3), N(`feather${n}`, `Feather ${n}`, 0, 100, 2, 'Of the frame\'s shorter side', PC),
        CHOICE(`featherStyle${n}`, `Feather style ${n}`, FEATHER_STYLES, 'Into the shape, out of it, or both ways'),
        { id: `curve${n}`, label: `Curve ${n}`, type: 'path', help: 'The closed curve Type "Curve" uses, in the mask\'s own box. Click to add a point, drag a point or its handles' } as ParamDef)),
    ],
    defaults: {
      invert: false, blend: 0,
      ...Object.fromEntries(Array.from({ length: BEZIER_MASKS }, (_, k) => k + 1).flatMap((n) => [[`enable${n}`, n === 1], [`type${n}`, 'rectangle'], [`width${n}`, 0.5], [`height${n}`, 0.5], [`angle${n}`, 0], [`location${n}`, [0.5, 0.5]], [`opacity${n}`, 1], [`feather${n}`, 0], [`featherStyle${n}`, 'both'], [`curve${n}`, []]])),
    },
  },
  'color-match': {
    name: 'Color Match',
    params: [
      BOOL('matchBrightness', 'Match brightness', 'The lightness is matched too, not only the colors'), N('strength', 'Strength', 0, 1, 3),
      ...G('Source image (the colors to have)', VEC('sourceMean', 'Source mean', ['L', 'a', 'b'], -128, 128, 3, 'The mean color of the source image in CIE L*a*b*'), VEC('sourceSpread', 'Source spread', ['L', 'a', 'b'], 0, 128, 3, 'How far its colors spread')),
      ...G('Target image (a sample of this picture)', VEC('targetMean', 'Target mean', ['L', 'a', 'b'], -128, 128, 3, 'The mean color of the target image'), VEC('targetSpread', 'Target spread', ['L', 'a', 'b'], 0, 128, 3, 'How far its colors spread')),
    ],
    defaults: { matchBrightness: false, strength: 1, sourceMean: [50, 0, 0], sourceSpread: [0, 0, 0], targetMean: [50, 0, 0], targetSpread: [0, 0, 0] },
  },
  'flicker-control': {
    name: 'Flicker Control',
    params: [
      CHOICE('mode', 'Mode', [['reduction', 'Reduction'], ['addition', 'Addition']], 'Take a flicker away by mixing neighbouring frames, or add one'),
      N('window', 'Analysis window', 0, 8, 0, 'How many frames round each frame are mixed in (Reduction). VEGAS allows 60; each one is read and drawn again here', { steps: true } as Partial<ParamDef>),
      N('sensitivity', 'Sensitivity', 0, 1, 3, 'Reduction: how much the frames round it count. Addition: how strong the flicker is'),
      N('frequency', 'Flicker frequency', 0, 120, 3, 'Addition: how many times a second the light pulses; 1 and below a random flicker', { unit: 'Hz' } as Partial<ParamDef>),
      CHOICE('type', 'Type', ALL_TONES, 'The tones it works on'), BOOL('mask', 'Show mask only', 'How much it changed: white a fifth of the range or more'),
    ],
    defaults: { mode: 'reduction', window: 2, sensitivity: 1, frequency: 55, type: 'all', mask: false },
  },
  'color-grading': {
    name: 'Color Grading',
    params: [
      ...G('Color wheels', ...GRADE_WHEELS.map(([id, label, lo, hi]) => VEC(id, label, RGBY, lo, hi, 3, id === 'lift' ? 'Raises the dark end, white kept' : id === 'gamma' ? 'The middle tones' : id === 'gain' ? 'Multiplies' : 'Adds'))),
      ...G('RL color wheels', ...GRADE_RANGES.map(([id, label]) => VEC(id, label, RGBY, -1, 1, 3, 'This range of tones moved, per channel and all together')), N('lowThreshold', 'Low threshold', 0, 1, 3, 'Where the shadows end'), N('highThreshold', 'High threshold', 0, 1, 3, 'Where the highlights begin')),
      ...G('Input', N('temperature', 'Temperature', -5000, 5000, 1, 'Warmer or cooler', { step: 50 } as Partial<ParamDef>), N('tint', 'Tint', -100, 100, 2), N('inMin', 'Levels in min', 0, 1, 3), N('inMax', 'Levels in max', 0, 1, 3), N('outMin', 'Levels out min', 0, 1, 3), N('outMax', 'Levels out max', 0, 1, 3)),
      ...G('Adjust', N('exposure', 'Exposure', -5, 5, 3, 'In stops'), N('brightness', 'Brightness', -1, 1, 3), N('contrast', 'Contrast', -1, 0.99, 3), N('contrastCenter', 'Contrast center', 0, 1, 3), N('saturation', 'Saturation', 0, 3, 3), N('hue', 'Hue', -1, 1, 3, 'Turns of the color wheel'), N('sat', 'HSL saturation', 0, 3, 3), N('val', 'HSL lightness', 0, 3, 3)),
      ...G('Color curves', ...GRADE_CURVES.map(([id, label]) => CURVE(id, `${label} curve`, 'Tone by tone'))),
      ...G('HSL curves', ...HSL_CURVES.map(([id, label, x, y]) => CURVE(id, label, 'In the middle nothing changes', x, y))),
      ...G('Look LUT', { id: 'lut', label: 'Look LUT', type: 'lut', help: 'A .cube table used after everything else; kept in the project' }, N('lutStrength', 'Look LUT strength', 0, 1, 3)),
    ],
    defaults: {
      ...Object.fromEntries(GRADE_WHEELS.map(([id, , , , rest]) => [id, [rest, rest, rest, rest]])), ...Object.fromEntries(GRADE_RANGES.map(([id]) => [id, [0, 0, 0, 0]])), lowThreshold: 0.25, highThreshold: 0.5,
      temperature: 0, tint: 0, inMin: 0, inMax: 1, outMin: 0, outMax: 1, exposure: 0, brightness: 0, contrast: 0, contrastCenter: 0.5, saturation: 1, hue: 0, sat: 1, val: 1,
      ...Object.fromEntries(GRADE_CURVES.map(([id]) => [id, STRAIGHT])), ...Object.fromEntries(HSL_CURVES.map(([id]) => [id, FLAT])), lut: '', lutStrength: 1,
    },
  },
  // Ten effects of earlier versions with VEGAS's arithmetic (0.2.6): their controls stay.
  'swirl-2': withHelp('swirl', { amount: 'How much it twists: above 0 clockwise, below 0 the other way (1: 15 radians in the middle, nearly two and a half turns)' }),
  'pinch-punch-2': INFO_024['pinch-punch'],
  'spherize-2': {
    name: 'Spherize',
    params: [POINT('center', 'Center', FROM_TOP_LEFT), N('amount', 'Amount', -1, 1, 3, 'Above 0 bulges out, below 0 pinches in'), N('width', 'Horizontal size', 0, 1, 3, 'The area\'s width as a fraction of the picture\'s'),
      N('height', 'Vertical size', 0, 1, 3, 'The area\'s height as a fraction of the picture\'s (not used when Proportional)'), BOOL('proportional', 'Proportional', 'The height follows the width (Vertical is not used)')],
    defaults: { center: [0.5, 0.5], amount: 1, width: 1, height: 1, proportional: true },
  },
  'gradient-map-2': INFO_024['gradient-map'],
  'wave-2': withHelp('wave', { verticalWaves: 'Half waves down the picture: they move its rows across', horizontalWaves: 'Half waves across the picture: they move its columns up and down', verticalAmplitude: '1 is the picture\'s width', horizontalAmplitude: '1 is the picture\'s height' }),
  'bump-map-2': {
    name: 'Bump Map',
    params: [
      CHOICE('light', 'Light', [['directional', 'Directional'], ['spotlight', 'Spotlight'], ['omni', 'Omnidirectional']]),
      VEC('source', 'Light source', ['X', 'Y', 'Z'], -10, 10, 3, 'In half the frame\'s longer side, from its middle; up and toward you positive'),
      VEC('destination', 'Aimed at', ['X', 'Y'], -10, 10, 3, 'Spotlight: where it points, in the same units'),
      N('intensity', 'Intensity', 0, 1, 3), N('focus', 'Focus', 0, 1, 3, 'Spotlight: how wide its beam is (1: 45°)'), N('ambience', 'Ambience', 0, 1, 3, 'Light everywhere'), N('shininess', 'Shininess', 0, 1, 3, 'How sharp the highlights are'),
      N('height', 'Bump height', 0, 1, 3), CHOICE('channel', 'Bump channel', [['red', 'Red'], ['green', 'Green'], ['blue', 'Blue'], ['alpha', 'Alpha']]), BOOL('whiteIsHigh', 'White is high'),
    ],
    defaults: { light: 'directional', source: [-1, 1, 3], destination: [0, 0], intensity: 0.25, focus: 0.5, ambience: 0.1, shininess: 0.5, height: 0.5, channel: 'green', whiteIsHigh: true },
  },
  'cookie-cutter-2': withHelp('cookie-cutter', { size: 'A circle\'s radius as a share of the frame\'s diagonal; the other shapes follow it', border: 'The border\'s width, inside the edge: 1 is half the frame\'s width', feather: '1 is a third of the frame\'s width' }),
  'border-2': withHelp('border', { size: 'The border\'s width on every side: 1 is half the frame\'s width (Beveled: a pyramid)', angle: 'Beveled: where the light comes from, clockwise from the top' }),
  'lens-flare-2': INFO_024['lens-flare'],
  'unsharp-mask-2': withHelp('unsharp-mask', { radius: 'The blur\'s reach as a share of the frame\'s longer side', threshold: 'What ends up this near the blurred picture stays as it was' }),
};

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const round = (v: number, n = 1e6) => Math.round(v * n) / n;

/** Settings that follow another the user changed (White Balance's light, Mesh Warp's grid). See `linkedParams`. */
export function linked026(kind: string, before: Params, patch: Params): Params {
  if (kind === 'white-balance') {
    if (patch.neutral !== undefined) {
      const c = (patch.neutral as number[]).slice(0, 3) as [number, number, number];
      const light = temperatureOf(c);
      return light ? { ...patch, temperature: round(light[0], 1e3), tint: round(light[1], 1e3), amount: round(amountFor(c)) } : patch;
    }
    if (patch.temperature !== undefined || patch.tint !== undefined) {
      const c = neutralOf(num(patch.temperature ?? before.temperature, 5999), num(patch.tint ?? before.tint, 10));
      return { ...patch, neutral: [...c.map((v) => round(Math.min(1, v))), 1], amount: round(amountFor(c)) };
    }
  }
  if (kind === 'mesh-warp' && (patch.gridX !== undefined || patch.gridY !== undefined)) {
    const nx = Math.max(1, Math.round(num(patch.gridX ?? before.gridX, 8)));
    const ny = Math.max(1, Math.round(num(patch.gridY ?? before.gridY, 8)));
    return { ...patch, gridX: nx, gridY: ny, mesh: remesh(before.mesh as number[], num(before.gridX, 8), num(before.gridY, 8), nx, ny) };
  }
  return patch;
}

/**
 * A mesh on a grid of nx × ny cells: itself where it has that many points, else read off its own grid,
 * which is the one of its number of points whose shape at rest it is nearest to (0.3.4: a grid with
 * keyframes of its own).
 */
export function fitMesh(mesh: readonly number[], nx: number, ny: number): readonly number[] {
  const points = mesh.length / 2;
  if (points === (nx + 1) * (ny + 1)) return mesh;
  let best: [number, number] | null = null;
  let least = Infinity;
  for (let a = 1; a < points; a++) {
    if (points % (a + 1)) continue;
    const b = points / (a + 1) - 1;
    if (b < 1) continue;
    const rest = meshAtRest(a, b);
    const off = rest.reduce((s, v, i) => s + (v - mesh[i]) ** 2, 0);
    if (off < least) { least = off; best = [a, b]; }
  }
  return best ? remesh(mesh, best[0], best[1], nx, ny) : mesh;
}

/** A mesh of nx × ny cells read off another: each new point where the old mesh puts it. */
export function remesh(mesh: readonly number[], nx: number, ny: number, mx: number, my: number): number[] {
  if (mesh.length !== 2 * (nx + 1) * (ny + 1)) return meshAtRest(mx, my);
  const out: number[] = [];
  for (let j = 0; j <= my; j++) for (let i = 0; i <= mx; i++) {
    const u = (i / mx) * nx;
    const v = (j / my) * ny;
    const a = Math.min(nx - 1, Math.floor(u));
    const b = Math.min(ny - 1, Math.floor(v));
    for (let k = 0; k < 2; k++) {
      const at = (c: number, r: number) => mesh[2 * (r * (nx + 1) + c) + k];
      const top = at(a, b) + (at(a + 1, b) - at(a, b)) * (u - a);
      const low = at(a, b + 1) + (at(a + 1, b + 1) - at(a, b + 1)) * (u - a);
      out.push(round(top + (low - top) * (v - b), 1e9));
    }
  }
  return out;
}

/**
 * 0.2.4's Color Corrector (Secondary) in VEGAS's controls: its selected color's hue (Y′UV's angle) with
 * its HSL hue range doubled as the width, its HSL saturation and lightness ranges on VEGAS's scales, its
 * one smoothness spread as it was (a sixth of a turn of hue, a tenth of the other ranges), its corrections
 * (Offset from fractions to 8-bit steps). The two select by different measures, so this is near, not equal.
 */
function secondaryFrom024(q: Params): Params {
  const n = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  const sm = Math.min(1, Math.max(0, n(q.smoothness, 0.3)));
  const sel = Array.isArray(q.select) ? q.select.map((v) => n(v, 0)) : [1, 0, 0];
  const [, u, v] = yuv(sel);
  const range = Math.min(180, Math.max(0, n(q.hueRange, 25)));
  const r1 = (x: number) => Math.round(x * 10) / 10;
  const hue: Params = Math.hypot(u, v) > 1e-6 ? { hueEnable: true, hueCenter: r1(((Math.atan2(v, u) * 180) / Math.PI + 360) % 360), hueWidth: r1(2 * range), hueSmooth: r1(Math.min(180, 60 * sm)) } : { hueEnable: false };
  const band = (lo: unknown, hi: unknown, scale: number, d: [number, number]) => [r1(Math.min(1, Math.max(0, n(lo, d[0]))) * scale), r1(Math.min(1, Math.max(0, n(hi, d[1]))) * scale), r1(0.1 * sm * scale)];
  const [lumaLow, lumaHigh, lumaSmooth] = band(q.lumMin, q.lumMax, 255, [0.05, 0.95]);
  const [satLow, satHigh, satSmooth] = band(q.satMin, q.satMax, SATURATION_MAX, [0.15, 1]);
  return {
    chrominance: [0, 0], rotateHue: r1((((n(q.hueShift, 0) % 360) + 360) % 360)), saturation: Math.min(10, Math.max(0, n(q.saturation, 1))), gamma: Math.min(10, Math.max(0.01, n(q.gamma, 1))),
    gain: Math.min(10, Math.max(0, n(q.gain, 1))), offset: r1(Math.min(254, Math.max(-254, n(q.offset, 0) * 255))), alpha: 1, showMask: q.showMask === true, invertMask: q.invert === true,
    lumaEnable: true, lumaLow, lumaHigh, lumaSmooth, satEnable: true, satLow, satHigh, satSmooth, ...hue,
  };
}

/** A retired effect's settings for its 0.2.6 version; the controls are the same ones except where noted. */
export function upgraded026(kind: string, q: Params): { kind: Kind026; params: Params; keys: boolean } | null {
  const to = REVISED_026[kind];
  if (!to) return null;
  // 0.2.4's Secondary picked by HSL near a chosen color: the nearest limits in VEGAS's, without keyframes.
  if (kind === 'color-corrector-secondary') return { kind: to, keys: false, params: secondaryFrom024(q) };
  // 0.2.4's TV Simulator had other controls: the nearest values, without keyframes.
  if (kind === 'tv-simulator') return { kind: to, keys: false, params: { interlacing: num(q.stripes), static: num(q.noise), lineSync: Math.max(0, 1 - num(q.jitter)), verticalSync: Math.max(0, 1 - Math.abs(num(q.roll)) / 2), phosphorescence: num(q.glow), apertureGrill: 0, scanPhasing: 0 } };
  if (kind === 'film-effects') {
    // It had a strength for each kind of mark; VEGAS's has one kind at a time: the strongest stays.
    const marks = [['dust', num(q.specks)], ['scratches', num(q.lines)], ['flicker', num(q.flicker)], ['jitter', num(q.jitter)]] as [string, number][];
    const [type, amount] = marks.reduce((a, b) => (b[1] > a[1] ? b : a));
    return { kind: to, keys: false, params: { grain: num(q.grain), tint: num(q.tintAmount), color: q.tint ?? [0.75, 0.62, 0.45, 1], grayscale: q.grayscale === true, particles: amount > 0, type, amount } };
  }
  return { kind: to, keys: true, params: { ...q } };
}
