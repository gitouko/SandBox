/**
 * Track FX and Output FX: an ordered effect chain that belongs to a video
 * track (its pre-compositing Track FX), an audio track (Audio Track FX) or
 * the project's output (Video Output FX). Their parameters are animated in
 * project time, so moving events never moves them.
 *
 * The window reuses the Event FX window's parts: the effect editor and the
 * keyframe view work on an event, so the chain is shown to them as an event
 * that starts at project time 0 (animation time = project time) and spans the
 * project; their edits are written back to the chain. Every change applies at
 * once and is one undo step per gesture, like Event FX.
 */

import type { App } from '../app.ts';
import type { Id, Project, Track, VideoEvent } from '../core/model.ts';
import { projectEnd } from '../core/model.ts';
import { setOutputEffects, setTrack } from '../core/edit.ts';
import { createEffect, effectInfo, isEffectKind, type Effect } from '../core/effects.ts';
import { AUDIO_EFFECT_KINDS, createAudioEffect, type AudioEffect } from '../core/audioEffects.ts';
import { componentsOf } from '../core/components.ts';
import { TICKS_PER_SECOND } from '../core/time.ts';
import { h, icon, iconButton } from './dom.ts';
import { EffectEditor, type ChainHost } from './effectEditor.ts';
import { FloatingWindow, paneSplitter } from './floatingWindow.ts';
import { KeyframeView, type Row } from './keyframes.ts';
import { showMenu } from './menu.ts';
import { paramRows, type ParamAccess } from './params.ts';

export type ChainOwner = { kind: 'track'; trackId: Id } | { kind: 'output' };

/** The id of the stand-in event the editors see. */
const HOST_ID = 'chain';

