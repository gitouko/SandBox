/**
 * Pan/Crop workspace for one video event: the current source frame with the
 * box over it, numeric properties, and the keyframe strip.
 *
 * The workspace camera (zoom and pan) is view state only and never changes
 * the event. Each pointer gesture captures, when it begins, the event, the
 * animation time, the starting Pan/Crop state and the screen-to-source
 * mapping, and works from those alone; so resizing the box, a re-render or a
 * selection change cannot alter how the rest of the gesture is interpreted.
 * A gesture is one undo step; canceling it (Esc, pointer cancel) restores the
 * state from before it. The DOM is built once and updated in place, so the
 * elements a gesture runs on survive the re-renders its own edits cause.
 */

import type { App } from '../app.ts';
import type { Id, PanCrop, Project, VideoEvent } from '../core/model.ts';
import { animTime, eventEnd, findEvent, sourceSize } from '../core/model.ts';
import { updateEvent } from '../core/edit.ts';
import { addKey, defaultPanCrop, evalPan, keyIndexAt, moveKey, removeKey, setKeyInterp, setPanAt, type PanState } from '../core/pancrop.ts';
import { formatTimecode, snapToFrame, ticksToSeconds } from '../core/time.ts';
import { SUPERSEDED } from '../media/frames.ts';
import { store } from '../persist/store.ts';
import { rasterizeText } from '../render/text.ts';
import { checkControl, h, icon, iconButton, numberControl, type NumberControl } from './dom.ts';

type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
type Pt = [number, number];

/** Local direction of each resize handle: x right, y down, in the box's own frame. */
const DIRS: Record<Handle, Pt> = { n: [0, -1], s: [0, 1], e: [1, 0], w: [-1, 0], ne: [1, -1], nw: [-1, -1], se: [1, 1], sw: [-1, 1] };
const HANDLE_PX = 4.5;
const ROTATE_PX = 26;
const SNAP_PX = 8;
const MIN_SIZE = 1;
const MAX_FRAME_SIDE = 1920;

const isQuarter = (deg: number) => {
  const r = ((deg % 90) + 90) % 90;
  return r < 1e-6 || 90 - r < 1e-6;
};

interface Camera { zoom: number; cx: number; cy: number }

interface Tools { grid: boolean; snap: boolean; fromCenter: boolean; axis: 'free' | 'x' | 'y' }

let tools: Tools = { grid: true, snap: true, fromCenter: true, axis: 'free' };
void store.loadPref<Partial<Tools>>('pancropTools').then((t) => { if (t) tools = { ...tools, ...t }; }).catch(() => {});

type Gesture =
  | { kind: 'box'; mode: 'move' | 'rotate' | Handle; pointerId: number; at: number; s0: PanState; toSource: (x: number, y: number) => Pt; p0: Pt; lastAngle: number; turned: number }
  | { kind: 'pan'; pointerId: number; cam0: Camera; x0: number; y0: number };

export class PanCropEditor {
  readonly el: HTMLElement;
  readonly eventId: Id;
  private readonly app: App;
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private camera: Camera = { zoom: 1, cx: 0, cy: 0 };
  /** The camera follows the box until the user zooms or pans. */
  private autoFit = true;
  private gesture: Gesture | null = null;
  /** Project at the start of the edit in progress (gesture, scrub or typed value). */
  private liveBase: Project | null = null;
  private fields: Record<'x' | 'y' | 'w' | 'h' | 'rotation' | 'opacity' | 'zoom' | 'cropL' | 'cropT' | 'cropR' | 'cropB', NumberControl>;
  private checks: Record<'keepAspect' | 'flipH' | 'flipV' | 'lock' | 'grid' | 'snap' | 'center', { el: HTMLElement; set(v: boolean): void }>;
  private axisButtons: Record<Tools['axis'], HTMLButtonElement>;
  private keyArea: HTMLElement;
  private keySig = '';
  private keyDragging = false;
  private sourceInfo: HTMLElement;
  private zoomLabel: HTMLElement;
  private snapGuides: { x: number | null; y: number | null } = { x: null, y: null };
  private frame: { key: string; bmp: ImageBitmap } | null = null;
  private frameRequest = '';
  private drawQueued = false;
  private spaceDown = false;
  private resize: ResizeObserver;
  private destroyed = false;

