/**
 * Native (VEGAS) effects as SandBox components: how each plug-in SandBox has
 * reads into its parameters and keyframes. Shared by import (`import.ts`,
 * from the parsed file) and by Re-evaluate Native Compatibility
 * (`recover.ts`, from the native records a project kept).
 *
 * Video: OFX plug-ins name their parameters; each mapped parameter (and its
 * keyframes, counted in project frames from the effect's start, converted to
 * animation time by the caller) becomes SandBox's. Positions given in OFX
 * coordinates (origin lower left, y up) are turned to SandBox's (origin top
 * left). Parameters that only hold a group's open/closed state in VEGAS's UI
 * are ignored; any other parameter SandBox's version lacks is reported.
 *
 * Audio: DirectX plug-in records (a 16-byte format GUID, then 4-byte
 * little-endian numbers); the field layouts of Distortion, ExpressFX
 * Distortion and Pitch Shift follow BananaV's tables (facts about the
 * format, revision b90f413), confirmed against the corpus where presets with
 * known values exist (ExpressFX Distortion "Mangle": 0, 1000, 1, 1000).
 */

import type { Interp, NativeRecord } from '../model.ts';
import type { Ticks } from '../time.ts';
import { createEffect, EFFECT_INFO, type Effect, type EffectKind } from '../effects.ts';
import { AUDIO_EFFECT_INFO, createAudioEffect, type AudioEffect } from '../audioEffects.ts';
import { sanitizeCurve, type Channels, type CurveDef, type ParamKey, type ParamValue, type Params } from '../params.ts';
import { decodeColorCurves, fromBase64 } from './colorCurves.ts';
import { componentById } from '../components.ts';
import { PEQ_ACCURACY, PEQ_STYLES } from '../audioFx025.ts';
import { AUDIO_INFO_026, isAudio026 } from '../audioFx026Info.ts';
import { audioKind026, readAudio026 } from './nativeAudio026.ts';
import { noteOf } from '../tempo.ts';
import { curveInterp } from './curves.ts';
import { legacyKind, mapLegacyFx, type LegacyKind } from './legacyFx.ts';
import { CHANNEL_NAMES, CROP_ANCHORS, LEVEL_CHANNELS, NEWSPRINT_TYPES, PIP_MODES, RADIAL_TYPES } from '../effects025Info.ts';
import { COOKIE_SHAPES, LENS_TYPES } from '../effects024Info.ts';
import { TIMECODES } from '../effects026Info.ts';

export type NativeValue = number | string | number[];

/** A named OFX parameter's keyframe, at animation time. */
export interface NativeParamKey { time: Ticks; interp: number; value: number[]; /** A text parameter's value (0.2.6). */ text?: string }

/** A native effect, from the file or from a kept record. */
export interface NativeFx {
  plugin: string;
  layout: string;
  bypass: boolean;
  preset?: string;
  params: Record<string, NativeValue>;
  keys: Record<string, NativeParamKey[]>;
  /** Legacy layouts: the settings record and keyframes (animation time). */
  data?: Uint8Array;
  nativeKeys: { time: Ticks; curve: number; data: Uint8Array }[];
}

export interface MapNote {
  code: string;
  status: 'implemented' | 'partial' | 'inferred';
  title: string;
  native?: string;
}

export type SandboxVideoKind = Extract<EffectKind, 'hsl' | 'invert' | 'color-curves' | 'convolution' | 'mirror' | 'spherize-2' | 'bump-map-2' | 'gaussian-blur' | 'linear-blur'
  | 'cookie-cutter-2' | 'radial-pixelate' | 'unsharp-mask-2' | 'pixelate' | 'glow' | 'color-corrector-secondary' | 'color-corrector-secondary-2' | 'sepia' | 'lens-flare-2' | 'border-2'
  | 'picture-in-picture' | 'starburst-2' | 'newsprint-2' | 'crop' | 'levels-2' | 'brightness-contrast' | 'chroma-keyer-2' | 'channel-blend' | 'black-white' | 'chroma-blur' | 'sharpen-2' | 'radial-blur' | 'color-corrector-2'
  | 'scene-rotation' | 'stitching'
  | 'add-noise' | 'black-bar-fill' | 'black-restore' | 'broadcast-colors' | 'color-balance' | 'defocus' | 'fill-light' | 'lab-adjust' | 'mask-generator' | 'median' | 'min-max' | 'quick-blur' | 'saturation-adjust' | 'timecode' | 'white-balance'
  | LegacyKind>;

/** OFX keyframe interpolation numbers as SandBox curves (Bézier keys become linear, reported). */
export function ofxInterp(n: number): { interp: Interp; bezier: boolean } {
  switch (n) {
    case 1: return { interp: 'linear', bezier: false };
    case 2: return { interp: 'fast', bezier: false };
    case 3: return { interp: 'slow', bezier: false };
    case 4: return { interp: 'smooth', bezier: false };
    case 5: return { interp: 'sharp', bezier: false };
    case 7: case 8: case 9: case 10: return { interp: 'linear', bezier: true };
    default: return { interp: 'hold', bezier: false };
  }
}

const num = (v: NativeValue | undefined): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const nums = (v: NativeValue | undefined, n: number): number[] | undefined => (Array.isArray(v) && v.length >= n && v.slice(0, n).every(Number.isFinite) ? v.slice(0, n) : undefined);
/** OFX's lower-left origin to SandBox's top-left one. */
const flipY = (v: number[]): number[] => [v[0], 1 - v[1]];

/** One native parameter: SandBox's parameter it sets, the value read from the native one, and (for keyframes) from a key's numbers. */
interface Rule {
  id: string;
  read: (v: NativeValue) => ParamValue | undefined;
  /** A keyframe's value; absent: the parameter's keys are not carried over. */
  key?: (v: number[]) => ParamValue | undefined;
}

const scalar = (id: string, scale = 1): Rule => ({ id, read: (v) => { const x = num(v); return x === undefined ? undefined : x * scale; }, key: (v) => (Number.isFinite(v[0]) ? v[0] * scale : undefined) });
const flag = (id: string): Rule => ({ id, read: (v) => { const x = num(v); return x === undefined ? undefined : x !== 0; }, key: (v) => (Number.isFinite(v[0]) ? v[0] !== 0 : undefined) });
const point = (id: string): Rule => ({ id, read: (v) => { const x = nums(v, 2); return x && flipY(x); }, key: (v) => (v.length >= 2 ? flipY(v) : undefined) });
/** An OFX point whose 0 to 1 reaches half a frame past each edge (Spherize's Center), as fractions of the frame from the top left. */
const widePoint = (id: string): Rule => { const at = (v: number[]) => [2 * v[0] - 0.5, 2 * (1 - v[1]) - 0.5]; return { id, read: (v) => { const x = nums(v, 2); return x && at(x); }, key: (v) => (v.length >= 2 ? at(v) : undefined) }; };
/** An OFX point counted from the frame's middle, its edges at ±1, up positive (Lens Flare's light). */
const middlePoint = (id: string): Rule => { const at = (v: number[]) => [(v[0] + 1) / 2, (1 - v[1]) / 2]; return { id, read: (v) => { const x = nums(v, 2); return x && at(x); }, key: (v) => (v.length >= 2 ? at(v) : undefined) }; };
const vector = (id: string, n: number): Rule => ({ id, read: (v) => nums(v, n), key: (v) => (v.length >= n ? v.slice(0, n) : undefined) });
const choice = (id: string, options: string[]): Rule => ({ id, read: (v) => { const x = num(v); return x === undefined ? undefined : options[Math.round(x)]; }, key: (v) => options[Math.round(v[0])] });
/** An OFX RGB color as SandBox's RGBA (opaque). */
const rgb = (id: string): Rule => ({ id, read: (v) => { const x = nums(v, 3); return x && [...x, 1]; }, key: (v) => (v.length >= 3 ? [v[0], v[1], v[2], 1] : undefined) });

