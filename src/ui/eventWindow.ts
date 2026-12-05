/**
 * Event FX window for the selected video event: generated text settings,
 * Pan/Crop (see `panCropEditor.ts`) and the ordered effect chain. Every
 * control edits the authoritative event in the project.
 *
 * The window is resizable and maximizable. Its contents are rebuilt only when
 * their structure changes (another event, tab or effect list) and never while
 * an edit is in progress, so a drag or scrub keeps working on the elements it
 * started on; values are refreshed in place.
 */

import type { App } from '../app.ts';
import type { Id, Project, TextStyle, VideoEvent } from '../core/model.ts';
import { findEvent } from '../core/model.ts';
import { updateEvent } from '../core/edit.ts';
import { EFFECT_INFO, createEffect, defaultParams, type Effect, type EffectKind } from '../core/effects.ts';
import { availableFonts } from '../render/text.ts';
import { checkbox, h, icon, iconButton, numberField } from './dom.ts';
import { FloatingWindow } from './floatingWindow.ts';
import { showMenu } from './menu.ts';
import { PanCropEditor } from './panCropEditor.ts';

type Tab = 'text' | 'pancrop' | string;

export class EventWindow {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private chain: HTMLElement;
  private titleText: HTMLElement;
  private maxButton: HTMLButtonElement;
  private win: FloatingWindow;
  private tab: Tab = 'pancrop';
  private eventId: Id | null = null;
  /** What the chain and body were built for. */
  private structure = '';
  /** Event content the text or effect panel shows. */
  private content = '';
  private editor: PanCropEditor | null = null;
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
    this.titleText = h('span', { class: 'window-name' }, 'Event FX');
    this.maxButton = iconButton('maximize', 'Maximize', () => this.win.toggleMaximize());
    const title = h('header', { class: 'window-title' }, icon('fx'), this.titleText, h('span', { class: 'spacer' }), this.maxButton, iconButton('close', 'Close', () => this.close()));
    this.chain = h('div', { class: 'fx-chain', role: 'tablist' });
    this.body = h('div', { class: 'window-body' });
    this.el = h('section', { class: 'floating-window event-window', role: 'dialog', 'aria-label': 'Event FX', hidden: true }, title, this.chain, this.body);
    this.win = new FloatingWindow(this.el, title, 'eventWindow', [560, 420], () => {
      const width = Math.min(1000, window.innerWidth - 32);
      const height = Math.min(720, window.innerHeight - 56);
      return { left: Math.max(16, window.innerWidth - width - 16), top: 44, width, height };
    });
    this.win.onChange = () => {
      const label = this.win.maximized ? 'Restore' : 'Maximize';
      this.maxButton.replaceChildren(icon(this.win.maximized ? 'restore' : 'maximize'));
      this.maxButton.title = label;
      this.maxButton.setAttribute('aria-label', label);
    };
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key !== 'Escape') return;
      // Esc first cancels a drag in progress, then closes.
      if (this.editor?.cancelGesture()) return;
      this.close();
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(id: Id, tab?: Tab): void {
    if (this.editor?.busy) return;
    this.eventId = id;
    const ref = findEvent(this.app.project, id);
    if (ref?.event.type === 'video') this.tab = tab ?? (ref.event.source.kind === 'text' ? 'text' : 'pancrop');
    this.el.hidden = false;
    this.win.apply();
    this.structure = '';
    this.render();
  }

  close(): void {
    this.editor?.destroy();
    this.editor = null;
    this.structure = '';
    this.el.hidden = true;
  }

  /** The edited event: the selected video event, but never switching during a drag. */
  private event(): VideoEvent | null {
    if (!this.editor?.busy) {
      const focus = this.app.focusEvent();
      if (focus) this.eventId = focus.event.id;
    }
    const ref = this.eventId ? findEvent(this.app.project, this.eventId) : null;
    return ref?.event.type === 'video' ? ref.event : null;
  }

  render(): void {
    if (this.el.hidden) return;
    const e = this.event();
    const idle = !this.app.history.inTransaction && !this.editor?.busy;
    if (!e) {
      if (!idle || this.structure === 'none') return;
      this.structure = 'none';
      this.editor?.destroy();
      this.editor = null;
      this.titleText.textContent = 'Event FX';
      this.chain.replaceChildren();
      this.body.className = 'window-body';
      this.body.replaceChildren(h('p', { class: 'hint' }, 'Select a video event to edit its Pan/Crop and effects.'));
      return;
    }
    if (this.tab !== 'text' && this.tab !== 'pancrop' && !e.effects.some((fx) => fx.id === this.tab)) this.tab = 'pancrop';
    if (this.tab === 'text' && e.source.kind !== 'text') this.tab = 'pancrop';
    const structure = `${e.id}|${this.tab}|${e.source.kind}|${e.effects.map((fx) => `${fx.id}:${fx.bypass ? 1 : 0}`).join()}`;
    if (structure !== this.structure && idle) {
      this.structure = structure;
      const asset = e.source.kind === 'media' ? this.app.project.assets[e.source.assetId] : null;
      this.titleText.textContent = `Event FX: ${e.source.kind === 'text' ? 'Text' : asset?.name ?? ''}`;
      this.renderChain(e);
      if (this.tab === 'pancrop') {
        if (this.editor?.eventId !== e.id) {
          this.editor?.destroy();
          this.editor = new PanCropEditor(this.app, e.id);
        }
        this.body.className = 'window-body pancrop-body';
        this.body.replaceChildren(this.editor.el);
      } else {
        this.editor?.destroy();
        this.editor = null;
        this.body.className = 'window-body';
        this.content = '';
      }
    }
    if (this.tab === 'pancrop') { this.editor?.update(); return; }
    // Text and effect panels are small: rebuilt when their values change, unless an edit or typing is in progress.
    const content = JSON.stringify(this.tab === 'text' ? [e.source, e.opacity] : e.effects.find((fx) => fx.id === this.tab));
    const active = document.activeElement as HTMLElement | null;
    const typing = !!active && this.body.contains(active) && (active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || (active instanceof HTMLInputElement && active.type !== 'range' && active.type !== 'checkbox'));
    if (content === this.content || !idle || typing) return;
    this.content = content;
    this.body.replaceChildren(this.tab === 'text' ? this.textPanel(e) : this.effectPanel(e, e.effects.find((fx) => fx.id === this.tab)!));
  }

  // Editing helpers

  private commit(label: string, fn: (e: VideoEvent) => VideoEvent): void {
    const id = this.eventId;
    if (id) this.app.edit(label, (p) => updateEvent<VideoEvent>(p, id, fn));
  }

  private base: { project: Project; id: Id } | null = null;

  /** Live edit for drags, scrubs and typing: recomputed from the event as it was when the edit began. */
  private live(label: string, fn: (e: VideoEvent) => VideoEvent, final: boolean): void {
    if (!this.base) {
      if (!this.eventId || this.app.history.inTransaction) return;
      this.base = { project: this.app.project, id: this.eventId };
      this.app.begin();
    }
    this.app.update(updateEvent<VideoEvent>(this.base.project, this.base.id, fn));
    if (final) { this.base = null; this.app.end(label); }
  }

  private renderChain(e: VideoEvent): void {
    const tabBtn = (id: Tab, label: string, bypass = false) => {
      const b = h('button', { class: `chain-item${this.tab === id ? ' on' : ''}${bypass ? ' bypassed' : ''}`, role: 'tab', type: 'button', 'aria-selected': String(this.tab === id) }, label);
      b.addEventListener('click', () => { if (this.editor?.busy) return; this.tab = id; this.structure = ''; this.render(); });
      return b;
    };
    const add = h('button', { class: 'chain-add', type: 'button', title: 'Add effect' }, icon('plus', 14), 'Add');
    add.addEventListener('click', () => {
      const r = add.getBoundingClientRect();
      showMenu(r.left, r.bottom + 2, (Object.keys(EFFECT_INFO) as EffectKind[]).map((k) => ({ label: EFFECT_INFO[k].name, run: () => {
        const fx = createEffect(k);
        this.commit(`Add ${EFFECT_INFO[k].name}`, (ev) => ({ ...ev, effects: [...ev.effects, fx] }));
        this.tab = fx.id;
        this.structure = '';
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
