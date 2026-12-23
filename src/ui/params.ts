/**
 * Controls for component parameters (effects, generators, transitions) from
 * their definitions, and the keyframe rows of animated parameters. Every
 * number has a typed field (owner rule); sliders sit next to the fields for
 * bounded ranges. Controls show the value at the keyframe cursor and write
 * there (`params.ts` decides whether that edits a key or the static value).
 */

import type { VideoEvent } from '../core/model.ts';
import { curveAt, curvePoints } from '../core/curves.ts';
import { animatable, animateParam, insertParamKey, paramsAt, stopParam, writeParamsAt, type Channels, type ParamDef, type ParamKey, type Params, type ParamValue } from '../core/params.ts';
import { companions, linkedParams } from '../core/effects025Info.ts';
import type { KeyBase } from '../core/anim.ts';
import type { Ticks } from '../core/time.ts';
import { checkControl, h, numberControl, type NumberControl } from './dom.ts';
import type { KeyTrack, KeyframeView, Row } from './keyframes.ts';
import { curveControl } from './curveEditor.ts';
import { lutControl, meshControl, pathControl } from './controls026.ts';
import { gradientControl, stopsControl } from './controls027.ts';

export interface ParamControl {
  el: HTMLElement;
  update(v: ParamValue): void;
  /** True while a slider is being dragged (the window must not rebuild). */
  readonly busy: boolean;
}

/** A number with all its digits ("1.000"), never "-0.0". */
export const fixedDigits = (digits: number) => (v: number) => (Math.abs(v) < 0.5 * 10 ** -digits ? 0 : v).toFixed(digits);

const hex = (c: number[]) => '#' + c.slice(0, 3).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');
const fromHex = (v: string) => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);

/**
 * A control for one parameter: `set(value, final)` writes it (inside the
 * caller's transaction; `final` ends the edit), `cancel` reverts a scrub, `params` the component's
 * other values at the cursor (a mesh needs its grid).
 */
