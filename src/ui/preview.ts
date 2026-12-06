/**
 * Video Preview with transport controls and direct manipulation: the
 * selected video event under the playhead shows its transform box. Moving,
 * scaling and rotating it edits the same Pan/Crop state as the Pan/Crop
 * window, keyframed by the same rules.
 */

import type { App, PreviewQuality } from '../app.ts';
import type { Project, VideoEvent } from '../core/model.ts';
import { animTime, eventEnd, findEvent, projectEnd, sourceSize } from '../core/model.ts';
import { updateEvent } from '../core/edit.ts';
import { fromObject, mapToFrame, mapToSource, panAt, placement, toObject, writePanAt, type ObjectTransform } from '../core/pancrop.ts';
import { videoLayers } from '../core/timeline.ts';
import { rateLabel } from '../core/time.ts';
import { formatRuler } from '../core/timing.ts';
import { h, icon, iconButton } from './dom.ts';

const HANDLE = 5;

type Handle = 'move' | 'rotate' | 'nw' | 'ne' | 'se' | 'sw' | 'n' | 'e' | 's' | 'w';

interface Geometry {
  event: VideoEvent;
  corners: [number, number][];
  center: [number, number];
  rotateAt: [number, number];
  obj: ObjectTransform;
  /** Display pixels per frame pixel. */
  k: number;
}

export class PreviewView {
  readonly el: HTMLElement;
  private stage: HTMLElement;
  private overlay: HTMLCanvasElement;
  private og: CanvasRenderingContext2D;
  private timecode: HTMLElement;
  private stats: HTMLElement;
  private loopBtn: HTMLButtonElement;
  private playBtn: HTMLButtonElement;
  private quality: HTMLSelectElement;
  private display: [number, number] = [0, 0];
  private drag: { handle: Handle; base: Project; geo: Geometry; p0: [number, number] } | null = null;
  private readonly app: App;
  /** Opens the Video Output FX. */
  onOutputFx: (() => void) | null = null;
  /** Opens or closes the External Video Preview. */
  onExternal: (() => void) | null = null;
  /** Copies (false) or saves (true) a snapshot of the current frame. */
  onSnapshot: ((save: boolean) => void) | null = null;
  externalOpen: () => boolean = () => false;
  private fxBtn: HTMLButtonElement;
  private extBtn: HTMLButtonElement;

  constructor(app: App) {
    this.app = app;
    this.fxBtn = iconButton('fx', 'Video Output FX: effects on the whole project\'s finished picture', () => this.onOutputFx?.());
    this.extBtn = iconButton('monitor', 'External Video Preview: the picture in its own window, for a second display', () => this.onExternal?.());
    for (const b of [this.fxBtn, this.extBtn]) b.classList.add('toggle-btn');
    const glCanvas = app.compositor.canvas as HTMLCanvasElement;
    glCanvas.classList.add('preview-canvas');
    this.overlay = h('canvas', { class: 'preview-overlay', tabindex: '0', 'aria-label': 'Video preview. Drag the selected event to transform it.' });
    this.og = this.overlay.getContext('2d')!;
    this.stage = h('div', { class: 'preview-stage' }, glCanvas, this.overlay);
    this.timecode = h('span', { class: 'timecode', 'aria-live': 'off' });
    this.stats = h('span', { class: 'preview-stats' });
    this.playBtn = iconButton('play', 'Play (Space)', () => app.player.toggle());
    this.quality = h('select', { class: 'quality', 'aria-label': 'Preview quality', title: 'Preview quality' },
      ...(['auto', 'full', 'half', 'quarter'] as const).map((q) => h('option', { value: q }, q === 'auto' ? 'Auto' : q === 'full' ? 'Full' : q === 'half' ? 'Half' : 'Quarter')));
    this.quality.addEventListener('change', () => app.setPref('previewQuality', this.quality.value as PreviewQuality));
    this.loopBtn = iconButton('loop', 'Loop playback of the time selection (Q)', () => app.setLoopPlayback(!app.loopPlayback));
    this.loopBtn.classList.add('toggle-btn');
    const transport = h('div', { class: 'transport' },
      iconButton('start', 'Go to start (Home)', () => app.seek(0)),
      iconButton('prev', 'Previous frame (Left)', () => app.step(-1)),
      this.playBtn,
      iconButton('stop', 'Stop and return to start', () => { app.player.pause(); app.seek(0); }),
      iconButton('next', 'Next frame (Right)', () => app.step(1)),
      iconButton('end', 'Go to end (End)', () => app.seek(projectEnd(app.project))),
      this.loopBtn,
      this.timecode,
      h('span', { class: 'spacer' }),
      this.stats,
      this.quality,
    );
    this.el = h('section', { class: 'preview panel', 'aria-label': 'Video Preview' },
      h('header', { class: 'panel-title preview-title' }, h('span', {}, 'Video Preview'), h('span', { class: 'spacer' }),
        this.fxBtn,
        iconButton('camera', 'Copy Snapshot: the current frame at project resolution to the clipboard', () => this.onSnapshot?.(false)),
        iconButton('save', 'Save Snapshot to a PNG or JPEG file…', () => this.onSnapshot?.(true)),
        this.extBtn),
      this.stage,
      transport,
    );
    new ResizeObserver(() => this.layout()).observe(this.stage);
    this.overlay.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.overlay.addEventListener('pointermove', (e) => this.pointerMove(e));
    this.overlay.addEventListener('pointerup', () => this.pointerUp());
    this.overlay.addEventListener('pointercancel', () => { if (this.drag) { this.drag = null; app.cancel(); } });
  }