/** Parameters of VEGAS's UI only (a group's open/closed state): ignored. */
const UI_ONLY: Record<string, string[]> = {
  convolutionkernel: ['Row1', 'Row2', 'Row3'],
  spherize: ['Scaling'],
  bumpmapfilter: ['Location'],
  gaussianblur: ['Channels'],
  // 0.3.3. The Secondary Color Corrector's Limit* are its three groups' open state; their EnableLimit* are the
  // check boxes that decide (VEGAS's (Default) shows the boxes ticked and stores EnableLimit* 1, Limit* 0; 0.2.4
  // read them the other way round). Border's color_rgb is the RGB view of its RGBA color.
  colorcorrectorsecondary: ['LimitLuminance', 'LimitSaturation', 'LimitHue'],
  border: ['color_rgb'],
};

/** Parameters SandBox's version lacks that change nothing at these values: left out without a note. */
const NEUTRAL: Record<string, Record<string, number | number[]>> = {
  cookiecutter: { StereoscopicDepth: 0 },
  sepia: { BlendingFalloff: 0 },
};

/** What a mapping's units rest on, reported once per mapped effect (0.2.4). */
const UNIT_NOTES: Partial<Record<SandboxVideoKind, string>> = {
  'cookie-cutter-2': 'Cookie Cutter: every control read directly, with BananaV\'s measurements of VEGAS\'s sizes; compared with the owner\'s VEGAS render of one project',
  'radial-pixelate': 'Radial Pixelate: Type 0 read as Radial (the corpus\'s "Radial" presets store 0); Strength on SandBox\'s scale',
  'unsharp-mask-2': 'Unsharp Mask: every control read directly, with BananaV\'s measurements of VEGAS\'s blur',
  pixelate: 'Pixelate: horizontal and vertical pixelization read on SandBox\'s block-size scale (VEGAS\'s units are not established)',
  glow: 'Glow: Glow percent read as the glow\'s reach and Suppression as its threshold (inferred from the names; not compared with VEGAS renders)',
  'color-corrector-secondary-2': 'Color Corrector (Secondary): every control read directly, in VEGAS\'s units (luminance 0–255, saturation 0–162, hue and Rotate hue in degrees, Offset in 8-bit steps, Chrominance as angle and magnitude); the EnableLimit switches decide each limit; BananaV\'s measured arithmetic, not compared with a VEGAS render by SandBox',
  sepia: 'Sepia: Color and Blending strength read directly',
  'lens-flare-2': 'Lens Flare: every control read directly; each lens\'s reflections are where VEGAS puts them (BananaV\'s tables), their shapes\' profiles and the star\'s rays are near to VEGAS\'s, not the same',
  'border-2': 'Border: every control read directly, with BananaV\'s measurements of VEGAS\'s sizes and light',
  'starburst-2': 'Starburst: every control read directly (VEGAS\'s names and units); the rays are SandBox\'s own, not compared with VEGAS renders',
  'newsprint-2': 'Newsprint: Dot size and Type read directly; the printing grid is VEGAS\'s, dot on dot, in the owner\'s render; dot sizes differ a little',
};

/** Those of them whose units a VEGAS render bears out. */
const SEEN: ReadonlySet<string> = new Set(['cookie-cutter-2', 'border-2', 'newsprint-2']);

const RULES: Partial<Record<SandboxVideoKind, Record<string, Rule>>> = {
  hsl: { AddToHue: scalar('hue'), Saturation: scalar('saturation'), Luminance: scalar('lightness') },
  invert: { BlendAmount: scalar('amount') },
  mirror: { Angle: scalar('angle'), Center: point('center'), Background: vector('background', 4) },
  'spherize-2': {
    Center: widePoint('center'), Amount: scalar('amount'), ScalingProportional: flag('proportional'),
    ScalingHorizontal: scalar('width'), ScalingVertical: scalar('height'),
  },
  convolution: {
    Rotation: scalar('rotation'), Scale: scalar('scale'), Offset: scalar('offset'), AutoNormalize: flag('normalize'),
    // Each weight is its own parameter with its own keyframes (0.2.2).
    ...Object.fromEntries([1, 2, 3].flatMap((r) => [1, 2, 3].map((c) => [`Row${r}Column${c}`, scalar(`r${r}c${c}`)]))),
  },
  'bump-map-2': {
    LocationSrc: vector('source', 3), LocationDst: vector('destination', 2), Type: choice('light', ['directional', 'spotlight', 'omni']),
    Intensity: scalar('intensity'), Focus: scalar('focus'), Ambience: scalar('ambience'), Shininess: scalar('shininess'),
    BumpHeight: scalar('height'), BumpChannel: choice('channel', ['red', 'green', 'blue', 'alpha']), WhiteIsHigh: flag('whiteIsHigh'),
  },
  'color-curves': { Property: { id: 'curves', read: () => undefined } },
  'gaussian-blur': { HorizontalRange: scalar('horizontal'), VerticalRange: scalar('vertical'), R: flag('red'), G: flag('green'), B: flag('blue'), A: flag('alpha') },
  'linear-blur': { Angle: scalar('angle'), Amount: scalar('amount') },
  // 0.2.4. Choice orders are VEGAS Pro 18's (Cookie Cutter, Border, Lens Flare) or inferred (Radial Pixelate).
  'cookie-cutter-2': {
    Color: rgb('color'), Shape: choice('shape', COOKIE_SHAPES.map(([v]) => v)), Method: choice('method', ['keep', 'cut']),
    Feather: scalar('feather'), Border: scalar('border'), RepeatX: scalar('repeatX'), RepeatY: scalar('repeatY'), Size: scalar('size'), Center: point('center'),
  },
  'radial-pixelate': { Center: point('center'), Type: choice('type', ['radial', 'circular']), Strength: scalar('strength') },
  'unsharp-mask-2': { Amount: scalar('amount'), Radius: scalar('radius'), Threshold: scalar('threshold') },
  pixelate: { HorizontalPixelization: scalar('horizontal'), VerticalPixelization: scalar('vertical') },
  glow: { GlowPercent: scalar('radius'), Intensity: scalar('intensity'), Suppression: scalar('threshold'), Color: rgb('color') },
  // 0.2.4's reading, kept so that Re-evaluate can tell an import of 0.2.4 that was never edited (imports use the next).
  'color-corrector-secondary': {
    RotateHue: scalar('hueShift'), Saturation: scalar('saturation'), Gamma: scalar('gamma'), Gain: scalar('gain'), Offset: scalar('offset'),
    ShowMask: flag('showMask'), InvertMask: flag('invert'),
    // The selection (below, from these together).
    LimitLuminance: { id: '', read: () => undefined }, LimitLuminanceLow: { id: '', read: () => undefined }, LimitLuminanceHigh: { id: '', read: () => undefined }, LimitLuminanceSmooth: { id: '', read: () => undefined },
    LimitSaturation: { id: '', read: () => undefined }, LimitSaturationLow: { id: '', read: () => undefined }, LimitSaturationHigh: { id: '', read: () => undefined }, LimitSaturationSmooth: { id: '', read: () => undefined },
    LimitHue: { id: '', read: () => undefined }, LimitHueCenter: { id: '', read: () => undefined }, LimitHueWidth: { id: '', read: () => undefined }, LimitHueSmooth: { id: '', read: () => undefined },
  },
  // 0.3.3: VEGAS's names and units are the effect's own.
  'color-corrector-secondary-2': {
    Chrominance: vector('chrominance', 2), RotateHue: scalar('rotateHue'), Saturation: scalar('saturation'), Gamma: scalar('gamma'), Gain: scalar('gain'), Offset: scalar('offset'), Alpha: scalar('alpha'),
    ShowMask: flag('showMask'), InvertMask: flag('invertMask'),
    EnableLimitLuminance: flag('lumaEnable'), LimitLuminanceLow: scalar('lumaLow'), LimitLuminanceHigh: scalar('lumaHigh'), LimitLuminanceSmooth: scalar('lumaSmooth'),
    EnableLimitSaturation: flag('satEnable'), LimitSaturationLow: scalar('satLow'), LimitSaturationHigh: scalar('satHigh'), LimitSaturationSmooth: scalar('satSmooth'),
    EnableLimitHue: flag('hueEnable'), LimitHueCenter: scalar('hueCenter'), LimitHueWidth: scalar('hueWidth'), LimitHueSmooth: scalar('hueSmooth'),
  },
  sepia: { Color: rgb('color'), BlendingStrength: scalar('amount') },
  'lens-flare-2': {
    LightColor: rgb('lightColor'), LightPosition: middlePoint('lightPosition'), LensType: choice('lensType', LENS_TYPES.map(([v]) => v)),
    Tint: scalar('tint'), Intensity: scalar('intensity'), Blend: scalar('blend'), Size: scalar('size'), Perspective: scalar('perspective'),
  },
  'border-2': { Type: choice('type', ['blurred', 'beveled', 'solid']), Size: scalar('size'), Angle: scalar('angle'), color: vector('color', 4) },
  // 0.2.5. New MAD VEG 3 Remake (VEGAS Pro 15) stores Location, Scale, Angle and Opacity; later releases add the
  // modes, whose parameters no project here shows: theirs are read by name (`NAMED`).
  'picture-in-picture': { Location: point('location'), Scale: scalar('scaleX'), Angle: scalar('angle'), Opacity: scalar('opacity') },
  'starburst-2': {
    Threshold: scalar('threshold'), Brilliance: scalar('brilliance'), Strength: scalar('strength'), Radius: scalar('radius'), Points: scalar('points'), CenterBurst: scalar('centerBurst'),
    Aspect: scalar('aspect'), Orientation: scalar('orientation'), SoftenEdges: scalar('softenEdges'), ReduceFlicker: flag('reduceFlicker'), EffectOnly: flag('effectOnly'),
  },
  'newsprint-2': { DotSize: scalar('dotSize'), Type: choice('type', NEWSPRINT_TYPES.map(([v]) => v)) },
};

