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
import type { CurveDef, ParamValue } from '../core/params.ts';
import { h, numberControl, type NumberControl } from './dom.ts';

const W = 240;
const H = 180;
const PAD = 8;

export interface CurveControl {
  el: HTMLElement;
  update(v: ParamValue): void;
  readonly busy: boolean;
}

export function curveControl(d: CurveDef, set: (v: ParamValue, final: boolean) => void, cancel: () => void, reset?: ParamValue): CurveControl {
  const bezier = d.stride === 6;
  let pts: CurvePoint[] = [];
  let sel = 0;
  let drag: { what: 'point' | 'in' | 'out'; moved: boolean } | null = null;
  const canvas = h('canvas', { class: 'curve-canvas', width: String(W), height: String(H), tabindex: '0', 'aria-label': `${d.label} curve`, title: d.help ?? 'Click to add a point, drag to move one, double-click or Delete to remove it' }) as HTMLCanvasElement;
  const sx = (x: number) => PAD + ((x - d.x[0]) / (d.x[1] - d.x[0])) * (W - 2 * PAD);
  const sy = (y: number) => H - PAD - ((y - d.y[0]) / (d.y[1] - d.y[0])) * (H - 2 * PAD);
  const vx = (px: number) => d.x[0] + ((px - PAD) / (W - 2 * PAD)) * (d.x[1] - d.x[0]);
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
      step: 0.01, min: -(i % 2 ? d.y[1] - d.y[0] : d.x[1] - d.x[0]), max: i % 2 ? d.y[1] - d.y[0] : d.x[1] - d.x[0], digits,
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
    const css = getComputedStyle(canvas);
    const line = css.getPropertyValue('--accent').trim() || '#4aa3ff';
    const grid = css.getPropertyValue('--border').trim() || '#444';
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
    g.beginPath(); g.moveTo(sx(d.x[0]), sy(d.y[0])); g.lineTo(sx(d.x[1]), sy(d.y[1])); g.stroke();
    g.setLineDash([]);
    g.strokeStyle = line;
    g.lineWidth = 2;
    g.beginPath();
    for (let px = PAD; px <= W - PAD; px++) {
      const y = sy(curveAt(pts, vx(px), bezier));
      if (px === PAD) g.moveTo(px, y); else g.lineTo(px, y);
    }
    g.stroke();
    pts.forEach((p, i) => {
      g.fillStyle = i === sel ? line : '#ddd';
      g.fillRect(sx(p.x) - 4, sy(p.y) - 4, 8, 8);
    });
    const p = pts[sel];
    if (bezier && p) {
      g.strokeStyle = '#bbb';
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
  const near = (px: number, py: number, x: number, y: number) => Math.abs(sx(x) - px) <= 6 && Math.abs(sy(y) - py) <= 6;
  canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const { px, py } = at(ev);
    const p = pts[sel];
    if (bezier && p && near(px, py, p.x + p.inX, p.y + p.inY)) drag = { what: 'in', moved: false };
    else if (bezier && p && near(px, py, p.x + p.outX, p.y + p.outY)) drag = { what: 'out', moved: false };
    else {
      const hit = pts.findIndex((q) => near(px, py, q.x, q.y));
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
    const hit = pts.findIndex((q) => near(px, py, q.x, q.y));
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
    h('div', { class: 'field-label' }, d.label),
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
  };
}
