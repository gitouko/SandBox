/**
 * The catalogue's 0.2.6 video effects: category, what each does and its factory presets. Presets
 * named as VEGAS's hold the values BananaV lists for them. An effect that replaces an earlier one
 * with the same controls shares its presets (`like`).
 */
import type { Preset } from './components.ts';
import { amountFor, neutralOf } from './colorMath026.ts';
import type { Kind026 } from './effects026Info.ts';
import type { Params } from './params.ts';

export interface Entry026 { kind: Kind026; category: string; description: string; presets: Preset[]; like?: string }

const p = (name: string, params: Params): Preset => ({ name, params });
const many = (id: string, list: [string, number][]): Preset[] => list.map(([name, v]) => p(name, { [id]: v }));
const light = (name: string, temperature: number, tint: number, amount: number | null, brightness = 1): Preset => {
  const c = neutralOf(temperature, tint);
  return p(name, { neutral: [...c.map((v) => Math.min(1, v)), 1], temperature, tint, amount: amount ?? amountFor(c), brightness });
};
const legal = (name: string, top: number, setup: boolean): Preset => p(name, { lumaMin: setup ? 7.5 : 0, lumaMax: 100, chromaMax: 100, compositeMin: -20, compositeMax: top, setup });
const drop = (name: string, shadowHeight: number, shadowBlur: number, shadowOpacity: number, at: number[], more: Params = {}): Preset => p(name, { shadow: 'drop', shadowHeight, shadowBlur, shadowOpacity, light: at, ...more });
const range = (x: number, y = x, circular = false, offset = 0.5): Params => ({ rangeX: x, rangeY: y, offset, circular });

