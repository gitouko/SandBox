/**
 * Video Preview with transport controls and direct manipulation: the
 * selected video event under the playhead shows its transform box. Moving,
 * scaling and rotating it edits the same Pan/Crop state as the Pan/Crop
 * window, keyframed by the same rules.
 *
 * 0.2.5: while an effect window shows a Picture in Picture (`app.pipTarget`),
 * its handles take the box's place and edit that effect's own settings. All
 * of this is drawn on a canvas above the picture, so no snapshot or render
 * ever has it.
 *
 * 0.3.3: while an effect window waits for a pick (`app.pickTarget`: the Secondary's eyedroppers and Select
 * effect range), a click or a dragged rectangle goes to it instead, with a crosshair; Esc gives it up.
 */

import { theme } from './theme.ts';
import { APP_VERSION, type App, type PreviewQuality } from '../app.ts';
import type { Project, VideoEvent } from '../core/model.ts';
import { animTime, eventEnd, findEvent, projectEnd, sourceSize } from '../core/model.ts';
import { updateEvent } from '../core/edit.ts';
import { fromObject, mapToFrame, mapToSource, panAt, placement, toObject, writePanAt, type ObjectTransform } from '../core/pancrop.ts';
import { videoLayers } from '../core/timeline.ts';
import { applyAffine, dragPip, invertAffine, pipHandles, pipOutline, type Affine, type PipHandle } from '../core/pipEdit.ts';
import type { Params } from '../core/params.ts';
import { frameAt, rateLabel } from '../core/time.ts';
import { formatRuler } from '../core/timing.ts';
import { h, icon, iconButton } from './dom.ts';
import { stepButton } from './stepButton.ts';
import { feedbackDialog } from './feedback.ts';

const HANDLE = 5;

function insideOf(c: readonly [number, number][], [x, y]: [number, number]): boolean {
  let inside = false;
  for (let i = 0, j = c.length - 1; i < c.length; j = i++) {
    if ((c[i][1] > y) !== (c[j][1] > y) && x < ((c[j][0] - c[i][0]) * (y - c[i][1])) / (c[j][1] - c[i][1]) + c[i][0]) inside = !inside;
  }
  return inside;
}
const PIP_LABEL = (h: PipHandle): string => `Picture in Picture: ${h === 'move' ? 'move' : h === 'rotate' ? 'turn' : 'shape'} on the preview`;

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

/** A Picture in Picture on the preview: its outline, handles and middle in display pixels, and the way back to its own pixels. */
interface PipGeometry {
  params: Params;
  size: [number, number];
  corners: [number, number][];
  handles: { handle: PipHandle; at: [number, number] }[];
  center: [number, number];
  back: Affine;
}
interface PipDrag {
  handle: PipHandle;
  /** The settings the drag began with; the latest patch (kept back while Live Preview is off). */
  params: Params;
  patch: Params;
  size: [number, number];
  back: Affine;
  p0: [number, number];
  center: [number, number];
  lastAngle: number;
  turned: number;
  /** Clockwise on screen is counterclockwise for the effect (a flipped picture). */
  mirrored: boolean;
  started: boolean;
}

export class PreviewView {
  readonly el: HTMLElement;
  private stage: HTMLElement;
  private readonly problem: HTMLElement;
  private overlay: HTMLCanvasElement;
  private og: CanvasRenderingContext2D;
  private timecode: HTMLElement;
  private stats: HTMLElement;
  private loopBtn: HTMLButtonElement;
  private playBtn: HTMLButtonElement;
  private stopBtn: HTMLButtonElement;
  /** Space bar mode (0.3.2): Play/Pause or Play/Stop, the same preference as in Settings. */
  private spaceBtn: HTMLButtonElement;
  private quality: HTMLSelectElement;
  private display: [number, number] = [0, 0];
  private drag: { handle: Handle; base: Project; geo: Geometry; p0: [number, number] } | null = null;
  private pipDrag: PipDrag | null = null;
  /** A pick being made (0.3.3): where it started and where the pointer is, in display pixels. */
  private pickDrag: { pointerId: number; from: [number, number]; to: [number, number] } | null = null;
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
  /** Opens Project Properties. */
  onProjectProperties: (() => void) | null = null;
  private statusBar: HTMLElement;
  /** Over a preview that fills the screen, where there may be no Esc. */
  private fullBar: HTMLElement;
  private fullPlay: HTMLButtonElement;
  private statusCells: Record<'project' | 'preview' | 'frame' | 'display', HTMLElement>;
  private toggles: Record<'grid' | 'safe' | 'compare' | 'full' | 'status', HTMLButtonElement>;

