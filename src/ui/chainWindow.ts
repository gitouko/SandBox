/**
 * Track FX and Output FX: an ordered effect chain that belongs to a video
 * track (its pre-compositing Track FX), an audio track (Audio Track FX) or
 * the project's output (Video Output FX). Their parameters are animated in
 * project time, so moving events never moves them.
 *
 * 0.2.1 adds two owners: an audio event (Audio Event FX, animated in the
 * event's own time like video Event FX) and a media entry (video Media FX,
 * animated in media time: every event of the entry shows them at its source
 * position, before its Event FX and Pan/Crop).
 *
 * The window reuses the Event FX window's parts: the effect editor and the
 * keyframe view work on an event, so the chain is shown to them as an event
 * that starts at project time 0 (animation time = project time) and spans the
 * project; their edits are written back to the chain. Every change applies at
 * once and is one undo step per gesture, like Event FX.
 */

import type { App } from '../app.ts';
import type { Asset, AudioEvent, Id, Project, Track, VideoEvent } from '../core/model.ts';
import { entryName, findEvent, newId, projectEnd } from '../core/model.ts';
import { COMPOSITOR_INFO, COMPOSITOR_KINDS, compositorComponentId, compositorKindOf, createCompositor, type TrackCompositor } from '../core/compositors.ts';
import { isCompositingParent } from '../core/compositing.ts';
import type { Params } from '../core/params.ts';
import { addEventAudioEffects, setAssetEffects, setEventAudioEffects, setMasterEffects, setOutputEffects, setTrack } from '../core/edit.ts';
import { createEffect, effectInfo, isEffectKind, type Effect } from '../core/effects.ts';
import { AUDIO_EFFECT_KINDS, MASTER_AUDIO_FX, TRACK_AUDIO_FX, createAudioEffect, type AudioEffect } from '../core/audioEffects.ts';
import { componentsOf } from '../core/components.ts';
import { TICKS_PER_SECOND } from '../core/time.ts';
import { h, icon, iconButton } from './dom.ts';
import { EffectEditor, type ChainHost } from './effectEditor.ts';
import { FloatingWindow, paneSplitter } from './floatingWindow.ts';
import { KeyframeView, type Row } from './keyframes.ts';
import { showMenu } from './menu.ts';
import { paramRows, type ParamAccess } from './params.ts';
import { effectSpace, trackMatrix } from '../core/pipEdit.ts';
import { mediaInput, outputInput, trackInput } from '../core/pickInput.ts';

export type ChainOwner = { kind: 'track'; trackId: Id } | { kind: 'output' } | { kind: 'event'; eventId: Id } | { kind: 'media'; assetId: Id } | { kind: 'master' } | { kind: 'compositor'; trackId: Id };

/** A track's custom compositor shown to the editors as a one-effect chain (kind `compositor:<kind>`), one wrapper per compositor object. */
const wrapped = new WeakMap<TrackCompositor, readonly Effect[]>();
function compositorChain(c: TrackCompositor | undefined): readonly Effect[] {
  if (!c) return [];
  let w = wrapped.get(c);
  if (!w) { w = [{ ...c, kind: compositorComponentId(c.kind) } as unknown as Effect]; wrapped.set(c, w); }
  return w;
}
function compositorOf(fx: AnyFx | undefined): TrackCompositor | undefined {
  const kind = fx ? compositorKindOf(fx.kind) : null;
  if (!fx || !kind) return undefined;
  const c: TrackCompositor = { id: fx.id, kind, bypass: fx.bypass, params: fx.params as Params };
  if (fx.anim && Object.keys(fx.anim).length) c.anim = fx.anim;
  return c;
}

/** The id of the stand-in event the editors see. */
const HOST_ID = 'chain';

type AnyFx = Effect | AudioEffect;

/** Composite's id in the chain bar. */
const COMPOSITE = 'composite';