type AnyFx = Effect | AudioEffect;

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
  private cached: { chain: readonly AnyFx[]; length: number; ev: VideoEvent } | null = null;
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
    return o?.kind === 'track' ? p.tracks.find((t) => t.id === o.trackId) ?? null : null;
  }

  private audio(): boolean {
    return this.track()?.type === 'audio';
  }

  private chainOf(p: Project): readonly AnyFx[] {
    const o = this.owner;
    if (!o) return [];
    if (o.kind === 'output') return p.outputEffects ?? [];
    const t = p.tracks.find((x) => x.id === o.trackId);
    return (t?.type === 'audio' ? t.audioEffects : t?.videoEffects) ?? [];
  }

  private writeChain(p: Project, chain: readonly AnyFx[]): Project {
    const o = this.owner;
    if (!o) return p;
    if (o.kind === 'output') return setOutputEffects(p, chain as Effect[]);
    const t = p.tracks.find((x) => x.id === o.trackId);
    if (!t) return p;
    return setTrack(p, t.id, t.type === 'audio' ? { audioEffects: chain as AudioEffect[] } : { videoEffects: chain as Effect[] });
  }

  /** The chain as an event from project time 0 to past the project's end (animation time = project time). */
  private eventOf(p: Project): VideoEvent | null {
    if (!this.owner || (this.owner.kind === 'track' && !this.track(p))) return null;
    const chain = this.chainOf(p);
    const length = Math.max(60 * TICKS_PER_SECOND, projectEnd(p) + 10 * TICKS_PER_SECOND);
    if (this.cached && this.cached.chain === chain && this.cached.length === length) return this.cached.ev;
    const ev: VideoEvent = {
      id: HOST_ID, type: 'video', start: 0, length, offset: 0, groupId: null,
      source: { kind: 'generated', generator: 'solid-color', params: { color: [0, 0, 0, 0] } },
      panCrop: { keepAspect: true, keys: [{ time: 0, interp: 'linear', x: 0, y: 0, w: 1, h: 1, rotation: 0, flipH: false, flipV: false, crop: [0, 0, 0, 0] }] },
      effects: chain as Effect[], opacity: 1,
    };
    this.cached = { chain, length, ev };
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

  private ownerName(): string {
    if (this.owner?.kind === 'output') return 'Video Output FX';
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
    const structure = `${JSON.stringify(this.owner)}|${this.tab}|${chain.map((f) => `${f.id}:${f.kind}:${f.bypass ? 1 : 0}`).join()}`;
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
          remove: (id) => this.commit(`Remove ${effectInfo(chain.find((f) => f.id === id)?.kind ?? '').name}`, this.chainOf(this.app.project).filter((f) => f.id !== id)),
          where: this.owner?.kind === 'output' ? 'on the finished frame, in project time' : this.audio() ? 'on the track\'s sound before its volume, in project time' : 'on the track\'s picture before its level and compositing mode, in project time',
        };
        const fxId = this.tab;
        this.editor = new EffectEditor(this.app, this.keys, HOST_ID, fxId, (l, f, fin) => this.edit(l, f, fin), () => this.cancelEdit(), (dir) => this.move(fxId, dir), host);
        this.body.replaceChildren(this.editor.el);
      } else {
        this.body.replaceChildren(h('p', { class: 'hint' }, this.owner?.kind === 'output'
          ? 'Video Output FX process the finished frame of the whole project (after every track has been composited). Add an effect to begin.'
          : this.audio() ? 'Audio Track FX process the sum of this track\'s events before its volume. Add an effect to begin.'
            : 'Video Track FX process everything this track shows, before its level and compositing mode. Add an effect to begin.'));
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
    const items = chain.map((fx, i) => {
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
          { label: 'Move Earlier', key: 'Alt+Left', run: () => this.move(fx.id, -1), disabled: i === 0 },
          { label: 'Move Later', key: 'Alt+Right', run: () => this.move(fx.id, 1), disabled: i === chain.length - 1 },
          null,
          { label: fx.bypass ? 'Enable' : 'Bypass', run: () => this.commit(fx.bypass ? 'Enable effect' : 'Bypass effect', this.chainOf(this.app.project).map((f) => (f.id === fx.id ? { ...f, bypass: !f.bypass } : f))) },
          { label: 'Remove', run: () => this.commit(`Remove ${effectInfo(fx.kind).name}`, this.chainOf(this.app.project).filter((f) => f.id !== fx.id)) },
        ], b);
      });
      return b;
    });
    const add = h('button', { class: 'chain-add', type: 'button', title: 'Add an effect to the end of the chain' }, icon('plus', 14), 'Add');
    add.addEventListener('click', () => {
      const r = add.getBoundingClientRect();
      const kinds = this.audio() ? AUDIO_EFFECT_KINDS.map((k) => ({ id: k, name: effectInfo(k).name })) : componentsOf('video-fx').map((c) => ({ id: c.id, name: c.name }));
      showMenu(r.left, r.bottom + 2, kinds.map((k) => ({ label: k.name, run: () => this.add(k.id) })), add);
    });
    this.chainBar.replaceChildren(...items, add);
  }

  /** Adds an effect (with `params` over its defaults) to the end of the chain and selects it. */
  add(kind: string, params?: Record<string, unknown>): void {
    const fx: AnyFx = this.audio() ? createAudioEffect(kind as AudioEffect['kind'], params as never) : isEffectKind(kind) ? createEffect(kind, params as never) : (null as never);
    if (!fx) return;
    this.commit(`Add ${effectInfo(kind).name} (${this.ownerName()})`, [...this.chainOf(this.app.project), fx]);
    this.tab = fx.id;
    this.structure = '';
    this.render();
  }

  private move(id: Id, dir: -1 | 1): void {
    if (this.busy) return;
    const chain = [...this.chainOf(this.app.project)];
    const i = chain.findIndex((f) => f.id === id);
    if (i < 0 || i + dir < 0 || i + dir >= chain.length) return;
    [chain[i], chain[i + dir]] = [chain[i + dir], chain[i]];
    this.commit('Reorder effects', chain);
  }
}
