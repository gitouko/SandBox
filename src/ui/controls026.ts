/**
 * Controls for 0.2.6's parameter kinds: a look-up table from a file, Mesh Warp's grid and Bézier
 * Masking's drawn curves. They write like every control (`set(value, final)`): a drag previews,
 * its release commits, Escape gives it up; every place has typed fields.
 */
import { LUT_PREFIX, LutError, MAX_CUBE_BYTES, lutOf, lutValue, parseCube } from '../core/lut.ts';
import { meshAtRest } from '../core/effects026Info.ts';
import { MAX_PATH_POINTS, type ParamDef, type ParamValue, type Params } from '../core/params.ts';
import { h, numberControl, type NumberControl } from './dom.ts';
import { Held, enableFingers, nearest, reach } from './fingers.ts';
import { redrawWith, theme } from './theme.ts';
import type { ParamControl } from './params.ts';

type Set = (v: ParamValue, final: boolean) => void;

/** A table: its name and size, a button that reads a `.cube` file, and one that takes it out. */
export function lutControl(d: ParamDef, set: Set): ParamControl {
  const name = h('span', { class: 'lut-name' });
  const note = h('p', { class: 'hint', role: 'status' });
  const input = h('input', { type: 'file', accept: '.cube', hidden: true, 'aria-label': `${d.label} file` });
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    note.textContent = '';
    try {
      if (file.size > MAX_CUBE_BYTES) throw new LutError(`${file.name} is larger than a .cube table can be.`);
      set(lutValue(parseCube(await file.text(), file.name)), true);
    } catch (e) {
      note.textContent = e instanceof LutError ? e.message : `${file.name} could not be read.`;
    }
  });
  const clear = h('button', { type: 'button', title: 'No table', onclick: () => set('', true) }, 'Clear');
  const el = h('div', { class: 'lut-row' },
    h('div', { class: 'button-row' }, h('span', { class: 'field-label' }, d.label), name, h('button', { type: 'button', title: d.help, onclick: () => input.click() }, 'Load .cube…'), clear, input),
    note);
  return {
    el,
    update: (v) => {
      const l = lutOf(v);
      name.textContent = l ? `${l.title || 'Untitled'} (${l.dims === 3 ? `${l.size}³` : `${l.size}, 1D`})` : typeof v === 'string' && v.startsWith(LUT_PREFIX) ? 'Damaged table' : 'None';
      clear.disabled = !v;
    },
    busy: false,
  };
}

const CW = 288;
const CH = 162;

/** A drawing area over a stand-in for the frame, with the pointer's place in the frame's fractions. */
function board(label: string, title: string, span: [number, number, number, number]) {
  const canvas = h('canvas', { class: 'curve-canvas board', width: String(CW), height: String(CH), tabindex: '0', 'aria-label': label, title }) as HTMLCanvasElement;
  const [x0, y0, x1, y1] = span;
  const sx = (x: number) => ((x - x0) / (x1 - x0)) * CW;
  const sy = (y: number) => ((y - y0) / (y1 - y0)) * CH;
  const at = (ev: MouseEvent): [number, number] => {
    const r = canvas.getBoundingClientRect();
    return [x0 + ((ev.clientX - r.left) / r.width) * (x1 - x0), y0 + ((ev.clientY - r.top) / r.height) * (y1 - y0)];
  };
  const near = (p: [number, number], x: number, y: number) => Math.hypot(sx(p[0]) - sx(x), sy(p[1]) - sy(y)) <= reach(7);
  return { canvas, g: canvas.getContext('2d')!, sx, sy, at, near };
}