  constructor(app: App) {
    this.app = app;
    this.fxBtn = iconButton('fx', 'Video Output FX: effects on the whole project\'s finished picture', () => this.onOutputFx?.());
    this.extBtn = iconButton('monitor', 'External Video Preview: the picture in its own window, for a second display', () => this.onExternal?.());
    for (const b of [this.fxBtn, this.extBtn]) b.classList.add('toggle-btn');
    const tog = (name: string, title: string, run: () => void) => { const b = iconButton(name, title, run); b.classList.add('toggle-btn'); b.setAttribute('aria-pressed', 'false'); return b; };
    this.toggles = {
      grid: tog('grid', 'Grid overlay (preview only: never rendered or in snapshots)', () => app.setPref('previewGrid', !app.prefs.previewGrid)),
      safe: tog('safe', 'Safe areas: action safe (90 %) and title safe (80 %) (preview only)', () => app.setPref('previewSafeAreas', !app.prefs.previewSafeAreas)),
      compare: tog('compare', 'Before/after Video Output FX: the left half without them, the right half with them (preview only; the effects stay as they are)', () => { app.compareSplit = app.compareSplit ? 0 : 0.5; app.player.requestRender(); app.changed(); }),
      full: tog('fullscreen', 'Full screen preview (Esc leaves)', () => this.toggleFullscreen()),
      status: tog('stats', 'Show the status bar: project, preview and display sizes, the frame and the measured update rate', () => app.setPref('previewStatusBar', !app.prefs.previewStatusBar)),
    };
    const cell = (label: string) => h('span', { class: 'stat-cell', 'data-label': label });
    this.statusCells = { project: cell('Project'), preview: cell('Preview'), frame: cell('Frame'), display: cell('Display') };
    this.statusBar = h('div', { class: 'preview-statusbar', 'aria-label': 'Video Preview statistics' }, this.statusCells.project, this.statusCells.frame, this.statusCells.preview, this.statusCells.display);
    document.addEventListener('fullscreenchange', () => this.render());
    const glCanvas = app.compositor.canvas as HTMLCanvasElement;
    glCanvas.classList.add('preview-canvas');
    this.overlay = h('canvas', { class: 'preview-overlay', tabindex: '0', 'aria-label': 'Video preview. Drag the selected event to transform it.' });
    this.og = this.overlay.getContext('2d')!;
    this.problem = h('div', { class: 'preview-problem', role: 'alert', hidden: true });
    this.fullPlay = h('button', { type: 'button', onclick: () => app.player.toggle() }, 'Play');
    this.fullBar = h('div', { class: 'preview-full-bar', hidden: true, role: 'toolbar', 'aria-label': 'Full screen preview' },
      h('button', { type: 'button', title: 'Back to the editor (Esc)', onclick: () => this.toggleFullscreen() }, 'Back to the editor'), this.fullPlay);
    this.stage = h('div', { class: 'preview-stage' }, glCanvas, this.overlay, this.problem, this.fullBar);
    this.timecode = h('span', { class: 'timecode', 'aria-live': 'off' });
    this.stats = h('span', { class: 'preview-stats' });
    this.playBtn = iconButton('play', 'Play (Space)', () => app.player.toggle());
    this.quality = h('select', { class: 'quality', 'aria-label': 'Preview quality', title: 'Preview quality' },
      ...(['auto', 'full', 'half', 'quarter'] as const).map((q) => h('option', { value: q }, q === 'auto' ? 'Auto' : q === 'full' ? 'Full' : q === 'half' ? 'Half' : 'Quarter')));
    this.quality.addEventListener('change', () => app.setPref('previewQuality', this.quality.value as PreviewQuality));
    this.loopBtn = iconButton('loop', 'Loop playback of the time selection (Q)', () => app.setLoopPlayback(!app.loopPlayback));
    this.loopBtn.classList.add('toggle-btn');
    this.stopBtn = iconButton('stop', 'Stop: back to where playback started', () => app.stopPlayback());
    this.spaceBtn = iconButton('spacePause', '', () => app.setPref('spaceAction', app.prefs.spaceAction === 'stop' ? 'pause' : 'stop'));
    this.spaceBtn.classList.add('toggle-btn', 'space-mode');
    const transport = h('div', { class: 'transport' },
      iconButton('start', 'Go to start (Home)', () => app.seek(0)),
      stepButton(app, -1, 'Previous frame (Left)'),
      this.playBtn,
      this.stopBtn,
      stepButton(app, 1, 'Next frame (Right)'),
      iconButton('end', 'Go to end (End)', () => app.seek(projectEnd(app.project))),
      this.loopBtn,
      this.spaceBtn,
      this.timecode,
      h('span', { class: 'spacer' }),
      this.stats,
      this.quality,
    );
    this.el = h('section', { class: 'preview panel', 'aria-label': 'Video Preview' },
      h('header', { class: 'panel-title preview-title' }, h('span', {}, 'Video Preview'), h('span', { class: 'spacer' }),
        iconButton('properties', 'Project Properties…', () => this.onProjectProperties?.()),
        this.fxBtn,
        this.toggles.compare,
        this.extBtn,
        h('span', { class: 'sep' }),
        iconButton('camera', 'Copy Snapshot: the current frame at project resolution to the clipboard', () => this.onSnapshot?.(false)),
        iconButton('save', 'Save Snapshot to a PNG or JPEG file…', () => this.onSnapshot?.(true)),
        h('span', { class: 'sep' }),
        this.toggles.grid, this.toggles.safe, this.toggles.full, this.toggles.status),
      this.stage,
      transport,
      this.statusBar,
    );
    new ResizeObserver(() => this.layout()).observe(this.stage);
    this.overlay.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.overlay.addEventListener('pointermove', (e) => this.pointerMove(e));
    this.overlay.addEventListener('pointerup', (e) => this.pointerUp(e));
    this.overlay.addEventListener('pointercancel', () => { if (this.pickDrag) { this.pickDrag = null; this.drawOverlay(); } else if (this.pipDrag) this.cancelPip(); else if (this.drag) { this.drag = null; app.cancel(); } });
    this.overlay.addEventListener('lostpointercapture', () => { if (this.pickDrag) { this.pickDrag = null; this.drawOverlay(); } });
    // Esc gives up a drag of a Picture in Picture handle, or a pick that waits (0.3.3).
    window.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (this.pipDrag) { e.preventDefault(); e.stopPropagation(); this.cancelPip(); return; }
      if (this.filled) { e.preventDefault(); e.stopPropagation(); this.fill(false); return; }
      const pick = app.pickTarget;
      if (pick) { e.preventDefault(); e.stopPropagation(); this.pickDrag = null; app.pickTarget = null; pick.cancel(); app.changed(); }
    }, true);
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
    // The Display cell shows the new size at once (a resize is not a project change).
    this.renderStatus();
  }

  /** The preview over the whole page, where the browser has no full screen of its own for it (iPhone) or refuses. */
  private filled = false;

  private fill(on: boolean): void {
    this.filled = on;
    this.stage.classList.toggle('filled', on);
    this.render();
  }

  toggleFullscreen(): void {
    if (document.fullscreenElement) { void document.exitFullscreen().catch(() => {}); return; }
    if (this.filled) { this.fill(false); return; }
    if (!this.stage.requestFullscreen) { this.fill(true); return; }
    this.stage.requestFullscreen().catch(() => this.fill(true));
  }

  /** The status bar: what the project asks for, what the preview renders, what the screen shows, and what playback measured. */
  private renderStatus(): void {
    const app = this.app;
    const show = app.prefs.previewStatusBar;
    this.statusBar.hidden = !show;
    if (!show) return;
    const p = app.viewProject;
    const s = p.settings;
    const gl = app.compositor.canvas as HTMLCanvasElement;
    const pl = app.player;
    const scale = app.previewScale();
    const q = app.prefs.previewQuality;
    const fmt = app.compositor.usesFloatTargets ? 'RGBA16F' : 'RGBA8';
    this.statusCells.project.textContent = `${s.width}×${s.height}, ${rateLabel(s.rate)} fps`;
    this.statusCells.project.title = `Project: ${s.width}×${s.height} pixels, ${rateLabel(s.rate)} frames per second (progressive; SandBox has no interlaced processing), ${s.sampleRate} Hz audio`;
    this.statusCells.preview.textContent = `${gl.width}×${gl.height}${q === 'auto' ? ` (Auto ${Math.round(scale * 100)} %)` : ` (${q[0].toUpperCase()}${q.slice(1)})`}`;
    this.statusCells.preview.title = `Preview: the rendered picture is ${gl.width}×${gl.height} pixels (${Math.round(scale * 100)} % of the project), composited in ${fmt} and presented as 8-bit RGBA`;
    this.statusCells.frame.textContent = frameAt(app.time, s.rate).toLocaleString('en-US');
    const st = pl.stats;
    this.statusCells.frame.title = `Frame: the project frame at the cursor. Presented by SandBox: ${st.rendered} (repeated ${st.repeated}); superseded ${st.superseded}; failed ${st.failed}; skipped in playback ${st.skipped}; seeks ${st.seeks}; loop wraps ${st.loops}. These count pictures drawn into the preview, not what the monitor displayed.`;
    const dpr = window.devicePixelRatio || 1;
    const [w, hh] = this.display;
    const rate = pl.updateRate();
    this.statusCells.display.textContent = `${w}×${hh}${dpr !== 1 ? ` @${+dpr.toFixed(2)}×` : ''}${rate !== null ? `, ${rate.toFixed(1)} fps` : pl.playing ? ', measuring…' : ''}`;
    this.statusCells.display.title = `Display: the preview occupies ${w}×${hh} CSS pixels (${Math.round(w * dpr)}×${Math.round(hh * dpr)} device pixels). ${rate !== null ? `Playback presented ${rate.toFixed(1)} new frames per second over the last second (measured).` : 'The update rate is measured during playback.'} Last frame ${pl.lastRenderMs.toFixed(1)} ms; ${pl.droppedFrames} frames skipped since playback started.`;
  }

  /** Where this device's graphics can draw no picture at all (0.3.4): what still works, and what helps to fix it. */
  private renderProblem(): void {
    const { compositor } = this.app;
    const f = compositor.failure;
    if (this.problem.hidden === !f) return;
    this.problem.hidden = !f;
    if (!f) { this.problem.replaceChildren(); return; }
    const details = h('textarea', { readonly: true, rows: '5', spellcheck: 'false', 'aria-label': 'Graphics details' });
    details.value = [`SandBox ${APP_VERSION}`, `Browser: ${navigator.userAgent}`, ...compositor.describe()].join('\n');
    this.problem.replaceChildren(
      h('strong', {}, 'This device\'s graphics cannot draw the preview'),
      h('p', {}, f.stage === 'context' ? 'The browser gave SandBox no WebGL 2 graphics. Closing other tabs, or the browser, and coming back often helps.' : 'Its graphics driver refused a program every picture needs.'),
      h('p', {}, 'The timeline, sound, importing, saving and autosave work. Video renders and snapshots do not, until this is solved.'),
      h('div', { class: 'button-row' },
        f.stage === 'context' ? h('button', { type: 'button', onclick: () => location.reload() }, 'Reload') : h('button', { type: 'button', onclick: () => { this.app.retryGraphics(); } }, 'Try again'),
        h('button', { type: 'button', onclick: () => feedbackDialog(this.app) }, 'Report a Bug…')),
      h('details', {}, h('summary', {}, 'Details (nothing is sent anywhere)'), details));
  }

  render(): void {
    const app = this.app;
    const p = app.project;
    this.layout();
    this.renderProblem();
    this.renderStatus();
    const on = (b: HTMLButtonElement, v: boolean) => { b.classList.toggle('on', v); b.setAttribute('aria-pressed', String(v)); };
    on(this.toggles.grid, app.prefs.previewGrid);
    on(this.toggles.safe, app.prefs.previewSafeAreas);
    on(this.toggles.compare, app.compareSplit > 0);
    const full = document.fullscreenElement === this.stage || this.filled;
    on(this.toggles.full, full);
    this.fullBar.hidden = !full;
    this.fullPlay.textContent = this.app.player.active ? 'Pause' : 'Play';
    on(this.toggles.status, app.prefs.previewStatusBar);
    this.toggles.compare.disabled = !(p.outputEffects ?? []).some((f) => !f.bypass) && !app.compareSplit;
    this.timecode.textContent = formatRuler(app.time, p.settings);
    const outFx = (p.outputEffects ?? []).filter((f) => !f.bypass).length;
    this.fxBtn.classList.toggle('on', outFx > 0);
    this.fxBtn.title = `Video Output FX${outFx ? `: ${outFx} active` : ''}`;
    this.extBtn.classList.toggle('on', this.externalOpen());
    this.timecode.title = `Project ${p.settings.width}×${p.settings.height}, ${rateLabel(p.settings.rate)} fps`;
    const playing = app.player.playing;
    const stops = app.prefs.spaceAction === 'stop';
    this.playBtn.replaceChildren(icon(playing ? 'pause' : 'play'));
    this.playBtn.title = playing ? (stops ? 'Pause' : 'Pause (Space)') : 'Play (Space)';
    this.playBtn.setAttribute('aria-label', this.playBtn.title);
    this.stopBtn.disabled = !app.player.active;
    this.stopBtn.title = stops ? 'Stop: back to where playback started (Space)' : 'Stop: back to where playback started';
    this.stopBtn.setAttribute('aria-label', this.stopBtn.title);
    this.spaceBtn.replaceChildren(icon(stops ? 'spaceStop' : 'spacePause'));
    this.spaceBtn.classList.toggle('on', stops);
    this.spaceBtn.setAttribute('aria-pressed', String(stops));
    this.spaceBtn.title = stops
      ? 'Space bar: Play/Stop. Space stops playback and returns to where it started. Click for Play/Pause'
      : 'Space bar: Play/Pause. Space pauses where playback is. Click for Play/Stop (back to where playback started)';
    this.spaceBtn.setAttribute('aria-label', stops ? 'Space bar plays and stops' : 'Space bar plays and pauses');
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

  /** The open effect window's Picture in Picture as the preview shows it now; null when there is none to handle. */
  private pip(): PipGeometry | null {
    const app = this.app;
    const target = app.pipTarget;
    if (!target || app.player.playing) return null;
    const now = target.read();
    if (!now) return null;
    // With Live Preview off the picture waits for the drag's end; the handles show where it will be.
    const params = this.pipDrag ? { ...now.params, ...this.pipDrag.patch } : now.params;
    const [w, hh] = now.size;
    const k = this.display[0] / app.project.settings.width;
    const m = now.toFrame.map((v) => v * k) as unknown as Affine;
    const back = invertAffine(m);
    if (!back) return null;
    const put = (p: [number, number]) => applyAffine(m, p[0], p[1]);
    const corners = pipOutline(params, w, hh).map(put);
    const handles = pipHandles(params, w, hh).map((x) => ({ handle: x.handle, at: put(x.at) }));
    const center: [number, number] = [corners.reduce((a, c) => a + c[0], 0) / 4, corners.reduce((a, c) => a + c[1], 0) / 4];
    if (params.mode !== 'free-form') {
      const top: [number, number] = [(corners[0][0] + corners[1][0]) / 2, (corners[0][1] + corners[1][1]) / 2];
      const len = Math.hypot(top[0] - center[0], top[1] - center[1]);
      const dir: [number, number] = len > 0.5 ? [(top[0] - center[0]) / len, (top[1] - center[1]) / len] : [0, -1];
      handles.unshift({ handle: 'rotate', at: [top[0] + dir[0] * 22, top[1] + dir[1] * 22] });
    }
    return { params, size: now.size, corners, handles, center, back };
  }

  private pipHandleAt(g: PipGeometry, p: [number, number]): PipHandle | null {
    let best: { handle: PipHandle; d: number } | null = null;
    for (const { handle, at } of g.handles) { const d = Math.hypot(p[0] - at[0], p[1] - at[1]); if (d <= HANDLE + 4 && (!best || d < best.d)) best = { handle, d }; }
    return best?.handle ?? (insideOf(g.corners, p) ? 'move' : null);
  }

  private startPip(g: PipGeometry, handle: PipHandle, p: [number, number], pointerId: number): void {
    this.overlay.setPointerCapture(pointerId);
    this.pipDrag = {
      handle, params: g.params, patch: {}, size: g.size, back: g.back, p0: p, center: g.center, lastAngle: Math.atan2(p[1] - g.center[1], p[0] - g.center[0]), turned: 0,
      mirrored: g.back[0] * g.back[3] - g.back[1] * g.back[2] < 0, started: false,
    };
  }

  private movePip(p: [number, number], snap: boolean): void {
    const d = this.pipDrag!;
    if (!d.started && Math.hypot(p[0] - d.p0[0], p[1] - d.p0[1]) < 2) return;
    d.started = true;
    const a = Math.atan2(p[1] - d.center[1], p[0] - d.center[0]);
    let step = a - d.lastAngle;
    if (step > Math.PI) step -= 2 * Math.PI;
    if (step < -Math.PI) step += 2 * Math.PI;
    d.turned += (d.mirrored ? -step : step) * (180 / Math.PI);
    d.lastAngle = a;
    d.patch = dragPip(d.handle, d.params, d.size[0], d.size[1], applyAffine(d.back, d.p0[0], d.p0[1]), applyAffine(d.back, p[0], p[1]), d.turned, snap);
    if (this.app.prefs.livePreview) this.app.pipTarget?.edit(PIP_LABEL(d.handle), d.patch, false);
    else this.drawOverlay();
  }

  private endPip(): void {
    const d = this.pipDrag!;
    this.pipDrag = null;
    if (d.started && Object.keys(d.patch).length) this.app.pipTarget?.edit(PIP_LABEL(d.handle), d.patch, true);
    this.drawOverlay();
  }

  private cancelPip(): void {
    const d = this.pipDrag;
    this.pipDrag = null;
    if (d?.started && this.app.prefs.livePreview) this.app.pipTarget?.cancel();
    this.drawOverlay();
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

  /** Guides drawn over the picture only (never into it): the grid, safe areas, the comparison's divider. */
  private drawGuides(g: CanvasRenderingContext2D): void {
    const [w, hh] = this.display;
    const app = this.app;
    g.save();
    g.lineWidth = 1;
    if (app.prefs.previewGrid) {
      g.strokeStyle = 'rgba(229, 231, 234, 0.45)';
      g.beginPath();
      for (let k = 1; k < 3; k++) {
        const x = Math.round((w * k) / 3) + 0.5;
        const y = Math.round((hh * k) / 3) + 0.5;
        g.moveTo(x, 0); g.lineTo(x, hh);
        g.moveTo(0, y); g.lineTo(w, y);
      }
      g.stroke();
    }
    if (app.prefs.previewSafeAreas) {
      for (const [share, color] of [[0.9, theme.tint(0.8)], [0.8, 'rgba(224, 184, 76, 0.8)']] as const) {
        g.strokeStyle = color;
        g.strokeRect(Math.round((w * (1 - share)) / 2) + 0.5, Math.round((hh * (1 - share)) / 2) + 0.5, Math.round(w * share), Math.round(hh * share));
      }
    }
    if (app.compareSplit > 0) {
      const x = Math.round(w * app.compareSplit) + 0.5;
      g.strokeStyle = 'rgba(229, 231, 234, 0.9)';
      g.beginPath(); g.moveTo(x, 0); g.lineTo(x, hh); g.stroke();
      g.font = '11px sans-serif';
      g.fillStyle = 'rgba(0, 0, 0, 0.55)';
      g.fillRect(x - 60, 4, 56, 16); g.fillRect(x + 4, 4, 48, 16);
      g.fillStyle = '#e5e7ea';
      g.fillText('Before', x - 54, 16); g.fillText('After', x + 10, 16);
    }
    g.restore();
  }

  private drawOverlay(): void {
    const g = this.og;
    const dpr = window.devicePixelRatio || 1;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, this.overlay.width, this.overlay.height);
    this.drawGuides(g);
    if (this.app.pickTarget) { this.drawPick(g); return; }
    const pip = this.pip();
    if (pip) { this.drawPip(g, pip); return; }
    const geo = this.geometry();
    if (!geo) return;
    g.strokeStyle = theme.ink;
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

  /** A pick that waits (0.3.3): what to do, and the rectangle being dragged (dark under light, as BananaV's). */
  private drawPick(g: CanvasRenderingContext2D): void {
    const pick = this.app.pickTarget!;
    this.overlay.style.cursor = 'crosshair';
    g.save();
    g.font = '12px sans-serif';
    const text = pick.hint;
    const w = Math.min(this.display[0] - 8, g.measureText(text).width + 12);
    g.fillStyle = 'rgba(0, 0, 0, 0.72)';
    g.fillRect(4, 4, w, 20);
    g.fillStyle = '#e5e7ea';
    g.fillText(text, 10, 18, w - 12);
    const d = this.pickDrag;
    if (d && pick.mode === 'range' && Math.hypot(d.to[0] - d.from[0], d.to[1] - d.from[1]) >= 3) {
      const [x, y] = [Math.min(d.from[0], d.to[0]), Math.min(d.from[1], d.to[1])];
      const [rw, rh] = [Math.abs(d.to[0] - d.from[0]), Math.abs(d.to[1] - d.from[1])];
      for (const [color, width] of [['rgba(0, 0, 0, 0.8)', 3], ['#ffffff', 1.2]] as const) { g.strokeStyle = color; g.lineWidth = width; g.strokeRect(x, y, rw, rh); }
    }
    g.restore();
  }

  private drawPip(g: CanvasRenderingContext2D, pip: PipGeometry): void {
    g.save();
    g.lineWidth = 1.5;
    g.strokeStyle = '#e0b84c';
    g.beginPath();
    pip.corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
    const turn = pip.handles.find((x) => x.handle === 'rotate');
    if (turn) {
      g.beginPath();
      g.moveTo((pip.corners[0][0] + pip.corners[1][0]) / 2, (pip.corners[0][1] + pip.corners[1][1]) / 2);
      g.lineTo(...turn.at);
      g.stroke();
    }
    const [cx, cy] = pip.center;
    g.beginPath();
    g.moveTo(cx - 6, cy); g.lineTo(cx + 6, cy);
    g.moveTo(cx, cy - 6); g.lineTo(cx, cy + 6);
    g.stroke();
    for (const { handle, at } of pip.handles) {
      g.fillStyle = '#e5e7ea';
      g.beginPath();
      if (handle === 'rotate') g.arc(at[0], at[1], HANDLE, 0, Math.PI * 2);
      else g.rect(at[0] - HANDLE, at[1] - HANDLE, HANDLE * 2, HANDLE * 2);
      g.fill();
      g.stroke();
    }
    g.restore();
  }

  private local(e: PointerEvent): [number, number] {
    const r = this.overlay.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private inside(geo: Geometry, p: [number, number]): boolean {
    return insideOf(geo.corners, p);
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
    if (this.app.pickTarget) {
      if (this.pickDrag) return;
      this.overlay.setPointerCapture(e.pointerId);
      this.pickDrag = { pointerId: e.pointerId, from: p, to: p };
      this.drawOverlay();
      return;
    }
    const pip = this.pip();
    if (pip) {
      const handle = this.pipHandleAt(pip, p);
      if (handle) { this.startPip(pip, handle, p, e.pointerId); return; }
      // Beside it: a click selects another event, as ever, but never starts moving a picture.
      const id = this.eventAt(p);
      if (id && !this.app.selection.has(id)) this.app.select([id]);
      return;
    }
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
    if (this.pickDrag) { if (e.pointerId === this.pickDrag.pointerId) { this.pickDrag.to = p; this.drawOverlay(); } return; }
    if (this.app.pickTarget) { this.overlay.style.cursor = 'crosshair'; return; }
    if (this.pipDrag) { this.movePip(p, e.shiftKey); return; }
    const d = this.drag;
    const pip = d ? null : this.pip();
    if (pip) {
      const handle = this.pipHandleAt(pip, p);
      this.overlay.style.cursor = handle === 'move' ? 'move' : handle === 'rotate' ? 'grab' : handle ? 'nwse-resize' : 'default';
      return;
    }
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

  private pointerUp(e: PointerEvent): void {
    const pick = this.pickDrag;
    if (pick) {
      if (e.pointerId !== pick.pointerId) return;
      this.pickDrag = null;
      const target = this.app.pickTarget;
      const to = this.local(e);
      if (!target) { this.drawOverlay(); return; }
      // Into the frame's pixels; a point where the pointer hardly moved, or where one point is waited for.
      const k = this.display[0] / this.app.project.settings.width;
      const one = target.mode === 'point' || Math.hypot(to[0] - pick.from[0], to[1] - pick.from[1]) < 3;
      const a: [number, number] = one ? [to[0] / k, to[1] / k] : [pick.from[0] / k, pick.from[1] / k];
      const b: [number, number] = [to[0] / k, to[1] / k];
      this.app.pickTarget = null;
      this.overlay.style.cursor = 'default';
      target.done(a, b);
      this.app.changed();
      return;
    }
    if (this.pipDrag) { this.endPip(); return; }
    if (!this.drag) return;
    const label = this.drag.handle === 'move' ? 'Move picture' : this.drag.handle === 'rotate' ? 'Rotate picture' : 'Scale picture';
    this.drag = null;
    this.app.end(label);
  }
}
