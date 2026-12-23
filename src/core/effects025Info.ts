/**
 * 0.2.5's video effects: twelve new ones and five whose 0.2.2/0.2.4 versions did not have
 * VEGAS's controls or processing (`REVISED`). Definitions only (kinds, names, controls,
 * defaults, the settings that follow each other); the CPU reference and the values the GPU
 * receives are in `effects025.ts`.
 *
 * A revised effect is a new kind: the old kind keeps its own processing for the projects that
 * have it, is no longer offered for new work (`RETIRED`), and can be replaced on request
 * (`upgradeEffect`). Nothing saved by an older SandBox changes its picture by being opened.
 *
 * Evidence. Deform's geometry, coordinates and sampling are measured against the owner's
 * VEGAS Pro 18 render of controlled settings (docs/veg-format.md, "Research notes (0.2.5)").
 * The others' controls, ranges and what each control does follow VEGAS and BananaV's published
 * notes (facts only, listed in THIRD_PARTY_NOTICES.md). Their arithmetic is SandBox's own and was
 * not compared with VEGAS renders; where BananaV measured VEGAS's exact curves (Levels, Color
 * Corrector, Sharpen, Chroma Keyer, TV Simulator), those are deliberately not reproduced.
 */

import type { ParamDef, Params } from './params.ts';
import type { Info024 } from './effects024Info.ts';
import { isKind026, linked026 } from './effects026Info.ts';

export const KINDS_025 = ['deform-2', 'picture-in-picture', 'newsprint', 'crop', 'levels', 'brightness-contrast', 'color-corrector', 'chroma-keyer', 'channel-blend', 'black-white', 'chroma-blur', 'sharpen',
  'radial-blur', 'starburst-2', 'light-rays-2', 'tv-simulator-2', 'soft-contrast-2'] as const;
export type Kind025 = (typeof KINDS_025)[number];
export const isKind025 = (k: string): k is Kind025 => (KINDS_025 as readonly string[]).includes(k);
export const TIME_KINDS_025: readonly string[] = ['light-rays-2', 'tv-simulator-2'];

/** Old kind → the kind that replaced it. The old one still renders the projects that have it. */
export const REVISED: Readonly<Record<string, Kind025>> = {
  deform: 'deform-2', starburst: 'starburst-2', 'light-rays': 'light-rays-2', 'tv-simulator': 'tv-simulator-2', 'soft-contrast': 'soft-contrast-2',
};
export const RETIRED: ReadonlySet<string> = new Set(Object.keys(REVISED));

const N = (id: string, label: string, min: number, max: number, digits: number, help?: string, extra: Partial<ParamDef> = {}): ParamDef =>
  ({ id, label, type: 'number', min, max, step: digits === 0 ? 1 : 10 ** -digits, digits, ...(help ? { help } : {}), ...extra } as ParamDef);
const POINT = (id: string, label: string, help: string, lo = -2, hi = 3): ParamDef =>
  ({ id, label, type: 'vector', components: [{ label: 'X', min: lo, max: hi, step: 0.001, digits: 4 }, { label: 'Y', min: lo, max: hi, step: 0.001, digits: 4 }], help });
const COLOR = (id: string, label: string, help?: string): ParamDef => ({ id, label, type: 'color', ...(help ? { help } : {}) });
const CHOICE = (id: string, label: string, options: [string, string][], help?: string): ParamDef =>
  ({ id, label, type: 'choice', options: options.map(([value, l]) => ({ value, label: l })), ...(help ? { help } : {}) });
const BOOL = (id: string, label: string, help?: string): ParamDef => ({ id, label, type: 'bool', ...(help ? { help } : {}) });
const DEG = { unit: '°' } as Partial<ParamDef>;
const PC = { unit: '%' } as Partial<ParamDef>;
const FROM_TOP_LEFT = 'as fractions of the frame, from the top left';

export const PIP_MODES: [string, string][] = [['fixed-shape', 'Fixed Shape'], ['parallelogram', 'Fixed Parallelogram'], ['free-form', 'Free Form']];
export const PIP_CORNERS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;
export const CROP_ANCHORS: [string, string, number, number][] = [['center', 'Center', 0, 0], ['left', 'Left', -1, 0], ['right', 'Right', 1, 0], ['top', 'Top', 0, -1], ['bottom', 'Bottom', 0, 1],
  ['top-left', 'Top left', -1, -1], ['top-right', 'Top right', 1, -1], ['bottom-left', 'Bottom left', -1, 1], ['bottom-right', 'Bottom right', 1, 1]];
