/**
 * 0.3.3: Color Corrector (Secondary)'s window, laid out as VEGAS's Custom tab: the Chrominance wheel (its
 * angle and magnitude typed beneath, an eyedropper at each lower corner) beside Rotate hue, Saturation,
 * Gamma, Gain, Offset and Alpha; under a rule, Select effect range with Show mask and Invert mask, and the
 * three limits, each switched on by the check box at its head (luminance on the left, saturation and hue on
 * the right). Narrow windows put the columns under each other. Every number keeps its typed field.
 *
 * The wheel is the vectorscope's: an angle of 0° to the right, 90° up, as VEGAS's (red at about 103°); the
 * magnitude is the distance from the middle. Its colors are each angle's hue, pale in the middle.
 */

import { yuv, fromYuv } from '../core/colorMath026.ts';
import type { ParamValue, VectorDef } from '../core/params.ts';
import { h, icon, numberControl } from './dom.ts';
import { fixedDigits, type ParamControl } from './params.ts';

export type PickWhich = 'color' | 'complement' | 'range';

const SIZE = 148;
const RADIUS = 64;
const RAD = Math.PI / 180;
const mod = (a: number, n: number) => a - n * Math.floor(a / n);

/** The purest color of a vectorscope angle: its Y′UV direction made as strong as RGB allows. */
function hueColor(deg: number): [number, number, number] {
  const c = fromYuv(0, Math.cos(deg * RAD), Math.sin(deg * RAD));
  const lo = Math.min(...c);
  const d = c.map((v) => v - lo);
  const hi = Math.max(...d) || 1;
  return [d[0] / hi, d[1] / hi, d[2] / hi];
}

const angleOf = (c: number[]) => { const [, u, v] = yuv(c); return mod(Math.atan2(v, u) / RAD, 360); };
/** VEGAS's letters around its wheel, at their colors' angles. */
const LETTERS: [string, number][] = ([['R', [1, 0, 0]], ['Mg', [1, 0, 1]], ['B', [0, 0, 1]], ['Cy', [0, 1, 1]], ['G', [0, 1, 0]], ['Yl', [1, 1, 0]]] as [string, number[]][]).map(([l, c]) => [l, angleOf(c)]);

let wheelImage: { dpr: number; img: ImageData } | null = null;
/** The wheel's colors at a pixel ratio, drawn once. */
function wheelPixels(dpr: number): ImageData {
  if (wheelImage?.dpr === dpr) return wheelImage.img;
  const n = Math.round(SIZE * dpr);
  const img = new ImageData(n, n);
  const c = n / 2;
  const r = RADIUS * dpr;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = x + 0.5 - c;
    const dy = c - (y + 0.5);
    const d = Math.hypot(dx, dy);
    const edge = Math.min(1, Math.max(0, r + 0.5 - d));
    if (!edge) continue;
    const t = Math.min(1, d / r);
    const pure = hueColor(mod(Math.atan2(dy, dx) / RAD, 360));
    const i = (y * n + x) * 4;
    for (let k = 0; k < 3; k++) img.data[i + k] = Math.round(255 * (1 - t + t * pure[k]));
    img.data[i + 3] = Math.round(255 * edge);
  }
  wheelImage = { dpr, img };
  return img;
}

export interface WheelControl extends ParamControl {
  /** Shows which eyedropper waits for a click on the preview. */
  picking(which: PickWhich | null): void;
}

/**
 * Chrominance: the wheel and its two eyedroppers (left: the complementary color, VEGAS's with the minus;
 * right: the effect color), with Angle and Magnitude typed beneath. Dragging the puck or anywhere on the
 * wheel sets both (Esc gives the drag up); double-click resets; with the wheel focused, Left and Right turn
 * the angle and Up and Down change the magnitude (Shift: ten times as far).
 */
