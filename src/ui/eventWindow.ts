/**
 * Event FX window for the selected video event: the generator of generated
 * media, Pan/Crop (`panCropEditor.ts`) and the ordered effect chain
 * (`effectEditor.ts`), with one keyframe view (`keyframes.ts`) for all of
 * them. Every control edits the authoritative event in the project.
 *
 * The chain bar shows the processing order. Its items (Pan/Crop included)
 * can be dragged to reorder them, or moved with Alt+Left and Alt+Right:
 * effects before Pan/Crop process the source picture, effects after it the
 * placed frame. A reorder is one undo step and keeps every instance and its
 * keyframes.
 *
 * The window is resizable and maximizable. Its contents are rebuilt only when
 * their structure changes (another event, tab or chain) and never while an
 * edit is in progress, so a drag or scrub keeps working on the elements it
 * started on; values are refreshed in place.
 *
 * Adding an effect here follows the same rule as everywhere else
 * (`App.addEffect`): with several video events selected, including this one,
 * each of them gets its own instance; the window keeps editing this event.
 */

import type { App } from '../app.ts';
import type { GeneratedSource, Id, MaskKey, MaskPath, Project, TextStyle, VideoEvent } from '../core/model.ts';
import { addMaskKey, evalMask, writeMaskAt } from '../core/mask.ts';
import { findEvent, isText, sourceSize } from '../core/model.ts';
import { PAN_CROP, chainOrder, moveChainItem, removeEffect, updateEvent, withVelocity } from '../core/edit.ts';
import { insertKey } from '../core/anim.ts';
import { VELOCITY_RANGE, velocityAt, type VelocityPoint } from '../core/velocity.ts';
import { EFFECT_INFO } from '../core/effects.ts';
import { GENERATOR_INFO, generatorDefaults } from '../core/generators.ts';
import { addKey, panAt, writePanAt, type PanState } from '../core/pancrop.ts';
import { componentsOf } from '../core/components.ts';
import type { Ticks } from '../core/time.ts';
import { availableFonts } from '../render/text.ts';
import { checkbox, h, icon, iconButton, numberControl, numberField } from './dom.ts';
import { EffectEditor, GeneratorEditor } from './effectEditor.ts';
import { FloatingWindow, paneSplitter } from './floatingWindow.ts';
import { KeyframeView, type KeyTrack, type Row } from './keyframes.ts';
import { showMenu } from './menu.ts';
import { PanCropEditor } from './panCropEditor.ts';
import { paramRows, type ParamAccess } from './params.ts';
import { TEXT_MORE } from '../core/generators027.ts';
import { paramsAt, writeParamsAt, type Params } from '../core/params.ts';

/** 'gen' (the generator), Pan/Crop, or an effect id. */
type Tab = 'gen' | typeof PAN_CROP | string;

type Editor = PanCropEditor | EffectEditor | GeneratorEditor;