export const LEVEL_CHANNELS: [string, string][] = [['all', 'All'], ['red', 'Red'], ['green', 'Green'], ['blue', 'Blue'], ['alpha', 'Alpha']];
export const NEWSPRINT_TYPES: [string, string][] = [['color', 'Color'], ['monochrome', 'Monochrome'], ['offset', 'Offset color']];
export const RADIAL_TYPES: [string, string][] = [['proportional', 'Proportional'], ['fixed', 'Fixed radius'], ['gaussian', 'Gaussian']];
export const SOFT_EXTERIORS: [string, string][] = [['none', 'None'], ['blur', 'Blur'], ['black', 'Black'], ['white', 'White'], ['transparent', 'Transparent']];
export const CHANNEL_NAMES = ['r', 'g', 'b', 'a'] as const;
const CHANNEL_LABEL: Record<string, string> = { r: 'Red', g: 'Green', b: 'Blue', a: 'Alpha' };
export const WHEELS = [['low', 'Low'], ['mid', 'Mid'], ['high', 'High']] as const;

export const DEFORM_IDS = ['shearHorizontal', 'shearVertical', 'squeezeTop', 'squeezeBottom', 'squeezeLeft', 'squeezeRight', 'curveTop', 'curveBottom', 'curveLeft', 'curveRight'] as const;

const EDGES = ['Left', 'Right', 'Top', 'Bottom'] as const;
const one = (id: string, label: string, help: string): ParamDef => N(id, label, -1, 1, 3, help);

