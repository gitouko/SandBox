/**
 * The catalog of SandBox's components: video effects, audio effects,
 * transitions and media generators, with the metadata the organizer, the
 * editors and the project format share. Parameters, defaults and processing
 * live with each kind (`effects.ts`, `transitions.ts`, `generators.ts`); this
 * module adds what is common: a stable identifier, category, description and
 * factory presets.
 *
 * Identifiers. A component's id is the `kind` stored in projects. It is a
 * short lowercase name, never a display label, and never changes once
 * released (labels may). SandBox's own components use bare names; future
 * components from elsewhere will carry a namespace (`vendor/name`), and
 * mappings to other applications' identifiers (such as VEGAS plug-in names)
 * can refer to these ids without depending on labels.
 *
 * Presets are deterministic built-in parameter sets. Applying one creates or
 * sets the component with those values over its defaults.
 */

import type { Interp } from './anim.ts';
import { EFFECT_INFO, isRetired, type EffectKind } from './effects.ts';
import { AUDIO_EFFECT_INFO, isRevisedAudio, type AudioEffectKind } from './audioEffects.ts';
import { AUDIO_PRESETS_025 } from './audioFx025.ts';
import { AUDIO_INFO_026, AUDIO_KINDS_026, AUDIO_PRESETS_026 } from './audioFx026Info.ts';
import { VIDEO_026 } from './components026.ts';
import { GENERATOR_INFO, TEST_PATTERNS, type GeneratorKind } from './generators.ts';
import { COMPOSITOR_INFO, compositorComponentId, type CompositorKind } from './compositors.ts';
import type { ParamDef, Params } from './params.ts';
import { TRANSITION_INFO, type TransitionKind } from './transitions.ts';
import { KINDS_027 } from './transitions027.ts';
import { TRANSITION_PRESETS_027 } from './transitionPresets027.ts';

export type ComponentType = 'video-fx' | 'audio-fx' | 'transition' | 'generator' | 'compositor';

export interface Preset {
  name: string;
  params: Params;
  /** Transitions: the progress curve. */
  interp?: Interp;
}

export interface Component {
  /** Stable identifier (the stored `kind`). */
  id: string;
  type: ComponentType;
  name: string;
  category: string;
  description: string;
  params: ParamDef[];
  presets: Preset[];
  /** Replaced by a newer effect (0.2.5): kept for projects that have it, not offered for new work. */
  retired?: boolean;
}

export const TYPE_LABELS: Record<ComponentType, string> = {
  'video-fx': 'Video FX',
  'audio-fx': 'Audio FX',
  transition: 'Transitions',
  generator: 'Media Generators',
  compositor: 'Compositors',
};

const fx = (id: EffectKind, category: string, description: string, presets: Preset[]): Component =>
  ({ id, type: 'video-fx', name: EFFECT_INFO[id].name, category, description, params: EFFECT_INFO[id].params, presets: [{ name: 'Default', params: {} }, ...presets], ...(isRetired(id) ? { retired: true } : {}) });

const afx = (id: AudioEffectKind, category: string, description: string, presets: Preset[]): Component =>
  ({ id, type: 'audio-fx', name: AUDIO_EFFECT_INFO[id].name, category, description, params: AUDIO_EFFECT_INFO[id].params, presets: [{ name: 'Default', params: {} }, ...presets], ...(isRevisedAudio(id) ? { retired: true } : {}) });

/** A Distortion preset: both halves' level curves (the negative one defaults to the positive one), levels and switches. */
const dist = (name: string, positive: number[], extra: Params = {}, negative = positive): Preset => ({ name, params: { positive, negative, ...extra } });

/** VEGAS's Reverb presets as its plug-in lists its values: mode, dry, reverb, early, style, decay, pre-delay, bass cut, its frequency, high cut, its frequency. */
const rev = (name: string, v: number[]): Preset => ({ name, params: { mode: String(v[0]), dry: v[1], wet: v[2], early: v[3], style: String(v[4]), decay: v[5], predelay: v[6], bassCut: v[7] === 1, bassFreq: v[8], highCut: v[9] === 1, highFreq: v[10] } });
/** VEGAS's Chorus presets: input, dry, chorus, invert, invert feedback, size, rate, depth, feedback, delay, attenuate, its frequency. */
const cho = (name: string, v: number[]): Preset => ({ name, params: { input: v[0], dry: v[1], wet: v[2], invert: v[3] === 1, invertFeedback: v[4] === 1, size: v[5], rate: v[6], depth: v[7], feedback: v[8], delay: v[9], attenuate: v[10] === 1, cutoff: v[11] } });
const vib = (name: string, semitones: number, frequency: number, graph: number[]): Preset => ({ name, params: { semitones, frequency, output: 0, graph, blend: false } });

const tr = (id: TransitionKind, category: string, description: string, presets: Preset[]): Component =>
  ({ id, type: 'transition', name: TRANSITION_INFO[id].name, category, description, params: TRANSITION_INFO[id].params, presets });

const comp = (kind: CompositorKind, category: string, presets: Preset[]): Component =>
  ({ id: compositorComponentId(kind), type: 'compositor', name: COMPOSITOR_INFO[kind].name, category, description: COMPOSITOR_INFO[kind].description, params: COMPOSITOR_INFO[kind].params, presets: [{ name: 'Default', params: {} }, ...presets] });

const gen = (id: GeneratorKind, category: string, description: string, presets: Preset[]): Component =>
  ({ id, type: 'generator', name: GENERATOR_INFO[id].name, category, description, params: GENERATOR_INFO[id].params, presets });

/** Pitch is the audio event's own property (`AudioEvent.pitch`, in cents); this entry sets it. */
export const PITCH_SHIFT_ID = 'pitch-shift';

