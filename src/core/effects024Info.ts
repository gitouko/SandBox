/**
 * 0.2.4's nineteen video effects: their definitions (kinds, names, controls,
 * defaults). The values the GPU receives and the CPU reference are in
 * `effects024.ts`.
 *
 * Their names, controls and choices are VEGAS's where VEGAS exposes them
 * (the OFX parameters the owner's VEGAS Pro 18 inventory lists for Cookie
 * Cutter, Unsharp Mask, Lens Flare and Border; the Help's controls and
 * BananaV's reading of the legacy plug-ins for the others). What each does
 * is SandBox's own formula for that description, not measured against VEGAS
 * renders: no pixel parity is claimed, and native settings are mapped only
 * where their correspondence is established (`veg/nativeFx.ts`).
 *
 * Pictures are premultiplied RGBA in 0..1, positions in frame pixels from the
 * top left (pixel centres at +0.5), sampled bilinearly with clamped edges
 * (`sampleImage`), as the GPU samples them. Effects that need noise (TV
 * Simulator, Film Effects) take it from an integer hash of the frame pixel and
 * the frame's animation time (`time`, set by `effectAt`), so a frame is always
 * the same picture. Unsharp Mask and Glow blur with the shared blur (`blurPass`)
 * and combine in a second pass.
 */

import type { ParamDef, Params } from './params.ts';

export const KINDS_024 = ['swirl', 'gradient-map', 'light-rays', 'soft-contrast', 'threshold', 'wave', 'cookie-cutter', 'radial-pixelate', 'tv-simulator', 'pinch-punch', 'unsharp-mask',
  'pixelate', 'glow', 'film-effects', 'color-corrector-secondary', 'sepia', 'starburst', 'lens-flare', 'border'] as const;
export type Kind024 = (typeof KINDS_024)[number];
export const isKind024 = (k: string): k is Kind024 => (KINDS_024 as readonly string[]).includes(k);
/** Effects whose picture changes with time by itself (noise, roll, jitter): `effectAt` gives them `time`. */
export const TIME_KINDS: readonly string[] = ['tv-simulator', 'film-effects'];

const N = (id: string, label: string, min: number, max: number, digits: number, help?: string, extra: Partial<ParamDef> = {}): ParamDef =>
  ({ id, label, type: 'number', min, max, step: digits === 0 ? 1 : 10 ** -digits, digits, ...(help ? { help } : {}), ...extra } as ParamDef);
const PCT = (id: string, label: string, help?: string, max = 1): ParamDef => N(id, label, 0, max, 3, help, { unit: '%', scale: 100, digits: 1, step: 0.001 } as Partial<ParamDef>);
const CENTER = (id = 'center', label = 'Center', help = 'As fractions of the picture, from the top left'): ParamDef =>
  ({ id, label, type: 'vector', components: [{ label: 'X', min: -1, max: 2, step: 0.001, digits: 3 }, { label: 'Y', min: -1, max: 2, step: 0.001, digits: 3 }], help });
const COLOR = (id: string, label: string, help?: string): ParamDef => ({ id, label, type: 'color', ...(help ? { help } : {}) });
const CHOICE = (id: string, label: string, options: [string, string][], help?: string, fixed = false): ParamDef =>
  ({ id, label, type: 'choice', options: options.map(([value, l]) => ({ value, label: l })), ...(help ? { help } : {}), ...(fixed ? { fixed: true } : {}) });
const BOOL = (id: string, label: string, help?: string): ParamDef => ({ id, label, type: 'bool', ...(help ? { help } : {}) });
const SCALING = [N('width', 'Horizontal size', 0, 1, 3, 'The area\'s width as a fraction of the picture\'s'), N('height', 'Vertical size', 0, 1, 3, 'The area\'s height (not used when Proportional)'), BOOL('proportional', 'Proportional', 'The height follows the width')];

export const COOKIE_SHAPES: [string, string][] = [['circle', 'Circle'], ['oval', 'Oval'], ['oval-side', 'Oval side'], ['rectangle', 'Rectangle'], ['diamond', 'Diamond'], ['square', 'Square'],
  ['triangle', 'Triangle'], ['triangle-right', 'Triangle right'], ['triangle-down', 'Triangle upside down'], ['triangle-left', 'Triangle left'],
  ['arrow', 'Arrowhead'], ['arrow-right', 'Arrowhead right'], ['arrow-down', 'Arrowhead upside down'], ['arrow-left', 'Arrowhead left']];
