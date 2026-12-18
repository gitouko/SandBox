/**
 * 0.2.7's nineteen transitions: what each does, worked out per frame pixel. `render/transitions027.ts`
 * draws the same on the GPU; `tests/browser/effects.html` compares the two.
 *
 * Names, settings, their ranges and the factory presets are VEGAS's, as BananaV's panels list them
 * (crates/effects/src/transitions, GPL-3.0-or-later; see THIRD_PARTY_NOTICES.md). The geometry,
 * timing and lighting are SandBox's own and have not been compared with VEGAS renders: no reference
 * project has one of them.
 *
 * Two ways of drawing cover all of them:
 * - cards (Barn Door, Squeeze, Split, Swap, Zoom, Spiral, Portals and the 3D ones): a list of flat
 *   pictures from the back to the front, each a part of A or B carried to the frame by a 3 × 3
 *   matrix, with its own light, opacity and colored border. An edge covers its pixels partly.
 * - a share or a mapping per pixel (Venetian Blinds, Star Wipe, Flash, Cross Effect, the pages and
 *   Gradient Wipe).
 *
 * Positions are frame pixels from the top left, pixel centers at + 0.5; pictures are premultiplied.
 * At progress 0 every one shows A and at 1 exactly B (`applyTransition`).
 */

import { GRADIENT_SIZE, isGradientText, type ParamDef, type Params } from './params.ts';
import type { RGBA, Sampler } from './transitions.ts';

export const KINDS_027 = ['barn-door', 'venetian-blinds', 'star-wipe', 'squeeze', 'split', 'swap', 'zoom', 'spiral', 'flash', 'cross-effect', 'portals',
  'blinds-3d', 'cascade-3d', 'fly-3d', 'shuffle-3d', 'page-loop', 'page-peel', 'page-roll', 'gradient-wipe'] as const;
export type Kind027 = (typeof KINDS_027)[number];
export const isKind027 = (k: string): k is Kind027 => (KINDS_027 as readonly string[]).includes(k);

type Num = Extract<ParamDef, { type: 'number' }>;
const share = (id: string, label: string, help: string, max = 1, digits = 3): Num => ({ id, label, type: 'number', min: 0, max, step: max > 2 ? 0.1 : 0.01, digits, help });
const degrees = (id: string, label: string, help: string): Num => ({ id, label, type: 'number', min: 0, max: 360, step: 1, digits: 1, unit: '°', cyclic: true, help });
const whole = (id: string, label: string, min: number, max: number, help: string): Num => ({ id, label, type: 'number', min, max, step: 1, digits: 0, help });
const choice = (id: string, label: string, options: [string, string][], help?: string): ParamDef => ({ id, label, type: 'choice', options: options.map(([value, l]) => ({ value, label: l })), help });
const flag = (id: string, label: string, help?: string): ParamDef => ({ id, label, type: 'bool', help });
const color = (id: string, label: string, help?: string): ParamDef => ({ id, label, type: 'color', help });
const point = (id: string, label: string, help: string): ParamDef => ({ id, label, type: 'vector', components: [{ label: 'X', min: 0, max: 1, step: 0.01, digits: 3 }, { label: 'Y', min: 0, max: 1, step: 0.01, digits: 3 }], help: `${help} (fractions of the frame from the top left)` });
const BORDER: ParamDef[] = [
  share('borderSize', 'Border size', 'How wide the border along the moving edges is, a part of the frame\'s shorter side'),
  share('borderFeather', 'Border feather', 'How far the border fades out beyond its width, a part of the frame\'s shorter side'),
  color('borderColor', 'Border color'),
];
const NO_BORDER = { borderSize: 0, borderFeather: 0, borderColor: [1, 1, 1, 1] };
const IN_OUT = (into: string, out: string): [string, string][] => [['in', into], ['out', out]];
const SPECULAR = share('specularLight', 'Specular light', 'How bright the light on the moving pictures gets');

/** Gradient Wipe's built-in pictures: the dark parts change first. */
export const GRADIENTS: readonly [string, string][] = [['across', 'Left to right'], ['down', 'Top to bottom'], ['diagonal', 'Diagonal'], ['radial', 'Circle'], ['diamond', 'Diamond'], ['clock', 'Clock'],
  ['spiral', 'Spiral'], ['blinds', 'Blinds'], ['checker', 'Checkerboard'], ['clouds', 'Clouds'], ['blocks', 'Random blocks'], ['waves', 'Waves'], ['custom', 'Custom picture']];
export { GRADIENT_SIZE };