export function paramControl(d: ParamDef, set: (v: ParamValue, final: boolean) => void, cancel: () => void, reset?: ParamValue, params: () => Params = () => ({})): ParamControl {
  let sliding = false;
  let current: ParamValue = reset ?? 0;
  if (d.type === 'number') {
    const k = d.scale ?? 1;
    const field = numberControl(d.label, 0, { step: d.step * k, min: d.min * k, max: d.max * k, digits: d.digits ?? 3, unit: d.unit, title: d.help, short: d.short, ...(d.digitsKept ? { format: fixedDigits(d.digits ?? 3) } : {}), ...(typeof reset === 'number' ? { reset: reset * k } : {}), onInput: (v, f) => set(v / k, f), onCancel: cancel });
    // 0.3.3: a slider over the usual values where the typed range is wider (VEGAS's display range).
    const [lo, hi] = d.slider ?? [d.min, d.max];
    const slider = h('input', { type: 'range', min: String(lo), max: String(hi), step: String(d.step), 'aria-label': d.label, title: 'Double-click to reset' });
    slider.addEventListener('pointerdown', () => { sliding = true; });
    slider.addEventListener('input', () => set(Number(slider.value), false));
    slider.addEventListener('change', () => { sliding = false; set(Number(slider.value), true); });
    slider.addEventListener('dblclick', () => { if (reset !== undefined) set(reset, true); });
    return { el: h('div', { class: 'param-row' }, field.el, slider), update: (v) => { field.set(Number(v) * k); if (!sliding) slider.value = String(v); }, get busy() { return sliding; } };
  }
  if (d.type === 'vector') {
    const fields: NumberControl[] = d.components.map((c, i) => {
      const k = c.scale ?? 1;
      return numberControl(`${d.label} ${c.label}`, 0, { ...(Array.isArray(reset) ? { reset: Number(reset[i]) * k } : {}), step: c.step * k, min: c.min * k, max: c.max * k, digits: c.digits ?? 3, unit: c.unit, title: d.help, onInput: (v, f) => {
        const next = (current as number[]).slice();
        next[i] = v / k;
        set(next, f);
      }, onCancel: cancel });
    });
    return { el: h('div', { class: 'param-row vector' }, ...fields.map((f) => f.el)), update: (v) => { current = v; (v as number[]).forEach((x, i) => fields[i].set(x * (d.components[i].scale ?? 1))); }, busy: false };
  }
  if (d.type === 'color') {
    const color = h('input', { type: 'color', 'aria-label': d.label, title: d.help });
    color.addEventListener('change', () => { const c = fromHex(color.value); set([c[0], c[1], c[2], (current as number[])[3]], true); });
    const alpha = numberControl(`${d.label} alpha`, 1, { step: 0.01, min: 0, max: 1, digits: 3, onInput: (v, f) => set([...(current as number[]).slice(0, 3), v], f), onCancel: cancel });
    return {
      el: h('div', { class: 'param-row' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, d.label), color), alpha.el),
      update: (v) => { current = v; if (document.activeElement !== color) color.value = hex(v as number[]); alpha.set((v as number[])[3]); },
      busy: false,
    };
  }
  if (d.type === 'bool') {
    const c = checkControl(d.label, false, (v) => set(v, true), d.help ?? 'A switch: when animated it changes at the next keyframe');
    return { el: c.el, update: (v) => c.set(v === true), busy: false };
  }
  if (d.type === 'choice') {
    const sel = h('select', { 'aria-label': d.label, title: d.help }, ...d.options.map((o) => h('option', { value: o.value }, o.label)));
    sel.addEventListener('change', () => set(sel.value, true));
    return { el: h('label', { class: 'field' }, h('span', { class: 'field-label' }, d.label), sel), update: (v) => { if (document.activeElement !== sel) sel.value = String(v); }, busy: false };
  }
  if (d.type === 'curve') return curveControl(d, set, cancel, reset);
  if (d.type === 'lut') return lutControl(d, set);
  if (d.type === 'gradient') return gradientControl(d, set);
  if (d.type === 'stops') return stopsControl(d, set, params);
  if (d.type === 'mesh') return meshControl(d, set, cancel, params);
  if (d.type === 'path') return pathControl(d, set, cancel);
  const input = d.multiline ? h('textarea', { class: 'text-input', rows: '3', spellcheck: 'false', 'aria-label': d.label }) : h('input', { type: 'text', 'aria-label': d.label, maxlength: String(d.maxLength) });
  input.addEventListener('input', () => set(input.value, false));
  input.addEventListener('change', () => set(input.value, true));
  return { el: h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, d.label), input), update: (v) => { if (document.activeElement !== input) input.value = String(v); }, busy: false };
}

/** Access to one component's parameters on an event (an effect instance or the generator). */
export interface ParamAccess {
  /** Row id prefix, unique per component instance. */
  id: string;
  /** Component kind, for copy and paste compatibility. */
  kind: string;
  defs: readonly ParamDef[];
  get(e: VideoEvent): { params: Params; anim?: Channels } | null;
  put(e: VideoEvent, params: Params, anim: Channels | undefined): VideoEvent;
  defaults: Params;
}

/** The track of one parameter's keys. */
export function paramTrack(a: ParamAccess, id: string): KeyTrack {
  return {
    id: `${a.id}:${id}`,
    kind: `${a.kind}.${id}`,
    get: (e) => a.get(e)?.anim?.[id] ?? null,
    set: (e, keys) => {
      const c = a.get(e);
      return c ? a.put(e, c.params, { ...c.anim, [id]: keys as ParamKey[] }) : e;
    },
    addAt: (keys: readonly KeyBase[], at: Ticks) => insertParamKey(keys as ParamKey[], at),
    minKeys: 1,
  };
}

