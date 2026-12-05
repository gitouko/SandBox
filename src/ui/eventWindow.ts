/**
 * Event FX window for the selected video event: generated text settings,
 * Pan/Crop (see `panCropEditor.ts`) and the ordered effect chain
 * (`effectEditor.ts`). Every control edits the authoritative event in the
 * project.
 *
 * The window is resizable and maximizable. Its contents are rebuilt only when
 * their structure changes (another event, tab or effect list) and never while
 * an edit is in progress, so a drag or scrub keeps working on the elements it
 * started on; values are refreshed in place.
 *
 * Adding an effect here follows the same rule as everywhere else
 * (`App.addEffect`): with several video events selected, including this one,
 * each of them gets its own instance; the window keeps editing this event.
 */

import type { App } from '../app.ts';
import type { Id, Project, TextStyle, VideoEvent } from '../core/model.ts';
import { findEvent } from '../core/model.ts';
import { updateEvent } from '../core/edit.ts';
import { EFFECT_INFO, type EffectKind } from '../core/effects.ts';
import { availableFonts } from '../render/text.ts';
import { checkbox, h, icon, iconButton, numberField } from './dom.ts';
import { EffectEditor } from './effectEditor.ts';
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
  private editor: PanCropEditor | EffectEditor | null = null;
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
      const fx = this.tab === 'pancrop' || this.tab === 'text' ? null : this.tab;
      const keep = this.editor?.eventId === e.id && (fx ? this.editor instanceof EffectEditor && this.editor.fxId === fx : this.tab === 'pancrop' && this.editor instanceof PanCropEditor);
      if (!keep) {
        this.editor?.destroy();
        this.editor = null;
        if (this.tab === 'pancrop') this.editor = new PanCropEditor(this.app, e.id);
        else if (fx) {
          const ed = new EffectEditor(this.app, e.id, fx);
          ed.onRemoved = () => { this.tab = 'pancrop'; this.structure = ''; this.render(); };
          this.editor = ed;
        }
      }
      this.body.className = this.tab === 'pancrop' ? 'window-body pancrop-body' : this.tab === 'text' ? 'window-body' : 'window-body effect-body';
      if (this.editor) this.body.replaceChildren(this.editor.el);
      else this.content = '';
    }
    if (this.editor) { this.editor.update(); return; }
    // The text panel is small: rebuilt when its values change, unless an edit or typing is in progress.
    const content = JSON.stringify([e.source, e.opacity]);
    const active = document.activeElement as HTMLElement | null;
    const typing = !!active && this.body.contains(active) && (active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || (active instanceof HTMLInputElement && active.type !== 'range' && active.type !== 'checkbox'));
    if (content === this.content || !idle || typing) return;
    this.content = content;
    this.body.replaceChildren(this.textPanel(e));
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
        const added = this.eventId ? this.app.addEffect(k, this.eventId) : null;
        if (!added) return;
        this.eventId = added.eventId;
        this.tab = added.fxId;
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
}