/** A parameter's name without spaces, signs and case: "Input start" and `InputStart` are one. */
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/**
 * VEGAS's own effects whose parameters no project here shows yet (0.2.5). OFX files name every
 * parameter, so each is read by the name it has, matched against the labels VEGAS shows for that
 * control. An effect is carried only when every stored parameter that is not a neutral extra has
 * such a name; otherwise it stays kept, and the report names what it could not place.
 */
const NAMED: Partial<Record<SandboxVideoKind, Record<string, Rule>>> = {
  'picture-in-picture': { scale: scalar('scaleX'), scaleinx: scalar('scaleX'), scalex: scalar('scaleX'), scaleiny: scalar('scaleY'), scaley: scalar('scaleY'), mode: choice('mode', PIP_MODES.map(([v]) => v)), shear: scalar('shear'),
    location: point('location'), angle: scalar('angle'), opacity: scalar('opacity'),
    topleft: point('topLeft'), topright: point('topRight'), bottomleft: point('bottomLeft'), bottomright: point('bottomRight') },
  crop: { xcrop: scalar('xCrop'), ycrop: scalar('yCrop'), anchorpoint: choice('anchor', CROP_ANCHORS.map(([v]) => v)), location: point('location'), angle: scalar('angle'), opacity: scalar('opacity') },
  'levels-2': { channel: choice('channel', LEVEL_CHANNELS.map(([v]) => v)), inputstart: scalar('inputStart'), inputend: scalar('inputEnd'), outputstart: scalar('outputStart'), outputend: scalar('outputEnd'), gamma: scalar('gamma') },
  'brightness-contrast': { brightness: scalar('brightness'), contrast: scalar('contrast'), contrastcenter: scalar('center') },
  'chroma-keyer-2': { color: rgb('color'), lowthreshold: scalar('low'), highthreshold: scalar('high'), bluramount: scalar('blur'), showmaskonly: flag('showMask'), showmask: flag('showMask') },
  'channel-blend': { normalize: flag('normalize'), ...Object.fromEntries(CHANNEL_NAMES.flatMap((o) => [...CHANNEL_NAMES.map((i): [string, Rule] => [`${o}${i}`, scalar(`${o}${i}`)]), [`${o}offset`, scalar(`${o}o`)] as [string, Rule]])) },
  'black-white': { blendamount: scalar('amount') },
  'chroma-blur': { horizontalpixels: scalar('horizontal'), verticalpixels: scalar('vertical') },
  'sharpen-2': { amount: scalar('amount') },
  'radial-blur': { center: point('center'), type: choice('type', RADIAL_TYPES.map(([v]) => v)), strength: scalar('strength') },
  'color-corrector-2': { saturation: scalar('saturation'), gamma: scalar('gamma'), gain: scalar('gain'), offset: scalar('offset') },
  'add-noise': { noiselevel: scalar('level'), monochromatic: flag('monochromatic'), gaussiannoise: flag('gaussian'), animate: flag('animate') },
  'black-bar-fill': { foregroundlocation: point('location'), foregroundscale: scalar('scale'), shadowblur: scalar('shadow'), backgroundlocation: point('backLocation'), backgroundscale: scalar('backScale'), backgroundblur: scalar('blur') },
  'black-restore': { threshold: scalar('threshold') },
  // 0.2.7, by the names BananaV gives VEGAS's settings.
  'scene-rotation': { xangle: scalar('xAngle'), yangle: scalar('yAngle'), zangle: scalar('zAngle'), stereo: choice('stereo', ['none', 'top-bottom', 'side-by-side']) },
  stitching: { fov: scalar('fov'), orientleft: choice('orientLeft', ['0', '-90', '180', '90']), orientright: choice('orientRight', ['0', '-90', '180', '90']), falloffuse: flag('falloffUse'),
    fallofffactor: scalar('falloffFactor'), falloffrange: scalar('falloffRange'), center: scalar('center'), narrowing: scalar('narrowing'), rotation: scalar('rotation') },
  'broadcast-colors': { lumamin: scalar('lumaMin'), lumaminsmoothness: scalar('lumaMinSmooth'), lumamax: scalar('lumaMax'), lumamaxsmoothness: scalar('lumaMaxSmooth'), chromamax: scalar('chromaMax'), chromasmoothness: scalar('chromaSmooth'), chromamaxsmoothness: scalar('chromaSmooth'),
    compositemin: scalar('compositeMin'), compositeminsmoothness: scalar('compositeMinSmooth'), compositemax: scalar('compositeMax'), compositemaxsmoothness: scalar('compositeMaxSmooth'), setup: flag('setup'), '75iresetup': flag('setup'), ire75setup: flag('setup'), studiorgb: flag('studio'), studiorgb16to235: flag('studio') },
  'color-balance': { red: scalar('red'), green: scalar('green'), blue: scalar('blue'), type: choice('type', ['highlights', 'midtones', 'shadow']), preserveluminosity: flag('preserve') },
  defocus: { radius: scalar('radius'), irisshape: choice('iris', ['circle', 'pentagon', 'hexagon', 'heptagon', 'octagon']), orientation: scalar('orientation'), disccurvature: scalar('curvature'), bloomthreshold: scalar('threshold'), bloomstrength: scalar('strength'), reduceflicker: flag('reduceFlicker') },
  'fill-light': { hue: scalar('hue'), strength: scalar('strength'), bias: scalar('bias'), tint: scalar('tint'), softness: scalar('softness') },
  'lab-adjust': { lightness: scalar('lightness'), channela: scalar('channelA'), channelb: scalar('channelB'), invertluminance: flag('invert'), desaturate: scalar('desaturate') },
  'mask-generator': { type: choice('type', ['luminance', 'red', 'green', 'blue', 'alpha']), invert: flag('invert'), lowin: scalar('lowIn'), highin: scalar('highIn'), lowout: scalar('lowOut'), highout: scalar('highOut') },
  median: { horizontalrange: scalar('rangeX'), verticalrange: scalar('rangeY'), offset: scalar('offset'), circularareaprocessing: flag('circular') },
  'min-max': { operation: choice('operation', ['minimum', 'maximum']), horizontalrange: scalar('rangeX'), verticalrange: scalar('rangeY'), circularareaprocessing: flag('circular') },
  'quick-blur': { blendamount: scalar('blend') },
  'saturation-adjust': { amount: scalar('amount'), center: scalar('center'), spread: scalar('spread'), low: scalar('low'), high: scalar('high') },
  timecode: { format: choice('format', TIMECODES.map(([v]) => v)), horizontal: choice('horizontal', ['left', 'middle', 'right']), vertical: choice('vertical', ['top', 'middle', 'bottom']), width: scalar('width'), height: scalar('height') },
  'white-balance': { neutralcolor: rgb('neutral'), temperature: scalar('temperature'), tint: scalar('tint'), amountofcorrection: scalar('amount'), brightness: scalar('brightness'), equalizehistogram: flag('equalize') },
};
const NAMED_LABEL = (kind: SandboxVideoKind) => EFFECT_INFO[kind].name;

