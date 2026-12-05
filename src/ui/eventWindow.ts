/**
 * Event FX window for the selected video event: generated text settings,
 * Pan/Crop (box editor, numeric fields, keyframes) and the ordered effect
 * chain. Every control edits the authoritative event in the project.
 */

import type { App } from '../app.ts';
import type { Id, PanCrop, Project, TextStyle, VideoEvent } from '../core/model.ts';
import { animTime, eventEnd, findEvent, sourceSize } from '../core/model.ts';
import { updateEvent } from '../core/edit.ts';
import { EFFECT_INFO, createEffect, defaultParams, type Effect, type EffectKind } from '../core/effects.ts';
import { addKey, defaultPanCrop, evalPan, keyIndexAt, moveKey, removeKey, setKeyInterp, setPanAt, type PanState } from '../core/pancrop.ts';
import { formatTimecode, snapToFrame } from '../core/time.ts';
import { availableFonts } from '../render/text.ts';
import { checkbox, h, icon, iconButton, makeDraggable, numberField } from './dom.ts';
import { showMenu } from './menu.ts';

type Tab = 'text' | 'pancrop' | string;

export class EventWindow {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private chain: HTMLElement;
  private titleText: HTMLElement;
  private tab: Tab = 'pancrop';
  private eventId: Id | null = null;
  private signature = '';
  private readonly app: App;
  private boxCanvas: HTMLCanvasElement | null = null;

