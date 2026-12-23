/**
 * The Track Motion window (0.2.2): 2D Track Motion of a video track, or the
 * Parent Motion of a compositing parent. A workspace shows the project frame
 * and the box (drag inside to move, the handles to resize, the circle to
 * rotate, its center dot to move the rotation center), the properties take
 * exact values in pixels and degrees, and three lanes (Position, 2D Shadow,
 * 2D Glow) hold the keyframes in project time.
 *
 * Edits are direct, as in the Pan/Crop window: each gesture or typed value is
 * one undo step, and Esc during a gesture restores the motion as it was. With
 * Live Preview on, the preview follows a gesture as it runs; with it off, the
 * workspace shows the gesture and the project changes when it ends. The
 * workspace camera and the editing options are view state, never project
 * state.
 */

import { theme } from './theme.ts';
import { DARK_SURFACES } from './color.ts';
import type { App } from '../app.ts';
import type { Id, Project, Track } from '../core/model.ts';
import { INTERPS, INTERP_LABELS, clampKeyShift, keyBefore, removeKeys, setInterp, shiftKeys, type Interp, type KeyBase } from '../core/anim.ts';
import { COMPOSITE_LABELS, COMPOSITE_MODES, type CompositeMode } from '../core/compositing.ts';
import { setTrack, setTrackMotion } from '../core/edit.ts';
import { projectEnd } from '../core/model.ts';
import {
  DEFAULT_GLOW, DEFAULT_SHADOW, IDENTITY_BOX, addMotionKey, apply, boxAt, boxCenter, boxMatrix, boxOf, compose, createHalo, createMotion, haloAt, haloMatrix,
  lookOf, setBoxAt, setHaloAt, type Halo, type HaloLook, type MotionBox, type TrackMotion,
} from '../core/motion.ts';
import { TICKS_PER_SECOND, formatTimecode, longestFrame, parseTimecode, snapToFrame, type Ticks } from '../core/time.ts';
import { store } from '../persist/store.ts';
import { checkControl, h, iconButton, numberControl, type NumberControl } from './dom.ts';
import { Held, enableFingers, handleSize, nearest, reach } from './fingers.ts';
import { showMenu } from './menu.ts';
import { toolWindow, type ToolWindow } from './toolWindow.ts';
import { presetBar } from './presetBar.ts';
import { MOTION_FACTORY, type MotionPresetPart } from '../persist/userPresets.ts';
import type { Params } from '../core/params.ts';

export type Lane = 'position' | 'shadow' | 'glow';
type Pt = [number, number];
type Handle = [number, number];

interface Tools {
  rotate: boolean; snap: boolean; objectSpace: boolean; lockX: boolean; lockY: boolean;
  lockAspect: boolean; fromCenter: boolean; noScaleX: boolean; noScaleY: boolean; grid: number;
}
let tools: Tools = { rotate: true, snap: false, objectSpace: false, lockX: false, lockY: false, lockAspect: true, fromCenter: true, noScaleX: false, noScaleY: false, grid: 16 };
void store.loadPref<Partial<Tools>>('trackMotionTools').then((t) => { if (t) tools = { ...tools, ...t }; }).catch(() => {});

const HANDLES: Handle[] = [[-1, -1], [0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0]];
const HIT_PX = 7;
const LANE_H = 22;
const RULER_H = 18;

type Gesture =
  | { kind: 'move'; id: number; p0: Pt; base: Project; m0: TrackMotion; at: Ticks }
  | { kind: 'scale'; id: number; handle: Handle; base: Project; m0: TrackMotion; at: Ticks }
  | { kind: 'rotate'; id: number; a0: number; turned: number; last: number; base: Project; m0: TrackMotion; at: Ticks; orientation: boolean }
  | { kind: 'pivot'; id: number; base: Project; m0: TrackMotion; at: Ticks }
  | { kind: 'pan'; id: number; p0: Pt; c0: Pt }
  | { kind: 'keys'; id: number; x0: number; base: Project; m0: TrackMotion; times: Set<Ticks>; lane: Lane; unpick?: Ticks }
  | { kind: 'band'; id: number; x0: number; before: Set<Ticks>; lane: Lane };

const rad = (d: number) => (d * Math.PI) / 180;
const deg = (r: number) => (r * 180) / Math.PI;

/** Opens the Track Motion (or Parent Motion) window for a video track. */
export function openTrackMotion(app: App, trackId: Id, parent: boolean): TrackMotionWindow | null {
  const t = app.project.tracks.find((x) => x.id === trackId);
  if (!t || t.type !== 'video') return null;
  return new TrackMotionWindow(app, trackId, parent);
}

export class TrackMotionWindow {
  readonly win: ToolWindow;
  private readonly app: App;
  readonly trackId: Id;
  readonly parent: boolean;
  lane: Lane = 'position';
  private canvas: HTMLCanvasElement;
  private g: CanvasRenderingContext2D;
  private lanes: HTMLCanvasElement;
  private lg: CanvasRenderingContext2D;
  private cam = { zoom: 0, cx: 0, cy: 0 };
  private view = { t0: 0, span: 0 };
  /** For fingers: what Shift and Alt do in the workspace, and Ctrl and a dragged box in the lanes. */
  private readonly held = new Held('Track Motion movement', [
    { id: 'straight', label: 'Straight', title: 'moves go straight across or down, and turns in steps of 15°' },
    { id: 'orient', label: 'Orient', title: 'the circle turns the box itself (Orientation) instead of the picture around its center (Rotation)' }]);
  private readonly laneHeld = new Held('Keyframe selection', [{ id: 'select', label: 'Select', title: 'taps add keyframes to the selection or take them out, and a drag selects all it covers' }]);
  private gesture: Gesture | null = null;
  /** What a gesture shows while Live Preview is off (the project changes when it ends). */
  private pending: Project | null = null;
  private selected = new Set<Ticks>();
  private fields: Record<string, NumberControl> = {};
  private interp: HTMLSelectElement;
  private mode: HTMLSelectElement;
  private laneChecks: Record<'shadow' | 'glow', { el: HTMLElement; set(v: boolean): void }>;
  private presetBars!: Record<MotionPresetPart, { el: HTMLElement; destroy(): void }>;
  private boxProps: HTMLElement;
  private haloProps: HTMLElement;
  private color: HTMLInputElement;
  private timeField: HTMLInputElement;
  private status: HTMLElement;
  private toolButtons: [keyof Tools, HTMLButtonElement][] = [];
  private unsubscribe: () => void;
  private resize: ResizeObserver;
  private drawQueued = false;