/** The short plug-in name (`com.sonycreativesoftware:mirror` → `mirror`). */
export const shortName = (plugin: string): string => plugin.replace(/^.*:/, '').toLowerCase();

/**
 * A native video effect as SandBox's `kind`: parameters, keyframes (animation time), bypass.
 * Notes describe what was not carried over exactly.
 */
export function mapVideoFx(fx: NativeFx, kind: SandboxVideoKind, notes: MapNote[]): Effect | null {
  if (fx.layout !== 'ofx') return kind === 'invert' ? legacyInvert(fx) : kind === 'linear-blur' ? legacyLinearBlur(fx) : kind === 'border-2' ? legacyBorder(fx, notes) : legacyKind(fx.plugin) === kind ? mapLegacyFx(fx, notes) : null;
  // By the names seen in projects, else (0.2.5) by the names VEGAS shows; a parameter in neither keeps the effect unmapped.
  const named = NAMED[kind];
  const exact = RULES[kind];
  const rules: Record<string, Rule> = {};
  for (const name of new Set([...Object.keys(fx.params), ...Object.keys(fx.keys)])) { const r = exact?.[name] ?? named?.[plain(name)]; if (r) rules[name] = r; }
  if (!exact || (named && Object.keys(fx.params).some((n) => !exact[n]))) {
    const strange = Object.keys(fx.params).filter((n) => !rules[n]);
    if (!exact && (strange.length || !Object.keys(fx.params).length)) {
      if (Object.keys(fx.params).length) notes.push({ code: 'fx-names-unknown', status: 'partial', title: `${NAMED_LABEL(kind)} stores parameters SandBox cannot place by name: kept, not rendered`, native: `${fx.plugin}: ${strange.slice(0, 6).join(', ')}` });
      return null;
    }
    if (Object.keys(rules).some((n) => !exact?.[n])) notes.push({ code: 'fx-named', status: 'inferred', title: `${NAMED_LABEL(kind)}: parameters read by the names the file gives them (not seen in a project with known settings)`, native: fx.plugin });
  }
  const params: Params = {};
  const anim: Channels = {};
  const native = fx.plugin;
  for (const [name, value] of Object.entries(fx.params)) {
    const rule = rules[name];
    if (!rule) {
      const neutral = NEUTRAL[shortName(fx.plugin)]?.[name];
      if (neutral !== undefined && JSON.stringify(neutral) === JSON.stringify(value)) continue;
      if (!UI_ONLY[shortName(fx.plugin)]?.includes(name)) notes.push({ code: 'fx-param-unmapped', status: 'partial', title: 'An effect parameter SandBox\'s version lacks was left out', native: `${native}: ${name}` });
      continue;
    }
    if (!rule.id) continue;
    const v = rule.read(value);
    if (v !== undefined) params[rule.id] = v;
    const keys = fx.keys[name];
    if (keys?.length === 1 && rule.key) {
      // One keyframe (0.2.5): the parameter is animated and has that value at every time, whatever its ordinary
      // value says (OFX evaluates an animated parameter from its keys; VEGAS's legacy records do the same).
      const only = rule.key(keys[0].value);
      if (only !== undefined) {
        if (v !== undefined && JSON.stringify(only) !== JSON.stringify(v)) notes.push({ code: 'fx-single-key', status: 'inferred', title: 'A parameter with one keyframe uses the keyframe\'s value, not the different ordinary one stored beside it', native: `${native}: ${name}` });
        params[rule.id] = only;
      }
    }
    if (keys && keys.length > 1) {
      if (kind === 'color-curves') continue; // whole curves per key: `animateCurves`
      if (!rule.key) { notes.push({ code: 'fx-keys-static', status: 'partial', title: 'Keyframes of a parameter SandBox reads as part of another were not carried over (its first value is used)', native: `${native}: ${name}` }); continue; }
      const out: ParamKey[] = [];
      for (const k of [...keys].sort((a, b) => a.time - b.time)) {
        const value = rule.key(k.value);
        if (value === undefined || (out.length && out[out.length - 1].time === k.time)) continue;
        const { interp, bezier } = ofxInterp(k.interp);
        if (bezier) notes.push({ code: 'fx-bezier', status: 'partial', title: 'Bézier keyframes became linear', native });
        out.push({ time: k.time, interp, value });
      }
      if (out.length > 1) anim[rule.id] = out;
    }
  }
  if (kind === 'spherize-2' && params.width !== undefined && params.height === undefined) params.height = params.width;
  if (kind === 'pixelate') params.proportional = false;
  // Picture in Picture's one Scale keeps the proportions (Fixed Shape), which is also its mode when none is stored.
  if (kind === 'picture-in-picture' && params.scaleX !== undefined && params.scaleY === undefined) {
    params.scaleY = params.scaleX;
    if (anim.scaleX) anim.scaleY = structuredClone(anim.scaleX);
  }
  if (kind === 'color-corrector-secondary') secondarySelection(fx, params, notes);
  const unit = UNIT_NOTES[kind];
  if (unit) notes.push({ code: 'fx-units', status: SEEN.has(kind) ? 'implemented' : 'inferred', title: unit, native });
  if (kind === 'color-curves') {
    const text = fx.params.Property;
    const decoded = typeof text === 'string' ? decodeColorCurves(text) : null;
    const preset = !decoded && text === undefined && fx.preset ? componentById('color-curves', 'video-fx')?.presets.find((p) => p.name === fx.preset) : undefined;
    if (preset) {
      Object.assign(params, structuredClone(preset.params));
      notes.push({ code: 'curves-preset', status: 'inferred', title: 'Color Curves without stored curves: the curves of the preset it names were used (SandBox\'s copy of that VEGAS preset)', native: `${native} — preset "${fx.preset}"` });
    } else if (!decoded && text === undefined && (!fx.preset || fx.preset === '(Default)')) {
      // Nothing stored and the default preset: straight curves, which is what the default is.
    } else if (!decoded) {
      notes.push({ code: 'curves-unreadable', status: 'partial', title: 'Color Curves settings could not be read (straight curves used)', native: fx.preset ? `${native} — preset "${fx.preset}"` : native });
    } else {
      [params.red, params.green, params.blue, params.alpha] = decoded.curves;
      notes.push({ code: 'curves-read', status: 'implemented', title: 'Color Curves: the four curves read as red, green, blue and alpha with VEGAS\'s Bézier handles (order and shape borne out by the owner\'s VEGAS render of one project)', native });
      if (decoded.dropped) notes.push({ code: 'curves-points', status: 'partial', title: 'Color Curves with more than 32 points per curve were simplified', native });
    }
    animateCurves(fx, params, anim, notes);
  }
  const e = createEffect(kind, params as never);
  e.bypass = fx.bypass;
  // Channels only for parameters SandBox animates (all of these do).
  const defs = new Set(EFFECT_INFO[kind].params.map((d) => d.id));
  const kept = Object.fromEntries(Object.entries(anim).filter(([id]) => defs.has(id)));
  if (Object.keys(kept).length) e.anim = kept;
  return e;
}