export const VIDEO_026: readonly Entry026[] = [
  { kind: 'tv-simulator-3', category: 'Stylize', like: 'tv-simulator-2', presets: [], description: 'An old television with VEGAS\'s controls: stripes and lines of the screen, lost line and vertical sync, a band running down, glowing phosphors and snow. Measured against VEGAS Pro 18\'s own frames; the snow and the tears are VEGAS\'s kind, not its very same ones.' },
  { kind: 'levels-2', category: 'Color', like: 'levels', presets: [], description: 'Remaps the colors\' range, or one channel\'s: input and output ends and a gamma that stays straight near black, as VEGAS\'s.' },
  { kind: 'color-corrector-2', category: 'Color', like: 'color-corrector', presets: [], description: 'Adds a color to the dark, middle and light tones (three vectorscope wheels), scales saturation, and shapes the light with gamma, gain and offset.' },
  { kind: 'chroma-keyer-2', category: 'Composite', like: 'chroma-keyer', presets: [], description: 'Makes a color transparent: a mask from each pixel\'s distance to it in RGB and in hue, saturation and lightness, between two thresholds, optionally blurred, the key\'s spill held down.' },
  { kind: 'sharpen-2', category: 'Sharpen', like: 'sharpen', presets: [], description: 'Makes edges and fine detail crisper, in VEGAS\'s steps of strength.' },
  { kind: 'newsprint-2', category: 'Stylize', like: 'newsprint', presets: [], description: 'Prints the picture with dots on white paper: in its own colors, in black, or in three inks a little apart.' },
  { kind: 'film-effects-2', category: 'Stylize', description: 'Old film: grain, a toned picture, black and white, and marks of age (dust, flicker, hairs, jitter or scratches). Changes every frame by itself.', presets: [
    p('Very Old Film', { grain: 0.15, tint: 0.25, color: [0.75, 0.716875, 0.3525, 1], grayscale: true, particles: true, amount: 0.5 }),
    p('Low Quality Color Film', { grain: 0.15, tint: 0.35, grayscale: false, particles: true, amount: 0.2 }),
    p('Circa 1908', { grain: 0.25, tint: 0.35, color: [0.74902, 0.717647, 0.352941, 1], grayscale: true, particles: true, amount: 0.5 }),
    p('Circa 1980', { grain: 0.1, tint: 0.2, grayscale: false, particles: true, amount: 0.1 }),
  ] },
  { kind: 'color-balance', category: 'Color', description: 'Pushes the colors toward red, green or blue, most in the highlights, the midtones or the shadows.', presets: (['midtones', 'highlights'] as const).flatMap((type) => (['red', 'green', 'blue'] as const).map((c) => p(`${c[0].toUpperCase()}${c.slice(1)} ${type === 'midtones' ? 'Midtones' : 'Highlight'}`, { [c]: 0.1, type }))) },
  { kind: 'white-balance', category: 'Color', description: 'Takes a light\'s cast away: pick what should be gray, or set the light\'s temperature and tint.', presets: [
    light('Tungsten Light Corrected', 3200, 0, null), light('Fluorescent Light Corrected', 4000, 20, null), light('Shade Corrected', 7500, 10, null), light('Warm Light', 9000, 10, null), light('Golden Hour', 12000, 30, null, 1.05), light('Cool Light', 4500, 10, null), light('Moonlight', 3000, 0, 0.8, 0.7)] },
  { kind: 'saturation-adjust', category: 'Color', description: 'Changes saturation by how saturated a color already is: a range round a center, and what lies under and over it.', presets: [
    p('Boost Midtones', { amount: 0.5, center: 0.4, spread: 0.7 }), p('Reduce Minor Color Noise', { amount: -1, center: 0, spread: 0.3, low: -1 }), p('Reduce Oversaturated Colors', { amount: -0.3, center: 0.75, spread: 0.8, high: -0.3 }), p('Selectively Desaturate', { amount: -1, center: 0.5, spread: 0.16 })] },
  { kind: 'lut-filter', category: 'Color', description: 'The colors through a .cube look-up table from this computer (a look, a camera\'s log made viewable). The table is kept in the project.', presets: [] },
  { kind: 'lab-adjust', category: 'Color', description: 'Lightness and the green–magenta and blue–yellow balance in CIE L*a*b*, with the lightness turned round or the color taken away on request.', presets: [
    p('Lighter', { lightness: 1.1 }), p('Darker', { lightness: 0.9 }), p('More Red', { channelA: 0.2 }), p('More Green', { channelA: -0.2 }), p('More Yellow', { channelB: 0.2 }), p('More Blue', { channelB: -0.2 }), p('Invert Luminosity', { invert: true }), p('Half Saturation', { desaturate: 0.5 }), p('Desaturate', { desaturate: 1 })] },
  { kind: 'black-restore', category: 'Color', description: 'Near blacks made black.', presets: many('threshold', [['Streaming', 0.02]]) },
  { kind: 'broadcast-colors', category: 'Color', description: 'Keeps luminance, chrominance and the composite signal within limits in IRE, cut or with a soft knee.', presets: [
    legal('Lenient', 120, false), legal('Lenient - 7.5 Setup', 120, true), legal('Conservative', 110, false), legal('Conservative - 7.5 Setup', 110, true), legal('Extremely Conservative', 100, false), legal('Extremely Conservative - 7.5 Setup', 100, true)] },
  { kind: 'fill-light', category: 'Light', description: 'Adds light to the darker tones, optionally tinted and spread round them.', presets: [p('Moderate', { softness: 3.39 }), p('Strong, Warm', { strength: 75.86, bias: -66.31, tint: 100, softness: 3.39 })] },
  { kind: 'looks', category: 'Color', description: 'Ready-made color looks of films and styles.', presets: [['restored', 'Restored'], ['bleach-bypass', 'Bleach Bypass'], ['cross-process', 'Cross Process'], ['warm-summer', 'Warm Summer'], ['cold-night', 'Cold Night'], ['faded-film', 'Faded Film'], ['high-contrast', 'High Contrast'], ['noir', 'Noir'], ['two-strip', 'Two-Strip Color'], ['neon', 'Neon']].map(([look, name]) => p(name, { look })) },
  { kind: 'swirl-2', category: 'Distort', like: 'swirl', presets: [], description: 'Twists the picture round a centre, nearly two and a half turns in the middle and nothing at the edge of its area.' },
  { kind: 'pinch-punch-2', category: 'Distort', like: 'pinch-punch', presets: [], description: 'Pushes the picture out of a centre (punch) or draws it in toward it (pinch).' },
  { kind: 'spherize-2', category: 'Distort', like: 'spherize', presets: [], description: 'Bulges the picture out (or pinches it in) inside an ellipse, as if on a sphere.' },
  { kind: 'gradient-map-2', category: 'Color', like: 'gradient-map', presets: [], description: 'Colors the picture by its brightness through a smooth gradient of up to nine colors; transparent parts take its first.' },
  { kind: 'wave-2', category: 'Distort', description: 'Ripples the picture across, up and down, or both.', presets: [
    ['Large', 5.4, 5.4, 0.05, 0.05, 0, 0], ['Medium', 14, 14, 0.05, 0.05, 0, 0], ['Small', 20, 20, 0.03, 0.03, 0, 0], ['Vertical Only', 10, 0, 0.04, 0, 0.8, 0], ['Horizontal Only', 0, 10, 0, 0.04, 0, 0.8],
  ].map(([name, vw, hw, va, ha, vp, hp]) => p(name as string, { verticalWaves: vw, horizontalWaves: hw, verticalAmplitude: va, horizontalAmplitude: ha, verticalPhase: Number(vp) / (2 * Math.PI), horizontalPhase: Number(hp) / (2 * Math.PI) } as Params)) },
  { kind: 'bump-map-2', category: 'Stylize', like: 'bump-map', presets: [], description: 'Lights the picture as a relief whose heights come from one of its channels: a directional light, a spotlight or an omnidirectional light.' },
  { kind: 'cookie-cutter-2', category: 'Stylize', description: 'Cuts the picture to a shape (or the shape out of it), repeated across the frame, with a feathered edge and a border.', presets: [
    p('Circle, Center', { shape: 'circle', size: 0.2 }), p('Square, Center, White Border', { shape: 'square', size: 0.2, border: 0.1, color: [1, 1, 1, 1] }), p('Diamond, Center, Blurred', { shape: 'diamond', size: 0.2, feather: 0.3 }),
    p('Circle Cut Out, Center, Blurred', { shape: 'circle', method: 'cut', size: 0.25, feather: 0.5 }), p('Two Rectangles', { shape: 'rectangle', size: 0.2, repeatY: 2 }), p('3x3 Circles', { method: 'cut', size: 0.21, border: 0.084, repeatX: 3, repeatY: 3, color: [0, 0.083, 1, 1] })] },
  { kind: 'border-2', category: 'Stylize', description: 'A border round the picture: solid, blurred into it, or beveled (four facets lit from an angle; at full size a pyramid).', presets: [
    p('Soft Edge', { type: 'blurred', size: 0.05 }), p('Bevel', { type: 'beveled', size: 0.1, angle: 325, color: [1, 1, 1, 1] }), p('Solid White Border', { type: 'solid', size: 0.1, color: [1, 1, 1, 1] }),
    p('Translucent Blue Border', { type: 'solid', size: 0.1, color: [0, 0, 1, 0.5] }), p('Pyramid', { type: 'beveled', size: 1, angle: 240, color: [1, 0.98, 0.69, 1] })] },
  { kind: 'lens-flare-2', category: 'Light', like: 'lens-flare', presets: [], description: 'The reflections a camera lens makes of a bright light: a glowing star at the light and discs and rings along the line through the frame\'s middle, by lens type.' },
  { kind: 'unsharp-mask-2', category: 'Sharpen', description: 'Moves the picture away from a blurred copy of itself, so that edges and detail stand out; below 0 it softens or turns to its negative.', presets: [
    ['Light', 0.2, 0.02, 0], ['Medium', 0.5, 0.02, 0], ['Strong', 0.8, 0.025, 0], ['Extreme', 4, 0.025, 0.1], ['Negative', -2, 1, 0], ['Outline Edges', -3, 0.01, 0],
  ].map(([name, amount, radius, threshold]) => p(name as string, { amount, radius, threshold } as Params)) },
  { kind: 'denoise', category: 'Blur', description: 'Smooths noise and keeps edges: each pixel averaged with those round it whose surroundings look alike. Reads 49 places round each pixel where VEGAS reads 441.', presets: [p('Light', { luminance: 3, chrominance: 3 }), p('Medium', { luminance: 6, chrominance: 8 }), p('Strong', { luminance: 12, chrominance: 15 }), p('Color noise only', { luminance: 0, chrominance: 12 })] },
  { kind: 'defocus', category: 'Blur', description: 'A lens out of focus: bright lights bloom in the iris\'s shape.', presets: [
    p('Circle, Moderate Bloom', { radius: 3.48, threshold: 92.64, strength: 6.78 }), p('Hexagon', { iris: 'hexagon' }), p('Visible Outer Ring', { radius: 3.74, curvature: -100, threshold: 92.64, strength: 6.78 })] },
  { kind: 'quick-blur', category: 'Blur', description: 'The least blur there is: 3 × 3 pixels averaged, mixed in.', presets: many('blend', [['Half', 0.5]]) },
  { kind: 'median', category: 'Blur', description: 'Each pixel takes the middle value of its area (or any other rank): specks go, edges stay. Areas over 15 pixels across are read at 225 places.', presets: [
    p('25%', range(0.25)), p('50%', range(0.5)), p('75%', range(0.75)), p('Light Noise Reduction', range(0.02)), p('Round 50%', range(0.5, 0.5, true)), p('Round Noise Reduction', range(0.02, 0.02, true)), p('Round Extreme Horizontal', range(0.75, 0.1, true)), p('Round Max', range(0.5, 0.5, true, 1))] },
  { kind: 'min-max', category: 'Stylize', description: 'Each pixel takes the darkest or the brightest value of its area.', presets: [p('Min 50%', { operation: 'minimum', rangeX: 0.5, rangeY: 0.5 }), p('Max 50%', { operation: 'maximum', rangeX: 0.5, rangeY: 0.5 })] },
  { kind: 'offset-wrap', category: 'Distort', description: 'Moves the picture and fills what is left with itself, mirrored or repeated, or fits it several times.', presets: [p('Half across', { offset: [0.5, 0] }), p('Four', { count: 2 }), p('Nine, mirrored', { count: 3, wrapX: 'mirror', wrapY: 'mirror' })] },
  { kind: 'black-bar-fill', category: 'Composite', description: 'A picture of other proportions over itself, enlarged and blurred, so no black bars are left.', presets: [
    p('Foreground Scaled', { scale: 0.95 }), p('Foreground Left, No Shadow', { location: [0.158, 0.5], shadow: 0 }), p('Foreground Right, No Shadow', { location: [0.842, 0.5], shadow: 0 }), p('Foreground No Shadow', { shadow: 0 }), p('Foreground Maximum Shadow', { shadow: 1 }), p('Background No Blur', { blur: 0 }), p('Background Maximum Blur', { blur: 1 }), p('Background Maximum Scale', { backScale: 10 })] },
  { kind: 'lens-correction', category: 'Distort', description: 'Straightens what a lens bent, or bends it. The coefficients are typed or matched to the picture; there is no list of lenses.', presets: [p('Wide-angle lens, light', { k2: 0.03 }), p('Wide-angle lens, strong', { k2: 0.1, scale: 1.05 }), p('Action camera', { k1: 0.06, k2: 0.12, scale: 1.1 })] },
  { kind: 'scene-rotation', category: 'Distort', description: 'A 360° picture (2:1) turned on its sphere: its view up or down, left or right, and tilted; stereoscopic halves each on their own. VEGAS\'s Scene Rotation, as BananaV reads its turns.', presets: [
    { name: 'Default', params: {} }, { name: 'Look behind', params: { yAngle: 180 } }, { name: 'Look up', params: { xAngle: 45 } }, { name: 'Horizon tilted', params: { zAngle: 10 } }] },
  { kind: 'stitching', category: 'Distort', description: 'Two fish-eye circles side by side (dual-lens 360° cameras) as one 360° picture, blended in Y′UV where the lenses overlap. After BananaV\'s reading of VEGAS\'s Dual Fish Eye Stitching, with its five cameras.', presets: [
    { name: 'Default', params: {} },
    // VEGAS's names and values, as BananaV lists them (VEGAS's own spelling of the first kept).
    { name: 'Samsumg Gear 360°', params: { fov: 192.46, orientLeft: '0', orientRight: '0', falloffUse: true, falloffFactor: 34, falloffRange: 41.5, center: 0, narrowing: 100, rotation: 0 } },
    { name: 'LG 360° Cam', params: { fov: 192.4, orientLeft: '0', orientRight: '0', falloffUse: false, falloffFactor: 20, falloffRange: 40, center: 0, narrowing: 100, rotation: 0 } },
    { name: 'Ricoh Theta V', params: { fov: 191, orientLeft: '90', orientRight: '-90', falloffUse: true, falloffFactor: 20, falloffRange: 30, center: 0, narrowing: 100, rotation: 0 } },
    { name: 'Ricoh Theta S', params: { fov: 194, orientLeft: '90', orientRight: '-90', falloffUse: true, falloffFactor: 12, falloffRange: 30, center: 2.25, narrowing: 96, rotation: 0 } },
    { name: 'Ricoh Theta', params: { fov: 191, orientLeft: '90', orientRight: '90', falloffUse: true, falloffFactor: 35, falloffRange: 44, center: 0, narrowing: 97, rotation: 0 } }] },
  // 0.3.3: VEGAS's six factory presets, as BananaV lists them (the owner's inventory names the same six).
  { kind: 'color-corrector-secondary-2', category: 'Color', description: 'Corrects only the colors it picks: a range of brightness, of saturation and of hue, each with a soft edge. A color added from a wheel, the hue turned, saturation, gamma, gain, offset and alpha; the picked colors can be chosen on the Video Preview. VEGAS\'s controls and arithmetic, as BananaV measured them.', presets: [
    p('Invert Color', { rotateHue: 180 }),
    p('Desaturate All but Reds', { saturation: 0, hueCenter: 283.5, hueWidth: 300, hueSmooth: 15 }),
    p('Desaturate Highs', { saturation: 0, lumaLow: 192, lumaSmooth: 96 }),
    p('Boost Mids', { saturation: 1.25, gamma: 1.25, lumaLow: 128, lumaHigh: 128, lumaSmooth: 128 }),
    p('Darken Mids', { saturation: 1, gamma: 0.85, lumaLow: 128, lumaHigh: 128, lumaSmooth: 128 }),
    p('Saturate Greens', { saturation: 2.5, hueCenter: 240.7, hueWidth: 30, hueSmooth: 30 })] },
  { kind: 'tiny-planet', category: 'Distort', description: 'A 360° picture (2:1) shown as a little planet, or as a tunnel of sky.', presets: many('latitude', [['Tiny Planet', 0], ['Tiny Sky', 180], ['Flat Horizon', 90]]) },
  { kind: 'add-noise', category: 'Stylize', description: 'Random noise, gray or colored, still or new in every frame.', presets: [p('Medium', {}), p('Grainy', { level: 0.07, gaussian: true }), p('Extreme', { level: 0.84, gaussian: true }), p('Color', { level: 1, monochromatic: false }), p('Screen', { level: 0.214, monochromatic: false })] },
  { kind: 'film-grain', category: 'Stylize', description: 'Grain of any size, stronger on lighter parts as on film. The same frame always has the same grain.', presets: [p('Subtle', {}), p('Extreme', { amount: 0.74, granularity: 0.384 }), p('Color', { amount: 0.74, granularity: 0.652, chromaticity: 1 })] },
  { kind: 'glint', category: 'Light', description: 'Streaks of colored light from the brightest parts.', presets: [
    p('Sparkle', { threshold: 67.04, boost: 44.92, radiusX: 62.04, radiusY: 62.04, hue: 116.78, hueSweep: 240, saturation: 79.49, orientation: 0, streaks: 3 }),
    p('Center Mask, Glint', { threshold: 81.95, boost: 88.8, radiusX: 57.74, radiusY: 73.88, hue: 98, hueSweep: 17.7, saturation: 60, orientation: 0, streaks: 3, maskMode: 'effect', maskType: 'ellipse' })] },
  { kind: 'rays', category: 'Light', description: 'Rays streaming from the bright parts, or from the picture\'s shape, away from a light.', presets: [
    p('Luminance', { threshold: 38.56, amount: 38.23, boost: -33.81, hue: 211.56, hueSweep: 48.81, saturation: 39.41, quality: 0.5 }),
    p('Alpha', { keyAlpha: true, threshold: 38.56, amount: 25, aspect: 1.39, boost: -100, noise: 29.24, hue: 41.74, hueSweep: 180, saturation: 60 })] },
  { kind: 'mask-generator', category: 'Composite', description: 'Makes a mask of the picture\'s brightness, a channel or its alpha, with levels.', presets: [['luminance', 'Luminance Mask'], ['red', 'Red Channel Mask'], ['green', 'Green Channel Mask'], ['blue', 'Blue Channel Mask'], ['alpha', 'Alpha Mask']].map(([type, name]) => p(name, { type })) },
  { kind: 'layer-dimensionality', category: 'Composite', description: 'Gives a picture with transparency depth: a shadow, a glow and an embossed edge lit from anywhere.', presets: [
    drop('Drop Shadow With Dark Inner Glow', 0.021, 0.158, 1, [-3, -0.034, 4.382], { glow: 'inner', glowAmount: 0.1, glowColor: [0, 0, 0, 1], ambience: 1 }), drop('Drop Shadow With Down Light', 0.032, 0.389, 1, [-0.068, 3, 3], { ambience: 1 }),
    drop('Drop Shadow With Embossing', 0.011, 0.379, 0.853, [-3, 3, 3], { foreground: 0.6, intensity: 0.589, ambience: 0.221, roundness: 0, shininess: 0.358 }), drop('Drop Shadow With Subtle Opacity', 0.042, 0.284, 0.453, [1.432, 1.315, 3.573]), drop('Drop Shadow With Up Light', 0.042, 0.263, 0.505, [0.068, -3, 4.921]),
    p('Inner Shadow', { shadow: 'inner', shadowHeight: 0.2, shadowBlur: 0.5 }), p('Outer Glow', { shadow: 'none', glow: 'outer', glowAmount: 0.3, glowColor: [1, 1, 1, 1] })] },
  { kind: 'timecode', category: 'Generate', description: 'The ruler\'s time written over the picture, in any of twelve formats.', presets: [
    p('SMPTE Drop (29.97 fps)', {}), p('SMPTE Drop (29.97 fps), Small', { width: 0.75, height: 0.75 }), p('SMPTE Non-Drop (29.97 fps)', { format: 'smpte-ndf' }), p('SMPTE Film IVTC (23.976 fps)', { format: 'smpte-ivtc' }), p('SMPTE Film (24 fps)', { format: 'smpte-24' }), p('Seconds', { format: 'seconds' }), p('Absolute Frames', { format: 'frames' }), p('Time & Frames', { format: 'time-frames' })] },
  { kind: 'mesh-warp', category: 'Distort', description: 'A grid over the picture whose points are dragged, the picture following them; the mesh animates.', presets: [] },
  { kind: 'bezier-masking', category: 'Composite', description: 'Up to five masks (ovals, rectangles, diamonds or drawn curves) at this place in the chain: they cut what the effects before them made. Pan/Crop\'s own mask is another thing and works on the source.', presets: [
    p('Circle', { type1: 'oval', width1: 0.3, height1: 0.533 }), p('Square', { width1: 0.3, height1: 0.533 }), p('Diamond', { type1: 'diamond', width1: 0.3, height1: 0.533 })] },
  { kind: 'color-match', category: 'Color', description: 'Brings the colors to those of another picture, by their means and spreads in L*a*b*. Both are measured once and kept with the effect.', presets: [
    ['Pastels', false, [48.824, 12.194, 13.697], [28.832, 25.369, 24.064]], ['Inner city', false, [49.294, -0.128, 9.679], [28.105, 1.038, 4.807]], ['Night Sky', true, [12.068, 4.492, -2.919], [8.731, 5.221, 2.93]],
    ['Morning Sunrise', false, [46.484, 6.814, 20.895], [22.432, 5.04, 12.257]], ['South Pacific Sunset', false, [31.107, 40.414, 23.959], [21.357, 21.858, 15.773]], ['Teal and Orange', false, [30.761, 1.674, 6.819], [23.533, 14.46, 27.119]],
  ].map(([name, matchBrightness, sourceMean, sourceSpread]) => p(name as string, { matchBrightness, sourceMean, sourceSpread } as Params)) },
  { kind: 'flicker-control', category: 'Light', description: 'Takes a flicker away by mixing each frame with its neighbours, or adds one. Reduction works on events (Track and Output FX have no neighbouring frames to read) and needs as many pictures as its window.', presets: [
    p('Flicker Reduction', { mode: 'reduction', window: 1, type: 'highlights' }), p('Strong Reduction', { mode: 'reduction', window: 6 }), p('Add 50Hz Flicker', { mode: 'addition', frequency: 50, sensitivity: 0.2 }), p('Add 60Hz Flicker', { mode: 'addition', frequency: 60, sensitivity: 0.2 }), p('Add Celluloid Flicker', { mode: 'addition', frequency: 0, sensitivity: 0.3 })] },
  { kind: 'color-grading', category: 'Color', description: 'Wheels for lift, gamma, gain and offset and for shadows, midtones and highlights, color and HSL curves, temperature, levels, exposure and a look LUT, in VEGAS\'s order.', presets: [
    p('Warm highlights, cool shadows', { shadows: [-0.1, 0, 0.12, 0], highlights: [0.1, 0.03, -0.1, 0] }), p('Film contrast', { contrast: 0.15, saturation: 0.9, lift: [0.02, 0.02, 0.03, 0] }), p('Day for night', { exposure: -1, temperature: -1500, saturation: 0.6 })] },
];