  constructor(app: App, trackId: Id, parent: boolean) {
    this.app = app;
    this.trackId = trackId;
    this.parent = parent;
    const track = this.track()!;
    this.win = toolWindow('track-motion', `${parent ? 'Parent Motion' : 'Track Motion'} – ${track.name}`, [560, 420], [900, 640]);
    this.win.el.classList.add('track-motion-window');
    this.canvas = h('canvas', { class: 'pancrop-canvas', tabindex: '0', 'aria-label': 'Track Motion workspace: drag the box to move it, its handles to resize, the circle to rotate, the circle’s center to move the rotation center; drag outside to pan, wheel to zoom' });
    this.g = this.canvas.getContext('2d')!;
    this.lanes = h('canvas', { class: 'motion-lanes', tabindex: '0', 'aria-label': 'Keyframe lanes: click to move the cursor, drag keyframes to move them, double-click to add one' });
    this.lg = this.lanes.getContext('2d')!;

    const px = (label: string, read: (b: MotionBox, W: number, H: number) => number, write: (b: MotionBox, v: number, W: number, H: number) => MotionBox, unit = 'px', step = 1, digits = 2, short?: string) => {
      const c = numberControl(label, 0, { step, digits, unit, short, onInput: (v, final) => this.typed(label, (m, at) => {
        const [W, H] = this.frame();
        return setBoxAt(m, at, write(boxAt(m, at), v, W, H));
      }, final), onCancel: () => this.cancel() });
      this.fields[label] = c;
      (c as NumberControl & { read?: typeof read }).read = read;
      return c.el;
    };
    const lock = (b: MotionBox, nw: number | null, nh: number | null): MotionBox => {
      if (!tools.lockAspect) return { ...b, w: nw ?? b.w, h: nh ?? b.h };
      if (nw !== null) return { ...b, w: nw, h: b.w ? (b.h * nw) / b.w : b.h };
      return { ...b, h: nh!, w: b.h ? (b.w * nh!) / b.h : b.w };
    };
    // Presets (0.2.2): a box (Position) or a look (2D Shadow, 2D Glow), applied at the cursor — a keyframe there once the lane is animated, never the whole animation.
    const motionPresets = (part: MotionPresetPart, label: string) => presetBar({
      type: 'track-motion', component: part, label,
      factory: () => MOTION_FACTORY[part],
      current: () => {
        const m = this.motion();
        const at = this.at();
        return part === 'position' ? { ...boxAt(m, at) } as unknown as Params : { ...haloAt(this.halo(m, part), at) } as unknown as Params;
      },
      apply: (name, params) => {
        if (part === 'position') this.edit(`Preset: ${name}`, (m, at) => setBoxAt(m, at, { ...boxAt(m, at), ...(params as unknown as Partial<MotionBox>) }));
        else this.edit(`Preset: ${name}`, (m, at) => { const hl = this.halo(m, part); return this.withHalo(m, setHaloAt(hl, at, { ...haloAt(hl, at), ...(params as unknown as Partial<HaloLook>) }), part); });
      },
      notify: (t, k) => app.notify(t, k),
    });
    this.presetBars = { position: motionPresets('position', 'Position'), shadow: motionPresets('shadow', '2D Shadow'), glow: motionPresets('glow', '2D Glow') };
    this.boxProps = h('div', { class: 'motion-props' },
      this.presetBars.position.el,
      section('Position',
        px('X', (b, W) => b.x * W, (b, v, W) => ({ ...b, x: v / W })),
        px('Y', (b, _W, H) => b.y * H, (b, v, _W, H) => ({ ...b, y: v / H })),
        px('Width', (b, W) => b.w * W, (b, v, W) => lock(b, v / W, null)),
        px('Height', (b, _W, H) => b.h * H, (b, v, _W, H) => lock(b, null, v / H))),
      section('Orientation', px('Orientation angle', (b) => b.orientation, (b, v) => ({ ...b, orientation: v }), '°', 0.5, 2, 'Angle')),
      section('Rotation',
        px('Rotation angle', (b) => b.rotation, (b, v) => ({ ...b, rotation: v }), '°', 0.5, 2, 'Angle'),
        px('X Offset', (b, W) => b.px * W, (b, v, W) => ({ ...b, px: v / W })),
        px('Y Offset', (b, _W, H) => b.py * H, (b, v, _W, H) => ({ ...b, py: v / H }))),
    );
    const look = (label: string, read: (l: HaloLook, W: number, H: number) => number, write: (l: HaloLook, v: number, W: number, H: number) => HaloLook, unit: string, step = 1, min?: number, max?: number) => {
      const c = numberControl(label, 0, { step, digits: 2, unit, min, max, onInput: (v, final) => this.typed(label, (m, at) => {
        const [W, H] = this.frame();
        const hl = this.halo(m);
        return this.withHalo(m, setHaloAt(hl, at, write(haloAt(hl, at), v, W, H)));
      }, final), onCancel: () => this.cancel() });
      this.fields[`halo:${label}`] = c;
      (c as NumberControl & { read?: typeof read }).read = read;
      return c.el;
    };
    this.color = h('input', { type: 'color', 'aria-label': 'Color' });
    this.color.addEventListener('input', () => this.typed('Color', (m, at) => {
      const hl = this.halo(m);
      const l = haloAt(hl, at);
      const hex = this.color.value;
      const c: HaloLook['color'] = [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255, l.color[3]];
      return this.withHalo(m, setHaloAt(hl, at, { ...l, color: c }));
    }, false));
    this.color.addEventListener('change', () => this.endTyped('Color'));
    this.haloProps = h('div', { class: 'motion-props' },
      this.presetBars.shadow.el,
      this.presetBars.glow.el,
      section('Position',
        look('X', (l, W) => l.x * W, (l, v, W) => ({ ...l, x: v / W }), 'px'),
        look('Y', (l, _W, H) => l.y * H, (l, v, _W, H) => ({ ...l, y: v / H }), 'px'),
        look('Width', (l) => l.sx * 100, (l, v) => (tools.lockAspect && l.sx ? { ...l, sx: v / 100, sy: (l.sy * v) / 100 / l.sx } : { ...l, sx: v / 100 }), '%'),
        look('Height', (l) => l.sy * 100, (l, v) => (tools.lockAspect && l.sy ? { ...l, sy: v / 100, sx: (l.sx * v) / 100 / l.sy } : { ...l, sy: v / 100 }), '%'),
        look('Angle', (l) => l.rotation, (l, v) => ({ ...l, rotation: v }), '°', 0.5)),
      section('Look',
        look('Blur', (l) => l.blur * 100, (l, v) => ({ ...l, blur: v / 100 }), '%', 1, 0, 100),
        look('Intensity', (l) => l.intensity * 100, (l, v) => ({ ...l, intensity: v / 100 }), '%', 1, 0, 100),
        look('Opacity', (l) => l.color[3] * 100, (l, v) => ({ ...l, color: [l.color[0], l.color[1], l.color[2], v / 100] }), '%', 1, 0, 100),
        h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Color'), this.color)),
    );
    this.interp = h('select', { 'aria-label': 'Keyframe type', title: 'Interpolation from the keyframe at or before the cursor to the next' }, ...INTERPS.map((i) => h('option', { value: i }, INTERP_LABELS[i])));
    this.interp.addEventListener('change', () => this.changeKeys('Keyframe type', (keys, at) => {
      const i = keyBefore(keys, at);
      return i < 0 ? keys.slice() : setInterp(keys, new Set([keys[i].time]), this.interp.value as Interp);
    }));
    const smooth = numberControl('Smoothness', 0, { step: 1, min: 0, max: 100, digits: 1, title: 'VEGAS keyframe Smoothness (kept with the keyframe; SandBox moves along the keyframe type’s curve)', onInput: (v, final) => this.typed('Smoothness', (m, at) => {
      const i = keyBefore(m.keys, at);
      if (i < 0) return m;
      const keys = m.keys.slice();
      const { smoothness: _s, ...rest } = keys[i];
      keys[i] = v ? { ...rest, smoothness: v } : rest;
      return { ...m, keys };
    }, final), onCancel: () => this.cancel() });
    this.fields.Smoothness = smooth;
    const keyProps = section('Keyframe', h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Type'), this.interp), smooth.el);

    const zoom = numberControl('Zoom', 100, { step: 5, min: 1, max: 6400, digits: 1, unit: '%', onInput: (v) => { this.cam.zoom = v / 100 / this.scaleFor(); this.requestDraw(); } });
    this.fields.Zoom = zoom;
    const grid = numberControl('Grid spacing', tools.grid, { step: 1, min: 2, max: 1024, digits: 0, unit: 'px', integer: true, onInput: (v) => { tools = { ...tools, grid: v }; this.saveTools(); this.requestDraw(); } });
    const props = h('div', { class: 'pancrop-props' }, this.boxProps, this.haloProps, keyProps, section('Workspace', zoom.el, grid.el),
      h('div', { class: 'button-row wrap' },
        h('button', { type: 'button', title: 'Back to no motion at the cursor (the keyframe at the cursor, or the static box)', onclick: () => this.restore() }, 'Restore'),
        h('button', { type: 'button', title: 'Remove all keyframes, the shadow and the glow', onclick: () => this.edit('Clear motion', () => undefined) }, 'Clear all')));

    const toolBtn = (key: keyof Tools, label: string, title: string) => {
      const b = h('button', { type: 'button', class: 'toggle', title, 'aria-pressed': 'false', onclick: () => { tools = { ...tools, [key]: !tools[key] }; this.saveTools(); this.syncTools(); this.requestDraw(); } }, label);
      this.toolButtons.push([key, b]);
      return b;
    };
    this.mode = h('select', { 'aria-label': parent ? 'Parent composite mode' : 'Composite mode', title: parent ? 'How the group composites with what is below it' : 'How the track composites with what is below it' }, ...COMPOSITE_MODES.map((m) => h('option', { value: m }, COMPOSITE_LABELS[m])));
    this.mode.addEventListener('change', () => this.app.edit('Composite mode', (p) => setTrack(p, trackId, parent ? { parentMode: this.mode.value as CompositeMode } : { compositeMode: this.mode.value as CompositeMode })));
    const toolbar = h('div', { class: 'pancrop-tools', role: 'toolbar', 'aria-label': 'Track Motion options' },
      this.mode, h('span', { class: 'sep' }),
      toolBtn('rotate', '⟲', 'Enable rotation'), toolBtn('snap', '#', 'Snap to grid'), toolBtn('objectSpace', 'Obj', 'Edit in object space (move along the box’s own axes)'),
      h('span', { class: 'sep' }),
      toolBtn('lockX', '↮', 'Prevent movement (X)'), toolBtn('lockY', '↕̸', 'Prevent movement (Y)'),
      h('span', { class: 'sep' }),
      toolBtn('lockAspect', '⊡', 'Lock aspect ratio'), toolBtn('fromCenter', '⊙', 'Scale about center'), toolBtn('noScaleX', 'W̸', 'Prevent scaling (X)'), toolBtn('noScaleY', 'H̸', 'Prevent scaling (Y)'),
      this.held.el,
      h('span', { class: 'spacer' }),
      iconButton('fit', 'Fit the frame in view', () => { this.cam.zoom = 0; this.requestDraw(); }),
    );
    this.laneChecks = {
      shadow: checkControl('2D Shadow', false, (v) => this.toggleHalo('shadow', v), 'Draw the 2D shadow (its keyframes are kept when off)'),
      glow: checkControl('2D Glow', false, (v) => this.toggleHalo('glow', v), 'Draw the 2D glow (its keyframes are kept when off)'),
    };
    const laneLabel = (lane: Lane, content: HTMLElement | string) => {
      // A click on the lane's switch is the switch's (its change event comes after this click and selects the lane itself).
      const el = h('div', { class: 'motion-lane-label', 'data-lane': lane, onclick: (e: Event) => { if (!(e.target as HTMLElement).closest('label.check')) this.setLane(lane); } }, content);
      return el;
    };
    this.timeField = h('input', { type: 'text', class: 'time-field', 'aria-label': 'Cursor time', spellcheck: 'false' });
    this.timeField.addEventListener('change', () => { const t = parseTimecode(this.timeField.value, app.project.settings.rate); if (t !== null) app.seek(t); });
    this.status = h('span', { class: 'hint' });
    const nav = (name: string, label: string, run: () => void) => iconButton(name, label, run);
    const keysBar = h('div', { class: 'motion-keybar' },
      nav('playStart', 'First keyframe', () => this.jump('first')),
      h('button', { type: 'button', class: 'mini', title: 'Previous keyframe', onclick: () => this.jump('prev') }, '◂◆'),
      h('button', { type: 'button', class: 'mini', title: 'Next keyframe', onclick: () => this.jump('next') }, '◆▸'),
      h('button', { type: 'button', class: 'mini', title: 'Last keyframe', onclick: () => this.jump('last') }, '◆⇥'),
      h('button', { type: 'button', class: 'mini', title: 'Add a keyframe at the cursor (Insert)', onclick: () => this.addKey() }, '+◆'),
      h('button', { type: 'button', class: 'mini', title: 'Delete the selected keyframes (Delete)', onclick: () => this.deleteKeys() }, '−◆'),
      h('button', { type: 'button', class: 'mini', title: 'Zoom the lanes in', onclick: () => this.zoomLanes(0.5) }, '+'),
      h('button', { type: 'button', class: 'mini', title: 'Zoom the lanes out', onclick: () => this.zoomLanes(2) }, '−'),
      this.laneHeld.el, h('span', { class: 'spacer' }), this.status, this.timeField);
    const lanesBox = h('div', { class: 'motion-lanes-box' },
      h('div', { class: 'motion-lane-labels' }, h('div', { class: 'motion-ruler-pad' }), laneLabel('position', 'Position'), laneLabel('shadow', this.laneChecks.shadow.el), laneLabel('glow', this.laneChecks.glow.el)),
      this.lanes);
    this.win.body.classList.add('pancrop-body');
    this.win.body.append(h('div', { class: 'pancrop motion' }, props, h('div', { class: 'pancrop-stage' }, toolbar, this.canvas), h('div', { class: 'keyframes motion-keys' }, lanesBox, keysBar)));
    this.win.footer.append(h('button', { type: 'button', class: 'primary', onclick: () => this.win.close() }, 'Close'));
    this.win.onCancel = () => { if (this.gesture) this.cancelGesture(); else this.win.close(); };
    this.win.onClose = () => this.destroy();
    this.win.el.addEventListener('keydown', (e) => {
      if ((e.target as HTMLElement).tagName === 'INPUT' || (e.target as HTMLElement).tagName === 'SELECT') return;
      if (e.key === 'Delete') { e.preventDefault(); this.deleteKeys(); }
      if (e.key === 'Insert') { e.preventDefault(); this.addKey(); }
    });
    this.attachWorkspace();
    this.attachLanes();
    this.unsubscribe = app.subscribe(() => this.update());
    this.resize = new ResizeObserver(() => this.requestDraw());
    this.resize.observe(this.canvas);
    this.resize.observe(this.lanes);
    this.syncTools();
    this.setLane('position');
  }

  private destroy(): void {
    for (const b of Object.values(this.presetBars)) b.destroy();
    if (this.gesture) this.cancelGesture();
    this.unsubscribe();
    this.resize.disconnect();
  }

  private track(p: Project = this.app.project): Track | undefined {
    return p.tracks.find((t) => t.id === this.trackId);
  }

  private frame(): [number, number] {
    const s = this.app.project.settings;
    return [s.width, s.height];
  }

  /** The motion as shown: the gesture's pending state, else the project's (or none yet). */
  private motion(p: Project = this.pending ?? this.app.viewProject): TrackMotion {
    const t = this.track(p);
    return (this.parent ? t?.parentMotion : t?.motion) ?? createMotion();
  }

  private halo(m: TrackMotion, lane: Lane = this.lane): Halo {
    const which = lane === 'glow' ? 'glow' : 'shadow';
    return m[which] ?? createHalo(which === 'glow' ? DEFAULT_GLOW : DEFAULT_SHADOW);
  }

  private withHalo(m: TrackMotion, hl: Halo, lane: Lane = this.lane): TrackMotion {
    return { ...m, [lane === 'glow' ? 'glow' : 'shadow']: hl };
  }

  private at(): Ticks {
    return snapToFrame(this.app.time, this.app.project.settings.rate);
  }

  private apply(p: Project, m: TrackMotion | undefined): Project {
    return setTrackMotion(p, this.trackId, this.parent, m);
  }

  /** One undo step from the committed project. */
  private edit(label: string, fn: (m: TrackMotion, at: Ticks) => TrackMotion | undefined): void {
    const at = this.at();
    this.app.edit(label, (p) => this.apply(p, fn(this.motion(p), at)));
  }

  /** A typed or scrubbed value: a transaction while it runs, one undo step when it ends. */
  private typedBase: Project | null = null;
  private typed(label: string, fn: (m: TrackMotion, at: Ticks) => TrackMotion, final: boolean): void {
    const at = this.at();
    if (!this.typedBase) { this.typedBase = this.app.project; this.app.begin(); }
    const base = this.typedBase;
    this.app.update(this.apply(base, fn(this.motion(base), at)));
    if (final) this.endTyped(label);
  }

  private endTyped(label: string): void {
    if (!this.typedBase) return;
    this.typedBase = null;
    this.app.end(label);
  }

  private cancel(): void {
    if (this.typedBase) { this.typedBase = null; this.app.cancel(); }
  }

  private restore(): void {
    if (this.lane === 'position') this.edit('Restore motion', (m, at) => setBoxAt(m, at, IDENTITY_BOX));
    else this.edit(`Restore ${this.lane === 'glow' ? '2D Glow' : '2D Shadow'}`, (m, at) => this.withHalo(m, setHaloAt(this.halo(m), at, this.lane === 'glow' ? DEFAULT_GLOW : DEFAULT_SHADOW)));
  }

  private toggleHalo(lane: 'shadow' | 'glow', on: boolean): void {
    this.edit(on ? `${lane === 'glow' ? '2D Glow' : '2D Shadow'} on` : `${lane === 'glow' ? '2D Glow' : '2D Shadow'} off`, (m) => this.withHalo(m, { ...this.halo(m, lane), on }, lane));
    this.setLane(lane);
  }

  setLane(lane: Lane): void {
    this.lane = lane;
    this.selected.clear();
    this.boxProps.hidden = lane !== 'position';
    this.haloProps.hidden = lane === 'position';
    this.presetBars.shadow.el.hidden = lane !== 'shadow';
    this.presetBars.glow.el.hidden = lane !== 'glow';
    this.fields.Smoothness.el.hidden = lane !== 'position';
    for (const el of this.win.el.querySelectorAll<HTMLElement>('.motion-lane-label')) el.classList.toggle('on', el.dataset.lane === lane);
    this.update();
  }

  private laneKeys(m: TrackMotion, lane: Lane = this.lane): readonly KeyBase[] {
    return lane === 'position' ? m.keys : this.halo(m, lane).keys;
  }

  private withLaneKeys(m: TrackMotion, keys: KeyBase[], lane: Lane = this.lane): TrackMotion {
    if (lane === 'position') return { ...m, keys: keys as TrackMotion['keys'] };
    return this.withHalo(m, { ...this.halo(m, lane), keys: keys as Halo['keys'] }, lane);
  }

  private changeKeys(label: string, fn: (keys: readonly KeyBase[], at: Ticks) => KeyBase[]): void {
    this.edit(label, (m, at) => this.withLaneKeys(m, fn(this.laneKeys(m), at)));
  }

  private addKey(): void {
    this.changeKeys('Add keyframe', (keys, at) => (this.lane === 'position' ? addMotionKey(keys as TrackMotion['keys'], at, boxOf) : addMotionKey(keys as Halo['keys'], at, lookOf)));
  }

  private deleteKeys(): void {
    const at = this.at();
    const keys = this.laneKeys(this.motion());
    const times = this.selected.size ? new Set(this.selected) : new Set(keys.filter((k) => k.time === at).map((k) => k.time));
    if (!times.size) return;
    this.changeKeys('Delete keyframes', (k) => removeKeys(k, times));
    this.selected.clear();
  }

  private jump(where: 'first' | 'prev' | 'next' | 'last'): void {
    const keys = this.laneKeys(this.motion());
    const at = this.at();
    const times = keys.map((k) => k.time);
    const t = where === 'first' ? times[0] : where === 'last' ? times[times.length - 1] : where === 'prev' ? [...times].reverse().find((x) => x < at) : times.find((x) => x > at);
    if (t !== undefined) this.app.seek(t);
  }

  private saveTools(): void {
    void store.savePref('trackMotionTools', tools).catch(() => {});
  }

  private syncTools(): void {
    for (const [k, b] of this.toolButtons) { b.classList.toggle('on', !!tools[k]); b.setAttribute('aria-pressed', String(!!tools[k])); }
  }

  /** Fields, checks and drawings follow the project, the cursor and the lane (not while the user types or drags). */
  update(): void {
    const track = this.track();
    if (!track || track.type !== 'video') { this.win.close(); return; }
    const m = this.motion();
    const at = this.at();
    const [W, H] = this.frame();
    const b = boxAt(m, at);
    for (const [k, c] of Object.entries(this.fields)) {
      const read = (c as NumberControl & { read?: (v: never, W: number, H: number) => number }).read;
      if (!read) continue;
      if (k.startsWith('halo:')) c.set(read(haloAt(this.halo(m), at) as never, W, H));
      else c.set(read(b as never, W, H));
    }
    const keys = this.laneKeys(m);
    const i = keyBefore(keys, at);
    this.interp.value = (keys[Math.max(0, i)] ?? keys[0]).interp;
    if (this.lane === 'position') this.fields.Smoothness.set(m.keys[Math.max(0, i)]?.smoothness ?? 0);
    if (this.lane !== 'position') {
      const c = haloAt(this.halo(m), at).color;
      const hex = (v: number) => Math.round(Math.max(0, Math.min(1, v)) * 255).toString(16).padStart(2, '0');
      if (document.activeElement !== this.color) this.color.value = `#${hex(c[0])}${hex(c[1])}${hex(c[2])}`;
    }
    this.laneChecks.shadow.set(!!m.shadow?.on);
    this.laneChecks.glow.set(!!m.glow?.on);
    this.mode.value = (this.parent ? track.parentMode : track.compositeMode) ?? 'source-alpha';
    if (document.activeElement !== this.timeField) this.timeField.value = formatTimecode(this.app.time, this.app.project.settings.rate);
    const onKey = keys.some((k) => k.time === at);
    this.status.textContent = keys.length > 1 ? (onKey ? 'At a keyframe' : 'Between keyframes: editing adds one') : 'Static (one keyframe): add a keyframe to animate';
    this.requestDraw();
  }

  private requestDraw(): void {
    if (this.drawQueued) return;
    this.drawQueued = true;
    requestAnimationFrame(() => { this.drawQueued = false; this.draw(); this.drawLanes(); });
  }

  // Workspace

  /** Screen pixels per frame pixel at the fitted zoom. */
  private scaleFor(): number {
    const [W, H] = this.frame();
    const r = this.canvas.getBoundingClientRect();
    return Math.min(r.width / (W * 1.6), r.height / (H * 1.6)) || 0.1;
  }

  private zoom(): number {
    if (!this.cam.zoom) { const [W, H] = this.frame(); this.cam = { zoom: this.scaleFor(), cx: W / 2, cy: H / 2 }; }
    return this.cam.zoom;
  }

  private toView(x: number, y: number): Pt {
    const r = this.canvas.getBoundingClientRect();
    const z = this.zoom();
    return [r.width / 2 + (x - this.cam.cx) * z, r.height / 2 + (y - this.cam.cy) * z];
  }

  private toFrame(e: { clientX: number; clientY: number }): Pt {
    const r = this.canvas.getBoundingClientRect();
    const z = this.zoom();
    return [(e.clientX - r.left - r.width / 2) / z + this.cam.cx, (e.clientY - r.top - r.height / 2) / z + this.cam.cy];
  }

  /** The edited shape: the box, or on a halo lane the halo, as a picture→frame map. */
  private shape(m: TrackMotion, at: Ticks): { m: ReturnType<typeof boxMatrix>; center: Pt; pivot: Pt; angle: number } {
    const fr = this.frame();
    const b = boxAt(m, at);
    const bm = boxMatrix(b, fr);
    if (this.lane === 'position') {
      return { m: bm, center: boxCenter(b, fr), pivot: [fr[0] / 2 + (b.x + b.px) * fr[0], fr[1] / 2 - (b.y + b.py) * fr[1]], angle: b.orientation + b.rotation };
    }
    const l = haloAt(this.halo(m), at);
    const hm = compose(haloMatrix(b, l, fr), bm);
    const c = apply(hm, fr[0] / 2, fr[1] / 2);
    return { m: hm, center: c, pivot: c, angle: b.orientation + b.rotation + l.rotation };
  }

  private draw(): void {
    const c = this.canvas;
    const r = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const g = this.g;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = theme.s === DARK_SURFACES ? theme.s.input : theme.s.stage;
    g.fillRect(0, 0, r.width, r.height);
    if (!this.track()) return;
    const [W, H] = this.frame();
    const z = this.zoom();
    this.fields.Zoom.set((z / this.scaleFor()) * 100);
    const [fx0, fy0] = this.toView(0, 0);
    g.fillStyle = theme.s.stageFrame;
    g.fillRect(fx0, fy0, W * z, H * z);
    if (tools.snap) {
      g.fillStyle = theme.stageVeil(0.25);
      const step = Math.max(2, tools.grid);
      const [a0, b0] = this.toFrame({ clientX: r.left, clientY: r.top });
      const [a1, b1] = this.toFrame({ clientX: r.right, clientY: r.bottom });
      if ((a1 - a0) / step < 400 && (b1 - b0) / step < 400) {
        for (let x = Math.ceil((a0 - W / 2) / step) * step + W / 2; x < a1; x += step) {
          for (let y = Math.ceil((b0 - H / 2) / step) * step + H / 2; y < b1; y += step) { const [vx, vy] = this.toView(x, y); g.fillRect(vx, vy, 1, 1); }
        }
      }
    }
    g.strokeStyle = theme.stageVeil(0.62);
    g.lineWidth = 1;
    g.strokeRect(fx0 + 0.5, fy0 + 0.5, W * z, H * z);
    const m = this.motion();
    const at = this.at();
    const poly = (mat: ReturnType<typeof boxMatrix>, dash: number[], color: string) => {
      const pts = [[0, 0], [W, 0], [W, H], [0, H]].map(([x, y]) => this.toView(...apply(mat, x, y)));
      g.setLineDash(dash);
      g.strokeStyle = color;
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
      g.stroke();
      g.setLineDash([]);
      return pts;
    };
    const fr = this.frame();
    const b = boxAt(m, at);
    const bm = boxMatrix(b, fr);
    // The other shapes faintly: halos on a box lane, the box on a halo lane.
    if (this.lane !== 'position') poly(bm, [], theme.stageVeil(0.35));
    for (const lane of ['shadow', 'glow'] as const) {
      const hl = m[lane];
      if (!hl?.on || lane === this.lane) continue;
      poly(compose(haloMatrix(b, haloAt(hl, at), fr), bm), [3, 3], theme.stageVeil(0.3));
    }
    const s = this.shape(m, at);
    const pts = poly(s.m, this.lane === 'position' ? [] : [5, 3], theme.stage);
    // Orientation mark: the picture's top edge is drawn thicker.
    g.lineWidth = 3;
    g.strokeStyle = theme.stage;
    g.beginPath();
    g.moveTo(...pts[0]);
    g.lineTo(...pts[1]);
    g.stroke();
    g.lineWidth = 1;
    g.fillStyle = theme.s.stageInk;
    for (const hd of HANDLES) {
      const [x, y] = this.toView(...apply(s.m, (W * (hd[0] + 1)) / 2, (H * (hd[1] + 1)) / 2));
      const big = handleSize(3.5);
      g.fillRect(x - big, y - big, big * 2, big * 2);
    }
    // Rotation circle around the rotation center, with its axes turned by the box's angle.
    const [px, py] = this.toView(...s.pivot);
    const radius = this.ringRadius(s);
    g.strokeStyle = tools.rotate ? theme.s.stageInk : theme.stageVeil(0.35);
    g.beginPath();
    g.arc(px, py, radius, 0, Math.PI * 2);
    g.stroke();
    const a = rad(s.angle);
    g.beginPath();
    g.moveTo(px, py); g.lineTo(px + Math.cos(a) * radius * 0.6, py - Math.sin(a) * radius * 0.6);
    g.moveTo(px, py); g.lineTo(px - Math.sin(a) * radius * 0.6, py - Math.cos(a) * radius * 0.6);
    g.stroke();
    g.font = '10px system-ui, sans-serif';
    g.fillText('X', px + Math.cos(a) * radius * 0.7, py - Math.sin(a) * radius * 0.7);
    g.fillText('Y', px - Math.sin(a) * radius * 0.7, py - Math.cos(a) * radius * 0.7);
    g.beginPath();
    g.arc(px, py, 4, 0, Math.PI * 2);
    g.stroke();
  }

  private ringRadius(s: { m: ReturnType<typeof boxMatrix> }): number {
    const [W, H] = this.frame();
    const z = this.zoom();
    const w = Math.hypot(s.m[0], s.m[2]) * W * z;
    const hh = Math.hypot(s.m[1], s.m[3]) * H * z;
    return Math.max(24, Math.min(w, hh) / 4);
  }

  private hit(q: Pt): Gesture['kind'] | Handle | null {
    const m = this.motion();
    const s = this.shape(m, this.at());
    const [W, H] = this.frame();
    const v = this.toView(...q);
    const near = (p: Pt, d = HIT_PX) => Math.hypot(p[0] - v[0], p[1] - v[1]) <= d;
    const far = reach(HIT_PX);
    const piv = this.toView(...s.pivot);
    if (this.lane === 'position' && near(piv, 6)) return 'pivot';
    for (const hd of HANDLES) if (near(this.toView(...apply(s.m, (W * (hd[0] + 1)) / 2, (H * (hd[1] + 1)) / 2)))) return hd;
    if (far > HIT_PX) {
      // A finger reaches further, but leaves a small box a middle to move it by.
      const corners = HANDLES.map((hd) => ({ hd, at: this.toView(...apply(s.m, (W * (hd[0] + 1)) / 2, (H * (hd[1] + 1)) / 2)) }));
      const small = Math.min(Math.hypot(s.m[0], s.m[2]) * W, Math.hypot(s.m[1], s.m[3]) * H) * this.zoom();
      const best = nearest(corners, (x) => x.at, v, Math.max(HIT_PX, Math.min(far, small / 3)));
      if (best) return best.hd;
      if (this.lane === 'position' && near(piv, Math.min(far, this.ringRadius(s) / 2))) return 'pivot';
    }
    if (Math.abs(Math.hypot(piv[0] - v[0], piv[1] - v[1]) - this.ringRadius(s)) <= Math.min(far, Math.max(HIT_PX, this.ringRadius(s) / 3))) return 'rotate';
    // Inside the shape: its picture coordinates are inside the frame.
    const inv = (() => { const a = s.m; const det = a[0] * a[3] - a[1] * a[2]; if (!det) return null; return [a[3] / det, -a[1] / det, -a[2] / det, a[0] / det]; })();
    if (inv) {
      const dx = q[0] - s.m[4];
      const dy = q[1] - s.m[5];
      const x = inv[0] * dx + inv[1] * dy;
      const y = inv[2] * dx + inv[3] * dy;
      if (x >= 0 && x <= W && y >= 0 && y <= H) return 'move';
    }
    return null;
  }

  private attachWorkspace(): void {
    const c = this.canvas;
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const before = this.toFrame(e);
      this.cam.zoom = Math.min(64, Math.max(0.005, this.zoom() * Math.exp(-e.deltaY * 0.0015)));
      const after = this.toFrame(e);
      this.cam.cx += before[0] - after[0];
      this.cam.cy += before[1] - after[1];
      this.requestDraw();
    }, { passive: false });
    enableFingers(c, {
      zoom: (k, at) => {
        const r = c.getBoundingClientRect();
        const p = { clientX: r.left + at[0], clientY: r.top + at[1] };
        const before = this.toFrame(p);
        this.cam.zoom = Math.min(64, Math.max(0.005, this.zoom() * k));
        const after = this.toFrame(p);
        this.cam.cx += before[0] - after[0];
        this.cam.cy += before[1] - after[1];
        this.requestDraw();
      },
      pan: (dx, dy) => { const z = this.zoom(); this.cam.zoom = z; this.cam.cx -= dx / z; this.cam.cy -= dy / z; this.requestDraw(); },
      cancel: () => { if (this.gesture) this.cancelGesture(); },
    });
    c.addEventListener('pointermove', (e) => {
      if (this.gesture) { this.gestureMove(e); return; }
      const hit = this.hit(this.toFrame(e));
      c.style.cursor = hit === 'move' ? 'move' : hit === 'rotate' ? 'grab' : hit === 'pivot' ? 'crosshair' : Array.isArray(hit) ? 'nwse-resize' : 'default';
    });
    c.addEventListener('pointerdown', (e) => {
      if (this.gesture || (e.button !== 0 && e.button !== 1)) return;
      c.focus();
      const q = this.toFrame(e);
      const hit = e.button === 1 ? null : this.hit(q);
      const base = this.app.project;
      const m0 = this.motion(base);
      const at = this.at();
      if (!hit) {
        this.gesture = { kind: 'pan', id: e.pointerId, p0: [e.clientX, e.clientY], c0: [this.cam.cx, this.cam.cy] };
      } else if (hit === 'move') {
        this.gesture = { kind: 'move', id: e.pointerId, p0: q, base, m0, at };
      } else if (hit === 'rotate') {
        if (!tools.rotate) return;
        const s = this.shape(m0, at);
        const a0 = deg(Math.atan2(-(q[1] - s.pivot[1]), q[0] - s.pivot[0]));
        this.gesture = { kind: 'rotate', id: e.pointerId, a0, last: a0, turned: 0, base, m0, at, orientation: this.held.has('orient', e, 'alt') };
      } else if (hit === 'pivot') {
        this.gesture = { kind: 'pivot', id: e.pointerId, base, m0, at };
      } else if (Array.isArray(hit)) {
        this.gesture = { kind: 'scale', id: e.pointerId, handle: hit, base, m0, at };
      }
      if (this.gesture && this.gesture.kind !== 'pan') this.app.begin();
      c.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    const end = (e: PointerEvent, keep: boolean) => {
      const gs = this.gesture;
      if (!gs || gs.id !== e.pointerId) return;
      if (keep) this.endGesture(); else this.cancelGesture();
    };
    c.addEventListener('pointerup', (e) => end(e, true));
    c.addEventListener('lostpointercapture', (e) => end(e, true));
    c.addEventListener('pointercancel', (e) => end(e, false));
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (this.lane !== 'position') return;
      const flip = (axis: 'w' | 'h') => () => this.edit(axis === 'w' ? 'Flip horizontal' : 'Flip vertical', (m, at) => { const b = boxAt(m, at); return setBoxAt(m, at, { ...b, [axis]: -b[axis] }); });
      showMenu(e.clientX, e.clientY, [
        { label: 'Restore', run: () => this.restore() },
        { label: 'Center', run: () => this.edit('Center', (m, at) => setBoxAt(m, at, { ...boxAt(m, at), x: 0, y: 0 })) },
        { label: 'Flip Horizontal', run: flip('w') },
        { label: 'Flip Vertical', run: flip('h') },
        null,
        { label: 'Match Output Aspect', title: 'Make the box the project’s shape (its width decides)', run: () => this.edit('Match output aspect', (m, at) => { const b = boxAt(m, at); return setBoxAt(m, at, { ...b, h: Math.sign(b.h || 1) * Math.abs(b.w) }); }) },
        { label: 'Match Square Aspect', title: 'Make the box square (its width decides)', run: () => this.edit('Match square aspect', (m, at) => { const [W, H] = this.frame(); const b = boxAt(m, at); return setBoxAt(m, at, { ...b, h: Math.sign(b.h || 1) * Math.abs(b.w) * (W / H) }); }) },
      ]);
    });
  }