export function wheelControl(d: VectorDef, set: (v: ParamValue, final: boolean) => void, cancel: () => void, reset: ParamValue | undefined, pick: (which: PickWhich) => void): WheelControl {
  let current: [number, number] = [0, 0];
  let drag: { id: number; moved: boolean } | null = null;
  const [ac, mc] = d.components;
  const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;
  const value = (a: number, m: number): [number, number] => [round(mod(a, 360), ac.digits ?? 1) % 360, round(Math.min(1, Math.max(0, m)), mc.digits ?? 3)];
  const canvas = h('canvas', { class: 'chroma-wheel', tabindex: '0', role: 'slider', 'aria-label': `${d.label}: drag to set its hue and how much of it. Left and Right turn the angle, Up and Down change the magnitude`, title: `${d.help ?? d.label}. Double-click to reset` }) as HTMLCanvasElement;
  const angle = numberControl(`${d.label} ${ac.label.toLowerCase()}`, 0, { step: ac.step, min: ac.min, max: ac.max, digits: ac.digits ?? 1, format: fixedDigits(ac.digits ?? 1), title: 'The hue, in degrees around the vectorscope', short: ac.label, onInput: (v, f) => { current = value(v, current[1]); set(current, f); }, onCancel: cancel });
  const magnitude = numberControl(`${d.label} ${mc.label.toLowerCase()}`, 0, { step: mc.step, min: mc.min, max: mc.max, digits: mc.digits ?? 3, format: fixedDigits(mc.digits ?? 3), title: 'How much of it: the wheel adds half its square', short: mc.label, onInput: (v, f) => { current = value(current[0], v); set(current, f); }, onCancel: cancel });
  const dropper = (which: 'complement' | 'color', name: string, title: string) => {
    const b = h('button', { type: 'button', class: `icon-btn wheel-pick ${which === 'complement' ? 'left' : 'right'}`, title, 'aria-label': title, 'aria-pressed': 'false', onclick: () => pick(which) }, icon(name, 14));
    return b;
  };
  const buttons = {
    complement: dropper('complement', 'eyedropperMinus', 'Select the complementary color: click a color on the Video Preview, and the wheel takes the one across from it, as much as takes it away'),
    color: dropper('color', 'eyedropper', 'Select the effect color: click a color on the Video Preview, and the wheel takes its hue'),
  };
  const draw = () => {
    const dpr = window.devicePixelRatio || 1;
    const n = Math.round(SIZE * dpr);
    if (canvas.width !== n) { canvas.width = n; canvas.height = n; }
    const g = canvas.getContext('2d');
    if (!g) return;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, n, n);
    g.putImageData(wheelPixels(dpr), 0, 0);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    const c = SIZE / 2;
    g.strokeStyle = 'rgba(40, 40, 40, 0.35)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(c - RADIUS, c); g.lineTo(c + RADIUS, c);
    g.moveTo(c, c - RADIUS); g.lineTo(c, c + RADIUS);
    g.stroke();
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.font = '10px sans-serif';
    g.fillStyle = 'rgba(40, 40, 40, 0.7)';
    for (const [t, deg] of [['0°', 0], ['90°', 90], ['180°', 180], ['270°', 270]] as const) g.fillText(t, c + Math.cos(deg * RAD) * RADIUS * 0.47 + (deg === 0 ? 4 : deg === 180 ? -4 : 0), c - Math.sin(deg * RAD) * RADIUS * 0.47 - (deg === 90 ? 2 : 0));
    g.font = '600 11px sans-serif';
    g.fillStyle = 'rgba(30, 30, 30, 0.85)';
    for (const [t, deg] of LETTERS) g.fillText(t, c + Math.cos(deg * RAD) * RADIUS * 0.84, c - Math.sin(deg * RAD) * RADIUS * 0.84);
    const [a, m] = current;
    const x = c + Math.cos(a * RAD) * m * RADIUS;
    const y = c - Math.sin(a * RAD) * m * RADIUS;
    g.beginPath();
    g.arc(x, y, 4.5, 0, Math.PI * 2);
    g.fillStyle = '#ffffff';
    g.fill();
    g.lineWidth = 1.5;
    g.strokeStyle = '#111111';
    g.stroke();
  };
  const at = (e: PointerEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    const k = SIZE / (r.width || SIZE);
    const dx = (e.clientX - r.left) * k - SIZE / 2;
    const dy = SIZE / 2 - (e.clientY - r.top) * k;
    return value(Math.atan2(dy, dx) / RAD, Math.hypot(dx, dy) / RADIUS);
  };
  const end = (keep: boolean) => {
    if (!drag) return;
    const d0 = drag;
    drag = null;
    window.removeEventListener('keydown', key, true);
    if (canvas.hasPointerCapture(d0.id)) canvas.releasePointerCapture(d0.id);
    if (!d0.moved) return;
    if (keep) set(current, true); else cancel();
  };
  const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); } };
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || drag) return;
    const v = at(e);
    const r = canvas.getBoundingClientRect();
    const k = SIZE / (r.width || SIZE);
    if (Math.hypot((e.clientX - r.left) * k - SIZE / 2, (e.clientY - r.top) * k - SIZE / 2) > RADIUS + 8) return;
    e.preventDefault();
    canvas.focus();
    canvas.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, moved: true };
    window.addEventListener('keydown', key, true);
    current = v;
    draw();
    set(v, false);
  });
  canvas.addEventListener('pointermove', (e) => { if (drag?.id !== e.pointerId) return; const v = at(e); current = v; draw(); set(v, false); });
  canvas.addEventListener('pointerup', (e) => { if (drag?.id === e.pointerId) end(true); });
  canvas.addEventListener('pointercancel', (e) => { if (drag?.id === e.pointerId) end(false); });
  canvas.addEventListener('lostpointercapture', (e) => { if (drag?.id === e.pointerId) end(true); });
  const toDefault = () => { if (!Array.isArray(reset)) return; current = [Number(reset[0]) || 0, Number(reset[1]) || 0]; draw(); set(current.slice(), true); };
  canvas.addEventListener('dblclick', toDefault);
  canvas.addEventListener('keydown', (e) => {
    const far = e.shiftKey ? 10 : 1;
    const step: Record<string, [number, number]> = { ArrowLeft: [far * (ac.step >= 1 ? ac.step : 1), 0], ArrowRight: [-far * (ac.step >= 1 ? ac.step : 1), 0], ArrowUp: [0, far * 0.01], ArrowDown: [0, -far * 0.01] };
    const s = step[e.key];
    if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); toDefault(); return; }
    if (!s) return;
    e.preventDefault();
    e.stopPropagation();
    // From the value just set, not the one last drawn: keys pressed quickly add up.
    current = value(current[0] + s[0], current[1] + s[1]);
    draw();
    set(current, true);
  });
  const el = h('div', { class: 'wheel-control' },
    h('span', { class: 'wheel-title' }, d.label),
    h('div', { class: 'wheel-box' }, canvas, buttons.complement, buttons.color),
    h('div', { class: 'wheel-fields' }, angle.el, magnitude.el));
  draw();
  return {
    el,
    update: (v) => {
      const [a, m] = Array.isArray(v) ? (v as number[]) : [0, 0];
      if (!drag) current = [a ?? 0, m ?? 0];
      angle.set(current[0]);
      magnitude.set(current[1]);
      canvas.setAttribute('aria-valuetext', `Angle ${current[0].toFixed(1)}°, magnitude ${current[1].toFixed(3)}`);
      draw();
    },
    get busy() { return !!drag; },
    picking: (which) => {
      for (const k of ['complement', 'color'] as const) { buttons[k].setAttribute('aria-pressed', String(which === k)); buttons[k].classList.toggle('on', which === k); }
    },
  };
}

