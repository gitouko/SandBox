/**
 * 0.2.7's controls: a Gradient Wipe's own picture, read from a file into 128 × 128 grays (nothing
 * of the file is kept but those and its name), and the graph of a drawn progress, used for a
 * transition's progress.
 */

import { INTERPS, INTERP_LABELS, type Interp } from '../core/anim.ts';
import { GRADIENT_SIZE, MAX_STOPS, isGradientText, type ParamDef, type ParamValue, type Params } from '../core/params.ts';
import { stopColor } from '../core/generators027.ts';
import { MAX_PROGRESS_POINTS, drawnProgress, type ProgressPoint } from '../core/transitions.ts';
import { gradientText } from '../core/transitions027.ts';
import { h, numberControl } from './dom.ts';
import type { ParamControl } from './params.ts';

/** The largest picture file read as a gradient, and the most pixels it may have. */
const MAX_GRADIENT_BYTES = 64 * 1024 * 1024;
const MAX_GRADIENT_PIXELS = 100_000_000;

/** A picture file's grays at the gradient's size. */
async function readGradient(file: File): Promise<string> {
  if (file.size > MAX_GRADIENT_BYTES) throw new Error(`${file.name} is too large (at most 64 MB).`);
  const full = await createImageBitmap(file).catch(() => null);
  if (!full) throw new Error(`${file.name} could not be read as a picture.`);
  try {
    if (full.width * full.height > MAX_GRADIENT_PIXELS) throw new Error(`${file.name} has too many pixels.`);
    const canvas = new OffscreenCanvas(GRADIENT_SIZE, GRADIENT_SIZE);
    const g = canvas.getContext('2d', { willReadFrequently: true })!;
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#000';
    g.fillRect(0, 0, GRADIENT_SIZE, GRADIENT_SIZE);
    g.drawImage(full, 0, 0, GRADIENT_SIZE, GRADIENT_SIZE);
    const px = g.getImageData(0, 0, GRADIENT_SIZE, GRADIENT_SIZE).data;
    return gradientText(file.name, Array.from({ length: GRADIENT_SIZE * GRADIENT_SIZE }, (_, i) => 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]));
  } finally { full.close(); }
}

export function gradientControl(d: ParamDef, set: (v: ParamValue, final: boolean) => void): ParamControl {
  const name = h('span', { class: 'lut-name' });
  const note = h('p', { class: 'hint', role: 'status' });
  const input = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': `${d.label} file` });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    note.textContent = '';
    try { set(await readGradient(file), true); } catch (e) { note.textContent = e instanceof Error ? e.message : `${file.name} could not be read.`; }
  });
  const clear = h('button', { type: 'button', title: 'No picture', onclick: () => set('', true) }, 'Clear');
  const el = h('div', { class: 'lut-row' }, h('div', { class: 'button-row' }, h('span', { class: 'field-label' }, d.label), name, h('button', { type: 'button', title: `${d.help ?? ''}. Choose "Custom picture" as the gradient to use it`, onclick: () => input.click() }, 'Load picture…'), clear, input), note);
  return { el, busy: false, update: (v) => { const t = typeof v === 'string' && isGradientText(v) ? v.slice(0, v.indexOf('|')) || 'Untitled' : ''; name.textContent = t || 'None'; clear.disabled = !t; } };
}

const SVG = 'http://www.w3.org/2000/svg';
const svg = (name: string, attrs: Record<string, string | number>) => { const e = document.createElementNS(SVG, name); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v)); return e; };

/**
 * The graph of a drawn progress: points dragged (the first and the last keep to their ends only if
 * put there), added by double-clicking the graph, taken out with Delete, each also typed as numbers,
 * with the curve that leads to the next one.
 */