  private gestureMove(e: PointerEvent): void {
    const gs = this.gesture!;
    if (gs.id !== e.pointerId) return;
    if (gs.kind === 'pan') {
      const z = this.zoom();
      this.cam.cx = gs.c0[0] - (e.clientX - gs.p0[0]) / z;
      this.cam.cy = gs.c0[1] - (e.clientY - gs.p0[1]) / z;
      this.requestDraw();
      return;
    }
    if (gs.kind === 'keys' || gs.kind === 'band') return;
    const q = this.toFrame(e);
    const next = this.gestureResult(gs, q, e);
    this.show(this.apply(gs.base, next));
  }

  /** The motion a workspace gesture makes, from where it began. */
  private gestureResult(gs: Exclude<Gesture, { kind: 'pan' | 'keys' | 'band' }>, q: Pt, e: PointerEvent): TrackMotion {
    const [W, H] = this.frame();
    const m0 = gs.m0;
    const at = gs.at;
    const lane = this.lane;
    const s0 = this.shape(m0, at);
    const snap = (v: number) => (tools.snap ? Math.round(v / tools.grid) * tools.grid : v);
    const writeBox = (b: MotionBox) => setBoxAt(m0, at, b);
    const writeLook = (l: HaloLook) => this.withHalo(m0, setHaloAt(this.halo(m0), at, l), lane);
    const b0 = boxAt(m0, at);
    const l0 = haloAt(this.halo(m0), at);
    if (gs.kind === 'move') {
      let dx = q[0] - gs.p0[0];
      let dy = gs.p0[1] - q[1];
      if (this.held.has('straight', e, 'shift')) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (tools.objectSpace) {
        const a = rad(s0.angle);
        let lx = dx * Math.cos(a) + dy * Math.sin(a);
        let ly = -dx * Math.sin(a) + dy * Math.cos(a);
        if (tools.lockX) lx = 0;
        if (tools.lockY) ly = 0;
        dx = lx * Math.cos(a) - ly * Math.sin(a);
        dy = lx * Math.sin(a) + ly * Math.cos(a);
      } else {
        if (tools.lockX) dx = 0;
        if (tools.lockY) dy = 0;
      }
      if (lane === 'position') {
        const x = snap(b0.x * W + dx);
        const y = snap(b0.y * H + dy);
        return writeBox({ ...b0, x: x / W, y: y / H });
      }
      return writeLook({ ...l0, x: l0.x + dx / W, y: l0.y + dy / H });
    }
    if (gs.kind === 'rotate') {
      const a = deg(Math.atan2(-(q[1] - s0.pivot[1]), q[0] - s0.pivot[0]));
      let d = a - gs.last;
      if (d > 180) d -= 360;
      if (d < -180) d += 360;
      gs.turned += d;
      gs.last = a;
      let turned = gs.turned;
      if (this.held.has('straight', e, 'shift')) turned = Math.round(turned / 15) * 15;
      if (lane !== 'position') return writeLook({ ...l0, rotation: l0.rotation + turned });
      return writeBox(gs.orientation ? { ...b0, orientation: b0.orientation + turned } : { ...b0, rotation: b0.rotation + turned });
    }
    if (gs.kind === 'pivot') {
      return writeBox({ ...b0, px: (snap(q[0] - W / 2) / W) - b0.x, py: (snap(H / 2 - q[1]) / H) - b0.y });
    }
    // Resize: the pointer in the shape's own axes (y up), relative to its center.
    const a = rad(s0.angle);
    const vx = q[0] - s0.center[0];
    const vy = s0.center[1] - q[1];
    const lx = vx * Math.cos(a) + vy * Math.sin(a);
    const ly = -vx * Math.sin(a) + vy * Math.cos(a);
    const [ux, uy] = [gs.handle[0], -gs.handle[1]];
    if (lane !== 'position') {
      // A halo handle sits at u·(box half size)·(halo scale) along the halo's axes.
      const hx = (b0.w * W) / 2;
      const hy = (b0.h * H) / 2;
      let sx = ux && hx && !tools.noScaleX ? lx / (ux * hx) : l0.sx;
      let sy = uy && hy && !tools.noScaleY ? ly / (uy * hy) : l0.sy;
      if (tools.lockAspect !== e.shiftKey && l0.sx && l0.sy) {
        const k = ux && uy ? (sx / l0.sx + sy / l0.sy) / 2 : ux ? sx / l0.sx : sy / l0.sy;
        sx = l0.sx * k;
        sy = l0.sy * k;
      }
      return writeLook({ ...l0, sx, sy });
    }
    // The box: its size in pixels (signed), the dragged side to the pointer, the other side fixed or mirrored.
    const w0 = b0.w * W;
    const h0 = b0.h * H;
    const centered = tools.fromCenter !== e.altKey;
    const side = (u: number, l: number, size0: number) => {
      if (!u) return { size: size0, shift: 0 };
      if (centered) return { size: (2 * l) / u, shift: 0 };
      const anchor = (-u * size0) / 2;
      return { size: (l - anchor) / u, shift: (anchor + l) / 2 };
    };
    let sxr = tools.noScaleX ? { size: w0, shift: 0 } : side(ux, lx, w0);
    let syr = tools.noScaleY ? { size: h0, shift: 0 } : side(uy, ly, h0);
    if (tools.lockAspect !== e.shiftKey && w0 && h0) {
      const k = ux && uy ? (sxr.size / w0 + syr.size / h0) / 2 : ux ? sxr.size / w0 : syr.size / h0;
      const fit = (u: number, size0: number) => (centered || !u ? { size: size0 * k, shift: 0 } : { size: size0 * k, shift: (u * size0 * (k - 1)) / 2 });
      sxr = fit(ux, w0);
      syr = fit(uy, h0);
    }
    // The center moves with an anchored side: back from the shape's axes to the frame's (y up).
    const sx = sxr.shift * Math.cos(a) - syr.shift * Math.sin(a);
    const sy = sxr.shift * Math.sin(a) + syr.shift * Math.cos(a);
    return writeBox({ ...b0, w: sxr.size / W, h: syr.size / H, x: b0.x + sx / W, y: b0.y + sy / H });
  }