export interface Info027 { name: string; params: ParamDef[]; defaults: Params }
export const INFO_027: Record<Kind027, Info027> = {
  'barn-door': {
    name: 'Barn Door',
    params: [choice('orientation', 'Orientation', [['horizontal', 'Horizontal'], ['vertical', 'Vertical']], 'Horizontal: the doors move across the frame. Vertical: up and down'),
      choice('direction', 'Direction', IN_OUT('In: close with the next picture', 'Out: open onto the next picture')), ...BORDER],
    defaults: { orientation: 'horizontal', direction: 'in', ...NO_BORDER },
  },
  'venetian-blinds': {
    name: 'Venetian Blinds',
    params: [degrees('angle', 'Angle', 'The blinds\' angle: 0 upright blinds, 90 level ones'), share('feather', 'Feather', 'How soft the blinds\' edges are'), whole('blinds', 'Number of blinds', 1, 30, 'How many blinds open across the frame\'s width')],
    defaults: { angle: 90, feather: 0, blinds: 8 },
  },
  'star-wipe': {
    name: 'Star Wipe',
    params: [whole('arms', 'Arms', 2, 32, 'How many points the star has'), share('ratio', 'Ratio', 'How deep the cuts between the points are: 0 a cut to the middle, 1 none'), degrees('angle', 'Angle', 'The star turned'),
      share('feather', 'Feather', 'How soft the star\'s edge is'), share('border', 'Border', 'How wide the colored border along the star\'s edge is'), color('borderColor', 'Border color'),
      point('center', 'Center', 'Where the star grows from'), whole('cycles', 'Cycles', 1, 5, 'How many stars grow one inside the other'),
      choice('waveform', 'Waveform', [['seesaw', 'Seesaw'], ['tooth', 'Tooth']], 'Seesaw: each star grows from its middle. Tooth: from its middle and its edge at once'),
      flag('horizontalFlip', 'Horizontal flip', 'The star upside down'), flag('verticalFlip', 'Vertical flip', 'The star mirrored left to right'),
      flag('horizontalMirror', 'Horizontal mirror', 'The top half repeated upside down at the bottom'), flag('verticalMirror', 'Vertical mirror', 'The left half repeated mirrored on the right'),
      choice('direction', 'Direction', [['forward', 'Forward'], ['reverse', 'Reverse']], 'Forward: the next picture shows inside the star first. Reverse: outside it first')],
    defaults: { arms: 5, ratio: 0.381, angle: 0, feather: 0, border: 0, borderColor: [1, 1, 1, 1], center: [0.5, 0.5], cycles: 1, waveform: 'seesaw', horizontalFlip: false, verticalFlip: false, horizontalMirror: false, verticalMirror: false, direction: 'forward' },
  },
  squeeze: {
    name: 'Squeeze',
    params: [choice('start', 'Start', [['top', 'Top'], ['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['lateral', 'Lateral'], ['vertical', 'Vertical']], 'Where the next picture comes in from: an edge, or a line through the middle (Lateral: level, growing up and down; Vertical: upright, growing sideways)'),
      flag('squeezePrevious', 'Squeeze previous image', 'The first picture is squeezed into what is left of the frame; otherwise the next one comes in over it'), ...BORDER],
    defaults: { start: 'top', squeezePrevious: true, ...NO_BORDER },
  },
  split: {
    name: 'Split',
    params: [point('center', 'Center', 'Where the picture splits into four parts'), choice('splitMode', 'Split mode', [['push', 'Push'], ['wipe', 'Wipe'], ['squeeze', 'Squeeze']], 'How the four parts move: pushed away, cut where they stand, or squeezed'),
      choice('direction', 'Direction', IN_OUT('In: the next picture\'s parts close', 'Out: the first picture\'s parts open')), ...BORDER],
    defaults: { center: [0.5, 0.5], splitMode: 'push', direction: 'out', ...NO_BORDER },
  },
  swap: {
    name: 'Swap',
    params: [choice('direction', 'Direction', [['left', 'Left'], ['right', 'Right'], ['up', 'Up'], ['down', 'Down']], 'Which way the first picture moves aside; the next one moves the other way until they change places'), ...BORDER],
    defaults: { direction: 'left', ...NO_BORDER },
  },
  zoom: {
    name: 'Zoom',
    params: [choice('direction', 'Direction', [['in', 'Zoom in: the next picture grows'], ['out', 'Zoom out: the first picture shrinks']]), point('center', 'Center', 'Where the picture grows from or shrinks into'), ...BORDER],
    defaults: { direction: 'in', center: [0.5, 0.5], ...NO_BORDER },
  },
  spiral: {
    name: 'Spiral',
    params: [share('turns', 'Turns', 'How many times the picture circles on its way', 10, 2), { ...share('zoom', 'Zoom', 'How big the picture is where it starts (in) or ends (out), in percent of the frame', 100, 1), step: 1, unit: '%' },
      choice('orientation', 'Orientation', [['left', 'Left'], ['top', 'Top'], ['right', 'Right'], ['bottom', 'Bottom']], 'The side the picture comes in from or goes out to'),
      choice('motion', 'Motion', [['cw', 'Clockwise'], ['ccw', 'Counterclockwise']]), choice('direction', 'Direction', [['in', 'Spiral in'], ['out', 'Spiral out']]), ...BORDER],
    defaults: { turns: 1, zoom: 50, orientation: 'left', motion: 'cw', direction: 'in', ...NO_BORDER },
  },
  flash: {
    name: 'Flash',
    params: [share('horizontalDiffusion', 'Horizontal diffusion', 'How far the light spreads across'), share('verticalDiffusion', 'Vertical diffusion', 'How far the light spreads up and down'),
      color('tint', 'Tint', 'The color the pictures\' spread light takes: black leaves only the white flash')],
    defaults: { horizontalDiffusion: 0, verticalDiffusion: 0, tint: [0, 0, 0, 1] },
  },
  'cross-effect': {
    name: 'Cross Effect',
    params: [choice('effectType', 'Effect', [['none', 'None'], ['zoom', 'Zoom'], ['pixelate', 'Pixelate'], ['blur', 'Blur']], 'What happens to the pictures while one fades into the other'),
      choice('applyTo', 'Apply to', [['source', 'Source'], ['destination', 'Destination'], ['both', 'Both']], 'The picture going (Source), the one coming or both'), share('fadeRange', 'Fade range', 'How much of the transition the fade takes, around its middle: 0 a cut'),
      { ...share('maxZoom', 'Max zoom', 'How many times larger the pictures grow at most', 128, 2), min: 1 }, share('maxX', 'Max X', 'How wide the blocks grow: 1 the whole frame'), share('maxY', 'Max Y', 'How tall the blocks grow: 1 the whole frame'),
      share('maxBlur', 'Max blur', 'How much the pictures blur at most'), point('source', 'Source point', 'Where the picture going zooms into'), point('destination', 'Destination point', 'Where the picture coming zooms from')],
    defaults: { effectType: 'zoom', applyTo: 'both', fadeRange: 0.5, maxZoom: 8, maxX: 0.2, maxY: 0.2, maxBlur: 0.5, source: [0.5, 0.5], destination: [0.5, 0.5] },
  },
  portals: {
    name: 'Portals',
    params: [whole('seed', 'Random pattern seed', 0, 16_777_216, 'Another number places the portals elsewhere'), whole('squares', 'Squares', 1, 256, 'How many portals open'), share('maxTransparency', 'Max transparency', 'How opaque the portals are: 0 clear, 1 opaque'),
      share('maxOffset', 'Max offset', 'How far the pictures in the portals are moved from their places, at most'), share('maxScale', 'Max scale', 'How much the pictures in the portals are enlarged or reduced, at most'),
      share('borderSize', 'Border size', 'How wide the border round each portal is'), color('borderColor', 'Border color')],
    defaults: { seed: 83, squares: 12, maxTransparency: 0.5, maxOffset: 0.5, maxScale: 0.5, borderSize: 0.5, borderColor: [1, 1, 1, 1] },
  },
  'blinds-3d': {
    name: '3D Blinds',
    params: [whole('divisions', 'Divisions', 1, 64, 'How many blinds the picture is cut into'), whole('extraSpins', 'Extra spins', 0, 10, 'How many more whole turns each blind makes on its way'), share('stagger', 'Stagger', '0: the blinds turn together; higher: one after another'), SPECULAR,
      choice('direction', 'Direction', [['right', 'Left to right'], ['left', 'Right to left'], ['down', 'Top to bottom'], ['up', 'Bottom to top']], 'How the blinds lie and the order they turn in')],
    defaults: { divisions: 8, extraSpins: 0, stagger: 0, specularLight: 1, direction: 'right' },
  },
  'cascade-3d': {
    name: '3D Cascade',
    params: [whole('divisions', 'Divisions', 1, 64, 'How many strips the next picture falls in'), share('twist', 'Twist', 'How much the strips tilt as they fall'), SPECULAR,
      choice('direction', 'Direction', [['right', 'Left to right'], ['down', 'Top to bottom'], ['left', 'Right to left'], ['up', 'Bottom to top']], 'How the strips lie and the order they fall in')],
    defaults: { divisions: 5, twist: 0, specularLight: 1, direction: 'down' },
  },
  'fly-3d': {
    name: '3D Fly In/Out',
    params: [share('farX', 'Far X position', 'Where across the frame the far point is: 0 the left, 1 the right'), share('farY', 'Far Y position', 'Where down the frame the far point is: 0 the top, 1 the bottom'), share('farZ', 'Far Z position', 'How far away the far point is, in frames', 20, 2),
      share('rotationsX', 'X rotations', 'Half turns about the picture\'s level axis', 20, 2), share('rotationsY', 'Y rotations', 'Half turns about its upright axis', 20, 2), share('rotationsZ', 'Z rotations', 'Half turns in the frame\'s plane', 20, 2), SPECULAR,
      choice('direction', 'Direction', [['in', 'Fly in: the next picture comes'], ['out', 'Fly out: the first picture goes']])],
    defaults: { farX: 0.8, farY: 0.4, farZ: 8, rotationsX: 8, rotationsY: 1, rotationsZ: 1, specularLight: 1, direction: 'in' },
  },
  'shuffle-3d': { name: '3D Shuffle', params: [SPECULAR], defaults: { specularLight: 1 } },
  'page-loop': {
    name: 'Page Loop',
    params: [degrees('angle', 'Paper angle', 'Where the paper comes in from: 180 the left, 270 the top, 210 the top left corner'), share('opacity', 'Paper opacity', 'How opaque the paper is as it comes in; it is whole once in'),
      share('radius', 'Loop radius', 'How big the loop is, a part of half the frame'), share('position', 'Loop position', 'Where the loop is: 0 at the frame\'s far side, 1 at the side the paper comes from'), share('perspective', 'Perspective', 'How much nearer the looping paper looks'), color('lightColor', 'Light color')],
    defaults: { angle: 210, opacity: 0.5, radius: 0.4, position: 0.2, perspective: 0.5, lightColor: [1, 1, 1, 1] },
  },
  'page-peel': {
    name: 'Page Peel',
    params: [degrees('angle', 'Peel angle', 'Where the page peels from: 180 the left, 270 the top, 210 the top left corner'), share('radius', 'Fold radius', 'How round the fold is, a part of the frame\'s shorter side'), share('slide', 'Slide amount', 'How far the page also slides away as it peels'),
      share('opacity', 'Peel opacity', 'How opaque the page\'s back is'), share('perspective', 'Perspective', 'How much nearer the curled page looks'), color('lightColor', 'Light color')],
    defaults: { angle: 210, radius: 0.3, slide: 0, opacity: 0.75, perspective: 0.4, lightColor: [1, 1, 1, 1] },
  },
  'page-roll': {
    name: 'Page Roll',
    params: [degrees('angle', 'Roll angle', 'Where the page rolls from: 180 the left, 270 the top, 210 the top left corner'), share('radius', 'Fold radius', 'How thick the roll is, a part of the frame\'s shorter side', 0.2), share('slide', 'Slide amount', 'How far the page also slides away as it rolls'),
      share('opacity', 'Roll opacity', 'How opaque the rolled page is'), share('perspective', 'Perspective', 'How much nearer the rolled page looks'), color('lightColor', 'Light color')],
    defaults: { angle: 210, radius: 0.1, slide: 0, opacity: 0.75, perspective: 0.4, lightColor: [1, 1, 1, 1] },
  },
  'gradient-wipe': {
    name: 'Gradient Wipe',
    params: [choice('gradient', 'Gradient', GRADIENTS.map(([a, b]) => [a, b]), 'The picture whose brightness says when each place changes: dark places first'), { id: 'picture', label: 'Custom picture', type: 'gradient', help: 'A picture of your own, kept in the project as 128 × 128 grays' },
      share('feather', 'Feather', 'How softly each place changes'), flag('invert', 'Invert', 'Bright places first'), share('border', 'Border', 'How wide the colored line at the changing edge is'), color('borderColor', 'Border color')],
    defaults: { gradient: 'clouds', picture: '', feather: 0.1, invert: false, border: 0, borderColor: [1, 1, 1, 1] },
  },
};

// Numbers worked out once a frame.

/** What a pixel reads: which body, its numbers, cards or a gradient as rows of four, and how far A and B are blurred first (σ in frame pixels). */
export interface Plan027 { run: number; p: number[]; n: number; table: Float32Array | null; blur: [number, number, number, number] }
export const RUN = { cards: 0, blinds: 1, star: 2, flash: 3, cross: 4, page: 5, gradient: 6 } as const;
/** Numbers a plan holds, and rows a card takes in its table. */
export const P27 = 28;
export const CARD_ROWS = 7;

const num = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const vec = (v: unknown): [number, number] => (Array.isArray(v) ? [num(v[0], 0.5), num(v[1], 0.5)] : [0.5, 0.5]);
const rgb = (v: unknown): [number, number, number] => (Array.isArray(v) ? [num(v[0], 1), num(v[1], 1), num(v[2], 1)] : [1, 1, 1]);
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const smooth = (t: number) => { const c = clamp01(t); return c * c * (3 - 2 * c); };
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const frac = (v: number) => v - Math.floor(v);
const rad = (d: number) => (d * Math.PI) / 180;

type M3 = number[];
function invert(m: M3): M3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-9) return null;
  return [A, c * h - b * i, b * f - c * e, B, a * i - c * g, c * d - a * f, C, b * g - a * h, a * e - b * d].map((v) => v / det);
}

interface Card {
  /** Frame pixel → the card's own place (u, v, w), 0 to 1 across and down. */
  h: M3;
  pic: 0 | 1;
  /** The part of the picture it shows: left, top, right, bottom as fractions (left above right: mirrored). */
  src?: [number, number, number, number];
  opacity?: number;
  light?: number;
  specular?: number;
  /** Border along these edges: left, right, top, bottom. */
  edges?: [number, number, number, number];
}
interface Border { size: number; feather: number; color: [number, number, number] }

/** A card lying flat in the frame over a rectangle (none under a hundredth of a pixel). */
function flat(x0: number, y0: number, x1: number, y1: number): M3 | null {
  const w = x1 - x0;
  const h = y1 - y0;
  return w > 0.01 && h > 0.01 ? [1 / w, 0, -x0 / w, 0, 1 / h, -y0 / h, 0, 0, 1] : null;
}

function cardPlan(cards: readonly (Card | null)[], border: Border | null): Plan027 {
  const list = cards.filter((c): c is Card => !!c);
  const t = new Float32Array(Math.max(1, list.length) * CARD_ROWS * 4);
  list.forEach((c, i) => {
    const src = c.src ?? [0, 0, 1, 1];
    const edges = border && (border.size > 0 || border.feather > 0) ? c.edges ?? [0, 0, 0, 0] : [0, 0, 0, 0];
    t.set([c.h[0], c.h[1], c.h[2], c.pic, c.h[3], c.h[4], c.h[5], c.opacity ?? 1, c.h[6], c.h[7], c.h[8], border?.size ?? 0, ...src, c.light ?? 1, c.specular ?? 0, border?.feather ?? 0, 0, ...edges, ...(border?.color ?? [0, 0, 0]), 0], i * CARD_ROWS * 4);
  });
  return { run: RUN.cards, p: new Array(P27).fill(0), n: list.length, table: t, blur: [0, 0, 0, 0] };
}

// The 3D ones: pictures as cards in front of a camera one longer side of the frame away.

type V3 = [number, number, number];
const turned = (v: V3, [ax, ay, az]: V3): V3 => {
  let [x, y, z] = v;
  [y, z] = [y * Math.cos(ax) - z * Math.sin(ax), y * Math.sin(ax) + z * Math.cos(ax)];
  [x, z] = [x * Math.cos(ay) + z * Math.sin(ay), -x * Math.sin(ay) + z * Math.cos(ay)];
  [x, y] = [x * Math.cos(az) - y * Math.sin(az), x * Math.sin(az) + y * Math.cos(az)];
  return [x, y, z];
};

/**
 * A card of size `cw` × `ch` whose middle is at `c` (pixels from the frame's middle, z away from the
 * viewer), turned by `a` (about its level axis, its upright one, then in the plane). Its back shows `back`.
 */
function space(w: number, h: number, c: V3, cw: number, ch: number, a: V3, front: Pick<Card, 'pic' | 'src'>, back: Pick<Card, 'pic' | 'src'>, light: number, opacity = 1): (Card & { z: number }) | null {
  const D = Math.max(w, h);
  const U = turned([cw, 0, 0], a);
  const V = turned([0, ch, 0], a);
  const n = turned([0, 0, -1], a);
  const at = (k: 0 | 1 | 2) => [U[k], V[k], c[k] - U[k] / 2 - V[k] / 2];
  const [X, Y, Z] = [at(0), at(1), at(2)];
  // Seen past the camera's plane: not drawn.
  for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) if (D + Z[0] * u + Z[1] * v + Z[2] < D * 0.02) return null;
  // Screen × (D + z) = D × (x, y) + middle × (D + z).
  const W = [Z[0] / D, Z[1] / D, 1 + Z[2] / D];
  const m = [0, 1, 2].map((k) => X[k] + (w / 2) * W[k]).concat([0, 1, 2].map((k) => Y[k] + (h / 2) * W[k]), W);
  const inv = invert(m);
  if (!inv) return null;
  // Which side faces the viewer: the card's outline runs the other way round seen from behind.
  const eye: V3 = [-c[0], -c[1], -D - c[2]];
  const len = Math.hypot(...eye) || 1;
  const facing = (n[0] * eye[0] + n[1] * eye[1] + n[2] * eye[2]) / len;
  const side = facing >= 0 ? front : back;
  // Lit along the view, and by a lamp beside the camera.
  const s = Math.sign(facing) || 1;
  const lamp: V3 = [-0.35 * D - c[0], -0.45 * D - c[1], -D - c[2]];
  const ll = Math.hypot(...lamp) || 1;
  const hv: V3 = [eye[0] / len + lamp[0] / ll, eye[1] / len + lamp[1] / ll, eye[2] / len + lamp[2] / ll];
  const hl = Math.hypot(...hv) || 1;
  const shine = Math.max(0, (s * (n[0] * hv[0] + n[1] * hv[1] + n[2] * hv[2])) / hl) ** 40;
  return { h: inv, ...side, light: 0.35 + 0.65 * Math.abs(n[2]), specular: 0.6 * light * shine, opacity, z: c[2] };
}
const byDepth = (list: ((Card & { z: number }) | null)[]): (Card | null)[] => list.filter((c) => !!c).sort((a, b) => b!.z - a!.z);

