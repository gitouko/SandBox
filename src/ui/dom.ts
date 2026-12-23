/** Small DOM helpers and the icon set (original line icons, 16×16 grid). */

type Attrs = Record<string, string | number | boolean | EventListener | undefined | null>;
type Child = Node | string | null | undefined | false;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) if (c !== null && c !== undefined && c !== false) el.append(c);
  return el;
}

const PATHS: Record<string, string> = {
  play: 'M5 3.5v9l7-4.5z',
  pause: 'M4.5 3.5h2.5v9H4.5zM9 3.5h2.5v9H9z',
  stop: 'M4 4h8v8H4z',
  /** Event pitch (0.3.2): a note between up and down arrows. */
  pitch: 'M2.5 12a1.8 1.8 0 103.6 0 1.8 1.8 0 10-3.6 0M6.1 12V3h3M12 7V2M10 4l2-2 2 2M12 9v5M10 12l2 2 2-2',
  /** The Space bar's mode (0.3.2): a space bar under pause bars, or under a stop square. */
  spacePause: 'M1.5 10.5h13v3h-13zM5 2.5h2v6H5zM9 2.5h2v6H9z',
  spaceStop: 'M1.5 10.5h13v3h-13zM5 2.5h6v6H5z',
  start: 'M3.5 3.5v9M13 3.5v9L6 8z',
  end: 'M12.5 3.5v9M3 3.5v9L10 8z',
  prev: 'M11.5 3.5v9L5 8zM4 3.5v9',
  next: 'M4.5 3.5v9L11 8zM12 3.5v9',
  new: 'M4 1.5h5.5L12.5 4.5v10h-8.5zM9.5 1.5v3h3',
  open: 'M1.5 4.5v8h11l2-5.5h-11l-2 5.5M1.5 4.5v-2h4l1 1.5h5v2.5',
  save: 'M2.5 2.5h9l2 2v9h-11zM5 2.5v3.5h5.5v-3.5M4.5 13.5v-4.5h7v4.5',
  import: 'M8 1.5v8M5 6.5l3 3 3-3M2.5 10.5v3h11v-3',
  undo: 'M5 3L2 6l3 3M2 6h7.5a4 4 0 010 8H6',
  redo: 'M11 3l3 3-3 3M14 6H6.5a4 4 0 000 8H10',
  split: 'M8 1.5v13M3 4.5h3v7H3M10 4.5h3v7h-3',
  trash: 'M2.5 4h11M6 4V2.5h4V4M4 4l.8 10h6.4L12 4',
  magnet: 'M4 2.5v5a4 4 0 008 0v-5M4 2.5h2.5v5a1.5 1.5 0 003 0v-5H12M4 5h2.5M9.5 5H12',
  xfade: 'M1.5 13l13-10M1.5 3l13 10',
  render: 'M2 3.5h12v9H2zM6.5 6v4l3.5-2z',
  plus: 'M8 3v10M3 8h10',
  close: 'M4 4l8 8M12 4l-8 8',
  eye: 'M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 6a2 2 0 100 4 2 2 0 000-4z',
  speaker: 'M2.5 6v4h2.5l3.5 3V3L5 6zM11 5.5a3.5 3.5 0 010 5M12.8 3.8a6 6 0 010 8.4',
  film: 'M2.5 3h11v10h-11zM5 3v10M11 3v10M2.5 5.5H5M2.5 8H5M2.5 10.5H5M11 5.5h2.5M11 8h2.5M11 10.5h2.5',
  wave: 'M1.5 8h2l1.5-4 2 8 2-10 2 9 1.5-3h2',
  text: 'M3 3.5h10M8 3.5v9.5M6 13h4',
  fx: 'M3 13l3-10h5M4.5 8h4M9 9l4 4M13 9l-4 4',
  up: 'M8 3.5v9M4.5 7L8 3.5 11.5 7',
  down: 'M8 12.5v-9M4.5 9L8 12.5 11.5 9',
  key: 'M8 3l5 5-5 5-5-5z',
  reset: 'M3 8a5 5 0 109-3M12 2v3H9',
  link: 'M6.5 9.5l3-3M5 7.5L3.5 9a2.5 2.5 0 003.5 3.5L8.5 11M11 8.5l1.5-1.5A2.5 2.5 0 009 3.5L7.5 5',
  menu: 'M2.5 4h11M2.5 8h11M2.5 12h11',
  help: 'M6 6a2 2 0 114 0c0 1.5-2 1.5-2 3M8 11.5v.5',
  maximize: 'M3 3h10v10H3zM3 5.5h10',
  restore: 'M5.5 3h7.5v7.5M3 5.5h7.5V13H3z',
  fit: 'M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10',
  /** The timeline's Edit Tool (0.3.3): a pointer. */
  editTool: 'M4 2.5l8 5.5-3.5.8 2 3.7-1.6.9-2-3.7L4 12z',
  /** The Selection Tool (0.3.3): a dashed band around an event. */
  select: 'M2 4.5V2h2.5M7 2h2M11.5 2H14v2.5M14 7v2M14 11.5V14h-2.5M9 14H7M4.5 14H2v-2.5M2 9V7M5 6h6v4H5z',
  grid: 'M2.5 2.5h11v11h-11zM6.2 2.5v11M9.8 2.5v11M2.5 6.2h11M2.5 9.8h11',
  zoomIn: 'M6.5 2a4.5 4.5 0 100 9 4.5 4.5 0 000-9zM9.8 9.8L14 14M4.5 6.5h4M6.5 4.5v4',
  zoomOut: 'M6.5 2a4.5 4.5 0 100 9 4.5 4.5 0 000-9zM9.8 9.8L14 14M4.5 6.5h4',
  properties: 'M2.5 3.5h11M2.5 8h11M2.5 12.5h11M5 2v3M10.5 6.5v3M7 11v3',
  safe: 'M1.5 2.5h13v11h-13zM3.5 4.5h9v7h-9zM5.5 6.5h5v3h-5z',
  compare: 'M2.5 2.5h11v11h-11zM8 1.5v13M4 6l2 2-2 2',
  fullscreen: 'M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4M5.5 5.5h5v5h-5z',
  stats: 'M2.5 13.5h11M4 11V8M7 11V4M10 11V6M13 11V9',
  rowsShorter: 'M3 2.5h10M3 13.5h10M8 3.5v3.5M6 5l2 2 2-2M8 12.5V9M6 11l2-2 2 2',
  rowsTaller: 'M3 2.5h10M3 13.5h10M8 4v8M6 6l2-2 2 2M6 10l2 2 2-2',
  grip: 'M5.5 4h.01M10.5 4h.01M5.5 8h.01M10.5 8h.01M5.5 12h.01M10.5 12h.01',
  frames: 'M2.5 3.5h11v9h-11zM5.5 3.5v9M8 3.5v9M10.5 3.5v9',
  metronome: 'M6 2.5h4l2.5 11h-9zM8 11l3.5-7M4.5 9.5h7',
  marker: 'M4 2.5h8v6l-4 3-4-3zM8 11.5v3',
  subclip: 'M1.5 4.5h13v7h-13zM5 2.5v11M11 2.5v11M7 8h2',
  camera: 'M2 5h3l1-1.5h4L11 5h3v8H2zM8 7a2.5 2.5 0 100 5 2.5 2.5 0 000-5z',
  // 0.3.3: the Secondary's eyedroppers; the complement's has VEGAS's minus.
  eyedropper: 'M2.5 13.5l.7-2.6L9 5.1l1.9 1.9-5.8 5.8zM8.4 4.5l1.3-1.3a1.3 1.3 0 011.8 0l1.3 1.3a1.3 1.3 0 010 1.8l-1.3 1.3zM7.8 3.9l4.3 4.3',
  eyedropperMinus: 'M2.5 13.5l.7-2.6L9 5.1l1.9 1.9-5.8 5.8zM8.4 4.5l1.3-1.3a1.3 1.3 0 011.8 0l1.3 1.3a1.3 1.3 0 010 1.8l-1.3 1.3zM7.8 3.9l4.3 4.3M1 2.5h5',
  monitor: 'M1.5 2.5h13v8.5h-13zM6 14h4M8 11v3',
  loop: 'M3 6.5A3.5 3.5 0 016.5 3h5L10 1.5M13 9.5A3.5 3.5 0 019.5 13h-5L6 14.5',
  playStart: 'M3.5 3.5v9M6.5 3.5v9l6.5-4.5z',
  trimStart: 'M7 2.5H5v11h2M9 8h5.5M11.5 5.5L9 8l2.5 2.5',
  trimEnd: 'M9 2.5h2v11H9M7 8H1.5M4.5 5.5L7 8l-2.5 2.5',
  ripple: 'M1.5 4.5h5v7h-5zM9 8h5.5M12 5.5L14.5 8 12 10.5',
  ungroup: 'M2 2.5h5v5H2zM9 8.5h5v5H9zM2.5 13.5l11-11',
  stretch: 'M1.5 8h13M1.5 8l2.5-2.5M1.5 8l2.5 2.5M14.5 8L12 5.5M14.5 8L12 10.5M6 4.5l1 2-1 2 1 2-1 2M10 4.5l-1 2 1 2-1 2 1 2',
  fxOff: 'M3 13l3-10h5M4.5 8h4M9 9l4 4M13 9l-4 4M1.5 1.5l13 13',
  maskEdit: 'M4 2.5l8 5.5-3.5.8 2 3.7-1.6.9-2-3.7L4 12z',
  maskPen: 'M3 13l1.5-4.5L10 3l3 3-5.5 5.5zM8.5 4.5l3 3M3 13l3-1',
  maskAdd: 'M2 12c3-8 9-8 12 0M8 2.5v5M5.5 5h5',
  maskRemove: 'M2 12c3-8 9-8 12 0M5.5 5h5',
  maskTangent: 'M2.5 11.5h11M8 11.5V4M4.5 4h7M4.5 4h.01M11.5 4h.01',
  maskRect: 'M2.5 3.5h11v9h-11z',
  maskEllipse: 'M8 3c3.6 0 6 2.2 6 5s-2.4 5-6 5-6-2.2-6-5 2.4-5 6-5z',
  maskTransform: 'M3 5.5v-2.5h2.5M10.5 3h2.5v2.5M13 10.5v2.5h-2.5M5.5 13H3v-2.5M8 5v6M5 8h6',
};