  private layout(): void {
    const { width, height } = this.app.viewProject.settings;
    const r = this.stage.getBoundingClientRect();
    const k = Math.min((r.width - 8) / width, (r.height - 8) / height);
    const w = Math.max(1, Math.floor(width * k));
    const hh = Math.max(1, Math.floor(height * k));
    if (w === this.display[0] && hh === this.display[1]) return;
    this.display = [w, hh];
    const gl = this.app.compositor.canvas as HTMLCanvasElement;
    for (const c of [gl, this.overlay]) {
      c.style.width = `${w}px`;
      c.style.height = `${hh}px`;
    }
    const dpr = window.devicePixelRatio || 1;
    this.overlay.width = Math.round(w * dpr);
    this.overlay.height = Math.round(hh * dpr);
    this.app.previewPixels = [w * dpr, hh * dpr];
    this.app.player.requestRender();
    this.drawOverlay();
  }

  render(): void {
    const app = this.app;
    const p = app.project;
    this.layout();
    this.timecode.textContent = formatRuler(app.time, p.settings);
    const outFx = (p.outputEffects ?? []).filter((f) => !f.bypass).length;
    this.fxBtn.classList.toggle('on', outFx > 0);
    this.fxBtn.title = `Video Output FX${outFx ? `: ${outFx} active` : ''}`;
    this.extBtn.classList.toggle('on', this.externalOpen());
    this.timecode.title = `Project ${p.settings.width}×${p.settings.height}, ${rateLabel(p.settings.rate)} fps`;
    const playing = app.player.playing;
    this.playBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
    this.playBtn.title = playing ? 'Pause (Space)' : 'Play (Space)';
    this.playBtn.setAttribute('aria-label', this.playBtn.title);
    this.quality.value = app.prefs.previewQuality;
    const scale = app.previewScale();
    this.stats.textContent = `${Math.round(p.settings.width * scale)}×${Math.round(p.settings.height * scale)}  ${app.player.lastRenderMs.toFixed(1)} ms${playing && app.player.droppedFrames ? `  ${app.player.droppedFrames} dropped` : ''}${playing && app.player.audioMissing ? '  preparing audio…' : ''}`;
    this.stats.title = playing && app.player.audioMissing ? 'Some audio is still being decoded or pitch-processed; that part plays silent until it is ready. Renders always wait for it.' : '';
    const looping = app.loopPlayback;
    this.loopBtn.classList.toggle('on', looping);
    this.loopBtn.setAttribute('aria-pressed', String(looping));
    this.loopBtn.title = app.timeSelection ? 'Loop playback of the time selection (Q)' : 'Loop playback (Q): make a time selection on the ruler first';
    this.drawOverlay();
  }

  // Direct manipulation