/** Writes one parameter at the view's cursor, inside its transaction. */
function writer(view: KeyframeView, a: ParamAccess, id: string, label: string) {
  return (v: ParamValue, final: boolean) => view.edit(label, (e) => {
    const c = a.get(e);
    if (!c) return e;
    const at = view.at(e);
    const r = writeParamsAt(c.params, c.anim, at, companions(a.kind, id).length ? linkedParams(a.kind, paramsAt(c.params, c.anim, at), { [id]: v }, ...view.size) : { [id]: v });
    return a.put(e, r.params, r.anim);
  }, final);
}

const valueAt = (a: ParamAccess, e: VideoEvent, t: Ticks, id: string): ParamValue | undefined => {
  const c = a.get(e);
  return c ? paramsAt(c.params, c.anim, t)[id] : undefined;
};

/**
 * Keyframe rows for a component's parameters: a row per parameter (its keys,
 * its curve and its value at the cursor), with curve rows for the parts of
 * vectors and colors, whose keys are the parameter's.
 */
export function paramRows(a: ParamAccess): Row[] {
  return a.defs.filter(animatable).map((d): Row => {
    const rowId = `${a.id}:${d.id}`;
    const row: Row = {
      id: rowId,
      label: d.label,
      title: d.help ?? d.label,
      track: paramTrack(a, d.id),
      animate: {
        get: (e) => !!a.get(e)?.anim?.[d.id]?.length,
        set: (on, view) => {
          const e = view.current();
          const keys = e ? a.get(e)?.anim?.[d.id]?.length ?? 0 : 0;
          if (!on && keys > 1 && !confirm(`Stop animating ${d.label}? Its ${keys} keyframes are removed and the value at the cursor stays. (Undo brings them back.)`)) { view.sync(); return; }
          view.edit(on ? `Animate ${d.label}` : `Stop animating ${d.label}`, (ev) => setParamAnimated(a, ev, d.id, on, view.at(ev)), true);
        },
      },
    };
    const numberRow = (comp: { min: number; max: number; step: number; unit?: string; digits?: number; scale?: number }, read: (v: ParamValue) => number, write: (old: ParamValue, x: number) => ParamValue, id: string, label: string): Row => ({
      id,
      label,
      curve: { at: (e, t) => { const v = valueAt(a, e, t, d.id); return v === undefined ? 0 : read(v); }, unit: comp.unit, digits: comp.digits, scale: comp.scale, min: comp.min, max: comp.max },
      control: (view) => {
        const k = comp.scale ?? 1;
        const set = writer(view, a, d.id, d.label);
        let old: ParamValue = 0;
        const field = numberControl(label, 0, { step: comp.step * k, min: comp.min * k, max: comp.max * k, digits: comp.digits ?? 3, unit: comp.unit, onInput: (x, f) => set(write(old, x / k), f), onCancel: () => view.cancelEdit() });
        field.el.classList.add('key-value');
        return { el: field.el, update: (e, at) => { const v = valueAt(a, e, at, d.id); if (v !== undefined) { old = v; field.set(read(v) * k); } } };
      },
    });
    const part = (n: number) => (o: ParamValue, x: number) => { const next = (o as number[]).slice(); next[n] = x; return next; };
    if (d.type === 'number') {
      const r = numberRow(d, (v) => Number(v), (_o, x) => x, rowId, d.label);
      return { ...row, curve: r.curve, control: r.control };
    }
    if (d.type === 'vector') {
      row.children = d.components.map((c, i) => numberRow(c, (v) => (v as number[])[i], part(i), `${rowId}:${i}`, c.label));
      return row;
    }
    if (d.type === 'color') {
      row.children = ['Red', 'Green', 'Blue', 'Alpha'].map((cl, i) => numberRow({ min: 0, max: 1, step: 0.01, digits: 3 }, (v) => (v as number[])[i], part(i), `${rowId}:${i}`, cl));
      row.open = false;
      row.control = (view) => {
        const set = writer(view, a, d.id, d.label);
        let old: number[] = [0, 0, 0, 1];
        const input = h('input', { type: 'color', class: 'key-value', 'aria-label': d.label });
        input.addEventListener('change', () => { const c = fromHex(input.value); set([c[0], c[1], c[2], old[3]], true); });
        return { el: input, update: (e, at) => { const v = valueAt(a, e, at, d.id) as number[] | undefined; if (v) { old = v; if (document.activeElement !== input) input.value = hex(v); } } };
      };
      return row;
    }
    if (d.type === 'curve') {
      // A curve is edited in its own editor, at the cursor; its row shows the keys and where its middle goes.
      const middle = (d.x[0] + d.x[1]) / 2;
      row.title = `${d.help ?? d.label}. The line here is the height at the middle (${middle})`;
      row.curve = { at: (e, t) => { const v = valueAt(a, e, t, d.id); return Array.isArray(v) ? curveAt(curvePoints(v, d.stride), middle, d.stride === 6) : 0; }, min: d.y[0], max: d.y[1], digits: d.digits };
      return row;
    }
    // Meshes and drawn curves are edited in their own controls; their rows show the keys.
    if (d.type === 'mesh' || d.type === 'path' || d.type === 'lut' || d.type === 'gradient' || d.type === 'stops') return row;
    if (d.type === 'text') {
      row.control = (view) => {
        const set = writer(view, a, d.id, d.label);
        const input = h('input', { type: 'text', class: 'key-value', maxlength: String(d.maxLength), 'aria-label': d.label });
        // (Line breaks are typed in the text's own field.)
        input.addEventListener('change', () => set(input.value.replaceAll('⏎', '\n'), true));
        return { el: input, update: (e, at) => { if (document.activeElement !== input) input.value = String(valueAt(a, e, at, d.id) ?? '').replaceAll('\n', '⏎'); } };
      };
      return row;
    }
    // Switches and choices change at keys: drawn as steps.
    const options = d.type === 'choice' ? d.options.map((o) => o.value) : [];
    row.curve = { at: (e, t) => { const v = valueAt(a, e, t, d.id); return d.type === 'bool' ? (v ? 1 : 0) : Math.max(0, options.indexOf(String(v))); }, discrete: true, min: 0, max: Math.max(1, options.length - 1) };
    row.control = (view) => {
      const set = writer(view, a, d.id, d.label);
      if (d.type === 'bool') {
        const input = h('input', { type: 'checkbox', class: 'key-value', 'aria-label': d.label });
        input.addEventListener('change', () => set(input.checked, true));
        return { el: input, update: (e, at) => { input.checked = valueAt(a, e, at, d.id) === true; } };
      }
      const sel = h('select', { class: 'key-value', 'aria-label': d.label }, ...(d.type === 'choice' ? d.options : []).map((o) => h('option', { value: o.value }, o.label)));
      sel.addEventListener('change', () => set(sel.value, true));
      return { el: sel, update: (e, at) => { if (document.activeElement !== sel) sel.value = String(valueAt(a, e, at, d.id)); } };
    };
    return row;
  });
}

/** Turns one parameter's animation on (a key at `at` holding its value) or off (keeping the value at `at`). */
export function setParamAnimated(a: ParamAccess, e: VideoEvent, id: string, on: boolean, at: Ticks): VideoEvent {
  const c = a.get(e);
  if (!c) return e;
  // What changes with it gets keys with it: a mesh with its grid, a crop's Location with its size.
  const ids = [id, ...companions(a.kind, id)];
  if (on) return a.put(e, c.params, ids.reduce((anim: Channels | undefined, x) => animateParam(c.params, anim, x, at, a.defs.find((d) => d.id === x)), c.anim));
  const r = stopParam(c.params, c.anim, id, at);
  return a.put(e, r.params, r.anim);
}