/** The lamp comes up and goes again: nothing at either end, where the pictures stand as they are. */
const lampAt = (p: number) => Math.sin(Math.PI * p);
/** A strip's own progress when strips go one after another, each starting `stagger` of the whole later than the one before would finish together. */
const strip = (p: number, i: number, n: number, stagger: number) => (n < 2 ? p : clamp01(p * (1 + stagger * (n - 1)) - stagger * i));

function strips(n: number, dir: string): { level: boolean; order: (i: number) => number } {
  return { level: dir === 'up' || dir === 'down', order: (i) => (dir === 'left' || dir === 'up' ? n - 1 - i : i) };
}

/** The portals' numbers: a small generator of its own (the same on every machine), from the seed. */
export function portalNumbers(seed: number): () => number {
  let s = (Math.trunc(seed) ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** How far out a star reaches toward angle φ from a tip, its tips at 1 and its notches at `ratio`. */
function starRadius(phi: number, arms: number, ratio: number): number {
  const step = Math.PI / arms;
  const f = Math.abs(frac(phi / (2 * step) + 0.5) - 0.5) * 2 * step;
  return (ratio * Math.sin(step)) / (ratio * Math.sin(step - f) + Math.sin(f));
}

/** The gradient a custom picture's text holds (its grays, 0 to 1), or null. */
export function gradientOf(v: unknown): Float32Array | null {
  if (typeof v !== 'string' || !isGradientText(v)) return null;
  return Float32Array.from(atob(v.slice(v.indexOf('|') + 1)), (c) => c.charCodeAt(0) / 255);
}
/** The text that keeps a gradient: its grays as bytes, row by row. */
export function gradientText(name: string, grays: ArrayLike<number>): string {
  let s = '';
  for (let i = 0; i < GRADIENT_SIZE * GRADIENT_SIZE; i++) s += String.fromCharCode(Math.max(0, Math.min(255, Math.round(grays[i]))));
  return `${name.replace(/\|/g, ' ').slice(0, 200)}|${btoa(s)}`;
}
const gradientCache = new Map<string, Float32Array | null>();
function cachedGradient(v: unknown): Float32Array | null {
  const key = typeof v === 'string' ? v : '';
  if (!gradientCache.has(key)) {
    if (gradientCache.size > 8) gradientCache.delete(gradientCache.keys().next().value!);
    gradientCache.set(key, gradientOf(key));
  }
  return gradientCache.get(key)!;
}

export function plan027(kind: Kind027, q: Params, p: number, w: number, h: number): Plan027 {
  const shorter = Math.min(w, h);
  const border: Border = { size: num(q.borderSize) * shorter, feather: num(q.borderFeather) * shorter, color: rgb(q.borderColor) };
  const whole: M3 = flat(0, 0, w, h)!;
  const A: Card = { h: whole, pic: 0 };
  const B: Card = { h: whole, pic: 1 };
  const rect = (pic: 0 | 1, d: [number, number, number, number], src?: Card['src'], edges?: Card['edges']): Card | null => { const m = flat(...d); return m && { h: m, pic, src, edges }; };
  const numbers = (run: number, v: number[], table: Float32Array | null = null, blur: Plan027['blur'] = [0, 0, 0, 0]): Plan027 => ({ run, p: [...v, ...new Array(P27 - v.length).fill(0)], n: 0, table, blur });
  switch (kind) {
    case 'barn-door': {
      // The part between the doors: the first picture's while they close, the next one's while they open.
      const level = q.orientation === 'vertical';
      const closing = q.direction === 'in';
      const half = (closing ? 1 - p : p) / 2;
      const doors = closing ? 1 : 0;
      const d = (a: number, b: number): [number, number, number, number] => (level ? [0, a * h, w, b * h] : [a * w, 0, b * w, h]);
      const s = (a: number, b: number): Card['src'] => (level ? [0, a, 1, b] : [a, 0, b, 1]);
      return cardPlan([closing ? A : B, rect(doors, d(0, 0.5 - half), s(0, 0.5 - half), level ? [0, 0, 0, 1] : [0, 1, 0, 0]), rect(doors, d(0.5 + half, 1), s(0.5 + half, 1), level ? [0, 0, 1, 0] : [1, 0, 0, 0])], border);
    }
    case 'squeeze': {
      const s = String(q.start);
      const edges: Record<string, Card['edges']> = { top: [0, 0, 0, 1], bottom: [0, 0, 1, 0], left: [0, 1, 0, 0], right: [1, 0, 0, 0], lateral: [0, 0, 1, 1], vertical: [1, 1, 0, 0] };
      const [lo, hi] = s === 'top' || s === 'left' ? [0, p] : s === 'bottom' || s === 'right' ? [1 - p, 1] : [0.5 - p / 2, 0.5 + p / 2];
      const level = s === 'top' || s === 'bottom' || s === 'lateral';
      const d = (a: number, b: number): [number, number, number, number] => (level ? [0, a * h, w, b * h] : [a * w, 0, b * w, h]);
      const middle = s === 'lateral' || s === 'vertical';
      const under = !q.squeezePrevious ? [A]
        : middle ? [rect(0, d(0, lo), level ? [0, 0, 1, 0.5] : [0, 0, 0.5, 1]), rect(0, d(hi, 1), level ? [0, 0.5, 1, 1] : [0.5, 0, 1, 1])]
          : [rect(0, lo > 0 ? d(0, lo) : d(hi, 1))];
      return cardPlan([...under, rect(1, d(lo, hi), undefined, edges[s] ?? edges.top)], border);
    }
    case 'split': {
      const [cx, cy] = vec(q.center);
      const closing = q.direction === 'in';
      const pic = closing ? 1 : 0;
      const away = closing ? 1 - p : p;
      const parts: (Card | null)[] = [];
      for (const right of [false, true]) for (const low of [false, true]) {
        // The part's own rectangle (fractions), and where its inner corner has gone.
        const [x0, x1] = right ? [cx, 1] : [0, cx];
        const [y0, y1] = low ? [cy, 1] : [0, cy];
        const dx = (x1 - x0) * away * (right ? 1 : -1);
        const dy = (y1 - y0) * away * (low ? 1 : -1);
        const cut: [number, number, number, number] = [right ? x0 + dx : x0, low ? y0 + dy : y0, right ? x1 : x1 + dx, low ? y1 : y1 + dy];
        const px = (d: number[]): [number, number, number, number] => [d[0] * w, d[1] * h, d[2] * w, d[3] * h];
        const edges: Card['edges'] = [right ? 1 : 0, right ? 0 : 1, low ? 1 : 0, low ? 0 : 1];
        if (q.splitMode === 'wipe') parts.push(rect(pic, px(cut), cut, edges));
        else if (q.splitMode === 'squeeze') parts.push(rect(pic, px(cut), [x0, y0, x1, y1], edges));
        else parts.push(rect(pic, px([x0 + dx, y0 + dy, x1 + dx, y1 + dy]), [x0, y0, x1, y1], edges));
      }
      return cardPlan([closing ? A : B, ...parts], border);
    }
    case 'swap': {
      // Aside by half the frame and back: at the middle the two stand side by side and change places.
      const s = (p < 0.5 ? p : 1 - p) * (q.direction === 'left' || q.direction === 'up' ? -1 : 1);
      const down = q.direction === 'up' || q.direction === 'down';
      const at = (pic: 0 | 1, k: number): Card | null => rect(pic, down ? [0, k * h, w, (1 + k) * h] : [k * w, 0, (1 + k) * w, h], undefined, down ? [0, 0, 1, 1] : [1, 1, 0, 0]);
      const pair = [at(1, -s), at(0, s)];
      return cardPlan(p < 0.5 ? pair : pair.reverse(), border);
    }
    case 'zoom': {
      const [cx, cy] = vec(q.center);
      const growing = q.direction !== 'out';
      const k = growing ? p : 1 - p;
      const card = rect(growing ? 1 : 0, [cx * (1 - k) * w, cy * (1 - k) * h, (cx + (1 - cx) * k) * w, (cy + (1 - cy) * k) * h], undefined, [1, 1, 1, 1]);
      return cardPlan([growing ? A : B, card], border);
    }
    case 'spiral': {
      const into = q.direction !== 'out';
      // How far from its place: 1 outside the frame, 0 filling it.
      const far = into ? 1 - p : p;
      const size = mix(1, Math.max(0.01, num(q.zoom, 50) / 100), far);
      const side = { left: Math.PI, top: -Math.PI / 2, right: 0, bottom: Math.PI / 2 }[String(q.orientation)] ?? Math.PI;
      const a = side + 2 * Math.PI * num(q.turns, 1) * (1 - far) * (q.motion === 'ccw' ? -1 : 1);
      // Just out of the frame at the start, whatever the picture's size there.
      const reach = far * (0.5 + size / 2);
      const x = (0.5 + Math.cos(a) * reach) * w;
      const y = (0.5 + Math.sin(a) * reach) * h;
      return cardPlan([into ? A : B, rect(into ? 1 : 0, [x - (size * w) / 2, y - (size * h) / 2, x + (size * w) / 2, y + (size * h) / 2], undefined, [1, 1, 1, 1])], border);
    }
    case 'portals': {
      const next = portalNumbers(num(q.seed));
      const n = clamp(Math.round(num(q.squares, 12)), 1, 256);
      const cards: (Card | null)[] = [A, { ...B, opacity: smooth((p - 0.35) / 0.3) }];
      for (let i = 0; i < n; i++) {
        const side = (0.16 + 0.34 * next() ** 2) * shorter;
        const [x, y] = [next() * w, next() * h];
        const z = 2 ** ((next() * 2 - 1) * num(q.maxScale));
        const [ox, oy] = [(next() - 0.5) * num(q.maxOffset) * w, (next() - 0.5) * num(q.maxOffset) * h];
        // One after another over the first 40 %, away again in the reverse order over the last.
        const open = smooth((Math.min(p, 1 - p) - (0.34 * i) / n) / 0.06);
        if (open <= 0) continue;
        const d: [number, number, number, number] = [x - (side * open) / 2, y - (side * open) / 2, x + (side * open) / 2, y + (side * open) / 2];
        const s = (v: number, c: number, o: number, size: number) => (c + o + (v - c) / z) / size;
        const m = flat(...d);
        cards.push(m && { h: m, pic: 1, src: [s(d[0], x, ox, w), s(d[1], y, oy, h), s(d[2], x, ox, w), s(d[3], y, oy, h)], opacity: num(q.maxTransparency, 0.5) * open, edges: [1, 1, 1, 1] });
      }
      return cardPlan(cards, { size: num(q.borderSize) * shorter * 0.03, feather: 0, color: rgb(q.borderColor) });
    }
    case 'blinds-3d': {
      const n = clamp(Math.round(num(q.divisions, 8)), 1, 64);
      const { level, order } = strips(n, String(q.direction));
      const turns = Math.PI * (1 + 2 * Math.round(num(q.extraSpins)));
      const lamp = num(q.specularLight, 1) * lampAt(p);
      const list = Array.from({ length: n }, (_, i) => {
        const t = smooth(strip(p, order(i), n, num(q.stagger)));
        const c = (i + 0.5) / n - 0.5;
        const src = (pic: 0 | 1, flip: boolean): Pick<Card, 'pic' | 'src'> => ({ pic, src: level ? (flip ? [0, (i + 1) / n, 1, i / n] : [0, i / n, 1, (i + 1) / n]) : flip ? [(i + 1) / n, 0, i / n, 1] : [i / n, 0, (i + 1) / n, 1] });
        return space(w, h, level ? [0, c * h, 0] : [c * w, 0, 0], level ? w : w / n, level ? h / n : h, level ? [turns * t, 0, 0] : [0, turns * t, 0], src(0, false), src(1, true), lamp);
      });
      return cardPlan(byDepth(list), null);
    }
    case 'cascade-3d': {
      const n = clamp(Math.round(num(q.divisions, 5)), 1, 64);
      const { level, order } = strips(n, String(q.direction));
      const lamp = num(q.specularLight, 1) * lampAt(p);
      const list = Array.from({ length: n }, (_, i) => {
        // Each takes half of the transition, the last one landing at its end.
        const t = clamp01((p - (0.5 * order(i)) / Math.max(1, n - 1)) / 0.5);
        if (t <= 0) return null;
        const left = (1 - t) * (1 - t);
        const tilt = num(q.twist) * Math.PI * left * (level ? 1 : -1);
        const src: Pick<Card, 'pic' | 'src'> = { pic: 1, src: level ? [0, i / n, 1, (i + 1) / n] : [i / n, 0, (i + 1) / n, 1] };
        const c = (i + 0.5) / n - 0.5;
        // From above the frame and nearer the viewer, down onto its place.
        const c3: V3 = level ? [0, c * h - left * h * 1.1, -left * 0.35 * Math.max(w, h)] : [c * w, -left * h * 1.1, -left * 0.35 * Math.max(w, h)];
        return space(w, h, c3, level ? w : w / n, level ? h / n : h, level ? [tilt, 0, 0] : [0, tilt, 0], src, src, lamp, smooth(t * 4));
      });
      return cardPlan([A, ...byDepth(list)], null);
    }
    case 'fly-3d': {
      const into = q.direction !== 'out';
      const far = into ? 1 - p : p;
      const e = far * far * (3 - 2 * far);
      const D = Math.max(w, h);
      const z = e * num(q.farZ, 8) * D;
      const a: V3 = [num(q.rotationsX) * Math.PI * e, num(q.rotationsY) * Math.PI * e, num(q.rotationsZ) * Math.PI * e];
      const pic: 0 | 1 = into ? 1 : 0;
      const at = (k: number, size: number) => (k - 0.5) * size * e * (1 + z / D);
      return cardPlan([into ? A : B, space(w, h, [at(num(q.farX, 0.8), w), at(num(q.farY, 0.4), h), z], w, h, a, { pic }, { pic, src: [1, 0, 0, 1] }, num(q.specularLight, 1) * lampAt(p), smooth((1 - far) * 5))], null);
    }
    case 'shuffle-3d': {
      const s = Math.sin(Math.PI * p);
      const D = Math.max(w, h);
      const lamp = num(q.specularLight, 1) * s;
      const turn = rad(38) * s;
      const card = (pic: 0 | 1, side: number, z: number) => space(w, h, [side * s * w * 0.62, 0, z * D], w, h, [0, side * turn, 0], { pic }, { pic, src: [1, 0, 0, 1] }, lamp);
      return cardPlan(byDepth([card(0, -1, 0.9 * smooth(p) + 0.35 * s), card(1, 1, 0.9 * smooth(1 - p) + 0.35 * s)]).map((c) => c && ({ ...c, opacity: c.pic === 1 ? smooth(p * 8) : smooth((1 - p) * 8) })), null);
    }
    case 'venetian-blinds': {
      const a = rad(num(q.angle));
      const period = w / clamp(num(q.blinds, 8), 1, 30);
      return numbers(RUN.blinds, [p, Math.cos(a), Math.sin(a), period, num(q.feather)]);
    }
    case 'star-wipe': {
      const arms = clamp(Math.round(num(q.arms, 5)), 2, 32);
      const ratio = Math.max(0.02, num(q.ratio, 0.381));
      const [cx, cy] = vec(q.center);
      const turn = rad(num(q.angle)) - Math.PI / 2;
      // How large the star is when it covers the frame: the farthest of the frame's outline, looked at point by point.
      let most = 1;
      for (let i = 0; i <= 64; i++) for (const [x, y] of [[(i / 64) * w, 0], [(i / 64) * w, h], [0, (i / 64) * h], [w, (i / 64) * h]]) {
        const [dx, dy] = [x - cx * w, y - cy * h];
        most = Math.max(most, Math.hypot(dx, dy) / starRadius(Math.atan2(dy, dx) - turn, arms, ratio));
      }
      return numbers(RUN.star, [p, arms, ratio, turn, cx * w, cy * h, most, num(q.feather), num(q.border), ...rgb(q.borderColor), clamp(Math.round(num(q.cycles, 1)), 1, 5), q.waveform === 'tooth' ? 1 : 0, q.horizontalFlip ? 1 : 0, q.verticalFlip ? 1 : 0, q.horizontalMirror ? 1 : 0, q.verticalMirror ? 1 : 0, q.direction === 'reverse' ? 1 : 0]);
    }
    case 'flash': {
      const light = 1 - Math.abs(2 * p - 1);
      const s = [num(q.horizontalDiffusion) * 0.12 * w * light, num(q.verticalDiffusion) * 0.12 * h * light];
      return numbers(RUN.flash, [smooth((p - 0.4) / 0.2), light, ...rgb(q.tint)], null, [s[0], s[1], s[0], s[1]]);
    }
    case 'cross-effect': {
      const range = num(q.fadeRange, 1);
      const fade = range <= 1e-3 ? (p < 0.5 ? 0 : 1) : clamp01((p - 0.5) / range + 0.5);
      const to = String(q.applyTo);
      const a = to === 'destination' ? 0 : p;
      const b = to === 'source' ? 0 : 1 - p;
      const type = ['none', 'zoom', 'pixelate', 'blur'].indexOf(String(q.effectType));
      const block = (k: number, most: number, size: number) => Math.max(1, most * size) ** k;
      const [ax, ay] = vec(q.source);
      const [bx, by] = vec(q.destination);
      const z = Math.max(1, num(q.maxZoom, 1));
      const s = (k: number, size: number) => (type === 3 ? num(q.maxBlur) * k * k * 0.12 * size : 0);
      return numbers(RUN.cross, [fade, type, z ** a, z ** b, ax * w, ay * h, bx * w, by * h, block(a, num(q.maxX), w), block(a, num(q.maxY), h), block(b, num(q.maxX), w), block(b, num(q.maxY), h)], null, [s(a, w), s(a, w), s(b, w), s(b, w)]);
    }
    case 'page-peel': case 'page-roll': case 'page-loop': {
      const a = rad(num(q.angle, 210));
      // Along the way the page goes: away from the side it starts at.
      const d = [-Math.cos(a), -Math.sin(a)];
      const corners = [0, d[0] * w, d[1] * h, d[0] * w + d[1] * h];
      const lo = Math.min(...corners);
      const S = Math.max(...corners) - lo;
      const mode = kind === 'page-peel' ? 0 : kind === 'page-roll' ? 1 : 2;
      const full = num(q.radius) * shorter * (mode === 2 ? 0.5 : 1);
      const R = Math.max(0.75, mode === 2 ? full * smooth((1 - p) * 5) : full);
      const f = mode === 2 ? S * (1 - num(q.position)) : p * (S + (mode === 1 ? 2 : 1) * R);
      const opacity = mode === 2 ? mix(num(q.opacity, 0.5), 1, smooth(p)) : num(q.opacity, 0.75);
      return numbers(RUN.page, [p, mode, d[0], d[1], lo, S, R, f, num(q.slide) * p * S, opacity, (num(q.perspective) * 0.6) / Math.max(w, h), ...rgb(q.lightColor), 0.45 * Math.min(1, 4 * (1 - p)) * Math.min(1, 8 * p), (1 - p) ** 2.4 * S]);
    }
    case 'gradient-wipe': {
      const custom = q.gradient === 'custom' ? cachedGradient(q.picture) : null;
      const g = Math.max(0, GRADIENTS.findIndex(([v]) => v === q.gradient));
      return numbers(RUN.gradient, [p, custom || g < GRADIENTS.length - 1 ? g : 0, num(q.feather, 0.1), q.invert ? 1 : 0, num(q.border), ...rgb(q.borderColor)], custom);
    }
  }
}

// The reference: one frame pixel.

const scaled = (c: RGBA, k: number): RGBA => [c[0] * k, c[1] * k, c[2] * k, c[3] * k];
const over = (a: RGBA, b: RGBA): RGBA => [a[0] + b[0] * (1 - a[3]), a[1] + b[1] * (1 - a[3]), a[2] + b[2] * (1 - a[3]), a[3] + b[3] * (1 - a[3])];
const blend = (a: RGBA, b: RGBA, k: number): RGBA => [0, 1, 2, 3].map((i) => a[i] + (b[i] - a[i]) * k) as RGBA;
const cover = (c: number, size: number) => clamp01(Math.min(c + 0.5, size - c + 0.5));

function cards(pl: Plan027, x: number, y: number, w: number, h: number, a: Sampler, b: Sampler): RGBA {
  let o: RGBA = [0, 0, 0, 0];
  const t = pl.table!;
  for (let i = 0; i < pl.n; i++) {
    const r = t.subarray(i * CARD_ROWS * 4, (i + 1) * CARD_ROWS * 4);
    const W = r[8] * x + r[9] * y + r[10];
    if (W <= 0) continue;
    const u = (r[0] * x + r[1] * y + r[2]) / W;
    const v = (r[4] * x + r[5] * y + r[6]) / W;
    const [ux, uy] = [(r[0] - u * r[8]) / W, (r[1] - u * r[9]) / W];
    const [vx, vy] = [(r[4] - v * r[8]) / W, (r[5] - v * r[9]) / W];
    const gu = Math.max(1e-9, Math.hypot(ux, uy));
    const gv = Math.max(1e-9, Math.hypot(vx, vy));
    const d = [u / gu, (1 - u) / gu, v / gv, (1 - v) / gv];
    const opacity = r[7];
    const size = r[11];
    const feather = r[18];
    const edges = [r[20], r[21], r[22], r[23]];
    if (edges[0] + edges[1] + edges[2] + edges[3] > 0) {
      const inside = Math.min(...d.map((k, n) => k + (size + feather) * edges[n]));
      const out = Math.max(...d.map((k, n) => -k * edges[n]));
      const band = out <= size ? 1 : 1 - smooth((out - size) / Math.max(1e-6, feather));
      const k = clamp01(inside + 0.5) * band * opacity;
      if (k > 0) o = over([r[24] * k, r[25] * k, r[26] * k, k], o);
    }
    const cov = clamp01(Math.min(...d) + 0.5);
    if (cov <= 0) continue;
    const [s0, s1, s2, s3] = [r[12], r[13], r[14], r[15]];
    const foot = Math.max(gu * Math.abs(s2 - s0) * w, gv * Math.abs(s3 - s1) * h);
    const n = foot <= 1.01 ? 1 : foot <= 2.5 ? 2 : 4;
    const c: RGBA = [0, 0, 0, 0];
    for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) {
      const [ox, oy] = [(k + 0.5) / n - 0.5, (j + 0.5) / n - 0.5];
      const uu = clamp01(u + ux * ox + uy * oy);
      const vv = clamp01(v + vx * ox + vy * oy);
      const s = (r[3] > 0.5 ? b : a)((s0 + (s2 - s0) * uu) * w, (s1 + (s3 - s1) * vv) * h);
      for (let m = 0; m < 4; m++) c[m] += s[m] / (n * n);
    }
    for (let m = 0; m < 3; m++) c[m] = Math.min(c[3], c[m] * r[16] + r[17] * c[3]);
    o = over(scaled(c, cov * opacity), o);
  }
  return o;
}

/** An edge passing a place whose turn comes at `t` (0 first, 1 last): the share of the next picture there, softened by `feather` (0 to 1) and at least by `least`. */
function passing(p: number, t: number, feather: number, least: number): number {
  const e = feather * 0.5;
  const s = Math.max(e, least);
  return 1 - smooth((t - ((1 + 2 * s) * p - s) + s) / (2 * s));
}

function star(q: number[], x: number, y: number, w: number, h: number): number {
  let [px, py] = [x, y];
  if (q[16] > 0.5 && py > h / 2) py = h - py;
  if (q[17] > 0.5 && px > w / 2) px = w - px;
  const dx = (px - q[4]) * (q[15] > 0.5 ? -1 : 1);
  const dy = (py - q[5]) * (q[14] > 0.5 ? -1 : 1);
  const t = clamp01(Math.hypot(dx, dy) / starRadius(Math.atan2(dy, dx) - q[3], q[1], q[2]) / q[6]);
  const c = q[12] * t;
  const u = t >= 1 ? 1 : frac(c);
  const v = q[13] > 0.5 ? 1 - Math.abs(2 * u - 1) : u;
  return q[18] > 0.5 ? 1 - v : v;
}

function hash(x: number, y: number): number {
  let n = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1)) >>> 0;
  n = Math.imul(n ^ (n >>> 15), 0x85ebca6b) >>> 0;
  n = Math.imul(n ^ (n >>> 13), 0xc2b2ae35) >>> 0;
  return ((n ^ (n >>> 16)) >>> 8) / 16777216;
}
function valueNoise(x: number, y: number): number {
  const [i, j] = [Math.floor(x), Math.floor(y)];
  const [u, v] = [smooth(x - i), smooth(y - j)];
  return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v);
}