const BASE: readonly Component[] = [
  fx('hsl', 'Color', 'Turns hue and scales saturation and luminance in the HSL model.', [
    { name: 'Grayscale', params: { saturation: 0 } },
    { name: 'Vivid', params: { saturation: 1.6 } },
    { name: 'Hue +120°', params: { hue: 1 / 3 } },
    { name: 'Hue +240°', params: { hue: 2 / 3 } },
    { name: 'Brighter', params: { lightness: 1.3 } },
    { name: 'Darker', params: { lightness: 0.7 } },
  ]),
  fx('invert', 'Color', 'Blends each color channel toward its opposite.', [
    { name: 'Half', params: { amount: 0.5 } },
  ]),
  fx('vignette', 'Stylize', 'Covers the edges of the picture with a feathered elliptical color.', [
    { name: 'Soft edges', params: { outer: 0.9, feather: 8 } },
    { name: 'Tight circle', params: { outer: 0.6, aspect: 1.778, feather: 2 } },
    { name: 'White glow', params: { outer: 0.85, feather: 7, color: [1, 1, 1, 1] } },
    { name: 'Red edges', params: { outer: 0.85, feather: 7, color: [1, 0, 0, 1] } },
    { name: 'Cover the middle', params: { outer: 0.45, inner: 0.5, feather: 4, invert: true, color: [0, 0, 0, 0.8] } },
  ]),
  fx('color-curves', 'Color', 'Sends the red, green, blue and alpha channels each through a curve with Bézier handles. VEGAS\'s Color Curves settings; SandBox\'s own processing.', [
    { name: 'Blues and Yellows', params: { blue: [0, 1, -0.2, 0.2, 0.2, -0.2, 1, 0, -0.2, 0.2, 0.2, -0.2] } },
    { name: 'Negative Shadows', params: Object.fromEntries(['red', 'green', 'blue'].map((c) => [c, [0, 1, -0.2, 0, 0.0196, 0.0196, 0.1843, 0.2627, -0.1412, 0.0118, 0.1059, -0.0078, 1, 1, -0.098, -0.098, 0.2, 0]])) },
    { name: 'Increase Contrast', params: Object.fromEntries(['red', 'green', 'blue'].map((c) => [c, [0, 0, -0.2, 0, 0.009, 0.009, 0.1961, 0, -0.051, -0.0863, 0.102, 0.1725, 0.8039, 1, -0.0902, -0.1373, 0.0941, 0.1412, 1, 1, -0.0141, -0.0141, 0, 0]])) },
    { name: 'Night', params: { red: [0, 0, -0.2, 0, 0.2863, 0.0016, 1, 0.3784, -0.1608, -0.202, 0.2, 0], green: [0, 0, -0.2, 0, 0.2863, 0.0016, 1, 0.4902, -0.102, -0.2118, 0.2, 0], blue: [0, 0, -0.2, 0, 0.2863, 0.0016, 1, 0.6706, -0.0941, -0.2431, 0.2, 0] } },
    // 0.2.2: VEGAS's Infrared, its points and handles as BananaV's recreation (b90f413, color_curves.rs) records them;
    // they match the owner's VEGAS screenshot of the preset but were not read from VEGAS itself.
    { name: 'Infrared', params: {
      red: [0, 0, 0, 0, 0.0172, 0.0283, 0.172, 0.17, -0.0748, 0, 0.0682, 0, 0.361, 0.018, -0.0785, 0, 0.2338, 0.0667, 0.96, 1, -0.0449, 0.0733, 0.0133, 0, 1, 1, -0.0133, 0, 0, 0],
      green: [0, 0, 0, 0, 0.0165, 0, 0.165, 0, -0.096, 0.0114, 0.017, -0.1218, 0.315, 0.678, -0.1215, -0.0099, 0.0277, 0, 0.42, 0.631, -0.0551, 0, 0.119, 0, 0.675, 0.875, -0.066, 0, 0.1802, -0.101, 0.881, 0.302, -0.1407, 0.0699, 0.0322, 0, 0.978, 1, -0.0132, 0, 0.0073, 0, 1, 1, -0.0073, 0, 0, 0],
      blue: [0, 0, 0, 0, 0, 0.2941, 0.205, 0.839, -0.083, 0.0295, 0.1761, 0, 0.609, 0.081, -0.0824, 0, 0.0229, 0, 0.722, 0.19, -0.0314, 0, 0.0241, 0, 0.861, 0.028, -0.0756, 0, 0.139, 0.0054, 1, 1, 0, -0.321, 0, 0],
    } },
  ]),
  fx('convolution', 'Stylize', 'Each pixel becomes a weighted sum of itself and its eight neighbours (a 3×3 matrix), optionally turned, normalized and offset. Edges, embossing, sharpening.', [
    { name: 'Find Edges', params: { r1c1: 1, r1c2: 1, r1c3: 1, r2c1: 1, r2c2: -8, r2c3: 1, r3c1: 1, r3c2: 1, r3c3: 1 } },
    { name: 'Emboss', params: { r1c1: 2, r1c2: 0, r1c3: 0, r2c1: 0, r2c2: 0, r2c3: 0, r3c1: 0, r3c2: 0, r3c3: -2, offset: 0.5 } },
    { name: 'Bump', params: { r1c1: 20, r1c2: 0, r1c3: 0, r2c1: 0, r2c2: 1, r2c3: 0, r3c1: 0, r3c2: 0, r3c3: -20 } },
    { name: 'Sharpen', params: { r1c1: 0, r1c2: -1, r1c3: 0, r2c1: -1, r2c2: 5, r2c3: -1, r3c1: 0, r3c2: -1, r3c3: 0 } },
    { name: 'Soften', params: { r1c1: 1, r1c2: 1, r1c3: 1, r2c1: 1, r2c2: 1, r2c3: 1, r3c1: 1, r3c2: 1, r3c3: 1 } },
  ]),
  fx('mirror', 'Distort', 'Reflects one side of a line through the picture onto the other side.', [
    { name: 'Reflect Left', params: { angle: 90 } },
    { name: 'Reflect Right', params: { angle: -90 } },
    { name: 'Reflect Top', params: { angle: 0 } },
    { name: 'Reflect Bottom', params: { angle: 180 } },
  ]),
  fx('spherize', 'Distort', 'Bulges the picture out (or pinches it in) inside an ellipse, as if on a sphere.', [
    { name: 'Pinch', params: { amount: -1 } },
    { name: 'Small bulge', params: { amount: 0.6, width: 0.5, height: 0.5 } },
  ]),
  fx('gaussian-blur', 'Blur', 'Blurs the picture across and up and down by ranges of its longer side, in the channels picked (the others stay sharp).', [
    // VEGAS's preset names and values (as BananaV records them; the corpus confirms "Extreme Blur" 0.19 and "Yellow Glow").
    { name: 'Light Blur', params: { horizontal: 0.01, vertical: 0.01 } },
    { name: 'Soften', params: { horizontal: 0.02, vertical: 0.02 } },
    { name: 'Medium Blur', params: { horizontal: 0.06, vertical: 0.06 } },
    { name: 'Extreme Blur', params: { horizontal: 0.19, vertical: 0.19 } },
    { name: 'Yellow Glow', params: { horizontal: 0.01, vertical: 0.01, blue: false } },
  ]),
  fx('linear-blur', 'Blur', 'Blurs the picture along one direction, as if it moved.', [
    // VEGAS's presets (BananaV's list; the corpus confirms three of them).
    { name: 'Horizontal Light', params: { angle: 0, amount: 0.05 } },
    { name: 'Vertical Light', params: { angle: 90, amount: 0.05 } },
    { name: 'Horizontal Medium', params: { angle: 0, amount: 0.1 } },
    { name: 'Vertical Extreme', params: { angle: 90, amount: 0.2 } },
    { name: '45 Degrees', params: { angle: 45, amount: 0.1 } },
    { name: '30 Degrees Light', params: { angle: 30, amount: 0.05 } },
    { name: '60 Degrees Extreme', params: { angle: 60, amount: 0.2 } },
  ]),
  fx('deform', 'Distort', 'Squeezes, slants or bends the picture\'s edges.', [
    // VEGAS's preset names (BananaV's list): one setting at 1 each, Center image where VEGAS's has it.
    { name: 'Shear Horizontally', params: { centerImage: true, shearHorizontal: 1 } },
    { name: 'Shear Vertically', params: { centerImage: true, shearVertical: 1 } },
    { name: 'Squeeze Top', params: { centerImage: true, squeezeTop: 1 } },
    { name: 'Squeeze Bottom', params: { centerImage: true, squeezeBottom: 1 } },
    { name: 'Squeeze Left', params: { centerImage: true, squeezeLeft: 1 } },
    { name: 'Squeeze Right', params: { centerImage: true, squeezeRight: 1 } },
    { name: 'Curve Top', params: { curveTop: 1 } },
    { name: 'Curve Bottom', params: { curveBottom: 1 } },
    { name: 'Curve Left', params: { curveLeft: 1 } },
    { name: 'Curve Right', params: { curveRight: 1 } },
    { name: 'Bend Horizontally', params: { centerImage: true, curveLeft: 1, curveRight: 1 } },
    { name: 'Bend Vertically', params: { centerImage: true, curveTop: 1, curveBottom: 1 } },
    { name: 'Compress Horizontally', params: { amount: 0.5, centerImage: true, squeezeTop: 1, squeezeBottom: 1 } },
    { name: 'Compress Vertically', params: { amount: 0.5, centerImage: true, squeezeLeft: 1, squeezeRight: 1 } },
  ]),
  // 0.2.4. Presets are SandBox's own settings (VEGAS's preset values for these effects are not established; names say what they do).
  // 0.2.5. Preset names are VEGAS's factory ones (the host's lists); Deform's values are the controlled project's,
  // the others' values BananaV's record of VEGAS's where it has them, else SandBox's own (noted in docs/veg-format.md).
  fx('deform-2', 'Distort', 'Squeezes, slants or bends the picture\'s edges. Geometry, pixel positions and smoothing measured against a VEGAS Pro 18 render.', [
    { name: 'Reset to None', params: {} },
    { name: 'Shear Horizontally', params: { amount: 1, shearHorizontal: 1 } },
    { name: 'Shear Vertically', params: { amount: 1, shearVertical: 1 } },
    { name: 'Squeeze Top', params: { amount: 1, squeezeTop: 1 } },
    { name: 'Squeeze Bottom', params: { amount: 1, squeezeBottom: 1 } },
    { name: 'Squeeze Left', params: { amount: 1, squeezeLeft: 1 } },
    { name: 'Squeeze Right', params: { amount: 1, squeezeRight: 1 } },
    { name: 'Curve Top', params: { amount: 1, centerImage: false, curveTop: 1 } },
    { name: 'Curve Bottom', params: { amount: 1, centerImage: false, curveBottom: 1 } },
    { name: 'Curve Left', params: { amount: 1, centerImage: false, curveLeft: 1 } },
    { name: 'Curve Right', params: { amount: 1, centerImage: false, curveRight: 1 } },
    { name: 'Bend Horizontally', params: { amount: 1, curveLeft: 1, curveRight: 1 } },
    { name: 'Bend Vertically', params: { amount: 1, curveTop: 1, curveBottom: 1 } },
    { name: 'Compress Horizontally', params: { amount: 0.5, squeezeTop: 1, squeezeBottom: 1 } },
    { name: 'Compress Vertically', params: { amount: 0.5, squeezeLeft: 1, squeezeRight: 1 } },
  ]),
  fx('picture-in-picture', 'Composite', 'Moves, turns, scales or slants the whole picture over a transparent frame at its place in the chain, or pins it by its four corners. Drag it in the Video Preview while its settings are open.', [
    { name: 'Whole Frame', params: { scaleX: 1, scaleY: 1 } },
    { name: 'Upper Left, Scaled, No Angle, Opaque', params: { location: [0.25, 0.25], scaleX: 0.333 } },
    { name: 'Upper Right, Scaled, No Angle, Opaque', params: { location: [0.75, 0.25], scaleX: 0.333 } },
    { name: 'Lower Left, Scaled, No Angle, Opaque', params: { location: [0.25, 0.75], scaleX: 0.333 } },
    { name: 'Lower Right, Scaled, No Angle, Opaque', params: { location: [0.75, 0.75], scaleX: 0.333 } },
    { name: 'Middle Left, Scaled, Angled, Translucent', params: { location: [0.25, 0.4], scaleX: 0.433, angle: -35, opacity: 0.75 } },
    { name: 'Tilted board (Free Form)', params: { mode: 'free-form', topLeft: [0.2, 0.15], topRight: [0.8, 0.25], bottomLeft: [0.2, 0.85], bottomRight: [0.8, 0.75] } },
  ]),
  fx('crop', 'Composite', 'Keeps a window of the picture where it is; the rest becomes transparent. The window can be moved, turned and faded.', [
    { name: 'Crop Left Half, No Angle, Opaque', params: { anchor: 'right', xCrop: 0.5, location: [0.75, 0.5] } },
    { name: 'Crop Right Half, No Angle, Opaque', params: { anchor: 'left', xCrop: 0.5, location: [0.25, 0.5] } },
    { name: 'Crop Top Half, No Angle, Opaque', params: { anchor: 'bottom', yCrop: 0.5, location: [0.5, 0.75] } },
    { name: 'Crop Bottom Half, No Angle, Opaque', params: { anchor: 'top', yCrop: 0.5, location: [0.5, 0.25] } },
  ]),
  fx('newsprint', 'Stylize', 'Prints the picture with dots on white paper: in its own colors, in black, or in three inks on grids of their own.', [
    { name: 'Newspaper', params: { dotSize: 0.25, type: 'monochrome' } },
    { name: 'Color Print', params: { dotSize: 0.25, type: 'color' } },
    { name: 'Offset Print', params: { dotSize: 0.25, type: 'offset' } },
    { name: 'Newspaper Zoomed', params: { dotSize: 0.75, type: 'monochrome' } },
    { name: 'Color Print Zoomed', params: { dotSize: 0.75, type: 'color' } },
    { name: 'Offset Print Zoomed', params: { dotSize: 0.75, type: 'offset' } },
  ]),
  fx('levels', 'Color', 'Remaps the colors\' range, or one channel\'s: input and output ends and a gamma for the middle tones.', [
    { name: 'Brighten', params: { inputEnd: 0.7 } },
    { name: 'Darken', params: { inputStart: 0.3 } },
    { name: 'Increase Gamma', params: { gamma: 2 } },
    { name: 'Decrease Gamma', params: { gamma: 0.7 } },
    { name: 'Studio RGB to Computer RGB', params: { inputStart: 0.063, inputEnd: 0.92 } },
    { name: 'Computer RGB to Studio RGB', params: { outputStart: 0.06, outputEnd: 0.92 } },
  ]),
  fx('brightness-contrast', 'Color', 'Lightens or darkens every channel and spreads them from (or draws them toward) a center level.', [
    { name: 'Brighter', params: { brightness: 0.1 } },
    { name: 'Very Bright', params: { brightness: 0.25 } },
    { name: 'Darker', params: { brightness: -0.1 } },
    { name: 'Very Dark', params: { brightness: -0.25 } },
    { name: 'Brighter, More Contrast', params: { brightness: 0.15, contrast: 0.15 } },
    { name: 'Brighter, Less Contrast', params: { brightness: 0.15, contrast: -0.15 } },
    { name: 'Darker, More Contrast', params: { brightness: -0.15, contrast: 0.15 } },
    { name: 'Darker, Less Contrast', params: { brightness: -0.15, contrast: -0.15 } },
    { name: 'Flat', params: { contrast: -0.5 } },
  ]),
  fx('color-corrector', 'Color', 'Adds a color to the dark, the middle and the light tones (three vectorscope wheels), scales saturation, and shapes the luminance with gamma, gain and offset.', [
    { name: 'Red Midtones', params: { midAngle: 103.5, midMagnitude: 0.5 } },
    { name: 'Green Midtones', params: { midAngle: 240.7, midMagnitude: 0.5 } },
    { name: 'Blue Midtones', params: { midAngle: 347.1, midMagnitude: 0.5 } },
    { name: 'Red Highlight', params: { highAngle: 103.5, highMagnitude: 0.5 } },
    { name: 'Green Highlight', params: { highAngle: 240.7, highMagnitude: 0.5 } },
    { name: 'Blue Highlight', params: { highAngle: 347.1, highMagnitude: 0.5 } },
    { name: 'Remove Yellow Cast', params: { lowAngle: 347.1, lowMagnitude: 0.1, midAngle: 347.1, midMagnitude: 0.2, highAngle: 347.1, highMagnitude: 0.1 } },
  ]),
  fx('chroma-keyer', 'Composite', 'Makes a color transparent: a mask from each pixel\'s distance to it, between two thresholds, optionally blurred, with the key\'s spill held down.', [
    { name: 'Blue Screen', params: {} },
    { name: 'Green Screen', params: { color: [0.160784, 0.956863, 0.094118, 1] } },
    { name: 'Pure Red Screen', params: { color: [1, 0, 0, 1] } },
    { name: 'Pure Green Screen', params: { color: [0, 1, 0, 1] } },
    { name: 'Pure Blue Screen', params: { color: [0, 0, 1, 1] } },
    { name: 'Green Screen, firm edges', params: { color: [0, 1, 0, 1], low: 0.2, high: 0.4 } },
  ]),
  fx('channel-blend', 'Color', 'Makes each of red, green, blue and alpha from a weighted mix of all four, plus an offset.', [
    { name: 'Grayscale', params: { rr: 0.299, rg: 0.587, rb: 0.114, gr: 0.299, gg: 0.587, gb: 0.114, br: 0.299, bg: 0.587, bb: 0.114 } },
    { name: 'Red channel only', params: { gg: 0, bb: 0 } },
    { name: 'Green channel only', params: { rr: 0, bb: 0 } },
    { name: 'Blue channel only', params: { rr: 0, gg: 0 } },
    { name: 'Distribute Red', params: { gr: 1, gg: 0, br: 1, bb: 0 } },
    { name: 'Distribute Green', params: { rr: 0, rg: 1, bg: 1, bb: 0 } },
    { name: 'Distribute Blue', params: { rr: 0, rb: 1, gg: 0, gb: 1 } },
    { name: 'RGBA -> BGRA', params: { rr: 0, rb: 1, bb: 0, br: 1 } },
  ]),
  fx('black-white', 'Color', 'Takes each color toward its gray, the plain average of red, green and blue.', [
    { name: '25% Black and White', params: { amount: 0.25 } },
    { name: '50% Black and White', params: { amount: 0.5 } },
    { name: '75% Black and White', params: { amount: 0.75 } },
    { name: '100% Black and White', params: { amount: 1 } },
  ]),
  fx('chroma-blur', 'Blur', 'Blurs the colors only; the luminance keeps its detail. Hides the blocky edges of compressed color.', [
    { name: 'Light Blur', params: { horizontal: 2, vertical: 2 } },
    { name: 'Medium Blur', params: { horizontal: 6, vertical: 6 } },
    { name: 'Maximum Blur', params: { horizontal: 100, vertical: 100 } },
  ]),
  fx('sharpen', 'Sharpen', 'Makes edges and fine detail crisper: each pixel moves away from its neighbours\' average.', [
    { name: 'Light', params: { amount: 0.25 } },
    { name: 'Medium', params: { amount: 0.5 } },
    { name: 'Heavy', params: { amount: 0.75 } },
    { name: 'Very Heavy', params: { amount: 1 } },
  ]),
  fx('radial-blur', 'Blur', 'Blurs the picture toward a center, as when zooming: more the farther out (Proportional), or equally far everywhere.', [
    { name: 'Weak Fixed Radius', params: { type: 'fixed', strength: 0.15 } },
    { name: 'Moderate Fixed Radius', params: { type: 'fixed', strength: 0.4 } },
    { name: 'Intense Fixed Radius', params: { type: 'fixed', strength: 1 } },
    { name: 'Weak Proportional', params: { type: 'proportional', strength: 0.15 } },
    { name: 'Moderate Proportional', params: { type: 'proportional', strength: 0.4 } },
    { name: 'Strong Proportional', params: { type: 'proportional', strength: 1 } },
  ]),
  fx('starburst-2', 'Light', 'Star-shaped rays from the picture\'s bright parts, with VEGAS\'s controls.', [
    { name: 'Simple 4 Point', params: { points: 4, orientation: 45, centerBurst: 0 } },
    { name: 'Bright Center', params: { threshold: 72.51, brilliance: 1796.1, strength: 100, radius: 16.63, points: 4, centerBurst: 87.29, orientation: 45 } },
    { name: 'Six points, wide', params: { points: 6, orientation: 30, radius: 25, aspect: 1.5 } },
  ]),
  fx('light-rays-2', 'Light', 'Rays running out from a light through the picture, optionally held inside an ellipse, tinted and sparkling. VEGAS\'s controls.', [
    { name: 'Weak Light Rays', params: { strength: 0.1 } },
    { name: 'Moderate Light Rays', params: { strength: 0.4 } },
    { name: 'Intense Light Rays', params: { strength: 0.8 } },
    { name: 'High Sensitivity', params: { sensitivity: 1, strength: 0.4 } },
    { name: 'Low Sensitivity', params: { sensitivity: 0, strength: 0.4 } },
    { name: 'Spotlight with Feather', params: { bound: true, radiusX: 0.4, radiusY: 0.6, feather: 0.7 } },
    { name: 'Sparkling Light Rays', params: { sensitivity: 0.8, strength: 0.2, feather: 0, noise: 0.2 } },
  ]),
  fx('tv-simulator-2', 'Stylize', 'An old television with VEGAS\'s controls: the screen\'s stripes and lines, lost line and vertical sync, a rolling band, glowing phosphors and snow. Moves by itself.', [
    { name: 'TV Look', params: {} },
    { name: 'Bad Sync', params: { detailZoom: 1, apertureGrill: 0.316, interlacing: 0.78, lineSync: 0.32, verticalSync: 0.254, scanPhasing: 0.2, phosphorescence: 0.5 } },
    { name: 'Reset to None', params: { detailZoom: 1, apertureGrill: 0, interlacing: 0, lineSync: 1, verticalSync: 1, scanPhasing: 0, phosphorescence: 0, static: 0 } },
    { name: 'Snow', params: { static: 0.6, lineSync: 0.9 } },
  ]),
  fx('soft-contrast-2', 'Color', 'Softer, finer contrast with a highlight glow, trims, a tint and a vignette. VEGAS\'s controls.', [
    { name: 'Soft Moderate Contrast', params: {} },
    { name: 'Heavy Contrast', params: { contrast: 100, stretchRange: 40 } },
    { name: 'Warm Vignette', params: { tint: 32.6, hue: 42.7, exterior: 'black', softness: 50, width: 84, height: 80, cornerRadius: 15 } },
  ]),
  fx('swirl', 'Distort', 'Twists the picture around a centre, most at the middle, nothing at the edge of its area.', [
    { name: 'Full swirl, clockwise', params: { amount: 1 } },
    { name: 'Medium swirl, clockwise', params: { amount: 0.5 } },
    { name: 'Full swirl, counter-clockwise', params: { amount: -1 } },
    { name: 'Medium swirl, counter-clockwise', params: { amount: -0.5 } },
    { name: 'Full swirl, half size', params: { amount: 1, width: 0.5 } },
  ]),
  fx('pinch-punch', 'Distort', 'Pushes the picture out of a centre (punch) or draws it in toward it (pinch).', [
    { name: 'Full punch', params: { amount: 1 } },
    { name: 'Medium punch', params: { amount: 0.5 } },
    { name: 'Full pinch', params: { amount: -1 } },
    { name: 'Medium pinch', params: { amount: -0.5 } },
    { name: 'Full punch, half size', params: { amount: 1, width: 0.5 } },
  ]),
  fx('wave', 'Distort', 'Ripples the picture across, up and down, or both.', [
    { name: 'Large', params: { verticalWaves: 3, horizontalWaves: 3, verticalAmplitude: 0.1, horizontalAmplitude: 0.1 } },
    { name: 'Small', params: { verticalWaves: 12, horizontalWaves: 12, verticalAmplitude: 0.015, horizontalAmplitude: 0.015 } },
    { name: 'Up and down only', params: { horizontalAmplitude: 0 } },
    { name: 'Across only', params: { verticalAmplitude: 0 } },
  ]),
  fx('radial-pixelate', 'Distort', 'Pixelates in rays from a centre (radial) or in rings around it (circular).', [
    { name: 'Weak rays', params: { type: 'radial', strength: 0.5 } },
    { name: 'Strong rays', params: { type: 'radial', strength: 0.95 } },
    { name: 'Weak rings', params: { type: 'circular', strength: 0.1 } },
    { name: 'Strong rings', params: { type: 'circular', strength: 0.5 } },
  ]),
  fx('pixelate', 'Stylize', 'Turns the picture into blocks of one color each.', [
    { name: 'Small', params: { horizontal: 0.05 } },
    { name: 'Large', params: { horizontal: 0.3 } },
    { name: 'Horizontal lines', params: { horizontal: 1, vertical: 0.02, proportional: false } },
    { name: 'Vertical bars', params: { horizontal: 0.04, vertical: 1, proportional: false } },
  ]),
  fx('cookie-cutter', 'Stylize', 'Cuts the picture to a shape (or the shape out of it), repeated across the frame, with a feathered edge and a border.', [
    { name: 'Circle, centre', params: { shape: 'circle', size: 0.4 } },
    { name: 'Square with white border', params: { shape: 'square', size: 0.4, border: 0.1, color: [1, 1, 1, 1] } },
    { name: 'Diamond, soft', params: { shape: 'diamond', size: 0.45, feather: 0.3 } },
    { name: 'Circle cut out', params: { shape: 'circle', method: 'cut', size: 0.3 } },
    { name: 'Grid of circles', params: { shape: 'circle', repeatX: 4, repeatY: 3, size: 0.4 } },
  ]),
  fx('tv-simulator', 'Stylize', 'An old television: scan lines, static, rolling, bad sync, color bleed and glow. Changes every frame by itself.', [
    { name: 'Clean set', params: { stripes: 0.3, noise: 0.03, jitter: 0, bleed: 0.2, glow: 0.1 } },
    { name: 'Bad reception', params: { noise: 0.5, jitter: 0.5, bleed: 0.6 } },
    { name: 'Rolling picture', params: { roll: 0.5, jitter: 0.2 } },
  ]),
  fx('film-effects', 'Stylize', 'Old film: grain, jitter, flicker, dust, scratches and a toned picture. Changes every frame by itself.', [
    { name: 'Very old film', params: { grain: 0.5, jitter: 0.4, flicker: 0.5, specks: 0.6, lines: 0.5, tintAmount: 1 } },
    { name: 'Worn color film', params: { grain: 0.3, jitter: 0.1, flicker: 0.2, specks: 0.3, lines: 0.2, tintAmount: 0.2 } },
  ]),
  fx('gradient-map', 'Color', 'Colors the picture by its brightness through a gradient of up to nine colors.', [
    { name: 'Night vision', params: { count: 3, p1: 0, c1: [0, 0.05, 0, 1], p2: 0.6, c2: [0.1, 0.8, 0.1, 1], p3: 1, c3: [0.8, 1, 0.8, 1] } },
    { name: 'Thermal', params: { count: 5, p1: 0, c1: [0, 0, 0.3, 1], p2: 0.3, c2: [0.5, 0, 0.7, 1], p3: 0.55, c3: [1, 0.2, 0, 1], p4: 0.8, c4: [1, 0.8, 0, 1], p5: 1, c5: [1, 1, 1, 1] } },
    { name: 'Warm duotone', params: { count: 2, c1: [0.2, 0.05, 0, 1], c2: [1, 0.85, 0.6, 1] } },
    { name: 'Cool duotone', params: { count: 2, c1: [0, 0.05, 0.2, 1], c2: [0.7, 0.9, 1, 1] } },
  ]),
  fx('threshold', 'Color', 'Turns each of red, green and blue full or off at a threshold, or the picture into two colors by brightness.', [
    { name: '25 %', params: { threshold: 0.25 } },
    { name: '75 %', params: { threshold: 0.75 } },
    { name: 'Black and white', params: { mode: 'luma' } },
  ]),
  fx('soft-contrast', 'Color', 'Softer, finer contrast (an S-curve), saturation and an optional vignette.', [
    { name: 'Moderate contrast', params: { contrast: 0.4 } },
    { name: 'Heavy contrast', params: { contrast: 0.9, saturation: 1.15 } },
    { name: 'Vignette', params: { contrast: 0.3, vignette: 0.6, vignetteSize: 0.35 } },
  ]),
  fx('sepia', 'Color', 'Tones the picture by its brightness with a color (black and white stay), blended with the original.', [
    { name: 'Warm', params: { color: [0.75, 0.5, 0.25, 1] } },
    { name: 'Cold', params: { color: [0.35, 0.5, 0.65, 1] } },
    { name: 'Neutral', params: { color: [0.5, 0.5, 0.5, 1] } },
    { name: 'Half', params: { amount: 0.5 } },
  ]),
  fx('color-corrector-secondary', 'Color', 'Changes only the colors near a selected one (hue, saturation and luminance ranges with soft edges): hue, saturation, gain, offset and gamma.', [
    { name: 'Desaturate all but reds', params: { select: [1, 0, 0, 1], invert: true, saturation: 0 } },
    { name: 'Saturate greens', params: { select: [0, 0.8, 0, 1], hueRange: 35, saturation: 1.8 } },
    { name: 'Invert the selection\'s color', params: { hueShift: 180 } },
  ]),
  fx('unsharp-mask', 'Sharpen', 'Sharpens by adding the difference between the picture and a blurred copy, where it exceeds a threshold.', [
    { name: 'Light', params: { amount: 0.5, radius: 0.01 } },
    { name: 'Strong', params: { amount: 2, radius: 0.02 } },
    { name: 'Extreme', params: { amount: 6, radius: 0.04 } },
    { name: 'Outline edges', params: { amount: 10, radius: 0.005, threshold: 0.02 } },
  ]),
  fx('glow', 'Light', 'The bright parts of the picture glow: extracted above a threshold, tinted, blurred and added.', [
    { name: 'Soft white glow', params: { threshold: 0.5, radius: 0.3, intensity: 0.8 } },
    { name: 'Intense white glow', params: { threshold: 0.4, radius: 0.2, intensity: 2 } },
    { name: 'Red glow', params: { color: [1, 0.2, 0.15, 1], intensity: 1.5 } },
    { name: 'Blue glow everywhere', params: { threshold: 0.1, color: [0.3, 0.5, 1, 1], radius: 0.4 } },
  ]),
  fx('light-rays', 'Light', 'Rays from a light source shining through the bright parts of the picture.', [
    { name: 'Weak rays', params: { intensity: 0.4 } },
    { name: 'Intense rays', params: { intensity: 1.6, threshold: 0.4, length: 0.8 } },
    { name: 'Golden rays', params: { color: [1, 0.8, 0.4, 1], intensity: 1 } },
  ]),
  fx('starburst', 'Light', 'Star-shaped streaks from the picture\'s highlights.', [
    { name: 'Simple 4 point', params: { rays: 4, rotation: 0 } },
    { name: '8 point', params: { rays: 8, length: 0.4 } },
    { name: 'Bright centre', params: { rays: 6, threshold: 0.5, intensity: 1.5 } },
  ]),
  fx('lens-flare', 'Light', 'The reflections a camera lens makes of a bright light: a glow at the light and reflections along the line through the centre, by lens type.', [
    { name: '35mm lens', params: { lensType: '35mm' } },
    { name: '105mm prime lens', params: { lensType: '105mm' } },
    { name: '70-300mm zoom lens', params: { lensType: '70-300mm' } },
    { name: 'Standard lens', params: { lensType: 'standard' } },
    { name: 'Sunburst', params: { lensType: 'sunburst', lightColor: [1, 0.85, 0.5, 1] } },
  ]),
  fx('border', 'Stylize', 'A border around the picture: solid, blurred into it, or beveled (lit from an angle).', [
    { name: 'Soft edge', params: { type: 'blurred', size: 0.4 } },
    { name: 'Bevel', params: { type: 'beveled', size: 0.4 } },
    { name: 'Solid white border', params: { type: 'solid', size: 0.15, color: [1, 1, 1, 1] } },
    { name: 'Translucent blue border', params: { type: 'solid', size: 0.3, color: [0.2, 0.4, 1, 0.5] } },
  ]),
  fx('bump-map', 'Stylize', 'Lights the picture as a relief whose heights come from one of its channels: a directional light, a spotlight or an omnidirectional light.', [
    { name: 'Spotlight', params: { light: 'spotlight', source: [-1, 1, 3], destination: [0, 0], focus: 0.8 } },
    { name: 'Omnidirectional', params: { light: 'omni', source: [0, 0, 1.5] } },
    { name: 'Deep relief', params: { height: 1, intensity: 0.3 } },
  ]),
  {
    id: PITCH_SHIFT_ID,
    type: 'audio-fx',
    name: 'Event Pitch',
    category: 'Pitch',
    description: 'Transposes audio events without changing their length. Sets the events\' own pitch (the same value as Event Properties and the = and − keys), so it never stacks with them. Not an effect in the chain: for the Pitch Shift plug-in, use Pitch Shift.',
    params: [{ id: 'cents', label: 'Pitch', type: 'number', min: -2400, max: 2400, step: 1, digits: 0, unit: 'cents' }],
    presets: [
      { name: 'Up an octave', params: { cents: 1200 } },
      { name: 'Up a fifth', params: { cents: 700 } },
      { name: 'Up a semitone', params: { cents: 100 } },
      { name: 'Down a semitone', params: { cents: -100 } },
      { name: 'Down a fifth', params: { cents: -700 } },
      { name: 'Down an octave', params: { cents: -1200 } },
      { name: 'Original pitch', params: { cents: 0 } },
    ],
  },
  afx('pitch-shift-fx', 'Pitch', 'VEGAS\'s Pitch Shift plug-in as an Audio Event FX: transposes the sound in the event\'s chain, either like a tape (faster and higher, slower and lower; the event keeps its length) or with Preserve duration. Separate from the event\'s own pitch, which it adds to.', [
    { name: 'Fifth down', params: { semitones: -7 } },
    { name: 'Fifth up', params: { semitones: 7 } },
    { name: 'Third down', params: { semitones: -4 } },
    { name: 'Third up', params: { semitones: 4 } },
    { name: 'Octave up, same length', params: { semitones: 12, preserve: true } },
  ]),
  afx('distortion', 'Distortion', 'Shapes each half of the wave through a level curve (input dB to output dB), with optional slew limiting and low-pass, mixed with the untouched sound. VEGAS\'s Distortion plug-in\'s settings; SandBox\'s own processing.', [
    dist('2:1 Compression starting at -18 dB', [-84, -84, -18, -18, 0, -9]),
    dist('Soft noise gate', [-84, -84, -50, -84, -45.4, -60, -40.6, -46, -36, -36, 0, 0]),
    dist('Fuzz 1', [-84, -84, -44, -34, -24, -34, -24, -14, 0, 0]),
    dist('Fuzz 2', [-84, -84, -44, -34, -24, -34, -24, -14, 0, 0], {}, [-84, -84, -34, -44, -24, -34, -14, -24, 0, 0]),
    dist('Wet slew', [-84, -84, 0, 0], { slew: true, slewAmount: 5 }),
    dist('Slight chip fuzz', [-84, -84, 0, 0], { slew: true, slewAmount: 25 }),
    dist('Transistor 1', [-84, -84, -42, -66, -18, -18, 0, -8]),
    dist('Transistor 2', [-84, -84, -36, -72, -18, -18, 0, -12]),
    dist('Lil\' Warmer', [-84, -84, -30, -24, 0, 0], {}, [-84, -84, -18, -24, 0, 0]),
    dist('Tube 1', [-84, -84, -71, -60, -54, -38, -30, -24, 0, -12], { dry: -5, wet: -1 }),
    dist('Boost positive signal', [-84, -84, -29, -29, -29, -10, 0, 0], { wet: -5 }),
  ]),
  afx('express-distortion-2', 'Distortion', 'A quick distortion: drive, how hard the peaks bend, optional hard clipping and a mix with the untouched sound. VEGAS\'s ExpressFX Distortion settings; hard clipping as measured from VEGAS, the soft curve SandBox\'s own. A separate effect from Distortion.', [
    { name: 'Mangle', params: { distortion: 0, slew: 1, hard: true, mix: 1 } },
    { name: 'Fuzz', params: { distortion: 1, slew: 0.75, hard: false, mix: 0.5 } },
    { name: 'Gristle', params: { distortion: 0.75, slew: 0.25, hard: true, mix: 0.5 } },
    { name: 'Spaced', params: { distortion: 0.05, slew: 0, hard: false, mix: 1 } },
  ]),
  afx('reverb', 'Ambience', 'A room around the sound: early reflections, then a reverberation that falls 60 dB in the decay time, after a pre-delay, with bass and high attenuation; dry, early and reverb levels. VEGAS\'s Reverb settings and factory presets; SandBox\'s own processing (not compared with VEGAS).', [
    rev('Bright hall', [0, 0, -35, -20, 3, 2.5, 30, 1, 20, 1, 12000]),
    rev('Cathedral', [8, 0, -24, -20, 5, 3, 70, 1, 20, 1, 7000]),
    rev('Dense room', [10, 0, -25, -20, 1, 0.6, 1, 1, 20, 1, 5000]),
    rev('Long hall', [4, 0, -35, -30, 2, 2.5, 60, 1, 20, 1, 5000]),
    rev('Medium hall', [2, 0, -30, -30, 1, 1.2, 5, 1, 20, 1, 5000]),
    rev('Medium room', [13, 0, -20, -80, 0, 0.5, 1, 1, 20, 1, 5000]),
    rev('Metal tank', [18, 0, -16, -20, 5, 2.5, 10, 1, 400, 1, 3000]),
    rev('Plate', [16, 0, -35, -20, 3, 2, 15, 1, 20, 0, 5000]),
    rev('Sewer', [18, 0, -16, -20, 3, 2, 15, 1, 20, 1, 10000]),
    rev('Small hall', [2, 0, -24, -20, 1, 1, 10, 1, 20, 1, 8000]),
    rev('Very long hall', [4, 0, -41.8, -30, 5, 5, 45, 1, 100, 1, 10000]),
  ]),
  afx('smooth-enhance', 'EQ', 'Softens the highs (Smooth, below 0) or brings them out (Enhance, above 0), with one first-order filter per channel. VEGAS\'s Smooth/Enhance setting; SandBox\'s own filters (not compared with VEGAS).', [
    { name: 'Boost high frequencies', params: { operation: 3 } },
  ]),
  afx('chorus-2', 'Modulation', 'One to three voices of the sound, each delayed by a time that swings around the chorus delay, with feedback, high attenuation and phase inversion; dry and chorus levels. VEGAS\'s Chorus settings and factory presets (its rate can follow the project\'s tempo); its stages as BananaV\'s, the delay\'s swing as measured from VEGAS.', [
    cho('Fast flange 1', [0, -3.4, -3.4, 0, 0, 1, 0.7, 1, 0.32, 1.2, 0, 5000]),
    cho('Fast flange 2', [0, -5.7, -5.7, 0, 0, 1, 2.3, 0.16, 0.7, 5, 0, 5000]),
    cho('Slow flange 1', [0, -4.9, -5.7, 0, 0, 1, 0.5, 0.75, 0.5, 0.8, 0, 5000]),
    cho('Slow flange 2', [-2, -8, -4.4, 0, 0, 1, 0.5, 1, 0.6, 1.2, 0, 5000]),
    cho('Slow flange 3', [0, -8, -3.1, 0, 0, 1, 0.7, 0.8, 0.2, 0.5, 0, 5000]),
    cho('Slow flange 4', [0, -4.4, -3.1, 0, 0, 1, 0.2, 0.75, 0, 0.6, 0, 5000]),
    cho('Chorus/vibrato 1', [0, -3.7, -3.7, 0, 0, 1, 0.5, 1, 0.57, 10, 0, 5000]),
    cho('Chorus/vibrato 2', [0, -3.7, -6.9, 0, 0, 1, 7, 0.08, 0.37, 29.2, 0, 5000]),
    cho('Chorus 1', [0, -6, -4.4, 0, 0, 3, 0.8, 0.03, 0, 40, 0, 5000]),
    cho('Chorus 2', [0, -6, -6, 0, 0, 2, 0.5, 0.08, 0.15, 30, 0, 5000]),
    cho('Chorus 3', [0, -6, -6, 0, 0, 3, 0.5, 0.08, 0.16, 40.5, 0, 5000]),
    cho('Chorus 4', [0, -4.9, -5.2, 0, 0, 2, 0.5, 0.26, 0.26, 9, 0, 5000]),
    cho('Chorus 5', [0, -4.9, -7.7, 0, 0, 2, 2.1, 0.12, 0.37, 29.2, 0, 5000]),
    cho('Cheap TV', [-2, 0, 0, 1, 0, 2, 0.1, 1, 0, 0.1, 0, 5000]),
    cho('Echo-vibrato 1', [0, -9.2, -14, 0, 0, 2, 6, 0.08, 0.15, 100, 0, 5000]),
    cho('Echo-vibrato 2', [0, -9.2, -6, 0, 0, 1, 6, 0.05, 0, 100, 0, 5000]),
    cho('Echo-vibrato 3', [0, -9.2, -8, 0, 0, 3, 20, 0.01, 0.5, 100, 0, 5000]),
    cho('Echo-vibrato 4', [0, -9.2, -6, 0, 0, 1, 20, 0.01, 0.5, 100, 0, 5000]),
    cho('Vibrato-verb 1', [0, -9.2, -14, 0, 0, 1, 5, 0.01, 0.6, 100, 0, 5000]),
    cho('Vibrato-verb 2', [0, -9.2, -9.1, 0, 0, 3, 7, 0.01, 0.5, 100, 0, 5000]),
    cho('Vibrato-verb 3', [0, -9.2, -6, 0, 0, 3, 5.6, 0.03, 0.6, 100, 0, 5000]),
    cho('Hard flange', [-2, -3.1, -3.1, 0, 0, 1, 0.5, 0.75, 0.9, 0.8, 0, 5000]),
  ]),
  afx('vibrato', 'Pitch', 'Moves the pitch up and down by its graph (one cycle at the modulation frequency, ±100 % of the semitones): the sound is read faster and slower, so it may end early or be cut at the event\'s end. An Audio Event FX only, like Pitch Shift. VEGAS\'s Vibrato settings and factory presets; SandBox\'s own processing (not compared with VEGAS).', [
    vib('Pitch shift octave up', 12, 1, [0, 100, 1000, 100]),
    vib('Pitch shift octave down', 12, 1, [0, -100, 1000, -100]),
    vib('Vibrato 1', 12, 5, [0, 0, 250, 100, 750, -100, 1000, 0]),
    vib('Vibrato 2', 12, 9, [0, 0, 200, 90, 250, 100, 300, 90, 700, -90, 750, -100, 800, -90, 1000, 0]),
    vib('Vibrato 3', 12, 9, [0, 0, 50, 100, 450, 100, 550, -100, 950, -100, 1000, 0]),
    vib('Weird 1', 12, 9, [0, 0, 50, 90, 100, 100, 150, 90, 350, -70, 400, -80, 450, -70, 600, 20, 650, 30, 700, 40, 800, 70, 850, 60, 1000, 0]),
    vib('Triangle', 6, 9, [0, -100, 500, 100, 1000, -100]),
  ]),
  afx('express-delay', 'Ambience', 'Echoes of the sound, each the decay\'s share of the one before, mixed with it. VEGAS\'s ExpressFX Delay settings and factory presets; SandBox\'s own processing.', [
    { name: '1/2 second delay', params: { delay: 500, decay: 0, mix: 0.5 } },
    { name: 'Phased', params: { delay: 3, decay: 0, mix: 0.5 } },
    { name: 'Robot', params: { delay: 10, decay: 0.9, mix: 1 } },
    { name: 'Echo chamber', params: { delay: 250, decay: 0.5, mix: 0.35 } },
    { name: 'Grand canyon', params: { delay: 1000, decay: 0.25, mix: 0.25 } },
    { name: 'Dreamscape', params: { delay: 100, decay: 0.7, mix: 0.4 } },
  ]),
  afx('express-chorus-2', 'Modulation', 'One to three swinging voices of the sound mixed with it. VEGAS\'s ExpressFX Chorus settings and factory presets; the delay\'s swing as measured from VEGAS. A separate effect from Chorus.', [
    { name: 'Wacky 1', params: { size: 1, rate: 4, depth: 0.5, mix: 1 } },
    { name: 'Wacky 2', params: { size: 1, rate: 1, depth: 0.5, mix: 1 } },
    { name: 'Wacky 3', params: { size: 3, rate: 5, depth: 0.1, mix: 0.75 } },
    { name: 'Wacky 4', params: { size: 2, rate: 10, depth: 0.5, mix: 1 } },
    { name: 'Slow light chorus', params: { size: 1, rate: 0.15, depth: 0.25, mix: 0.5 } },
    { name: 'Slow medium chorus', params: { size: 2, rate: 0.3, depth: 0.25, mix: 0.5 } },
    { name: 'Slow heavy chorus', params: { size: 3, rate: 0.3, depth: 0.4, mix: 0.75 } },
    { name: 'Fast light chorus', params: { size: 1, rate: 5, depth: 0.03, mix: 0.4 } },
    { name: 'Fast medium chorus', params: { size: 2, rate: 5, depth: 0.05, mix: 0.5 } },
    { name: 'Fast heavy chorus', params: { size: 3, rate: 4, depth: 0.07, mix: 0.75 } },
    { name: 'Guitar', params: { size: 3, rate: 4, depth: 0.01, mix: 1 } },
  ]),
  afx('express-flange-2', 'Modulation', 'A flange (a short swinging delay fed back) or a wah-wah (a swept band-pass) mixed with the sound. VEGAS\'s ExpressFX Flange/Wah-Wah settings and factory presets; the flange as measured from VEGAS.', [
    { name: 'Bouncing flange', params: { effect: 'flange', rate: 1, depth: 0.5, mix: 0.5 } },
    { name: 'Slow flange', params: { effect: 'flange', rate: 0.2, depth: 0.8, mix: 0.5 } },
    { name: 'Mad flange', params: { effect: 'flange', rate: 20, depth: 1, mix: 1 } },
    { name: 'Tremolo flange', params: { effect: 'flange', rate: 15, depth: 0.25, mix: 0.5 } },
    { name: 'Bouncing wah', params: { effect: 'wah', rate: 1, depth: 0.5, mix: 0.5 } },
    { name: 'Slow wah', params: { effect: 'wah', rate: 0.2, depth: 0.8, mix: 0.5 } },
    { name: 'Mad wah', params: { effect: 'wah', rate: 20, depth: 1, mix: 1 } },
    { name: 'Tremolo wah', params: { effect: 'wah', rate: 15, depth: 0.25, mix: 0.5 } },
  ]),
  ...AUDIO_KINDS_026.map((k) => afx(k, AUDIO_INFO_026[k].category, AUDIO_INFO_026[k].description, AUDIO_PRESETS_026[k])),
  afx('amplitude-modulation', 'Modulation', 'The level follows a wave drawn on a graph, at a frequency or a note of the project\'s tempo; the right channel can run behind the left, and the modulated sound can be softened. VEGAS\'s Amplitude Modulation settings and factory presets; SandBox\'s own processing (not compared with VEGAS).', AUDIO_PRESETS_025['amplitude-modulation']),
  afx('simple-delay', 'Ambience', 'One echo, or many that fall 30 dB in the decay time; the times can follow the project\'s tempo. VEGAS\'s Simple Delay settings and factory presets; SandBox\'s own processing (not compared with VEGAS).', AUDIO_PRESETS_025['simple-delay']),
  afx('parametric-eq', 'EQ', 'One shelf, band-pass or notch/boost, drawn as its response, with a linear-phase filter. VEGAS\'s Parametric EQ settings and factory presets; SandBox\'s own filter (not compared with VEGAS).', AUDIO_PRESETS_025['parametric-eq']),
  afx('gapper-snipper', 'Special', 'Chops the sound: silence put in after every piece (Gapper) or sound cut out after it (Snipper). It moves what follows, so it is an Audio Event FX only; the event keeps its length. VEGAS\'s Gapper/Snipper settings and factory presets; SandBox\'s own processing (not compared with VEGAS).', AUDIO_PRESETS_025['gapper-snipper']),
  afx('gain', 'Level', 'Raises or lowers the event\'s sound in its chain.', [
    { name: '−6 dB', params: { gain: -6 } },
    { name: '+6 dB', params: { gain: 6 } },
  ]),
  afx('pan', 'Level', 'Pans or balances the event\'s sound in its chain.', [
    { name: 'Left', params: { pan: -1 } },
    { name: 'Right', params: { pan: 1 } },
  ]),
  afx('eq', 'EQ', 'Two shelves and two peaks with light, immediate filters (SandBox\'s own; named Parametric EQ before 0.2.5). For VEGAS\'s plug-in of that name see Parametric EQ; Track EQ is VEGAS\'s track equalizer.', [
    { name: 'Bass boost', params: { b1gain: 6 } },
    { name: 'Telephone', params: { b1gain: -24, b2gain: -6, b3gain: 6, b4gain: -24 } },
  ]),
  tr('dissolve', 'Fades', 'One picture fades into the other.', [
    { name: 'Linear', params: {}, interp: 'linear' },
    { name: 'Smooth', params: {}, interp: 'smooth' },
    { name: 'Fast', params: {}, interp: 'fast' },
    { name: 'Slow', params: {}, interp: 'slow' },
  ]),
  tr('linear-wipe', 'Wipes', 'An edge sweeps across the picture at any angle, revealing the next one.', [
    { name: 'From the left', params: { angle: 0 } },
    { name: 'From the right', params: { angle: 180 } },
    { name: 'From the top', params: { angle: 90 } },
    { name: 'From the bottom', params: { angle: 270 } },
    { name: 'Diagonal, soft', params: { angle: 45, feather: 0.6 } },
    { name: 'Hard edge', params: { angle: 0, feather: 0 } },
  ]),
  tr('clock-wipe', 'Wipes', 'A clock hand sweeps around, revealing the next picture.', [
    { name: 'Clockwise', params: {} },
    { name: 'Counterclockwise', params: { direction: 'ccw' } },
    { name: 'From three o\'clock', params: { start: 90 } },
    { name: 'Hard edge', params: { feather: 0 } },
  ]),
  tr('iris', 'Wipes', 'A shape opens onto the next picture or closes onto it.', [
    { name: 'Circle out', params: {} },
    { name: 'Circle in', params: { direction: 'in' } },
    { name: 'Oval out', params: { shape: 'oval' } },
    { name: 'Rectangle out', params: { shape: 'rectangle' } },
    { name: 'Diamond out', params: { shape: 'diamond' } },
  ]),
  tr('push', 'Moves', 'The next picture comes in and pushes the first one out of the frame.', [
    { name: 'Push left', params: { direction: 'left' } },
    { name: 'Push right', params: { direction: 'right' } },
    { name: 'Push up', params: { direction: 'up' } },
    { name: 'Push down', params: { direction: 'down' } },
  ]),
  tr('slide', 'Moves', 'The next picture slides in over the first one, or the first slides away from it.', [
    { name: 'In from the left', params: { direction: 'left', mode: 'in' } },
    { name: 'In from the right', params: { direction: 'right', mode: 'in' } },
    { name: 'In from the top', params: { direction: 'up', mode: 'in' } },
    { name: 'Out to the left', params: { direction: 'left', mode: 'out' } },
    { name: 'Out to the bottom', params: { direction: 'down', mode: 'out' } },
  ]),
  ...KINDS_027.map((k) => tr(k, TRANSITION_PRESETS_027[k].category, TRANSITION_PRESETS_027[k].description, TRANSITION_PRESETS_027[k].presets)),
  gen('text', 'Text', 'Lines of text in a system font, placed and animated with Pan/Crop.', [
    { name: 'Default', params: {} },
    { name: 'Big title', params: { text: 'TITLE', size: 200, bold: true } },
    { name: 'Subtitle', params: { text: 'Subtitle', size: 56, bold: false } },
    { name: 'Red italic', params: { text: 'TEXT', color: '#f20707', bold: true, italic: true } },
    { name: 'Outlined', params: { text: 'OUTLINE', size: 160, outlineWidth: 8, outlineColor: [0, 0, 0, 1] } },
    { name: 'Shadowed', params: { text: 'Shadow', size: 160, shadow: true, shadowOffset: [10, 10], shadowBlur: 10 } },
    { name: 'Wide capitals on black', params: { text: 'THE END', size: 90, bold: false, tracking: 0.4, background: [0, 0, 0, 1] } },
  ]),
  gen('noise-texture', 'Patterns', 'Clouds, smoke, marble, lines, contours or rings from a moving noise between two colors. VEGAS\'s Noise Texture settings; the noise is SandBox\'s own, the same on every machine, so a pattern is like VEGAS\'s but not the same.', [
    { name: 'Clouds', params: { frequency: [4, 3], layers: 5, color1: [0.15, 0.35, 0.75, 1], color2: [1, 1, 1, 1], min: 0.25, max: 0.85 } },
    { name: 'Smoke', params: { style: 'turbulent', frequency: [5, 4], layers: 5, color2: [0.8, 0.8, 0.8, 1] } },
    { name: 'White marble', params: { style: 'marble-light', frequency: [6, 4], layers: 4, color1: [0.95, 0.94, 0.92, 1], color2: [0.45, 0.45, 0.5, 1], amplitude: 0.9 } },
    { name: 'Lightning', params: { style: 'jagged', frequency: [4, 4], layers: 4, color1: [0, 0, 0.1, 1], color2: [0.7, 0.85, 1, 1] } },
    { name: 'Contour map', params: { style: 'contours', frequency: [4, 3], layers: 2 } },
    { name: 'Wood', params: { style: 'rings', frequency: [1, 8], layers: 3, color1: [0.35, 0.2, 0.08, 1], color2: [0.7, 0.45, 0.2, 1] } },
    { name: 'Static', params: { frequency: [30, 30], layers: 5, grain: 1, amplitude: 2, bias: -0.5 } },
  ]),
  gen('credit-roll', 'Text', 'Credits typed as plain lines: headers, single lines and two columns, scrolling past or shown one group after another, each kind of line in its own font. VEGAS\'s Credit Roll settings.', [
    { name: 'Scrolling on black', params: { background: [0, 0, 0, 1] } },
    { name: 'Scrolling, transparent', params: {} },
    { name: 'Timed sequence, fading', params: { effect: 'sequence', background: [0, 0, 0, 1] } },
    { name: 'One line at a time, sliding', params: { effect: 'sequence', display: 'one', wayIn: 'right', wayOut: 'left' } },
    { name: 'Dotted columns', params: { connector: 'dots', gap: 0.3, background: [0, 0, 0, 1] } },
  ]),
  gen('solid-color', 'Color', 'A frame filled with one color, transparent or not.', [
    { name: 'Black', params: { color: [0, 0, 0, 1] } },
    { name: 'White', params: { color: [1, 1, 1, 1] } },
    { name: 'Red', params: { color: [1, 0, 0, 1] } },
    { name: 'Green screen', params: { color: [0, 1, 0, 1] } },
    { name: 'Blue', params: { color: [0, 0.2, 1, 1] } },
    { name: '50% black', params: { color: [0, 0, 0, 0.5] } },
  ]),
  gen('color-gradient', 'Color', 'A blend along a line, round a point, in ellipses or in rectangles, between two colors or through up to sixteen.', [
    { name: 'Black to white', params: {} },
    { name: 'Top to bottom', params: { angle: 90, color1: [0.1, 0.2, 0.6, 1], color2: [0.9, 0.5, 0.2, 1] } },
    { name: 'Radial glow', params: { mode: 'radial', color1: [1, 1, 1, 1], color2: [0, 0, 0, 1] } },
    { name: 'Fade to transparent', params: { color1: [0, 0, 0, 1], color2: [0, 0, 0, 0] } },
    { name: 'Rainbow', params: { stops: [0, 1, 0, 0, 1, 0.17, 1, 1, 0, 1, 0.33, 0, 1, 0, 1, 0.5, 0, 1, 1, 1, 0.67, 0, 0, 1, 1, 0.83, 1, 0, 1, 1, 1, 1, 0, 0, 1] } },
    { name: 'Sunset', params: { angle: 90, stops: [0, 0.07, 0.08, 0.25, 1, 0.45, 0.6, 0.2, 0.4, 1, 0.7, 0.98, 0.45, 0.25, 1, 1, 1, 0.85, 0.45, 1] } },
    { name: 'Chrome', params: { angle: 90, stops: [0, 0.9, 0.95, 1, 1, 0.48, 0.35, 0.45, 0.6, 1, 0.5, 0.1, 0.1, 0.12, 1, 0.75, 0.6, 0.55, 0.5, 1, 1, 1, 0.98, 0.9, 1] } },
    { name: 'Elliptical vignette', params: { mode: 'elliptical', stops: [0, 0, 0, 0, 0, 0.6, 0, 0, 0, 0, 1.3, 0, 0, 0, 1] } },
    { name: 'Rectangular frame', params: { mode: 'rectangular', stops: [0, 0.1, 0.1, 0.1, 1, 0.8, 0.1, 0.1, 0.1, 1, 0.82, 0.9, 0.7, 0.2, 1, 1, 0.4, 0.25, 0.05, 1] } },
  ]),
  gen('checkerboard', 'Patterns', 'Alternating cells of two colors.', [
    { name: 'Black and white', params: {} },
    { name: 'Fine', params: { cell: [30, 30] } },
    { name: 'Transparency grid', params: { color1: [0.6, 0.6, 0.6, 1], color2: [0.4, 0.4, 0.4, 1], cell: [16, 16] } },
    { name: 'Diamonds', params: { rotation: 45, cell: [100, 100] } },
  ]),
  gen('shapes', 'Shapes', 'A filled rectangle or ellipse.', [
    { name: 'White rectangle', params: {} },
    { name: 'Red circle', params: { shape: 'ellipse', size: [400, 400], color: [1, 0, 0, 1] } },
    { name: 'Letterbox bar', params: { size: [1920, 140], center: [0.5, 0.935], color: [0, 0, 0, 1] } },
    { name: 'Ellipse', params: { shape: 'ellipse' } },
  ]),
  // Custom compositors (0.2.4): SandBox's own presets (VEGAS's preset values are not established).
  comp('displacement-map', 'Distort', [
    { name: 'Strong', params: { scaleH: 0.3, scaleV: 0.3 } },
    { name: 'Across only', params: { scaleV: 0 } },
    { name: 'Up and down only', params: { scaleH: 0 } },
    { name: 'Wrapped edges', params: { scaleH: 0.25, scaleV: 0.25, edge: 'wrap' } },
    { name: 'Inputs flipped', params: { flip: true } },
  ]),
  comp('height-map', 'Distort', [
    { name: 'Shallow water', params: { amplitude: 0.05, elevation: 0.05 } },
    { name: 'Deep water', params: { amplitude: 0.15, elevation: 0.4 } },
    { name: 'Smooth surface', params: { smoothness: 31 } },
    { name: 'Fine ripples', params: { smoothness: 2, amplitude: 0.03 } },
  ]),
  comp('bump-map', 'Light', [
    { name: 'Spotlight', params: { light: 'spotlight', source: [0, 0, 1.5], destination: [0, 0] } },
    { name: 'Omnidirectional', params: { light: 'omni', source: [0.5, 0.5, 1] } },
    { name: 'Strong bumps', params: { height: 1, intensity: 0.5 } },
  ]),
  gen('test-pattern', 'Test', 'Color bars and test patterns, drawn at any size (VEGAS\'s Test Pattern presets; the color bars follow their published layouts in full-range RGB).', TEST_PATTERNS.map(([value, label]) => ({ name: label, params: { pattern: value } }))),
];

/** Every component. 0.2.6's video effects stand among the others by category; one that replaces an earlier one has its presets. */
export const COMPONENTS: readonly Component[] = [
  ...VIDEO_026.map((e) => fx(e.kind, e.category, e.description, e.like ? BASE.find((c) => c.id === e.like)!.presets.filter((x) => x.name !== 'Default') : e.presets)),
  ...BASE,
];

export const componentById = (id: string, type?: ComponentType): Component | undefined =>
  COMPONENTS.find((c) => c.id === id && (!type || c.type === type));

export const componentsOf = (type: ComponentType): Component[] => COMPONENTS.filter((c) => c.type === type && !c.retired);