export const LENS_TYPES: [string, string, number][] = [['35mm', '35mm (9 elements)', 9], ['105mm', '105mm (23 elements)', 23], ['70-300mm', '70-300mm (16 elements)', 16], ['standard', 'Standard (13 elements)', 13], ['sunburst', 'Sunburst (8 elements)', 8]];

export interface Info024 { name: string; params: ParamDef[]; defaults: Params }

export const INFO_024: Record<Kind024, Info024> = {
  swirl: {
    name: 'Swirl',
    params: [CENTER(), N('amount', 'Amount', -1, 1, 3, 'How much it twists: above 0 clockwise, below 0 the other way (1: a full turn at the centre)'), ...SCALING],
    defaults: { center: [0.5, 0.5], amount: 0.5, width: 1, height: 1, proportional: true },
  },
  'gradient-map': {
    name: 'Gradient Map',
    params: [
      N('count', 'Colors', 2, 9, 0, 'How many of the gradient\'s colors are used'),
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((i): ParamDef[] => [N(`p${i}`, `Position ${i}`, 0, 1, 3, `Where color ${i} sits on the brightness scale (0 black, 1 white)`), COLOR(`c${i}`, `Color ${i}`)]),
      PCT('blend', 'Blend', 'How much of the mapped color replaces the picture\'s'),
    ],
    defaults: { count: 2, p1: 0, c1: [0, 0, 0, 1], p2: 1, c2: [1, 1, 1, 1], p3: 0.5, c3: [0.5, 0.5, 0.5, 1], p4: 0.75, c4: [0.75, 0.75, 0.75, 1], p5: 0.25, c5: [0.25, 0.25, 0.25, 1],
      // Colors 6–9 since 0.2.5 (VEGAS's gradients go that far).
      p6: 0.125, c6: [0.125, 0.125, 0.125, 1], p7: 0.375, c7: [0.375, 0.375, 0.375, 1], p8: 0.625, c8: [0.625, 0.625, 0.625, 1], p9: 0.875, c9: [0.875, 0.875, 0.875, 1], blend: 1 },
  },
  'light-rays': {
    name: 'Light Rays (0.2.4)',
    params: [CENTER('origin', 'Light position', 'Where the rays come from, as fractions of the picture'), N('intensity', 'Intensity', 0, 2, 3), PCT('length', 'Length', 'How far the rays reach toward the light'), PCT('threshold', 'Sensitivity threshold', 'Only parts brighter than this shine'), COLOR('color', 'Light color')],
    defaults: { origin: [0.5, 0.3], intensity: 0.8, length: 0.5, threshold: 0.6, color: [1, 1, 1, 1] },
  },
  'soft-contrast': {
    name: 'Soft Contrast (0.2.4)',
    params: [N('contrast', 'Contrast', -1, 1, 3, 'An S-curve: above 0 deepens shadows and brightens highlights softly, below 0 flattens'), N('saturation', 'Saturation', 0, 2, 3), PCT('vignette', 'Vignette', 'How much the corners darken'), PCT('vignetteSize', 'Vignette size', 'Where the darkening begins, from the centre')],
    defaults: { contrast: 0.4, saturation: 1, vignette: 0, vignetteSize: 0.5 },
  },
  threshold: {
    name: 'Threshold',
    params: [PCT('threshold', 'Threshold'), CHOICE('mode', 'Compare', [['channels', 'Each of red, green and blue'], ['luma', 'Brightness (two colors)']]), COLOR('low', 'Below color', 'Brightness mode: below the threshold'), COLOR('high', 'Above color', 'Brightness mode: at or above the threshold')],
    defaults: { threshold: 0.5, mode: 'channels', low: [0, 0, 0, 1], high: [1, 1, 1, 1] },
  },
  wave: {
    name: 'Wave',
    params: [N('verticalWaves', 'Vertical waves', 0, 100, 2, 'How many waves move the picture up and down, across its width'), N('horizontalWaves', 'Horizontal waves', 0, 100, 2, 'How many waves move the picture across, down its height'),
      N('verticalAmplitude', 'Vertical amplitude', 0, 1, 3, '1 is the picture\'s height'), N('horizontalAmplitude', 'Horizontal amplitude', 0, 1, 3, '1 is the picture\'s width'),
      N('verticalPhase', 'Vertical phase', 0, 1, 3, 'Where the waves are (turns)', { cyclic: true } as Partial<ParamDef>), N('horizontalPhase', 'Horizontal phase', 0, 1, 3, 'Where the waves are (turns)', { cyclic: true } as Partial<ParamDef>)],
    defaults: { verticalWaves: 5.4, horizontalWaves: 5.4, verticalAmplitude: 0.05, horizontalAmplitude: 0.05, verticalPhase: 0, horizontalPhase: 0 },
  },
  'cookie-cutter': {
    name: 'Cookie Cutter',
    params: [COLOR('color', 'Color', 'The border\'s color'), CHOICE('shape', 'Shape', COOKIE_SHAPES), CHOICE('method', 'Method', [['keep', 'Cut away all but section'], ['cut', 'Cut away section']]),
      PCT('feather', 'Feather'), PCT('border', 'Border', 'The border\'s width, as a share of the shape\'s size'), N('repeatX', 'Repeat X', 1, 20, 0), N('repeatY', 'Repeat Y', 1, 20, 0), PCT('size', 'Size', 'The shape\'s size, as a share of a repeat\'s height'), CENTER()],
    defaults: { color: [1, 1, 1, 1], shape: 'circle', method: 'keep', feather: 0, border: 0, repeatX: 1, repeatY: 1, size: 0.5, center: [0.5, 0.5] },
  },
  'radial-pixelate': {
    name: 'Radial Pixelate',
    params: [CENTER(), CHOICE('type', 'Type', [['radial', 'Radial (rays)'], ['circular', 'Circular (rings)']]), PCT('strength', 'Strength', 'How coarse: 0 changes nothing')],
    defaults: { center: [0.5, 0.5], type: 'radial', strength: 0.3 },
  },
  'tv-simulator': {
    name: 'TV Simulator (0.2.4)',
    params: [PCT('stripes', 'Scan lines', 'How dark the lines between scan lines are'), N('lineSize', 'Line size', 1, 16, 1, 'Scan line spacing in pixels of the project frame'), PCT('noise', 'Static', 'Snow on the picture, new every frame'),
      N('roll', 'Vertical roll', -2, 2, 3, 'Rolls of the picture per second (0: still)'), PCT('jitter', 'Line jitter', 'Bad horizontal sync: lines shift sideways'), PCT('bleed', 'Color bleed', 'Colors smear sideways'), PCT('glow', 'Glow', 'Bright parts bloom')],
    defaults: { stripes: 0.4, lineSize: 3, noise: 0.15, roll: 0, jitter: 0.1, bleed: 0.3, glow: 0.2 },
  },
  'pinch-punch': {
    name: 'Pinch/Punch',
    params: [CENTER(), N('amount', 'Amount', -1, 1, 3, 'Above 0 punches out of the centre, below 0 pinches toward it'), ...SCALING],
    defaults: { center: [0.5, 0.5], amount: 0.5, width: 1, height: 1, proportional: true },
  },
  'unsharp-mask': {
    name: 'Unsharp Mask',
    params: [N('amount', 'Amount', -10, 10, 3, 'How much the difference from the blurred picture is added (below 0 it is taken away, which softens; VEGAS files store such amounts)'), N('radius', 'Radius', 0, 1, 4, 'The blur\'s reach: a fifth of the picture\'s longer side at 1'), PCT('threshold', 'Threshold', 'Brightness differences below this are left alone')],
    defaults: { amount: 1, radius: 0.02, threshold: 0 },
  },
  pixelate: {
    name: 'Pixelate',
    params: [PCT('horizontal', 'Horizontal', 'Block width: a tenth of the picture\'s width at 100 %'), PCT('vertical', 'Vertical', 'Block height (not used when Proportional)'), BOOL('proportional', 'Proportional', 'Square blocks: the height follows the width')],
    defaults: { horizontal: 0.1, vertical: 0.1, proportional: true },
  },
  glow: {
    name: 'Glow',
    params: [PCT('threshold', 'Glow threshold', 'Only parts brighter than this glow'), N('radius', 'Radius', 0, 1, 3, 'How far the glow spreads: a tenth of the picture\'s longer side at 1'), N('intensity', 'Intensity', 0, 4, 3), COLOR('color', 'Color')],
    defaults: { threshold: 0.6, radius: 0.2, intensity: 1, color: [1, 1, 1, 1] },
  },
  'film-effects': {
    name: 'Film Effects (0.2.4)',
    params: [PCT('grain', 'Grain'), PCT('jitter', 'Frame jitter', 'The picture jumps up and down'), PCT('flicker', 'Flicker', 'The brightness changes from frame to frame'), PCT('specks', 'Dust specks'), PCT('lines', 'Scratches', 'How likely a vertical scratch is each frame'),
      COLOR('tint', 'Color'), PCT('tintAmount', 'Color amount', 'How much the picture takes the color (a toned black and white)'), BOOL('grayscale', 'Convert to grayscale', 'Black and white film: each pixel the average of its colors, before the color')],
    defaults: { grain: 0.2, jitter: 0.1, flicker: 0.2, specks: 0.2, lines: 0.2, tint: [0.75, 0.62, 0.45, 1], tintAmount: 0.6, grayscale: false },
  },
  'color-corrector-secondary': {
    name: 'Color Corrector (Secondary)',
    params: [COLOR('select', 'Select color', 'The color the correction affects'), N('hueRange', 'Hue range', 0, 180, 1, 'How far a hue may be from the selected one (degrees)', { unit: '°' } as Partial<ParamDef>),
      PCT('satMin', 'Saturation low'), PCT('satMax', 'Saturation high'), PCT('lumMin', 'Luminance low'), PCT('lumMax', 'Luminance high'), PCT('smoothness', 'Smoothness', 'How softly the selection fades at its edges'),
      N('hueShift', 'Rotate hue', -180, 180, 1, 'Degrees', { unit: '°' } as Partial<ParamDef>), N('saturation', 'Saturation', 0, 4, 3), N('gain', 'Gain', 0, 4, 3), N('offset', 'Offset', -1, 1, 3), N('gamma', 'Gamma', 0.1, 10, 3),
      BOOL('invert', 'Invert selection'), BOOL('showMask', 'Show selection', 'Shows what is selected (white) instead of the correction')],
    defaults: { select: [1, 0, 0, 1], hueRange: 25, satMin: 0.15, satMax: 1, lumMin: 0.05, lumMax: 0.95, smoothness: 0.3, hueShift: 0, saturation: 1, gain: 1, offset: 0, gamma: 1, invert: false, showMask: false },
  },
  sepia: {
    name: 'Sepia',
    params: [PCT('amount', 'Blend amount'), COLOR('color', 'Tone', 'The color of the middle tones (black and white stay)')],
    defaults: { amount: 1, color: [0.66, 0.5, 0.31, 1] },
  },
  starburst: {
    name: 'Starburst (0.2.4)',
    params: [PCT('threshold', 'Threshold', 'Only parts brighter than this shine'), N('rays', 'Rays', 2, 16, 0), PCT('length', 'Length', 'A fifth of the picture\'s longer side at 100 %'), N('rotation', 'Rotation', 0, 360, 1, 'Degrees', { unit: '°', cyclic: true } as Partial<ParamDef>), N('intensity', 'Intensity', 0, 2, 3), COLOR('color', 'Color')],
    defaults: { threshold: 0.75, rays: 4, length: 0.3, rotation: 45, intensity: 0.8, color: [1, 1, 1, 1] },
  },
  'lens-flare': {
    name: 'Lens Flare',
    params: [COLOR('lightColor', 'Light color'), CENTER('lightPosition', 'Light position', 'As fractions of the picture, from the top left'), CHOICE('lensType', 'Lens type', LENS_TYPES.map(([v, l]) => [v, l])),
      PCT('tint', 'Tint', 'How much the reflections take the light\'s color'), N('intensity', 'Intensity', 0, 2, 3), PCT('blend', 'Blend'), N('size', 'Size', 0, 2, 3), N('perspective', 'Perspective', -1, 1, 3, 'Spreads (above 0) or gathers the reflections along their line')],
    defaults: { lightColor: [1, 1, 1, 1], lightPosition: [0.3, 0.3], lensType: '35mm', tint: 0, intensity: 1, blend: 1, size: 1, perspective: 0 },
  },
  border: {
    name: 'Border',
    params: [CHOICE('type', 'Type', [['blurred', 'Blurred'], ['beveled', 'Beveled'], ['solid', 'Solid']]), N('size', 'Size', 0, 1, 3, 'A tenth of the picture\'s shorter side at 1'), N('angle', 'Angle', 0, 360, 1, 'Beveled: where the light comes from (degrees)', { unit: '°', cyclic: true } as Partial<ParamDef>), COLOR('color', 'Color')],
    defaults: { type: 'solid', size: 0.2, angle: 135, color: [0, 0, 0, 1] },
  },
};

