/**
 * Mask mode of the Pan/Crop workspace (0.2.3): drawing and editing an
 * event's Bézier masks over its source picture, with typed fields for every
 * number. The Pan/Crop editor owns the canvas, the camera and the edit
 * transaction; this module owns the mask tools, the selection and the mask
 * gestures, and draws the paths over the workspace.
 *
 * What is edited where (`mask.ts`): positions, handles, opacity and feather
 * amount at the keyframe cursor (a static mask everywhere, an animated one at
 * the key there, made exactly if needed); a path's mode, feather kind,
 * anti-aliasing and closing, adding and removing paths and anchors at every
 * key. Each gesture is one undo step; Esc or a canceled pointer reverts it.
 * The editor works in the current source's pixels and stores the Pan/Crop's
 * reference coordinates (`ref`), so replaced media keeps the mask in place.
 */

import { theme } from './theme.ts';
import type { App } from '../app.ts';
import type { AnchorKind, MaskAnchor, MaskFeather, MaskMode, MaskPath, PanMask, VideoEvent } from '../core/model.ts';
import { sourceSize } from '../core/model.ts';
import {
  ANCHOR_KINDS, MAX_FEATHER, activePath, addPath, affineAbout, anchor, createMask, cubicPoint, editPathAllKeys, ellipsePath, evalMask, insertAnchor, insidePath, maskCoverage, maskId,
  featherBase, maskIds, maskSignature, nearestOnPath, newPath, pathBounds, pathsToSource, rectanglePath, removeAnchors, removePath, segment, segmentCount, setAnchorKind, setHandle, transformPath,
  writeMaskAt, type Affine, type MaskState,
} from '../core/mask.ts';
import { refMapping, type RefMap } from '../core/pancrop.ts';
import type { Ticks } from '../core/time.ts';
import { store } from '../persist/store.ts';
import { checkControl, h, icon, numberControl, type NumberControl } from './dom.ts';
import { Held, nearest, reach } from './fingers.ts';

export type Pt = [number, number];
export type MaskTool = 'normal' | 'pen' | 'add' | 'remove' | 'tangent' | 'rect' | 'ellipse' | 'transform';

/** What the Pan/Crop editor lends the mask mode. */
export interface MaskHost {
  readonly app: App;
  event(): VideoEvent | null;
  /** The keyframe cursor's animation time for the event. */
  at(e: VideoEvent): Ticks;
  /** Source pixels → workspace pixels with the current camera. */
  toView(x: number, y: number): Pt;
  /** Workspace pixels → source pixels, frozen with the camera as it is now (for a gesture). */
  toSourceNow(): (x: number, y: number) => Pt;
  zoom(): number;
  /** One history transaction per edit: `change` gets the event as it was when the edit began. */
  edit(label: string, change: (e: VideoEvent) => VideoEvent, final: boolean): void;
  /** Ends the open edit keeping what it did (one undo step named `label`); nothing when none is open. */
  finishEdit(label: string): void;
  cancelEdit(): void;
  requestDraw(): void;
}

const TOOLS: { tool: MaskTool; label: string; title: string; icon: string }[] = [
  { tool: 'normal', label: 'Edit', title: 'Normal edit: select and drag anchors, handles and paths (Shift adds to the selection, Alt splits a handle)', icon: 'maskEdit' },
  { tool: 'pen', label: 'Pen', title: 'Anchor creation: click to add anchors, drag to pull out handles; click the first anchor (or press Enter) to close the path', icon: 'maskPen' },
  { tool: 'add', label: 'Add', title: 'Add anchor: click on a path to insert an anchor there (the curve keeps its shape)', icon: 'maskAdd' },
  { tool: 'remove', label: 'Delete', title: 'Delete anchor: click an anchor to remove it', icon: 'maskRemove' },
  { tool: 'tangent', label: 'Split', title: 'Split tangent: drag a handle on its own, or drag from an anchor to pull out new handles; click an anchor with handles to make it a corner', icon: 'maskTangent' },
  { tool: 'rect', label: 'Rect', title: 'Rectangle or square mask: drag (Shift: square, Ctrl: from the center)', icon: 'maskRect' },
  { tool: 'ellipse', label: 'Oval', title: 'Oval or circle mask: drag (Shift: circle, Ctrl: from the center)', icon: 'maskEllipse' },
  { tool: 'transform', label: 'Move', title: 'Transform the selected path: drag inside to move, a handle to scale (Shift: uniformly), the round handle to rotate (Shift: 15° steps)', icon: 'maskTransform' },
];

const MODES: { value: MaskMode; label: string }[] = [{ value: 'positive', label: 'Positive' }, { value: 'negative', label: 'Negative' }, { value: 'disabled', label: 'Disabled' }];
const FEATHERS: { value: MaskFeather; label: string }[] = [{ value: 'none', label: 'None' }, { value: 'in', label: 'Inside' }, { value: 'out', label: 'Outside' }, { value: 'both', label: 'Both' }];
const KIND_LABELS: Record<AnchorKind, string> = { corner: 'Corner', smooth: 'Smooth (in line)', even: 'Even (in line, equal)', split: 'Split' };

const ANCHOR_PX = 4;
const HANDLE_PX = 3.5;
const HIT_PX = 7;

interface Prefs { tool: MaskTool; overlay: boolean }
let prefs: Prefs = { tool: 'normal', overlay: true };
void store.loadPref<Partial<Prefs>>('maskTools').then((p) => { if (p) prefs = { ...prefs, ...p }; }).catch(() => {});

type Gesture =
  | { kind: 'anchors'; pointerId: number; pathId: string; ids: Set<string>; p0: Pt; toSource: (x: number, y: number) => Pt; moved: boolean }
  | { kind: 'handle'; pointerId: number; pathId: string; anchorId: string; which: 'in' | 'out'; split: boolean; toSource: (x: number, y: number) => Pt }
  | { kind: 'path'; pointerId: number; pathId: string; p0: Pt; toSource: (x: number, y: number) => Pt }
  | { kind: 'pull'; pointerId: number; pathId: string; anchorId: string; p0: Pt; toSource: (x: number, y: number) => Pt; moved: boolean; all: boolean; prep?: (e: VideoEvent) => VideoEvent }
  | { kind: 'shape'; pointerId: number; shape: 'rect' | 'ellipse'; pathId: string; p0: Pt; toSource: (x: number, y: number) => Pt }
  | { kind: 'transform'; pointerId: number; pathId: string; mode: 'move' | 'rotate' | 'scale'; hx: number; hy: number; p0: Pt; box: [number, number, number, number]; toSource: (x: number, y: number) => Pt };