export function progressControl(set: (points: ProgressPoint[], final: boolean) => void): { el: HTMLElement; update(points: readonly ProgressPoint[]): void } {
  const [W, H, M] = [300, 130, 8];
  let points: ProgressPoint[] = [];
  let chosen = 0;
  let dragging = false;
  const X = (u: number) => M + u * (W - 2 * M);
  const Y = (v: number) => H - M - v * (H - 2 * M);
  const line = svg('path', { class: 'progress-line', fill: 'none' });
  const dots = svg('g', {});
  const graph = svg('svg', { viewBox: `0 0 ${W} ${H}`, class: 'progress-graph', tabindex: 0, role: 'application', 'aria-label': 'Progress graph: double-click to add a point, drag to move it, Delete to take it out' });
  graph.append(svg('rect', { x: M, y: M, width: W - 2 * M, height: H - 2 * M, class: 'progress-frame' }), line, dots);
  const commit = (final: boolean) => { set(points.map((p) => ({ ...p })), final); draw(); };
  const place = numberControl('Position', 0, { step: 1, min: 0, max: 100, digits: 2, unit: '%', title: 'How far along the transition the chosen point lies', onInput: (v, f) => { if (points[chosen]) { move(v / 100, points[chosen].v); commit(f); } } });
  const value = numberControl('Progress', 0, { step: 1, min: 0, max: 100, digits: 2, unit: '%', title: 'How far the transition has gone at the chosen point', onInput: (v, f) => { if (points[chosen]) { move(points[chosen].u, v / 100); commit(f); } } });
  const curve = h('select', { 'aria-label': 'Curve to the next point', title: 'How the progress goes from the chosen point to the next' }, ...INTERPS.map((i) => h('option', { value: i }, INTERP_LABELS[i])));
  curve.addEventListener('change', () => { if (points[chosen]) { points[chosen] = { ...points[chosen], interp: curve.value as Interp }; commit(true); } });
  const take = h('button', { type: 'button', title: 'Takes out the chosen point (a drawn progress keeps at least two)', onclick: () => remove() }, 'Remove point');
  const move = (u: number, v: number) => {
    const lo = points[chosen - 1]?.u ?? 0;
    const hi = points[chosen + 1]?.u ?? 1;
    points[chosen] = { ...points[chosen], u: Math.min(hi, Math.max(lo, u)), v: Math.min(1, Math.max(0, v)) };
  };
  const remove = () => { if (points.length <= 2) return; points = points.filter((_, i) => i !== chosen); chosen = Math.min(chosen, points.length - 1); commit(true); };
  const at = (ev: MouseEvent): [number, number] => {
    const r = graph.getBoundingClientRect();
    return [((ev.clientX - r.left) * (W / r.width) - M) / (W - 2 * M), (H - M - (ev.clientY - r.top) * (H / r.height)) / (H - 2 * M)];
  };
  graph.addEventListener('dblclick', (ev) => {
    if (points.length >= MAX_PROGRESS_POINTS) return;
    const [u, v] = at(ev as MouseEvent).map((x) => Math.min(1, Math.max(0, x)));
    const i = points.findIndex((p) => p.u > u);
    chosen = i < 0 ? points.length : i;
    points.splice(chosen, 0, { u, v, interp: 'linear' });
    commit(true);
  });
  graph.addEventListener('pointerdown', (ev) => {
    const i = (ev.target as Element).getAttribute('data-i');
    if (i === null) return;
    chosen = Number(i);
    dragging = true;
    (graph as unknown as HTMLElement).setPointerCapture((ev as PointerEvent).pointerId);
    (graph as unknown as HTMLElement).focus();
    draw();
  });
  graph.addEventListener('pointermove', (ev) => { if (dragging) { move(...at(ev as PointerEvent)); commit(false); } });
  const drop = () => { if (dragging) { dragging = false; commit(true); } };
  graph.addEventListener('pointerup', drop);
  graph.addEventListener('pointercancel', drop);
  graph.addEventListener('keydown', (ev) => {
    const k = (ev as KeyboardEvent).key;
    if (k === 'Delete' || k === 'Backspace') remove();
    else if (k === 'Tab') return;
    else if (k.startsWith('Arrow')) { const s = (ev as KeyboardEvent).shiftKey ? 0.1 : 0.01; move(points[chosen].u + (k === 'ArrowRight' ? s : k === 'ArrowLeft' ? -s : 0), points[chosen].v + (k === 'ArrowUp' ? s : k === 'ArrowDown' ? -s : 0)); commit(true); }
    else return;
    ev.preventDefault();
    ev.stopPropagation();
  });
  const draw = () => {
    chosen = Math.min(chosen, Math.max(0, points.length - 1));
    line.setAttribute('d', Array.from({ length: 101 }, (_, i) => `${i ? 'L' : 'M'}${X(i / 100).toFixed(1)} ${Y(points.length ? drawnProgress(points, i / 100) : i / 100).toFixed(1)}`).join(''));
    dots.replaceChildren(...points.map((p, i) => svg('circle', { cx: X(p.u), cy: Y(p.v), r: i === chosen ? 5.5 : 4.5, 'data-i': i, class: i === chosen ? 'on' : '' })));
    const p = points[chosen];
    if (p) { place.set(p.u * 100); value.set(p.v * 100); curve.value = p.interp; }
    take.disabled = points.length <= 2;
  };
  const el = h('div', { class: 'progress-editor' });
  el.append(graph, h('div', { class: 'button-row' }, place.el, value.el), h('div', { class: 'button-row' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'To the next'), curve), take));
  return { el, update: (list) => { if (!dragging) { points = list.map((p) => ({ ...p })); draw(); } } };
}

/**
 * Colors along a gradient: a bar of it with a handle under each point, dragged along it, added by
 * double-clicking the bar and taken out with Delete, each point's place typed and its color chosen.
 */
