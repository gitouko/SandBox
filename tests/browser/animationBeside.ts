import type { Params } from '../../src/core/params.ts';
import { cubeText } from './animationLut.ts';

/** Settings beside which others show at all, by effect or by effect and setting (`animation.ts`). */
const free = { proportional: false, amount: 0.8, width: 0.8, height: 0.5 };
const lights = { threshold: 20, amount: 100, boost: 100, maskMode: 'effect', maskSoftness: 30, maskCornerRadius: 20, maskWidth: 60, maskHeight: 40, maskAngle: 20 };
const masks = Object.fromEntries([1, 2, 3, 4, 5].flatMap((n) => [[`enable${n}`, true], [`width${n}`, 0.3], [`height${n}`, 0.3], [`location${n}`, [0.1 + n * 0.14, 0.2 + n * 0.1]], [`feather${n}`, 0.2], [`opacity${n}`, 0.8]]));
const tables: Params = { lut: cubeText(1), curveY: [0, 0, -0.2, 0, 0.2, 0.2, 1, 1, -0.2, -0.2, 0.2, 0] };

export const BESIDE: Record<string, Params[]> = {
  swirl: [free], 'swirl-2': [free], spherize: [free], 'spherize-2': [free], 'pinch-punch': [free], 'pinch-punch-2': [free],
  mirror: [{ angle: 35, center: [0.2, 0.3], background: [0, 0, 0, 1] }],
  convolution: [{ normalize: false, r1c1: 1, r2c2: 2, r3c3: 1, scale: 0.4 }, { r1c1: 1, r2c2: 2, r3c3: 1, scale: 1 }],
  'gradient-map': [{ count: 9 }], 'gradient-map-2': [{ count: 9 }],
  'film-effects specks': [{ grain: 0, jitter: 0, flicker: 0, lines: 0, specks: 1 }],
  'picture-in-picture': [{ mode: 'parallelogram', scaleX: 0.5, scaleY: 0.4, shear: 10 }],
  ...Object.fromEntries(['topLeft', 'topRight', 'bottomLeft', 'bottomRight'].map((c) => [`picture-in-picture ${c}`, [{ mode: 'free-form' }]])),
  crop: [{ xCrop: 0.5, yCrop: 0.5 }], 'brightness-contrast': [{ contrast: 0.5 }],
  'color-corrector': [{ lowMagnitude: 0.5 }], 'color-corrector-2': [{ lowMagnitude: 0.5 }], 'channel-blend': [{ rr: 1, rg: 1, gb: 0.5 }],
  'soft-contrast-2': [{ exterior: 'blur', width: 40, height: 40, horizontalBlur: 20, verticalBlur: 20 }], 'white-balance': [{ amount: 1, neutral: [0.7, 0.5, 0.4, 1] }],
  'lut-filter': [{ lut: cubeText(1) }], 'broadcast-colors': [{ compositeMin: -8 }],
  'color-corrector-secondary-2': [{ satLow: 40, satHigh: 100, satSmooth: 30, saturation: 0, gain: 2 }], 'tiny-planet': [{ latitude: 30, z: 40 }],
  glint: [lights], rays: [lights, { ...lights, maskType: 'wipe' }], 'rays maskProgress': [{ ...lights, maskType: 'wipe' }, { ...lights, maskType: 'bar' }], 'glint maskProgress': [{ ...lights, maskType: 'wipe' }],
  'layer-dimensionality': [{ foreground: 0.4, background: 0.4, intensity: 1, roundness: 0.4 }, { foreground: -0.4, background: -0.4, intensity: 1, shadow: 'none' }],
  'mesh-warp': [{ mesh: Array.from({ length: 162 }, (_, i) => { const p = i >> 1; return i % 2 ? Math.floor(p / 9) / 8 + 0.05 * Math.sin(p * 2.1) : (p % 9) / 8 + 0.05 * Math.sin(p * 1.3); }) }],
  'bezier-masking': [masks],
  ...Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`bezier-masking curve${n}`, [{ ...masks, [`type${n}`]: 'curve' }]])),
  'color-match': [{ sourceMean: [50, 10, 5], sourceSpread: [20, 8, 9], targetMean: [40, -10, 20], targetSpread: [12, 14, 6] }, { matchBrightness: true, sourceMean: [50, 10, 5], sourceSpread: [20, 8, 9], targetMean: [40, -10, 20], targetSpread: [12, 14, 6] }],
  'flicker-control': [{ sensitivity: 5 }], 'color-grading': [tables], 'lens-flare-2': [{ tint: 0.5, intensity: 2, size: 2 }],
};