export class ChainWindow {
  readonly el: HTMLElement;
  private readonly app: App;
  private owner: ChainOwner | null = null;
  private tab: Id | null = null;
  private editor: EffectEditor | null = null;
  private structure = '';
  private chainBar: HTMLElement;
  private body: HTMLElement;
  private titleText: HTMLElement;
  private keys: KeyframeView;
  private win: FloatingWindow;
  private cached: { chain: readonly AnyFx[]; start: number; offset: number; length: number; ev: VideoEvent } | null = null;
  private base: Project | null = null;

  constructor(app: App) {
    this.app = app;
    this.titleText = h('span', { class: 'window-name' }, 'Track FX');
    const title = h('header', { class: 'window-title' }, icon('fx'), this.titleText, h('span', { class: 'spacer' }), iconButton('maximize', 'Maximize', () => this.win.toggleMaximize()), iconButton('close', 'Close', () => this.close()));
    this.chainBar = h('div', { class: 'fx-chain', role: 'tablist', 'aria-label': 'Effect chain' });
    this.body = h('div', { class: 'window-body effect-body' });
    this.keys = new KeyframeView(app, () => this.event(), (label, fn, final) => this.edit(label, fn, final), () => this.cancelEdit());
    this.keys.onCursor = () => this.editor?.update();
    this.el = h('section', { class: 'floating-window chain-window', role: 'dialog', 'aria-label': 'Track FX', hidden: true }, title, this.chainBar, this.body);
    this.el.append(paneSplitter(this.el, this.keys.el, 'chainWindow.keys'), this.keys.el);
    this.win = new FloatingWindow(this.el, title, 'chainWindow', [480, 380], () => {
      const width = Math.min(900, window.innerWidth - 32);
      const height = Math.min(640, window.innerHeight - 56);
      return { left: Math.max(16, (window.innerWidth - width) / 2), top: 60, width, height };
    });
    this.el.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key !== 'Escape') return;
      if (this.keys.cancelGesture(false) || this.editor?.cancelGesture()) return;
      this.close();
    });
  }

  get isOpen(): boolean {
    return !this.el.hidden;
  }

  open(owner: ChainOwner): void {
    if (this.base) return;
    this.owner = owner;
    this.tab = null;
    this.structure = '';
    this.el.hidden = false;
    this.win.apply();
    this.render();
  }

  close(): void {
    this.keys.cancelGesture(true);
    this.cancelEdit();
    this.editor?.destroy();
    this.editor = null;
    this.structure = '';
    this.el.hidden = true;
  }

  private track(p: Project = this.app.project): Track | null {
    const o = this.owner;
    return o?.kind === 'track' || o?.kind === 'compositor' ? p.tracks.find((t) => t.id === o.trackId) ?? null : null;
  }

  /** The audio event whose Audio Event FX are shown. */
  private audioEvent(p: Project = this.app.project): AudioEvent | null {
    const o = this.owner;
    if (o?.kind !== 'event') return null;
    const e = findEvent(p, o.eventId)?.event;
    return e?.type === 'audio' ? e : null;
  }

  /** The media entry whose Media FX are shown. */
  private asset(p: Project = this.app.project): Asset | null {
    const o = this.owner;
    return o?.kind === 'media' ? p.assets[o.assetId] ?? null : null;
  }

  private audio(): boolean {
    return this.track()?.type === 'audio' || this.owner?.kind === 'event' || this.owner?.kind === 'master';
  }

  private chainOf(p: Project): readonly AnyFx[] {
    const o = this.owner;
    if (!o) return [];
    if (o.kind === 'output') return p.outputEffects ?? [];
    if (o.kind === 'master') return p.master?.effects ?? [];
    if (o.kind === 'event') return this.audioEvent(p)?.effects ?? [];
    if (o.kind === 'media') return this.asset(p)?.effects ?? [];
    const t = p.tracks.find((x) => x.id === o.trackId);
    if (o.kind === 'compositor') return compositorChain(t?.compositor);
    return t?.type === 'audio' ? t.audioEffects ?? [] : [...(t?.videoEffects ?? []), ...(t?.postEffects ?? [])];
  }

  /** Where Composite sits in a video track's chain (how many effects run before it); null for chains without it. */
  private compositeAt(p: Project = this.app.project): number | null {
    const t = this.owner?.kind === 'track' ? this.track(p) : null;
    return t?.type === 'video' ? t.videoEffects?.length ?? 0 : null;
  }

  /** Writes a chain; `before` says how many of a video track's effects run before Composite (kept as it is when absent: new effects go where the chain ends). */
  private writeChain(p: Project, chain: readonly AnyFx[], before?: number): Project {
    const o = this.owner;
    if (!o) return p;
    if (o.kind === 'output') return setOutputEffects(p, chain as Effect[]);
    if (o.kind === 'master') return setMasterEffects(p, chain as AudioEffect[]);
    if (o.kind === 'event') return setEventAudioEffects(p, o.eventId, chain as AudioEffect[]);
    if (o.kind === 'media') return setAssetEffects(p, o.assetId, chain as Effect[]);
    const t = p.tracks.find((x) => x.id === o.trackId);
    if (!t) return p;
    if (o.kind === 'compositor') return setTrack(p, t.id, { compositor: compositorOf(chain[chain.length - 1]) });
    if (t.type === 'audio') return setTrack(p, t.id, { audioEffects: chain as AudioEffect[] });
    const after = new Set(t.postEffects?.map((fx) => fx.id));
    const at = before ?? (after.size ? chain.findIndex((fx) => after.has(fx.id)) : chain.length);
    return setTrack(p, t.id, { videoEffects: chain.slice(0, at < 0 ? chain.length : at) as Effect[], postEffects: chain.slice(at < 0 ? chain.length : at) as Effect[] });
  }

  /**
   * The chain as an event the editors can work on: for tracks and the output from project time 0
   * to past the project's end (animation time = project time); for an audio event, the event's
   * own span and clock; for a media entry, media time from 0 over the media's length.
   */
  private eventOf(p: Project): VideoEvent | null {
    const o = this.owner;
    if (!o || ((o.kind === 'track' || o.kind === 'compositor') && !this.track(p))) return null;
    let start = 0;
    let offset = 0;
    let length = Math.max(60 * TICKS_PER_SECOND, projectEnd(p) + 10 * TICKS_PER_SECOND);
    if (o.kind === 'event') {
      const e = this.audioEvent(p);
      if (!e) return null;
      ({ start, offset, length } = e);
    } else if (o.kind === 'media') {
      const a = this.asset(p);
      if (!a || a.kind !== 'video') return null;
      length = Math.max(60 * TICKS_PER_SECOND, a.duration);
    }
    const now = this.chainOf(p);
    const c = this.cached;
    // A video track's chain is put together from its two lists: the same effects are the same chain.
    const chain = c && c.chain.length === now.length && c.chain.every((fx, i) => fx === now[i]) ? c.chain : now;
    if (c && c.chain === chain && c.start === start && c.offset === offset && c.length === length) return c.ev;
    const ev: VideoEvent = {
      id: HOST_ID, type: 'video', start, length, offset, groupId: null,
      source: { kind: 'generated', generator: 'solid-color', params: { color: [0, 0, 0, 0] } },
      panCrop: { keepAspect: true, keys: [{ time: 0, interp: 'linear', x: 0, y: 0, w: 1, h: 1, rotation: 0, flipH: false, flipV: false, crop: [0, 0, 0, 0] }] },
      effects: chain as Effect[], opacity: 1,
    };
    this.cached = { chain, start, offset, length, ev };
    return ev;
  }

  private event(): VideoEvent | null {
    return this.eventOf(this.app.project);
  }

  /** One transaction per gesture, recomputed from the project as it was when it began. */
  private edit(label: string, fn: (e: VideoEvent) => VideoEvent, final: boolean): void {
    if (!this.base) {
      if (this.app.history.inTransaction) return;
      this.base = this.app.project;
      this.app.begin();
    }
    const ev = this.eventOf(this.base);
    if (ev) this.app.update(this.writeChain(this.base, fn(ev).effects));
    if (final) { this.base = null; this.app.end(label); }
  }

  private cancelEdit(): void {
    if (!this.base) return;
    this.base = null;
    this.app.cancel();
  }

  private commit(label: string, chain: readonly AnyFx[]): void {
    this.app.edit(label, (p) => this.writeChain(p, chain));
  }

  private get busy(): boolean {
    return !!this.editor?.busy || this.keys.busy || !!this.base;
  }

  /** The picture this chain works on at the cursor, for handles on the preview: the track's frame (moved by its Track Motion), the finished frame, or for Media FX the selected event that shows the media. */
  private space(): ReturnType<NonNullable<ChainHost['space']>> {
    const p = this.app.project;
    const size: [number, number] = [p.settings.width, p.settings.height];
    const o = this.owner;
    if (o?.kind === 'output') return { size, toFrame: [1, 0, 0, 1, 0, 0] };
    if (o?.kind === 'track' && !this.audio()) return { size, toFrame: trackMatrix(p, o.trackId, this.app.time) };
    if (o?.kind !== 'media') return null;
    const ref = this.app.focusEvent();
    return ref && ref.event.type === 'video' && ref.event.source.kind === 'media' && ref.event.source.assetId === o.assetId ? effectSpace(p, ref.event, ref.track.id, true, this.app.time) : null;
  }

  /** The picture one of this chain's effects gets at the cursor, drawn alone, for picks on the preview (0.3.3). */
  private input(fxId: Id): { project: Project; transparent: boolean } | null {
    const p = this.app.project;
    const o = this.owner;
    if (o?.kind === 'output') { const project = outputInput(p, fxId); return project && { project, transparent: false }; }
    if (o?.kind === 'track' && !this.audio()) { const project = trackInput(p, o.trackId, fxId); return project && { project, transparent: true }; }
    if (o?.kind !== 'media') return null;
    const ref = this.app.focusEvent();
    const project = ref ? mediaInput(p, o.assetId, ref.event.id, fxId) : null;
    return project && { project, transparent: true };
  }

  private ownerName(): string {
    if (this.owner?.kind === 'output') return 'Video Output FX';
    if (this.owner?.kind === 'master') return 'Master Audio FX';
    if (this.owner?.kind === 'compositor') { const t = this.track(); return `Custom Compositing${t ? `: ${t.name}` : ''}`; }
    if (this.owner?.kind === 'event') {
      const e = this.audioEvent();
      const a = e?.source.kind === 'media' ? this.app.project.assets[e.source.assetId] : undefined;
      return `Audio Event FX: ${a ? entryName(a) : 'event'}`;
    }
    if (this.owner?.kind === 'media') {
      const a = this.asset();
      return `Media FX: ${a ? entryName(a) : 'media'}`;
    }
    const t = this.track();
    return t ? `${t.type === 'audio' ? 'Audio' : 'Video'} Track FX: ${t.name}` : 'Track FX';
  }

  render(): void {
    if (this.el.hidden) return;
    const ev = this.event();
    const idle = !this.app.history.inTransaction && !this.busy;
    if (!ev) { if (idle) this.close(); return; }
    const chain = ev.effects;
    if (this.tab && !chain.some((f) => f.id === this.tab)) this.tab = null;
    if (!this.tab && chain.length) this.tab = chain[0].id;
    const structure = `${JSON.stringify(this.owner)}|${this.tab}|${this.compositeAt()}|${chain.map((f) => `${f.id}:${f.kind}:${f.bypass ? 1 : 0}`).join()}`;
    if (structure !== this.structure && idle) {
      this.structure = structure;
      this.titleText.textContent = this.ownerName();
      this.el.setAttribute('aria-label', this.ownerName());
      this.renderChain(chain);
      this.editor?.destroy();
      this.editor = null;
      if (this.tab) {
        const host: ChainHost = {
          event: () => this.event(),
          space: () => this.space(),
          input: (fxId) => this.input(fxId),
          remove: (id) => this.commit(`Remove ${effectInfo(chain.find((f) => f.id === id)?.kind ?? '').name}`, this.chainOf(this.app.project).filter((f) => f.id !== id)),
          where: this.owner?.kind === 'compositor' ? (this.track() && isCompositingParent(this.app.project, this.track()!.id) ? 'in place of the compositing mode: this track\'s picture guides its children\'s group, in project time (the track\'s Level mixes the result with the group)' : 'in place of the compositing mode: this track\'s picture guides the tracks below it, in project time (the track\'s Level mixes the result with them)')
            : this.owner?.kind === 'output' ? 'on the finished frame, in project time'
            : this.owner?.kind === 'master' ? 'on the project\'s whole sound (the Master Bus), before or after its faders, in project time'
            : this.owner?.kind === 'event' ? 'on this event\'s sound before its gain and fades, in the event\'s own time'
              : this.owner?.kind === 'media' ? 'on every event of this media, before its Event FX and Pan/Crop, in media time'
                : this.audio() ? 'on the track\'s sound before its volume, in project time'
                  : chain.findIndex((f) => f.id === this.tab) < (this.compositeAt() ?? chain.length) ? 'on the track\'s picture before its level and compositing mode, in project time' : 'after Composite: on the picture this track and everything below it make, in project time',
        };
        const fxId = this.tab;
        this.editor = new EffectEditor(this.app, this.keys, HOST_ID, fxId, (l, f, fin) => this.edit(l, f, fin), () => this.cancelEdit(), (dir) => this.move(fxId, dir), host);
        this.body.replaceChildren(this.editor.el);
      } else {
        this.body.replaceChildren(h('p', { class: 'hint' }, this.owner?.kind === 'compositor'
          ? 'Custom compositing replaces the track\'s compositing mode with a compositor: the track\'s picture (after its Track FX and Track Motion) guides what is below it — the tracks below, or a parent\'s children. Add one of SandBox\'s compositors to begin; removing it returns the track to its compositing mode.'
          : this.owner?.kind === 'output'
          ? 'Video Output FX process the finished frame of the whole project (after every track has been composited). Add an effect to begin.'
          : this.owner?.kind === 'master' ? 'Master Audio FX process the sum of every track, in order, before or after the master faders (Pre/Post FX in the Master Bus), and before the output safety stage. Renders include them. Add an effect to begin.'
          : this.owner?.kind === 'event' ? 'Audio Event FX process this event\'s sound, in order, before its gain and fades (and before Audio Track FX). Split parts with the same chain sound as one. Add an effect to begin.'
            : this.owner?.kind === 'media' ? 'Media FX process the picture of this media entry wherever it is used, before each event\'s Event FX and Pan/Crop. Their keyframes follow the media\'s own time. Add an effect to begin.'
              : this.audio() ? 'Audio Track FX process the sum of this track\'s events before its volume. Add an effect to begin.'
                : 'Video Track FX process everything this track shows, before its level and compositing mode; moved past Composite, they process the picture the track and everything below it make. Add an effect to begin.'));
      }
      this.keys.el.hidden = !chain.length;
      this.keys.setRows(this.rows(chain), this.tab ? `fx:${this.tab}` : '');
    }
    this.keys.sync();
    this.editor?.update();
  }

  private rows(chain: readonly Effect[]): Row[] {
    return chain.map((fx) => {
      const info = effectInfo(fx.kind);
      const access: ParamAccess = {
        id: `fx:${fx.id}`, kind: fx.kind, defs: info.params, defaults: info.defaults,
        get: (ev) => ev.effects.find((f) => f.id === fx.id) ?? null,
        put: (ev, params, anim) => ({ ...ev, effects: ev.effects.map((f) => {
          if (f.id !== fx.id) return f;
          const { anim: _a, ...rest } = f;
          return (anim && Object.keys(anim).length ? { ...rest, params, anim } : { ...rest, params }) as typeof f;
        }) }),
      };
      return { id: `fx:${fx.id}`, label: `${info.name}${fx.bypass ? ' (bypassed)' : ''}`, children: paramRows(access), open: this.tab === fx.id };
    });
  }

  private renderChain(chain: readonly Effect[]): void {
    const at = chain.length ? this.compositeAt() : null;
    const items: HTMLElement[] = chain.map((fx, i) => {
      const b = h('button', { class: `chain-item${this.tab === fx.id ? ' on' : ''}${fx.bypass ? ' bypassed' : ''}`, role: 'tab', type: 'button', 'aria-selected': String(this.tab === fx.id), 'data-id': fx.id, title: `${effectInfo(fx.kind).name}: Alt+Left/Right moves it in the chain; right-click for more` }, effectInfo(fx.kind).name);
      b.addEventListener('click', () => { if (this.busy) return; this.tab = fx.id; this.structure = ''; this.render(); });
      b.addEventListener('keydown', (ev) => {
        if (!ev.altKey || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.move(fx.id, ev.key === 'ArrowLeft' ? -1 : 1);
        requestAnimationFrame(() => (this.chainBar.querySelector(`[data-id="${fx.id}"]`) as HTMLElement | null)?.focus());
      });
      b.addEventListener('contextmenu', (ev) => {
        ev.preventDefault();
        showMenu(ev.clientX, ev.clientY, [
          { label: 'Move Earlier', key: 'Alt+Left', run: () => this.move(fx.id, -1), disabled: i === 0 && at !== 0 },
          { label: 'Move Later', key: 'Alt+Right', run: () => this.move(fx.id, 1), disabled: i === chain.length - 1 && at !== chain.length },
          null,
          { label: fx.bypass ? 'Enable' : 'Bypass', run: () => this.commit(fx.bypass ? 'Enable effect' : 'Bypass effect', this.chainOf(this.app.project).map((f) => (f.id === fx.id ? { ...f, bypass: !f.bypass } : f))) },
          { label: 'Remove', run: () => this.commit(`Remove ${effectInfo(fx.kind).name}`, this.chainOf(this.app.project).filter((f) => f.id !== fx.id)) },
        ], b);
      });
      return b;
    });
    if (at !== null) {
      // Composite, where the track's picture meets what is below it: moved like an effect (VEGAS's Composite button).
      const b = h('button', { class: 'chain-item fixed', type: 'button', 'data-id': COMPOSITE, title: 'Composite: effects before it work on this track\'s picture, effects after it on the picture this track and everything below it make. Alt+Left/Right moves it.' }, 'Composite');
      b.addEventListener('keydown', (ev) => {
        if (!ev.altKey || (ev.key !== 'ArrowLeft' && ev.key !== 'ArrowRight')) return;
        ev.preventDefault();
        ev.stopPropagation();
        this.moveComposite(ev.key === 'ArrowLeft' ? -1 : 1);
        requestAnimationFrame(() => (this.chainBar.querySelector(`[data-id="${COMPOSITE}"]`) as HTMLElement | null)?.focus());
      });
      const menu = (x: number, y: number) => showMenu(x, y, [
        { label: 'Move Composite Earlier', key: 'Alt+Left', run: () => this.moveComposite(-1), disabled: at === 0 },
        { label: 'Move Composite Later', key: 'Alt+Right', run: () => this.moveComposite(1), disabled: at === chain.length },
        null,
        { label: 'All Effects Before Composite', run: () => this.moveComposite(chain.length - at), disabled: at === chain.length },
        { label: 'All Effects After Composite', run: () => this.moveComposite(-at), disabled: at === 0 },
      ], b);
      b.addEventListener('click', () => { const r = b.getBoundingClientRect(); menu(r.left, r.bottom + 2); });
      b.addEventListener('contextmenu', (ev) => { ev.preventDefault(); menu(ev.clientX, ev.clientY); });
      items.splice(at, 0, b);
    }
    const add = h('button', { class: 'chain-add', type: 'button', title: 'Add an effect to the end of the chain' }, icon('plus', 14), 'Add');
    add.addEventListener('click', () => {
      const r = add.getBoundingClientRect();
      const event = this.owner?.kind === 'event';
      const kinds = this.owner?.kind === 'compositor' ? COMPOSITOR_KINDS.map((k) => ({ id: compositorComponentId(k), name: COMPOSITOR_INFO[k].name })) : this.audio() ? (event ? AUDIO_EFFECT_KINDS : this.owner?.kind === 'master' ? MASTER_AUDIO_FX : TRACK_AUDIO_FX).map((k) => ({ id: k, name: effectInfo(k).name })) : componentsOf('video-fx').map((c) => ({ id: c.id, name: c.name }));
      const items = kinds.map((k) => ({ label: k.name, run: () => this.add(k.id) }));
      // Audio Event FX: the same effect can go to every selected audio event at once (one undo step).
      const others = event ? this.app.selectedEvents().filter((e) => e.type === 'audio').map((e) => e.id) : [];
      const all = others.includes((this.owner as { eventId: Id }).eventId ?? '') && others.length > 1;
      showMenu(r.left, r.bottom + 2, all ? [
        ...items,
        null,
        { label: `Add to all ${others.length} selected audio events`, run: () => {}, items: kinds.map((k) => ({ label: k.name, run: () => this.addToSelected(k.id, others) })) },
      ] : items, add);
    });
    this.chainBar.replaceChildren(...items, add);
  }

  /** Adds an effect (with `params` over its defaults) to the end of the chain and selects it. */
  add(kind: string, params?: Record<string, unknown>): void {
    const ck = compositorKindOf(kind);
    if (this.owner?.kind === 'compositor') {
      // One compositor per track: adding replaces it.
      if (!ck) return;
      const c = createCompositor(ck, newId(), params as Params | undefined);
      this.commit(`Compositing mode: Custom (${COMPOSITOR_INFO[ck].name})`, compositorChain(c));
      this.tab = c.id;
      this.structure = '';
      this.render();
      return;
    }
    const fx: AnyFx = this.audio() ? createAudioEffect(kind as AudioEffect['kind'], params as never) : isEffectKind(kind) ? createEffect(kind, params as never) : (null as never);
    if (!fx) return;
    this.commit(`Add ${effectInfo(kind).name} (${this.ownerName()})`, [...this.chainOf(this.app.project), fx]);
    this.tab = fx.id;
    this.structure = '';
    this.render();
  }

  /** Adds one effect to the end of every listed audio event's chain (one undo step) and selects it here. */
  private addToSelected(kind: string, ids: readonly Id[]): void {
    const fx = createAudioEffect(kind as AudioEffect['kind']);
    this.app.edit(`Add ${effectInfo(kind).name} to ${ids.length} events`, (p) => addEventAudioEffects(p, ids, [fx]));
    const own = this.chainOf(this.app.project);
    this.tab = own[own.length - 1]?.id ?? null;
    this.structure = '';
    this.render();
  }

  private move(id: Id, dir: -1 | 1): void {
    if (this.busy) return;
    const chain = [...this.chainOf(this.app.project)];
    const i = chain.findIndex((f) => f.id === id);
    const at = this.compositeAt();
    // The step over Composite changes which side the effect is on, not the order.
    if (i >= 0 && at !== null && (dir > 0 ? i === at - 1 : i === at)) { this.moveComposite(dir > 0 ? -1 : 1); return; }
    if (i < 0 || i + dir < 0 || i + dir >= chain.length) return;
    [chain[i], chain[i + dir]] = [chain[i + dir], chain[i]];
    this.commit('Reorder effects', chain);
  }

  /** Moves Composite over `by` effects of a video track's chain. */
  private moveComposite(by: number): void {
    const at = this.compositeAt();
    const chain = this.chainOf(this.app.project);
    if (this.busy || at === null || at + by < 0 || at + by > chain.length) return;
    this.app.edit('Move Composite', (p) => this.writeChain(p, this.chainOf(p), at + by));
  }
}