/** The map from the current source's pixels to the keys' own (the Pan/Crop reference), and back. */
type Frame = RefMap;
const frameOf = (e: VideoEvent, src: [number, number]): Frame => refMapping(e.panCrop.ref ?? src, src, e.panCrop.fit);
/** An affine map given in source pixels, as the same map in reference pixels. */
function inRef(f: Frame, m: Affine): Affine {
  // ref = k·src + o (k for each axis); src = (ref − o)/k; M_ref = T(o)·S(k)·M·S(1/k)·T(−o).
  const [a, b0, c0, d, e, g] = m;
  const b = (b0 * f.ky) / f.kx;
  const c = (c0 * f.kx) / f.ky;
  const ex = f.kx * e + f.ox - (a * f.ox + c * f.oy);
  const ey = f.ky * g + f.oy - (b * f.ox + d * f.oy);
  return [a, b, c, d, ex, ey];
}

export class MaskEditor {
  readonly props: HTMLElement;
  readonly tools: HTMLElement;
  private readonly host: MaskHost;
  /** For fingers: what Shift, Ctrl and Alt do with a mouse. */
  readonly held = new Held('Mask editing', [
    { id: 'more', label: 'Add points', title: 'taps add points to the selection or take them out' },
    { id: 'split', label: 'Split', title: 'a handle turns alone, not with the one across' },
    { id: 'even', label: 'Even', title: 'squares and circles, scaling in proportion, turns in steps of 15°' },
    { id: 'center', label: 'Centered', title: 'shapes are drawn and scaled from their middle' }]);
  private gesture: Gesture | null = null;
  /** The selected path and anchors (view state, not saved). */
  private pathId: string | null = null;
  private anchorIds = new Set<string>();
  /** Select the last path when none is (until the user clears the selection). */
  private autoSelect = true;
  /** The path the pen is drawing (open, being extended). */
  private drawing: string | null = null;
  private toolButtons = new Map<MaskTool, HTMLButtonElement>();
  private checks: Record<'enabled' | 'applyToFx' | 'closed' | 'antialias' | 'overlay', { el: HTMLElement; set(v: boolean): void }>;
  private fields: Record<'opacity' | 'feather' | 'x' | 'y' | 'w' | 'h' | 'rotate' | 'ax' | 'ay' | 'ix' | 'iy' | 'ox' | 'oy', NumberControl>;
  private modeSelect: HTMLSelectElement;
  private featherSelect: HTMLSelectElement;
  private kindSelect: HTMLSelectElement;
  private pathList: HTMLSelectElement;
  private pathSection: HTMLElement;
  private anchorSection: HTMLElement;
  private info: HTMLElement;
  private overlay: { sig: string; canvas: OffscreenCanvas } | null = null;