export const INFO_025: Record<Kind025, Info024> = {
  'deform-2': {
    name: 'Deform',
    params: [
      one('amount', 'Amount', 'How much of the deformation, and which way (0: none)'),
      BOOL('centerImage', 'Center image', 'Keep the picture\'s middle in the middle of the frame after deforming it'),
      COLOR('background', 'Background', 'Where the picture no longer reaches'),
      ...EDGES.map((e) => one(`squeeze${e}`, `Squeeze ${e.toLowerCase()}`, `The ${e.toLowerCase()} edge squeezed toward its middle (above 0) or spread`)),
      one('shearHorizontal', 'Shear horizontal', 'The picture slanted across'),
      one('shearVertical', 'Shear vertical', 'The picture slanted up and down'),
      ...EDGES.map((e) => one(`curve${e}`, `Curve ${e.toLowerCase()}`, `The ${e.toLowerCase()} edge bent`)),
    ],
    // VEGAS's "Reset to None" (the controlled project): nothing until Amount moves.
    defaults: {
      amount: 0, centerImage: true, background: [0, 0, 0, 0], squeezeLeft: 0, squeezeRight: 0, squeezeTop: 0, squeezeBottom: 0,
      shearHorizontal: 0, shearVertical: 0, curveLeft: 0, curveRight: 0, curveTop: 0, curveBottom: 0,
    },
  },
  'picture-in-picture': {
    name: 'Picture in Picture',
    params: [
      CHOICE('mode', 'Mode', PIP_MODES, 'Fixed Shape keeps the picture\'s proportions; Fixed Parallelogram scales each way and slants; Free Form pins the four corners'),
      POINT('location', 'Location', `Where the picture's middle is, ${FROM_TOP_LEFT}. Not used in Free Form`),
      N('scaleX', 'Scale', 0, 10, 4, 'The picture\'s width as a part of the frame\'s (1: the frame\'s). In Fixed Shape its height too'),
      N('scaleY', 'Scale Y', 0, 10, 4, 'The picture\'s height as a part of the frame\'s (Fixed Parallelogram only)'),
      N('angle', 'Angle', -3600, 3600, 2, 'Turns the picture clockwise round its middle', DEG),
      N('shear', 'Shear', -4, 4, 3, 'Slants the picture: its right side lower by this part of its width (Fixed Parallelogram only)'),
      N('opacity', 'Opacity', 0, 1, 3, 'How much the picture shows'),
      POINT('topLeft', 'Top left', `This corner of the picture, ${FROM_TOP_LEFT} (Free Form only)`),
      POINT('topRight', 'Top right', `This corner of the picture, ${FROM_TOP_LEFT} (Free Form only)`),
      POINT('bottomLeft', 'Bottom left', `This corner of the picture, ${FROM_TOP_LEFT} (Free Form only)`),
      POINT('bottomRight', 'Bottom right', `This corner of the picture, ${FROM_TOP_LEFT} (Free Form only)`),
    ],
    defaults: { mode: 'fixed-shape', location: [0.5, 0.5], scaleX: 0.5, scaleY: 0.5, angle: 0, shear: 0, opacity: 1, topLeft: [0.25, 0.25], topRight: [0.75, 0.25], bottomLeft: [0.25, 0.75], bottomRight: [0.75, 0.75] },
  },
  newsprint: {
    name: 'Newsprint (0.2.5)',
    params: [
      N('dotSize', 'Dot size', 0, 1, 3, 'How big the printing dots are: cells of 3 pixels plus a twentieth of the longer side at 1. Under 0.15 the picture shows through, at 0 nothing changes'),
      CHOICE('type', 'Type', NEWSPRINT_TYPES, 'Dots of each place\'s own color, black dots by its brightness, or cyan, magenta and yellow dots on grids of their own, as an offset press prints'),
    ],
    defaults: { dotSize: 0.25, type: 'color' },
  },
  crop: {
    name: 'Crop',
    params: [
      N('xCrop', 'X crop', 0, 1, 4, 'How much of the width stays (1: all of it)'),
      N('yCrop', 'Y crop', 0, 1, 4, 'How much of the height stays (1: all of it)'),
      { ...CHOICE('anchor', 'Anchor point', CROP_ANCHORS.map(([v, l]) => [v, l]), 'The edge, corner or middle of the window that stays where it is when X crop or Y crop changes'), fixed: 'It only says how Location follows a crop you change; the picture has nothing of it, and Location has the keyframes' },
      POINT('location', 'Location', `The window's middle, ${FROM_TOP_LEFT}`),
      N('angle', 'Angle', -3600, 3600, 2, 'Turns the window clockwise round its middle', DEG),
      N('opacity', 'Opacity', 0, 1, 3, 'How much of the picture inside the window shows'),
    ],
    defaults: { xCrop: 1, yCrop: 1, anchor: 'right', location: [0.5, 0.5], angle: 0, opacity: 1 },
  },
  levels: {
    name: 'Levels (0.2.5)',
    params: [
      CHOICE('channel', 'Channel', LEVEL_CHANNELS, 'What the levels change: red, green and blue together, or one channel'),
      N('inputStart', 'Input start', 0, 1, 3, 'This level and darker come out at Output start'),
      N('inputEnd', 'Input end', 0, 1, 3, 'This level and lighter come out at Output end'),
      N('outputStart', 'Output start', 0, 1, 3, 'The darkest level out'),
      N('outputEnd', 'Output end', 0, 1, 3, 'The lightest level out'),
      N('gamma', 'Gamma', 0.45, 5, 3, 'Above 1 lightens the middle tones, below 1 darkens them'),
    ],
    defaults: { channel: 'all', inputStart: 0, inputEnd: 1, outputStart: 0, outputEnd: 1, gamma: 1 },
  },
  'brightness-contrast': {
    name: 'Brightness and Contrast',
    params: [
      one('brightness', 'Brightness', 'Added to every channel'),
      one('contrast', 'Contrast', 'Spreads the channels away from Contrast center (above 0) or draws them toward it'),
      N('center', 'Contrast center', 0, 1, 3, 'The level contrast leaves where it is'),
    ],
    defaults: { brightness: 0, contrast: 0, center: 0.5 },
  },
  'color-corrector': {
    name: 'Color Corrector (0.2.5)',
    params: [
      ...WHEELS.flatMap(([id, label]): ParamDef[] => [
        N(`${id}Angle`, `${label} angle`, 0, 360, 1, `The color added to the ${id === 'low' ? 'dark' : id === 'mid' ? 'middle' : 'light'} tones, as a vectorscope's angle (red 103.5, green 240.7, blue 347.1)`, { ...DEG, cyclic: true } as Partial<ParamDef>),
        N(`${id}Magnitude`, `${label} magnitude`, 0, 1, 3, 'How much of that color (0: none)'),
      ]),
      N('saturation', 'Saturation', 0, 3, 3, '0 gray, 1 as it is'),
      N('gamma', 'Gamma', 0.1, 10, 3, 'Above 1 lightens the middle tones'),
      N('gain', 'Gain', 0, 10, 3, 'The luminance times this'),
      N('offset', 'Offset', -254, 254, 1, 'Added to the luminance, in 8-bit steps'),
    ],
    defaults: { lowAngle: 0, lowMagnitude: 0, midAngle: 0, midMagnitude: 0, highAngle: 0, highMagnitude: 0, saturation: 1, gamma: 1, gain: 1, offset: 0 },
  },
  'chroma-keyer': {
    name: 'Chroma Keyer (0.2.5)',
    params: [
      COLOR('color', 'Color', 'The color made transparent'),
      N('low', 'Low threshold', 0, 1, 3, 'Colors this near the key or nearer are transparent'),
      N('high', 'High threshold', 0, 1, 3, 'Colors this far from the key or farther are opaque'),
      N('blur', 'Blur amount', 0, 1, 3, 'How softly the mask\'s edges go over'),
      BOOL('showMask', 'Show mask only', 'The mask alone: white where the picture stays'),
    ],
    defaults: { color: [0.094118, 0.278431, 0.945098, 1], low: 0, high: 1, blur: 0, showMask: false },
  },
  'channel-blend': {
    name: 'Channel Blend',
    params: [
      BOOL('normalize', 'Normalize', 'Divides each output\'s weights by their sum (when it is not 0)'),
      ...CHANNEL_NAMES.flatMap((o): ParamDef[] => [
        ...CHANNEL_NAMES.map((i) => N(`${o}${i}`, `${CHANNEL_LABEL[o]} from ${CHANNEL_LABEL[i].toLowerCase()}`, -255, 255, 3, `How much of the ${CHANNEL_LABEL[i].toLowerCase()} channel goes into ${CHANNEL_LABEL[o].toLowerCase()}`)),
        N(`${o}o`, `${CHANNEL_LABEL[o]} offset`, -255, 255, 3, `Added to ${CHANNEL_LABEL[o].toLowerCase()} (1: white)`),
      ]),
    ],
    defaults: Object.fromEntries([['normalize', false], ...CHANNEL_NAMES.flatMap((o) => [...CHANNEL_NAMES.map((i): [string, number] => [`${o}${i}`, o === i ? 1 : 0]), [`${o}o`, 0] as [string, number]])]) as Params,
  },
  'black-white': {
    name: 'Black and White',
    params: [N('amount', 'Blend amount', 0, 1, 3, 'How far each color goes toward the plain average of its red, green and blue')],
    defaults: { amount: 1 },
  },
  'chroma-blur': {
    name: 'Chroma Blur',
    params: [
      N('horizontal', 'Horizontal pixels', 0, 100, 2, 'How far the colors spread across, in frame pixels; the luminance stays sharp', { unit: 'px' } as Partial<ParamDef>),
      N('vertical', 'Vertical pixels', 0, 100, 2, 'How far the colors spread up and down, in frame pixels', { unit: 'px' } as Partial<ParamDef>),
    ],
    defaults: { horizontal: 4, vertical: 4 },
  },
  sharpen: {
    name: 'Sharpen (0.2.5)',
    params: [N('amount', 'Amount', 0, 1, 3, 'How far each pixel moves away from its neighbours\' average (0: nothing changes)')],
    defaults: { amount: 0.5 },
  },
  'radial-blur': {
    name: 'Radial Blur',
    params: [
      POINT('center', 'Center', `What the blur runs toward, ${FROM_TOP_LEFT}`),
      CHOICE('type', 'Type', RADIAL_TYPES, 'Proportional grows with the distance from the center; Fixed radius and Gaussian reach equally far everywhere'),
      N('strength', 'Strength', 0, 1, 3, 'How far it reaches (0: none)'),
    ],
    defaults: { center: [0.5, 0.5], type: 'proportional', strength: 0.25 },
  },
  'starburst-2': {
    name: 'Starburst',
    params: [
      N('threshold', 'Threshold', 0, 100, 2, 'How bright a part must be to burst: each channel under it is left out', PC),
      N('brilliance', 'Brilliance', 100, 2000, 1, 'How much more the brightest lights shine into their rays (100: no more than the others)', PC),
      N('strength', 'Strength', 0, 100, 2, 'How much of the rays is added to the picture', PC),
      N('radius', 'Radius', 0, 30, 2, 'How long the rays are, of the picture\'s longer side', PC),
      N('points', 'Points', 2, 6, 0, 'How many rays leave each light'),
      N('centerBurst', 'Center burst', 0, 100, 2, 'Short rays of other lengths round each light', PC),
      N('aspect', 'Aspect', 0.5, 2, 3, 'The rays stretched across (above 1) or squeezed'),
      N('orientation', 'Orientation', 0, 360, 2, 'The rays turned', { ...DEG, cyclic: true } as Partial<ParamDef>),
      N('softenEdges', 'Soften edges', 0, 100, 2, 'Lights near the frame\'s edges burst less', PC),
      BOOL('reduceFlicker', 'Reduce flicker', 'The lights are taken from a slightly smoothed picture, so single pixels do not flash'),
      BOOL('effectOnly', 'Effect only', 'Only the rays, over nothing'),
    ],
    defaults: { threshold: 60, brilliance: 880, strength: 100, radius: 16.6, points: 4, centerBurst: 0, aspect: 1, orientation: 45, softenEdges: 0, reduceFlicker: false, effectOnly: false },
  },
  'light-rays-2': {
    name: 'Light Rays',
    params: [
      POINT('lightSource', 'Light source', `Where the light is, ${FROM_TOP_LEFT}: the rays go out from it`),
      COLOR('tint', 'Tint color', 'Every color of the picture times this one'),
      N('sensitivity', 'Sensitivity', 0, 1, 3, 'How little a ray darker than the picture under it counts'),
      N('strength', 'Strength', 0, 1, 3, 'How far the rays reach'),
      BOOL('bound', 'Bound radius', 'Keeps the picture inside an ellipse round the light'),
      N('radiusX', 'Radius X', 0, 1, 3, 'The ellipse\'s half width, as a part of the frame\'s width'),
      N('radiusY', 'Radius Y', 0, 1, 3, 'The ellipse\'s half height, as a part of the frame\'s height'),
      N('feather', 'Feather', 0, 1, 3, 'How much of the ellipse fades out toward its edge'),
      N('blend', 'Blend', 0, 1, 3, 'How much of the untouched picture is mixed back in'),
      N('noise', 'Noise', 0, 1, 3, 'Grain the rays carry outward: sparkling'),
    ],
    defaults: { lightSource: [0.5, 0.5], tint: [1, 1, 1, 1], sensitivity: 0.6, strength: 0.25, bound: false, radiusX: 0.5, radiusY: 0.5, feather: 0.5, blend: 0, noise: 0 },
  },
  'tv-simulator-2': {
    name: 'TV Simulator (0.2.5)',
    params: [
      N('detailZoom', 'Detail zoom', 0, 1, 3, 'How large the screen\'s stripes and lines are'),
      N('apertureGrill', 'Aperture grill', 0, 1, 3, 'How visible the red, green and blue stripes are'),
      N('interlacing', 'Interlacing', 0, 1, 3, 'How visible the horizontal lines are'),
      N('lineSync', 'Line sync', 0, 1, 3, 'Below 1 the lines are torn across'),
      N('verticalSync', 'Vertical sync', 0, 1, 3, 'Below 1 the picture rolls'),
      N('scanPhasing', 'Scan phasing', 0, 1, 3, 'A band of light rolling over the screen'),
      N('phosphorescence', 'Phosphorescence', 0, 1, 3, 'The phosphors\' glow: the dark parts lifted, blue most'),
      N('static', 'Static', 0, 1, 3, 'Snow, as with poor reception'),
    ],
    defaults: { detailZoom: 0.2, apertureGrill: 0.32, interlacing: 0.66, lineSync: 1, verticalSync: 1, scanPhasing: 0.15, phosphorescence: 0.5, static: 0 },
  },
  'soft-contrast-2': {
    name: 'Soft Contrast',
    params: [
      N('stretchRange', 'Stretch range', 0, 100, 2, 'The bright end stretched up', PC),
      N('contrast', 'Contrast', 0, 100, 2, 'How much softer, finer contrast', PC),
      N('diffusion', 'Diffusion', 0, 100, 2, 'A glow from the highlights that softens them', PC),
      N('lowTrim', 'Low trim', 0, 100, 2, 'The shadows lifted', PC),
      N('highTrim', 'High trim', 0, 100, 2, 'The highlights held down', PC),
      N('tint', 'Tint', 0, 100, 2, 'How much the brighter parts take Correction hue\'s color', PC),
      N('hue', 'Correction hue', 0, 360, 1, 'The tint\'s hue', { ...DEG, cyclic: true } as Partial<ParamDef>),
      CHOICE('exterior', 'Exterior effect', SOFT_EXTERIORS, 'What is outside the vignette'),
      N('vignetteStrength', 'Vignette strength', 0, 100, 2, 'How much of the outside effect shows', PC),
      CHOICE('shape', 'Vignette shape', [['rectangle', 'Rectangle'], ['ellipse', 'Ellipse']]),
      N('softness', 'Vignette softness', 0, 100, 2, 'How softly the vignette\'s edge goes over', PC),
      N('width', 'Vignette width', 0, 100, 2, 'Of the frame\'s width', PC),
      N('height', 'Vignette height', 0, 100, 2, 'Of the frame\'s height', PC),
      N('horizontalBlur', 'Horizontal blur', 0, 100, 2, 'How far Blur blurs across', PC),
      N('verticalBlur', 'Vertical blur', 0, 100, 2, 'How far Blur blurs up and down', PC),
      N('cornerRadius', 'Corner radius', 0, 100, 2, 'The rectangle\'s corners rounded', PC),
      POINT('position', 'Vignette position', `The vignette's middle, ${FROM_TOP_LEFT}`),
    ],
    defaults: {
      stretchRange: 17.8, contrast: 66.5, diffusion: 15.3, lowTrim: 0, highTrim: 0, tint: 0, hue: 0, exterior: 'none', vignetteStrength: 100, shape: 'rectangle', softness: 20,
      width: 80, height: 80, horizontalBlur: 0, verticalBlur: 0, cornerRadius: 0, position: [0.5, 0.5],
    },
  },
};

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const pt = (v: unknown): [number, number] => (Array.isArray(v) ? [num(v[0]), num(v[1])] : [0.5, 0.5]);