/** Mesh Warp's grid: drag a point (Elasticity pulls the others along), type its place, double-click to put it back. */
export function meshControl(d: ParamDef, set: Set, cancel: () => void, params: () => Params): ParamControl {
  const b = board('Mesh', d.help ?? '', [-0.15, -0.15, 1.15, 1.15]);
  let mesh: number[] = [];
  let sel = 0;
  let drag: { from: number[]; start: [number, number] } | null = null;
  const size = (): [number, number] => [Math.round(Number(params().gridX)), Math.round(Number(params().gridY))];
  /** The mesh with point k moved by (dx, dy) and the others pulled along. */
  const moved = (from: number[], k: number, dx: number, dy: number): number[] => {
    const [nx, ny] = size();
    const rest = meshAtRest(nx, ny);
    const pull = Number(params().elasticity);
    const border = (i: number) => { const c = i % (nx + 1); const r = Math.floor(i / (nx + 1)); return c === 0 || r === 0 || c === nx || r === ny; };
    const fixed = params().fixedBorder === true;
    if (fixed && border(k)) return from;
    return from.map((v, i) => {
      const n = i >> 1;
      if (fixed && border(n)) return v;
      const dist = Math.hypot(rest[2 * n] - rest[2 * k], rest[2 * n + 1] - rest[2 * k + 1]);
      const w = n === k ? 1 : pull > 0 ? Math.exp(-((dist / (0.3 * pull)) ** 2)) : 0;
      return Math.round((v + w * (i % 2 ? dy : dx)) * 1e6) / 1e6;
    });
  };
  const place = (axis: 0 | 1) => numberControl(axis ? 'Point Y' : 'Point X', 0, { step: 0.001, min: -4, max: 5, digits: 4, title: `The selected point's ${axis ? 'height from the top' : 'place from the left'}, as a fraction of the frame`, onCancel: cancel, onInput: (v, f) => { const delta = v - mesh[2 * sel + axis]; set(moved(mesh, sel, axis ? 0 : delta, axis ? delta : 0), f); } });
  const [fx, fy] = [place(0), place(1)];
  const which = h('span', { class: 'muted' });
  const draw = () => {
    const [nx, ny] = size();
    const { g, sx, sy } = b;
    g.clearRect(0, 0, CW, CH);
    g.strokeStyle = theme.s.grid;
    g.strokeRect(sx(0), sy(0), sx(1) - sx(0), sy(1) - sy(0));
    if (mesh.length !== 2 * (nx + 1) * (ny + 1)) return;
    const line = theme.stage;
    g.strokeStyle = line;
    g.beginPath();
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const k = 2 * (j * (nx + 1) + i);
      if (i < nx) { g.moveTo(sx(mesh[k]), sy(mesh[k + 1])); g.lineTo(sx(mesh[k + 2]), sy(mesh[k + 3])); }
      if (j < ny) { const q = k + 2 * (nx + 1); g.moveTo(sx(mesh[k]), sy(mesh[k + 1])); g.lineTo(sx(mesh[q]), sy(mesh[q + 1])); }
    }
    g.stroke();
    const dot = nx * ny > 150 ? 2 : 3;
    for (let k = 0; k < mesh.length / 2; k++) { g.fillStyle = k === sel ? theme.s.gridOn : line; const s = k === sel ? dot + 1 : dot; g.fillRect(sx(mesh[2 * k]) - s, sy(mesh[2 * k + 1]) - s, 2 * s, 2 * s); }
    which.textContent = `Point ${(sel % (nx + 1)) + 1}, ${Math.floor(sel / (nx + 1)) + 1} of ${nx + 1} × ${ny + 1}`;
    fx.set(mesh[2 * sel] ?? 0);
    fy.set(mesh[2 * sel + 1] ?? 0);
  };
  redrawWith(b.canvas, draw);
  enableFingers(b.canvas, { zoom: () => {}, pan: () => {}, cancel: () => { if (drag) { mesh = drag.from; drag = null; cancel(); draw(); } } });
  const hit = (p: [number, number]) => { const k = nearest(mesh.map((_, i) => i).filter((i) => i % 2 === 0), (i) => [b.sx(mesh[i]), b.sy(mesh[i + 1])], [b.sx(p[0]), b.sy(p[1])], reach(7)); return k === null ? -1 : k / 2; };
  b.canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const p = b.at(ev);
    const k = hit(p);
    if (k < 0) return;
    sel = k;
    drag = { from: mesh, start: p };
    b.canvas.setPointerCapture(ev.pointerId);
    draw();
  });
  b.canvas.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const p = b.at(ev);
    mesh = moved(drag.from, sel, p[0] - drag.start[0], p[1] - drag.start[1]);
    set(mesh, false);
    draw();
  });
  const release = () => { if (!drag) return; const changed = mesh !== drag.from; drag = null; if (changed) set(mesh, true); };
  b.canvas.addEventListener('pointerup', release);
  b.canvas.addEventListener('lostpointercapture', release);
  const back = (k: number) => { const rest = meshAtRest(...size()); const next = mesh.slice(); next[2 * k] = rest[2 * k]; next[2 * k + 1] = rest[2 * k + 1]; set(next, true); };
  b.canvas.addEventListener('dblclick', (ev) => { const k = hit(b.at(ev)); if (k >= 0) back(k); });
  b.canvas.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    const [nx] = size();
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -(nx + 1), ArrowDown: nx + 1 }[ev.key];
    if (step) { ev.preventDefault(); sel = Math.max(0, Math.min(mesh.length / 2 - 1, sel + step)); draw(); } else if (ev.key === 'Escape' && drag) { drag = null; cancel(); } else if (ev.key === 'Delete') { ev.preventDefault(); back(sel); }
  });
  const el = h('div', { class: 'curve-editor' }, h('div', { class: 'field-label' }, d.label), b.canvas,
    h('div', { class: 'curve-tools' }, which, h('button', { type: 'button', title: 'The selected point back where the grid has it (Delete)', onclick: () => back(sel) }, 'Reset point'), h('button', { type: 'button', title: 'Every point back', onclick: () => set(meshAtRest(...size()), true) }, 'Reset mesh')),
    h('div', { class: 'param-row vector' }, fx.el, fy.el));
  return { el, update: (v) => { if (drag) return; mesh = v as number[]; sel = Math.min(sel, Math.max(0, mesh.length / 2 - 1)); draw(); }, get busy() { return drag !== null; } };
}