export function icon(name: keyof typeof PATHS | string, size = 16): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('aria-hidden', 'true');
  svg.classList.add('icon');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', PATHS[name] ?? '');
  const filled = name === 'play' || name === 'pause' || name === 'stop' || name === 'key' || name === 'spacePause' || name === 'spaceStop';
  path.setAttribute('fill', filled ? 'currentColor' : 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', filled ? '0' : '1.3');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.append(path);
  return svg;
}

/** Icon button with an accessible label and tooltip. */
export function iconButton(name: string, label: string, onClick: () => void, extra: Attrs = {}): HTMLButtonElement {
  const b = h('button', { class: 'icon-btn', type: 'button', title: label, 'aria-label': label, onclick: (e: Event) => { e.preventDefault(); onClick(); }, ...extra });
  b.append(icon(name));
  return b;
}

export interface NumberControl {
  el: HTMLElement;
  input: HTMLInputElement;
  /** Shows a new value unless the user is typing in the field or scrubbing it. */
  set(v: number): void;
  /** Shows no value: by default that a multiple selection has different values (typing sets them all). */
  setMixed(placeholder?: string): void;
  setDisabled(disabled: boolean): void;
}

export interface NumberOptions {
  step: number;
  min?: number;
  max?: number;
  /** Decimal places shown; the value itself is never rounded to them. */
  digits?: number;
  unit?: string;
  /** Only whole numbers (after `parse`): typed and stepped values round to integers. */
  integer?: boolean;
  /** Text shown for a value, and the value typed text means (null: not a valid value). */
  format?: (v: number) => string;
  parse?: (text: string) => number | null;
  /** Each change; `final` ends an edit (Enter, blur, arrow key, end of a scrub). */
  onInput: (v: number, final: boolean) => void;
  /** A scrub ended with Esc or a canceled pointer: undo what it did. Without it the start value is restored through `onInput`. */
  onCancel?: () => void;
  title?: string;
  /** The value "Reset" in the field's menu puts back. */
  reset?: number;
  /** A shorter visible label where the full one (kept for assistive technology) would crowd a row. */
  short?: string;
}