export class EventWindow {
  readonly el: HTMLElement;
  private body: HTMLElement;
  private chain: HTMLElement;
  private titleText: HTMLElement;
  private maxButton: HTMLButtonElement;
  private win: FloatingWindow;
  private tab: Tab = PAN_CROP;
  private eventId: Id | null = null;
  /** What the chain and body were built for. */
  private structure = '';
  /** Event content the text panel shows. */
  private content = '';
  /** The time the text panel shows (its values can have keyframes). */
  private panelAt = -1;
  private editor: Editor | null = null;
  private keys: KeyframeView;
  private textPanelEl: HTMLElement | null = null;
  private textMore: GeneratorEditor | null = null;
  private chainDrag: { id: string; pointerId: number; x0: number; started: boolean; to: number; el: HTMLElement } | null = null;
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
    this.titleText = h('span', { class: 'window-name' }, 'Event FX');
    this.maxButton = iconButton('maximize', 'Maximize', () => this.win.toggleMaximize());
    const title = h('header', { class: 'window-title' }, icon('fx'), this.titleText, h('span', { class: 'spacer' }), this.maxButton, iconButton('close', 'Close', () => this.close()));
    this.chain = h('div', { class: 'fx-chain', role: 'tablist', 'aria-label': 'Processing chain: drag to reorder' });
    this.body = h('div', { class: 'window-body' });
    this.keys = new KeyframeView(app, () => this.event(), (label, fn, final) => this.edit(label, fn, final), () => this.cancelEdit());
    this.keys.onCursor = () => this.editor?.update();
    this.el = h('section', { class: 'floating-window event-window', role: 'dialog', 'aria-label': 'Event FX', hidden: true }, title, this.chain, this.body);
    this.el.append(paneSplitter(this.el, this.keys.el, 'eventWindow.keys'), this.keys.el);
    this.win = new FloatingWindow(this.el, title, 'eventWindow', [560, 460], () => {
      const width = Math.min(1040, window.innerWidth - 32);
      const height = Math.min(780, window.innerHeight - 56);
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
      if (this.cancelChainDrag() || this.keys.cancelGesture(false) || this.editor?.cancelGesture()) return;
      this.close();
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  private get busy(): boolean {
    return !!this.editor?.busy || this.keys.busy || !!this.chainDrag?.started;
  }

  open(id: Id, tab?: Tab): void {
    if (this.busy) return;
    this.eventId = id;
    const ref = findEvent(this.app.project, id);
    if (ref?.event.type === 'video') this.tab = tab ?? (ref.event.source.kind === 'generated' ? 'gen' : PAN_CROP);
    this.el.hidden = false;
    this.win.apply();
    this.structure = '';
    this.render();
  }

  close(): void {
    this.cancelChainDrag();
    this.keys.cancelGesture(true);
    this.editor?.destroy();
    this.editor = null;
    this.structure = '';
    this.el.hidden = true;
  }

  /** The edited event: the selected video event, but never switching during a drag. */
  private event(): VideoEvent | null {
    if (!this.busy) {
      const focus = this.app.focusEvent();
      if (focus) this.eventId = focus.event.id;
    }
    const ref = this.eventId ? findEvent(this.app.project, this.eventId) : null;
    return ref?.event.type === 'video' ? ref.event : null;
  }

  render(): void {
    if (this.el.hidden) return;
    const e = this.event();
    const idle = !this.app.history.inTransaction && !this.busy;
    if (!e) {
      if (!idle || this.structure === 'none') return;
      this.structure = 'none';
      this.editor?.destroy();
      this.editor = null;
      this.titleText.textContent = 'Event FX';
      this.chain.replaceChildren();
      this.body.className = 'window-body';
      this.body.replaceChildren(h('p', { class: 'hint' }, 'Select a video event to edit its Pan/Crop, effects and generated media.'));
      this.keys.el.hidden = true;
      return;
    }
    const order = chainOrder(e);
    if (this.tab !== 'gen' && !order.includes(this.tab)) this.tab = PAN_CROP;
    if (this.tab === 'gen' && e.source.kind !== 'generated') this.tab = PAN_CROP;
    const gen = e.source.kind === 'generated' ? e.source.generator : '';
    // The Mask lane's rows follow its paths (0.2.3).
    const maskPaths = [...new Set(e.panCrop.mask?.keys.flatMap((k) => k.paths.map((p) => p.id)) ?? [])].join(',');
    const structure = `${e.id}|${this.tab}|${gen}|${order.join()}|${e.effects.map((fx) => `${fx.kind}:${fx.bypass ? 1 : 0}`).join()}|${e.panCrop.mask ? 'm' : ''}${maskPaths}`;
    if (structure !== this.structure && idle) {
      this.structure = structure;
      const asset = e.source.kind === 'media' ? this.app.project.assets[e.source.assetId] : null;
      this.titleText.textContent = `Event FX: ${e.source.kind === 'generated' ? GENERATOR_INFO[e.source.generator].name : asset?.name ?? ''}`;
      this.renderChain(e);
      const fx = this.tab === PAN_CROP || this.tab === 'gen' ? null : this.tab;
      const keep = this.editor && (this.editor as { eventId: Id }).eventId === e.id && (
        fx ? this.editor instanceof EffectEditor && this.editor.fxId === fx && this.editor.kind === e.effects.find((f) => f.id === fx)?.kind
          : this.tab === PAN_CROP ? this.editor instanceof PanCropEditor
            : this.editor instanceof GeneratorEditor);
      if (!keep) {
        this.editor?.destroy();
        this.editor = null;
        this.textPanelEl = null;
        this.textMore = null;
        if (this.tab === PAN_CROP) this.editor = new PanCropEditor(this.app, e.id, this.keys);
        else if (fx) {
          const ed = new EffectEditor(this.app, this.keys, e.id, fx, (l, f, fin) => this.edit(l, f, fin), () => this.cancelEdit(), (dir) => this.moveItem(fx, dir));
          ed.onRemoved = () => { this.tab = PAN_CROP; this.structure = ''; this.render(); };
          this.editor = ed;
        } else if (this.tab === 'gen' && !isText(e.source)) {
          this.editor = new GeneratorEditor(this.app, this.keys, e.id, (l, f, fin) => this.edit(l, f, fin), () => this.cancelEdit());
        }
      }
      this.body.className = this.tab === PAN_CROP ? 'window-body pancrop-body' : this.tab === 'gen' && isText(e.source) ? 'window-body' : 'window-body effect-body';
      if (this.editor) this.body.replaceChildren(this.editor.el);
      else this.content = '';
      this.keys.el.hidden = false;
      this.keys.setRows(this.rows(e), this.tab === PAN_CROP ? 'pan' : this.tab === 'gen' ? 'gen' : `fx:${this.tab}`);
    }
    this.keys.sync();
    if (this.editor) { this.editor.update(); return; }
    // Its further settings (0.2.7) are controls like any generator's, keyframes included.
    this.textMore ??= new GeneratorEditor(this.app, this.keys, e.id, (l, f, fin) => this.edit(l, f, fin), () => this.cancelEdit(), TEXT_MORE.map((d) => d.id));
    this.textMore.update();
    // The text panel is small: rebuilt when its values change, unless an edit or typing is in progress.
    const at = this.keys.at(e);
    const moves = e.source.kind === 'generated' && !!e.source.anim;
    const content = JSON.stringify([e.source, e.opacity, e.source.kind === 'generated' && moves ? paramsAt(e.source.params, e.source.anim, at) : 0]);
    const active = document.activeElement as HTMLElement | null;
    const typing = !!active && this.body.contains(active) && (active.tagName === 'TEXTAREA' || active.tagName === 'SELECT' || (active instanceof HTMLInputElement && active.type !== 'range' && active.type !== 'checkbox'));
    // At another time the fields show that time's values, whichever has the keyboard: typing goes on there.
    const elsewhere = moves && at !== this.panelAt && !this.app.player.playing;
    if (content === this.content || !idle || (typing && !elsewhere)) return;
    this.content = content;
    this.panelAt = at;
    this.textPanelEl = this.textPanel(e);
    this.body.replaceChildren(this.textPanelEl, this.textMore.el);
  }

  // Editing: one transaction per gesture, recomputed from the event as it was when it began.

  private base: { project: Project; id: Id } | null = null;

  private edit(label: string, fn: (e: VideoEvent) => VideoEvent, final: boolean): void {
    if (!this.base) {
      if (!this.eventId || this.app.history.inTransaction) return;
      this.base = { project: this.app.project, id: this.eventId };
      this.app.begin();
    }
    this.app.update(updateEvent<VideoEvent>(this.base.project, this.base.id, fn));
    if (final) { this.base = null; this.app.end(label); }
  }

  private cancelEdit(): void {
    if (!this.base) return;
    this.base = null;
    this.app.cancel();
  }

  private commit(label: string, fn: (e: VideoEvent) => VideoEvent): void {
    this.edit(label, fn, true);
  }

  // Keyframe rows

  private rows(e: VideoEvent): Row[] {
    const rows: Row[] = [];
    if (e.source.kind === 'generated') {
      const g = e.source.generator;
      const access: ParamAccess = {
        id: 'gen', kind: g, defs: GENERATOR_INFO[g].params, defaults: generatorDefaults(g),
        get: (ev) => (ev.source.kind === 'generated' ? ev.source : null),
        put: (ev, params, anim) => {
          if (ev.source.kind !== 'generated') return ev;
          const { anim: _a, ...rest } = ev.source;
          const source: GeneratedSource = anim && Object.keys(anim).length ? { ...rest, params, anim } : { ...rest, params };
          return { ...ev, source };
        },
      };
      rows.push({ id: 'gen', label: GENERATOR_INFO[g].name, children: paramRows(access) });
    }
    for (const item of chainOrder(e)) {
      if (item === PAN_CROP) { rows.push(this.panRow(), this.maskRow(e)); continue; }
      const fx = e.effects.find((f) => f.id === item)!;
      const info = EFFECT_INFO[fx.kind];
      const access: ParamAccess = {
        id: `fx:${fx.id}`, kind: fx.kind, defs: info.params, defaults: info.defaults,
        get: (ev) => ev.effects.find((f) => f.id === fx.id) ?? null,
        put: (ev, params, anim) => ({ ...ev, effects: ev.effects.map((f) => {
          if (f.id !== fx.id) return f;
          const { anim: _a, ...rest } = f;
          return (anim && Object.keys(anim).length ? { ...rest, params, anim } : { ...rest, params }) as typeof f;
        }) }),
      };
      rows.push({ id: `fx:${fx.id}`, label: `${info.name}${fx.bypass ? ' (bypassed)' : ''}`, children: paramRows(access), open: this.tab === fx.id });
    }
    if (e.source.kind === 'media') rows.push(this.velocityRow());
    return rows;
  }

  /** Velocity (0.2.6): how fast the source runs, as a factor of the playback rate; off until animated. */
  private velocityRow(): Row {
    const at = (e: VideoEvent, t: Ticks) => velocityAt(e.velocity ?? [], t);
    return {
      id: 'velocity',
      label: 'Velocity',
      title: 'How fast the source plays at each time, as a share of the playback rate: 100 % as it is, 0 % stands still, below 0 % backward. The event keeps its place and length.',
      track: {
        id: 'velocity', kind: 'velocity',
        get: (e) => e.velocity ?? null,
        set: (e, keys) => withVelocity(e, keys as VelocityPoint[]),
        addAt: (keys, t) => insertKey(keys as VelocityPoint[], t, (k) => k.value, (base, value) => ({ ...base, value })),
        minKeys: 1,
      },
      animate: {
        get: (e) => !!e.velocity?.length,
        set: (on, view) => {
          const n = view.current()?.velocity?.length ?? 0;
          if (!on && n > 1 && !confirm(`Remove the velocity envelope and its ${n} points? (Undo brings them back.)`)) { view.sync(); return; }
          view.edit(on ? 'Add velocity envelope' : 'Remove velocity envelope', (e) => withVelocity(e, on ? [{ time: view.at(e), interp: 'linear', value: 1 }] : null), true);
        },
      },
      curve: { at, unit: '%', digits: 1, scale: 100, min: -1, max: 3 },
      control: (view) => {
        const field = numberControl('Velocity', 100, { step: 1, min: VELOCITY_RANGE[0] * 100, max: VELOCITY_RANGE[1] * 100, digits: 2, unit: '%', onCancel: () => view.cancelEdit(), onInput: (v, final) => view.edit('Velocity', (e) => {
          const t = view.at(e);
          const keys = e.velocity ?? [{ time: t, interp: 'linear' as const, value: 1 }];
          const with1 = keys.some((k) => k.time === t) || keys.length === 1 && !e.velocity ? keys : insertKey(keys, t, (k) => k.value, (base, value) => ({ ...base, value }));
          return withVelocity(e, with1.map((k) => (k.time === t ? { ...k, value: v / 100 } : k)));
        }, final) });
        field.el.classList.add('key-value');
        return { el: field.el, update: (e, t) => field.set(at(e, t) * 100) };
      },
    };
  }

  /** Pan/Crop: one track for all its values (they share keys); its values are curve rows. */
  private panRow(): Row {
    const app = this.app;
    const track: KeyTrack = {
      id: 'pan', kind: 'pan',
      get: (e) => e.panCrop.keys,
      set: (e, keys) => ({ ...e, panCrop: { ...e.panCrop, keys: keys as VideoEvent['panCrop']['keys'] } }),
      addAt: (keys, at) => addKey({ keepAspect: true, keys: keys as VideoEvent['panCrop']['keys'] }, at).keys,
      minKeys: 1,
    };
    const src = (e: VideoEvent) => sourceSize(app.project, e);
    const value = (id: string, label: string, unit: string, digits: number, step: number, read: (s: PanState) => number, write: (s: PanState, v: number) => Partial<PanState>, scale = 1, min?: number, max?: number): Row => ({
      id: `pan:${id}`,
      label,
      curve: { at: (e: VideoEvent, t: Ticks) => read(panAt(e.panCrop, t, src(e))), unit, digits, scale, min, max },
      control: (view) => {
        const field = numberControl(label, 0, { step, digits, unit, min: min === undefined ? undefined : min * scale, max: max === undefined ? undefined : max * scale, onInput: (v, final) => view.edit(`Pan/Crop ${label.toLowerCase()}`, (e) => {
          const at = view.at(e);
          const s0 = panAt(e.panCrop, at, src(e));
          return { ...e, panCrop: writePanAt(e.panCrop, at, { ...s0, ...write(s0, v / scale) }, src(e)) };
        }, final), onCancel: () => view.cancelEdit() });
        field.el.classList.add('key-value');
        return { el: field.el, update: (e, at) => field.set(read(panAt(e.panCrop, at, src(e))) * scale) };
      },
    });
    const flip = (key: 'flipH' | 'flipV', label: string): Row => ({
      id: `pan:${key}`,
      label,
      curve: { at: (e: VideoEvent, t: Ticks) => (panAt(e.panCrop, t, src(e))[key] ? 1 : 0), discrete: true, min: 0, max: 1 },
      control: (view) => {
        const input = h('input', { type: 'checkbox', class: 'key-value', 'aria-label': label });
        input.addEventListener('change', () => view.edit(label, (e) => {
          const at = view.at(e);
          return { ...e, panCrop: writePanAt(e.panCrop, at, { ...panAt(e.panCrop, at, src(e)), [key]: input.checked }, src(e)) };
        }, true));
        return { el: input, update: (e, at) => { input.checked = panAt(e.panCrop, at, src(e))[key]; } };
      },
    });
    const crop = (i: number, label: string) => value(`crop${i}`, `Crop ${label}`, '%', 2, 0.1, (s) => s.crop[i], (s, v) => { const c = [...s.crop] as PanState['crop']; c[i] = Math.min(1, Math.max(0, v)); return { crop: c }; }, 100, 0, 1);
    return {
      id: 'pan',
      label: 'Pan/Crop',
      title: 'Pan/Crop keyframes hold all of its values together: the rows below show each value\'s curve',
      track,
      open: this.tab === PAN_CROP,
      children: [
        value('x', 'X center', 'px', 1, 1, (s) => s.x, (_s, v) => ({ x: v })),
        value('y', 'Y center', 'px', 1, 1, (s) => s.y, (_s, v) => ({ y: v })),
        value('w', 'Width', 'px', 1, 1, (s) => s.w, (_s, v) => ({ w: Math.max(1, v) })),
        value('h', 'Height', 'px', 1, 1, (s) => s.h, (_s, v) => ({ h: Math.max(1, v) })),
        value('r', 'Angle', '°', 2, 0.5, (s) => s.rotation, (_s, v) => ({ rotation: v })),
        crop(0, 'left'), crop(1, 'top'), crop(2, 'right'), crop(3, 'bottom'),
        flip('flipH', 'Flip horizontal'),
        flip('flipV', 'Flip vertical'),
      ],
    };
  }

  /**
   * The Mask lane (0.2.3): its own keys (each holding every path's state),
   * the Mask switch in its label column, and per path the curves of its
   * opacity and feather amount with typed fields at the cursor. Paths are
   * found by id at every time, never by position.
   */
  private maskRow(e: VideoEvent): Row {
    const track: KeyTrack = {
      id: 'mask', kind: 'mask',
      get: (ev) => ev.panCrop.mask?.keys ?? null,
      set: (ev, keys) => (ev.panCrop.mask ? { ...ev, panCrop: { ...ev.panCrop, mask: { ...ev.panCrop.mask, keys: keys as MaskKey[] } } } : ev),
      addAt: (keys, at) => addMaskKey({ enabled: true, applyToFx: false, keys: keys as MaskKey[] }, at).keys,
      minKeys: 1,
    };
    const ids = [...new Set(e.panCrop.mask?.keys.flatMap((k) => k.paths.map((p) => p.id)) ?? [])];
    const pathAt = (ev: VideoEvent, t: Ticks, id: string): MaskPath | undefined => (ev.panCrop.mask ? evalMask(ev.panCrop.mask, t).find((p) => p.id === id) : undefined);
    const value = (id: string, n: number, key: 'opacity' | 'featherAmount', label: string, max: number): Row => ({
      id: `mask:${id}:${key}`,
      label: `Path ${n} ${label}`,
      curve: { at: (ev: VideoEvent, t: Ticks) => pathAt(ev, t, id)?.[key] ?? 0, unit: '%', digits: 1, scale: 100, min: 0, max },
      control: (view) => {
        const field = numberControl(`Path ${n} ${label}`, 0, { step: key === 'opacity' ? 1 : 0.5, digits: 1, unit: '%', min: 0, max: max * 100, onInput: (v, final) => view.edit(`Mask ${label.toLowerCase()}`, (ev) => {
          const m = ev.panCrop.mask;
          if (!m) return ev;
          return { ...ev, panCrop: { ...ev.panCrop, mask: writeMaskAt(m, view.at(ev), (paths) => paths.map((p) => (p.id === id ? { ...p, [key]: v / 100 } : p))) } };
        }, final), onCancel: () => view.cancelEdit() });
        field.el.classList.add('key-value');
        return { el: field.el, update: (ev, at) => field.set((pathAt(ev, at, id)?.[key] ?? 0) * 100) };
      },
    });
    return {
      id: 'mask',
      label: 'Mask',
      title: 'The Mask lane: its keyframes hold every mask path\'s shape and settings; the switch turns masking on or off',
      track,
      control: (view) => {
        const input = h('input', { type: 'checkbox', class: 'key-value', 'aria-label': 'Mask on' });
        input.addEventListener('change', () => view.edit(input.checked ? 'Mask on' : 'Mask off', (ev) => (ev.panCrop.mask ? { ...ev, panCrop: { ...ev.panCrop, mask: { ...ev.panCrop.mask, enabled: input.checked } } } : ev), true));
        return { el: input, update: (ev) => { input.checked = !!ev.panCrop.mask?.enabled; input.disabled = !ev.panCrop.mask; } };
      },
      children: ids.slice(0, 16).flatMap((id, i) => [value(id, i + 1, 'opacity', 'opacity', 1), value(id, i + 1, 'featherAmount', 'feather', 0.5)]),
      open: false,
    };
  }

  // The chain bar

  private renderChain(e: VideoEvent): void {
    const order = chainOrder(e);
    const tabBtn = (id: Tab, label: string, bypass = false, movable = true) => {
      const b = h('button', { class: `chain-item${this.tab === id ? ' on' : ''}${bypass ? ' bypassed' : ''}${id === PAN_CROP ? ' pancrop-item' : ''}`, role: 'tab', type: 'button', 'aria-selected': String(this.tab === id), 'data-id': id, title: movable ? `${label}: drag, or Alt+Left/Right, to change its place in the chain` : label }, label);
      b.addEventListener('click', () => { if (this.busy || this.chainDrag) return; this.select(id); });
      if (movable) {
        b.addEventListener('pointerdown', (ev) => this.startChainDrag(ev, id, b));
        b.addEventListener('keydown', (ev) => {
          if (!ev.altKey || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) return;
          ev.preventDefault();
          ev.stopPropagation();
          this.moveItem(id, ev.key === 'ArrowLeft' ? -1 : 1);
          requestAnimationFrame(() => (this.chain.querySelector(`[data-id="${id}"]`) as HTMLElement | null)?.focus());
        });
        b.addEventListener('contextmenu', (ev) => {
          ev.preventDefault();
          const i = chainOrder(this.event()!).indexOf(id);
          const fx = e.effects.find((f) => f.id === id);
          showMenu(ev.clientX, ev.clientY, [
            { label: 'Move Earlier', key: 'Alt+Left', run: () => this.moveItem(id, -1), disabled: i <= 0 },
            { label: 'Move Later', key: 'Alt+Right', run: () => this.moveItem(id, 1), disabled: i >= order.length - 1 },
            ...(fx ? [null, { label: fx.bypass ? 'Enable' : 'Bypass', run: () => this.commit(fx.bypass ? 'Enable effect' : 'Bypass effect', (ev2) => ({ ...ev2, effects: ev2.effects.map((f) => (f.id === id ? { ...f, bypass: !f.bypass } : f)) })) }, { label: 'Remove', run: () => { this.app.edit(`Remove ${EFFECT_INFO[fx.kind].name}`, (p) => removeEffect(p, e.id, id)); } }] : []),
          ], b);
        });
      }
      return b;
    };
    const add = h('button', { class: 'chain-add', type: 'button', title: 'Add an effect (to every selected video event)' }, icon('plus', 14), 'Add');
    add.addEventListener('click', () => {
      const r = add.getBoundingClientRect();
      showMenu(r.left, r.bottom + 2, componentsOf('video-fx').map((c) => ({ label: c.name, run: () => {
        const added = this.eventId ? this.app.addEffect(c.id as never, this.eventId) : null;
        if (!added) return;
        this.eventId = added.eventId;
        this.tab = added.fxId;
        this.structure = '';
        this.render();
      } })), add);
    });
    const genLabel = e.source.kind === 'generated' ? GENERATOR_INFO[e.source.generator].name : '';
    this.chain.replaceChildren(
      ...(genLabel ? [tabBtn('gen', genLabel, false, false), h('span', { class: 'chain-sep', 'aria-hidden': 'true' }, '→')] : []),
      ...order.map((id) => (id === PAN_CROP ? tabBtn(PAN_CROP, 'Pan/Crop') : tabBtn(id, EFFECT_INFO[e.effects.find((f) => f.id === id)!.kind].name, e.effects.find((f) => f.id === id)!.bypass))),
      add,
    );
  }

  private select(id: Tab): void {
    this.tab = id;
    this.structure = '';
    this.render();
  }

  /** Moves a chain item one place earlier or later (one undo step). */
  private moveItem(id: string, dir: -1 | 1): void {
    const e = this.event();
    if (!e || this.busy) return;
    const i = chainOrder(e).indexOf(id);
    if (i < 0 || i + dir < 0 || i + dir >= chainOrder(e).length) return;
    this.app.edit(id === PAN_CROP ? 'Move Pan/Crop in the chain' : 'Reorder effects', (p) => moveChainItem(p, e.id, id, i + dir));
  }

  private startChainDrag(ev: PointerEvent, id: string, el: HTMLElement): void {
    if (ev.button !== 0 || this.busy || this.app.history.inTransaction) return;
    this.chainDrag = { id, pointerId: ev.pointerId, x0: ev.clientX, started: false, to: -1, el };
    el.setPointerCapture(ev.pointerId);
    const move = (m: PointerEvent) => {
      const d = this.chainDrag;
      if (!d || m.pointerId !== d.pointerId) return;
      if (!d.started && Math.abs(m.clientX - d.x0) < 5) return;
      d.started = true;
      el.classList.add('dragging');
      // Insertion before the first item whose middle is right of the pointer.
      const items = [...this.chain.querySelectorAll<HTMLElement>('.chain-item[data-id]')].filter((x) => x.dataset.id !== 'gen');
      let to = items.length;
      for (let i = 0; i < items.length; i++) {
        const r = items[i].getBoundingClientRect();
        if (m.clientX < r.left + r.width / 2) { to = i; break; }
      }
      d.to = to;
      let line = this.chain.querySelector<HTMLElement>('.chain-drop');
      if (!line) { line = h('div', { class: 'chain-drop', 'aria-hidden': 'true' }); this.chain.append(line); }
      const ref = items[to] ?? items[items.length - 1];
      const box = this.chain.getBoundingClientRect();
      const rr = ref.getBoundingClientRect();
      line.style.left = `${(items[to] ? rr.left - 3 : rr.right + 1) - box.left}px`;
    };
    const finish = (commit: boolean) => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      el.removeEventListener('lostpointercapture', up);
      const d = this.chainDrag;
      this.chainDrag = null;
      el.classList.remove('dragging');
      this.chain.querySelector('.chain-drop')?.remove();
      if (!d?.started) return;
      if (commit) {
        const e = this.event();
        if (!e) return;
        const from = chainOrder(e).indexOf(d.id);
        const to = d.to > from ? d.to - 1 : d.to;
        // Swallow the click that ends the drag.
        el.addEventListener('click', (c) => c.stopImmediatePropagation(), { once: true, capture: true });
        if (to !== from && to >= 0) this.app.edit(d.id === PAN_CROP ? 'Move Pan/Crop in the chain' : 'Reorder effects', (p) => moveChainItem(p, e.id, d.id, to));
      }
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    el.addEventListener('lostpointercapture', up);
    this.cancelChain = () => finish(false);
  }

  private cancelChain: (() => void) | null = null;

  private cancelChainDrag(): boolean {
    if (!this.chainDrag?.started) return false;
    this.cancelChain?.();
    return true;
  }

  // Generated text

  private textPanel(e: VideoEvent): HTMLElement {
    const source = e.source as GeneratedSource;
    // Its text, font, size and the rest can have keyframes since 0.3.4: what is shown and changed is the cursor's.
    const s = paramsAt(source.params, source.anim, this.keys.at(e)) as unknown as TextStyle;
    const patch = (ev: VideoEvent, p: Partial<TextStyle>): VideoEvent => {
      if (ev.source.kind !== 'generated') return ev;
      const { anim: _a, ...rest } = ev.source;
      const r = writeParamsAt(ev.source.params, ev.source.anim, this.keys.at(ev), p as Params);
      return { ...ev, source: { ...rest, params: r.params, ...(r.anim ? { anim: r.anim } : {}) } };
    };
    const set = (label: string, p: Partial<TextStyle>) => this.commit(label, (ev) => patch(ev, p));
    const text = h('textarea', { class: 'text-input', rows: '3', spellcheck: 'false', 'aria-label': 'Text' });
    text.value = s.text;
    text.addEventListener('input', () => this.edit('Edit text', (ev) => patch(ev, { text: text.value }), false));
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
      numberField('Size', s.size, { step: 1, min: 1, max: 2000, digits: 0, unit: 'px', onInput: (v, final) => this.edit('Text size', (ev) => patch(ev, { size: v }), final) }),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), color),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Align'), align),
      checkbox('Bold', s.bold, (v) => set('Bold', { bold: v })),
      checkbox('Italic', s.italic, (v) => set('Italic', { italic: v })),
      numberField('Opacity', e.opacity * 100, { step: 1, min: 0, max: 100, digits: 1, unit: '%', onInput: (v, final) => this.edit('Event opacity', (ev) => ({ ...ev, opacity: v / 100 }), final) }),
      h('p', { class: 'hint span2' }, 'Position, scale and rotate text in the preview or with Pan/Crop.'),
    );
  }
}