/** When each place changes (0 first, 1 last) under a built-in gradient or a custom picture. */
export function gradientAt(kind: number, x: number, y: number, w: number, h: number, picture: Float32Array | null): number {
  const [u, v] = [x / w, y / h];
  const [dx, dy] = [x - w / 2, y - h / 2];
  const turn = frac(Math.atan2(dx, -dy) / (2 * Math.PI) + 1);
  switch (kind) {
    case 0: return u;
    case 1: return v;
    case 2: return (u + v) / 2;
    case 3: return Math.hypot(dx, dy) / Math.hypot(w / 2, h / 2);
    case 4: return Math.abs(u - 0.5) + Math.abs(v - 0.5);
    case 5: return turn;
    case 6: return frac((Math.hypot(dx, dy) / Math.hypot(w / 2, h / 2)) * 3 + 1 - turn);
    case 7: return frac(u * 8);
    case 8: return (frac(u * 8) + (Math.floor(u * 8) + Math.floor((v * 8 * h) / w)) % 2) / 2;
    case 9: return clamp01((valueNoise((x / h) * 4, v * 4) * 0.53 + valueNoise((x / h) * 8 + 17, v * 8 + 5) * 0.27 + valueNoise((x / h) * 16 + 31, v * 16 + 11) * 0.13 + valueNoise((x / h) * 32 + 3, v * 32 + 7) * 0.07 - 0.15) / 0.7);
    case 10: return hash(Math.floor((x / h) * 9), Math.floor(v * 9));
    case 11: return clamp01((v + 0.06 * Math.sin(u * 6 * Math.PI) + 0.06) / 1.12);
    default: {
      if (!picture) return u;
      const n = GRADIENT_SIZE;
      const [fx, fy] = [clamp(u * n - 0.5, 0, n - 1), clamp(v * n - 0.5, 0, n - 1)];
      const [i, j] = [Math.min(n - 2, Math.floor(fx)), Math.min(n - 2, Math.floor(fy))];
      const at = (a: number, b: number) => picture[b * n + a];
      return mix(mix(at(i, j), at(i + 1, j), fx - i), mix(at(i, j + 1), at(i + 1, j + 1), fx - i), fy - j);
    }
  }
}

