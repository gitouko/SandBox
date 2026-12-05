/**
 * Editor for one effect instance of a video event: bypass, chain order,
 * every parameter as a typed value with a slider, and keyframe animation.
 *
 * Like the Pan/Crop editor, the DOM is built once and values are refreshed in
 * place, so a slider drag, a scrub or a keyframe drag keeps working on the
 * elements it started on. Every change goes through one history transaction
 * per gesture, recomputed from the effect as it was when the gesture began.
 *
 * Static effects change everywhere. "Animate" adds a first keyframe at the
 * start of the event; from then on a change at the cursor edits the key there
 * or adds one. Turning animation off (after a confirmation when there are
 * keyframes) keeps the values at the cursor.
 */

import type { App } from '../app.ts';
import type { Id, Project, VideoEvent } from '../core/model.ts';
import { findEvent } from '../core/model.ts';
import { updateEffect, updateEvent } from '../core/edit.ts';
import { insertKey } from '../core/anim.ts';
import { EFFECT_INFO, animateEffect, defaultParams, effectParams, setEffectParamsAt, stopAnimation, type Effect, type EffectKey, type EffectParams, type VignetteParams } from '../core/effects.ts';
import { checkControl, h, icon, iconButton, numberControl, type NumberControl } from './dom.ts';
import { KeyframeController, type Curve } from './keyframes.ts';

type Params = Record<string, unknown>;

export class EffectEditor {
  readonly el: HTMLElement;
  readonly eventId: Id;
  readonly fxId: Id;
  private readonly app: App;
  private liveBase: Project | null = null;
  private fields = new Map<string, { field: NumberControl; slider: HTMLInputElement }>();
  private color: HTMLInputElement | null = null;
  private alpha: NumberControl | null = null;
  private invert: { el: HTMLElement; set(v: boolean): void } | null = null;
  private bypass: { el: HTMLElement; set(v: boolean): void };
  private animate: { el: HTMLElement; set(v: boolean): void };
  private keys: KeyframeController<EffectKey<EffectParams>>;
  private hint: HTMLElement;
  private sliding = false;
  /** Called after the effect was removed, so the window can show another tab. */
  onRemoved: (() => void) | null = null;

