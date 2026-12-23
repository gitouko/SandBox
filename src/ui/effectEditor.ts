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

import { theme } from './theme.ts';
import type { App } from '../app.ts';
import type { GeneratedSource, Id, Project, VideoEvent } from '../core/model.ts';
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
import { previewToggle } from './toolWindow.ts';
import { currentKind, isRetired, upgradeEffect } from '../core/effects.ts';
import { pictureColors } from '../core/colorMath026.ts';
import { linkedParams } from '../core/effects025Info.ts';
import { effectSpace } from '../core/pipEdit.ts';
import type { Affine } from '../core/motion.ts';
import type { PipTarget } from '../app.ts';
import { SYNCS, syncedValue } from '../core/tempo.ts';
import { peqResponse } from '../core/audioFx025.ts';
import { REVISED_AUDIO, isRevisedAudio, upgradeAudioEffect, type AudioEffect } from '../core/audioEffects.ts';
import type { PickTarget } from '../app.ts';
import { secondaryPanel, wheelControl, type PickWhich, type WheelControl } from './controls033.ts';
import { spanOfFlat, spanParams, wheelFor } from '../core/secondary.ts';
import { colorsIn, eventInput, meanColor } from '../core/pickInput.ts';

type Edit = (label: string, fn: (e: VideoEvent) => VideoEvent, final: boolean) => void;

/** Where an effect chain lives when it is not an event's (Track FX and Output FX, shown as a project-time event). */
export interface ChainHost {
  event: () => VideoEvent | null;
  remove: (fxId: Id) => void;
  /** Describes where the chain runs, for the hint. */
  where: string;
  /** The picture the chain works on at the cursor and where it is in the frame, for handles on the preview; null when it shows nothing there. */
  space?: () => { size: [number, number]; toFrame: Affine } | null;
  /** 0.3.3: a project drawing only the picture this effect of the chain gets, for picks on the preview; whether what is outside it is transparent. */
  input?: (fxId: Id) => { project: Project; transparent: boolean } | null;
}

