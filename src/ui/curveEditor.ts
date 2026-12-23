/**
 * The editor of a curve parameter (`CurveDef`): a graph with draggable
 * points and typed fields for the selected point (owner rule: every number
 * has a field). Click empty space to add a point, drag a point to move it,
 * double-click or Delete to remove it; with handles (stride 6) the selected
 * point's handles show as small squares and drag too. A drag previews
 * (`set(v, false)`) and its release commits (`set(v, true)`); Escape during
 * a drag cancels.
 */

import { curveAt, curvePoints, flattenCurve, type CurvePoint } from '../core/curves.ts';
import { HANDLE_REACH, type CurveDef, type ParamValue } from '../core/params.ts';
import { h, numberControl, type NumberControl } from './dom.ts';
import { enableFingers, nearest, reach } from './fingers.ts';
import { redrawWith, theme } from './theme.ts';

const W = 240;
const H = 180;
const PAD = 8;

export interface CurveControl {
  el: HTMLElement;
  update(v: ParamValue): void;
  readonly busy: boolean;
}

export interface CurveControlOptions {
  /** The curve's color (the active channel). */
  color?: string;
  /** Curves drawn faintly behind (Show Other Channel Curves). */
  others?: () => { color: string; v: ParamValue }[];
  /** No title above the graph (a panel names the channel). */
  bare?: boolean;
}