/** The group of one limit: its switch at the head, its three numbers under it. */
const limit = (c: (id: string) => HTMLElement, cls: string, ids: string[]) =>
  h('div', { class: `sec-limit ${cls}` }, h('div', { class: 'sec-limit-head' }, c(ids[0])), ...ids.slice(1).map(c));

/** The whole window's layout, from the controls by parameter id, the wheel, and the Select effect range row. */
export function secondaryPanel(c: (id: string) => HTMLElement, wheel: HTMLElement, select: HTMLElement, note: HTMLElement): HTMLElement {
  return h('div', { class: 'secondary' },
    h('div', { class: 'sec-top' },
      h('div', { class: 'sec-wheel' }, wheel),
      h('div', { class: 'sec-sliders' }, ...['rotateHue', 'saturation', 'gamma', 'gain', 'offset', 'alpha'].map(c))),
    h('div', { class: 'sec-rule', role: 'separator' }),
    h('div', { class: 'sec-bottom' },
      h('div', { class: 'sec-col' },
        select, c('showMask'), c('invertMask'),
        limit(c, 'luma', ['lumaEnable', 'lumaLow', 'lumaHigh', 'lumaSmooth'])),
      h('div', { class: 'sec-col' },
        limit(c, 'sat', ['satEnable', 'satLow', 'satHigh', 'satSmooth']),
        limit(c, 'hue', ['hueEnable', 'hueCenter', 'hueWidth', 'hueSmooth']))),
    note);
}
