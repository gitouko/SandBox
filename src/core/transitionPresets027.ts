/**
 * Factory presets of 0.2.7's transitions: VEGAS's names and values, as BananaV lists them
 * (crates/effects/src/transitions, GPL-3.0-or-later; see THIRD_PARTY_NOTICES.md), and SandBox's own
 * for Cross Effect, Flash and Gradient Wipe. A preset's params are merged over the defaults.
 */

import type { Interp } from './anim.ts';
import type { Params } from './params.ts';
import type { Kind027 } from './transitions027.ts';

type P = { name: string; params: Params; interp?: Interp };
const c = (r: number, g: number, b: number): number[] => [r, g, b, 1];
const [WHITE, BLACK, RED, GREEN, BLUE, YELLOW] = [c(1, 1, 1), c(0, 0, 0), c(1, 0, 0), c(0, 1, 0), c(0, 0, 1), c(1, 1, 0)];
const b = (borderSize: number, borderFeather: number, borderColor: number[]): Params => ({ borderSize, borderFeather, borderColor });
const p = (name: string, params: Params, border: Params = {}): P => ({ name, params: { ...params, ...border } });

const door = (name: string, orientation: string, direction: string, border?: Params) => p(name, { orientation, direction }, border);
const squeeze = (name: string, start: string, squeezePrevious: boolean, border?: Params) => p(name, { start, squeezePrevious }, border);
const split = (name: string, splitMode: string, direction: string, center = [0.5, 0.5], border?: Params) => p(name, { splitMode, direction, center }, border);
const star = (name: string, arms: number, ratio: number, angle: number, more: Params = {}) => p(name, { arms, ratio, angle, ...more });
const page = (name: string, angle: number, radius: number, third: Params, opacity: number, perspective: number, light = WHITE) => p(name, { angle, radius, ...third, opacity, perspective, lightColor: light });