export function curveControl(d: CurveDef, set: (v: ParamValue, final: boolean) => void, cancel: () => void, reset?: ParamValue, opts: CurveControlOptions = {}): CurveControl & { redraw(): void } {
  const bezier = d.stride === 6;
  let pts: CurvePoint[] = [];
  let sel = 0;
  let drag: { what: 'point' | 'in' | 'out'; moved: boolean } | null = null;
  const canvas = h('canvas', { class: 'curve-canvas', width: String(W), height: String(H), tabindex: '0', 'aria-label': `${d.label} curve`, title: d.help ?? 'Click to add a point, drag to move one, double-click or Delete to remove it' }) as HTMLCanvasElement;
  // Along octaves (0.2.6) the graph's width counts in logarithms, and lines are straight there.
  const along = (x: number) => (d.log ? Math.log2(x) : x);
  const [x0, x1] = [along(d.x[0]), along(d.x[1])];
  const sx = (x: number) => PAD + ((along(x) - x0) / (x1 - x0)) * (W - 2 * PAD);
  const sy = (y: number) => H - PAD - ((y - d.y[0]) / (d.y[1] - d.y[0])) * (H - 2 * PAD);
  const vx = (px: number) => { const v = x0 + ((px - PAD) / (W - 2 * PAD)) * (x1 - x0); return d.log ? 2 ** v : v; };
  const drawn = (points: CurvePoint[], px: number) => (d.log ? curveAt(points.map((p) => ({ ...p, x: along(p.x) })), along(vx(px)), false) : curveAt(points, vx(px), bezier));
  const vy = (py: number) => d.y[0] + ((H - PAD - py) / (H - 2 * PAD)) * (d.y[1] - d.y[0]);
  const clampX = (x: number) => Math.min(d.x[1], Math.max(d.x[0], x));
  const clampY = (y: number) => Math.min(d.y[1], Math.max(d.y[0], y));
  const value = () => flattenCurve(pts, d.stride);
  const digits = d.digits ?? 3;
  const fx = numberControl(`${d.label} point ${d.xUnit ?? 'x'}`, 0, { short: d.xUnit ?? 'X', step: (d.x[1] - d.x[0]) / 100, min: d.x[0], max: d.x[1], digits, unit: d.xUnit, onInput: (v, f) => movePoint({ x: v }, f), onCancel: cancel });
  const fy = numberControl(`${d.label} point ${d.yUnit ?? 'y'}`, 0, { short: d.yUnit ?? 'Y', step: (d.y[1] - d.y[0]) / 100, min: d.y[0], max: d.y[1], digits, unit: d.yUnit, onInput: (v, f) => movePoint({ y: v }, f), onCancel: cancel });
  const handleFields: NumberControl[] = bezier
    ? (['inX', 'inY', 'outX', 'outY'] as const).map((k, i) => numberControl(`${d.label} ${k.startsWith('in') ? 'in' : 'out'} handle ${i % 2 ? 'y' : 'x'}`, 0, {
      short: `${k.startsWith('in') ? 'In' : 'Out'} d${i % 2 ? 'y' : 'x'}`, title: `The ${k.startsWith('in') ? 'incoming' : 'outgoing'} handle's ${i % 2 ? 'height' : 'width'} from the point`,
      step: 0.01, min: -(i % 2 ? HANDLE_REACH * (d.y[1] - d.y[0]) : d.x[1] - d.x[0]), max: i % 2 ? HANDLE_REACH * (d.y[1] - d.y[0]) : d.x[1] - d.x[0], digits,
      onInput: (v, f) => { if (!pts[sel]) return; pts[sel] = { ...pts[sel], [k]: v }; commit(f); }, onCancel: cancel,
    }))
    : [];
  const count = h('span', { class: 'muted' });
  const remove = h('button', { type: 'button', title: 'Remove the selected point (Delete)' }, 'Remove point');
  const resetButton = h('button', { type: 'button', title: 'Back to the default curve' }, 'Reset');
  remove.addEventListener('click', () => removePoint());
  resetButton.addEventListener('click', () => { if (reset !== undefined) set(reset, true); });

  function commit(final: boolean) {
    draw();
    syncFields();
    set(value(), final);
  }
  function syncFields() {
    const p = pts[sel];
    if (!p) return;
    fx.set(p.x);
    fy.set(p.y);
    if (bezier) [p.inX, p.inY, p.outX, p.outY].forEach((v, i) => handleFields[i].set(v));
    count.textContent = `Point ${sel + 1} of ${pts.length}`;
    (remove as HTMLButtonElement).disabled = pts.length <= d.minPoints || end(sel);
    fx.setDisabled(end(sel));
  }
  const end = (i: number) => !!d.pinned && (i === 0 || i === pts.length - 1);
  function movePoint(to: { x?: number; y?: number }, final: boolean) {
    const p = pts[sel];
    if (!p) return;
    // A pinned end keeps its edge; inner points stay between the ends.
    const x = end(sel) ? p.x : d.pinned ? Math.min(d.x[1], Math.max(d.x[0], to.x ?? p.x)) : clampX(to.x ?? p.x);
    const moved = { ...p, x, y: clampY(to.y ?? p.y) };
    pts[sel] = moved;
    pts.sort((a, b) => a.x - b.x);
    sel = pts.indexOf(moved);
    commit(final);
  }
  function removePoint() {
    if (pts.length <= d.minPoints || !pts[sel] || end(sel)) return;
    pts.splice(sel, 1);
    sel = Math.min(sel, pts.length - 1);
    commit(true);
  }
  function draw() {
    const g = canvas.getContext('2d');
    if (!g) return;
    const own = opts.color ? theme.line(opts.color) : theme.ink;
    const grid = theme.s.gridSoft;
    g.clearRect(0, 0, W, H);
    g.strokeStyle = grid;
    g.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const x = PAD + ((W - 2 * PAD) * i) / 4;
      const y = PAD + ((H - 2 * PAD) * i) / 4;
      g.beginPath(); g.moveTo(x + 0.5, PAD); g.lineTo(x + 0.5, H - PAD); g.stroke();
      g.beginPath(); g.moveTo(PAD, y + 0.5); g.lineTo(W - PAD, y + 0.5); g.stroke();
    }
    g.setLineDash([3, 3]);
    // What changes nothing: the diagonal, or 0 dB along octaves.
    g.beginPath(); g.moveTo(sx(d.x[0]), sy(d.log ? 0 : d.y[0])); g.lineTo(sx(d.x[1]), sy(d.log ? 0 : d.y[1])); g.stroke();
    g.setLineDash([]);
    for (const o of opts.others?.() ?? []) {
      const op = curvePoints(o.v as number[], d.stride);
      g.strokeStyle = theme.line(o.color);
      g.globalAlpha = 0.55;
      g.lineWidth = 1;
      g.beginPath();
      for (let px = PAD; px <= W - PAD; px++) {
        const y = sy(drawn(op, px));
        if (px === PAD) g.moveTo(px, y); else g.lineTo(px, y);
      }
      g.stroke();
      g.globalAlpha = 1;
    }
    g.strokeStyle = own;
    g.lineWidth = 2;
    g.beginPath();
    for (let px = PAD; px <= W - PAD; px++) {
      const y = sy(drawn(pts, px));
      if (px === PAD) g.moveTo(px, y); else g.lineTo(px, y);
    }
    g.stroke();
    pts.forEach((p, i) => {
      g.fillStyle = i === sel ? own : theme.s.gridPoint;
      g.fillRect(sx(p.x) - 4, sy(p.y) - 4, 8, 8);
    });
    const p = pts[sel];
    if (bezier && p) {
      g.strokeStyle = theme.s.dim;
      g.lineWidth = 1;
      for (const [hx, hy] of [[p.inX, p.inY], [p.outX, p.outY]]) {
        g.beginPath(); g.moveTo(sx(p.x), sy(p.y)); g.lineTo(sx(p.x + hx), sy(p.y + hy)); g.stroke();
        g.strokeRect(sx(p.x + hx) - 3, sy(p.y + hy) - 3, 6, 6);
      }
    }
  }
  const at = (ev: PointerEvent) => {
    const r = canvas.getBoundingClientRect();
    return { px: ((ev.clientX - r.left) * W) / r.width, py: ((ev.clientY - r.top) * H) / r.height };
  };
  redrawWith(canvas, draw);
  // A second finger takes back what the first began: nothing to zoom here, but no stray point either.
  enableFingers(canvas, { zoom: () => {}, pan: () => {}, cancel: () => { if (drag) { drag = null; cancel(); } } });
  const near = (px: number, py: number, x: number, y: number) => { const far = reach(6) * (W / Math.max(1, canvas.getBoundingClientRect().width)); return Math.abs(sx(x) - px) <= Math.max(6, reach(6) > 6 ? far : 6) && Math.abs(sy(y) - py) <= Math.max(6, reach(6) > 6 ? far : 6); };
  /** The point meant at a place: the nearest of those near it. */
  const pointAt = (px: number, py: number): number => { const q = nearest(pts.filter((c) => near(px, py, c.x, c.y)), (c) => [sx(c.x), sy(c.y)], [px, py], Infinity); return q ? pts.indexOf(q) : -1; };
  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const { px, py } = at(ev);
    const p = pts[sel];
    if (bezier && p && near(px, py, p.x + p.inX, p.y + p.inY)) drag = { what: 'in', moved: false };
    else if (bezier && p && near(px, py, p.x + p.outX, p.y + p.outY)) drag = { what: 'out', moved: false };
    else {
      const hit = pointAt(px, py);
      if (hit >= 0) sel = hit;
      else if (pts.length < d.maxPoints) {
        const np: CurvePoint = { x: clampX(vx(px)), y: clampY(vy(py)), inX: 0, inY: 0, outX: 0, outY: 0 };
        if (bezier) {
          const span = (d.x[1] - d.x[0]) / 10;
          np.inX = -span; np.outX = span;
        }
        pts.push(np);
        pts.sort((a, b) => a.x - b.x);
        sel = pts.indexOf(np);
        commit(false);
        drag = { what: 'point', moved: true };
        canvas.setPointerCapture(ev.pointerId);
        return;
      } else return;
      drag = { what: 'point', moved: false };
    }
    canvas.setPointerCapture(ev.pointerId);
    draw();
    syncFields();
  });
  canvas.addEventListener('pointermove', (ev) => {
    if (!drag || !pts[sel]) return;
    const { px, py } = at(ev);
    drag.moved = true;
    const p = pts[sel];
    if (drag.what === 'point') { movePoint({ x: vx(px), y: vy(py) }, false); return; }
    const hx = vx(px) - p.x;
    const hy = vy(py) - p.y;
    pts[sel] = drag.what === 'in' ? { ...p, inX: Math.min(0, hx), inY: hy } : { ...p, outX: Math.max(0, hx), outY: hy };
    commit(false);
  });
  const release = () => {
    if (!drag) return;
    const moved = drag.moved;
    drag = null;
    if (moved) set(value(), true);
  };
  canvas.addEventListener('pointerup', release);
  canvas.addEventListener('lostpointercapture', release);
  canvas.addEventListener('dblclick', (ev) => {
    const { px, py } = at(ev as PointerEvent);
    const hit = pointAt(px, py);
    if (hit >= 0) { sel = hit; removePoint(); }
  });
  canvas.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Escape' && drag) { drag = null; cancel(); }
    else if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); removePoint(); }
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') { ev.preventDefault(); sel = Math.max(0, Math.min(pts.length - 1, sel + (ev.key === 'ArrowLeft' ? -1 : 1))); draw(); syncFields(); }
  });
  const fields = h('div', { class: 'param-row vector' }, fx.el, fy.el, ...handleFields.map((f) => f.el));
  const el = h('div', { class: 'curve-editor' },
    opts.bare ? '' : h('div', { class: 'field-label' }, d.label),
    canvas,
    h('div', { class: 'curve-tools' }, count, remove, reset !== undefined ? resetButton : ''),
    fields);
  return {
    el,
    update: (v) => {
      if (drag) return;
      pts = curvePoints(v as number[], d.stride);
      sel = Math.min(sel, Math.max(0, pts.length - 1));
      draw();
      syncFields();
    },
    get busy() { return drag !== null; },
    redraw: () => draw(),
  };
}