/** The scales and slant that count: Fixed Shape's height follows its width, with no slant. */
export function pipShape(q: Params): { sx: number; sy: number; shear: number } {
  const sx = num(q.scaleX, 1);
  return q.mode === 'fixed-shape' ? { sx, sy: sx, shear: 0 } : { sx, sy: num(q.scaleY, 1), shear: num(q.shear) };
}

/**
 * Where Picture in Picture puts the picture's corners (top left, top right, bottom left, bottom
 * right), as fractions of a w×h frame from its top left. In the fixed modes: the picture scaled,
 * slanted (its right side down), turned clockwise in the frame's true proportions, its middle at Location.
 */
export function pipQuad(q: Params, w: number, h: number): [number, number][] {
  if (q.mode === 'free-form') return PIP_CORNERS.map((c) => pt(q[c]));
  const { sx, sy, shear } = pipShape(q);
  const a = (num(q.angle) * Math.PI) / 180;
  const cs = Math.cos(a);
  const sn = Math.sin(a);
  const [lx, ly] = pt(q.location);
  return [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]].map(([u, v]) => {
    const x = u * w * sx;
    const y = v * h * sy + shear * x;
    return [lx + (x * cs - y * sn) / w, ly + (x * sn + y * cs) / h];
  });
}

/**
 * The settings that get keyframes with `id` (0.3.4): those `linkedParams` changes with it. Without
 * keys of their own they would change over the whole event for a change meant for one moment.
 */
