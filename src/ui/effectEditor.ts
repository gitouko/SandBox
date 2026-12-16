/**
 * Parameter panels of the Event FX window: one effect instance
 * (`EffectEditor`) or the generator of generated media (`GeneratorEditor`).
 * Every parameter has a typed value (with a slider where the range is
 * bounded); changes apply at the keyframe cursor: everywhere while a
 * parameter is static, at a key at the cursor once it is animated. Each
 * parameter animates on its own (see the keyframe view); "Animate" turns all
 * of them on at the event's start, or all off.
 *
 * The DOM is built once and values are refreshed in place, so a slider drag
 * or a scrub keeps working on the elements it started on. Edits go through
 * the window's transaction: one undo step per gesture.
 */

import type { App } from '../app.ts';
import type { GeneratedSource, Id, VideoEvent } from '../core/model.ts';
import { findEvent } from '../core/model.ts';
import { removeEffect } from '../core/edit.ts';
import { animateEffect, effectInfo, effectParams, isAnimated, isEffectKind, setEffectParamsAt, stopAnimation, type Effect, type EffectParams } from '../core/effects.ts';
import { componentById } from '../core/components.ts';
import { compositorKindOf } from '../core/compositors.ts';
import { presetBar } from './presetBar.ts';
import { colorCurvesControl } from './curveEditor.ts';
import type { CurveDef } from '../core/params.ts';
import { GENERATOR_INFO, generatorDefaults } from '../core/generators.ts';
import { animatable, animateParam, isAnimatedIn, paramsAt, writeParamsAt, type ParamValue, type Params } from '../core/params.ts';
import { checkControl, h, icon, iconButton } from './dom.ts';
import type { KeyframeView } from './keyframes.ts';
import { paramControl, type ParamControl } from './params.ts';

type Edit = (label: string, fn: (e: VideoEvent) => VideoEvent, final: boolean) => void;

/** Where an effect chain lives when it is not an event's (Track FX and Output FX, shown as a project-time event). */
export interface ChainHost {
  event: () => VideoEvent | null;
  remove: (fxId: Id) => void;
  /** Describes where the chain runs, for the hint. */
  where: string;
}

export class EffectEditor {
  readonly el: HTMLElement;
  readonly eventId: Id;
  readonly fxId: Id;
  private readonly app: App;
  private readonly keys: KeyframeView;
  private readonly editEvent: Edit;
  private readonly cancel: () => void;
  private controls = new Map<string, ParamControl>();
  private bypass: { el: HTMLElement; set(v: boolean): void };
  private animate: { el: HTMLElement; set(v: boolean): void };
  private hint: HTMLElement;
  /** Called after the effect was removed, so the window can show another tab. */
  onRemoved: (() => void) | null = null;

  private readonly host: ChainHost | null;
  private readonly presets: { el: HTMLElement; destroy(): void };
  private curves: ReturnType<typeof colorCurvesControl> | null = null;