/** Groups folded or opened by the user, for the session; those that start folded. */
const folds = new Map<string, boolean>();
const FOLDED = /^(Mask( [2-5])?|RL color wheels|HSL curves|Look LUT)$/;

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
  /** The kind it was built for: an effect replaced by its current version gets a new editor. */
  readonly kind: string;
  private pip: PipTarget | null = null;
  private live: { el: HTMLElement; set(v: boolean): void } | null = null;
  private graph: HTMLCanvasElement | null = null;
  private graphKey = '';
  private tempo: HTMLElement | null = null;
  /** Color Corrector (Secondary)'s wheel, Select effect range's button and what it says (0.3.3). */
  private secondary: { wheel: WheelControl; range: HTMLButtonElement; note: HTMLElement } | null = null;
  private picking: { which: PickWhich; target: PickTarget } | null = null;

  constructor(app: App, keys: KeyframeView, eventId: Id, fxId: Id, edit: Edit, cancel: () => void, move: (dir: -1 | 1) => void, host: ChainHost | null = null) {
    this.host = host;
    this.app = app;
    this.keys = keys;
    this.eventId = eventId;
    this.fxId = fxId;
    this.editEvent = edit;
    this.cancel = cancel;
    const fx0 = this.fx()!;
    this.kind = fx0.kind;
    const info = effectInfo(fx0.kind);
    // Color Curves (0.2.2): its four curves in one compact editor with a channel choice.
    const curveDefs = fx0.kind === 'color-curves' ? info.params.filter((d): d is CurveDef => d.type === 'curve') : [];
    if (curveDefs.length) {
      this.curves = colorCurvesControl(curveDefs, (patch, label, final) => this.edit(label, (fx, at) => setEffectParamsAt(fx, at, patch as Partial<EffectParams>), final), () => this.cancel(), info.defaults as Record<string, ParamValue>);
    }
    const rows = info.params.filter((d) => !curveDefs.includes(d as CurveDef)).map((d) => {
      const set = (v: ParamValue, final: boolean) => this.setParam(d.label, d.id, v, final);
      // 0.3.3: a wheel where the definition has one (Color Corrector (Secondary)'s Chrominance).
      const c = d.type === 'vector' && d.wheel ? wheelControl(d, set, () => this.cancel(), info.defaults[d.id], (which) => this.startPick(which))
        : paramControl(d, set, () => this.cancel(), info.defaults[d.id], () => { const e = this.event(); const f = this.fx(); return e && f ? effectParams(f, this.keys.at(e)) as unknown as Params : info.defaults; });
      this.controls.set(d.id, c);
      return c.el;
    });
    // Effects with many settings have them under headings that fold (0.2.6); the Secondary is laid out as VEGAS's (0.3.3).
    const defs = info.params.filter((d) => !curveDefs.includes(d as CurveDef));
    if (this.kind === 'color-corrector-secondary-2') rows.splice(0, rows.length, this.secondaryPanel());
    else if (defs.some((d) => d.group)) {
      const grouped: HTMLElement[] = [];
      let open: { name: string; el: HTMLDetailsElement } | null = null;
      defs.forEach((d, i) => {
        if (!d.group) { open = null; grouped.push(rows[i]); return; }
        if (open?.name !== d.group) {
          const key = `${this.kind}|${d.group}`;
          const el = h('details', { class: 'param-group' }, h('summary', {}, d.group)) as HTMLDetailsElement;
          el.open = folds.get(key) ?? !FOLDED.test(d.group);
          el.addEventListener('toggle', () => folds.set(key, el.open));
          open = { name: d.group, el };
          grouped.push(el);
        }
        open.el.append(rows[i]);
      });
      rows.splice(0, rows.length, ...grouped);
    }
    if (this.kind === 'color-match') rows.splice(2, 0, this.matchButtons());
    if (this.curves) rows.unshift(this.curves.el);
    // 0.2.5: Parametric EQ draws the response it has; synced settings say what the project's tempo makes of them.
    if (this.kind === 'parametric-eq') { this.graph = h('canvas', { class: 'response-graph', role: 'img', 'aria-label': 'Frequency response' }); rows.unshift(this.graph); }
    if (SYNCS[this.kind as AudioEffect['kind']]) { this.tempo = h('p', { class: 'hint tempo-hint' }); rows.push(this.tempo); }
    if (this.kind === 'picture-in-picture') {
      this.pip = {
        read: () => this.pipState(),
        edit: (label, patch, final) => this.edit(label, (fx, at) => setEffectParamsAt(fx, at, patch as Partial<EffectParams>), final),
        cancel: () => this.cancel(),
      };
      app.pipTarget = this.pip;
      app.changed();
      this.live = previewToggle(app);
      rows.unshift(h('p', { class: 'hint pip-hint' }, 'Drag it on the Video Preview: inside to move it, a corner to size it, the round handle to turn it (Shift: 15° steps, or along one axis; Esc gives up). Free Form moves each corner.'));
    }
    this.bypass = checkControl('Bypass', fx0.bypass, (v) => this.edit(v ? 'Bypass effect' : 'Enable effect', (fx) => ({ ...fx, bypass: v }), true), 'Skip this effect without removing it; its keyframes and place in the chain stay');
    this.animate = checkControl('Animate', isAnimated(fx0), (v) => this.setAnimated(v), 'Animate every parameter with keyframes (or check single parameters in the keyframe view)');
    this.hint = h('p', { class: 'hint' });
    // Presets (0.2.2): factory and user presets of this effect; applying one sets its values at the keyframe cursor.
    const type = isEffectKind(fx0.kind) ? 'video-fx' as const : compositorKindOf(fx0.kind) ? 'compositor' as const : 'audio-fx' as const;
    const comp = componentById(fx0.kind, type);
    this.presets = presetBar({
      type, component: fx0.kind, label: info.name,
      factory: () => (comp?.presets ?? [{ name: 'Default', params: {} }]).map((p) => ({ name: p.name, params: { ...structuredClone(info.defaults as Params), ...(p.params.sourceMean ? this.ownTarget() : {}), ...structuredClone(p.params) } })),
      current: () => { const e = this.event(); const fx = this.fx(); return e && fx ? structuredClone(effectParams(fx, this.keys.at(e)) as unknown as Params) : null; },
      apply: (name, params) => this.edit(`Preset: ${name}`, (f, at) => setEffectParamsAt(f, at, params as Partial<EffectParams>), true),
      notify: (t, k) => app.notify(t, k),
    });
    this.el = h('div', { class: 'effect-editor' },
      h('div', { class: 'effect-panel' },
        ...(isRetired(this.kind) || isRevisedAudio(this.kind) ? [this.retiredNote()] : []),
        this.presets.el,
        h('div', { class: 'button-row wrap' },
          this.bypass.el,
          this.animate.el,
          ...(this.live ? [this.live.el] : []),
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

  private retiredNote(): HTMLElement {
    const heard = isRevisedAudio(this.kind);
    const now = effectInfo((heard ? REVISED_AUDIO[this.kind as AudioEffect['kind']]! : currentKind(this.kind))).name;
    return h('div', { class: 'retired-note' },
      h('p', { class: 'hint' }, `An earlier version of this effect, kept so that this project ${heard ? 'sounds' : 'looks'} as it did. The current ${now} follows VEGAS more closely and can ${heard ? 'sound' : 'look'} different.`),
      h('button', { type: 'button', title: 'Replaces this one by the current version with the nearest settings, in its place (one undo step)', onclick: () => this.edit(`Update to the current ${now}`, (fx, at) => (heard ? (upgradeAudioEffect(fx as unknown as AudioEffect) as unknown as Effect) : upgradeEffect(fx, at)), true) }, 'Use the current version'));
  }

  get busy(): boolean {
    return [...this.controls.values()].some((c) => c.busy) || !!this.curves?.busy;
  }

  private event(): VideoEvent | null {
    if (this.host) return this.host.event();
    const ref = findEvent(this.app.project, this.eventId);
    return ref?.event.type === 'video' ? ref.event : null;
  }

  /** Color Match's presets name the colors to have; what was measured of this picture stays. */
  private ownTarget(): Params {
    const e = this.event();
    const fx = this.fx();
    const { targetMean, targetSpread } = e && fx ? effectParams(fx, this.keys.at(e)) as unknown as Params : {} as Params;
    return targetMean && targetSpread ? { targetMean, targetSpread } : {};
  }

  /** Color Match's images: measured once, their means and spreads kept as ordinary settings. */
  private matchButtons(): HTMLElement {
    const note = h('p', { class: 'hint', role: 'status' }, 'Take the colors to have from a picture file or from the Video Preview, and the colors this picture has from the picture itself.');
    const keep = (which: 'source' | 'target', what: string, px: ArrayLike<number>) => {
      const c = pictureColors(px);
      if (!c) { note.textContent = `${what} has no visible colors.`; return; }
      const r = (v: number) => Math.round(v * 1000) / 1000;
      this.edit(`Color Match: ${which} image`, (fx, at) => setEffectParamsAt(fx, at, { [`${which}Mean`]: c.mean.map(r), [`${which}Spread`]: c.spread.map(r) } as Partial<EffectParams>), true);
      note.textContent = `${which === 'source' ? 'Source' : 'Target'}: ${what}, measured.${c.spread[1] < 1 || c.spread[2] < 1 ? ' It has few colors; the match can be rough.' : ''}`;
    };
    const take = async (which: 'source' | 'target', own: boolean) => {
      const s = this.app.project.settings;
      const until = own ? this.app.project.tracks.find((t) => t.events.some((e) => e.id === this.eventId)) : undefined;
      // The picture as it enters this effect: its event alone, with only the effects before this one.
      const p = until ? { ...this.app.project, outputEffects: [], tracks: [{ ...until, mute: false, videoEffects: [], postEffects: [], events: until.events.filter((e) => e.id === this.eventId).map((e) => (e.type === 'video' ? { ...e, effects: e.effects.slice(0, e.effects.findIndex((f) => f.id === this.fxId)) } : e)) }] } as typeof this.app.project : this.app.project;
      try {
        const d = await this.app.captureFrame(Math.min(1, 640 / Math.max(s.width, s.height)), own, p);
        keep(which, own ? 'this picture at the cursor' : 'the Video Preview\'s frame', d.data);
      } catch (e) { note.textContent = `The picture could not be read: ${(e as Error).message}.`; }
    };
    const file = h('input', { type: 'file', accept: 'image/*', hidden: true, 'aria-label': 'Source image file' });
    file.addEventListener('change', async () => {
      const f = file.files?.[0];
      file.value = '';
      if (!f) return;
      try {
        const b = await createImageBitmap(f);
        const k = Math.min(1, 640 / Math.max(b.width, b.height));
        const c = new OffscreenCanvas(Math.max(1, Math.round(b.width * k)), Math.max(1, Math.round(b.height * k)));
        const g = c.getContext('2d')!;
        g.drawImage(b, 0, 0, c.width, c.height);
        b.close();
        keep('source', f.name, g.getImageData(0, 0, c.width, c.height).data);
      } catch { note.textContent = `${f.name} could not be decoded as a picture.`; }
    });
    return h('div', { class: 'match-buttons' },
      h('div', { class: 'button-row wrap' }, h('span', { class: 'field-label' }, 'Source image'), h('button', { type: 'button', onclick: () => file.click() }, 'File…'), h('button', { type: 'button', title: 'The frame the Video Preview shows, with every effect', onclick: () => void take('source', false) }, 'Preview'), file),
      h('div', { class: 'button-row wrap' }, h('span', { class: 'field-label' }, 'Target image'), h('button', { type: 'button', title: 'The picture at the cursor as it enters this effect', onclick: () => void take('target', !this.host) }, 'This picture')),
      note);
  }

  private fx(): Effect | null {
    return this.event()?.effects.find((f) => f.id === this.fxId) ?? null;
  }

  /** Color Corrector (Secondary)'s window, as VEGAS's Custom tab (0.3.3). */
  private secondaryPanel(): HTMLElement {
    const c = (id: string) => this.controls.get(id)!.el;
    const range = h('button', { type: 'button', class: 'icon-btn', 'aria-pressed': 'false', title: 'Select effect range: click a color on the Video Preview, or drag a rectangle across the colors, to set the limits to them', 'aria-label': 'Select effect range', onclick: () => this.startPick('range') }, icon('eyedropper', 14));
    const note = h('p', { class: 'hint sec-note', role: 'status' }, 'The eyedroppers and Select effect range read the picture as it enters this effect, at the cursor.');
    this.secondary = { wheel: this.controls.get('chrominance') as WheelControl, range, note };
    const select = h('div', { class: 'sec-select' }, h('span', { class: 'field-label' }, 'Select effect range'), range);
    return secondaryPanel(c, this.secondary.wheel.el, select, note);
  }

  /** Waits for a click (or Select effect range's rectangle) on the Video Preview; the same button again gives it up. */
  private startPick(which: PickWhich): void {
    const app = this.app;
    const again = this.picking?.which === which;
    this.stopPick();
    if (again) return;
    const old = app.pickTarget;
    app.pickTarget = null;
    old?.cancel();
    const target: PickTarget = {
      mode: which === 'range' ? 'range' : 'point',
      hint: which === 'range' ? 'Select effect range: click a color, or drag across the colors (Esc gives up)' : which === 'color' ? 'Effect color: click a color (Esc gives up)' : 'Complementary color: click the color to take away (Esc gives up)',
      done: (a, b) => { this.picking = null; this.showPicking(); void this.picked(which, a, b); },
      cancel: () => { if (this.picking?.target === target) { this.picking = null; this.showPicking(); } },
    };
    this.picking = { which, target };
    app.pickTarget = target;
    this.showPicking();
    if (this.secondary) this.secondary.note.textContent = `${target.hint.replace(/ \(Esc gives up\)$/, '')} on the Video Preview. Esc or the same button gives up.`;
    app.changed();
  }

  private stopPick(): void {
    const p = this.picking;
    if (!p) return;
    this.picking = null;
    if (this.app.pickTarget === p.target) { this.app.pickTarget = null; this.app.changed(); }
    this.showPicking();
  }

  private showPicking(): void {
    const s = this.secondary;
    if (!s) return;
    const which = this.picking?.which ?? null;
    s.wheel.picking(which);
    s.range.setAttribute('aria-pressed', String(which === 'range'));
    s.range.classList.toggle('on', which === 'range');
  }

  /** The picture this effect gets at the cursor, drawn alone: this event's with the effects before this one, or the chain's. */
  private input(): { project: Project; transparent: boolean } | null {
    if (this.host) return this.host.input?.(this.fxId) ?? null;
    const project = eventInput(this.app.project, this.eventId, this.fxId);
    return project ? { project, transparent: true } : null;
  }

  /** A pick's colors read and set: the limits they span, or the wheel's color from their mean. */
  private async picked(which: PickWhich, from: [number, number], to: [number, number]): Promise<void> {
    const note = this.secondary?.note;
    const say = (t: string) => { if (note) note.textContent = t; };
    const input = this.input();
    if (!input) { say('There is no picture here to pick from: the cursor is outside what this effect works on.'); return; }
    const s = this.app.project.settings;
    const scale = Math.min(1, 2048 / Math.max(s.width, s.height));
    let colors: Float64Array;
    try {
      // The values effects work on: a studio-levels project's are not spread out here.
      const img = await this.app.captureFrame(scale, input.transparent, input.project, true);
      colors = colorsIn(img, from, to, scale);
    } catch (e) { say(`The picture could not be read: ${(e as Error).message}.`); return; }
    if (!this.fx()) return;
    if (!colors.length) { say('Nothing is drawn there in the picture this effect gets.'); return; }
    if (which === 'range') {
      const span = spanOfFlat(colors)!;
      this.edit('Select effect range', (fx, at) => setEffectParamsAt(fx, at, spanParams(span) as Partial<EffectParams>), true);
      const n = colors.length / 3;
      const f = (v: number) => (Math.round(v * 10) / 10).toFixed(1);
      say(`Limits set from ${n.toLocaleString()} pixel${n === 1 ? '' : 's'}: luminance ${f(span.luma[0])}–${f(span.luma[1])}, saturation ${f(span.saturation[0])}–${f(span.saturation[1])}, ${span.hue ? `hue ${f(span.hue[0])}° wide ${f(span.hue[1])}°` : 'hue left as it was (only grays)'}.`);
      return;
    }
    const mean = meanColor(colors)!;
    const chrominance = wheelFor(mean, which === 'complement');
    this.edit(which === 'complement' ? 'Chrominance: complementary color' : 'Chrominance: effect color', (fx, at) => setEffectParamsAt(fx, at, { chrominance } as Partial<EffectParams>), true);
    say(chrominance[1] ? `Chrominance ${chrominance[0].toFixed(1)}°, ${chrominance[1].toFixed(3)}: ${which === 'complement' ? 'across from' : 'the hue of'} the color picked.` : 'The color picked is gray: the wheel is back in the middle.');
  }

  /** Applies `change` to the effect as it was when the edit began. */
  private edit(label: string, change: (fx: Effect, at: number) => Effect, final: boolean): void {
    this.editEvent(label, (e) => ({ ...e, effects: e.effects.map((f) => (f.id === this.fxId ? change(f, this.keys.at(e)) : f)) }), final);
  }

  private setParam(label: string, id: string, v: ParamValue, final: boolean): void {
    const [w, hh] = this.space()?.size ?? [this.app.project.settings.width, this.app.project.settings.height];
    // Settings another follows (0.2.5): Crop's anchor, Picture in Picture's modes.
    this.edit(label, (fx, at) => setEffectParamsAt(fx, at, linkedParams(fx.kind, effectParams(fx, at) as unknown as Params, { [id]: v }, w, hh) as Partial<EffectParams>), final);
  }

  /** The picture this effect works on at the cursor, and where its pixels are in the project's frame. */
  private space(): { size: [number, number]; toFrame: Affine } | null {
    if (this.host) return this.host.space?.() ?? null;
    const ref = findEvent(this.app.project, this.eventId);
    if (ref?.event.type !== 'video') return null;
    const e = ref.event;
    return effectSpace(this.app.project, e, ref.track.id, (e.panCropIndex ?? 0) > e.effects.findIndex((f) => f.id === this.fxId), this.app.time);
  }

  private pipState(): ReturnType<PipTarget['read']> {
    const e = this.event();
    const fx = this.fx();
    const s = fx && !fx.bypass ? this.space() : null;
    return e && fx && s ? { params: effectParams(fx, this.keys.at(e)) as unknown as Params, ...s } : null;
  }

  /** Parametric EQ's response as it is processed, 20 Hz to 20 kHz. */
  private drawResponse(q: Params): void {
    const c = this.graph!;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(120, c.clientWidth || 320);
    const hh = 120;
    const key = `${w}|${dpr}|${JSON.stringify(q)}|${this.app.project.settings.sampleRate}|${theme.ink}|${theme.s.input}`;
    if (key === this.graphKey) return;
    this.graphKey = key;
    c.width = Math.round(w * dpr);
    c.height = Math.round(hh * dpr);
    const g = c.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hh);
    const [top, bottom] = [24, -60];
    const x = (hz: number) => (Math.log10(hz / 20) / 3) * w;
    const y = (db: number) => ((top - Math.max(bottom, Math.min(top, db))) / (top - bottom)) * hh;
    g.font = '10px sans-serif';
    g.fillStyle = g.strokeStyle = theme.veil(0.22);
    g.lineWidth = 1;
    for (const hz of [50, 100, 200, 500, 1000, 2000, 5000, 10000]) { const px = Math.round(x(hz)) + 0.5; g.beginPath(); g.moveTo(px, 0); g.lineTo(px, hh); g.stroke(); }
    for (const db of [12, 0, -12, -24, -36, -48]) { const py = Math.round(y(db)) + 0.5; g.beginPath(); g.moveTo(0, py); g.lineTo(w, py); g.stroke(); }
    g.fillStyle = theme.s.dim;
    for (const [hz, t] of [[100, '100'], [1000, '1 k'], [10000, '10 k']] as const) g.fillText(t, x(hz) + 3, hh - 3);
    for (const db of [0, -24, -48]) g.fillText(`${db}`, 2, y(db) - 2);
    g.strokeStyle = theme.ink;
    g.lineWidth = 1.5;
    g.beginPath();
    const sr = this.app.project.settings.sampleRate;
    for (let i = 0; i <= w; i++) { const hz = 20 * 1000 ** (i / w); if (hz > sr / 2) break; const py = y(peqResponse(q, sr, hz)); if (i) g.lineTo(i, py); else g.moveTo(i, py); }
    g.stroke();
    c.setAttribute('aria-label', `Frequency response: ${[100, 1000, 10000].map((hz) => `${peqResponse(q, sr, hz).toFixed(1)} dB at ${hz} Hz`).join(', ')}`);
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
    if (this.graph) this.drawResponse(params);
    if (this.tempo) {
      const s = this.app.project.settings;
      const synced = (SYNCS[this.kind as AudioEffect['kind']] ?? []).flatMap((t) => { const v = syncedValue(fx as unknown as AudioEffect, t, s); return v === null ? [] : [`${effectInfo(this.kind).params.find((d) => d.id === t.param)?.label} ${+v.toFixed(3)} ${t.unit}`]; });
      const tempo = `${s.ruler?.bpm ?? 120} BPM, ${s.ruler?.beatsPerMeasure ?? 4}/${s.ruler?.beatNote ?? 4}`;
      this.tempo.textContent = synced.length ? `Synced to the project's ${tempo}: ${synced.join(', ')}.` : `Not synced: the typed values are used. The project's tempo is ${tempo}.`;
    }
    // The one Picture in Picture whose handles the preview shows is the one shown last.
    if (this.pip) this.app.pipTarget = this.pip;
    this.live?.set(this.app.prefs.livePreview);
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
    if (this.pip && this.app.pipTarget === this.pip) { this.app.pipTarget = null; this.app.changed(); }
    this.stopPick();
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

  /** `only`: these settings alone, without the closing hint (the text panel shows the others itself). */
  constructor(app: App, keys: KeyframeView, eventId: Id, edit: Edit, cancel: () => void, only?: readonly string[]) {
    this.app = app;
    this.keys = keys;
    this.eventId = eventId;
    this.editEvent = edit;
    const src = this.source()!;
    const info = GENERATOR_INFO[src.generator];
    const defaults = generatorDefaults(src.generator);
    const rows = info.params.filter((d) => !only || only.includes(d.id)).map((d) => {
      const c = paramControl(d, (v, final) => this.edit(d.label, (s, at) => {
        const r = writeParamsAt(s.params, s.anim, at, { [d.id]: v });
        return { ...s, params: r.params, ...(r.anim ? { anim: r.anim } : {}) };
      }, final), cancel, defaults[d.id], () => this.source()?.params ?? defaults);
      this.controls.set(d.id, c);
      return c.el;
    });
    this.animate = checkControl('Animate', isAnimatedIn(src.anim), (v) => this.setAnimated(v), 'Animate every value with keyframes (or check single values in the keyframe view)');
    this.el = h('div', { class: 'effect-editor' },
      h('div', { class: 'effect-panel' },
        h('div', { class: 'button-row wrap' },
          this.animate.el,
          h('span', { class: 'spacer' }),
          h('button', { type: 'button', title: 'Default values (at the cursor when animated)', onclick: () => this.edit(`Reset ${info.name}`, (s, at) => { const all = generatorDefaults(s.generator); const r = writeParamsAt(s.params, s.anim, at, only ? Object.fromEntries(only.map((id) => [id, all[id]])) : all); return { ...s, params: r.params, ...(r.anim ? { anim: r.anim } : {}) }; }, true) }, icon('reset', 14), 'Reset'),
        ),
        ...rows,
        only ? h('span') : h('p', { class: 'hint' }, `${info.name} is drawn at ${src.size ? `its own size, ${src.size[0]}×${src.size[1]} (kept from the project it came from)` : 'the project\'s frame size'}; place it with Pan/Crop and process it with effects like any picture.`),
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
        for (const d of GENERATOR_INFO[src.generator].params) if (animatable(d)) anim = animateParam(src.params, anim, d.id, e.offset, d);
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