/** A closed curve drawn in a mask's box: click to add a point (on the line: between its neighbours), drag points and handles, type their places. */
export function pathControl(d: ParamDef, set: Set, cancel: () => void): ParamControl {
  const b = board(d.label, d.help ?? '', [-0.75, -0.75, 0.75, 0.75]);
  let v: number[] = [];
  let sel = 0;
  let drag: { what: 0 | 1 | 2; moved: boolean } | null = null;
  const round = (x: number) => Math.round(x * 1e5) / 1e5;
  const count = () => v.length / 6;
  const field = (i: number, label: string, title: string): NumberControl => numberControl(`${d.label} ${label}`, 0, { short: label, step: 0.005, min: -20, max: 20, digits: 4, title, onCancel: cancel, onInput: (x, f) => { if (!count()) return; const n = v.slice(); n[6 * sel + i] = x; set(n, f); } });
  const fields = [field(0, 'X', 'The point\'s place across the mask\'s box (−0.5 left, 0.5 right)'), field(1, 'Y', 'The point\'s place down the box'), field(2, 'In x', 'The incoming handle, from the point'), field(3, 'In y', 'The incoming handle, from the point'), field(4, 'Out x', 'The outgoing handle, from the point'), field(5, 'Out y', 'The outgoing handle, from the point')];
  const note = h('span', { class: 'muted' });
  const draw = () => {
    const { g, sx, sy } = b;
    g.clearRect(0, 0, CW, CH);
    g.strokeStyle = theme.s.grid;
    g.strokeRect(sx(-0.5), sy(-0.5), sx(0.5) - sx(-0.5), sy(0.5) - sy(-0.5));
    const line = theme.stage;
    const n = count();
    note.textContent = n < 2 ? 'Click to put the first points' : `${n} points`;
    if (!n) return;
    const p = (k: number) => v.slice(6 * (k % n), 6 * (k % n) + 6);
    g.strokeStyle = line;
    g.beginPath();
    g.moveTo(sx(v[0]), sy(v[1]));
    for (let k = 0; k < n; k++) { const [a, c] = [p(k), p(k + 1)]; g.bezierCurveTo(sx(a[0] + a[4]), sy(a[1] + a[5]), sx(c[0] + c[2]), sy(c[1] + c[3]), sx(c[0]), sy(c[1])); }
    g.stroke();
    const s = p(sel);
    g.strokeStyle = theme.s.gridInk;
    for (const i of [2, 4]) { g.beginPath(); g.moveTo(sx(s[0]), sy(s[1])); g.lineTo(sx(s[0] + s[i]), sy(s[1] + s[i + 1])); g.stroke(); g.strokeRect(sx(s[0] + s[i]) - 3, sy(s[1] + s[i + 1]) - 3, 6, 6); }
    for (let k = 0; k < n; k++) { g.fillStyle = k === sel ? theme.s.gridOn : line; g.fillRect(sx(v[6 * k]) - 3, sy(v[6 * k + 1]) - 3, 6, 6); }
    fields.forEach((f, i) => f.set(s[i]));
  };
  redrawWith(b.canvas, draw);
  /** Where a new point goes in the order: after the point whose segment to the next passes nearest. */
  const between = (x: number, y: number): number => {
    let best = count();
    let far = Infinity;
    for (let k = 0; k < count(); k++) {
      const [a, c] = [v.slice(6 * k), v.slice(6 * ((k + 1) % count()))];
      const [dx, dy] = [c[0] - a[0], c[1] - a[1]];
      const t = Math.min(1, Math.max(0, ((x - a[0]) * dx + (y - a[1]) * dy) / Math.max(1e-9, dx * dx + dy * dy)));
      const e = Math.hypot(a[0] + t * dx - x, a[1] + t * dy - y);
      if (e < far) { far = e; best = k + 1; }
    }
    return best;
  };
  const held = new Held('Curve handles', [{ id: 'split', label: 'Split', title: 'a handle turns alone, not with the one across' }]);
  enableFingers(b.canvas, { zoom: () => {}, pan: () => {}, cancel: () => { if (drag) { drag = null; cancel(); } } });
  const remove = () => { if (!count()) return; const n = v.slice(); n.splice(6 * sel, 6); sel = Math.max(0, sel - 1); set(n, true); };
  b.canvas.addEventListener('pointerdown', (ev) => {
    if (ev.button !== 0) return;
    const p = b.at(ev);
    const s = v.slice(6 * sel, 6 * sel + 6);
    if (count() && (s[4] || s[5]) && b.near(p, s[0] + s[4], s[1] + s[5])) drag = { what: 2, moved: false };
    else if (count() && (s[2] || s[3]) && b.near(p, s[0] + s[2], s[1] + s[3])) drag = { what: 1, moved: false };
    else {
      const k = nearest(Array.from({ length: count() }, (_, i) => i), (i) => [b.sx(v[6 * i]), b.sy(v[6 * i + 1])], [b.sx(p[0]), b.sy(p[1])], reach(7)) ?? count();
      if (k < count()) { sel = k; drag = { what: 0, moved: false }; } else if (count() < MAX_PATH_POINTS) {
        sel = count() < 3 ? count() : between(...p);
        const n = v.slice();
        n.splice(6 * sel, 0, round(p[0]), round(p[1]), 0, 0, 0, 0);
        v = n;
        // Dragging on pulls out the new point's handles, as drawing tools do.
        drag = { what: 2, moved: true };
      } else return;
    }
    b.canvas.setPointerCapture(ev.pointerId);
    draw();
  });
  b.canvas.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const p = b.at(ev);
    const n = v.slice();
    const o = 6 * sel;
    if (drag.what === 0) { n[o] = round(p[0]); n[o + 1] = round(p[1]); } else {
      const [i, j] = drag.what === 2 ? [4, 2] : [2, 4];
      n[o + i] = round(p[0] - n[o]);
      n[o + i + 1] = round(p[1] - n[o + 1]);
      // The other handle stays opposite; Alt turns this one alone.
      if (!held.has('split', ev, 'alt')) { n[o + j] = -n[o + i]; n[o + j + 1] = -n[o + i + 1]; }
    }
    v = n;
    drag.moved = true;
    set(v, false);
    draw();
  });
  const release = () => { if (!drag) return; const m = drag.moved; drag = null; if (m) set(v, true); };
  b.canvas.addEventListener('pointerup', release);
  b.canvas.addEventListener('lostpointercapture', release);
  b.canvas.addEventListener('keydown', (ev) => {
    ev.stopPropagation();
    if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); remove(); } else if (ev.key === 'Escape' && drag) { drag = null; cancel(); } else if ((ev.key === 'ArrowLeft' || ev.key === 'ArrowRight') && count()) { ev.preventDefault(); sel = (sel + (ev.key === 'ArrowLeft' ? count() - 1 : 1)) % count(); draw(); }
  });
  const el = h('div', { class: 'curve-editor' }, h('div', { class: 'field-label' }, d.label), b.canvas,
    h('div', { class: 'curve-tools' }, note, h('button', { type: 'button', title: 'Remove the selected point (Delete)', onclick: remove }, 'Remove point'), h('button', { type: 'button', title: 'A corner: no handles', onclick: () => { if (!count()) return; const n = v.slice(); n.fill(0, 6 * sel + 2, 6 * sel + 6); set(n, true); } }, 'Corner'), h('button', { type: 'button', title: 'Take the curve away', onclick: () => { sel = 0; set([], true); } }, 'Clear'), held.el),
    h('div', { class: 'param-row vector' }, ...fields.map((f) => f.el)));
  return { el, update: (x) => { if (drag) return; v = x as number[]; sel = Math.min(sel, Math.max(0, count() - 1)); draw(); }, get busy() { return drag !== null; } };
}
