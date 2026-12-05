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
  {
    id: PITCH_SHIFT_ID,
    type: 'audio-fx',
    name: 'Pitch Shift',
    category: 'Pitch',
    description: 'Transposes audio events without changing their length. Sets the events\' own pitch (the same value as Event Properties and the = and − keys), so it never stacks with them.',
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