export const TRANSITION_PRESETS_027: Record<Kind027, { category: string; description: string; presets: P[] }> = {
  'barn-door': { category: 'Wipes', description: 'Two doors close with the next picture, or open onto it.', presets: [
    door('Vertical, In, No Border', 'horizontal', 'in'), door('Vertical, Out, No Border', 'horizontal', 'out'), door('Horizontal, In, No Border', 'vertical', 'in'), door('Horizontal, Out, No Border', 'vertical', 'out'),
    door('Vertical, In, White Border', 'horizontal', 'in', b(0.1, 0, WHITE)), door('Horizontal, Out, White Border', 'vertical', 'out', b(0.1, 0, WHITE)), door('Vertical, Out, Black Border', 'horizontal', 'out', b(0, 0.07, BLACK)),
    door('Horizontal, Out, Yellow Border', 'vertical', 'out', b(0, 0.1, YELLOW)), door('Vertical, Out, Red Border', 'horizontal', 'out', b(0, 0.3, RED))] },
  'venetian-blinds': { category: 'Wipes', description: 'Blinds at any angle open onto the next picture.', presets: [
    p('Seven Horizontal Blinds', { angle: 90, feather: 0, blinds: 7 }), p('One Vertical Blind', { angle: 0, feather: 0, blinds: 1 }), p('Five Vertical Blinds', { angle: 0, feather: 0, blinds: 5 }), p('Sloped Blinds', { angle: 45, feather: 0.07, blinds: 3 }),
    p('Fifteen Tilted Blinds', { angle: 105, feather: 0.01, blinds: 15 }), p('Many Crooked Blinds', { angle: 190, feather: 0, blinds: 30 })] },
  'star-wipe': { category: 'Wipes', description: 'A star of any number of points grows onto the next picture, singly or one inside the other.', presets: [
    star('Star', 5, 0.381, 0), star('Gear', 16, 0.7, 0), star('Double Gears', 16, 0.7, 0, { waveform: 'tooth', direction: 'reverse' }), star('Rings', 32, 1, 0, { cycles: 5, waveform: 'tooth' }), star('Diamond', 2, 0.5, 0), star('Hexagon', 6, 0.866, 0),
    star('Double Squares', 2, 1, 45, { waveform: 'tooth' }), star('Star, White Border', 5, 0.381, 0, { border: 0.2 }), star('Star, Soft', 5, 0.381, 0, { feather: 0.4 })] },
  squeeze: { category: 'Moves', description: 'The next picture is squeezed in from a side or a middle line, over the first one or squeezing it out.', presets: [
    squeeze('Squeeze Down', 'top', true), squeeze('Squeeze Up', 'bottom', true), squeeze('Squeeze Right-Left', 'right', true), squeeze('Squeeze Left-Right', 'left', true), squeeze('Squeeze In, Down', 'top', false), squeeze('Squeeze In, Up', 'bottom', false),
    squeeze('Squeeze In, Right-Left', 'right', false), squeeze('Squeeze In, Left-Right', 'left', false), squeeze('Lateral', 'lateral', true), squeeze('Vertical', 'vertical', true), squeeze('Lateral In, White Border', 'lateral', false, b(0.01, 0, WHITE)),
    squeeze('Vertical In, Red Border', 'vertical', false, b(0.01, 0, RED)), squeeze('Squeeze In, Left-Right, Green Border', 'left', false, b(0.02, 0.01, GREEN)), squeeze('Squeeze In, Down, Blue Border', 'top', false, b(0, 0.03, BLUE))] },
  split: { category: 'Moves', description: 'A picture splits into four parts round a point: pushed away, cut or squeezed.', presets: [
    split('Push, Out, Center', 'push', 'out'), split('Wipe, Out, Center', 'wipe', 'out'), split('Squeeze, Out, Center', 'squeeze', 'out'), split('Push, In, Center', 'push', 'in'), split('Wipe, In, Center', 'wipe', 'in'), split('Squeeze, In, Center', 'squeeze', 'in'),
    split('Push, In, Top-Left Corner, White Border', 'push', 'in', [0.06, 0.06], b(0.1, 0.3, WHITE)), split('Push, Out, Top-Right Corner, Blue Border', 'push', 'out', [0.94, 0.06], b(0.1, 0.2, BLUE))] },
  swap: { category: 'Moves', description: 'The two pictures move aside, change places and come back.', presets: [
    p('Swap Left', { direction: 'left' }), p('Swap Right', { direction: 'right' }), p('Swap Up', { direction: 'up' }), p('Swap Down', { direction: 'down' }), p('Swap Left, White Border', { direction: 'left' }, b(0.1, 0, WHITE)),
    p('Swap Right, Blue Border', { direction: 'right' }, b(0, 0.1, BLUE)), p('Swap Up, Yellow Border', { direction: 'up' }, b(0.05, 0.05, YELLOW)), p('Swap Down, Black Border', { direction: 'down' }, b(0.01, 0.06, BLACK))] },
  zoom: { category: 'Moves', description: 'The next picture grows from a point, or the first one shrinks into it.', presets: [
    p('Zoom In, Center', { direction: 'in' }), p('Zoom Out, Center', { direction: 'out' }), p('Zoom In, Top-Left Corner', { direction: 'in', center: [0, 0] }), p('Zoom Out, Bottom-Right Corner', { direction: 'out', center: [1, 1] }), p('Zoom In, Center, White Border', { direction: 'in' }, b(0.03, 0, WHITE))] },
  spiral: { category: 'Moves', description: 'The next picture circles in from a side, or the first one circles away.', presets: [
    p('Spiral In, One Turn', { turns: 1, zoom: 50, direction: 'in' }), p('Spiral Out, One Turn', { turns: 1, zoom: 50, direction: 'out' }), p('Spiral In, Three Turns, Small', { turns: 3, zoom: 10, direction: 'in' }), p('Spiral In, Counterclockwise, White Border', { turns: 1.5, zoom: 25, motion: 'ccw' }, b(0.02, 0, WHITE))] },
  flash: { category: 'Fades', description: 'A white flash covers the change; the pictures\' own light can spread and take a color.', presets: [
    p('Hard Flash', {}), p('Soft Flash', { horizontalDiffusion: 0.4, verticalDiffusion: 0.4, tint: c(0.5, 0.5, 0.5) }), p('Horizontal Streak, Warm', { horizontalDiffusion: 1, verticalDiffusion: 0, tint: c(1, 0.6, 0.2) })] },
  'cross-effect': { category: 'Fades', description: 'A fade while the pictures zoom, break into blocks or blur.', presets: [
    p('Cross Zoom', { effectType: 'zoom', maxZoom: 8 }), p('Cross Zoom, Extreme', { effectType: 'zoom', maxZoom: 64, fadeRange: 0.2 }), p('Cross Pixelate', { effectType: 'pixelate', maxX: 0.15, maxY: 0.2667 }), p('Cross Blur', { effectType: 'blur', maxBlur: 0.5 }), p('Cut, No Effect', { effectType: 'none', fadeRange: 0 })] },
  portals: { category: 'Shapes', description: 'Windows onto the next picture open at random places, then the rest follows.', presets: [
    p('White Wash', { seed: 83, squares: 12, maxTransparency: 0.5, maxOffset: 0.5, maxScale: 0.5, borderSize: 0.5, borderColor: WHITE }), p('Mondrian', { seed: 64, squares: 6, maxTransparency: 0.85, maxOffset: 0.1, maxScale: 0.05, borderSize: 0.1, borderColor: BLACK })] },
  'blinds-3d': { category: '3D', description: 'The picture is cut into blinds that turn over in space, the next one on their backs.', presets: [
    p('Simple', { divisions: 8 }), p('Left to Right', { divisions: 4, stagger: 0.2, specularLight: 0.7 }), p('Slot Machine', { divisions: 4, extraSpins: 2, stagger: 0.3, direction: 'down' }), p('Spin', { divisions: 1 })] },
  'cascade-3d': { category: '3D', description: 'The next picture falls into place strip by strip.', presets: [
    p('Top to Bottom', { divisions: 5, twist: 0, direction: 'down' }), p('Curtain', { divisions: 10, twist: 0.4, direction: 'down' }), p('Left to Right', { divisions: 10, twist: 0, direction: 'right' })] },
  'fly-3d': { category: '3D', description: 'The next picture tumbles in from far away, or the first one flies off.', presets: [
    p('Tumble In', { farX: 0.8, farY: 0.4, farZ: 8, rotationsX: 8, rotationsY: 1, rotationsZ: 1, direction: 'in' }), p('Spin Away', { farX: 0.12, farY: 0.12, farZ: 2.54, rotationsX: 1.6, rotationsY: 0.34, rotationsZ: 0, direction: 'out' })] },
  'shuffle-3d': { category: '3D', description: 'The two pictures pass each other in space like cards.', presets: [p('Bright Light', { specularLight: 1 }), p('Low Light', { specularLight: 0.2 })] },
  'page-loop': { category: 'Pages', description: 'The next picture comes in as paper, looping over itself.', presets: [
    page('Top-Left, Medium Loop', 210, 0.4, { position: 0.2 }, 0.5, 0.5), page('Top-Right, Medium Loop', 330, 0.4, { position: 0.2 }, 0.5, 0.5), page('Bottom-Right, Small Translucent Loop', 30, 0.3, { position: 0 }, 0, 1), page('Left, Small Loop, Yellow Light', 180, 0.15, { position: 0.75 }, 0.5, 0.5, c(0.8, 0.8, 0.502)),
    page('Top, Large Loop, Red Light', 270, 0.8, { position: 0.5 }, 1, 0.5, c(1, 0.302, 0.302)), page('Top-Left, Opaque, No Loop', 210, 0, { position: 0.1 }, 1, 1), page('Bottom-Right, Large Opaque Loop', 30, 0.8, { position: 0.1 }, 1, 1)] },
  'page-peel': { category: 'Pages', description: 'The first picture peels off the next one round a soft fold.', presets: [
    page('Top-Left, Medium Fold', 210, 0.3, { slide: 0 }, 0.75, 0.4), page('Top-Right, Medium Fold', 330, 0.3, { slide: 0 }, 0.75, 0.4), page('Bottom-Right, Medium Fold', 30, 0.3, { slide: 0 }, 0.75, 0.4), page('Bottom-Left, Medium Fold', 150, 0.3, { slide: 0 }, 0.75, 0.4),
    page('Left, Tight Fold, Translucent, Yellow Light', 180, 0.15, { slide: 0 }, 0.5, 0.4, YELLOW), page('Top, Tight Fold, Opaque, Red Light', 270, 0.15, { slide: 0 }, 1, 0.4, RED), page('Top-Left, Slide, Tight Fold, Opaque', 210, 0.2, { slide: 1 }, 1, 0.4), page('Bottom-Right, Loose Fold, Opaque', 30, 0.45, { slide: 0 }, 1, 0.4)] },
  'page-roll': { category: 'Pages', description: 'The first picture rolls up and off the next one.', presets: [
    page('Top-Left, Medium Curl', 210, 0.1, { slide: 0 }, 0.75, 0.4), page('Top-Right, Medium Curl', 330, 0.1, { slide: 0 }, 0.75, 0.4), page('Bottom-Right, Medium Curl', 30, 0.1, { slide: 0 }, 0.75, 0.4), page('Left, Tight Curl, Translucent, Yellow Light', 180, 0.05, { slide: 0 }, 0.5, 0.4, YELLOW),
    page('Top, Tight Curl, Opaque, Red Light', 270, 0.05, { slide: 0 }, 1, 0.4, RED), page('Top-Left, Slide, Tight Curl, Opaque', 210, 0.08, { slide: 0.4 }, 1, 0.4), page('Bottom-Right, Slide, Loose Curl, Opaque', 30, 0.2, { slide: 1 }, 1, 0.4)] },
  'gradient-wipe': { category: 'Wipes', description: 'The dark places of a gray picture change first, its bright places last. The picture can be your own.', presets: [
    p('Clouds', { gradient: 'clouds', feather: 0.1 }), p('Clouds, Hard, Glowing Edge', { gradient: 'clouds', feather: 0.02, border: 0.12, borderColor: c(1, 0.6, 0.1) }), p('Circle, Soft', { gradient: 'radial', feather: 0.3 }), p('Spiral', { gradient: 'spiral', feather: 0.05 }), p('Diamond', { gradient: 'diamond', feather: 0.05 }),
    p('Checkerboard', { gradient: 'checker', feather: 0.02 }), p('Random Blocks', { gradient: 'blocks', feather: 0.1 }), p('Waves', { gradient: 'waves', feather: 0.1 }), p('Clock, Soft', { gradient: 'clock', feather: 0.15 })] },
};