  /** Shows a gesture's state: in the project (Live Preview) or only here. */
  private show(next: Project): void {
    if (this.app.prefs.livePreview) { this.pending = null; this.app.update(next); }
    else { this.pending = next; this.update(); }
  }

  private gestureLabel(gs: Gesture): string {
    return gs.kind === 'move' ? 'Move track' : gs.kind === 'scale' ? 'Resize track' : gs.kind === 'rotate' ? 'Rotate track' : gs.kind === 'pivot' ? 'Move rotation center' : 'Move keyframes';
  }

  private endGesture(): void {
    const gs = this.gesture;
    this.gesture = null;
    if (!gs || gs.kind === 'pan' || gs.kind === 'band') return;
    if (this.pending) { this.app.update(this.pending); this.pending = null; }
    this.app.end(this.gestureLabel(gs));
  }

  cancelGesture(): void {
    const gs = this.gesture;
    this.gesture = null;
    this.pending = null;
    if (gs?.kind === 'band') this.selected = gs.before;
    else if (gs && gs.kind !== 'pan') this.app.cancel();
    this.update();
  }

  // Lanes

  private laneRange(): { t0: number; span: number } {
    if (!this.view.span) {
      const m = this.motion();
      const end = Math.max(projectEnd(this.app.project), ...[m.keys, m.shadow?.keys ?? [], m.glow?.keys ?? []].flat().map((k) => k.time), this.app.time);
      this.view = { t0: 0, span: Math.max(10 * TICKS_PER_SECOND, end * 1.1) };
    }
    return this.view;
  }

