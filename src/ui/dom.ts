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
  grid: 'M2.5 2.5h11v11h-11zM6.2 2.5v11M9.8 2.5v11M2.5 6.2h11M2.5 9.8h11',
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
  const filled = name === 'play' || name === 'pause' || name === 'stop' || name === 'key';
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
  /** Shows a new value unless the user is typing in the field or scrubbing it. */
  set(v: number): void;
}

/**
 * Numeric field: typing commits on Enter/blur, arrow keys step, dragging the
 * label scrubs. `onInput(v, final)` reports each change; `final` marks the end
 * of an edit (Enter, blur, arrow key, or the end of a scrub, including a lost
 * pointer capture), so callers can make each edit one undo step.
 */
export function numberControl(label: string, value: number, opts: { step: number; min?: number; max?: number; digits?: number; onInput: (v: number, final: boolean) => void; unit?: string }): NumberControl {
  const digits = opts.digits ?? 3;
  let current = value;
  let scrubbing = false;
  const input = h('input', { type: 'text', inputmode: 'decimal', value: fmt(value, digits), 'aria-label': label, spellcheck: 'false' });
  const clamp = (v: number) => Math.min(opts.max ?? Infinity, Math.max(opts.min ?? -Infinity, v));
  const commit = () => {
    const v = Number(input.value.replace(',', '.'));
    if (Number.isFinite(v) && fmt(clamp(v), digits) !== fmt(current, digits)) opts.onInput(clamp(v), true);
    else input.value = fmt(current, digits);
  };
  input.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Enter') { commit(); input.blur(); }
    else if (e.key === 'Escape') { input.value = fmt(current, digits); input.blur(); }
    else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const v = clamp(Number(input.value) + (e.key === 'ArrowUp' ? 1 : -1) * opts.step * (e.shiftKey ? 10 : 1));
      input.value = fmt(v, digits);
      opts.onInput(v, true);
    }
  });
  input.addEventListener('change', commit);
  const lab = h('span', { class: 'field-label', title: 'Drag to adjust' }, label);
  lab.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const startX = e.clientX;
    const start = Number(input.value) || 0;
    lab.setPointerCapture(e.pointerId);
    scrubbing = true;
    let last = start;
    const move = (ev: PointerEvent) => {
      last = clamp(start + (ev.clientX - startX) * opts.step * (ev.shiftKey ? 10 : 1));
      input.value = fmt(last, digits);
      opts.onInput(last, false);
    };
    const done = () => {
      lab.removeEventListener('pointermove', move);
      lab.removeEventListener('pointerup', done);
      lab.removeEventListener('pointercancel', done);
      lab.removeEventListener('lostpointercapture', done);
      scrubbing = false;
      opts.onInput(last, true);
    };
    lab.addEventListener('pointermove', move);
    lab.addEventListener('pointerup', done);
    lab.addEventListener('pointercancel', done);
    lab.addEventListener('lostpointercapture', done);
  });
  return {
    el: h('label', { class: 'field' }, lab, input, opts.unit ? h('span', { class: 'unit' }, opts.unit) : null),
    set: (v) => {
      current = v;
      if (!scrubbing && document.activeElement !== input) input.value = fmt(v, digits);
    },
  };
}

export function numberField(label: string, value: number, opts: Parameters<typeof numberControl>[2]): HTMLElement {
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