/**
 * Color Curves' keyframes (0.2.6): each key holds the whole record, so its four curves become four
 * channels on the same times; a curve that is the same at every key stays an ordinary value. How
 * VEGAS moves between curves of different numbers of points was measured for one pair (`mixCurves`),
 * so this is reported as inferred; keys that do not decode leave the ordinary curves, and the record keeps
 * them.
 */
function animateCurves(fx: NativeFx, params: Params, anim: Channels, notes: MapNote[]): void {
  const keys = [...(fx.keys.Property ?? [])].sort((a, b) => a.time - b.time);
  if (!keys.length) return;
  const decoded = keys.map((k) => (k.text === undefined ? null : decodeColorCurves(k.text)));
  if (decoded.some((d) => !d)) {
    notes.push({ code: 'curves-keys-unread', status: 'partial', title: 'Animated Color Curves whose keyframes could not be read were not carried over (the ordinary curves are used, the keyframes are kept)', native: fx.plugin });
    return;
  }
  let moving = false;
  (['red', 'green', 'blue', 'alpha'] as const).forEach((id, c) => {
    const def = EFFECT_INFO['color-curves'].params.find((d) => d.id === id) as CurveDef;
    const values = decoded.map((d) => sanitizeCurve(def, d!.curves[c]) ?? d!.curves[c]);
    params[id] = values[0];
    if (values.every((v) => JSON.stringify(v) === JSON.stringify(values[0]))) return;
    moving = true;
    anim[id] = keys.map((k, i) => ({ time: k.time, interp: ofxInterp(k.interp).interp, value: values[i], handles: 'share' }));
  });
  if (keys.some((k) => ofxInterp(k.interp).bezier)) notes.push({ code: 'fx-bezier', status: 'partial', title: 'Bézier keyframes became linear', native: fx.plugin });
  if (moving) notes.push({ code: 'curves-animated', status: 'inferred', title: 'Animated Color Curves carried over, each key with its whole curves (the keys are read exactly; the way between them follows VEGAS\'s as measured on one curve of the owner\'s render, not yet for handles that stand straight up)', native: fx.plugin });
}

/**
 * The legacy Linear Blur candidate (class 8DBE8301…): two 64-bit numbers per
 * record and keyframe, read as Angle and Amount (inferred; see the catalog).
 * Each keyframe holds both, so both animate on the keys' times.
 */
function legacyLinearBlur(fx: NativeFx): Effect | null {
  const pair = (d: Uint8Array | undefined): [number, number] | undefined => {
    if (!d || d.length < 16) return undefined;
    const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const a = v.getFloat64(0, true);
    const b = v.getFloat64(8, true);
    return Number.isFinite(a) && Number.isFinite(b) ? [((a % 360) + 360) % 360, Math.max(0, Math.min(1, b))] : undefined;
  };
  const keys = fx.nativeKeys.map((k) => ({ time: k.time, interp: curveInterp(k.curve).interp, value: pair(k.data) }))
    .filter((x): x is { time: number; interp: Interp; value: [number, number] } => !!x.value)
    .sort((a, b) => a.time - b.time).filter((x, i, a) => i === 0 || x.time !== a[i - 1].time);
  const first = keys[0]?.value ?? pair(fx.data);
  if (!first) return null;
  const e = createEffect('linear-blur', { angle: first[0], amount: first[1] } as never);
  e.bypass = fx.bypass;
  if (keys.length > 1) {
    const anim: Channels = {};
    if (new Set(keys.map((k) => k.value[0])).size > 1) anim.angle = keys.map((k) => ({ time: k.time, interp: k.interp, value: k.value[0] }));
    if (new Set(keys.map((k) => k.value[1])).size > 1) anim.amount = keys.map((k) => ({ time: k.time, interp: k.interp, value: k.value[1] }));
    if (Object.keys(anim).length) e.anim = anim;
  }
  return e;
}

/**
 * The Secondary Color Corrector's selection (0.2.4): VEGAS limits luminance, saturation and hue
 * only where their switches are on; otherwise SandBox selects the whole range. Ranges in 0–255 are
 * read as fractions; the hue width (degrees) as ± half around its centre. Animated limits are not
 * carried over (their first values are used).
 */
function secondarySelection(fx: NativeFx, params: Params, notes: MapNote[]): void {
  const on = (n: string) => (num(fx.params[n]) ?? 0) !== 0;
  const v = (n: string, d: number) => num(fx.params[n]) ?? d;
  const f = (x: number) => Math.min(1, Math.max(0, x / 255));
  [params.lumMin, params.lumMax] = on('LimitLuminance') ? [f(v('LimitLuminanceLow', 0)), f(v('LimitLuminanceHigh', 255))] : [0, 1];
  [params.satMin, params.satMax] = on('LimitSaturation') ? [f(v('LimitSaturationLow', 0)), f(v('LimitSaturationHigh', 255))] : [0, 1];
  if (on('LimitHue')) {
    const c = ((v('LimitHueCenter', 0) % 360) + 360) % 360;
    params.hueRange = Math.min(180, Math.max(0, v('LimitHueWidth', 360) / 2));
    const k = (n: number) => { const t = (n + c / 60) % 6; return 1 - Math.max(0, Math.min(1, Math.min(t, 4 - t))); };
    params.select = [k(5), k(3), k(1), 1];
  } else params.hueRange = 180;
  const smooth = Math.max(on('LimitLuminance') ? v('LimitLuminanceSmooth', 0) : 0, on('LimitSaturation') ? v('LimitSaturationSmooth', 0) : 0, on('LimitHue') ? v('LimitHueSmooth', 0) : 0);
  params.smoothness = Math.min(1, smooth / 255);
  if (Object.keys(fx.keys).some((n) => n.startsWith('Limit') && (fx.keys[n]?.length ?? 0) > 1)) notes.push({ code: 'fx-keys-static', status: 'partial', title: 'Animated selection limits were not carried over (their first values are used)', native: fx.plugin });
}