  private zoomLanes(k: number, about?: Ticks): void {
    const v = this.laneRange();
    const center = Math.min(Math.max(about ?? this.app.time, v.t0), v.t0 + v.span);
    const span = Math.max(longestFrame(this.app.project.settings.rate) * 8, Math.min(24 * 3600 * TICKS_PER_SECOND, v.span * k));
    this.view = { span, t0: Math.max(0, center - (center - v.t0) * (span / v.span)) };
    this.requestDraw();
  }

  private laneX(t: Ticks): number {
    const v = this.laneRange();
    return ((t - v.t0) / v.span) * this.lanes.getBoundingClientRect().width;
  }

  private laneT(x: number): Ticks {
    const v = this.laneRange();
    return Math.max(0, v.t0 + (x / Math.max(1, this.lanes.getBoundingClientRect().width)) * v.span);
  }

  private drawLanes(): void {
    const c = this.lanes;
    const r = c.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(r.width * dpr) || c.height !== Math.round(r.height * dpr)) { c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr); }
    const g = this.lg;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = theme.s.input;
    g.fillRect(0, 0, r.width, r.height);
    g.fillStyle = theme.s.panel;
    g.fillRect(0, 0, r.width, RULER_H);
    const rate = this.app.project.settings.rate;
    const v = this.laneRange();
    const step = [0.1, 0.5, 1, 2, 5, 10, 30, 60, 300, 600, 1800].find((s) => (s * TICKS_PER_SECOND / v.span) * r.width >= 70) ?? 3600;
    g.fillStyle = theme.s.dim;
    g.font = '10px ui-monospace, Consolas, monospace';
    for (let t = Math.ceil(v.t0 / (step * TICKS_PER_SECOND)) * step * TICKS_PER_SECOND; t < v.t0 + v.span; t += step * TICKS_PER_SECOND) {
      const x = this.laneX(t);
      g.fillRect(Math.round(x), RULER_H - 6, 1, 6);
      g.fillText(formatTimecode(t, rate), x + 3, 11);
    }
    const m = this.motion();
    const lanes: Lane[] = ['position', 'shadow', 'glow'];
    lanes.forEach((lane, i) => {
      const y = RULER_H + i * LANE_H;
      g.fillStyle = lane === this.lane ? theme.s.panel2 : theme.s.input;
      g.fillRect(0, y, r.width, LANE_H - 1);
      const on = lane === 'position' || !!m[lane]?.on;
      const keys = lane === 'position' ? m.keys : m[lane]?.keys ?? [];
      for (const k of keys) {
        const x = this.laneX(k.time);
        if (x < -6 || x > r.width + 6) continue;
        const sel = lane === this.lane && this.selected.has(k.time);
        g.fillStyle = sel ? theme.s.pick : on ? theme.ink : theme.s.mark;
        g.beginPath();
        g.moveTo(x, y + 4); g.lineTo(x + 5, y + LANE_H / 2); g.lineTo(x, y + LANE_H - 5); g.lineTo(x - 5, y + LANE_H / 2);
        g.closePath();
        g.fill();
      }
    });
    if (this.gesture?.kind === 'band') { const [a, b] = [this.laneX(Math.min(...this.selected, Infinity)), this.laneX(Math.max(...this.selected, -Infinity))]; if (Number.isFinite(a) && Number.isFinite(b)) { g.fillStyle = theme.tint(0.18); g.fillRect(a - 6, RULER_H + lanes.indexOf(this.gesture.lane) * LANE_H, b - a + 12, LANE_H - 1); } }
    const cx = this.laneX(this.app.time);
    g.fillStyle = theme.s.text;
    g.fillRect(Math.round(cx), 0, 1, r.height);
  }

  private attachLanes(): void {
    const c = this.lanes;
    enableFingers(c, {
      zoom: (k, [x]) => this.zoomLanes(1 / k, this.laneT(x)),
      pan: (dx) => { const v = this.laneRange(); this.view = { ...v, t0: Math.max(0, v.t0 - (dx / Math.max(1, c.getBoundingClientRect().width)) * v.span) }; this.requestDraw(); },
      cancel: () => { if (this.gesture) this.cancelGesture(); },
    });
    const laneAt = (y: number): Lane | null => {
      const i = Math.floor((y - RULER_H) / LANE_H);
      return y < RULER_H ? null : (['position', 'shadow', 'glow'] as const)[i] ?? null;
    };
    const keyAt = (lane: Lane, x: number): Ticks | null => {
      const keys = this.laneKeys(this.motion(), lane);
      let best: Ticks | null = null;
      let bd = reach(7);
      for (const k of keys) { const d = Math.abs(this.laneX(k.time) - x); if (d <= bd) { bd = d; best = k.time; } }
      return best;
    };
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      if (e.ctrlKey) { this.zoomLanes(Math.exp(e.deltaY * 0.002)); return; }
      const v = this.laneRange();
      const d = (e.deltaX || e.deltaY) / Math.max(1, c.getBoundingClientRect().width) * v.span;
      this.view = { ...v, t0: Math.max(0, v.t0 + d) };
      this.requestDraw();
    }, { passive: false });
    c.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || this.gesture) return;
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left;
      const lane = laneAt(e.clientY - r.top);
      if (lane && lane !== this.lane) this.setLane(lane);
      const rate = this.app.project.settings.rate;
      const t = lane ? keyAt(lane, x) : null;
      if (lane && t !== null) {
        const more = this.laneHeld.has('select', e, 'ctrl');
        // With the Select button a tap also takes one out (when it was not dragged).
        const unpick = this.laneHeld.has('select') && this.selected.has(t) ? t : undefined;
        if (!more && !this.selected.has(t)) this.selected.clear();
        this.selected.add(t);
        this.app.seek(t);
        this.gesture = { kind: 'keys', id: e.pointerId, x0: x, base: this.app.project, m0: this.motion(this.app.project), times: new Set(this.selected), lane, ...(unpick !== undefined ? { unpick } : {}) };
        this.app.begin();
      } else if (this.laneHeld.has('select') && lane) {
        this.gesture = { kind: 'band', id: e.pointerId, x0: x, before: new Set(this.selected), lane };
      } else {
        this.selected.clear();
        this.app.seek(snapToFrame(this.laneT(x), rate));
      }
      c.setPointerCapture(e.pointerId);
      this.requestDraw();
    });
    c.addEventListener('pointermove', (e) => {
      const gs = this.gesture;
      const r = c.getBoundingClientRect();
      const x = e.clientX - r.left;
      if (!gs) { if (e.buttons === 1) this.app.seek(snapToFrame(this.laneT(x), this.app.project.settings.rate)); return; }
      if (gs.kind === 'band' && gs.id === e.pointerId) {
        const [lo, hi] = [Math.min(gs.x0, x), Math.max(gs.x0, x)];
        this.selected = new Set([...gs.before, ...this.laneKeys(this.motion(), gs.lane).map((k) => k.time).filter((t) => this.laneX(t) >= lo && this.laneX(t) <= hi)]);
        this.requestDraw();
        return;
      }
      if (gs.kind !== 'keys' || gs.id !== e.pointerId) return;
      const rate = this.app.project.settings.rate;
      const keys = this.laneKeys(gs.m0, gs.lane);
      const first = Math.min(...gs.times);
      const target = snapToFrame(first + (this.laneT(x) - this.laneT(gs.x0)), rate);
      const d = clampKeyShift(keys, gs.times, target - first, 1, -first, Infinity);
      const moved = shiftKeys(keys, gs.times, d);
      this.selected = new Set([...gs.times].map((t) => t + d));
      this.show(this.apply(gs.base, this.withLaneKeys(gs.m0, moved, gs.lane)));
    });
    const end = (e: PointerEvent, keep: boolean) => {
      const gs = this.gesture;
      if ((gs?.kind !== 'keys' && gs?.kind !== 'band') || gs.id !== e.pointerId) return;
      if (gs.kind === 'band') { if (!keep) this.selected = gs.before; this.gesture = null; this.requestDraw(); return; }
      if (keep && gs.unpick !== undefined && [...gs.times].every((t) => this.selected.has(t))) this.selected.delete(gs.unpick);
      if (keep) this.endGesture(); else this.cancelGesture();
    };
    c.addEventListener('pointerup', (e) => end(e, true));
    c.addEventListener('lostpointercapture', (e) => end(e, true));
    c.addEventListener('pointercancel', (e) => end(e, false));
    c.addEventListener('dblclick', (e) => {
      const r = c.getBoundingClientRect();
      const lane = laneAt(e.clientY - r.top);
      if (!lane) return;
      this.setLane(lane);
      this.app.seek(snapToFrame(this.laneT(e.clientX - r.left), this.app.project.settings.rate));
      this.addKey();
    });
    c.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        { label: 'Add Keyframe', key: 'Ins', run: () => this.addKey() },
        { label: 'Delete Keyframes', key: 'Del', run: () => this.deleteKeys(), disabled: !this.selected.size },
        null,
        ...INTERPS.map((i) => ({ label: INTERP_LABELS[i], run: () => this.changeKeys('Keyframe type', (keys) => setInterp(keys, this.selected.size ? new Set(this.selected) : new Set([keys[Math.max(0, keyBefore(keys, this.at()))].time]), i)) })),
      ]);
    });
  }
}

function section(title: string, ...children: (HTMLElement | null)[]): HTMLElement {
  return h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, title), ...children);
}