/** A finite number from typed text ("1,5" is 1.5); empty or malformed text is no value. */
export function parseNumber(text: string): number | null {
  const t = text.trim().replace(',', '.');
  if (!t || !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(t)) return null;
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/**
 * Characters a numeric field needs to show any value of its range (signs,
 * decimals and the widest bound): flex layouts may shrink a field, never
 * below this, so a value is never cut off. Bounds are usually round (−24),
 * so values just inside them (−23.99) are measured too: they show every
 * decimal the field allows.
 */
export function fieldChars(show: (v: number) => string, min: number | undefined, max: number | undefined, value: number, digits = 0): number {
  const step = digits > 0 ? 10 ** -digits : 0;
  const samples = [value, min, max].filter((v): v is number => v !== undefined && Number.isFinite(v));
  if (step) {
    if (min !== undefined && Number.isFinite(min)) samples.push(min + step);
    if (max !== undefined && Number.isFinite(max)) samples.push(max - step);
  }
  const widest = Math.max(4, ...samples.map((v) => show(v).length));
  return Math.min(16, widest + 1);
}

/** The menu module gives its own (it is built from this one). */
let fieldMenu: ((x: number, y: number, items: { label: string; run: () => void }[]) => void) | null = null;
export const setFieldMenu = (fn: NonNullable<typeof fieldMenu>): void => { fieldMenu = fn; };

/**
 * Numeric field: typing commits on Enter or blur (Esc restores the value),
 * arrow keys step from the exact current value (Shift ×10), and dragging the
 * label scrubs (Esc or a canceled pointer undoes the scrub; a lost pointer
 * capture keeps it). Empty or malformed text never becomes a value.
 */
export function numberControl(label: string, value: number, opts: NumberOptions): NumberControl {
  const digits = opts.digits ?? 3;
  const show = opts.format ?? ((v: number) => fmt(v, digits));
  const read = opts.parse ?? parseNumber;
  let current = value;
  let mixed = false;
  let scrubbing = false;
  // A phone's number pad has no minus (nor a timecode's colon): fields that take one get the whole keyboard.
  const input = h('input', { type: 'text', inputmode: opts.parse || (opts.min ?? -1) < 0 ? 'text' : 'decimal', value: show(value), 'aria-label': label, spellcheck: 'false', title: opts.title });
  input.style.minWidth = `calc(${fieldChars(show, opts.min, opts.max, value, opts.format ? 0 : digits)}ch + 14px)`;
  const clamp = (v: number) => {
    const r = Math.min(opts.max ?? Infinity, Math.max(opts.min ?? -Infinity, v));
    return opts.integer ? Math.round(r) : r;
  };
  const restore = () => { input.value = mixed ? '' : show(current); };
  const commit = () => {
    // The shown text of the current value is not a new value: committing it would round the value to the display.
    if (!mixed && input.value === show(current)) return;
    const v = read(input.value);
    if (v === null) { restore(); return; }
    const c = clamp(v);
    if (mixed || c !== current) { mixed = false; input.placeholder = ''; current = c; opts.onInput(c, true); }
    restore();
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { commit(); input.blur(); }
    else if (e.key === 'Escape') { restore(); input.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      // Step from the exact value unless the user typed a new one.
      const typed = input.value === show(current) ? current : read(input.value);
      const base = typed ?? current;
      const v = clamp(base + (e.key === 'ArrowUp' ? 1 : -1) * opts.step * (e.shiftKey ? 10 : 1));
      if (!Number.isFinite(v)) return;
      mixed = false;
      input.placeholder = '';
      current = v;
      input.value = show(v);
      opts.onInput(v, true);
    }
  });
  input.addEventListener('change', commit);
  input.addEventListener('blur', restore);
  const lab = h('span', { class: 'field-label', title: opts.title ?? 'Drag to adjust' }, opts.short ?? label);
  lab.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || input.disabled) return;
    e.preventDefault();
    const startX = e.clientX;
    const start = current;
    lab.setPointerCapture(e.pointerId);
    scrubbing = true;
    let last = start;
    let moved = false;
    const move = (ev: PointerEvent) => {
      const v = clamp(start + (ev.clientX - startX) * opts.step * (ev.shiftKey ? 10 : 1));
      if (v === last && !moved) return;
      moved = true;
      last = v;
      input.value = show(last);
      opts.onInput(last, false);
    };
    const end = (keep: boolean) => {
      lab.removeEventListener('pointermove', move);
      lab.removeEventListener('pointerup', up);
      lab.removeEventListener('pointercancel', cancel);
      lab.removeEventListener('lostpointercapture', up);
      window.removeEventListener('keydown', key, true);
      if (lab.hasPointerCapture(e.pointerId)) lab.releasePointerCapture(e.pointerId);
      scrubbing = false;
      if (!moved) return;
      if (keep) { current = last; opts.onInput(last, true); }
      else if (opts.onCancel) { current = start; restore(); opts.onCancel(); }
      else { current = start; restore(); opts.onInput(start, true); }
    };
    const up = () => end(true);
    const cancel = () => end(false);
    const key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); end(false); } };
    lab.addEventListener('pointermove', move);
    lab.addEventListener('pointerup', up);
    lab.addEventListener('pointercancel', cancel);
    lab.addEventListener('lostpointercapture', up);
    window.addEventListener('keydown', key, true);
  });
  // Right-click or a long press on the name: what Shift, a double-click and a minus do.
  lab.addEventListener('contextmenu', (e) => {
    if (input.disabled) return;
    e.preventDefault();
    const put = (v: number) => { const c = clamp(v); if (!Number.isFinite(c)) return; mixed = false; input.placeholder = ''; current = c; input.value = show(c); opts.onInput(c, true); };
    fieldMenu?.(e.clientX, e.clientY, [
      ...(opts.reset !== undefined ? [{ label: `Reset to ${show(opts.reset)}`, run: () => put(opts.reset!) }] : []),
      ...((opts.min ?? -1) < 0 && !opts.parse ? [{ label: 'Change Sign', run: () => put(current ? -current : 0) }] : []),
      { label: 'Ten Steps Up', run: () => put(current + opts.step * 10) },
      { label: 'One Step Up', run: () => put(current + opts.step) },
      { label: 'One Step Down', run: () => put(current - opts.step) },
      { label: 'Ten Steps Down', run: () => put(current - opts.step * 10) },
    ]);
  });
  return {
    el: h('label', { class: 'field' }, lab, input, opts.unit ? h('span', { class: 'unit' }, opts.unit) : null),
    input,
    set: (v) => {
      current = v;
      mixed = false;
      input.placeholder = '';
      if (!scrubbing && document.activeElement !== input) input.value = show(v);
    },
    setMixed: (placeholder = 'mixed') => {
      mixed = true;
      input.placeholder = placeholder;
      if (!scrubbing && document.activeElement !== input) input.value = '';
    },
    setDisabled: (d) => { input.disabled = d; lab.classList.toggle('disabled', d); },
  };
}