/**
 * The legacy Border (class 7F6B9FB2…, 0.2.4): a 32-bit type (0 Blurred, 1 Beveled, 2 Solid), then
 * 32-bit floats size, angle and four color components (catalog.ts has the evidence). Each keyframe
 * holds all of them; values that change between keys animate.
 */
function legacyBorder(fx: NativeFx, notes: MapNote[]): Effect | null {
  const read = (d: Uint8Array | undefined) => {
    if (!d || d.length < 28) return undefined;
    const dv = new DataView(d.buffer, d.byteOffset, d.byteLength);
    const type = ['blurred', 'beveled', 'solid'][dv.getInt32(0, true)];
    const f = [4, 8, 12, 16, 20, 24].map((o) => dv.getFloat32(o, true));
    if (!type || !f.every(Number.isFinite)) return undefined;
    // Blue, green, red and alpha, like the other legacy colors (0.2.6: the Pyramid of THE EPICNESS OF FLIPPY is blue in VEGAS's render).
    return { type, size: f[0], angle: ((f[1] % 360) + 360) % 360, color: [f[4], f[3], f[2], f[5]] };
  };
  const keys = fx.nativeKeys.map((k) => ({ time: k.time, interp: curveInterp(k.curve).interp, value: read(k.data) }))
    .filter((x): x is { time: number; interp: Interp; value: NonNullable<ReturnType<typeof read>> } => !!x.value)
    .sort((a, b) => a.time - b.time).filter((x, i, a) => i === 0 || x.time !== a[i - 1].time);
  const first = keys[0]?.value ?? read(fx.data);
  if (!first) return null;
  const e = createEffect('border-2', first as never);
  e.bypass = fx.bypass;
  if (keys.length > 1) {
    const anim: Channels = {};
    for (const id of ['size', 'angle', 'color'] as const) {
      if (new Set(keys.map((k) => JSON.stringify(k.value[id]))).size > 1) anim[id] = keys.map((k) => ({ time: k.time, interp: k.interp, value: k.value[id] }));
    }
    if (Object.keys(anim).length) e.anim = anim;
    if (new Set(keys.map((k) => k.value.type)).size > 1) notes.push({ code: 'fx-keys-static', status: 'partial', title: 'A Border whose type changes between keyframes keeps its first type', native: fx.plugin });
  }
  notes.push({ code: 'fx-units', status: 'implemented', title: UNIT_NOTES['border-2']!, native: fx.plugin });
  return e;
}

/** The legacy Invert: one 64-bit amount per keyframe. */
function legacyInvert(fx: NativeFx): Effect {
  const amount = (d: Uint8Array | undefined) => (d && d.length >= 8 ? new DataView(d.buffer, d.byteOffset, d.byteLength).getFloat64(0, true) : undefined);
  const keys = fx.nativeKeys.map((key) => ({ time: key.time, interp: curveInterp(key.curve).interp, value: amount(key.data) })).filter((x): x is { time: number; interp: Interp; value: number } => x.value !== undefined && Number.isFinite(x.value));
  const value = keys[0]?.value ?? amount(fx.data) ?? 1;
  const e = createEffect('invert', { amount: Math.max(0, Math.min(1, value)) } as never);
  e.bypass = fx.bypass;
  if (keys.length > 1) e.anim = { amount: keys.map((x) => ({ ...x, value: Math.max(0, Math.min(1, x.value)) })).sort((a, b) => a.time - b.time).filter((x, i, a) => i === 0 || x.time !== a[i - 1].time) };
  return e;
}

// Audio.

export const DISTORTION = '39224540-6F92-11D0-AEBC-00A0C9053912';
export const EXPRESS_DISTORTION = '00000002-0F56-11D2-9887-00A0C969725B';
export const PITCH_SHIFT = 'ED1B4100-93BE-11D0-AEBC-00A0C9053912';

// 0.2.4: the classes of SandBox's Reverb, Smooth/Enhance, Chorus, Vibrato and the ExpressFX Delay,
// Chorus and Flange/Wah-Wah. Their record layouts follow BananaV's tables (b90f413, facts about the
// format: each parameter's word and divisor), confirmed by the corpus where values equal VEGAS's
// defaults (Reverb: −35 dB reverb, −20 dB early, 2.5 s, 30 ms; Chorus "Chorus": −6/−4.4 dB, size 3, 40 ms).
export const REVERB = '607682E0-6E21-11D0-AEBC-00A0C9053912';
export const SMOOTH_ENHANCE = '9E3E4540-8339-11D0-AEBC-00A0C9053912';
export const CHORUS = '28D9F1E0-6ECC-11D0-AEBC-00A0C9053912';
export const VIBRATO = 'D6802BA0-A056-11D0-AEBC-00A0C9053912';
export const EXPRESS_DELAY = '00000001-0F56-11D2-9887-00A0C969725B';
export const EXPRESS_CHORUS = '00000000-0F56-11D2-9887-00A0C969725B';
export const EXPRESS_FLANGE = '00000004-0F56-11D2-9887-00A0C969725B';

/** 0.2.5. */
export const AMPLITUDE_MODULATION = 'FDB0D300-6F82-11D0-AEBC-00A0C9053912';
export const SIMPLE_DELAY = '54F29260-79B1-11D0-AEBC-00A0C9053912';
export const PARAMETRIC_EQ = 'A8448720-96FD-11D0-AEBC-00A0C9053912';
export const GAPPER_SNIPPER = '3F901A20-79BE-11D0-AEBC-00A0C9053912';

export const TRACK_NOISE_GATE = '869419DD-501F-11D3-8CDC-00C04F6B8E4C';
export const TRACK_EQ = '8CB69A0A-10E8-11D2-9B89-00104B8D13C2';
export const TRACK_COMPRESSOR = '23C9F225-40EC-11D2-9D36-00C04F8EDC1E';

/** Which SandBox audio effect a DirectX class is (null: none yet). */
export function audioFxKind(plugin: string): AudioEffect['kind'] | null {
  const g = plugin.toUpperCase();
  const now = audioKind026(g);
  if (now) return now;
  return g === DISTORTION ? 'distortion' : g === EXPRESS_DISTORTION ? 'express-distortion-2' : g === PITCH_SHIFT ? 'pitch-shift-2'
    : g === TRACK_NOISE_GATE ? 'track-gate' : g === TRACK_EQ ? 'track-eq' : g === TRACK_COMPRESSOR ? 'track-compressor'
    : g === REVERB ? 'reverb' : g === SMOOTH_ENHANCE ? 'smooth-enhance' : g === CHORUS ? 'chorus-2' : g === VIBRATO ? 'vibrato'
    : g === EXPRESS_DELAY ? 'express-delay' : g === EXPRESS_CHORUS ? 'express-chorus-2' : g === EXPRESS_FLANGE ? 'express-flange-2'
    : g === AMPLITUDE_MODULATION ? 'amplitude-modulation' : g === SIMPLE_DELAY ? 'simple-delay' : g === PARAMETRIC_EQ ? 'parametric-eq' : g === GAPPER_SNIPPER ? 'gapper-snipper' : null;
}