  constructor(app: App, eventId: Id, fxId: Id) {
    this.app = app;
    this.eventId = eventId;
    this.fxId = fxId;
    const fx0 = this.fx()!;
    const info = EFFECT_INFO[fx0.kind];
    const curves: Curve[] = info.params.map((spec) => ({
      label: spec.label, unit: spec.key === 'rotation' ? '°' : '', digits: 3,
      at: (e, t) => Number((effectParams(this.fxOf(e) ?? fx0, t) as unknown as Params)[spec.key]),
    }));
    if (fx0.kind === 'vignette') {
      ['Red', 'Green', 'Blue', 'Alpha'].forEach((label, i) => curves.push({ label: `Color ${label.toLowerCase()}`, unit: '', digits: 3, at: (e, t) => (effectParams(this.fxOf(e) ?? fx0, t) as VignetteParams).color[i] }));
    }
    this.keys = new KeyframeController<EffectKey<EffectParams>>(app, {
      kind: fx0.kind,
      keys: (e) => (this.fxOf(e)?.keys as EffectKey<EffectParams>[] | undefined) ?? null,
      edit: (label, fn, final) => this.edit(label, (fx, _at, e) => (fx.keys ? ({ ...fx, keys: fn(fx.keys as EffectKey<EffectParams>[], e) } as Effect) : fx), final),
      cancel: () => this.cancelEdit(),
      addAt: (keys, at) => insertKey(keys, at, (k) => k.params, (b, v) => ({ ...b, params: v })),
      curves,
      minKeys: 1,
    }, () => this.event(), info.name);
    this.keys.onCursor = () => this.update();

    const onCancel = () => this.cancelEdit();
    const rows = info.params.map((spec) => {
      const write = (v: number, final: boolean) => this.setParam(info.name, (p) => ({ ...p, [spec.key]: v }), final);
      const field = numberControl(spec.label, 0, { step: spec.step, min: spec.min, max: spec.max, digits: spec.step < 0.01 ? 3 : 2, unit: spec.key === 'rotation' ? '°' : undefined, onInput: write, onCancel });
      const slider = h('input', { type: 'range', min: String(spec.min), max: String(spec.max), step: String(spec.step), 'aria-label': spec.label, title: 'Double-click to reset' });
      slider.addEventListener('pointerdown', () => { this.sliding = true; });
      slider.addEventListener('input', () => write(Number(slider.value), false));
      slider.addEventListener('change', () => { this.sliding = false; write(Number(slider.value), true); });
      slider.addEventListener('dblclick', () => write((defaultParams(fx0.kind) as unknown as Record<string, number>)[spec.key], true));
      this.fields.set(spec.key, { field, slider });
      return h('div', { class: 'param-row' }, field.el, slider);
    });
    const extra: HTMLElement[] = [];
    if (fx0.kind === 'vignette') {
      this.color = h('input', { type: 'color', 'aria-label': 'Vignette color' });
      this.color.addEventListener('change', () => {
        const v = this.color!.value;
        const c = [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16) / 255);
        this.setParam('Vignette color', (p) => ({ ...p, color: [c[0], c[1], c[2], (p as unknown as VignetteParams).color[3]] }), true);
      });
      this.alpha = numberControl('Color alpha', 1, { step: 0.01, min: 0, max: 1, digits: 3, onInput: (v, final) => this.setParam('Vignette color', (p) => ({ ...p, color: [...(p as unknown as VignetteParams).color.slice(0, 3), v] }), final), onCancel });
      this.invert = checkControl('Invert (cover the middle)', false, (v) => this.setParam('Vignette invert', (p) => ({ ...p, invert: v }), true), 'A switch: when animated it changes at the next keyframe');
      extra.push(h('div', { class: 'param-row' }, h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), this.color), this.alpha.el), this.invert.el);
    }
    const move = (dir: -1 | 1) => this.commitEvent('Reorder effects', (ev) => {
      const list = ev.effects.slice();
      const i = list.findIndex((f) => f.id === this.fxId);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= list.length) return ev;
      [list[i], list[j]] = [list[j], list[i]];
      return { ...ev, effects: list };
    });
    this.bypass = checkControl('Bypass', fx0.bypass, (v) => this.edit(v ? 'Bypass effect' : 'Enable effect', (fx) => ({ ...fx, bypass: v }), true));
    this.animate = checkControl('Animate', !!fx0.keys?.length, (v) => this.setAnimated(v), 'Animate the parameters with keyframes');
    this.hint = h('p', { class: 'hint' });
    this.el = h('div', { class: 'effect-editor' },
      h('div', { class: 'effect-panel' },
        h('div', { class: 'button-row wrap' },
          this.bypass.el,
          this.animate.el,
          h('span', { class: 'spacer' }),
          iconButton('up', 'Move earlier in the chain', () => move(-1)),
          iconButton('down', 'Move later in the chain', () => move(1)),
          h('button', { type: 'button', title: 'Default values (at the cursor when animated)', onclick: () => this.setParam(`Reset ${info.name}`, () => defaultParams(fx0.kind) as unknown as Params, true) }, icon('reset', 14), 'Reset'),
          h('button', { type: 'button', class: 'danger', onclick: () => this.remove() }, icon('trash', 14), 'Remove'),
        ),
        ...rows,
        ...extra,
        this.hint,
      ),
      this.keys.el,
    );
    this.update();
  }

  get busy(): boolean {
    return this.keys.busy || this.sliding;
  }

  private event(): VideoEvent | null {
    const ref = findEvent(this.app.project, this.eventId);
    return ref?.event.type === 'video' ? ref.event : null;
  }

  private fxOf(e: VideoEvent): Effect | null {
    return e.effects.find((f) => f.id === this.fxId) ?? null;
  }

  private fx(): Effect | null {
    const e = this.event();
    return e ? this.fxOf(e) : null;
  }

  /** Applies `change` to the effect as it was when the edit began, inside one transaction that `final` closes. */
  private edit(label: string, change: (fx: Effect, at: number, e: VideoEvent) => Effect, final: boolean): void {
    const app = this.app;
    if (!this.liveBase) {
      if (app.history.inTransaction) return;
      this.liveBase = app.project;
      app.begin();
    }
    const base = this.liveBase;
    const ref = findEvent(base, this.eventId);
    if (ref?.event.type === 'video') {
      const e = ref.event;
      const at = this.keys.at(e);
      app.update(updateEffect(base, this.eventId, this.fxId, (fx) => change(fx, at, e)));
    }
    if (final) {
      this.liveBase = null;
      app.end(label);
    }
  }

  private cancelEdit(): void {
    if (!this.liveBase) return;
    this.liveBase = null;
    this.app.cancel();
  }

  private commitEvent(label: string, fn: (e: VideoEvent) => VideoEvent): void {
    this.app.edit(label, (p) => updateEvent<VideoEvent>(p, this.eventId, fn));
  }

  /** Changes parameters at the cursor (everywhere while static). */
  private setParam(label: string, fn: (p: Params) => Params, final: boolean): void {
    this.edit(label, (fx, at) => setEffectParamsAt(fx, at, fn(effectParams(fx, at) as unknown as Params) as unknown as EffectParams), final);
  }

  private setAnimated(on: boolean): void {
    const e = this.event();
    const fx = this.fx();
    if (!e || !fx) return;
    if (on) { this.edit('Animate effect', (f) => animateEffect(f, e.offset), true); return; }
    const n = fx.keys?.length ?? 0;
    if (n > 1 && !confirm(`Stop animating ${EFFECT_INFO[fx.kind].name}? Its ${n} keyframes are removed and the values at the cursor stay. (Undo brings them back.)`)) { this.animate.set(true); return; }
    this.edit('Stop animating effect', (f, at) => stopAnimation(f, at), true);
  }

  private remove(): void {
    const fx = this.fx();
    if (!fx) return;
    this.commitEvent(`Remove ${EFFECT_INFO[fx.kind].name}`, (ev) => ({ ...ev, effects: ev.effects.filter((f) => f.id !== this.fxId) }));
    this.onRemoved?.();
  }

  /** Refreshes values from the project, in place. */
  update(): void {
    const e = this.event();
    const fx = this.fx();
    if (!e || !fx) return;
    const at = this.keys.at(e);
    const params = effectParams(fx, at) as unknown as Params;
    for (const [key, { field, slider }] of this.fields) {
      const v = Number(params[key]);
      field.set(v);
      if (!this.sliding) slider.value = String(v);
    }
    if (fx.kind === 'vignette') {
      const p = params as unknown as VignetteParams;
      if (document.activeElement !== this.color) this.color!.value = '#' + p.color.slice(0, 3).map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
      this.alpha!.set(p.color[3]);
      this.invert!.set(p.invert);
    }
    this.bypass.set(fx.bypass);
    const animated = !!fx.keys?.length;
    this.animate.set(animated);
    this.keys.el.hidden = !animated;
    const onKey = animated && fx.keys!.some((k) => k.time === at);
    this.hint.textContent = animated
      ? `${onKey ? 'Editing the keyframe at the cursor.' : 'A change here adds a keyframe at the cursor.'} ${fx.keys!.length} keyframe${fx.keys!.length === 1 ? '' : 's'}.`
      : 'Static: changes apply to the whole event. Effects apply in chain order, after Pan/Crop. Double-click a slider to reset it.';
    if (animated) this.keys.sync();
  }

  cancelGesture(commit = false): boolean {
    if (this.keys.cancelGesture(commit)) return true;
    if (this.liveBase) { if (commit) { this.liveBase = null; this.app.end('Effect'); } else this.cancelEdit(); return true; }
    return false;
  }

  destroy(): void {
    this.cancelGesture(true);
    this.keys.destroy();
  }
}

