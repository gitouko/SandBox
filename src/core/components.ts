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
import { EFFECT_INFO, type EffectKind } from './effects.ts';
import { AUDIO_EFFECT_INFO, type AudioEffectKind } from './audioEffects.ts';
import { GENERATOR_INFO, type GeneratorKind } from './generators.ts';
import type { ParamDef, Params } from './params.ts';
import { TRANSITION_INFO, type TransitionKind } from './transitions.ts';

export type ComponentType = 'video-fx' | 'audio-fx' | 'transition' | 'generator';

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
}

export const TYPE_LABELS: Record<ComponentType, string> = {
  'video-fx': 'Video FX',
  'audio-fx': 'Audio FX',
  transition: 'Transitions',
  generator: 'Media Generators',
};

const fx = (id: EffectKind, category: string, description: string, presets: Preset[]): Component =>
  ({ id, type: 'video-fx', name: EFFECT_INFO[id].name, category, description, params: EFFECT_INFO[id].params, presets: [{ name: 'Default', params: {} }, ...presets] });

const afx = (id: AudioEffectKind, category: string, description: string, presets: Preset[]): Component =>
  ({ id, type: 'audio-fx', name: AUDIO_EFFECT_INFO[id].name, category, description, params: AUDIO_EFFECT_INFO[id].params, presets: [{ name: 'Default', params: {} }, ...presets] });

/** A Distortion preset: both halves' level curves (the negative one defaults to the positive one), levels and switches. */
const dist = (name: string, positive: number[], extra: Params = {}, negative = positive): Preset => ({ name, params: { positive, negative, ...extra } });

const tr = (id: TransitionKind, category: string, description: string, presets: Preset[]): Component =>
  ({ id, type: 'transition', name: TRANSITION_INFO[id].name, category, description, params: TRANSITION_INFO[id].params, presets });

const gen = (id: GeneratorKind, category: string, description: string, presets: Preset[]): Component =>
  ({ id, type: 'generator', name: GENERATOR_INFO[id].name, category, description, params: GENERATOR_INFO[id].params, presets });

/** Pitch is the audio event's own property (`AudioEvent.pitch`, in cents); this entry sets it. */
export const PITCH_SHIFT_ID = 'pitch-shift';

export const COMPONENTS: readonly Component[] = [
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
  afx('express-distortion', 'Distortion', 'A quick distortion: drive, how hard the peaks bend, optional hard clipping and a mix with the untouched sound. VEGAS\'s ExpressFX Distortion settings; SandBox\'s own processing. A separate effect from Distortion.', [
    { name: 'Mangle', params: { distortion: 0, slew: 1, hard: true, mix: 1 } },
    { name: 'Fuzz', params: { distortion: 1, slew: 0.75, hard: false, mix: 0.5 } },
    { name: 'Gristle', params: { distortion: 0.75, slew: 0.25, hard: true, mix: 0.5 } },
    { name: 'Spaced', params: { distortion: 0.05, slew: 0, hard: false, mix: 1 } },
  ]),
  afx('gain', 'Level', 'Raises or lowers the event\'s sound in its chain.', [
    { name: '−6 dB', params: { gain: -6 } },
    { name: '+6 dB', params: { gain: 6 } },
  ]),
  afx('pan', 'Level', 'Pans or balances the event\'s sound in its chain.', [
    { name: 'Left', params: { pan: -1 } },
    { name: 'Right', params: { pan: 1 } },
  ]),
  afx('eq', 'EQ', 'A four-band parametric equalizer in the event\'s chain.', [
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
  gen('text', 'Text', 'Lines of text in a system font, placed and animated with Pan/Crop.', [
    { name: 'Default', params: {} },
    { name: 'Big title', params: { text: 'TITLE', size: 200, bold: true } },
    { name: 'Subtitle', params: { text: 'Subtitle', size: 56, bold: false } },
    { name: 'Red italic', params: { text: 'TEXT', color: '#f20707', bold: true, italic: true } },
  ]),
  gen('solid-color', 'Color', 'A frame filled with one color, transparent or not.', [
    { name: 'Black', params: { color: [0, 0, 0, 1] } },
    { name: 'White', params: { color: [1, 1, 1, 1] } },
    { name: 'Red', params: { color: [1, 0, 0, 1] } },
    { name: 'Green screen', params: { color: [0, 1, 0, 1] } },
    { name: 'Blue', params: { color: [0, 0.2, 1, 1] } },
    { name: '50% black', params: { color: [0, 0, 0, 0.5] } },
  ]),
  gen('color-gradient', 'Color', 'A linear or radial blend between two colors.', [
    { name: 'Black to white', params: {} },
    { name: 'Top to bottom', params: { angle: 90, color1: [0.1, 0.2, 0.6, 1], color2: [0.9, 0.5, 0.2, 1] } },
    { name: 'Radial glow', params: { mode: 'radial', color1: [1, 1, 1, 1], color2: [0, 0, 0, 1] } },
    { name: 'Fade to transparent', params: { color1: [0, 0, 0, 1], color2: [0, 0, 0, 0] } },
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
];

export const componentById = (id: string, type?: ComponentType): Component | undefined =>
  COMPONENTS.find((c) => c.id === id && (!type || c.type === type));

export const componentsOf = (type: ComponentType): Component[] => COMPONENTS.filter((c) => c.type === type);