  constructor(app: App, keys: KeyframeView, eventId: Id, fxId: Id, edit: Edit, cancel: () => void, move: (dir: -1 | 1) => void, host: ChainHost | null = null) {
    this.host = host;
    this.app = app;
    this.keys = keys;
    this.eventId = eventId;
    this.fxId = fxId;
    this.editEvent = edit;
    this.cancel = cancel;
    const fx0 = this.fx()!;
    const info = effectInfo(fx0.kind);
    // Color Curves (0.2.2): its four curves in one compact editor with a channel choice.
    const curveDefs = fx0.kind === 'color-curves' ? info.params.filter((d): d is CurveDef => d.type === 'curve') : [];
    if (curveDefs.length) {
      this.curves = colorCurvesControl(curveDefs, (patch, label, final) => this.edit(label, (fx, at) => setEffectParamsAt(fx, at, patch as Partial<EffectParams>), final), () => this.cancel(), info.defaults as Record<string, ParamValue>);
    }
    const rows = info.params.filter((d) => !curveDefs.includes(d as CurveDef)).map((d) => {
      const c = paramControl(d, (v, final) => this.setParam(d.label, d.id, v, final), () => this.cancel(), info.defaults[d.id]);
      this.controls.set(d.id, c);
      return c.el;
    });
    if (this.curves) rows.unshift(this.curves.el);
    this.bypass = checkControl('Bypass', fx0.bypass, (v) => this.edit(v ? 'Bypass effect' : 'Enable effect', (fx) => ({ ...fx, bypass: v }), true), 'Skip this effect without removing it; its keyframes and place in the chain stay');
    this.animate = checkControl('Animate', isAnimated(fx0), (v) => this.setAnimated(v), 'Animate every parameter with keyframes (or check single parameters in the keyframe view)');
    this.hint = h('p', { class: 'hint' });
    // Presets (0.2.2): factory and user presets of this effect; applying one sets its values at the keyframe cursor.
    const type = isEffectKind(fx0.kind) ? 'video-fx' as const : compositorKindOf(fx0.kind) ? 'compositor' as const : 'audio-fx' as const;
    const comp = componentById(fx0.kind, type);
    this.presets = presetBar({
      type, component: fx0.kind, label: info.name,
      factory: () => (comp?.presets ?? [{ name: 'Default', params: {} }]).map((p) => ({ name: p.name, params: { ...structuredClone(info.defaults as Params), ...structuredClone(p.params) } })),
      current: () => { const e = this.event(); const fx = this.fx(); return e && fx ? structuredClone(effectParams(fx, this.keys.at(e)) as unknown as Params) : null; },
      apply: (name, params) => this.edit(`Preset: ${name}`, (f, at) => setEffectParamsAt(f, at, params as Partial<EffectParams>), true),
      notify: (t, k) => app.notify(t, k),
    });
    this.el = h('div', { class: 'effect-editor' },
      h('div', { class: 'effect-panel' },
        this.presets.el,
        h('div', { class: 'button-row wrap' },
          this.bypass.el,
          this.animate.el,
          h('span', { class: 'spacer' }),
          iconButton('up', 'Move earlier in the chain (Alt+Left on its tab)', () => move(-1)),
          iconButton('down', 'Move later in the chain (Alt+Right on its tab)', () => move(1)),
          h('button', { type: 'button', title: 'Default values (at the cursor when animated)', onclick: () => this.reset() }, icon('reset', 14), 'Reset'),
          h('button', { type: 'button', class: 'danger', onclick: () => this.remove() }, icon('trash', 14), 'Remove'),
        ),
        ...rows,
        this.hint,
      ),
    );
    this.update();
  }

  get busy(): boolean {
    return [...this.controls.values()].some((c) => c.busy) || !!this.curves?.busy;
  }

  private event(): VideoEvent | null {
    if (this.host) return this.host.event();
    const ref = findEvent(this.app.project, this.eventId);
    return ref?.event.type === 'video' ? ref.event : null;
  }

  private fx(): Effect | null {
    return this.event()?.effects.find((f) => f.id === this.fxId) ?? null;
  }

  /** Applies `change` to the effect as it was when the edit began. */
  private edit(label: string, change: (fx: Effect, at: number) => Effect, final: boolean): void {
    this.editEvent(label, (e) => ({ ...e, effects: e.effects.map((f) => (f.id === this.fxId ? change(f, this.keys.at(e)) : f)) }), final);
  }

  private setParam(label: string, id: string, v: ParamValue, final: boolean): void {
    this.edit(label, (fx, at) => setEffectParamsAt(fx, at, { [id]: v } as Partial<EffectParams>), final);
  }

  private reset(): void {
    const fx = this.fx();
    if (fx) this.edit(`Reset ${effectInfo(fx.kind).name}`, (f, at) => setEffectParamsAt(f, at, structuredClone(effectInfo(f.kind).defaults) as Partial<EffectParams>), true);
  }

  private setAnimated(on: boolean): void {
    const e = this.event();
    const fx = this.fx();
    if (!e || !fx) return;
    if (on) { this.edit('Animate effect', (f) => animateEffect(f, e.offset), true); return; }
    const n = Object.values(fx.anim ?? {}).reduce((a, k) => a + k.length, 0);
    if (n > Object.keys(fx.anim ?? {}).length && !confirm(`Stop animating ${effectInfo(fx.kind).name}? Its keyframes are removed and the values at the cursor stay. (Undo brings them back.)`)) { this.animate.set(true); return; }
    this.edit('Stop animating effect', (f, at) => stopAnimation(f, at), true);
  }

  private remove(): void {
    const fx = this.fx();
    if (!fx) return;
    if (this.host) this.host.remove(this.fxId);
    else this.app.edit(`Remove ${effectInfo(fx.kind).name}`, (p) => removeEffect(p, this.eventId, this.fxId));
    this.onRemoved?.();
  }