/** A line of the border's color just ahead of a changing edge. */
function withBorder(q: number[], at: number, c: RGBA, t: number, feather: number, width: number, least: number, inner: number): RGBA {
  if (width <= 0) return c;
  // The line is where the edge will have passed a little later.
  const k = clamp01(passing(Math.min(1, q[0] + width * 0.25 * Math.min(1, 8 * q[0]) ), t, feather, least) - inner);
  const a = k * Math.max(c[3], 1);
  return blend(c, [q[at] * a, q[at + 1] * a, q[at + 2] * a, a], k);
}

function page(q: number[], x: number, y: number, w: number, h: number, a: Sampler, b: Sampler): RGBA {
  const [, mode, dx, dy, lo, , R, f, shift, opacity, near] = q;
  const p = q[0];
  const s = x * dx + y * dy - lo;
  /** The page's own place `sp` along the way, read at a place of the frame. */
  const read = (pic: Sampler, px: number, py: number, at: number, sp: number, phi: number, back: boolean): RGBA => {
    const gx = px + dx * (sp - at);
    const gy = py + dy * (sp - at);
    const cov = cover(gx, w) * cover(gy, h);
    if (cov <= 0) return [0, 0, 0, 0];
    const c = pic(gx, gy);
    const light = 0.5 + 0.5 * Math.abs(Math.cos(phi));
    const shine = 0.55 * Math.max(0, Math.cos(phi - 2.4)) ** 24;
    const k = cov * (back ? opacity : mode > 1.5 ? mix(opacity, 1, smooth(p)) : 1);
    return [0, 1, 2, 3].map((i) => (i === 3 ? c[3] : Math.min(c[3], c[i] * light + q[11 + i] * shine * c[3])) * k) as RGBA;
  };
  /** Nearer the viewer by `z`: where the line of sight meets the page. */
  const seen = (z: number): [number, number, number] => {
    const k = 1 / (1 + near * z);
    const [px, py] = [w / 2 + (x - w / 2) * k, h / 2 + (y - h / 2) * k];
    return [px, py, px * dx + py * dy - lo];
  };
  if (mode > 1.5) {
    let o = a(x, y);
    // What is still to come in: fast at first, so that the loop has time to run out.
    const rest = q[15];
    // Lying flat behind the loop and before it.
    o = over(read(b, x, y, s, s + rest + (s >= f && R > 1 ? 2 * Math.PI * R : 0), 0, false), o);
    if (R > 1) {
      const r = (s - f) / R;
      if (Math.abs(r) < 1) { const phi = r > 0 ? Math.asin(r) : 2 * Math.PI + Math.asin(r); o = over(read(b, x, y, s, f + rest + R * phi, phi, false), o); }
      const [px, py, ss] = seen(2 * R);
      const r2 = (ss - f) / R;
      if (Math.abs(r2) < 1) { const phi = Math.PI - Math.asin(r2); o = over(read(b, px, py, ss, f + rest + R * phi, phi, true), o); }
    }
    return o;
  }
  // The next picture, in the page's shadow near the fold.
  const under = b(x, y);
  const dark = s < f ? 1 - q[14] * Math.exp(-(f - s) / (R + 1)) : 1;
  let o: RGBA = [under[0] * dark, under[1] * dark, under[2] * dark, under[3]];
  o = over(scaled(read(a, x, y, s, s - shift, 0, false), clamp01(s - f + 0.5)), o);
  const low = (f - s) / R;
  if (low > 0 && low < 1) { const phi = Math.asin(low); o = over(read(a, x, y, s, f - R * phi - shift, phi, false), o); }
  const [px, py, ss] = seen(2 * R);
  const r = (ss - f) / R;
  if (mode < 0.5) {
    if (r > -1) { const phi = r < 0 ? Math.PI + Math.asin(r) : Math.PI; o = over(read(a, px, py, ss, f - R * phi - Math.max(0, ss - f) - shift, phi, true), o); }
  } else if (Math.abs(r) < 1) { const phi = Math.PI + Math.asin(r); o = over(read(a, px, py, ss, f - R * phi - shift, phi, true), o); }
  return o;
}