  constructor(app: App) {
    this.app = app;
    this.titleText = h('span', {}, 'Event FX');
    const title = h('header', { class: 'window-title' }, icon('fx'), this.titleText, h('span', { class: 'spacer' }), iconButton('close', 'Close', () => this.close()));
    this.chain = h('div', { class: 'fx-chain', role: 'tablist' });
    this.body = h('div', { class: 'window-body' });
    this.el = h('section', { class: 'floating-window event-window', role: 'dialog', 'aria-label': 'Event FX', hidden: true }, title, this.chain, this.body);
    makeDraggable(this.el, title);
    this.el.addEventListener('keydown', (e) => { if (e.key === 'Escape') this.close(); e.stopPropagation(); });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(id: Id, tab?: Tab): void {
    this.eventId = id;
    const ref = findEvent(this.app.project, id);
    if (ref?.event.type === 'video') this.tab = tab ?? (ref.event.source.kind === 'text' ? 'text' : 'pancrop');
    this.el.hidden = false;
    if (!this.el.style.left) { this.el.style.left = `${Math.max(8, window.innerWidth - 560)}px`; this.el.style.top = '64px'; }
    this.signature = '';
    this.render();
  }

  close(): void {
    this.el.hidden = true;
  }

  private event(): VideoEvent | null {
    const focus = this.app.focusEvent();
    if (focus) this.eventId = focus.event.id;
    const ref = this.eventId ? findEvent(this.app.project, this.eventId) : null;
    return ref?.event.type === 'video' ? ref.event : null;
  }

  render(): void {
    if (this.el.hidden) return;
    const e = this.event();
    const active = document.activeElement;
    const typing = !!active && this.el.contains(active) && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');
    const keyed = e && e.panCrop.keys.length > 1 ? `@${this.app.time}` : '';
    const sig = e ? `${e.id}|${this.tab}|${keyed}|${JSON.stringify(e)}|${this.app.prefs.lockAspect}` : 'none';
    if (this.app.history.inTransaction && this.el.contains(active)) { this.drawBox(); return; }
    if (sig === this.signature || typing) { this.drawBox(); return; }
    this.signature = sig;
    if (!e) {
      this.titleText.textContent = 'Event FX';
      this.chain.replaceChildren();
      this.body.replaceChildren(h('p', { class: 'hint' }, 'Select a video event to edit its Pan/Crop and effects.'));
      return;
    }
    const asset = e.source.kind === 'media' ? this.app.project.assets[e.source.assetId] : null;
    this.titleText.textContent = `Event FX: ${e.source.kind === 'text' ? 'Text' : asset?.name ?? ''}`;
    if (this.tab !== 'text' && this.tab !== 'pancrop' && !e.effects.some((fx) => fx.id === this.tab)) this.tab = 'pancrop';
    if (this.tab === 'text' && e.source.kind !== 'text') this.tab = 'pancrop';
    this.renderChain(e);
    this.body.replaceChildren(this.tab === 'text' ? this.textPanel(e) : this.tab === 'pancrop' ? this.panPanel(e) : this.effectPanel(e, e.effects.find((fx) => fx.id === this.tab)!));
    this.drawBox();
  }

  // Editing helpers

  private commit(label: string, fn: (e: VideoEvent) => VideoEvent): void {
    const id = this.eventId;
    if (id) this.app.edit(label, (p) => updateEvent<VideoEvent>(p, id, fn));
  }

  private base: Project | null = null;

  /** Live edit for drags and scrubs: recomputed from the state at the start. */
  private live(label: string, fn: (e: VideoEvent) => VideoEvent, final: boolean): void {
    const id = this.eventId;
    if (!id) return;
    if (!this.base) { this.base = this.app.project; this.app.begin(); }
    this.app.update(updateEvent<VideoEvent>(this.base, id, fn));
    if (final) { this.base = null; this.app.end(label); }
  }

  private renderChain(e: VideoEvent): void {
    const tabBtn = (id: Tab, label: string, bypass = false) => {
      const b = h('button', { class: `chain-item${this.tab === id ? ' on' : ''}${bypass ? ' bypassed' : ''}`, role: 'tab', type: 'button', 'aria-selected': String(this.tab === id) }, label);
      b.addEventListener('click', () => { this.tab = id; this.signature = ''; this.render(); });
      return b;
    };
    const add = h('button', { class: 'chain-add', type: 'button', title: 'Add effect' }, icon('plus', 14), 'Add');
    add.addEventListener('click', () => {
      const r = add.getBoundingClientRect();
      showMenu(r.left, r.bottom + 2, (Object.keys(EFFECT_INFO) as EffectKind[]).map((k) => ({ label: EFFECT_INFO[k].name, run: () => {
        const fx = createEffect(k);
        this.commit(`Add ${EFFECT_INFO[k].name}`, (ev) => ({ ...ev, effects: [...ev.effects, fx] }));
        this.tab = fx.id;
        this.signature = '';
        this.render();
      } })), add);
    });
    this.chain.replaceChildren(
      ...(e.source.kind === 'text' ? [tabBtn('text', 'Generated Text')] : []),
      tabBtn('pancrop', 'Pan/Crop'),
      ...e.effects.map((fx) => tabBtn(fx.id, EFFECT_INFO[fx.kind].name, fx.bypass)),
      add,
    );
  }

  // Generated text

  private textPanel(e: VideoEvent): HTMLElement {
    const s = e.source as { kind: 'text' } & TextStyle;
    const set = (label: string, patch: Partial<TextStyle>) => this.commit(label, (ev) => ({ ...ev, source: { ...(ev.source as typeof s), ...patch } }));
    const text = h('textarea', { class: 'text-input', rows: '3', spellcheck: 'false', 'aria-label': 'Text' });
    text.value = s.text;
    text.addEventListener('input', () => this.live('Edit text', (ev) => ({ ...ev, source: { ...(ev.source as typeof s), text: text.value } }), false));
    text.addEventListener('blur', () => { if (this.base) { this.base = null; this.app.end('Edit text'); } });
    const fonts = availableFonts();
    const font = h('select', { 'aria-label': 'Font' }, ...(fonts.includes(s.font) ? fonts : [s.font, ...fonts]).map((f) => h('option', { value: f, selected: f === s.font, style: `font-family:${f}` }, f)));
    font.addEventListener('change', () => set('Font', { font: font.value }));
    const color = h('input', { type: 'color', value: s.color, 'aria-label': 'Text color' });
    color.addEventListener('change', () => set('Text color', { color: color.value }));
    const align = h('select', { 'aria-label': 'Alignment' }, ...(['left', 'center', 'right'] as const).map((a) => h('option', { value: a, selected: a === s.align }, a[0].toUpperCase() + a.slice(1))));
    align.addEventListener('change', () => set('Text alignment', { align: align.value as TextStyle['align'] }));
    return h('div', { class: 'panel-grid' },
      h('div', { class: 'span2' }, text),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Font'), font),
      numberField('Size', s.size, { step: 1, min: 1, max: 2000, digits: 0, unit: 'px', onInput: (v, final) => this.live('Text size', (ev) => ({ ...ev, source: { ...(ev.source as typeof s), size: v } }), final) }),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), color),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Align'), align),
      checkbox('Bold', s.bold, (v) => set('Bold', { bold: v })),
      checkbox('Italic', s.italic, (v) => set('Italic', { italic: v })),
      this.opacityField(e),
      h('p', { class: 'hint span2' }, 'Position, scale and rotate text in the preview or with Pan/Crop.'),
    );
  }

  private opacityField(e: VideoEvent): HTMLElement {
    return numberField('Opacity', e.opacity * 100, { step: 1, min: 0, max: 100, digits: 1, unit: '%', onInput: (v, final) => this.live('Event opacity', (ev) => ({ ...ev, opacity: v / 100 }), final) });
  }

  // Pan/Crop

  private panState(e: VideoEvent): { at: number; state: PanState } {
    const at = animTime(e, Math.min(eventEnd(e) - 1, Math.max(e.start, this.app.time)));
    return { at, state: evalPan(e.panCrop, at) };
  }

  private panPanel(e: VideoEvent): HTMLElement {
    const { at, state } = this.panState(e);
    const lock = this.app.prefs.lockAspect;
    const write = (label: string, patch: Partial<PanState>, final: boolean) =>
      this.live(label, (ev) => ({ ...ev, panCrop: setPanAt(ev.panCrop, at, { ...state, ...patch }) }), final);
    const sizeField = (axis: 'w' | 'h') => numberField(axis === 'w' ? 'Width' : 'Height', state[axis], {
      step: 1, min: 1, digits: 1, unit: 'px',
      onInput: (v, final) => {
        const ratio = state.w / state.h;
        write('Pan/Crop size', lock ? (axis === 'w' ? { w: v, h: v / ratio } : { h: v, w: v * ratio }) : { [axis]: v }, final);
      },
    });
    const cropField = (i: number, label: string) => numberField(label, state.crop[i] * 100, {
      step: 0.1, min: 0, max: 100, digits: 2, unit: '%',
      onInput: (v, final) => { const crop = [...state.crop] as PanState['crop']; crop[i] = v / 100; write('Crop', { crop }, final); },
    });
    this.boxCanvas = h('canvas', { class: 'box-editor', width: '320', height: '180', 'aria-label': 'Pan/Crop box: drag to move, drag corners to resize, drag outside to rotate' });
    this.attachBoxEditor(this.boxCanvas);
    const src = sourceSize(this.app.project, e);
    return h('div', { class: 'pancrop' },
      h('div', { class: 'pancrop-top' },
        this.boxCanvas,
        h('div', { class: 'panel-grid' },
          numberField('X', state.x, { step: 1, digits: 1, unit: 'px', onInput: (v, f) => write('Pan/Crop position', { x: v }, f) }),
          numberField('Y', state.y, { step: 1, digits: 1, unit: 'px', onInput: (v, f) => write('Pan/Crop position', { y: v }, f) }),
          sizeField('w'),
          sizeField('h'),
          numberField('Rotation', state.rotation, { step: 0.5, digits: 2, unit: '°', onInput: (v, f) => write('Pan/Crop rotation', { rotation: v }, f) }),
          this.opacityField(e),
          checkbox('Flip horizontal', state.flipH, (v) => write('Flip horizontal', { flipH: v }, true)),
          checkbox('Flip vertical', state.flipV, (v) => write('Flip vertical', { flipV: v }, true)),
          checkbox('Maintain aspect ratio', e.panCrop.keepAspect, (v) => this.commit('Maintain aspect ratio', (ev) => ({ ...ev, panCrop: { ...ev.panCrop, keepAspect: v } })), 'Fit the box inside the frame (letterboxed) instead of stretching it'),
          checkbox('Lock box aspect', lock, (v) => this.app.setPref('lockAspect', v), 'Width and height change together'),
        ),
      ),
      h('div', { class: 'panel-grid four' }, cropField(0, 'Crop L'), cropField(1, 'Crop T'), cropField(2, 'Crop R'), cropField(3, 'Crop B')),
      h('div', { class: 'button-row' },
        h('button', { type: 'button', onclick: () => write('Reset Pan/Crop', defaultPanCrop(src, [this.app.project.settings.width, this.app.project.settings.height]).keys[0], true) }, icon('reset', 14), 'Reset'),
        h('button', { type: 'button', title: 'Reset and remove all keyframes', onclick: () => this.commit('Clear Pan/Crop animation', (ev) => ({ ...ev, panCrop: defaultPanCrop(src, [this.app.project.settings.width, this.app.project.settings.height]) })) }, 'Reset all'),
        h('span', { class: 'spacer' }),
        h('span', { class: 'hint' }, `Source ${src[0]}×${src[1]}`),
      ),
      this.keyStrip(e, at),
    );
  }

  /** The traditional Pan/Crop view: the box over the source, in source pixels. */
  private boxView(e: VideoEvent) {
    const c = this.boxCanvas!;
    const src = sourceSize(this.app.project, e);
    const { state } = this.panState(e);
    // Fit the source plus margin for boxes larger than it.
    const ext = Math.max(state.w / src[0], state.h / src[1], 1) * 1.15;
    const k = Math.min(c.width / (src[0] * ext), c.height / (src[1] * ext));
    const ox = c.width / 2 - (src[0] / 2) * k;
    const oy = c.height / 2 - (src[1] / 2) * k;
    const toC = (x: number, y: number): [number, number] => [ox + x * k, oy + y * k];
    const rad = (state.rotation * Math.PI) / 180;
    const corners = ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sy]) => {
      const dx = (sx * state.w) / 2;
      const dy = (sy * state.h) / 2;
      return toC(state.x + dx * Math.cos(rad) - dy * Math.sin(rad), state.y + dx * Math.sin(rad) + dy * Math.cos(rad));
    });
    return { src, state, k, ox, oy, toC, corners, center: toC(state.x, state.y) };
  }

  private thumb: { id: string; bmp: ImageBitmap | null } | null = null;

  private drawBox(): void {
    const c = this.boxCanvas;
    const e = this.event();
    if (!c || !e || !c.isConnected) return;
    const g = c.getContext('2d')!;
    const v = this.boxView(e);
    g.fillStyle = '#131517';
    g.fillRect(0, 0, c.width, c.height);
    const [sx, sy] = v.toC(0, 0);
    const sw = v.src[0] * v.k;
    const sh = v.src[1] * v.k;
    if (e.source.kind === 'media') {
      const id = e.source.assetId;
      if (this.thumb?.id !== id) {
        this.thumb = { id, bmp: null };
        void this.app.library.thumbnail(id).then((b) => { if (this.thumb?.id === id) { this.thumb.bmp = b; this.drawBox(); } });
      }
      if (this.thumb.bmp) g.drawImage(this.thumb.bmp, sx, sy, sw, sh);
    }
    g.strokeStyle = '#383d44';
    g.strokeRect(sx + 0.5, sy + 0.5, sw, sh);
    g.strokeStyle = '#769ddc';
    g.lineWidth = 1.5;
    g.beginPath();
    v.corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
    // "F" marks the box's top-left like a frame label, showing flips and rotation.
    g.fillStyle = '#769ddc';
    g.font = 'bold 12px system-ui, sans-serif';
    g.save();
    g.translate(...v.corners[0]);
    g.rotate((v.state.rotation * Math.PI) / 180);
    g.fillText('F', 4, 13);
    g.restore();
    g.fillStyle = '#e5e7ea';
    for (const [x, y] of v.corners) g.fillRect(x - 3, y - 3, 6, 6);
    g.lineWidth = 1;
  }

  private attachBoxEditor(c: HTMLCanvasElement): void {
    let drag: { mode: 'move' | 'size' | 'rotate'; x0: number; y0: number; state: PanState; at: number; center: [number, number] } | null = null;
    const pos = (e: PointerEvent): [number, number] => {
      const r = c.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * c.width, ((e.clientY - r.top) / r.height) * c.height];
    };
    c.addEventListener('pointerdown', (e) => {
      const ev = this.event();
      if (!ev) return;
      const v = this.boxView(ev);
      const [x, y] = pos(e);
      const nearCorner = v.corners.some(([cx, cy]) => Math.hypot(cx - x, cy - y) < 8);
      const inside = ((): boolean => {
        let inn = false;
        const q = v.corners;
        for (let i = 0, j = 3; i < 4; j = i++) if ((q[i][1] > y) !== (q[j][1] > y) && x < ((q[j][0] - q[i][0]) * (y - q[i][1])) / (q[j][1] - q[i][1]) + q[i][0]) inn = !inn;
        return inn;
      })();
      const { at, state } = this.panState(ev);
      drag = { mode: nearCorner ? 'size' : inside ? 'move' : 'rotate', x0: x, y0: y, state, at, center: v.center };
      c.setPointerCapture(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      const ev = this.event();
      if (!drag || !ev) return;
      const v = this.boxView(ev);
      const [x, y] = pos(e);
      const s = drag.state;
      let next: PanState = s;
      if (drag.mode === 'move') next = { ...s, x: s.x + (x - drag.x0) / v.k, y: s.y + (y - drag.y0) / v.k };
      else if (drag.mode === 'size') {
        const [cx, cy] = drag.center;
        const rad = (-s.rotation * Math.PI) / 180;
        const lx = Math.abs((x - cx) * Math.cos(rad) - (y - cy) * Math.sin(rad)) / v.k;
        const ly = Math.abs((x - cx) * Math.sin(rad) + (y - cy) * Math.cos(rad)) / v.k;
        if (this.app.prefs.lockAspect) {
          const f = Math.max(lx / (s.w / 2), ly / (s.h / 2), 0.01);
          next = { ...s, w: s.w * f, h: s.h * f };
        } else next = { ...s, w: Math.max(1, lx * 2), h: Math.max(1, ly * 2) };
      } else {
        const [cx, cy] = drag.center;
        let r = s.rotation + ((Math.atan2(y - cy, x - cx) - Math.atan2(drag.y0 - cy, drag.x0 - cx)) * 180) / Math.PI;
        if (e.shiftKey) r = Math.round(r / 15) * 15;
        next = { ...s, rotation: r };
      }
      const at = drag.at;
      this.live('Pan/Crop', (x2) => ({ ...x2, panCrop: setPanAt(x2.panCrop, at, next) }), false);
    });
    const up = () => {
      if (!drag) return;
      drag = null;
      if (this.base) { this.base = null; this.app.end('Pan/Crop'); }
    };
    c.addEventListener('pointerup', up);
    c.addEventListener('pointercancel', up);
  }

  private keyStrip(e: VideoEvent, at: number): HTMLElement {
    const app = this.app;
    const strip = h('div', { class: 'key-strip', title: 'Click to move the cursor; drag a keyframe to retime it' });
    const toX = (time: number) => ((time - e.offset) / e.length) * 100;
    const pc: PanCrop = e.panCrop;
    const animated = pc.keys.length > 1;
    for (const k of pc.keys) {
      const x = toX(k.time);
      if (x < 0 || x > 100) continue;
      const d = h('span', { class: `key${k.time === at ? ' current' : ''}${k.interp === 'hold' ? ' hold' : ''}`, style: `left:${x}%`, title: `${formatTimecode(e.start + k.time - e.offset, app.project.settings.rate)} ${k.interp}` });
      d.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        if (!animated) return;
        d.setPointerCapture(ev.pointerId);
        const r = strip.getBoundingClientRect();
        const from = k.time;
        let to = from;
        const move = (m: PointerEvent) => {
          const local = Math.min(1, Math.max(0, (m.clientX - r.left) / r.width)) * e.length;
          to = e.offset + snapToFrame(local, app.project.settings.rate);
          this.live('Move keyframe', (x2) => ({ ...x2, panCrop: moveKey(x2.panCrop, from, to) }), false);
        };
        const upKey = () => {
          d.removeEventListener('pointermove', move);
          d.removeEventListener('pointerup', upKey);
          if (this.base) { this.base = null; app.end('Move keyframe'); }
          app.seek(e.start + to - e.offset);
        };
        d.addEventListener('pointermove', move);
        d.addEventListener('pointerup', upKey);
      });
      strip.append(d);
    }
    const cursor = h('span', { class: 'key-cursor', style: `left:${toX(at)}%` });
    strip.append(cursor);
    strip.addEventListener('pointerdown', (ev) => {
      const r = strip.getBoundingClientRect();
      const local = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * e.length;
      app.seek(e.start + snapToFrame(local, app.project.settings.rate));
    });
    const idx = keyIndexAt(pc, at);
    const before = [...pc.keys].reverse().find((k) => k.time <= at) ?? pc.keys[0];
    const interp = h('select', { 'aria-label': 'Interpolation from this keyframe', disabled: !animated }, h('option', { value: 'linear', selected: before.interp === 'linear' }, 'Linear'), h('option', { value: 'hold', selected: before.interp === 'hold' }, 'Hold'));
    interp.addEventListener('change', () => this.commit('Keyframe interpolation', (x2) => ({ ...x2, panCrop: setKeyInterp(x2.panCrop, before.time, interp.value as 'linear' | 'hold') })));
    const jump = (dir: 1 | -1) => {
      const times = pc.keys.map((k) => k.time).filter((t) => (dir > 0 ? t > at : t < at));
      const t = dir > 0 ? Math.min(...times) : Math.max(...times);
      if (Number.isFinite(t)) app.seek(e.start + t - e.offset);
    };
    return h('div', { class: 'keyframes' },
      h('div', { class: 'key-tools' },
        h('span', { class: 'section-label' }, 'Keyframes'),
        iconButton('prev', 'Previous keyframe', () => jump(-1)),
        h('button', { type: 'button', title: 'Add a keyframe at the cursor (starts animation)', onclick: () => this.commit('Add keyframe', (x2) => ({ ...x2, panCrop: addKey(x2.panCrop, at) })) }, icon('key', 12), 'Add'),
        h('button', { type: 'button', title: 'Delete the keyframe at the cursor', disabled: idx < 0 || !animated, onclick: () => this.commit('Delete keyframe', (x2) => ({ ...x2, panCrop: removeKey(x2.panCrop, at) })) }, 'Delete'),
        iconButton('next', 'Next keyframe', () => jump(1)),
        h('span', { class: 'spacer' }),
        interp,
      ),
      strip,
      animated ? null : h('p', { class: 'hint' }, 'Static: edits apply to the whole event. Add a keyframe to animate.'),
    );
  }

  // Effects

  private effectPanel(e: VideoEvent, fx: Effect): HTMLElement {
    const info = EFFECT_INFO[fx.kind];
    const index = e.effects.indexOf(fx);
    const setFx = (label: string, next: (f: Effect) => Effect, final = true) =>
      this.live(label, (ev) => ({ ...ev, effects: ev.effects.map((f) => (f.id === fx.id ? next(f) : f)) }), final);
    const params = fx.params as unknown as Record<string, number>;
    const rows = info.params.map((spec) => {
      const slider = h('input', { type: 'range', min: String(spec.min), max: String(spec.max), step: String(spec.step), value: String(params[spec.key]), 'aria-label': spec.label });
      const write = (v: number, final: boolean) => setFx(info.name, (f) => ({ ...f, params: { ...f.params, [spec.key]: v } } as Effect), final);
      slider.addEventListener('input', () => write(Number(slider.value), false));
      slider.addEventListener('change', () => write(Number(slider.value), true));
      slider.addEventListener('dblclick', () => write((defaultParams(fx.kind) as unknown as Record<string, number>)[spec.key], true));
      return h('div', { class: 'param-row' },
        numberField(spec.label, params[spec.key], { step: spec.step, min: spec.min, max: spec.max, digits: 3, onInput: write }),
        slider,
      );
    });
    const extra: HTMLElement[] = [];
    if (fx.kind === 'vignette') {
      const [r, g, b, a] = fx.params.color;
      const hex = '#' + [r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
      const color = h('input', { type: 'color', value: hex, 'aria-label': 'Vignette color' });
      color.addEventListener('change', () => {
        const v = color.value;
        const c = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
        setFx('Vignette color', (f) => ({ ...f, params: { ...f.params, color: [c[0], c[1], c[2], (f.params as { color: number[] }).color[3]] } } as Effect));
      });
      extra.push(
        h('div', { class: 'param-row' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), color),
          numberField('Color alpha', a, { step: 0.01, min: 0, max: 1, onInput: (v, final) => setFx('Vignette color', (f) => ({ ...f, params: { ...f.params, color: [...(f.params as { color: number[] }).color.slice(0, 3), v] } } as Effect), final) })),
        checkbox('Invert (cover the middle)', fx.params.invert, (v) => setFx('Vignette invert', (f) => ({ ...f, params: { ...f.params, invert: v } } as Effect))),
      );
    }
    const move = (dir: -1 | 1) => this.commit('Reorder effects', (ev) => {
      const list = ev.effects.slice();
      const j = index + dir;
      if (j < 0 || j >= list.length) return ev;
      [list[index], list[j]] = [list[j], list[index]];
      return { ...ev, effects: list };
    });
    return h('div', { class: 'effect-panel' },
      h('div', { class: 'button-row' },
        checkbox('Bypass', fx.bypass, (v) => setFx(v ? 'Bypass effect' : 'Enable effect', (f) => ({ ...f, bypass: v }))),
        h('span', { class: 'spacer' }),
        iconButton('up', 'Move earlier in the chain', () => move(-1), { disabled: index === 0 }),
        iconButton('down', 'Move later in the chain', () => move(1), { disabled: index === e.effects.length - 1 }),
        h('button', { type: 'button', onclick: () => setFx(`Reset ${info.name}`, (f) => ({ ...f, params: defaultParams(f.kind) } as Effect)) }, icon('reset', 14), 'Reset'),
        h('button', { type: 'button', class: 'danger', onclick: () => { this.commit(`Remove ${info.name}`, (ev) => ({ ...ev, effects: ev.effects.filter((f) => f.id !== fx.id) })); this.tab = 'pancrop'; } }, icon('trash', 14), 'Remove'),
      ),
      ...rows,
      ...extra,
      h('p', { class: 'hint' }, 'Effects apply in chain order, after Pan/Crop. Double-click a slider to reset it.'),
    );
  }
}