export function companions(kind: string, id: string): readonly string[] {
  if (kind === 'crop' && (id === 'xCrop' || id === 'yCrop')) return ['location'];
  if (kind === 'white-balance' && id === 'neutral') return ['temperature', 'tint', 'amount'];
  if (kind === 'white-balance' && (id === 'temperature' || id === 'tint')) return ['neutral', 'amount'];
  if (kind === 'mesh-warp' && (id === 'gridX' || id === 'gridY')) return ['gridX', 'gridY', 'mesh'].filter((x) => x !== id);
  return [];
}

/**
 * Settings that follow another the user changed, as VEGAS's do: Crop's Location keeps the anchor
 * in place when a crop changes; Picture in Picture entering Free Form starts from the corners it
 * has, and leaving it from the parallelogram nearest them. `before` are the values at the same
 * time before the change, `patch` what the user changed. Returns the whole patch.
 */
export function linkedParams(kind: string, before: Params, patch: Params, w = 16, h = 9): Params {
  if (isKind026(kind)) return linked026(kind, before, patch);
  if (kind === 'crop' && (patch.xCrop !== undefined || patch.yCrop !== undefined) && patch.location === undefined) {
    const a = CROP_ANCHORS.find(([v]) => v === (patch.anchor ?? before.anchor)) ?? CROP_ANCHORS[0];
    const dx = (num(before.xCrop, 1) - num(patch.xCrop ?? before.xCrop, 1)) / 2;
    const dy = (num(before.yCrop, 1) - num(patch.yCrop ?? before.yCrop, 1)) / 2;
    const [lx, ly] = pt(before.location);
    const t = (num(before.angle) * Math.PI) / 180;
    const ex = a[2] * dx * w;
    const ey = a[3] * dy * h;
    const r = (v: number) => Math.round(v * 1e6) / 1e6;
    return { ...patch, location: [r(lx + (ex * Math.cos(t) - ey * Math.sin(t)) / w), r(ly + (ex * Math.sin(t) + ey * Math.cos(t)) / h)] };
  }
  if (kind === 'picture-in-picture' && patch.mode !== undefined && patch.mode !== before.mode) {
    const r = (v: number) => Math.round(v * 1e6) / 1e6;
    if (patch.mode === 'free-form') {
      const quad = pipQuad(before, w, h);
      return { ...patch, ...Object.fromEntries(PIP_CORNERS.map((c, i) => [c, quad[i].map(r)])) };
    }
    if (before.mode === 'free-form') {
      const [tl, tr, bl, br] = PIP_CORNERS.map((c) => pt(before[c]));
      const mid = [(tl[0] + tr[0] + bl[0] + br[0]) / 4, (tl[1] + tr[1] + bl[1] + br[1]) / 4];
      // The mean of the opposite sides, in pixels: the picture's across and down vectors.
      const ux = ((tr[0] - tl[0] + br[0] - bl[0]) / 2) * w;
      const uy = ((tr[1] - tl[1] + br[1] - bl[1]) / 2) * h;
      const vx = ((bl[0] - tl[0] + br[0] - tr[0]) / 2) * w;
      const vy = ((bl[1] - tl[1] + br[1] - tr[1]) / 2) * h;
      // The down vector is the turn's own down axis scaled (the slant only moves the across one).
      const sy = Math.hypot(vx, vy);
      const a = sy > 1e-9 ? Math.atan2(-vx, vy) : Math.atan2(uy, ux);
      const acrossX = ux * Math.cos(a) + uy * Math.sin(a);
      const acrossY = -ux * Math.sin(a) + uy * Math.cos(a);
      const sx = Math.abs(acrossX) / w;
      return { ...patch, location: mid.map(r), angle: r((a * 180) / Math.PI), scaleX: r(Math.min(10, sx)), scaleY: r(Math.min(10, sy / h)), shear: r(Math.max(-4, Math.min(4, Math.abs(acrossX) > 1e-9 ? acrossY / acrossX : 0))) };
    }
  }
  return patch;
}