  /** Refreshes values from the project, in place. */
  update(): void {
    const e = this.event();
    const fx = this.fx();
    if (!e || !fx) return;
    const at = this.keys.at(e);
    const params = effectParams(fx, at) as unknown as Params;
    for (const [id, c] of this.controls) c.update(params[id]);
    this.curves?.update(params as Record<string, ParamValue>);
    this.bypass.set(fx.bypass);
    this.animate.set(isAnimated(fx));
    const animated = Object.keys(fx.anim ?? {});
    const where = this.host ? this.host.where : (e.panCropIndex ?? 0) > e.effects.findIndex((f) => f.id === fx.id) ? 'before Pan/Crop, on the source picture' : 'after Pan/Crop, on the placed frame';
    this.hint.textContent = animated.length
      ? `Animated: ${animated.map((id) => effectInfo(fx.kind).params.find((d) => d.id === id)?.label ?? id).join(', ')}. A change to an animated value edits or adds its keyframe at the cursor; static values change everywhere. Runs ${where}.`
      : `Static: changes apply ${this.host ? 'at every time' : 'to the whole event'}. Runs ${where}. Double-click a slider to reset it.`;
  }

  cancelGesture(): boolean {
    return false;
  }

  destroy(): void {
    this.presets.destroy();
  }
}

/** Parameters of a generator other than text (text has its own panel in the window). */
export class GeneratorEditor {
  readonly el: HTMLElement;
  readonly eventId: Id;
  private readonly app: App;
  private readonly keys: KeyframeView;
  private readonly editEvent: Edit;
  private controls = new Map<string, ParamControl>();
  private animate: { el: HTMLElement; set(v: boolean): void };

  constructor(app: App, keys: KeyframeView, eventId: Id, edit: Edit, cancel: () => void) {
    this.app = app;
    this.keys = keys;
    this.eventId = eventId;
    this.editEvent = edit;
    const src = this.source()!;
    const info = GENERATOR_INFO[src.generator];
    const defaults = generatorDefaults(src.generator);
    const rows = info.params.map((d) => {
      const c = paramControl(d, (v, final) => this.edit(d.label, (s, at) => {
        const r = writeParamsAt(s.params, s.anim, at, { [d.id]: v });
        return { ...s, params: r.params, ...(r.anim ? { anim: r.anim } : {}) };
      }, final), cancel, defaults[d.id]);
      this.controls.set(d.id, c);
      return c.el;
    });
    this.animate = checkControl('Animate', isAnimatedIn(src.anim), (v) => this.setAnimated(v), 'Animate every value with keyframes (or check single values in the keyframe view)');
    this.el = h('div', { class: 'effect-editor' },
      h('div', { class: 'effect-panel' },
        h('div', { class: 'button-row wrap' },
          this.animate.el,
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', title: 'Default values (at the cursor when animated)', onclick: () => this.edit(`Reset ${info.name}`, (s, at) => { const r = writeParamsAt(s.params, s.anim, at, generatorDefaults(s.generator)); return { ...s, params: r.params, ...(r.anim ? { anim: r.anim } : {}) }; }, true) }, icon('reset', 14), 'Reset'),
        ),
        ...rows,
        h('p', { class: 'hint' }, `${info.name} is drawn at the project's frame size; place it with Pan/Crop and process it with effects like any picture.`),
      ),
    );
    this.update();
  }

  get busy(): boolean {
    return [...this.controls.values()].some((c) => c.busy);
  }

  private event(): VideoEvent | null {
    const ref = findEvent(this.app.project, this.eventId);
    return ref?.event.type === 'video' ? ref.event : null;
  }

  private source(): GeneratedSource | null {
    const e = this.event();
    return e?.source.kind === 'generated' ? e.source : null;
  }

  private edit(label: string, change: (s: GeneratedSource, at: number) => GeneratedSource, final: boolean): void {
    this.editEvent(label, (e) => (e.source.kind === 'generated' ? { ...e, source: change(e.source, this.keys.at(e)) } : e), final);
  }

  private setAnimated(on: boolean): void {
    const e = this.event();
    const s = this.source();
    if (!e || !s) return;
    if (on) {
      this.edit('Animate generator', (src) => {
        let anim = src.anim;
        for (const d of GENERATOR_INFO[src.generator].params) if (animatable(d)) anim = animateParam(src.params, anim, d.id, e.offset);
        return { ...src, anim };
      }, true);
      return;
    }
    if (isAnimatedIn(s.anim) && !confirm('Stop animating? The keyframes are removed and the values at the cursor stay. (Undo brings them back.)')) { this.animate.set(true); return; }
    this.edit('Stop animating generator', (src, at) => { const { anim: _a, ...rest } = src; return { ...rest, params: paramsAt(src.params, src.anim, at) }; }, true);
  }

  update(): void {
    const e = this.event();
    const s = this.source();
    if (!e || !s) return;
    const params = paramsAt(s.params, s.anim, this.keys.at(e));
    for (const [id, c] of this.controls) c.update(params[id]);
    this.animate.set(isAnimatedIn(s.anim));
  }

  cancelGesture(): boolean {
    return false;
  }

  destroy(): void {}
}