  private geometry(): Geometry | null {
    const app = this.app;
    const focus = app.focusEvent();
    if (!focus || app.player.playing) return null;
    const e = focus.event as VideoEvent;
    const t = app.time;
    if (t < e.start || t >= eventEnd(e)) return null;
    const p = app.project;
    const frame: [number, number] = [p.settings.width, p.settings.height];
    const src = sourceSize(p, e);
    const state = panAt(e.panCrop, animTime(e, t), src);
    const pl = placement(state, src, frame, e.panCrop.keepAspect);
    const k = this.display[0] / frame[0];
    const [l, tp, r, b] = pl.limits;
    const corners = ([[l, tp], [r, tp], [r, b], [l, b]] as [number, number][]).map(([x, y]) => {
      const [fx, fy] = mapToFrame(pl, x, y);
      return [fx * k, fy * k] as [number, number];
    });
    const center: [number, number] = [(corners[0][0] + corners[2][0]) / 2, (corners[0][1] + corners[2][1]) / 2];
    const topMid: [number, number] = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2];
    const dx = topMid[0] - center[0];
    const dy = topMid[1] - center[1];
    const len = Math.hypot(dx, dy) || 1;
    const rotateAt: [number, number] = [topMid[0] + (dx / len) * 22, topMid[1] + (dy / len) * 22];
    return { event: e, corners, center, rotateAt, obj: toObject(state, src, frame, e.panCrop.keepAspect), k };
  }

  private handles(g: Geometry): { handle: Handle; at: [number, number] }[] {
    const [a, b, c, d] = g.corners;
    const mid = (p: [number, number], q: [number, number]): [number, number] => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
    const list: { handle: Handle; at: [number, number] }[] = [
      { handle: 'rotate', at: g.rotateAt },
      { handle: 'nw', at: a }, { handle: 'ne', at: b }, { handle: 'se', at: c }, { handle: 'sw', at: d },
    ];
    if (!g.event.panCrop.keepAspect) list.push({ handle: 'n', at: mid(a, b) }, { handle: 'e', at: mid(b, c) }, { handle: 's', at: mid(c, d) }, { handle: 'w', at: mid(d, a) });
    return list;
  }

  private drawOverlay(): void {
    const g = this.og;
    const dpr = window.devicePixelRatio || 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    const geo = this.geometry();
    if (!geo) return;
    g.strokeStyle = '#769ddc';
    g.lineWidth = 1.5;
    g.beginPath();
    geo.corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
    const top: [number, number] = [(geo.corners[0][0] + geo.corners[1][0]) / 2, (geo.corners[0][1] + geo.corners[1][1]) / 2];
    g.beginPath();
    g.moveTo(...top);
    g.lineTo(...geo.rotateAt);
    g.stroke();
    g.beginPath();
    g.moveTo(geo.center[0] - 6, geo.center[1]);
    g.lineTo(geo.center[0] + 6, geo.center[1]);
    g.moveTo(geo.center[0], geo.center[1] - 6);
    g.lineTo(geo.center[0], geo.center[1] + 6);
    g.stroke();
    for (const { handle, at } of this.handles(geo)) {
      g.fillStyle = '#e5e7ea';
      g.beginPath();
      if (handle === 'rotate') g.arc(at[0], at[1], HANDLE, 0, Math.PI * 2);
      else g.rect(at[0] - HANDLE, at[1] - HANDLE, HANDLE * 2, HANDLE * 2);
      g.fill();
      g.stroke();
    }
  }

  private local(e: PointerEvent): [number, number] {
    const r = this.overlay.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private inside(geo: Geometry, [x, y]: [number, number]): boolean {
    let inside = false;
    const c = geo.corners;
    for (let i = 0, j = 3; i < 4; j = i++) {
      if ((c[i][1] > y) !== (c[j][1] > y) && x < ((c[j][0] - c[i][0]) * (y - c[i][1])) / (c[j][1] - c[i][1]) + c[i][0]) inside = !inside;
    }
    return inside;
  }

  private handleAt(geo: Geometry, p: [number, number]): Handle | null {
    for (const { handle, at } of this.handles(geo)) if (Math.hypot(p[0] - at[0], p[1] - at[1]) <= HANDLE + 3) return handle;
    return this.inside(geo, p) ? 'move' : null;
  }

  /** Topmost visible event under a display point, for click-to-select. */
  private eventAt([x, y]: [number, number]): string | null {
    const p = this.app.project;
    const frame: [number, number] = [p.settings.width, p.settings.height];
    const k = this.display[0] / frame[0];
    const fx = x / k;
    const fy = y / k;
    const t = this.app.time;
    const stacks = videoLayers(p, t);
    for (let i = stacks.length - 1; i >= 0; i--) {
      for (let j = stacks[i].layers.length - 1; j >= 0; j--) {
        const e = stacks[i].layers[j].event;
        const pl = placement(panAt(e.panCrop, animTime(e, t), sourceSize(p, e)), sourceSize(p, e), frame, e.panCrop.keepAspect);
        const [qx, qy] = mapToSource(pl, fx, fy);
        const [l, tp, r, b] = pl.limits;
        if (fx >= pl.clip[0] && fx < pl.clip[2] && fy >= pl.clip[1] && fy < pl.clip[3] && qx >= l && qx < r && qy >= tp && qy < b) return e.id;
      }
    }
    return null;
  }

  private pointerDown(e: PointerEvent): void {
    if (e.button !== 0) return;
    const p = this.local(e);
    let geo = this.geometry();
    let handle = geo ? this.handleAt(geo, p) : null;
    if (!handle) {
      const id = this.eventAt(p);
      if (!id) { this.app.clearSelection(); return; }
      this.app.select([id]);
      geo = this.geometry();
      handle = 'move';
    }
    if (!geo) return;
    this.overlay.setPointerCapture(e.pointerId);
    this.app.begin();
    this.drag = { handle, base: this.app.project, geo, p0: p };
  }

  private pointerMove(e: PointerEvent): void {
    const p = this.local(e);
    const d = this.drag;
    if (!d) {
      const geo = this.geometry();
      const handle = geo ? this.handleAt(geo, p) : null;
      this.overlay.style.cursor = handle === 'move' ? 'move' : handle === 'rotate' ? 'grab' : handle ? 'nwse-resize' : 'default';
      return;
    }
    const { geo, p0 } = d;
    const o0 = geo.obj;
    const k = geo.k;
    let o: ObjectTransform = { ...o0 };
    const c = geo.center;
    if (d.handle === 'move') {
      o.x = o0.x + (p[0] - p0[0]) / k;
      o.y = o0.y + (p[1] - p0[1]) / k;
    } else if (d.handle === 'rotate') {
      const a0 = Math.atan2(p0[1] - c[1], p0[0] - c[0]);
      const a1 = Math.atan2(p[1] - c[1], p[0] - c[0]);
      let r = o0.rotation + ((a1 - a0) * 180) / Math.PI;
      if (e.shiftKey) r = Math.round(r / 15) * 15;
      o.rotation = Math.round(r * 100) / 100;
    } else {
      // Scale about the object's center, measured along the object's own axes.
      const rad = (-o0.rotation * Math.PI) / 180;
      const toLocal = (q: [number, number]) => {
        const dx = q[0] - c[0];
        const dy = q[1] - c[1];
        return [dx * Math.cos(rad) - dy * Math.sin(rad), dx * Math.sin(rad) + dy * Math.cos(rad)];
      };
      const l0 = toLocal(p0);
      const l1 = toLocal(p);
      const ratio = (a: number, b: number) => (Math.abs(a) < 1 ? 1 : Math.max(0.01, Math.abs(b) / Math.abs(a)));
      if (d.handle === 'e' || d.handle === 'w') o.scaleX = o0.scaleX * ratio(l0[0], l1[0]);
      else if (d.handle === 'n' || d.handle === 's') o.scaleY = o0.scaleY * ratio(l0[1], l1[1]);
      else {
        const s = ratio(Math.hypot(l0[0], l0[1]), Math.hypot(l1[0], l1[1]));
        o = { ...o, scaleX: o0.scaleX * s, scaleY: o0.scaleY * s };
      }
    }
    const app = this.app;
    const ref = findEvent(d.base, geo.event.id);
    if (!ref) return;
    const ev = ref.event as VideoEvent;
    const frame: [number, number] = [d.base.settings.width, d.base.settings.height];
    const src = sourceSize(d.base, ev);
    const at = animTime(ev, app.time);
    const prev = panAt(ev.panCrop, at, src);
    const next = fromObject(o, prev, src, frame, ev.panCrop.keepAspect);
    app.update(updateEvent<VideoEvent>(d.base, ev.id, (x) => ({ ...x, panCrop: writePanAt(x.panCrop, at, next, src) })));
  }

  private pointerUp(): void {
    if (!this.drag) return;
    const label = this.drag.handle === 'move' ? 'Move picture' : this.drag.handle === 'rotate' ? 'Rotate picture' : 'Scale picture';
    this.drag = null;
    this.app.end(label);
  }
}