export function stopsControl(d: ParamDef, set: (v: ParamValue, final: boolean) => void, params: () => Params): ParamControl {
  let rows: number[][] = [];
  let chosen = 0;
  let dragging = false;
  const bar = h('div', { class: 'stops-bar', tabindex: '0', role: 'application', 'aria-label': `${d.label}: double-click to add a point, drag a handle to move it, Delete to take it out`, title: d.help });
  const count = h('span', { class: 'hint' });
  const rgba = (c: number[]) => `rgb(${c.slice(0, 3).map((x) => Math.round(x * 255)).join(' ')} / ${c[3]})`;
  const commit = (final: boolean) => { const now = rows[chosen]; rows.sort((a, b) => a[0] - b[0]); chosen = Math.max(0, rows.indexOf(now)); set(rows.flat(), final); draw(); };
  const place = numberControl('Place', 0, { step: 1, min: -100, max: 200, digits: 2, unit: '%', title: 'Where the chosen color lies: 0 the gradient\'s start, 100 its end', onInput: (v, f) => { if (rows[chosen]) { rows[chosen][0] = v / 100; commit(f); } } });
  const color = h('input', { type: 'color', 'aria-label': 'Color of the chosen point' });
  color.addEventListener('change', () => { if (rows[chosen]) { rows[chosen] = [rows[chosen][0], ...[1, 3, 5].map((i) => parseInt(color.value.slice(i, i + 2), 16) / 255), rows[chosen][4]]; commit(true); } });
  const alpha = numberControl('Opacity', 100, { step: 1, min: 0, max: 100, digits: 1, unit: '%', onInput: (v, f) => { if (rows[chosen]) { rows[chosen][4] = v / 100; commit(f); } } });
  const own = (): number[][] => { const q = params(); return [[0, ...((q.color1 as number[]) ?? [0, 0, 0, 1])], [1, ...((q.color2 as number[]) ?? [1, 1, 1, 1])]]; };
  const use = h('button', { type: 'button', title: 'Puts the start and end colors on the bar as points to change and add to', onclick: () => { rows = own(); chosen = 0; commit(true); } }, 'Use points');
  const take = h('button', { type: 'button', title: 'Takes out the chosen point', onclick: () => remove() }, 'Remove point');
  const clear = h('button', { type: 'button', title: 'Back to the start and the end color', onclick: () => { rows = []; commit(true); } }, 'No points');
  const remove = () => { if (rows.length <= 2) return; rows.splice(chosen, 1); chosen = Math.min(chosen, rows.length - 1); commit(true); };
  const at = (ev: MouseEvent) => { const r = bar.getBoundingClientRect(); return Math.min(1, Math.max(0, (ev.clientX - r.left) / Math.max(1, r.width))); };
  bar.addEventListener('dblclick', (ev) => {
    if ((ev.target as Element).hasAttribute('data-i') || rows.length >= MAX_STOPS) return;
    if (!rows.length) rows = own();
    const t = at(ev);
    const row = [t, ...stopColor(rows.flat(), t)];
    rows.push(row);
    chosen = rows.length - 1;
    commit(true);
  });
  bar.addEventListener('pointerdown', (ev) => { const i = (ev.target as Element).getAttribute('data-i'); if (i === null) return; chosen = Number(i); dragging = true; bar.setPointerCapture(ev.pointerId); draw(); });
  bar.addEventListener('pointermove', (ev) => { if (dragging && rows[chosen]) { rows[chosen][0] = at(ev); commit(false); } });
  const drop = () => { if (dragging) { dragging = false; commit(true); } };
  bar.addEventListener('pointerup', drop);
  bar.addEventListener('pointercancel', drop);
  bar.addEventListener('keydown', (ev) => {
    if (ev.key === 'Delete' || ev.key === 'Backspace') remove();
    else if ((ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && rows[chosen]) { rows[chosen][0] = Math.min(1, Math.max(0, rows[chosen][0] + (ev.key === 'ArrowLeft' ? -0.01 : 0.01))); commit(true); }
    else return;
    ev.preventDefault();
    ev.stopPropagation();
  });
  const detail = h('div', { class: 'button-row wrap' }, place.el, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), color), alpha.el, take, clear);
  const draw = () => {
    const shown = rows.length ? rows : own();
    bar.style.backgroundImage = `linear-gradient(to right, ${shown.map((r) => `${rgba(r.slice(1))} ${(r[0] * 100).toFixed(2)}%`).join(', ')})`;
    bar.replaceChildren(...rows.map((r, i) => h('span', { class: `stop${i === chosen ? ' on' : ''}`, 'data-i': String(i), style: `left:${Math.min(100, Math.max(0, r[0] * 100))}%;background:${rgba([r[1], r[2], r[3], 1])}` })));
    count.textContent = rows.length ? `${rows.length} of at most ${MAX_STOPS}` : 'none: start to end color';
    detail.hidden = !rows.length;
    use.hidden = !!rows.length;
    take.disabled = rows.length <= 2;
    const r = rows[chosen];
    if (r) { place.set(r[0] * 100); alpha.set(r[4] * 100); color.value = `#${r.slice(1, 4).map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`; }
  };
  const el = h('div', { class: 'stops' }, h('div', { class: 'button-row' }, h('span', { class: 'field-label' }, d.label), count, use), bar, detail);
  return { el, get busy() { return dragging; }, update: (v) => { if (dragging) return; const list = Array.isArray(v) ? (v as number[]) : []; rows = Array.from({ length: Math.floor(list.length / 5) }, (_, i) => list.slice(i * 5, i * 5 + 5)); chosen = Math.min(chosen, Math.max(0, rows.length - 1)); draw(); } };
}