  constructor(host: MaskHost) {
    this.host = host;
    const onCancel = () => host.cancelEdit();
    const atCursor = (label: string, fn: (p: MaskPath, f: Frame) => MaskPath) => (final: boolean) => this.editAtCursor(label, fn, final);
    const sel = <T extends string>(label: string, options: { value: T; label: string }[], onChange: (v: T) => void) => {
      const s = h('select', { 'aria-label': label, title: label }, ...options.map((o) => h('option', { value: o.value }, o.label)));
      s.addEventListener('change', () => onChange(s.value as T));
      return s;
    };
    this.modeSelect = sel('Mode', MODES, (v) => this.editAllKeys('Mask mode', (p) => ({ ...p, mode: v })));
    this.featherSelect = sel('Feather type', FEATHERS, (v) => this.editAllKeys('Mask feather type', (p) => ({ ...p, feather: v })));
    this.kindSelect = sel('Anchor kind', ANCHOR_KINDS.map((k) => ({ value: k, label: KIND_LABELS[k] })), (v) => this.editAnchorsAt('Anchor kind', (a) => setAnchorKind(a, v), true));
    this.pathList = h('select', { 'aria-label': 'Mask paths', title: 'The event\'s mask paths, in the order they apply', size: 4, class: 'mask-paths' });
    this.pathList.addEventListener('change', () => { this.pathId = this.pathList.value || null; this.autoSelect = true; this.anchorIds.clear(); this.drawing = null; this.update(); });
    this.checks = {
      enabled: checkControl('Mask', false, (v) => this.editMask('Mask on/off', (m, e) => (m ? { ...m, enabled: v } : v ? createMask(e.offset) : m)), 'The Mask lane\'s switch: off, the event shows unmasked (the paths stay)'),
      applyToFx: checkControl('Apply to FX', false, (v) => this.editMask('Apply mask to FX', (m, e) => ({ ...(m ?? createMask(e.offset)), applyToFx: v })), 'On: the event\'s effects after Pan/Crop work inside the mask only; off: the mask cuts the event\'s picture'),
      closed: checkControl('Closed', true, (v) => this.editAllKeys(v ? 'Close mask path' : 'Open mask path', (p) => ({ ...p, closed: v && p.anchors.length >= 2 })), 'An open path masks nothing'),
      antialias: checkControl('Anti-alias', true, (v) => this.editAllKeys('Mask anti-aliasing', (p) => ({ ...p, antialias: v })), 'Smooth edges over a pixel'),
      overlay: checkControl('Show mask', prefs.overlay, (v) => { prefs = { ...prefs, overlay: v }; this.savePrefs(); host.requestDraw(); }, 'Dim what the mask removes in the workspace'),
    };
    // Bounds of the selected path at the cursor, in the current source's pixels.
    const bounds = (p: MaskPath, f: Frame) => { const b = pathBounds(p)!; return [(b[0] - f.ox) / f.kx, (b[1] - f.oy) / f.ky, (b[2] - f.ox) / f.kx, (b[3] - f.oy) / f.ky]; };
    // Labelled "Path X" and so on for assistive technology (the Pan/Crop window has its own X, Y, Width
    // and Height), shown short under the Path section's "Position" heading.
    const transformField = (label: string, unit: string, step: number, digits: number, make: (b: number[], v: number) => Affine, min?: number, short?: string) => numberControl(label, 0, {
      step, digits, unit, min, short,
      onInput: (v, final) => this.editAtCursor(`Mask ${(short ?? label).toLowerCase()}`, (p, f) => transformPath(p, inRef(f, make(bounds(p, f), v))), final),
      onCancel,
    });
    const anchorField = (label: string, key: 'x' | 'y' | 'ix' | 'iy' | 'ox' | 'oy') => numberControl(label, 0, {
      step: 1, digits: 2, unit: 'px',
      onInput: (v, final) => this.editAnchorsAt(`Anchor ${label.toLowerCase()}`, (a, f) => {
        if (key === 'x') return { ...a, x: v * f.kx + f.ox };
        if (key === 'y') return { ...a, y: v * f.ky + f.oy };
        const which = key[0] === 'i' ? 'in' : 'out';
        const cur: Pt = which === 'in' ? [a.ix, a.iy] : [a.ox, a.oy];
        const next: Pt = key[1] === 'x' ? [v * f.kx, cur[1]] : [cur[0], v * f.ky];
        return setHandle(a, which, next[0], next[1], a.kind === 'corner' ? 'split' : a.kind);
      }, final),
      onCancel,
    });
    this.fields = {
      opacity: numberControl('Path opacity', 100, { short: 'Opacity', step: 1, min: 0, max: 100, digits: 1, unit: '%', onInput: (v, final) => atCursor('Mask opacity', (p) => ({ ...p, opacity: v / 100 }))(final), onCancel }),
      feather: numberControl('Feather', 0, { step: 0.5, min: 0, max: MAX_FEATHER * 100, digits: 2, unit: '%', title: 'How far the edge softens, as a percentage of the source\'s shorter side', onInput: (v, final) => atCursor('Mask feather', (p) => ({ ...p, featherAmount: v / 100 }))(final), onCancel }),
      x: transformField('Path X', 'px', 1, 2, (b, v) => [1, 0, 0, 1, v - (b[0] + b[2]) / 2, 0], undefined, 'X'),
      y: transformField('Path Y', 'px', 1, 2, (b, v) => [1, 0, 0, 1, 0, v - (b[1] + b[3]) / 2], undefined, 'Y'),
      w: transformField('Path width', 'px', 1, 2, (b, v) => affineAbout((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, b[2] > b[0] ? v / (b[2] - b[0]) : 1, 1, 0), 0.01, 'Width'),
      h: transformField('Path height', 'px', 1, 2, (b, v) => affineAbout((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, 1, b[3] > b[1] ? v / (b[3] - b[1]) : 1, 0), 0.01, 'Height'),
      rotate: transformField('Rotate by', '°', 1, 2, (b, v) => affineAbout((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, 1, 1, v)),
      ax: anchorField('Anchor X', 'x'), ay: anchorField('Anchor Y', 'y'),
      ix: anchorField('In X', 'ix'), iy: anchorField('In Y', 'iy'),
      ox: anchorField('Out X', 'ox'), oy: anchorField('Out Y', 'oy'),
    };
    const section = (title: string, ...children: (HTMLElement | null)[]) => h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, title), ...children);
    const btn = (label: string, title: string, run: () => void) => h('button', { type: 'button', title, onclick: run }, label);
    this.info = h('span', { class: 'hint' });
    this.pathSection = section('Path',
      h('label', { class: 'field' }, h('span', {}, 'Mode'), this.modeSelect),
      this.checks.closed.el, this.checks.antialias.el,
      this.fields.opacity.el,
      h('label', { class: 'field' }, h('span', {}, 'Feather type'), this.featherSelect),
      this.fields.feather.el,
      h('div', { class: 'section-label sub' }, 'Position'),
      this.fields.x.el, this.fields.y.el, this.fields.w.el, this.fields.h.el, this.fields.rotate.el,
      h('div', { class: 'button-row wrap' },
        btn('Flip H', 'Flip the path horizontally about its center (at the cursor)', () => this.flip(-1, 1)),
        btn('Flip V', 'Flip the path vertically about its center (at the cursor)', () => this.flip(1, -1)),
        btn('Duplicate', 'Copy the path (all keyframes), offset a little', () => this.duplicate()),
        btn('Delete', 'Remove the path (all keyframes)', () => this.deletePath()),
      ),
      h('div', { class: 'button-row wrap' },
        btn('Up', 'Apply this path earlier (paths add and take away in order)', () => this.reorder(-1)),
        btn('Down', 'Apply this path later', () => this.reorder(1)),
      ),
    );
    this.anchorSection = section('Anchor',
      this.fields.ax.el, this.fields.ay.el, this.fields.ix.el, this.fields.iy.el, this.fields.ox.el, this.fields.oy.el,
      h('label', { class: 'field' }, h('span', {}, 'Kind'), this.kindSelect),
    );
    this.props = h('div', { class: 'mask-props' },
      section('Mask', this.checks.enabled.el, this.checks.applyToFx.el, this.checks.overlay.el, this.info),
      section('Paths', this.pathList),
      this.pathSection,
      this.anchorSection,
    );
    this.tools = h('span', { class: 'segmented mask-tools', role: 'toolbar', 'aria-label': 'Mask tools' },
      ...TOOLS.map((t) => {
        const b = h('button', { type: 'button', class: 'seg', title: t.title, 'aria-label': t.title, 'data-tool': t.tool }, icon(t.icon, 14), t.label);
        b.addEventListener('click', () => this.setTool(t.tool));
        this.toolButtons.set(t.tool, b);
        return b;
      }));
    this.syncTool();
  }

  get tool(): MaskTool { return prefs.tool; }
  get busy(): boolean { return !!this.gesture; }

  setTool(tool: MaskTool): void {
    if (this.gesture) return;
    prefs = { ...prefs, tool };
    if (tool !== 'pen') this.drawing = null;
    this.savePrefs();
    this.syncTool();
    this.host.requestDraw();
  }

  private savePrefs(): void { void store.savePref('maskTools', prefs).catch(() => {}); }

  private syncTool(): void {
    for (const [t, b] of this.toolButtons) { b.classList.toggle('on', t === prefs.tool); b.setAttribute('aria-pressed', String(t === prefs.tool)); }
  }

  /** The current source size and the reference map for an event. */
  private frame(e: VideoEvent): { src: [number, number]; f: Frame } {
    const src = sourceSize(this.host.app.project, e);
    return { src, f: frameOf(e, src) };
  }

  /** The paths at the cursor in the keys' coordinates. */
  private pathsAt(e: VideoEvent): MaskPath[] {
    const m = e.panCrop.mask;
    return m ? evalMask(m, this.host.at(e)) : [];
  }

  private selectedPath(e: VideoEvent): MaskPath | null {
    return this.pathsAt(e).find((p) => p.id === this.pathId) ?? null;
  }

  // Edits

  private withMask(e: VideoEvent, fn: (m: PanMask | undefined) => PanMask | undefined): VideoEvent {
    const mask = fn(e.panCrop.mask);
    if (mask === e.panCrop.mask) return e;
    const { mask: _m, ...pc } = e.panCrop;
    return { ...e, panCrop: mask ? { ...pc, mask } : pc };
  }

  private editMask(label: string, fn: (m: PanMask | undefined, e: VideoEvent) => PanMask | undefined): void {
    this.host.edit(label, (e) => this.withMask(e, (m) => fn(m, e)), true);
  }

  /** Changes the selected path at the keyframe cursor (positions, handles, opacity, feather amount). */
  private editAtCursor(label: string, fn: (p: MaskPath, f: Frame) => MaskPath, final: boolean, id = this.pathId): void {
    if (!id) return;
    this.host.edit(label, (e) => {
      const { f } = this.frame(e);
      const at = this.host.at(e);
      return this.withMask(e, (m) => (m ? writeMaskAt(m, at, (paths) => paths.map((p) => (p.id === id ? fn(p, f) : p))) : m));
    }, final);
  }

  /** Changes the selected path at every key (settings that hold all along, topology). */
  private editAllKeys(label: string, fn: (p: MaskPath) => MaskPath | null, final = true): void {
    const id = this.pathId;
    if (!id) return;
    this.host.edit(label, (e) => this.withMask(e, (m) => (m ? editPathAllKeys(m, id, (p) => fn(p)) : m)), final);
  }

  /** Changes the selected anchors at the cursor. */
  private editAnchorsAt(label: string, fn: (a: MaskAnchor, f: Frame) => MaskAnchor, final: boolean): void {
    const ids = new Set(this.anchorIds);
    if (!ids.size) return;
    this.editAtCursor(label, (p, f) => ({ ...p, anchors: p.anchors.map((a) => (ids.has(a.id) ? fn(a, f) : a)) }), final);
  }

  private flip(sx: number, sy: number): void {
    this.editAtCursor('Flip mask path', (p) => {
      const b = pathBounds(p)!;
      return transformPath(p, affineAbout((b[0] + b[2]) / 2, (b[1] + b[3]) / 2, sx, sy, 0));
    }, true);
  }

  private duplicate(): void {
    const id = this.pathId;
    if (!id) return;
    let made = '';
    this.host.edit('Duplicate mask path', (e) => this.withMask(e, (m) => {
      if (!m) return m;
      const taken = maskIds(m);
      made = maskId(taken);
      const offset = 12 * this.frame(e).f.kx;
      return { ...m, keys: m.keys.map((k) => {
        const p = k.paths.find((x) => x.id === id);
        return p ? { ...k, paths: [...k.paths, transformPath({ ...p, id: made }, [1, 0, 0, 1, offset, offset])] } : k;
      }) };
    }), true);
    if (made) { this.pathId = made; this.anchorIds.clear(); }
  }

  private deletePath(): void {
    const id = this.pathId;
    if (!id) return;
    this.host.edit('Delete mask path', (e) => this.withMask(e, (m) => (m ? removePath(m, id) : m)), true);
    this.pathId = null;
    this.anchorIds.clear();
    if (this.drawing === id) this.drawing = null;
  }

  private reorder(dir: number): void {
    const id = this.pathId;
    if (!id) return;
    this.host.edit('Reorder mask paths', (e) => this.withMask(e, (m) => (m ? { ...m, keys: m.keys.map((k) => {
      const i = k.paths.findIndex((p) => p.id === id);
      const j = i + dir;
      if (i < 0 || j < 0 || j >= k.paths.length) return k;
      const paths = k.paths.slice();
      [paths[i], paths[j]] = [paths[j], paths[i]];
      return { ...k, paths };
    }) } : m)), true);
  }

  /** Deletes the selected anchors, or the selected path when no anchor is selected. */
  deleteSelection(): boolean {
    const id = this.pathId;
    if (!id) return false;
    if (this.anchorIds.size) {
      const ids = new Set(this.anchorIds);
      this.host.edit('Delete mask anchors', (e) => this.withMask(e, (m) => (m ? removeAnchors(m, id, ids) : m)), true);
      this.anchorIds.clear();
    } else this.deletePath();
    return true;
  }

  /** Closes the path the pen is drawing (Enter). */
  closeDrawing(): boolean {
    const id = this.drawing;
    if (!id) return false;
    this.drawing = null;
    this.host.edit('Close mask path', (e) => this.withMask(e, (m) => (m ? editPathAllKeys(m, id, (p) => ({ ...p, closed: p.anchors.length >= 2 })) : m)), true);
    return true;
  }

  /** Esc: ends drawing (the path stays open) or clears the selection; false when there was nothing to end. */
  escape(): boolean {
    if (this.drawing) { this.drawing = null; this.host.requestDraw(); return true; }
    if (this.anchorIds.size || this.pathId) { this.anchorIds.clear(); this.pathId = null; this.autoSelect = false; this.update(); return true; }
    return false;
  }

  /** Arrow keys: moves the selected anchors (or path) by a source pixel (Shift: ten). */
  nudge(dx: number, dy: number): void {
    const ids = this.anchorIds.size ? new Set(this.anchorIds) : undefined;
    this.editAtCursor('Nudge mask', (p, f) => transformPath(p, [1, 0, 0, 1, dx * f.kx, dy * f.ky], ids), true);
  }

  // Fields

  update(): void {
    const e = this.host.event();
    if (!e) return;
    const m = e.panCrop.mask;
    const paths = this.pathsAt(e);
    if (this.pathId && !paths.some((p) => p.id === this.pathId)) { this.pathId = null; this.anchorIds.clear(); }
    if (!this.pathId && paths.length && this.autoSelect) this.pathId = paths[paths.length - 1].id;
    this.checks.enabled.set(!!m?.enabled);
    this.checks.applyToFx.set(!!m?.applyToFx);
    const total = new Set(m?.keys.flatMap((k) => k.paths.map((p) => p.id)) ?? []).size;
    this.info.textContent = !m ? 'No mask: draw a path to start one.' : `${total} path${total === 1 ? '' : 's'}, ${m.keys.length} keyframe${m.keys.length === 1 ? '' : 's'}${m.enabled ? '' : ' · switched off'}${paths.some(activePath) ? '' : ' · no closed, enabled path: nothing is masked'}`;
    // The path list, rebuilt only when it changes.
    const listSig = paths.map((p) => `${p.id}:${p.mode}:${p.closed ? 1 : 0}`).join('|');
    if (this.pathList.dataset.sig !== listSig) {
      this.pathList.dataset.sig = listSig;
      this.pathList.replaceChildren(...paths.map((p, i) => h('option', { value: p.id }, `Path ${i + 1} · ${p.mode}${p.closed ? '' : ' · open'} · ${p.anchors.length} anchors`)));
    }
    this.pathList.value = this.pathId ?? '';
    const p = this.selectedPath(e);
    this.pathSection.hidden = !p;
    if (p) {
      const { f } = this.frame(e);
      this.modeSelect.value = p.mode;
      this.featherSelect.value = p.feather;
      this.checks.closed.set(p.closed);
      this.checks.antialias.set(p.antialias);
      this.fields.opacity.set(p.opacity * 100);
      this.fields.feather.set(p.featherAmount * 100);
      const b = pathBounds(p)!;
      this.fields.x.set(((b[0] + b[2]) / 2 - f.ox) / f.kx);
      this.fields.y.set(((b[1] + b[3]) / 2 - f.oy) / f.ky);
      this.fields.w.set((b[2] - b[0]) / f.kx);
      this.fields.h.set((b[3] - b[1]) / f.ky);
      this.fields.rotate.set(0);
    }
    const single = p && this.anchorIds.size === 1 ? p.anchors.find((a) => this.anchorIds.has(a.id)) ?? null : null;
    this.anchorSection.hidden = !single;
    if (single) {
      const { f } = this.frame(e);
      this.fields.ax.set((single.x - f.ox) / f.kx);
      this.fields.ay.set((single.y - f.oy) / f.ky);
      this.fields.ix.set(single.ix / f.kx);
      this.fields.iy.set(single.iy / f.ky);
      this.fields.ox.set(single.ox / f.kx);
      this.fields.oy.set(single.oy / f.ky);
      this.kindSelect.value = single.kind;
    }
    this.host.requestDraw();
  }

  // Drawing

  /** Paths at the cursor in the current source's pixels. */
  private shown(e: VideoEvent): MaskPath[] {
    const { src } = this.frame(e);
    return pathsToSource(this.pathsAt(e), e.panCrop.ref, src, e.panCrop.fit);
  }

  /**
   * The mask over the workspace: what it removes dimmed (from the same
   * coverage the renderer uses, at a preview resolution), every path's
   * outline (positive solid, negative orange, disabled dashed, open thin),
   * anchors and the selected anchors' handles; with `faint`, outlines only.
   */
  draw(g: CanvasRenderingContext2D, faint: boolean): void {
    const e = this.host.event();
    const m = e?.panCrop.mask;
    if (!e || !m) return;
    const { src } = this.frame(e);
    const paths = this.shown(e);
    if (!faint && prefs.overlay && m.enabled && paths.some(activePath)) {
      const state: MaskState = { applyToFx: m.applyToFx, paths: paths.filter(activePath), featherBase: featherBase(e.panCrop, src) };
      const k = Math.min(1, 480 / Math.max(src[0], src[1]));
      const w = Math.max(1, Math.round(src[0] * k));
      const hh = Math.max(1, Math.round(src[1] * k));
      const shade = theme.shade.split(',').map(Number);
      const sig = `${maskSignature(state)}@${w}x${hh}@${shade}`;
      if (this.overlay?.sig !== sig) {
        const cov = maskCoverage(state, [w / k, hh / k], w, hh);
        const c = new OffscreenCanvas(w, hh);
        const ctx = c.getContext('2d')!;
        const img = ctx.createImageData(w, hh);
        for (let i = 0; i < w * hh; i++) { img.data[i * 4] = shade[0]; img.data[i * 4 + 1] = shade[1]; img.data[i * 4 + 2] = shade[2]; img.data[i * 4 + 3] = Math.round((1 - cov.data[i]) * 190); }
        ctx.putImageData(img, 0, 0);
        this.overlay = { sig, canvas: c };
      }
      const [x0, y0] = this.host.toView(0, 0);
      const z = this.host.zoom();
      g.imageSmoothingEnabled = true;
      g.drawImage(this.overlay.canvas, x0, y0, (w / k) * z, (hh / k) * z);
    }
    for (const p of paths) {
      const selected = p.id === this.pathId;
      this.tracePath(g, p);
      g.lineWidth = faint ? 1 : selected ? 1.6 : 1.1;
      g.setLineDash(p.mode === 'disabled' ? [4, 4] : !p.closed ? [2, 3] : []);
      g.strokeStyle = faint ? theme.stageVeil(0.45) : theme.onStage(p.mode === 'negative' ? '#e0a04f' : p.mode === 'disabled' ? '#8a929c' : '#7fd28f');
      g.stroke();
      g.setLineDash([]);
      if (faint) continue;
      for (const a of p.anchors) {
        const [x, y] = this.host.toView(a.x, a.y);
        const on = selected && this.anchorIds.has(a.id);
        if (on || (selected && (prefs.tool === 'normal' || prefs.tool === 'tangent'))) this.drawHandles(g, a, on);
        g.fillStyle = on ? '#ffffff' : selected ? '#101214' : 'rgba(16, 18, 20, 0.8)';
        g.strokeStyle = selected ? '#e5e7ea' : '#9aa1ab';
        g.lineWidth = 1;
        g.fillRect(x - ANCHOR_PX, y - ANCHOR_PX, ANCHOR_PX * 2, ANCHOR_PX * 2);
        g.strokeRect(x - ANCHOR_PX + 0.5, y - ANCHOR_PX + 0.5, ANCHOR_PX * 2 - 1, ANCHOR_PX * 2 - 1);
      }
      if (selected && prefs.tool === 'transform') this.drawTransformBox(g, p);
    }
  }

  private tracePath(g: CanvasRenderingContext2D, p: MaskPath): void {
    g.beginPath();
    if (!p.anchors.length) return;
    const [x0, y0] = this.host.toView(p.anchors[0].x, p.anchors[0].y);
    g.moveTo(x0, y0);
    for (let i = 0; i < segmentCount(p); i++) {
      const c = segment(p, i);
      const [ax, ay] = this.host.toView(c[2], c[3]);
      const [bx, by] = this.host.toView(c[4], c[5]);
      const [ex, ey] = this.host.toView(c[6], c[7]);
      g.bezierCurveTo(ax, ay, bx, by, ex, ey);
    }
    if (p.closed) g.closePath();
  }

  private drawHandles(g: CanvasRenderingContext2D, a: MaskAnchor, strong: boolean): void {
    const [x, y] = this.host.toView(a.x, a.y);
    for (const [hx, hy] of [[a.ix, a.iy], [a.ox, a.oy]]) {
      if (hx === 0 && hy === 0) continue;
      const [px, py] = this.host.toView(a.x + hx, a.y + hy);
      g.strokeStyle = theme.stageVeil(strong ? 0.85 : 0.35);
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(px, py);
      g.stroke();
      g.globalAlpha = strong ? 1 : 0.5;
      g.fillStyle = theme.stage;
      g.beginPath();
      g.arc(px, py, HANDLE_PX, 0, Math.PI * 2);
      g.fill();
      g.globalAlpha = 1;
    }
  }

  /** The selected path's bounds (source pixels) as the transform box in view pixels: corners, edge midpoints, rotation handle. */
  private transformBox(p: MaskPath): { box: [number, number, number, number]; handles: { hx: number; hy: number; at: Pt }[]; rotate: Pt } {
    const box = pathBounds(p)!;
    const [x0, y0] = this.host.toView(box[0], box[1]);
    const [x1, y1] = this.host.toView(box[2], box[3]);
    const handles: { hx: number; hy: number; at: Pt }[] = [];
    for (const hx of [-1, 0, 1]) for (const hy of [-1, 0, 1]) if (hx || hy) handles.push({ hx, hy, at: [hx < 0 ? x0 : hx > 0 ? x1 : (x0 + x1) / 2, hy < 0 ? y0 : hy > 0 ? y1 : (y0 + y1) / 2] });
    return { box, handles, rotate: [(x0 + x1) / 2, y0 - 24] };
  }

  private drawTransformBox(g: CanvasRenderingContext2D, p: MaskPath): void {
    const { handles, rotate } = this.transformBox(p);
    const [c0, c1] = [handles.find((x) => x.hx < 0 && x.hy < 0)!.at, handles.find((x) => x.hx > 0 && x.hy > 0)!.at];
    g.strokeStyle = theme.stage;
    g.setLineDash([3, 3]);
    g.strokeRect(c0[0], c0[1], c1[0] - c0[0], c1[1] - c0[1]);
    g.setLineDash([]);
    g.fillStyle = theme.s.stageInk;
    for (const hd of handles) g.fillRect(hd.at[0] - 3.5, hd.at[1] - 3.5, 7, 7);
    g.beginPath();
    g.moveTo((c0[0] + c1[0]) / 2, c0[1]);
    g.lineTo(rotate[0], rotate[1]);
    g.stroke();
    g.beginPath();
    g.arc(rotate[0], rotate[1], 4.5, 0, Math.PI * 2);
    g.fill();
  }

  // Hit testing (view pixels)

  private hitAnchor(paths: MaskPath[], p: Pt, only?: string): { path: MaskPath; anchor: MaskAnchor } | null {
    const order = only ? paths.filter((x) => x.id === only) : [...paths.filter((x) => x.id === this.pathId), ...paths.filter((x) => x.id !== this.pathId)];
    for (const path of order) for (const a of path.anchors) {
      const [x, y] = this.host.toView(a.x, a.y);
      if (Math.abs(p[0] - x) <= HIT_PX && Math.abs(p[1] - y) <= HIT_PX) return { path, anchor: a };
    }
    if (reach(HIT_PX) > HIT_PX) for (const path of order) { const a = nearest(path.anchors, (q) => this.host.toView(q.x, q.y), p, reach(HIT_PX)); if (a) return { path, anchor: a }; }
    return null;
  }

  private hitHandle(paths: MaskPath[], p: Pt, any: boolean): { path: MaskPath; anchor: MaskAnchor; which: 'in' | 'out' } | null {
    const path = paths.find((x) => x.id === this.pathId);
    if (!path) return null;
    let near: { path: MaskPath; anchor: MaskAnchor; which: 'in' | 'out' } | null = null;
    let least = reach(HIT_PX);
    for (const a of path.anchors) {
      if (!any && !this.anchorIds.has(a.id)) continue;
      for (const which of ['out', 'in'] as const) {
        const [hx, hy] = which === 'in' ? [a.ix, a.iy] : [a.ox, a.oy];
        if (hx === 0 && hy === 0) continue;
        const [x, y] = this.host.toView(a.x + hx, a.y + hy);
        const d = Math.hypot(p[0] - x, p[1] - y);
        if (d <= least) { least = d; near = { path, anchor: a, which }; }
      }
    }
    // A finger between a point and one of its handles means the nearer.
    if (near && reach(HIT_PX) > HIT_PX) { const [x, y] = this.host.toView(near.anchor.x, near.anchor.y); if (Math.hypot(p[0] - x, p[1] - y) < least) return null; }
    return near;
  }

  /** The path under a point: near its outline, or inside a closed one (the selected path first). */
  private hitPath(paths: MaskPath[], p: Pt, toSource: (x: number, y: number) => Pt): MaskPath | null {
    const [sx, sy] = toSource(...p);
    const tol = reach(HIT_PX) / this.host.zoom();
    const order = [...paths.filter((x) => x.id === this.pathId), ...[...paths].reverse().filter((x) => x.id !== this.pathId)];
    for (const path of order) {
      const near = nearestOnPath(path, sx, sy);
      if ((near && near.d <= tol) || insidePath(path, sx, sy)) return path;
    }
    return null;
  }

  /** The cursor shown over a point (no gesture running). */
  cursor(p: Pt): string {
    const e = this.host.event();
    if (!e) return 'default';
    const paths = this.shown(e);
    const toSource = this.host.toSourceNow();
    switch (prefs.tool) {
      case 'pen': return 'crosshair';
      case 'rect': case 'ellipse': return 'crosshair';
      case 'add': return this.hitPath(paths, p, toSource) ? 'copy' : 'default';
      case 'remove': return this.hitAnchor(paths, p) ? 'not-allowed' : 'default';
      case 'transform': return 'move';
      default: return this.hitHandle(paths, p, prefs.tool === 'tangent') || this.hitAnchor(paths, p) ? 'pointer' : this.hitPath(paths, p, toSource) ? 'move' : 'grab';
    }
  }

  // Gestures

  /**
   * A pointer press at `p` (view pixels): 'gesture' when a drag starts (the
   * editor captures the pointer), 'done' when the press was a complete action
   * (an anchor added or removed, a path closed), null when nothing was hit
   * (the editor then pans the camera).
   */
  pointerDown(ev: PointerEvent, p: Pt): 'gesture' | 'done' | null {
    const host = this.host;
    const e = host.event();
    if (!e || host.app.history.inTransaction) return null;
    const toSource = host.toSourceNow();
    const paths = this.shown(e);
    const s = toSource(...p);
    const { f } = this.frame(e);
    const refPt = (q: Pt): Pt => [q[0] * f.kx + f.ox, q[1] * f.ky + f.oy];
    const pid = ev.pointerId;
    switch (prefs.tool) {
      case 'rect':
      case 'ellipse': {
        const id = maskId(maskIds(e.panCrop.mask));
        this.gesture = { kind: 'shape', pointerId: pid, shape: prefs.tool, pathId: id, p0: s, toSource };
        this.pathId = id;
        this.anchorIds.clear();
        return 'gesture';
      }
      case 'pen': {
        // Closing: the first anchor of the path being drawn.
        const drawing = this.drawing ? paths.find((x) => x.id === this.drawing) : null;
        if (drawing && drawing.anchors.length >= 2) {
          const [fx, fy] = host.toView(drawing.anchors[0].x, drawing.anchors[0].y);
          if (Math.hypot(p[0] - fx, p[1] - fy) <= reach(HIT_PX)) {
            this.pathId = drawing.id;
            this.closeDrawing();
            return 'done';
          }
        }
        const r = refPt(s);
        if (drawing) {
          const aid = maskId(maskIds(e.panCrop.mask));
          // Every edit of the gesture starts from the event before it, so the new anchor is part of each.
          const prep = (ev2: VideoEvent) => this.withMask(ev2, (m) => (m ? editPathAllKeys(m, drawing.id, (q) => ({ ...q, anchors: [...q.anchors, anchor(aid, r[0], r[1])] })) : m));
          this.gesture = { kind: 'pull', pointerId: pid, pathId: drawing.id, anchorId: aid, p0: s, toSource, moved: false, all: true, prep };
          host.edit('Add mask anchor', prep, false);
          this.anchorIds = new Set([aid]);
          return 'gesture';
        }
        const taken = maskIds(e.panCrop.mask);
        const id = maskId(taken);
        taken.add(id);
        const aid = maskId(taken);
        const path = newPath(id, [anchor(aid, r[0], r[1])], false);
        this.drawing = id;
        this.pathId = id;
        this.anchorIds = new Set([aid]);
        const prep = (ev2: VideoEvent) => this.withMask(ev2, (m) => (m ? addPath(m, path) : createMask(ev2.offset, [path])));
        this.gesture = { kind: 'pull', pointerId: pid, pathId: id, anchorId: aid, p0: s, toSource, moved: false, all: true, prep };
        host.edit('Draw mask path', prep, false);
        return 'gesture';
      }
      case 'add': {
        const path = this.hitPath(paths, p, toSource);
        if (!path) return null;
        const near = nearestOnPath(path, s[0], s[1]);
        if (!near || near.d > reach(HIT_PX) / host.zoom()) { this.pathId = path.id; this.update(); return 'done'; }
        const after = path.anchors[near.segment].id;
        const id = maskId(maskIds(e.panCrop.mask));
        host.edit('Add mask anchor', (ev2) => this.withMask(ev2, (m) => (m ? insertAnchor(m, path.id, after, near.t, id) : m)), true);
        this.pathId = path.id;
        this.anchorIds = new Set([id]);
        this.update();
        return 'done';
      }
      case 'remove': {
        const hit = this.hitAnchor(paths, p);
        if (!hit) return null;
        this.pathId = hit.path.id;
        this.anchorIds = new Set([hit.anchor.id]);
        this.deleteSelection();
        this.update();
        return 'done';
      }
      case 'transform': {
        const path = paths.find((x) => x.id === this.pathId);
        if (path) {
          const tb = this.transformBox(path);
          if (Math.hypot(p[0] - tb.rotate[0], p[1] - tb.rotate[1]) <= reach(HIT_PX)) { this.gesture = { kind: 'transform', pointerId: pid, pathId: path.id, mode: 'rotate', hx: 0, hy: 0, p0: s, box: tb.box, toSource }; return 'gesture'; }
          const small = (Math.min(tb.box[2] - tb.box[0], tb.box[3] - tb.box[1]) * host.zoom()) / 3;
          const hd = tb.handles.find((x) => Math.abs(p[0] - x.at[0]) <= HIT_PX && Math.abs(p[1] - x.at[1]) <= HIT_PX) ?? nearest(tb.handles, (x) => x.at, p, Math.min(reach(HIT_PX), Math.max(HIT_PX, small)));
          if (hd) { this.gesture = { kind: 'transform', pointerId: pid, pathId: path.id, mode: 'scale', hx: hd.hx, hy: hd.hy, p0: s, box: tb.box, toSource }; return 'gesture'; }
        }
        const hit = this.hitPath(paths, p, toSource);
        if (!hit) return null;
        this.pathId = hit.id;
        this.anchorIds.clear();
        this.gesture = { kind: 'transform', pointerId: pid, pathId: hit.id, mode: 'move', hx: 0, hy: 0, p0: s, box: pathBounds(hit)!, toSource };
        return 'gesture';
      }
      case 'tangent': {
        const hh = this.hitHandle(paths, p, true);
        if (hh) {
          this.anchorIds = new Set([hh.anchor.id]);
          this.gesture = { kind: 'handle', pointerId: pid, pathId: hh.path.id, anchorId: hh.anchor.id, which: hh.which, split: true, toSource };
          return 'gesture';
        }
        const ha = this.hitAnchor(paths, p);
        if (!ha) return null;
        this.pathId = ha.path.id;
        this.anchorIds = new Set([ha.anchor.id]);
        this.gesture = { kind: 'pull', pointerId: pid, pathId: ha.path.id, anchorId: ha.anchor.id, p0: s, toSource, moved: false, all: false };
        return 'gesture';
      }
      default: {
        const hh = this.hitHandle(paths, p, false);
        if (hh) {
          this.gesture = { kind: 'handle', pointerId: pid, pathId: hh.path.id, anchorId: hh.anchor.id, which: hh.which, split: this.held.has('split', ev, 'alt'), toSource };
          return 'gesture';
        }
        const ha = this.hitAnchor(paths, p);
        if (ha) {
          if (ha.path.id !== this.pathId) { this.pathId = ha.path.id; this.anchorIds.clear(); }
          if (this.held.has('more', ev, 'shift')) { if (this.anchorIds.has(ha.anchor.id)) this.anchorIds.delete(ha.anchor.id); else this.anchorIds.add(ha.anchor.id); }
          else if (!this.anchorIds.has(ha.anchor.id)) this.anchorIds = new Set([ha.anchor.id]);
          this.gesture = { kind: 'anchors', pointerId: pid, pathId: ha.path.id, ids: new Set(this.anchorIds), p0: s, toSource, moved: false };
          this.update();
          return 'gesture';
        }
        const hp = this.hitPath(paths, p, toSource);
        if (hp) {
          this.pathId = hp.id;
          this.anchorIds.clear();
          this.gesture = { kind: 'path', pointerId: pid, pathId: hp.id, p0: s, toSource };
          this.update();
          return 'gesture';
        }
        if (!this.held.has('more', ev, 'shift') && (this.anchorIds.size || this.pathId)) { this.anchorIds.clear(); this.update(); }
        return null;
      }
    }
  }

  pointerMove(ev: PointerEvent, p: Pt): void {
    const gs = this.gesture;
    if (!gs || gs.pointerId !== ev.pointerId) return;
    const host = this.host;
    const s = gs.toSource(...p);
    const at = (e: VideoEvent) => host.at(e);
    const prep = gs.kind === 'pull' ? gs.prep : undefined;
    const move = (label: string, fn: (path: MaskPath, f: Frame, e: VideoEvent) => MaskPath, all = false) =>
      host.edit(label, (e0) => {
        const e = prep ? prep(e0) : e0;
        const f = this.frame(e).f;
        return this.withMask(e, (m) => {
          if (!m) return m;
          if (all) return editPathAllKeys(m, gs.pathId, (q) => fn(q, f, e));
          return writeMaskAt(m, at(e), (paths) => paths.map((q) => (q.id === gs.pathId ? fn(q, f, e) : q)));
        });
      }, false);
    switch (gs.kind) {
      case 'shape': {
        let [x0, y0] = gs.p0;
        let [x1, y1] = s;
        if (this.held.has('even', ev, 'shift')) {
          const d = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
          x1 = x0 + Math.sign(x1 - x0 || 1) * d;
          y1 = y0 + Math.sign(y1 - y0 || 1) * d;
        }
        if (this.held.has('center', ev, 'ctrl')) { x0 = 2 * gs.p0[0] - x1; y0 = 2 * gs.p0[1] - y1; }
        const id = gs.pathId;
        const shape = gs.shape;
        host.edit(shape === 'rect' ? 'Rectangle mask' : 'Oval mask', (e) => {
          const f = this.frame(e).f;
          const r = (q: Pt): Pt => [q[0] * f.kx + f.ox, q[1] * f.ky + f.oy];
          const [a0, a1] = [r([x0, y0]), r([x1, y1])];
          const path = shape === 'rect' ? rectanglePath(id, a0[0], a0[1], a1[0], a1[1]) : ellipsePath(id, a0[0], a0[1], a1[0], a1[1]);
          // Anchor ids unique in the mask: the shape's own are prefixed by the path's.
          const unique = { ...path, anchors: path.anchors.map((a) => ({ ...a, id: `${id}_${a.id}` })) };
          return this.withMask(e, (m) => (m ? addPath(m, unique) : createMask(e.offset, [unique])));
        }, false);
        return;
      }
      case 'anchors': {
        gs.moved = true;
        const dx = s[0] - gs.p0[0];
        const dy = s[1] - gs.p0[1];
        move('Move mask anchors', (q, f) => transformPath(q, [1, 0, 0, 1, dx * f.kx, dy * f.ky], gs.ids));
        return;
      }
      case 'path': {
        const dx = s[0] - gs.p0[0];
        const dy = s[1] - gs.p0[1];
        move('Move mask path', (q, f) => transformPath(q, [1, 0, 0, 1, dx * f.kx, dy * f.ky]));
        return;
      }
      case 'handle': {
        const split = gs.split || this.held.has('split', ev, 'alt');
        move('Mask handle', (q, f) => ({ ...q, anchors: q.anchors.map((a) => {
          if (a.id !== gs.anchorId) return a;
          const [ax, ay] = [(a.x - f.ox) / f.kx, (a.y - f.oy) / f.ky];
          return setHandle(a, gs.which, (s[0] - ax) * f.kx, (s[1] - ay) * f.ky, split ? 'split' : a.kind);
        }) }));
        return;
      }
      case 'pull': {
        const dx = s[0] - gs.p0[0];
        const dy = s[1] - gs.p0[1];
        if (!gs.moved && Math.hypot(dx, dy) * host.zoom() < 3) return;
        gs.moved = true;
        // Pulling out handles: out along the drag, in mirrored (an even anchor), as the pen does.
        move(gs.all ? 'Add mask anchor' : 'Pull out mask handles', (q, f) => ({ ...q, anchors: q.anchors.map((a) => (a.id === gs.anchorId ? { ...a, kind: 'even', ox: dx * f.kx, oy: dy * f.ky, ix: -dx * f.kx, iy: -dy * f.ky } : a)) }), gs.all);
        return;
      }
      case 'transform': {
        // The box and the pointer are in the current source's pixels; the edit maps the result to the keys' own.
        const [bx0, by0, bx1, by1] = gs.box;
        const cx = (bx0 + bx1) / 2;
        const cy = (by0 + by1) / 2;
        const label = gs.mode === 'move' ? 'Move mask path' : gs.mode === 'rotate' ? 'Rotate mask path' : 'Scale mask path';
        let m: Affine;
        if (gs.mode === 'move') m = [1, 0, 0, 1, s[0] - gs.p0[0], s[1] - gs.p0[1]];
        else if (gs.mode === 'rotate') {
          let deg = ((Math.atan2(s[1] - cy, s[0] - cx) - Math.atan2(gs.p0[1] - cy, gs.p0[0] - cx)) * 180) / Math.PI;
          if (this.held.has('even', ev, 'shift')) deg = Math.round(deg / 15) * 15;
          m = affineAbout(cx, cy, 1, 1, deg);
        } else {
          // Scale about the opposite side (Ctrl: about the center); Shift keeps the proportions.
          const middle = this.held.has('center', ev, 'ctrl');
          const ax = middle || !gs.hx ? cx : gs.hx > 0 ? bx0 : bx1;
          const ay = middle || !gs.hy ? cy : gs.hy > 0 ? by0 : by1;
          const fx = gs.hx ? (s[0] - ax) / ((gs.hx > 0 ? bx1 : bx0) - ax || 1) : 1;
          const fy = gs.hy ? (s[1] - ay) / ((gs.hy > 0 ? by1 : by0) - ay || 1) : 1;
          const u = gs.hx && gs.hy ? (Math.abs(fx) >= Math.abs(fy) ? fx : fy) : gs.hx ? fx : fy;
          m = this.held.has('even', ev, 'shift') ? affineAbout(ax, ay, u, u, 0) : affineAbout(ax, ay, fx, fy, 0);
        }
        move(label, (q, f) => transformPath(q, inRef(f, m)));
        return;
      }
    }
  }

  /** Ends the gesture: committed (one undo step) or reverted. Returns whether one was running. */
  end(commit: boolean): boolean {
    const gs = this.gesture;
    this.gesture = null;
    if (!gs) return false;
    // A click on an anchor (no drag) just selects; with the split-tangent tool it makes a corner of an anchor with handles.
    if (gs.kind === 'pull' && !gs.moved && !gs.all && commit) {
      this.host.edit('Corner anchor', (e) => this.withMask(e, (m) => (m ? writeMaskAt(m, this.host.at(e), (paths) => paths.map((q) => (q.id === gs.pathId ? { ...q, anchors: q.anchors.map((a) => (a.id === gs.anchorId && (a.ix || a.iy || a.ox || a.oy) ? setAnchorKind(a, 'corner') : a)) } : q))) : m)), true);
      this.update();
      return true;
    }
    if (gs.kind === 'anchors' && !gs.moved) { this.host.cancelEdit(); this.update(); return true; }
    if (commit) this.host.finishEdit(this.labelOf(gs));
    else {
      this.host.cancelEdit();
      if (gs.kind === 'pull' && gs.all && this.drawing === gs.pathId) {
        const e = this.host.event();
        if (!e?.panCrop.mask?.keys.some((k) => k.paths.some((p) => p.id === gs.pathId))) this.drawing = null;
      }
    }
    this.update();
    return true;
  }

  private labelOf(gs: Gesture): string {
    switch (gs.kind) {
      case 'shape': return gs.shape === 'rect' ? 'Rectangle mask' : 'Oval mask';
      case 'anchors': return 'Move mask anchors';
      case 'path': return 'Move mask path';
      case 'handle': return 'Mask handle';
      case 'pull': return gs.all ? 'Add mask anchor' : 'Pull out mask handles';
      case 'transform': return gs.mode === 'move' ? 'Move mask path' : gs.mode === 'rotate' ? 'Rotate mask path' : 'Scale mask path';
    }
  }
}

/** A point on a path's segment (for tests of the editor's geometry). */
export const pointOn = (p: MaskPath, i: number, t: number): Pt => cubicPoint(segment(p, i), t);