/** A DirectX plug-in's settings record (format GUID first) as SandBox's effect; null when it cannot be read. */
export function mapAudioFx(plugin: string, settings: Uint8Array, bypass: boolean, notes: MapNote[]): AudioEffect | null {
  const kind = audioFxKind(plugin);
  if (!kind || settings.length < 16 + 4) return null;
  // A number past the end of its control is held there, and said so (0.3.4): never changed without a word.
  const make = (k: AudioEffect['kind'], params: Partial<Params>): AudioEffect => {
    const e = createAudioEffect(k, params);
    const info = AUDIO_EFFECT_INFO[k];
    const beyond = info.params.flatMap((d) => (d.type === 'number' && typeof params[d.id] === 'number' && params[d.id] !== (e.params as Params)[d.id] ? [`${d.label} ${params[d.id]}`] : []));
    if (beyond.length) notes.push({ code: 'audio-range', status: 'partial', title: `${info.name}: a value beyond its control's range is used at the range's end`, native: beyond.join(', ') });
    return e;
  };
  if (isAudio026(kind) && kind !== 'pitch-shift-2') {
    const read = readAudio026(plugin, settings);
    if (!read) return null;
    const name = AUDIO_INFO_026[kind].name;
    notes.push({ code: 'audio-layout', status: 'inferred', title: `${name}: its settings are read by BananaV's layout, which no project here has exercised`, native: name });
    if (read.synced) notes.push({ code: 'tempo-sync', status: 'inferred', title: `${name} synced to the tempo: the notes are carried over and follow this project's tempo (VEGAS's project tempo is not read from the file yet)`, native: name });
    const e = make(kind, read.params);
    e.bypass = bypass || read.bypass;
    return e;
  }
  const rec = settings.subarray(16);
  const dv = new DataView(rec.buffer, rec.byteOffset, rec.byteLength);
  const words = Math.floor(rec.length / 4);
  const r = (i: number): number | undefined => (i < words ? dv.getInt32(i * 4, true) : undefined);
  let fx: AudioEffect;
  // Tempo sync (0.2.5): a note of VEGAS's list, its multiplier in thousandths, the switch.
  const sync = (e: AudioEffect, prefix: string, noteAt: number, multiplierAt: number, onAt: number, name: string): void => {
    const note = noteOf(r(noteAt) ?? -1);
    const multiplier = (r(multiplierAt) ?? 0) / 1000;
    const q = e.params as Params;
    if (note && multiplier >= 0.001 && multiplier <= 100) { q[`${prefix}note`] = note; q[`${prefix}multiplier`] = multiplier; }
    if ((r(onAt) ?? 0) <= 0) return;
    if (!note || !(multiplier >= 0.001 && multiplier <= 100)) { notes.push({ code: 'tempo-sync', status: 'partial', title: `${name} synced to the tempo by a note SandBox does not know: its free setting is used`, native: name }); return; }
    q[`${prefix}sync`] = true;
    notes.push({ code: 'tempo-sync', status: 'inferred', title: `${name} synced to the tempo: the note and multiplier are carried over and follow this project's tempo (VEGAS's project tempo is not read from the file yet)`, native: name });
  };
  const f32 = (i: number): number | undefined => (i < words ? dv.getFloat32(i * 4, true) : undefined);
  if (kind === 'track-gate') {
    // Attack (ms), release (ms), threshold (tenths of dB), the plug-in's own bypass word (BananaV's layout; the corpus holds VEGAS's defaults).
    const [attack, release, thr] = [r(0), r(1), r(2)];
    if (attack === undefined || release === undefined || thr === undefined) return null;
    fx = make(kind, { threshold: thr / 10, attack, release });
    // Every record ends with a −1 word; the bypass word exists only before it (not in VEGAS 8's shorter record).
    if (words >= 5 && (r(3) ?? 0) !== 0) fx.bypass = true;
  } else if (kind === 'track-compressor') {
    // Input, output, threshold (dB), ratio, attack, release (ms) as floats; auto gain and smooth saturation words.
    const v = [0, 1, 2, 3, 4, 5].map(f32);
    if (v.some((x) => x === undefined || !Number.isFinite(x))) return null;
    const [input, output, threshold, ratio, attack, release] = v as number[];
    fx = make(kind, { input, output, threshold, ratio, attack, release, autoGain: (r(6) ?? 1) !== 0, smooth: (r(7) ?? 0) !== 0 });
  } else if (kind === 'track-eq') {
    // Per band (words 0–3 gain ×10, 4–7 bandwidth ×10, 8–11 frequency, 12–15 mode + 1, 16–19 rolloff + 1, 20–23 on), bypass at word 25.
    if (words < 24) return null;
    const modes = ['low', 'band', 'high'];
    const params: Record<string, number | boolean | string> = {};
    for (let b = 0; b < 4; b++) {
      const n = b + 1;
      params[`b${n}gain`] = r(b)! / 10;
      params[`b${n}width`] = r(4 + b)! / 10;
      params[`b${n}freq`] = r(8 + b)!;
      params[`b${n}mode`] = modes[r(12 + b)! - 1] ?? 'band';
      params[`b${n}rolloff`] = ['6', '12', '18', '24'][r(16 + b)! - 1] ?? '12';
      params[`b${n}on`] = r(20 + b)! !== 0;
    }
    fx = make(kind, params);
    if (words >= 27 && (r(25) ?? 0) !== 0) fx.bypass = true;
    if (words < 27 && params.b1on !== undefined) notes.push({ code: 'track-eq-legacy', status: 'inferred', title: 'Track EQ from an older record layout (VEGAS 8): its rolloff words read as in later releases (inferred)', native: 'Track EQ' });
    if (words >= 32 && [26, 27, 28, 29, 30, 31].some((i) => r(i) === 0)) notes.push({ code: 'track-eq-channels', status: 'partial', title: 'Track EQ channel switches are not applied (every channel is processed)', native: 'Track EQ' });
  } else if (kind === 'reverb') {
    // Dry, reverb and early out (tenths of dB), mode, early style, decay (tenths of s), pre-delay (ms),
    // bass cut on and its frequency, high cut on and its frequency; the plug-in's bypass word (11).
    if (words < 11) return null;
    fx = make(kind, {
      dry: r(0)! / 10, wet: r(1)! / 10, early: r(2)! / 10, mode: String(r(3)), style: String(r(4)), decay: r(5)! / 10, predelay: r(6)!,
      bassCut: r(7) !== 0, bassFreq: r(8)!, highCut: r(9) !== 0, highFreq: r(10)!,
    });
    if ((r(11) ?? 0) > 0) fx.bypass = true;
  } else if (kind === 'smooth-enhance') {
    if (words < 1) return null;
    fx = make(kind, { operation: r(0)! });
    if (words >= 3 && (r(1) ?? 0) > 0) fx.bypass = true;
  } else if (kind === 'chorus-2') {
    // Input, dry, chorus out (tenths of dB), size, feedback (%), invert, delay (tenths of ms), rate (mHz),
    // depth (%), attenuate, its frequency, invert feedback, bypass word, then tempo sync's period,
    // multiplier (thousandths) and switch.
    if (words < 12) return null;
    fx = make(kind, {
      input: r(0)! / 10, dry: r(1)! / 10, wet: r(2)! / 10, size: r(3)!, feedback: r(4)! / 100, invert: r(5) !== 0, delay: r(6)! / 10,
      rate: r(7)! / 1000, depth: r(8)! / 100, attenuate: r(9) !== 0, cutoff: r(10)!, invertFeedback: r(11) !== 0,
    });
    if ((r(12) ?? 0) > 0) fx.bypass = true;
    sync(fx, '', 13, 14, 15, 'Chorus');
  } else if (kind === 'amplitude-modulation') {
    // Low-pass frequency and switch, stereo pan (%), blend, amplitude (tenths of dB), frequency (mHz), wet and dry
    // (tenths of dB), the graph's point count and points (0–1000, 0…−100); bypass at byte 292, then tempo sync.
    if (words < 9) return null;
    const n = Math.min(32, Math.max(0, r(8)!));
    const graph: number[] = [];
    for (let k = 0; k < n; k++) { const x = r(9 + 2 * k); const y = r(10 + 2 * k); if (x === undefined || y === undefined) break; graph.push(x, y); }
    fx = make(kind, {
      lowFreq: r(0)!, lowPass: r(1) !== 0, pan: r(2)! / 100, blend: r(3) !== 0, amplitude: r(4)! / 10, frequency: r(5)! / 1000, wet: r(6)! / 10, dry: r(7)! / 10, ...(graph.length >= 4 ? { graph } : {}),
    });
    if ((r(73) ?? 0) > 0) fx.bypass = true;
    sync(fx, '', 74, 75, 76, 'Amplitude Modulation');
  } else if (kind === 'simple-delay') {
    // Multiple, time (ms), decay (tenths of s), delay out, dry out (tenths of dB), bypass, then the time's and the decay's tempo sync.
    if (words < 5) return null;
    fx = make(kind, { multiple: r(0) !== 0, time: r(1)! / 1000, decay: r(2)! / 10, wet: r(3)! / 10, dry: r(4)! / 10 });
    if ((r(5) ?? 0) > 0) fx.bypass = true;
    sync(fx, '', 6, 7, 8, 'Simple Delay');
    sync(fx, 'decay', 9, 10, 11, 'Simple Delay');
  } else if (kind === 'parametric-eq') {
    // Style, frequency (Hz), width (tenths of octaves), amount and output (tenths of dB), accuracy.
    if (words < 5) return null;
    fx = make(kind, {
      style: PEQ_STYLES[r(0)!]?.[0] ?? 'band', frequency: r(1)!, width: r(2)! / 10, amount: r(3)! / 10, output: r(4)! / 10, accuracy: PEQ_ACCURACY[r(5) ?? 1]?.[0] ?? 'medium',
    });
  } else if (kind === 'gapper-snipper') {
    // Frequency and length (ten-thousandths of Hz and s), fade (%), effect (0 inserts, 1 cuts).
    if (words < 4) return null;
    fx = make(kind, { frequency: r(0)! / 10000, length: r(1)! / 10000, fade: r(2)!, effect: r(3) === 1 ? 'snipper' : 'gapper' });
  } else if (kind === 'vibrato') {
    // Blend edges, semitones (hundredths), frequency (mHz), output (tenths of dB), the wave's point
    // count and its points (position 0–1000, speed −100–100); the bypass word at byte 276.
    if (words < 5) return null;
    const n = Math.min(32, Math.max(0, r(4)!));
    const graph: number[] = [];
    for (let k = 0; k < n; k++) { const x = r(5 + 2 * k); const y = r(6 + 2 * k); if (x === undefined || y === undefined) break; graph.push(x, y); }
    fx = make(kind, { blend: r(0) !== 0, semitones: r(1)! / 100, frequency: r(2)! / 1000, output: r(3)! / 10, ...(graph.length >= 4 ? { graph } : {}) });
    if ((r(69) ?? 0) > 0) fx.bypass = true;
  } else if (kind === 'express-delay') {
    // Mix (thousandths), delay (tenths of ms), decay (thousandths).
    if (words < 3) return null;
    fx = make(kind, { mix: r(0)! / 1000, delay: r(1)! / 10, decay: r(2)! / 1000 });
  } else if (kind === 'express-chorus-2') {
    // Size, rate (mHz), depth (%), mix (thousandths).
    if (words < 4) return null;
    fx = make(kind, { size: r(0)!, rate: r(1)! / 1000, depth: r(2)! / 100, mix: r(3)! / 1000 });
  } else if (kind === 'express-flange-2') {
    // Effect (0 flange, 2 wah-wah), rate (mHz, word 3), depth (%, word 4), mix (thousandths, word 7).
    if (words < 8) return null;
    fx = make(kind, { effect: r(0)! / 2 >= 0.5 ? 'wah' : 'flange', rate: r(3)! / 1000, depth: r(4)! / 100, mix: r(7)! / 1000 });
  } else if (kind === 'express-distortion-2') {
    const [d, s, h, m] = [r(0), r(1), r(2), r(3)];
    if (d === undefined || s === undefined || h === undefined || m === undefined) return null;
    fx = make(kind, { distortion: d / 1000, slew: s / 1000, hard: h !== 0, mix: m / 1000 });
  } else if (kind === 'pitch-shift-2') {
    const [semi, cents, acc, preserve, mode] = [r(0), r(1), r(2), r(3), r(4)];
    if (semi === undefined || cents === undefined) return null;
    const anti = r(8);
    fx = make(kind, { semitones: semi, cents, accuracy: acc ?? 2, preserve: !!preserve, mode: `a${String(Math.min(19, Math.max(1, (mode ?? 0) + 1))).padStart(2, '0')}`, antiAlias: !!anti });
    if (preserve && (semi || cents)) notes.push({ code: 'pitch-preserve-method', status: 'inferred', title: 'Pitch Shift with Preserve duration is put together from pieces as long as VEGAS\'s stretch mode takes (measured for mode A19); which places VEGAS joins at is not known', native: 'Pitch Shift' });
  } else {
    // Distortion: low-pass on, its frequency, dry and wet (tenths of dB), slew on, slew amount;
    // then each half's point count and points (tenths of dB), positive at word 8, negative at 73.
    const half = (at: number) => {
      const n = Math.min(32, Math.max(0, r(at) ?? 0));
      const pts: number[] = [];
      for (let k = 0; k < n; k++) {
        const x = r(at + 1 + 2 * k);
        const y = r(at + 2 + 2 * k);
        if (x === undefined || y === undefined) break;
        pts.push(x / 10, y / 10);
      }
      return pts.length >= 4 ? pts : null;
    };
    const pos = half(8);
    const neg = half(73);
    const [lp, freq, dry, wet, slew, amount] = [r(0), r(1), r(2), r(3), r(4), r(5)];
    if (dry === undefined || wet === undefined || !pos) return null;
    fx = make(kind, {
      dry: dry / 10, wet: wet / 10, positive: pos, negative: neg ?? pos,
      slew: !!slew, slewAmount: amount ?? 100, lowPass: !!lp, lowFreq: freq ?? 400,
    });
    // The plug-in's own bypass switch (word 138 of the record: byte 552).
    if ((r(138) ?? 0) !== 0) fx.bypass = true;
  }
  if (bypass) fx.bypass = true;
  return fx;
}

// Records.

/** A kept native record as a `NativeFx` (named OFX keyframes from 0.2.1 records; legacy data). */
export function fromRecord(r: NativeRecord): NativeFx {
  const keys: Record<string, NativeParamKey[]> = {};
  for (const [name, list] of Object.entries(r.ofxKeys ?? {})) keys[name] = list.map((k) => ({ time: k.time, interp: k.interp, value: k.value, ...(k.text !== undefined ? { text: k.text } : {}) }));
  return {
    plugin: r.plugin, layout: r.layout ?? '', bypass: !!r.bypass, preset: r.preset,
    params: { ...(r.params ?? {}) }, keys,
    data: r.data ? safeBytes(r.data) : undefined,
    nativeKeys: (r.keys ?? []).map((k) => ({ time: k.time, curve: k.curve, data: safeBytes(k.data) ?? new Uint8Array(0) })),
  };
}

function safeBytes(b64: string): Uint8Array | undefined {
  try {
    return fromBase64(b64);
  } catch {
    return undefined;
  }
}