  constructor(app: App, eventId: Id) {
    this.app = app;
    this.eventId = eventId;
    this.canvas = h('canvas', { class: 'pancrop-canvas', tabindex: '0', 'aria-label': 'Pan/Crop workspace: drag the box to move it, its handles to resize, the round handle to rotate; drag elsewhere or scroll to pan and zoom' });
    this.g = this.canvas.getContext('2d')!;
    const ev = this.event()!;
    const st = this.state(ev).state;
    // Each field edits the state at the cursor as it was when the edit began.
    const setAt = (label: string, patch: (s: PanState, v: number) => Partial<PanState>) => (v: number, final: boolean) =>
      this.edit(label, (e, at) => {
        const s0 = evalPan(e.panCrop, at);
        return { ...e, panCrop: setPanAt(e.panCrop, at, { ...s0, ...patch(s0, v) }) };
      }, final);
    const crop = (i: number) => setAt('Crop', (s0, v) => {
      const c = [...s0.crop] as PanState['crop'];
      c[i] = v / 100;
      return { crop: c };
    });
    const lock = () => this.app.prefs.lockAspect;
    this.fields = {
      x: numberControl('X', st.x, { step: 1, digits: 2, unit: 'px', onInput: setAt('Pan/Crop position', (_s, v) => ({ x: v })) }),
      y: numberControl('Y', st.y, { step: 1, digits: 2, unit: 'px', onInput: setAt('Pan/Crop position', (_s, v) => ({ y: v })) }),
      w: numberControl('Width', st.w, { step: 1, min: MIN_SIZE, digits: 2, unit: 'px', onInput: setAt('Pan/Crop size', (s0, v) => (lock() ? { w: v, h: Math.max(MIN_SIZE, (v * s0.h) / s0.w) } : { w: v })) }),
      h: numberControl('Height', st.h, { step: 1, min: MIN_SIZE, digits: 2, unit: 'px', onInput: setAt('Pan/Crop size', (s0, v) => (lock() ? { h: v, w: Math.max(MIN_SIZE, (v * s0.w) / s0.h) } : { h: v })) }),
      rotation: numberControl('Angle', st.rotation, { step: 0.5, digits: 2, unit: '°', onInput: setAt('Pan/Crop rotation', (_s, v) => ({ rotation: v })) }),
      opacity: numberControl('Opacity', ev.opacity * 100, { step: 1, min: 0, max: 100, digits: 1, unit: '%', onInput: (v, f) => this.edit('Event opacity', (e) => ({ ...e, opacity: v / 100 }), f) }),
      zoom: numberControl('Zoom', 100, { step: 1, min: 1, max: 6400, digits: 1, unit: '%', onInput: (v) => this.setZoom(v / 100) }),
      cropL: numberControl('Left', st.crop[0] * 100, { step: 0.1, min: 0, max: 100, digits: 2, unit: '%', onInput: crop(0) }),
      cropT: numberControl('Top', st.crop[1] * 100, { step: 0.1, min: 0, max: 100, digits: 2, unit: '%', onInput: crop(1) }),
      cropR: numberControl('Right', st.crop[2] * 100, { step: 0.1, min: 0, max: 100, digits: 2, unit: '%', onInput: crop(2) }),
      cropB: numberControl('Bottom', st.crop[3] * 100, { step: 0.1, min: 0, max: 100, digits: 2, unit: '%', onInput: crop(3) }),
    };
    const flip = (key: 'flipH' | 'flipV', label: string) => checkControl(label, st[key], (v) => setAt(label, () => ({ [key]: v }))(0, true));
    const tool = (key: 'grid' | 'snap' | 'fromCenter', label: string, title: string) => checkControl(label, tools[key], (v) => { tools = { ...tools, [key]: v }; this.saveTools(); this.requestDraw(); }, title);
    this.checks = {
      keepAspect: checkControl('Maintain aspect ratio', ev.panCrop.keepAspect, (v) => this.edit('Maintain aspect ratio', (e) => ({ ...e, panCrop: { ...e.panCrop, keepAspect: v } }), true), 'Fit the box inside the frame (letterboxed) instead of stretching it to the frame'),
      flipH: flip('flipH', 'Flip horizontal'),
      flipV: flip('flipV', 'Flip vertical'),
      lock: checkControl('Lock box aspect', app.prefs.lockAspect, (v) => app.setPref('lockAspect', v), 'Width and height change together (Shift inverts while dragging)'),
      grid: tool('grid', 'Grid', 'Show a grid in source pixels'),
      snap: tool('snap', 'Snap', 'Snap the box to the source edges and center while moving'),
      center: tool('fromCenter', 'Resize from center', 'Resize symmetrically around the center (Alt inverts while dragging)'),
    };
    const axisBtn = (axis: Tools['axis'], label: string, title: string) => {
      const b = h('button', { type: 'button', class: 'seg', title, 'aria-pressed': String(tools.axis === axis) }, label);
      b.addEventListener('click', () => { tools = { ...tools, axis }; this.saveTools(); this.syncTools(); });
      return b;
    };
    this.axisButtons = { free: axisBtn('free', 'Free', 'Move in any direction'), x: axisBtn('x', 'X', 'Move horizontally only'), y: axisBtn('y', 'Y', 'Move vertically only') };
    this.zoomLabel = h('span', { class: 'hint' });
    this.sourceInfo = h('span', { class: 'hint' });
    this.keyArea = h('div', { class: 'keyframes' });

    const section = (title: string, ...children: (HTMLElement | null)[]) => h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, title), ...children);
    const src = sourceSize(app.project, ev);
    const props = h('div', { class: 'pancrop-props' },
      section('Position', this.fields.x.el, this.fields.y.el, this.fields.w.el, this.fields.h.el, this.checks.lock.el),
      section('Rotation', this.fields.rotation.el),
      section('Crop', this.fields.cropL.el, this.fields.cropT.el, this.fields.cropR.el, this.fields.cropB.el),
      section('Source', this.checks.keepAspect.el, this.checks.flipH.el, this.checks.flipV.el, this.fields.opacity.el, this.sourceInfo),
      section('Workspace', this.fields.zoom.el, this.checks.grid.el, this.checks.snap.el, this.checks.center.el),
      h('div', { class: 'button-row wrap' },
        h('button', { type: 'button', title: 'Reset the box at the cursor to fit the whole source', onclick: () => this.edit('Reset Pan/Crop', (e, at) => ({ ...e, panCrop: setPanAt(e.panCrop, at, defaultPanCrop(src, [app.project.settings.width, app.project.settings.height]).keys[0]) }), true) }, icon('reset', 14), 'Reset'),
        h('button', { type: 'button', title: 'Reset and remove all keyframes', onclick: () => this.edit('Clear Pan/Crop animation', (e) => ({ ...e, panCrop: defaultPanCrop(src, [app.project.settings.width, app.project.settings.height]) }), true) }, 'Reset all'),
      ),
    );
    const toolbar = h('div', { class: 'pancrop-tools', role: 'toolbar', 'aria-label': 'Pan/Crop workspace' },
      iconButton('fit', 'Fit the box and source in view', () => { this.autoFit = true; this.fit(); }),
      h('button', { type: 'button', title: 'One source pixel per screen pixel', onclick: () => this.setZoom(1 / (window.devicePixelRatio || 1)) }, '1:1'),
      this.zoomLabel,
      h('span', { class: 'sep' }),
      h('span', { class: 'hint' }, 'Move'),
      h('span', { class: 'segmented' }, this.axisButtons.free, this.axisButtons.x, this.axisButtons.y),
      h('span', { class: 'spacer' }),
      h('span', { class: 'hint' }, 'Wheel: zoom · drag outside the box: pan · Shift: constrain · Esc: cancel'),
    );
    this.el = h('div', { class: 'pancrop' },
      props,
      h('div', { class: 'pancrop-stage' }, toolbar, this.canvas),
      this.keyArea,
    );
    this.attachPointer();
    this.resize = new ResizeObserver(() => { if (this.autoFit) this.fit(); else this.requestDraw(); });
    this.resize.observe(this.canvas);
    this.syncTools();
    this.update();
  }

  /** True while a pointer gesture runs; the window must not switch events or rebuild then. */
  get busy(): boolean {
    return this.gesture?.kind === 'box' || this.keyDragging;
  }

  private event(): VideoEvent | null {
    const ref = findEvent(this.app.project, this.eventId);
    return ref?.event.type === 'video' ? ref.event : null;
  }

  /** Animation time edited at the cursor (clamped into the event) and the state there. */
  private state(e: VideoEvent): { at: number; state: PanState } {
    const at = animTime(e, Math.min(eventEnd(e) - 1, Math.max(e.start, this.app.time)));
    return { at, state: evalPan(e.panCrop, at) };
  }

  /**
   * Applies `change` to the event as it was when the edit began (recomputed on
   * every call), inside one history transaction that `final` closes.
   */
  private edit(label: string, change: (e: VideoEvent, at: number) => VideoEvent, final: boolean): void {
    const app = this.app;
    if (!this.liveBase) {
      if (app.history.inTransaction) return;
      this.liveBase = app.project;
      app.begin();
    }
    const base = this.liveBase;
    const ref = findEvent(base, this.eventId);
    if (ref?.event.type === 'video') {
      const at = this.gesture?.kind === 'box' ? this.gesture.at : this.state(ref.event).at;
      app.update(updateEvent<VideoEvent>(base, this.eventId, (e) => change(e, at)));
    }
    if (final) {
      this.liveBase = null;
      app.end(label);
    }
  }

  /** Ends the gesture in progress; with `commit` false the project returns to its state before it. */
  cancelGesture(commit = false): boolean {
    const g = this.gesture;
    this.gesture = null;
    this.snapGuides = { x: null, y: null };
    if (g && this.canvas.hasPointerCapture(g.pointerId)) this.canvas.releasePointerCapture(g.pointerId);
    if (!this.liveBase) { this.requestDraw(); return !!g; }
    this.liveBase = null;
    if (commit) this.app.end(this.gestureLabel(g));
    else this.app.cancel();
    this.requestDraw();
    return true;
  }

  private gestureLabel(g: Gesture | null): string {
    if (g?.kind !== 'box') return 'Pan/Crop';
    return g.mode === 'move' ? 'Move Pan/Crop box' : g.mode === 'rotate' ? 'Rotate Pan/Crop box' : 'Resize Pan/Crop box';
  }

  destroy(): void {
    this.cancelGesture(true);
    this.destroyed = true;
    this.resize.disconnect();
    this.frame?.bmp.close();
    this.frame = null;
  }

  private saveTools(): void {
    void store.savePref('pancropTools', tools).catch(() => {});
  }

  private syncTools(): void {
    for (const [axis, b] of Object.entries(this.axisButtons)) {
      b.classList.toggle('on', tools.axis === axis);
      b.setAttribute('aria-pressed', String(tools.axis === axis));
    }
    this.checks.grid.set(tools.grid);
    this.checks.snap.set(tools.snap);
    this.checks.center.set(tools.fromCenter);
    this.requestDraw();
  }

  /** Refreshes fields, keyframes and the workspace from the project, in place. */
  update(): void {
    const e = this.event();
    if (!e) return;
    const { at, state } = this.state(e);
    const f = this.fields;
    f.x.set(state.x);
    f.y.set(state.y);
    f.w.set(state.w);
    f.h.set(state.h);
    f.rotation.set(state.rotation);
    f.opacity.set(e.opacity * 100);
    f.cropL.set(state.crop[0] * 100);
    f.cropT.set(state.crop[1] * 100);
    f.cropR.set(state.crop[2] * 100);
    f.cropB.set(state.crop[3] * 100);
    this.checks.keepAspect.set(e.panCrop.keepAspect);
    this.checks.flipH.set(state.flipH);
    this.checks.flipV.set(state.flipV);
    this.checks.lock.set(this.app.prefs.lockAspect);
    const src = sourceSize(this.app.project, e);
    const { width, height } = this.app.project.settings;
    this.sourceInfo.textContent = `Source ${src[0]}×${src[1]} · frame ${width}×${height}`;
    const sig = `${e.panCrop.keys.map((k) => `${k.time}${k.interp}`).join()}|${at}|${e.offset}|${e.length}|${e.start}`;
    if (sig !== this.keySig && !this.keyDragging) {
      this.keySig = sig;
      this.keyArea.replaceChildren(...this.keyStrip(e, at).filter((x): x is HTMLElement => x !== null));
    }
    this.requestFrame(e, at);
    this.requestDraw();
  }

  // Camera

  private view(): [number, number] {
    return [this.canvas.clientWidth, this.canvas.clientHeight];
  }

  private toView(cam: Camera, x: number, y: number): Pt {
    const [vw, vh] = this.view();
    return [(x - cam.cx) * cam.zoom + vw / 2, (y - cam.cy) * cam.zoom + vh / 2];
  }

  /** Box corners (nw, ne, se, sw) and center in source pixels. */
  private corners(s: PanState): Pt[] {
    const rad = (s.rotation * Math.PI) / 180;
    const c = Math.cos(rad);
    const n = Math.sin(rad);
    return ([[-1, -1], [1, -1], [1, 1], [-1, 1]] as const).map(([sx, sy]) => {
      const dx = (sx * s.w) / 2;
      const dy = (sy * s.h) / 2;
      return [s.x + dx * c - dy * n, s.y + dx * n + dy * c];
    });
  }

  /** Frames the source and the whole box, including off-center and rotated boxes. */
  fit(): void {
    const e = this.event();
    const [vw, vh] = this.view();
    if (!e || !vw || !vh) return;
    const src = sourceSize(this.app.project, e);
    const pts = [[0, 0], [src[0], src[1]], ...this.corners(this.state(e).state)];
    const x0 = Math.min(...pts.map((p) => p[0]));
    const x1 = Math.max(...pts.map((p) => p[0]));
    const y0 = Math.min(...pts.map((p) => p[1]));
    const y1 = Math.max(...pts.map((p) => p[1]));
    const margin = 1.12;
    this.camera = { zoom: Math.min(vw / ((x1 - x0) * margin), vh / ((y1 - y0) * margin)), cx: (x0 + x1) / 2, cy: (y0 + y1) / 2 };
    this.requestDraw();
  }

  private setZoom(zoom: number, anchor?: Pt): void {
    if (!(zoom > 0)) return;
    const z = Math.min(64, Math.max(0.01, zoom));
    const cam = this.camera;
    const [vw, vh] = this.view();
    const [ax, ay] = anchor ?? [vw / 2, vh / 2];
    // Keep the source point under the anchor where it is.
    const sx = cam.cx + (ax - vw / 2) / cam.zoom;
    const sy = cam.cy + (ay - vh / 2) / cam.zoom;
    this.camera = { zoom: z, cx: sx - (ax - vw / 2) / z, cy: sy - (ay - vh / 2) / z };
    this.autoFit = false;
    this.requestDraw();
  }

  // Source picture

  /**
   * Fetches the source frame at the edited time for media video, on its own
   * channel so it never supersedes the preview's requests. Skipped during
   * playback, where a second decode would compete with it; pausing refreshes it.
   */
  private requestFrame(e: VideoEvent, at: number): void {
    if (e.source.kind !== 'media' || this.app.player.playing) return;
    const assetId = e.source.assetId;
    const media = this.app.library.get(assetId);
    if (!media?.video) return;
    const seconds = ticksToSeconds(at);
    const key = `${assetId}#${this.app.library.generation(assetId)}@${seconds}`;
    if (key === this.frameRequest) return;
    this.frameRequest = key;
    void this.app.frames.exact(assetId, seconds, 'pancrop').then(async (sample) => {
      if (sample === SUPERSEDED || !sample) return;
      try {
        if (this.destroyed || this.frameRequest !== key) return;
        const frameKey = `${assetId}#${this.app.library.generation(assetId)}@${sample.timestamp}`;
        if (this.frame?.key === frameKey) return;
        const k = Math.min(1, MAX_FRAME_SIDE / Math.max(sample.displayWidth, sample.displayHeight));
        const c = new OffscreenCanvas(Math.max(1, Math.round(sample.displayWidth * k)), Math.max(1, Math.round(sample.displayHeight * k)));
        sample.draw(c.getContext('2d')!, 0, 0, c.width, c.height);
        const bmp = c.transferToImageBitmap();
        if (this.destroyed) { bmp.close(); return; }
        this.frame?.bmp.close();
        this.frame = { key: frameKey, bmp };
        this.requestDraw();
      } finally {
        sample.close();
      }
    });
  }

  private sourceImage(e: VideoEvent): CanvasImageSource | null {
    if (e.source.kind === 'text') return rasterizeText(e.source, this.app.project.settings.width, this.app.project.settings.height);
    const media = this.app.library.get(e.source.assetId);
    if (media?.image) return media.image;
    const prefix = `${e.source.assetId}#${this.app.library.generation(e.source.assetId)}@`;
    return this.frame?.key.startsWith(prefix) ? this.frame.bmp : null;
  }

  // Drawing

  private requestDraw(): void {
    if (this.drawQueued || this.destroyed) return;
    this.drawQueued = true;
    requestAnimationFrame(() => { this.drawQueued = false; this.draw(); });
  }

  private geometry(s: PanState) {
    const cam = this.camera;
    const corners = this.corners(s).map(([x, y]) => this.toView(cam, x, y));
    const center = this.toView(cam, s.x, s.y);
    const rad = (s.rotation * Math.PI) / 180;
    const ux: Pt = [Math.cos(rad), Math.sin(rad)];
    const uy: Pt = [-Math.sin(rad), Math.cos(rad)];
    const hw = (s.w / 2) * cam.zoom;
    const hh = (s.h / 2) * cam.zoom;
    const at = ([dx, dy]: Pt): Pt => [center[0] + ux[0] * dx * hw + uy[0] * dy * hh, center[1] + ux[1] * dx * hw + uy[1] * dy * hh];
    const handles = (Object.keys(DIRS) as Handle[]).map((hd) => ({ handle: hd, p: at(DIRS[hd]) }));
    const top = at([0, -1]);
    const rotate: Pt = [top[0] - uy[0] * ROTATE_PX, top[1] - uy[1] * ROTATE_PX];
    return { corners, center, handles, top, rotate, ux, uy };
  }

  private draw(): void {
    const e = this.event();
    const c = this.canvas;
    const [vw, vh] = this.view();
    if (!e || !vw || !vh || !c.isConnected) return;
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(vw * dpr) || c.height !== Math.round(vh * dpr)) {
      c.width = Math.round(vw * dpr);
      c.height = Math.round(vh * dpr);
    }
    const g = this.g;
    const cam = this.camera;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#131517';
    g.fillRect(0, 0, vw, vh);
    const src = sourceSize(this.app.project, e);
    const { state } = this.state(e);
    const [sx, sy] = this.toView(cam, 0, 0);
    const sw = src[0] * cam.zoom;
    const sh = src[1] * cam.zoom;
    if (tools.grid) this.drawGrid(vw, vh);
    const img = this.sourceImage(e);
    if (img) {
      g.imageSmoothingEnabled = cam.zoom * dpr < 2;
      g.drawImage(img, sx, sy, sw, sh);
    }
    g.strokeStyle = '#5b636e';
    g.lineWidth = 1;
    g.strokeRect(Math.round(sx) + 0.5, Math.round(sy) + 0.5, Math.round(sw), Math.round(sh));
    const geo = this.geometry(state);
    // Dim everything the box does not sample.
    g.fillStyle = 'rgba(10, 11, 13, 0.6)';
    g.beginPath();
    g.rect(0, 0, vw, vh);
    geo.corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fill('evenodd');
    // Edge crop: the part of the source the box may show.
    const [l, t, r, b] = state.crop;
    if (l || t || r || b) {
      const [cx0, cy0] = this.toView(cam, l * src[0], t * src[1]);
      const [cx1, cy1] = this.toView(cam, (1 - r) * src[0], (1 - b) * src[1]);
      g.setLineDash([4, 3]);
      g.strokeStyle = '#d9ad66';
      g.strokeRect(cx0, cy0, cx1 - cx0, cy1 - cy0);
      g.setLineDash([]);
    }
    // With the aspect maintained, the frame extends past a box of another shape: letterboxing.
    const { width: W, height: H } = this.app.project.settings;
    if (e.panCrop.keepAspect && Math.abs(state.w / state.h - W / H) > 1e-6) {
      const k = Math.min(W / state.w, H / state.h);
      const ext = this.corners({ ...state, w: W / k, h: H / k });
      g.setLineDash([2, 4]);
      g.strokeStyle = 'rgba(229, 231, 234, 0.45)';
      g.beginPath();
      ext.forEach(([x, y], i) => { const v = this.toView(cam, x, y); return i ? g.lineTo(...v) : g.moveTo(...v); });
      g.closePath();
      g.stroke();
      g.setLineDash([]);
    }
    for (const [axis, v] of [['x', this.snapGuides.x], ['y', this.snapGuides.y]] as const) {
      if (v === null) continue;
      g.fillStyle = '#769ddc';
      if (axis === 'x') g.fillRect(Math.round(this.toView(cam, v, 0)[0]), 0, 1, vh);
      else g.fillRect(0, Math.round(this.toView(cam, 0, v)[1]), vw, 1);
    }
    g.strokeStyle = '#769ddc';
    g.lineWidth = 1.5;
    g.beginPath();
    geo.corners.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
    g.beginPath();
    g.moveTo(...geo.top);
    g.lineTo(...geo.rotate);
    g.stroke();
    // Center: the rotation pivot.
    g.beginPath();
    g.moveTo(geo.center[0] - 7, geo.center[1]);
    g.lineTo(geo.center[0] + 7, geo.center[1]);
    g.moveTo(geo.center[0], geo.center[1] - 7);
    g.lineTo(geo.center[0], geo.center[1] + 7);
    g.stroke();
    // "F" marks which corner of the box becomes the output's top left: rotated and mirrored with the box.
    g.save();
    g.translate(...geo.center);
    g.rotate((state.rotation * Math.PI) / 180);
    g.scale(state.flipH ? -1 : 1, state.flipV ? -1 : 1);
    g.fillStyle = '#769ddc';
    g.font = 'bold 13px system-ui, sans-serif';
    g.textBaseline = 'top';
    g.fillText('F', -(state.w / 2) * cam.zoom + 6, -(state.h / 2) * cam.zoom + 5);
    g.restore();
    g.lineWidth = 1;
    g.strokeStyle = '#101214';
    g.fillStyle = '#e5e7ea';
    for (const { p } of geo.handles) {
      g.fillRect(p[0] - HANDLE_PX, p[1] - HANDLE_PX, HANDLE_PX * 2, HANDLE_PX * 2);
      g.strokeRect(p[0] - HANDLE_PX + 0.5, p[1] - HANDLE_PX + 0.5, HANDLE_PX * 2 - 1, HANDLE_PX * 2 - 1);
    }
    g.beginPath();
    g.arc(geo.rotate[0], geo.rotate[1], HANDLE_PX + 0.5, 0, Math.PI * 2);
    g.fill();
    g.stroke();
    const pct = cam.zoom * 100;
    this.zoomLabel.textContent = `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}%`;
    this.fields.zoom.set(pct);
  }

  /** Grid in source pixels, spaced at least 16 screen pixels apart. */
  private gridStep(): number {
    const steps = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024, 2048, 4096];
    return steps.find((s) => s * this.camera.zoom >= 16) ?? 8192;
  }

  private drawGrid(vw: number, vh: number): void {
    const g = this.g;
    const cam = this.camera;
    const step = this.gridStep();
    const x0 = cam.cx - vw / 2 / cam.zoom;
    const y0 = cam.cy - vh / 2 / cam.zoom;
    g.fillStyle = 'rgba(229, 231, 234, 0.06)';
    for (let x = Math.ceil(x0 / step) * step; x < x0 + vw / cam.zoom; x += step) g.fillRect(Math.round(this.toView(cam, x, 0)[0]), 0, 1, vh);
    for (let y = Math.ceil(y0 / step) * step; y < y0 + vh / cam.zoom; y += step) g.fillRect(0, Math.round(this.toView(cam, 0, y)[1]), vw, 1);
  }

  // Pointer interaction

  private local(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  }

  private hit(p: Pt, s: PanState): 'move' | 'rotate' | Handle | null {
    const geo = this.geometry(s);
    if (Math.hypot(p[0] - geo.rotate[0], p[1] - geo.rotate[1]) <= HANDLE_PX + 4) return 'rotate';
    for (const { handle, p: q } of geo.handles) if (Math.abs(p[0] - q[0]) <= HANDLE_PX + 3 && Math.abs(p[1] - q[1]) <= HANDLE_PX + 3) return handle;
    let inside = false;
    const c = geo.corners;
    for (let i = 0, j = 3; i < 4; j = i++) if ((c[i][1] > p[1]) !== (c[j][1] > p[1]) && p[0] < ((c[j][0] - c[i][0]) * (p[1] - c[i][1])) / (c[j][1] - c[i][1]) + c[i][0]) inside = !inside;
    return inside ? 'move' : null;
  }

  private cursorFor(target: ReturnType<PanCropEditor['hit']>, s: PanState): string {
    if (!target) return 'grab';
    if (target === 'move') return 'move';
    if (target === 'rotate') return 'crosshair';
    const [dx, dy] = DIRS[target];
    const angle = (Math.atan2(dy * s.h, dx * s.w) * 180) / Math.PI + s.rotation;
    const cursors = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'];
    return cursors[((Math.round(angle / 45) % 4) + 4) % 4];
  }

  private attachPointer(): void {
    const c = this.canvas;
    c.addEventListener('pointerdown', (ev) => this.pointerDown(ev));
    c.addEventListener('pointermove', (ev) => this.pointerMove(ev));
    c.addEventListener('pointerup', (ev) => { if (this.gesture?.pointerId === ev.pointerId) this.cancelGesture(true); });
    c.addEventListener('pointercancel', (ev) => { if (this.gesture?.pointerId === ev.pointerId) this.cancelGesture(false); });
    // Capture lost without a release (focus change, window switch): keep what the user did so far.
    c.addEventListener('lostpointercapture', (ev) => { if (this.gesture?.pointerId === ev.pointerId) this.cancelGesture(true); });
    c.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      if (this.gesture) return;
      this.setZoom(this.camera.zoom * Math.exp(-ev.deltaY * 0.0015), this.local(ev));
    }, { passive: false });
    c.addEventListener('keydown', (ev) => {
      if (ev.key === ' ') { this.spaceDown = true; ev.preventDefault(); ev.stopPropagation(); }
    });
    c.addEventListener('keyup', (ev) => { if (ev.key === ' ') this.spaceDown = false; });
    c.addEventListener('blur', () => { this.spaceDown = false; });
  }

  private pointerDown(ev: PointerEvent): void {
    if (this.gesture || (ev.button !== 0 && ev.button !== 1)) return;
    const e = this.event();
    if (!e) return;
    this.canvas.focus({ preventScroll: true });
    const p = this.local(ev);
    const { at, state } = this.state(e);
    const target = ev.button === 1 || this.spaceDown ? null : this.hit(p, state);
    ev.preventDefault();
    if (!target) {
      this.gesture = { kind: 'pan', pointerId: ev.pointerId, cam0: { ...this.camera }, x0: p[0], y0: p[1] };
      this.canvas.setPointerCapture(ev.pointerId);
      this.canvas.style.cursor = 'grabbing';
      return;
    }
    // Edits are refused while another transaction (a timeline drag) is open.
    if (this.app.history.inTransaction) return;
    const cam = { ...this.camera };
    const rect = this.canvas.getBoundingClientRect();
    const toSource = (x: number, y: number): Pt => [cam.cx + (x - rect.width / 2) / cam.zoom, cam.cy + (y - rect.height / 2) / cam.zoom];
    const p0 = toSource(...p);
    const angle = Math.atan2(p0[1] - state.y, p0[0] - state.x);
    this.gesture = { kind: 'box', mode: target, pointerId: ev.pointerId, at, s0: state, toSource, p0, lastAngle: angle, turned: 0 };
    this.liveBase = this.app.project;
    this.app.begin();
    this.canvas.setPointerCapture(ev.pointerId);
  }

  private pointerMove(ev: PointerEvent): void {
    const g = this.gesture;
    const p = this.local(ev);
    if (!g) {
      const e = this.event();
      if (e) this.canvas.style.cursor = this.spaceDown ? 'grab' : this.cursorFor(this.hit(p, this.state(e).state), this.state(e).state);
      return;
    }
    if (g.pointerId !== ev.pointerId) return;
    if (g.kind === 'pan') {
      this.camera = { ...g.cam0, cx: g.cam0.cx - (p[0] - g.x0) / g.cam0.zoom, cy: g.cam0.cy - (p[1] - g.y0) / g.cam0.zoom };
      this.autoFit = false;
      this.requestDraw();
      return;
    }
    const q = g.toSource(...p);
    const next = g.mode === 'move' ? this.moved(g, q, ev.shiftKey) : g.mode === 'rotate' ? this.rotated(g, q, ev.shiftKey) : this.resized(g, g.mode, q, ev.shiftKey, ev.altKey);
    this.edit(this.gestureLabel(g), (e) => ({ ...e, panCrop: setPanAt(e.panCrop, g.at, next) }), false);
  }

  private moved(g: Extract<Gesture, { kind: 'box' }>, q: Pt, shift: boolean): PanState {
    const s0 = g.s0;
    let dx = q[0] - g.p0[0];
    let dy = q[1] - g.p0[1];
    const axis = shift ? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y') : tools.axis;
    if (axis === 'x') dy = 0;
    if (axis === 'y') dx = 0;
    let x = s0.x + dx;
    let y = s0.y + dy;
    this.snapGuides = { x: null, y: null };
    if (tools.snap) {
      const e = this.event();
      const src = e ? sourceSize(this.app.project, e) : [0, 0];
      const tol = SNAP_PX / this.camera.zoom;
      // The center snaps to the source's edges and center; axis-aligned box edges snap to them as well.
      const aligned = isQuarter(s0.rotation);
      const corners = this.corners({ ...s0, x: 0, y: 0 });
      const half = aligned ? [Math.max(...corners.map((c) => c[0])), Math.max(...corners.map((c) => c[1]))] : [0, 0];
      const snap1 = (v: number, size: number, ext: number, free: boolean): [number, number | null] => {
        if (!free) return [v, null];
        let best = v;
        let bestD = tol;
        let line: number | null = null;
        for (const off of ext ? [0, -ext, ext] : [0]) {
          for (const t of [0, size / 2, size]) {
            const d = Math.abs(v + off - t);
            if (d < bestD) { bestD = d; best = t - off; line = t; }
          }
        }
        return [best, line];
      };
      [x, this.snapGuides.x] = snap1(x, src[0], half[0], axis !== 'y');
      [y, this.snapGuides.y] = snap1(y, src[1], half[1], axis !== 'x');
    }
    return { ...s0, x, y };
  }

  private rotated(g: Extract<Gesture, { kind: 'box' }>, q: Pt, shift: boolean): PanState {
    const s0 = g.s0;
    const a = Math.atan2(q[1] - s0.y, q[0] - s0.x);
    // Accumulate wrapped steps so turning past ±180° keeps going instead of jumping.
    let d = a - g.lastAngle;
    if (d > Math.PI) d -= 2 * Math.PI;
    if (d < -Math.PI) d += 2 * Math.PI;
    g.turned += d;
    g.lastAngle = a;
    let r = s0.rotation + (g.turned * 180) / Math.PI;
    if (shift) r = Math.round(r / 15) * 15;
    return { ...s0, rotation: Math.round(r * 100) / 100 };
  }

  /**
   * Resizes along the box's own axes. From the center, the opposite side moves
   * symmetrically; otherwise it stays put. With the aspect locked, corners
   * scale by the pointer's projection on the diagonal and edges scale the
   * other side proportionally. Sizes stop at one source pixel: handles do not
   * cross over (flipping is a separate setting).
   */
  private resized(g: Extract<Gesture, { kind: 'box' }>, handle: Handle, q: Pt, shift: boolean, alt: boolean): PanState {
    const s0 = g.s0;
    const rad = (s0.rotation * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const toLocal = (p: Pt): Pt => [(p[0] - s0.x) * cos + (p[1] - s0.y) * sin, -(p[0] - s0.x) * sin + (p[1] - s0.y) * cos];
    const [hx, hy] = DIRS[handle];
    const fromCenter = tools.fromCenter !== alt;
    const lock = this.app.prefs.lockAspect !== shift;
    const anchor: Pt = fromCenter ? [0, 0] : [(-hx * s0.w) / 2, (-hy * s0.h) / 2];
    const corner0: Pt = [(hx * s0.w) / 2, (hy * s0.h) / 2];
    const l0 = toLocal(g.p0);
    const l1 = toLocal(q);
    // Where the grabbed handle is now, keeping the offset at which it was grabbed.
    const corner: Pt = [l1[0] - (l0[0] - corner0[0]), l1[1] - (l0[1] - corner0[1])];
    const d0: Pt = [corner0[0] - anchor[0], corner0[1] - anchor[1]];
    const d1: Pt = [corner[0] - anchor[0], corner[1] - anchor[1]];
    let fx = hx ? d1[0] / d0[0] : 1;
    let fy = hy ? d1[1] / d0[1] : 1;
    if (lock) {
      const f = hx && hy ? (d1[0] * d0[0] + d1[1] * d0[1]) / (d0[0] * d0[0] + d0[1] * d0[1]) : hx ? fx : fy;
      fx = fy = Math.max(f, MIN_SIZE / s0.w, MIN_SIZE / s0.h);
    } else {
      fx = Math.max(fx, MIN_SIZE / s0.w);
      fy = Math.max(fy, MIN_SIZE / s0.h);
    }
    const w = s0.w * fx;
    const h = s0.h * fy;
    const cl: Pt = fromCenter ? [0, 0] : [hx ? anchor[0] + (hx * w) / 2 : 0, hy ? anchor[1] + (hy * h) / 2 : 0];
    return { ...s0, w, h, x: s0.x + cl[0] * cos - cl[1] * sin, y: s0.y + cl[0] * sin + cl[1] * cos };
  }

  // Keyframes

  private keyStrip(e: VideoEvent, at: number): (HTMLElement | null)[] {
    const app = this.app;
    const strip = h('div', { class: 'key-strip', title: 'Click to move the cursor; drag a keyframe to retime it' });
    const toX = (time: number) => ((time - e.offset) / e.length) * 100;
    const pc: PanCrop = e.panCrop;
    const animated = pc.keys.length > 1;
    for (const k of pc.keys) {
      const x = toX(k.time);
      if (x < 0 || x > 100) continue;
      const d = h('span', { class: `key${k.time === at ? ' current' : ''}${k.interp === 'hold' ? ' hold' : ''}`, style: `left:${x}%`, title: `${formatTimecode(e.start + k.time - e.offset, app.project.settings.rate)} ${k.interp}` });
      d.addEventListener('pointerdown', (ev) => {
        ev.stopPropagation();
        if (!animated || ev.button !== 0 || app.history.inTransaction) return;
        d.setPointerCapture(ev.pointerId);
        this.keyDragging = true;
        const r = strip.getBoundingClientRect();
        const from = k.time;
        let to = from;
        const move = (m: PointerEvent) => {
          const local = Math.min(1, Math.max(0, (m.clientX - r.left) / r.width)) * e.length;
          to = e.offset + snapToFrame(local, app.project.settings.rate);
          this.edit('Move keyframe', (x2) => ({ ...x2, panCrop: moveKey(x2.panCrop, from, to) }), false);
        };
        const done = () => {
          d.removeEventListener('pointermove', move);
          d.removeEventListener('pointerup', done);
          d.removeEventListener('pointercancel', done);
          d.removeEventListener('lostpointercapture', done);
          this.keyDragging = false;
          if (this.liveBase) { this.liveBase = null; app.end('Move keyframe'); }
          app.seek(e.start + to - e.offset);
        };
        d.addEventListener('pointermove', move);
        d.addEventListener('pointerup', done);
        d.addEventListener('pointercancel', done);
        d.addEventListener('lostpointercapture', done);
      });
      strip.append(d);
    }
    strip.append(h('span', { class: 'key-cursor', style: `left:${toX(at)}%` }));
    strip.addEventListener('pointerdown', (ev) => {
      const r = strip.getBoundingClientRect();
      const local = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)) * e.length;
      app.seek(e.start + snapToFrame(local, app.project.settings.rate));
    });
    const idx = keyIndexAt(pc, at);
    const before = [...pc.keys].reverse().find((k) => k.time <= at) ?? pc.keys[0];
    const interp = h('select', { 'aria-label': 'Interpolation from this keyframe', disabled: !animated }, h('option', { value: 'linear', selected: before.interp === 'linear' }, 'Linear'), h('option', { value: 'hold', selected: before.interp === 'hold' }, 'Hold'));
    interp.addEventListener('change', () => this.edit('Keyframe interpolation', (x2) => ({ ...x2, panCrop: setKeyInterp(x2.panCrop, before.time, interp.value as 'linear' | 'hold') }), true));
    const jump = (dir: 1 | -1) => {
      const times = pc.keys.map((k) => k.time).filter((t) => (dir > 0 ? t > at : t < at));
      const t = dir > 0 ? Math.min(...times) : Math.max(...times);
      if (Number.isFinite(t)) app.seek(e.start + t - e.offset);
    };
    return [
      h('div', { class: 'key-tools' },
        h('span', { class: 'section-label' }, 'Keyframes'),
        iconButton('prev', 'Previous keyframe', () => jump(-1)),
        h('button', { type: 'button', title: 'Add a keyframe at the cursor (starts animation)', onclick: () => this.edit('Add keyframe', (x2) => ({ ...x2, panCrop: addKey(x2.panCrop, at) }), true) }, icon('key', 12), 'Add'),
        h('button', { type: 'button', title: 'Delete the keyframe at the cursor', disabled: idx < 0 || !animated, onclick: () => this.edit('Delete keyframe', (x2) => ({ ...x2, panCrop: removeKey(x2.panCrop, at) }), true) }, 'Delete'),
        iconButton('next', 'Next keyframe', () => jump(1)),
        h('span', { class: 'hint' }, formatTimecode(e.start + at - e.offset, app.project.settings.rate)),
        h('span', { class: 'spacer' }),
        interp,
      ),
      strip,
      animated ? null : h('p', { class: 'hint' }, 'Static: edits apply to the whole event. Add a keyframe to animate.'),
    ];
  }
}