/**
 * The current version of a retired effect's settings. Deform's are the same settings; the others
 * get the nearest values of VEGAS's controls (their pictures differ, which is why this only
 * happens on request).
 */
export function upgradedParams(kind: string, q: Params): { kind: Kind025; params: Params } | null {
  const to = REVISED[kind];
  if (!to) return null;
  if (to === 'deform-2') return { kind: to, params: { ...q } };
  if (to === 'starburst-2') return { kind: to, params: { threshold: num(q.threshold) * 100, strength: Math.min(100, num(q.intensity) * 100), radius: Math.min(30, num(q.length) * 20), points: Math.max(2, Math.min(6, Math.round(num(q.rays, 4)))), orientation: num(q.rotation) } };
  if (to === 'light-rays-2') return { kind: to, params: { lightSource: q.origin, tint: q.color, strength: num(q.length) } };
  if (to === 'tv-simulator-2') return { kind: to, params: { interlacing: num(q.stripes), static: num(q.noise), lineSync: Math.max(0, 1 - num(q.jitter)), verticalSync: Math.max(0, 1 - Math.abs(num(q.roll)) / 2), phosphorescence: num(q.glow), apertureGrill: 0, scanPhasing: 0 } };
  const c = num(q.contrast);
  return { kind: to, params: { contrast: Math.max(0, c) * 100, stretchRange: 0, diffusion: 0, ...(num(q.vignette) > 0 ? { exterior: 'black', vignetteStrength: num(q.vignette) * 100, shape: 'ellipse', softness: 60, width: 100, height: 100 } : {}) } };
}