/** Decibels at and below this read as silence ("-inf"). */
export const FLOOR_DB = -96;
export const toDb = (v: number): number => (v <= 0 ? FLOOR_DB : Math.max(FLOOR_DB, 20 * Math.log10(v)));
export const fromDb = (db: number): number => (db <= FLOOR_DB ? 0 : 10 ** (db / 20));

/**
 * A gain field shown and typed in decibels ("-inf" for silence) for a linear
 * value up to `max`; `set` and `onInput` use the linear value.
 */
export function dbField(label: string, linear: number, max: number, onInput: (v: number, final: boolean) => void, onCancel?: () => void, title?: string): NumberControl {
  const c = numberControl(label, toDb(linear), {
    step: 0.5, min: FLOOR_DB, max: toDb(max), digits: 1, unit: 'dB', title,
    format: (db) => (db <= FLOOR_DB ? '-inf' : fmt(db, 1)),
    parse: (t) => (/^\s*-\s*(inf|∞)\s*$/i.test(t) ? FLOOR_DB : parseNumber(t)),
    onInput: (db, final) => onInput(fromDb(db), final),
    onCancel,
  });
  return { ...c, set: (v) => c.set(toDb(v)) };
}

export function numberField(label: string, value: number, opts: NumberOptions): HTMLElement {
  return numberControl(label, value, opts).el;
}

export function fmt(v: number, digits = 3): string {
  return String(Number(v.toFixed(digits)));
}

export function checkbox(label: string, checked: boolean, onChange: (v: boolean) => void, title?: string): HTMLElement {
  return checkControl(label, checked, onChange, title).el;
}

/** Checkbox whose state can be updated in place. */
export function checkControl(label: string, checked: boolean, onChange: (v: boolean) => void, title?: string): { el: HTMLElement; set(v: boolean): void } {
  const input = h('input', { type: 'checkbox', checked, onchange: () => onChange(input.checked) });
  return { el: h('label', { class: 'check', title }, input, h('span', {}, label)), set: (v) => { input.checked = v; } };
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function formatSeconds(s: number): string {
  const m = Math.floor(s / 60);
  const sec = s - m * 60;
  return m ? `${m}:${sec.toFixed(1).padStart(4, '0')}` : `${sec.toFixed(2)} s`;
}