/**
 * The compact Color Curves editor (0.2.2): one graph with a channel choice —
 * RGB (the three color curves together, while they are equal), Red, Green,
 * Blue, Alpha — Show Other Channel Curves, and the selected point's typed
 * position and handles. It edits the effect's four curve parameters (the
 * same representation and processing as before).
 */
export function colorCurvesControl(defs: readonly CurveDef[], set: (patch: Record<string, ParamValue>, label: string, final: boolean) => void, cancel: () => void, defaults: Record<string, ParamValue>): { el: HTMLElement; update(params: Record<string, ParamValue>): void; readonly busy: boolean } {
  const COLORS: Record<string, string> = { rgb: '#e5e7ea', red: '#ff6b6b', green: '#5fd38d', blue: '#6fa8ff', alpha: '#b8b8b8' };
  const def = (id: string) => defs.find((x) => x.id === id)!;
  let values: Record<string, ParamValue> = {};
  let channel = 'rgb';
  let showOthers = true;
  let first = true;
  const equalRgb = () => JSON.stringify(values.red) === JSON.stringify(values.green) && JSON.stringify(values.green) === JSON.stringify(values.blue);
  const otherCurves = (active: string) => () => (showOthers ? ['red', 'green', 'blue', 'alpha'].filter((c) => c !== active && !(active === 'rgb' && c !== 'alpha')).map((c) => ({ color: COLORS[c], v: values[c] })) : []);
  const controls = new Map<string, ReturnType<typeof curveControl>>();
  for (const id of ['rgb', 'red', 'green', 'blue', 'alpha']) {
    const d = id === 'rgb' ? { ...def('red'), id: 'rgb', label: 'RGB' } : def(id);
    const c = curveControl(d, (v, final) => {
      if (id === 'rgb') set({ red: v, green: structuredClone(v), blue: structuredClone(v) }, 'RGB curve', final);
      else set({ [id]: v }, `${d.label} curve`, final);
    }, cancel, id === 'rgb' ? defaults.red : defaults[id], { color: COLORS[id], others: otherCurves(id), bare: true });
    c.el.hidden = true;
    controls.set(id, c);
  }
  const select = h('select', { 'aria-label': 'Color Curves channel', title: 'The curve to edit; RGB edits red, green and blue together' },
    ...[['rgb', 'RGB'], ['red', 'Red'], ['green', 'Green'], ['blue', 'Blue'], ['alpha', 'Alpha']].map(([v, l]) => h('option', { value: v }, l)));
  const others = h('input', { type: 'checkbox', checked: true, 'aria-label': 'Show other channel curves' });
  const note = h('p', { class: 'hint' });
  const show = () => {
    for (const [id, c] of controls) c.el.hidden = id !== channel;
    const rgbLocked = channel === 'rgb' && !equalRgb();
    controls.get('rgb')!.el.classList.toggle('locked', rgbLocked);
    note.textContent = rgbLocked ? 'Red, green and blue have different curves: choose one channel to edit it (editing RGB would make them the same).' : channel === 'rgb' ? 'RGB edits red, green and blue together.' : '';
    controls.get(channel)!.redraw();
  };
  select.addEventListener('change', () => { channel = select.value; show(); });
  select.addEventListener('keydown', (e) => e.stopPropagation());
  others.addEventListener('change', () => { showOthers = others.checked; for (const c of controls.values()) c.redraw(); });
  const el = h('div', { class: 'color-curves' },
    h('div', { class: 'button-row' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Channel'), select), h('label', { class: 'check' }, others, 'Show other channel curves')),
    ...[...controls.values()].map((c) => c.el),
    note);
  return {
    el,
    update(params) {
      values = params;
      controls.get('rgb')!.update(params.red);
      for (const id of ['red', 'green', 'blue', 'alpha']) controls.get(id)!.update(params[id]);
      // An effect whose three color curves differ opens on Red (RGB can only show them).
      if (first && !equalRgb()) { channel = 'red'; select.value = 'red'; }
      first = false;
      show();
    },
    get busy() { return [...controls.values()].some((c) => c.busy); },
  };
}