/** The mean of a block of the picture, from sixteen places in it. */
function block(pic: Sampler, x: number, y: number, bw: number, bh: number, w: number, h: number): RGBA {
  if (bw <= 1.001 && bh <= 1.001) return pic(x, y);
  // Blocks sit round the frame's middle.
  const x0 = w / 2 + Math.floor((x - w / 2) / bw + 0.5) * bw - bw / 2;
  const y0 = h / 2 + Math.floor((y - h / 2) / bh + 0.5) * bh - bh / 2;
  const c: RGBA = [0, 0, 0, 0];
  for (let j = 0; j < 4; j++) for (let i = 0; i < 4; i++) {
    const s = pic(clamp(x0 + ((i + 0.5) / 4) * bw, 0.5, w - 0.5), clamp(y0 + ((j + 0.5) / 4) * bh, 0.5, h - 0.5));
    for (let m = 0; m < 4; m++) c[m] += s[m] / 16;
  }
  return c;
}

/** One frame pixel of a transition; `a` and `b` are already blurred where the plan asks for it. */
export function pixel027(pl: Plan027, x: number, y: number, w: number, h: number, a: Sampler, b: Sampler): RGBA {
  const q = pl.p;
  switch (pl.run) {
    case RUN.cards: return cards(pl, x, y, w, h, a, b);
    case RUN.page: return page(q, x, y, w, h, a, b);
    case RUN.blinds: {
      // Open from each blind's middle to its edges.
      const d = ((x - w / 2) * q[1] + (y - h / 2) * q[2]) / q[3];
      const t = Math.abs(frac(d + 0.5) - 0.5) * 2;
      return blend(a(x, y), b(x, y), passing(q[0], t, q[4], 1 / q[3]));
    }
    case RUN.star: {
      const t = star(q, x, y, w, h);
      const least = Math.min(0.25, (0.75 * q[12]) / q[6]);
      const k = passing(q[0], t, q[7], least);
      return withBorder(q, 9, blend(a(x, y), b(x, y), k), t, q[7], q[8], least, k);
    }
    case RUN.gradient: {
      const g = gradientAt(q[1], x, y, w, h, pl.table);
      const t = q[3] > 0.5 ? 1 - g : g;
      const k = passing(q[0], t, q[2], 0.002);
      return withBorder(q, 5, blend(a(x, y), b(x, y), k), t, q[2], q[4], 0.002, k);
    }
    case RUN.flash: {
      const c = blend(a(x, y), b(x, y), q[0]);
      const l = 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
      const white = q[1] * q[1];
      const out = [0, 1, 2].map((i) => { const v = Math.min(1, c[i] + q[2 + i] * l * q[1] * 2); return v + (1 - v) * white; });
      const alpha = c[3] + (1 - c[3]) * white;
      return [Math.min(alpha, out[0]), Math.min(alpha, out[1]), Math.min(alpha, out[2]), alpha];
    }
    default: {
      const at = (pic: Sampler, z: number, cx: number, cy: number, bw: number, bh: number): RGBA => (q[1] === 1 ? pic(cx + (x - cx) / z, cy + (y - cy) / z) : q[1] === 2 ? block(pic, x, y, bw, bh, w, h) : pic(x, y));
      return blend(at(a, q[2], q[4], q[5], q[8], q[9]), at(b, q[3], q[6], q[7], q[10], q[11]), q[0]);
    }
  }
}
