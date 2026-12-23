/**
 * WebGL 2 compositor. Draws one frame from the timeline's layers:
 *
 *   source (decoded, uploaded or generated) → effects before Pan/Crop (in
 *   source pixels) → Pan/Crop placement → effects after it (in frame pixels)
 *   → event opacity → within the track: 'over', a dissolving fade-in, or
 *   transitions against the picture below → Track FX → track Level →
 *   compositing mode against what is below (a parent's children composited
 *   first into a group, which then combines by the parent composite mode) →
 *   over opaque black → Video Output FX.
 *
 * Preview and export use this same code; only the render scale differs.
 * Intermediate layers are RGBA16F when the GPU can render to it, else RGBA8.
 * Events with no effects before Pan/Crop take the direct path (one placement
 * pass), and Source Alpha tracks without Track FX draw straight onto what is
 * below, both unchanged from 0.1.2. Other modes, Track FX and groups take
 * frame-sized targets from a small pool that is reused from frame to frame.
 */

import { CURVE_TABLE, convolutionWeights, curveTables, gaussianSigmas, linearBlurLine, mirrorNormal, spherizeRadii, type Effect } from '../core/effects.ts';
import { COMPOSITE_INDEX, type CompositeMode } from '../core/compositing.ts';
import { endsMapping, type Placement } from '../core/pancrop.ts';
import { RUN, isKind027, plan027, type Kind027 } from '../core/transitions027.ts';
import { TRANSITION_027 } from './transitions027.ts';
import type { TransitionStep } from '../core/timeline.ts';
import { DIRECTION_INDEX, SHAPE_INDEX, createTransition, directionVector, type TransitionSpec } from '../core/transitions.ts';
import { BLUR, COMPOSITE, COPY, CUSTOM_COMPOSITE, EFFECT, FX24, GENERATE, HALO, HEIGHTS, MASK, PLACE, PRESENT, LEVELS_OUT, SAMPLE_EFFECT, TRANSITION, VERTEX, WIDE, wideFactor, wideSigma } from './shaders.ts';
import { isKind024, pack } from '../core/effects024.ts';
import { isKind025, neutral025, pack025, starRays, streakDecay, streakGain, streakPasses, streakSum, type Packed025 } from '../core/effects025.ts';
import { FX25 } from './shaders025.ts';
import { isKind026 } from '../core/effects026Info.ts';
import { meshTriangles, plan026, type Pass026 } from '../core/effects026.ts';
import { MESH_FRAGMENT, MESH_VERTEX, shader026 } from './shaders026.ts';
import { rasterizeTimecode } from './text.ts';
import { drawnName } from './names.ts';
import { limitedMemory } from '../device.ts';
import { ProgramError, Programs, describeGl, failureText, type Program, type ProgramFailure, type Shader } from './programs.ts';
import { compositorNumbers, heightTaps, type CompositorKind } from '../core/compositors.ts';
import type { Params } from '../core/params.ts';
import { maskCoverage, maskSignature, type MaskState } from '../core/mask.ts';
import { affinePlacement, boxMatrix, compose, haloBlur, haloGain, haloMatrix, haloShows, isIdentityBox, type HaloDrawn, type MotionAt } from '../core/motion.ts';

export type Upload = TexImageSource | VideoFrame;

/** A built-in generator drawn by the GPU (not text): `generators.ts` parameters as uniforms. */
export interface Generated {
  kind: 0 | 1 | 2 | 3 | 4 | 5 | 6;
  c1: [number, number, number, number];
  c2: [number, number, number, number];
  a: [number, number, number, number];
  b: [number, number, number, number];
  /** Noise Texture's depth, range and bias, and its amplitude (0.2.7). */
  c?: [number, number, number, number];
  d?: number;
  /** Color Gradient's points, five numbers each (0.2.7). */
  stops?: number[];
}

export interface LayerInput {
  /** Texture cache key: the image asset, the text style, the generator or the decode lane. */
  key: string;
  /** Changes when the pixels change; the source is uploaded or generated only then. */
  version: string;
  /** Called only when the cached texture is missing or outdated. */
  source: () => Upload | null;
  /** Instead of `source`: a generator the GPU draws at the frame's size. */
  generate?: Generated;
  srcSize: [number, number];
  orientation: 0 | 90 | 180 | 270;
  /** Placed as VEGAS places pictures (0.2.7, `ProjectSettings.placement`): scaled end to end, effects on the box's part of the frame. */
  vegas?: boolean;
  /** A video's picture in a project at video levels (0.2.6): put at 16-235 as it is placed. */
  studio?: boolean;
  placement: Placement;
  /** Effects before Pan/Crop, on the source picture. */
  pre: readonly Effect[];
  /** Effects after Pan/Crop, on the placed frame. */
  effects: readonly Effect[];
  opacity: number;
  mode: 'over' | 'dissolve' | 'transition';
  weight: number;
  steps?: readonly TransitionStep[];
  /** Frame Blend: the next source frame (same size and orientation) mixed in with `weight`. */
  next?: { key: string; version: string; source: () => Upload | null; weight: number };
  /** Pan/Crop masks at the frame's time (0.2.3), in source pixels; absent when they change nothing. `key` names its coverage texture. */
  mask?: { key: string; state: MaskState };
  /**
   * Flicker Control's neighbouring frames (0.2.6), by effect: this layer as it was some frames
   * away, up to that effect (`at` says whether the effect is before or after Pan/Crop).
   */
  around?: Record<string, { at: 'pre' | 'post'; layers: LayerInput[] }>;
}

export interface TrackInput {
  /** The track's Level. */
  opacity: number;
  layers: LayerInput[];
  /** How the track's picture combines with what is below (or a parent's with its group); default Source Alpha. */
  mode?: CompositeMode;
  /** A parent's group against what is below; default Source Alpha. */
  parentMode?: CompositeMode;
  /**
   * Custom compositing (0.2.4), in place of `mode`: the track's picture is the map that guides
   * what is below it (a parent's: its children's group), parameters at the frame's time.
   */
  compositor?: { kind: CompositorKind; params: Params };
  /** Track FX, evaluated at the frame's time, applied before the Level. */
  effects?: readonly Effect[];
  /** Track FX after the Composite point (0.2.7): on the picture the track and all below it make (a parent's: on its group). */
  after?: readonly Effect[];
  /** Compositing children, bottom first. */
  children?: TrackInput[];
  /** Track Motion at the frame's time (0.2.2): moves the track's picture (after Track FX) before it composites; absent when neutral. */
  motion?: MotionAt;
  /** Parent Motion at the frame's time (0.2.2): moves a parent's finished group before it composites; absent when neutral. */
  parentMotion?: MotionAt;
}

export interface RenderOptions {
  /** Video Output FX, evaluated at the frame's time. */
  output?: readonly Effect[];
  /** Full-resolution rendering quality: 'best' samples scaled-down sources through mipmaps (trilinear). */
  quality?: 'good' | 'best';
  /** The project works at video levels (0.2.6): the finished frame's 16-235 is spread out to 0-255. */
  studio?: boolean;
  /** Keep the frame's alpha (transparent snapshots) instead of compositing over opaque black. */
  transparent?: boolean;
  /** Read the finished frame back into `captured` (snapshots): premultiplied RGBA8, top row first. */
  capture?: boolean;
  /**
   * Before/after comparison (0.2.4, the Video Preview only): this share of the frame's width,
   * from the left, shows the picture without the Video Output FX.
   */
  split?: number;
  /** Everything or nothing (renders and snapshots, 0.3.4): what cannot be drawn is an error instead of being left out. */
  strict?: boolean;
}

/** The programs drawn with, by name; those with a `kind` are built once per value of it. The 0.2.6 effects' are one shader each. */
const SHADERS = {
  place: { fs: PLACE, uniforms: ['u_tex', 'u_scale', 'u_m', 'u_mo', 'u_clip', 'u_limits', 'u_src', 'u_orient', 'u_srcPerPx', 'u_alpha', 'u_tex2', 'u_mix', 'u_studio', 'u_windowed', 'u_box', 'u_boxo'] },
  copy: { fs: COPY, uniforms: ['u_tex', 'u_alpha'] },
  present: { fs: PRESENT, uniforms: ['u_tex', 'u_size', 'u_keepAlpha'] },
  levelsOut: { fs: LEVELS_OUT, uniforms: ['u_tex'] },
  composite: { fs: COMPOSITE, kind: 'u_mode', uniforms: ['u_under', 'u_top', 'u_level'] },
  generate: { fs: GENERATE, kind: 'u_kind', uniforms: ['u_frame', 'u_scale', 'u_c1', 'u_c2', 'u_a', 'u_b', 'u_c', 'u_d', 'u_stops'] },
  transition: { fs: TRANSITION, kind: 'u_kind', uniforms: ['u_a', 'u_b', 'u_aAlpha', 'u_bAlpha', 'u_aOver', 'u_p', 'u_frame', 'u_scale', 'u_q0', 'u_q1'] },
  transition027: { fs: TRANSITION_027, kind: 'u_run', uniforms: ['u_a', 'u_b', 'u_table', 'u_aAlpha', 'u_bAlpha', 'u_aOver', 'u_n', 'u_frame', 'u_scale', 'u_p'] },
  blur: { fs: BLUR, uniforms: ['u_tex', 'u_size', 'u_dir', 'u_sigma', 'u_edge', 'u_orig', 'u_pick', 'u_usePick'] },
  wide: { fs: WIDE, kind: 'u_kind', uniforms: ['u_tex', 'u_orig', 'u_f', 'u_m', 'u_big', 'u_edge', 'u_pick', 'u_usePick'] },
  halo: { fs: HALO, uniforms: ['u_tex', 'u_color', 'u_amount'] },
  mask: { fs: MASK, uniforms: ['u_tex', 'u_plain', 'u_mask', 'u_scale', 'u_m', 'u_mo', 'u_src', 'u_fx'] },
  effect: { fs: EFFECT, kind: 'u_kind', uniforms: ['u_tex', 'u_scale', 'u_frame', 'u_a', 'u_b', 'u_color'] },
  sampleEffect: { fs: SAMPLE_EFFECT, kind: 'u_kind', uniforms: ['u_tex', 'u_lut', 'u_scale', 'u_frame', 'u_a', 'u_b', 'u_c', 'u_d', 'u_k'] },
  fx24: { fs: FX24, kind: 'u_kind', uniforms: ['u_tex', 'u_aux', 'u_scale', 'u_frame', 'u_time', 'u_p', 'u_c', 'u_el'] },
  fx25: { fs: FX25, kind: 'u_kind', uniforms: ['u_tex', 'u_aux', 'u_scale', 'u_frame', 'u_time', 'u_p', 'u_c'] },
  custom: { fs: CUSTOM_COMPOSITE, kind: 'u_kind', uniforms: ['u_below', 'u_src', 'u_map', 'u_heights', 'u_scale', 'u_frame', 'u_rs', 'u_level', 'u_a', 'u_b', 'u_c', 'u_d', 'u_packed'] },
  heights: { fs: HEIGHTS, kind: 'u_kind', uniforms: ['u_tex', 'u_b', 'u_dir', 'u_n', 'u_step', 'u_sigma', 'u_packed'] },
} satisfies Record<string, Omit<Shader, 'vs'>>;
const SAMPLE_KIND: Record<string, number> = { mirror: 0, spherize: 1, convolution: 2, 'bump-map': 3, 'color-curves': 4, deform: 5 };
const EFFECT_KIND: Record<string, number> = { hsl: 0, invert: 1, vignette: 2 };

interface Target {
  tex: WebGLTexture;
  fb: WebGLFramebuffer;
}

/** Frame-sized targets kept between frames beyond the fixed ones (groups, modes, Track and Output FX). */
const MAX_POOLED_TARGETS = 6;

interface CachedTexture {
  tex: WebGLTexture;
  /** Generated textures are render targets. */
  fb?: WebGLFramebuffer;
  size?: [number, number];
  version: string;
  lastUsed: number;
  /** Approximate GPU memory, for the cache budget. */
  bytes: number;
  /** Uploaded with mipmaps (rendering quality Best). */
  mip?: boolean;
}

/**
 * Source texture cache limits. Entries used by the frame being drawn are never
 * evicted, so a frame that needs more than this still draws; the budget only
 * bounds what is kept between frames (an entry count alone would not bound
 * memory across resolutions).
 */
export const MAX_CACHED_TEXTURES = 64;
/** (A phone or tablet keeps less: every passed event's picture is in here until it is pushed out.) */
export const MAX_CACHED_BYTES = (limitedMemory ? 96 : 384) * 1024 * 1024;
/** Source-sized processing targets kept for effects before Pan/Crop (by size). */
const MAX_SOURCE_TARGETS = 2;
/** Sizes of spare targets kept (the sources' and the wide blurs' small ones). */
const MAX_SPARE_SIZES = 6;

/**
 * Scale (a power of two up to 1) at which effects before Pan/Crop process the
 * source: the smallest level that still has at least one pixel per rendered
 * pixel where the source is shown, so preview and export lose no detail
 * while a large source shown small is not processed at full size.
 */
export function sourceLevel(placementScale: [number, number], renderScale: number): number {
  const need = Math.max(placementScale[0], placementScale[1]) * renderScale;
  let level = 1;
  while (level > 1 / 8 && level / 2 >= need) level /= 2;
  return level;
}

/** Shader uniforms for a transition in a w×h frame (see TRANSITION in shaders.ts). */
export function transitionUniforms(spec: TransitionSpec, w: number, h: number): { kind: number; q0: number[]; q1: number[] } {
  const q = spec.params;
  switch (spec.kind) {
    case 'linear-wipe': {
      const a = (Number(q.angle) * Math.PI) / 180;
      const nx = Math.cos(a);
      const ny = Math.sin(a);
      const proj = [0, nx * w, ny * h, nx * w + ny * h];
      const lo = Math.min(...proj);
      return { kind: 1, q0: [nx, ny, lo, Math.max(...proj) - lo || 1], q1: [Number(q.feather), q.reverse ? 1 : 0, 0, 0] };
    }
    case 'clock-wipe':
      return { kind: 2, q0: [Number(q.start), q.direction === 'ccw' ? 1 : 0, Number(q.feather), q.reverse ? 1 : 0], q1: [0, 0, 0, 0] };
    case 'iris': {
      const shape = SHAPE_INDEX[String(q.shape)] ?? 0;
      const c = q.center as number[];
      const reach = (dx: number, dy: number) => {
        const ax = (dx * h) / w;
        return shape === 1 ? Math.hypot(ax, dy) : shape === 2 ? Math.max(Math.abs(ax), Math.abs(dy)) : shape === 3 ? Math.abs(ax) + Math.abs(dy) : Math.hypot(dx, dy);
      };
      const most = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => reach(x - c[0] * w, y - c[1] * h))) || 1;
      return { kind: 3, q0: [shape, c[0], c[1], Number(q.feather)], q1: [q.direction === 'in' ? 1 : 0, most, 0, 0] };
    }
    case 'push':
      return { kind: 4, q0: [...directionVector(q.direction), 0, 0], q1: [0, 0, 0, 0] };
    case 'slide':
      return { kind: 5, q0: [...directionVector(q.direction), q.mode === 'out' ? 1 : 0, DIRECTION_INDEX[String(q.direction)] ?? 0], q1: [0, 0, 0, 0] };
    default:
      return { kind: 0, q0: [0, 0, 0, 0], q1: [0, 0, 0, 0] };
  }
}

/** Bytes of an uploaded source (RGBA8). */
function textureBytes(src: Upload, fallback: [number, number]): number {
  const s = src as { displayWidth?: number; displayHeight?: number; width?: number; height?: number };
  const w = s.displayWidth ?? s.width ?? fallback[0];
  const h = s.displayHeight ?? s.height ?? fallback[1];
  return Math.max(1, w) * Math.max(1, h) * 4;
}

/** The render pixels a Pan/Crop box covers (x0, y0, x1, y1), or null where that is the whole frame (or nothing). */
export function boxArea(clip: Placement['clip'], frame: [number, number], scale: number): [number, number, number, number] | null {
  const at = (v: number, size: number) => Math.min(Math.round(size * scale), Math.max(0, Math.round(v * scale)));
  const area: [number, number, number, number] = [at(clip[0], frame[0]), at(clip[1], frame[1]), at(clip[2], frame[0]), at(clip[3], frame[1])];
  if (area[2] <= area[0] || area[3] <= area[1]) return null;
  return area[0] === 0 && area[1] === 0 && area[2] === Math.round(frame[0] * scale) && area[3] === Math.round(frame[1] * scale) ? null : area;
}

/** A placement seen from the frame point (x, y): that point becomes its origin. */
function shifted(pl: Placement, x: number, y: number): Placement {
  const move = (r: [number, number, number, number]): [number, number, number, number] => [r[0] - x, r[1] - y, r[2] - x, r[3] - y];
  const at = (m: Placement['m']): Placement['m'] => [m[0], m[1], m[2], m[3], m[4] + m[0] * x + m[1] * y, m[5] + m[2] * x + m[3] * y];
  return { ...pl, m: at(pl.m), clip: move(pl.clip), ...(pl.rect ? { rect: { from: pl.rect.from, to: move(pl.rect.to) } } : {}), ...(pl.box ? { box: at(pl.box) } : {}) };
}

/** A strict render met something this device's graphics driver has no program for. */
export class MissingProgram extends Error {
  /** An effect's kind, or `transition:`, `mode:`, `compositor:` or `generator:` and a name. */
  readonly what: string;
  readonly failure: ProgramFailure;
  constructor(what: string, failure: ProgramFailure) {
    super(`This device's graphics driver has no working program for ${drawnName(what)}, so the picture would be wrong without it. ${failureText(failure)}`);
    this.name = 'MissingProgram';
    this.what = what;
    this.failure = failure;
  }
}

export class Compositor {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  private readonly programs: Programs;
  /** Height Map's two height planes at the render size (RGBA32F with float targets, else packed RGBA8). */
  private heightTargets: { size: string; t: [Target, Target] } | null = null;
  /** Free frame-sized targets; acquired for groups, mode composites and effect chains, returned after the frame. */
  private pool: Target[] = [];
  private inUse = new Set<Target>();
  private vao!: WebGLVertexArrayObject;
  private targets: Target[] = [];
  private targetSize: [number, number] = [0, 0];
  /** Pairs of source-sized targets for effects before Pan/Crop, by size, least recently used first. */
  private sourceTargets = new Map<string, Target[]>();
  private textures = new Map<string, CachedTexture>();
  private floatTargets = false;
  private frameCounter = 0;
  lost = false;
  /** The last frame read back by a render with `capture` (premultiplied RGBA8, top row first). */
  captured: { data: Uint8Array; width: number; height: number } | null = null;
  /** Called after each frame is presented (the External Video Preview copies it). */
  onPresent: (() => void) | null = null;
  onLost: (() => void) | null = null;
  onRestored: (() => void) | null = null;
  /** Why no picture can be drawn here at all (0.3.4), or null. */
  failure: ProgramFailure | null = null;
  onFailed: (() => void) | null = null;
  /** A part of the picture (an effect's kind, `transition:push`…) this device's driver has no program for: told once each. */
  onMissing: ((what: string, failure: ProgramFailure) => void) | null = null;
  private readonly told = new Set<string>();
  private strict = false;

  /**
   * Never throws for what this device's graphics cannot do: without a context, or without the few
   * programs every picture needs, it draws nothing and says so in `failure`, so that the editor
   * around it still opens, saves and imports.
   */
  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas;
    let gl: WebGL2RenderingContext | null = null;
    let why = '';
    try {
      gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    } catch (e) { why = (e as Error).message; }
    this.gl = gl as WebGL2RenderingContext;
    this.programs = new Programs(this.gl);
    if (!gl) {
      this.lost = true;
      this.failure = { program: 'context', stage: 'context', log: why, glError: 0, attempts: 1, size: [0, 0] };
      return;
    }
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      this.onLost?.();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      // Everything on the GPU went with the context: nothing kept may point there any more.
      this.programs.forget();
      this.textures.clear();
      this.tables.clear();
      this.sourceTargets.clear();
      this.targets = [];
      this.pool = [];
      this.inUse.clear();
      this.sized.clear();
      this.borrowed.clear();
      this.areaResult = null;
      this.targetSize = [0, 0];
      this.lutTex = null;
      this.lutFor = null;
      this.cardsTex = null;
      this.letters = null;
      this.failure = null;
      this.told.clear();
      this.init();
      this.lost = false;
      this.onRestored?.();
    });
    this.init();
  }

  private init(): void {
    const gl = this.gl;
    this.floatTargets = !!gl.getExtension('EXT_color_buffer_float');
    this.heightTargets = null;
    this.vao = gl.createVertexArray()!;
  }

  /** Gives what failed another chance (the person's Try again, or a retried render). */
  retry(): void {
    this.programs.retry();
    this.told.clear();
    if (this.gl) this.failure = null;
  }

  /** The graphics part of a bug report: limits, what was built and what was not. */
  describe(): string[] {
    const failed = [...this.programs.failures.values()];
    if (this.failure && !failed.some((f) => f.program === this.failure!.program)) failed.unshift(this.failure);
    return [...(this.gl ? describeGl(this.gl) : ['GPU: no WebGL 2 context']), `Shader programs: ${this.programs.count} built, ${failed.length} failed`, ...failed.map((f) => `Shader ${failureText(f)}`)];
  }

  /**
   * Draws `what`; where the driver has no program for it, `without` instead, and that is told once.
   * A strict render stops with its name: a finished file never lacks something without a word.
   */
  private attempt<T>(what: string, draw: () => T, without: () => T): T {
    const gl = this.gl;
    const vp = gl.getParameter(gl.VIEWPORT) as Int32Array | null;
    try {
      return draw();
    } catch (e) {
      if (!(e instanceof ProgramError)) throw e;
      if (this.strict) throw new MissingProgram(what, e.failure);
      if (vp) gl.viewport(vp[0], vp[1], vp[2], vp[3]);
      gl.activeTexture(gl.TEXTURE0);
      gl.disable(gl.BLEND);
      const out = without();
      if (!this.told.has(what)) { this.told.add(what); this.onMissing?.(what, e.failure); }
      return out;
    }
  }

  /** A program of this table, built when first used (`Programs`). */
  private use(name: keyof typeof SHADERS, kind?: number): Program {
    return this.programs.use(name, { ...SHADERS[name], vs: VERTEX }, kind);
  }

  get usesFloatTargets(): boolean {
    return this.floatTargets;
  }

  /**
   * A texture with its framebuffer. An incomplete framebuffer would draw
   * nothing and sample as black, so it is diagnosed here: a float target
   * that the GPU refuses falls back to RGBA8 for good, and an 8-bit one that
   * fails is an error naming its size and status.
   */
  private makeTarget(w: number, h: number, float = this.floatTargets): Target {
    const gl = this.gl;
    const max = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number;
    if (w > max || h > max) throw new Error(`A ${w}×${h} render target exceeds this GPU's texture limit (${max}).`);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, float ? gl.RGBA16F : gl.RGBA8, w, h);
    this.setSampling(gl.LINEAR);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const status = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
    if (status !== gl.FRAMEBUFFER_COMPLETE && !gl.isContextLost()) {
      gl.deleteTexture(tex);
      gl.deleteFramebuffer(fb);
      if (float) {
        console.warn(`RGBA16F render targets are incomplete here (status 0x${status.toString(16)}); using RGBA8.`);
        this.floatTargets = false;
        return this.makeTarget(w, h, false);
      }
      throw new Error(`A ${w}×${h} RGBA8 render target is incomplete (framebuffer status 0x${status.toString(16)}).`);
    }
    return { tex, fb };
  }

  private deleteTarget(t: Target): void {
    this.gl.deleteTexture(t.tex);
    this.gl.deleteFramebuffer(t.fb);
  }

  private ensureTargets(w: number, h: number): void {
    if (this.targetSize[0] === w && this.targetSize[1] === h && this.targets.length) return;
    for (const t of this.targets) this.deleteTarget(t);
    for (const t of this.pool) this.deleteTarget(t);
    this.pool = [];
    this.targets = [];
    // master, track, two layer targets, and a second track target for transitions.
    for (let i = 0; i < 5; i++) this.targets.push(this.makeTarget(w, h));
    this.targetSize = [w, h];
  }

  /** A frame-sized target from the pool (or a new one). */
  private acquire(): Target {
    const t = this.pool.pop() ?? this.makeTarget(this.targetSize[0], this.targetSize[1]);
    this.inUse.add(t);
    return t;
  }

  private releaseTarget(t: Target): void {
    if (!this.inUse.delete(t)) return;
    if (this.pool.length < MAX_POOLED_TARGETS) this.pool.push(t);
    else this.deleteTarget(t);
  }

  /** Spare targets of other sizes than the frame's, for effects before Pan/Crop that need one (0.2.5). */
  private sized = new Map<string, Target[]>();
  private borrowed = new Map<Target, string>();

  /**
   * A spare target of the current viewport's size. Effects before Pan/Crop work at the source's
   * size, not the frame's: taking a frame-sized target there cut their picture off (fixed in 0.2.5).
   */
  private borrow(): Target {
    const vp = this.gl.getParameter(this.gl.VIEWPORT) as Int32Array;
    if (vp[2] === this.targetSize[0] && vp[3] === this.targetSize[1]) return this.acquire();
    const key = `${vp[2]}x${vp[3]}`;
    const t = this.sized.get(key)?.pop() ?? this.makeTarget(vp[2], vp[3]);
    this.borrowed.set(t, key);
    return t;
  }

  private giveBack(t: Target): void {
    const key = this.borrowed.get(t);
    if (key === undefined) { this.releaseTarget(t); return; }
    this.borrowed.delete(t);
    const list = this.sized.get(key) ?? [];
    this.sized.delete(key);
    this.sized.set(key, list);
    if (list.length < MAX_POOLED_TARGETS) list.push(t);
    else this.deleteTarget(t);
    for (const [k, old] of this.sized) {
      if (this.sized.size <= MAX_SPARE_SIZES) break;
      for (const x of old) this.deleteTarget(x);
      this.sized.delete(k);
    }
  }

  /** Targets still held after a frame go back to the pool (a frame that threw midway leaks none). */
  private releaseAll(): void {
    for (const t of [...this.borrowed.keys()]) this.giveBack(t);
    for (const t of [...this.inUse]) this.releaseTarget(t);
  }

  /** Frame-sized targets currently pooled or in use (diagnostics and tests). */
  poolStats(): { pooled: number; inUse: number } {
    return { pooled: this.pool.length, inUse: this.inUse.size };
  }

  /** Two targets of size w×h for effects before Pan/Crop; a few sizes are kept, the least recently used dropped. */
  private sourcePair(w: number, h: number): Target[] {
    const key = `${w}x${h}`;
    let pair = this.sourceTargets.get(key);
    if (pair) this.sourceTargets.delete(key);
    else pair = [this.makeTarget(w, h), this.makeTarget(w, h)];
    this.sourceTargets.set(key, pair);
    for (const [k, old] of this.sourceTargets) {
      if (this.sourceTargets.size <= MAX_SOURCE_TARGETS) break;
      for (const t of old) this.deleteTarget(t);
      this.sourceTargets.delete(k);
    }
    return pair;
  }

  private setSampling(filter: number): void {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private mipmaps = false;

  private texture(layer: LayerInput, scale: number): WebGLTexture | null {
    const gl = this.gl;
    let t = this.textures.get(layer.key);
    if (t && t.version === layer.version && (!!t.mip === this.mipmaps || !!layer.generate)) {
      t.lastUsed = this.frameCounter;
      return t.tex;
    }
    if (layer.generate) return this.generate(layer, t, layer.srcSize, scale);
    const src = layer.source();
    if (!src) return t?.tex ?? null;
    if (!t) {
      t = { tex: gl.createTexture()!, version: '', lastUsed: this.frameCounter, bytes: 0 };
      this.textures.set(layer.key, t);
    }
    t.bytes = textureBytes(src, layer.srcSize);
    t.lastUsed = this.frameCounter;
    this.evictTextures();
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    this.setSampling(gl.LINEAR);
    if (this.mipmaps) {
      // Best quality: a picture shown smaller than its pixels is filtered over them, not point-sampled between.
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      t.bytes = Math.round(t.bytes * 4 / 3);
    }
    t.mip = this.mipmaps;
    t.version = layer.version;
    t.lastUsed = this.frameCounter;
    return t.tex;
  }

  /**
   * Draws a generator into its cached texture at its own size (the frame's, unless it has one) times the
   * render scale (the texture's resolution does not change the geometry:
   * placement samples it in frame units).
   */
  private generate(layer: LayerInput, cached: CachedTexture | undefined, frame: [number, number], scale: number): WebGLTexture {
    return this.attempt('generator', () => this.generateNow(layer, cached, frame, scale), () => {
      const t = this.textures.get(layer.key)!;
      this.clear({ tex: t.tex, fb: t.fb! }, 0);
      return t.tex;
    });
  }

  private generateNow(layer: LayerInput, cached: CachedTexture | undefined, frame: [number, number], scale: number): WebGLTexture {
    const gl = this.gl;
    const w = Math.max(1, Math.round(frame[0] * scale));
    const h = Math.max(1, Math.round(frame[1] * scale));
    const version = `${layer.version}@${w}x${h}`;
    if (cached?.version === version) { cached.lastUsed = this.frameCounter; return cached.tex; }
    let t = cached;
    if (!t || !t.fb || t.size?.[0] !== w || t.size?.[1] !== h) {
      if (t) this.deleteEntry(t);
      const target = this.makeTarget(w, h, false);
      // In use from now on: eviction below must never take the entry being drawn.
      t = { tex: target.tex, fb: target.fb, size: [w, h], version: '', lastUsed: this.frameCounter, bytes: w * h * 4 };
      this.textures.set(layer.key, t);
      this.evictTextures();
    }
    const g = layer.generate!;
    const p = this.use('generate', g.kind);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb!);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(p.prog);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    gl.uniform2f(p.u.u_scale, w / frame[0], h / frame[1]);
    gl.uniform4fv(p.u.u_c1, g.c1);
    gl.uniform4fv(p.u.u_c2, g.c2);
    gl.uniform4fv(p.u.u_a, g.a);
    gl.uniform4fv(p.u.u_b, g.b);
    gl.uniform4fv(p.u.u_c, g.c ?? [0, 0, 1, 0]);
    gl.uniform1f(p.u.u_d, g.d ?? 1);
    if (g.stops) gl.uniform1fv(p.u.u_stops, g.stops);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    t.version = version;
    t.lastUsed = this.frameCounter;
    return t.tex;
  }

  /**
   * Least recently used entries go first until the cache is within its count
   * and byte budgets. Entries used in the current frame stay: deleting one
   * would leave the frame sampling a deleted texture (which draws black).
   */
  private evictTextures(): void {
    let bytes = 0;
    for (const t of this.textures.values()) bytes += t.bytes;
    if (this.textures.size <= MAX_CACHED_TEXTURES && bytes <= MAX_CACHED_BYTES) return;
    const sorted = [...this.textures.entries()].filter(([, t]) => t.lastUsed < this.frameCounter).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key, t] of sorted) {
      if (this.textures.size <= MAX_CACHED_TEXTURES && bytes <= MAX_CACHED_BYTES) break;
      bytes -= t.bytes;
      this.deleteEntry(t);
      this.textures.delete(key);
    }
  }

  private deleteEntry(t: CachedTexture): void {
    this.gl.deleteTexture(t.tex);
    if (t.fb) this.gl.deleteFramebuffer(t.fb);
  }

  /** Forgets a cached texture, e.g. when a decode lane closes. */
  dropTexture(key: string): void {
    const t = this.textures.get(key);
    if (t) { this.deleteEntry(t); this.textures.delete(key); }
  }

  /** Cached source textures: their number and approximate bytes (diagnostics and tests). */
  cacheStats(): { count: number; bytes: number } {
    let bytes = 0;
    for (const t of this.textures.values()) bytes += t.bytes;
    return { count: this.textures.size, bytes };
  }

  /**
   * Renders the frame at `scale` render pixels per frame pixel and presents
   * it to the canvas (resized to the render size).
   */
  render(tracks: TrackInput[], frame: [number, number], scale: number, opts: RenderOptions = {}): void {
    this.strict = !!opts.strict;
    if (this.failure && this.strict) throw new MissingProgram('any picture', this.failure);
    if (this.lost || this.failure) return;
    const gl = this.gl;
    this.frameCounter++;
    this.mipmaps = opts.quality === 'best';
    const w = Math.max(1, Math.round(frame[0] * scale));
    const h = Math.max(1, Math.round(frame[1] * scale));
    this.ensureTargets(w, h);
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, w, h);
    const master = this.targets[0];
    // Over opaque black, as VEGAS composites (the lowest track's mode works against the black
    // background, and Output FX see it); a transparent snapshot keeps the frame's own alpha.
    this.clear(master, opts.transparent ? 0 : 1);
    try {
      let out = this.drawTracks(tracks, master, frame, scale);
      const output = (opts.output ?? []).filter((e) => !e.bypass);
      if (output.length) {
        const split = Math.max(0, Math.min(1, opts.split ?? 0));
        let before: Target | null = null;
        if (split > 0) {
          before = this.acquire();
          gl.disable(gl.BLEND);
          this.drawCopy(before, out, 1);
        }
        out = this.applyEffects(out, output, frame, scale);
        if (before) {
          gl.disable(gl.BLEND);
          gl.viewport(0, 0, w, h);
          gl.enable(gl.SCISSOR_TEST);
          gl.scissor(0, 0, Math.round(w * split), h);
          this.drawCopy(out, before, 1);
          gl.disable(gl.SCISSOR_TEST);
          this.releaseTarget(before);
        }
      }
      gl.disable(gl.BLEND);
      if (opts.studio) {
        const spread = this.acquire();
        gl.viewport(0, 0, w, h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, spread.fb);
        const p = this.use('levelsOut');
        gl.useProgram(p.prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, out.tex);
        gl.uniform1i(p.u.u_tex, 0);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        out = spread;
      }
      if (opts.capture) this.captured = this.readTarget(out, w, h);
      this.presentTarget(out, w, h, !!opts.transparent);
    } catch (e) {
      // One of the few programs every picture goes through.
      if (!(e instanceof ProgramError)) throw e;
      this.failure = e.failure;
      if (this.strict) throw new MissingProgram('any picture', e.failure);
      this.onFailed?.();
      return;
    } finally {
      this.releaseAll();
      gl.disable(gl.BLEND);
    }
    this.onPresent?.();
  }

  /** A target's pixels as premultiplied RGBA8 (through an 8-bit copy, so float targets read back too). */
  private readTarget(t: Target, w: number, h: number): { data: Uint8Array; width: number; height: number } {
    const gl = this.gl;
    const tmp = this.makeTarget(w, h, false);
    gl.viewport(0, 0, w, h);
    this.drawCopy(tmp, t, 1);
    const data = new Uint8Array(w * h * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, tmp.fb);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
    this.deleteTarget(tmp);
    return { data, width: w, height: h };
  }

  /**
   * Draws tracks (bottom first) onto `acc` and returns the target that holds
   * the result (a mode other than Source Alpha writes a new one).
   */
  private drawTracks(tracks: readonly TrackInput[], acc: Target, frame: [number, number], scale: number): Target {
    for (const track of tracks) {
      const mode = track.mode ?? 'source-alpha';
      const fx = (track.effects ?? []).filter((e) => !e.bypass);
      const after = (track.after ?? []).filter((e) => !e.bypass);
      if (track.children?.length) {
        // The children over transparency, the parent's picture into that group by its mode,
        // then the group (moved by Parent Motion) onto what is below by the parent composite mode.
        let group = this.acquire();
        this.clear(group, 0);
        group = this.drawTracks(track.children, group, frame, scale);
        if (track.layers.length) {
          let pic = this.trackPicture(track, frame, scale, null)!;
          if (fx.length) pic = this.applyEffects(pic, fx, frame, scale);
          const below = group;
          if (track.motion) pic = this.applyMotion(pic, track.motion, frame, scale, mode === 'source-alpha' && !track.compositor ? undefined : (halos) => { this.composite(below, halos, 'source-alpha', track.opacity); });
          group = track.compositor ? this.customComposite(group, pic, track.compositor, track.opacity, frame, scale) : this.composite(group, pic, mode, track.opacity);
        }
        if (after.length) group = this.applyEffects(group, after, frame, scale);
        const under = acc;
        if (track.parentMotion) group = this.applyMotion(group, track.parentMotion, frame, scale, (track.parentMode ?? 'source-alpha') === 'source-alpha' ? undefined : (halos) => { this.composite(under, halos, 'source-alpha', 1); });
        acc = this.composite(acc, group, track.parentMode ?? 'source-alpha', 1);
        this.releaseTarget(group);
        continue;
      }
      // A custom compositor guides what is below by the track's picture; with no event here it changes nothing.
      if (track.compositor || !track.layers.length) {
        if (!track.compositor || !track.layers.length) { if (after.length) acc = this.applyEffects(acc, after, frame, scale); continue; }
        let pic = this.trackPicture(track, frame, scale, null)!;
        if (fx.length) pic = this.applyEffects(pic, fx, frame, scale);
        if (track.motion) pic = this.applyMotion(pic, track.motion, frame, scale);
        acc = this.customComposite(acc, pic, track.compositor, track.opacity, frame, scale);
        if (after.length) acc = this.applyEffects(acc, after, frame, scale);
        continue;
      }
      const direct = mode === 'source-alpha' && !fx.length && !track.motion && track.opacity >= 1 && track.layers.every((l) => l.mode === 'over');
      if (direct) {
        this.trackPicture(track, frame, scale, acc);
        if (after.length) acc = this.applyEffects(acc, after, frame, scale);
        continue;
      }
      let pic = this.trackPicture(track, frame, scale, null)!;
      if (fx.length) pic = this.applyEffects(pic, fx, frame, scale);
      const under = acc;
      if (track.motion) pic = this.applyMotion(pic, track.motion, frame, scale, mode === 'source-alpha' ? undefined : (halos) => { this.composite(under, halos, 'source-alpha', track.opacity); });
      acc = this.composite(acc, pic, mode, track.opacity);
      if (after.length) acc = this.applyEffects(acc, after, frame, scale);
    }
    return acc;
  }

  /**
   * Track or Parent Motion (0.2.2): the picture moved by its box, with its
   * glow and shadow under it. Returns a pooled target (`src` is released
   * when it came from the pool). An identity box with no halo never gets here.
   * With `apart`, halos of the 'edge' law are handed to it on their own instead
   * (they go on what is below before the picture is composited by its mode).
   */
  private applyMotion(src: Target, mo: MotionAt, frame: [number, number], scale: number, apart?: (halos: Target) => void): Target {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, this.targetSize[0], this.targetSize[1]);
    const box = boxMatrix(mo.box, frame);
    const plain = { srcSize: frame, orientation: 0 as const };
    const moveInto = (dest: Target, from: Target, m: Parameters<typeof affinePlacement>[0]) => {
      this.clear(dest, 0);
      const placement = affinePlacement(m, frame);
      if (placement) this.drawPlace(dest, from.tex, { ...plain, placement } as LayerInput, scale, 1);
    };
    let moved = src;
    if (!isIdentityBox(mo.box)) {
      moved = this.acquire();
      moveInto(moved, src, box);
    }
    const halos = [mo.glow, mo.shadow].filter((x): x is HaloDrawn => !!x && haloShows(x));
    if (!halos.length) {
      if (moved !== src) this.releaseTarget(src);
      return moved;
    }
    const out = this.acquire();
    this.clear(out, 0);
    const mask = this.acquire();
    const tmp = this.acquire();
    for (const look of halos) this.attempt('halo', () => {
      // The halo is the source picture moved by the box and then by the halo's own map.
      moveInto(mask, src, compose(haloMatrix(mo.box, look, frame), box));
      const sigma = haloBlur(look, frame[0]) * scale;
      this.blur2(tmp, mask, sigma, sigma, false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const p = this.use('halo');
      gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
      gl.useProgram(p.prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tmp.tex);
      gl.uniform1i(p.u.u_tex, 0);
      const [r, g, b, a] = look.color;
      gl.uniform4f(p.u.u_color, r * a, g * a, b * a, a);
      gl.uniform1f(p.u.u_amount, haloGain(look));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      gl.disable(gl.BLEND);
    }, () => {});
    this.releaseTarget(tmp);
    this.releaseTarget(mask);
    if (apart && halos.every((x) => x.law === 'edge')) {
      apart(out);
      this.releaseTarget(out);
      if (moved !== src) this.releaseTarget(src);
      return moved;
    }
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    this.drawCopy(out, moved, 1);
    gl.disable(gl.BLEND);
    this.releaseTarget(moved);
    if (moved !== src) this.releaseTarget(src);
    return out;
  }

  /**
   * One Gaussian pass of `sigma` render pixels along `dir` (transparent
   * outside, or edge pixels with `clampEdges`), in the current viewport's
   * size. With `pick`, channels marked 0 keep `orig`'s values.
   */
  private drawBlur(dest: Target, src: Target, dir: [number, number], sigma: number, clampEdges: boolean, pick?: { orig: Target; mask: [number, number, number, number] }): void {
    const gl = this.gl;
    const p = this.use('blur');
    const vp = gl.getParameter(gl.VIEWPORT) as Int32Array;
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pick?.orig.tex ?? src.tex);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform1i(p.u.u_orig, 1);
    gl.uniform2f(p.u.u_size, vp[2], vp[3]);
    gl.uniform2f(p.u.u_dir, dir[0], dir[1]);
    gl.uniform1f(p.u.u_sigma, sigma);
    gl.uniform1i(p.u.u_edge, clampEdges ? 1 : 0);
    gl.uniform4fv(p.u.u_pick, pick?.mask ?? [1, 1, 1, 1]);
    gl.uniform1i(p.u.u_usePick, pick ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /**
   * Both passes of the shared blur (σ per axis in render pixels) in the current viewport's size.
   * Wide ones run at a fraction of the size (0.2.5, `WIDE`), within a tenth of an 8-bit level of the
   * exact kernel; the rendering quality Best keeps the full-size blur. `pick` as in `drawBlur`.
   */
  private blur2(dest: Target, src: Target, sx: number, sy: number, clampEdges: boolean, pick?: { orig: Target; mask: [number, number, number, number] }): void {
    const gl = this.gl;
    const vp = gl.getParameter(gl.VIEWPORT) as Int32Array;
    // (Past 512 pixels of reach the full-size blur thins its samples: there the reduced one is the closer.)
    const factor = (sigma: number) => (this.fullBlurs && 3 * sigma <= 512 ? 1 : wideFactor(sigma));
    const [fx, fy] = [factor(sx), factor(sy)];
    if (fx === 1 && fy === 1) {
      const mid = this.borrow();
      this.drawBlur(mid, src, [1, 0], sx, clampEdges);
      this.drawBlur(dest, mid, [0, 1], sy, clampEdges, pick);
      this.giveBack(mid);
      return;
    }
    const [ax, ay] = [wideSigma(sx, fx), wideSigma(sy, fy)];
    // The margin holds what the kernel reaches outside the picture; an axis left at full size needs it only for a transparent outside.
    const margin = (f: number, s: number) => (f > 1 ? Math.ceil(3 * s) + 3 : clampEdges ? 0 : Math.ceil(3 * s) + 1);
    const m: [number, number] = [margin(fx, ax), margin(fy, ay)];
    const w = Math.ceil(vp[2] / fx) + 2 * m[0];
    const h = Math.ceil(vp[3] / fy) + 2 * m[1];
    gl.viewport(0, 0, w, h);
    const a = this.borrow();
    const b = this.borrow();
    this.drawWide(a, src, 0, [fx, fy], m, [vp[2], vp[3]], clampEdges);
    this.drawBlur(b, a, [1, 0], ax, true);
    this.drawBlur(a, b, [0, 1], ay, true);
    gl.viewport(vp[0], vp[1], vp[2], vp[3]);
    this.drawWide(dest, a, 1, [fx, fy], m, [vp[2], vp[3]], clampEdges, pick);
    this.giveBack(a);
    this.giveBack(b);
  }

  /** Best rendering quality, or the tests' comparison: every blur at full size. */
  fullBlursForTest = false;
  private get fullBlurs(): boolean { return this.mipmaps || this.fullBlursForTest; }

  /** One pass of `WIDE`: shrink (0) or enlarge (1), at the current viewport. */
  private drawWide(dest: Target, src: Target, kind: 0 | 1, f: [number, number], m: [number, number], big: [number, number], clampEdges: boolean, pick?: { orig: Target; mask: [number, number, number, number] }): void {
    const gl = this.gl;
    const p = this.use('wide', kind);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, pick?.orig.tex ?? null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform1i(p.u.u_orig, 1);
    gl.uniform2i(p.u.u_f, f[0], f[1]);
    gl.uniform2i(p.u.u_m, m[0], m[1]);
    gl.uniform2i(p.u.u_big, big[0], big[1]);
    gl.uniform1i(p.u.u_edge, clampEdges ? 1 : 0);
    gl.uniform4fv(p.u.u_pick, pick?.mask ?? [1, 1, 1, 1]);
    gl.uniform1i(p.u.u_usePick, pick ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Gaussian Blur and Linear Blur (0.2.2): passes of the shared blur, sized by the picture's longer side in render pixels. */
  private drawBlurEffect(dest: Target, src: Target, fx: Effect, frame: [number, number], scale: number): void {
    const [w, h] = [frame[0] * scale, frame[1] * scale];
    if (fx.kind === 'linear-blur') {
      const line = linearBlurLine(fx.params, w, h);
      if (!line) { this.drawCopyOpaque(dest, src); return; }
      this.drawBlur(dest, src, line.dir, line.sigma, true);
      return;
    }
    if (fx.kind !== 'gaussian-blur') return;
    const s = gaussianSigmas(fx.params, w, h);
    if (!s) { this.drawCopyOpaque(dest, src); return; }
    const q = fx.params;
    const all = q.red && q.green && q.blue && q.alpha;
    this.blur2(dest, src, s[0], s[1], true, all ? undefined : { orig: src, mask: [q.red ? 1 : 0, q.green ? 1 : 0, q.blue ? 1 : 0, q.alpha ? 1 : 0] });
  }

  private drawCopyOpaque(dest: Target, src: Target): void {
    this.gl.disable(this.gl.BLEND);
    this.drawCopy(dest, src, 1);
  }

  /**
   * Draws a track's layers: straight onto `direct` (Source Alpha, full level,
   * no transitions or Track FX), or into a cleared track target whose result
   * is returned (it is only valid until the next track is drawn).
   */
  private trackPicture(track: TrackInput, frame: [number, number], scale: number, direct: Target | null): Target | null {
    const gl = this.gl;
    const [w, h] = this.targetSize;
    const [, , evA, evB] = this.targets;
    let trackT = this.targets[1];
    let trackT2 = this.targets[4];
    if (!direct) this.clear(trackT, 0);
    const dest = () => direct ?? trackT;
    for (const layer of track.layers) {
      this.layerNow = layer;
      let tex = this.texture(layer, scale);
      const next = layer.next && layer.next.weight > 0 ? this.texture({ ...layer, key: layer.next.key, version: layer.next.version, source: layer.next.source, generate: undefined }, scale) : null;
      gl.viewport(0, 0, w, h);
      if (!tex) continue;
      let blendTex = next ? { tex: next, weight: layer.next!.weight } : null;
      let srcLayer = layer;
      const pre = layer.pre.filter((e) => !e.bypass);
      if (pre.length) {
        const processed = this.processSource(tex, layer, pre, scale, blendTex);
        tex = processed.tex;
        blendTex = null;
        // The processed picture is upright; its texture spans `size` source pixels.
        srcLayer = { ...layer, orientation: 0, studio: false, srcSize: processed.size };
        gl.viewport(0, 0, w, h);
      }
      const chain = layer.effects.filter((e) => !e.bypass);
      let active = chain;
      const alpha = layer.opacity;
      // A mask that applies to FX changes nothing without effects after Pan/Crop (the picture is the same inside and out).
      const mask = layer.mask && (!layer.mask.state.applyToFx || active.length) ? layer.mask : null;
      let unmasked: Target | null = null;
      const area = layer.vegas && chain.length ? boxArea(layer.placement.clip, frame, scale) : null;
      if (area) {
        if (mask?.state.applyToFx) {
          gl.disable(gl.BLEND);
          this.clear(evA, 0);
          this.drawPlace(evA, tex, srcLayer, scale, 1, blendTex);
          unmasked = this.keepPlain(evA);
        }
        // The chain runs on the box's part of the frame; what comes out is a picture that goes back there.
        const done = this.processArea(tex, srcLayer, chain, scale, blendTex, area);
        tex = done.tex;
        blendTex = null;
        active = [];
        srcLayer = { ...srcLayer, ...done.place };
        gl.viewport(0, 0, w, h);
      }
      if (layer.mode === 'transition') {
        // The event's picture (opacity applied in the transition) into a layer target.
        gl.disable(gl.BLEND);
        this.clear(evA, 0);
        this.drawPlace(evA, tex, srcLayer, scale, 1, blendTex);
        const plain = unmasked ?? (mask?.state.applyToFx ? this.keepPlain(evA) : null);
        let src = evA;
        let dst = evB;
        for (const fx of active) {
          this.drawEffect(dst, src, fx, frame, scale);
          [src, dst] = [dst, src];
        }
        if (mask) { this.drawMask(dst, src, plain, layer, mask, scale); [src, dst] = [dst, src]; }
        if (plain) this.releaseTarget(plain);
        const steps = layer.steps ?? [];
        const entrance = steps.find((st) => !st.exit);
        const exit = steps.find((st) => st.exit);
        if (entrance && exit) {
          this.drawStep(dst, trackT, src, 1, alpha, false, entrance, frame, scale);
          this.drawStep(trackT2, dst, trackT, 1, 1, false, exit, frame, scale);
        } else if (entrance) {
          this.drawStep(trackT2, trackT, src, 1, alpha, false, entrance, frame, scale);
        } else if (exit) {
          this.drawStep(trackT2, src, trackT, alpha, 1, true, exit, frame, scale);
        }
        if (entrance || exit) [trackT, trackT2] = [trackT2, trackT];
        continue;
      }
      if (!active.length && !mask) {
        this.blend(layer);
        this.drawPlace(dest(), tex, srcLayer, scale, alpha, blendTex);
      } else {
        gl.disable(gl.BLEND);
        this.clear(evA, 0);
        this.drawPlace(evA, tex, srcLayer, scale, 1, blendTex);
        const plain = unmasked ?? (mask?.state.applyToFx ? this.keepPlain(evA) : null);
        let src = evA;
        let dst = evB;
        for (const fx of active) {
          this.drawEffect(dst, src, fx, frame, scale);
          [src, dst] = [dst, src];
        }
        if (mask) { this.drawMask(dst, src, plain, layer, mask, scale); [src, dst] = [dst, src]; }
        if (plain) this.releaseTarget(plain);
        this.blend(layer);
        this.drawCopy(dest(), src, alpha);
      }
      this.giveBackArea();
    }
    gl.disable(gl.BLEND);
    return direct ? null : trackT;
  }

  /** The part of the frame effects work on now (`processArea`), and the target that holds its result. */
  private area: [number, number, number, number] | null = null;
  private areaResult: Target | null = null;
  private giveBackArea(): void {
    if (this.areaResult) this.giveBack(this.areaResult);
    this.areaResult = null;
  }

  /**
   * Runs a chain on the render pixels `area` (x0, y0, x1, y1) of the frame, as if they were all of it.
   * The result is a picture of that size with the placement that puts it back; its target is kept
   * until `giveBackArea`. Leaves the viewport changed.
   */
  private processArea(tex: WebGLTexture, layer: LayerInput, chain: readonly Effect[], scale: number, blendTex: { tex: WebGLTexture; weight: number } | null, area: [number, number, number, number]): { tex: WebGLTexture; place: Partial<LayerInput> } {
    const gl = this.gl;
    const [x0, y0, x1, y1] = area;
    const size: [number, number] = [(x1 - x0) / scale, (y1 - y0) / scale];
    gl.viewport(0, 0, x1 - x0, y1 - y0);
    gl.disable(gl.BLEND);
    this.area = area;
    let a = this.borrow();
    let b = this.borrow();
    this.clear(a, 0);
    this.drawPlace(a, tex, { ...layer, placement: shifted(layer.placement, x0 / scale, y0 / scale) }, scale, 1, blendTex);
    for (const fx of chain) {
      this.drawEffect(b, a, fx, size, scale);
      [a, b] = [b, a];
    }
    this.giveBack(b);
    this.area = null;
    this.areaResult = a;
    const placement: Placement = { m: [1, 0, 0, 1, -x0 / scale, -y0 / scale], clip: [x0 / scale, y0 / scale, x1 / scale, y1 / scale], limits: [0, 0, size[0], size[1]], scale: [1, 1] };
    return { tex: a.tex, place: { orientation: 0, studio: false, vegas: false, srcSize: size, placement } };
  }

  /**
   * `top` (scaled by `level`) combined with `under` by `mode`. Source Alpha
   * blends into `under` and returns it; other modes write a new target from
   * the pool (releasing `under` when it came from the pool).
   */
  private composite(under: Target, top: Target, mode: CompositeMode, level: number): Target {
    const gl = this.gl;
    gl.viewport(0, 0, this.targetSize[0], this.targetSize[1]);
    if (mode === 'source-alpha') {
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.drawCopy(under, top, level);
      gl.disable(gl.BLEND);
      return under;
    }
    return this.attempt(`mode:${mode}`, () => this.compositeBy(under, top, mode, level), () => this.composite(under, top, 'source-alpha', level));
  }

  private compositeBy(under: Target, top: Target, mode: CompositeMode, level: number): Target {
    const gl = this.gl;
    const out = this.acquire();
    gl.disable(gl.BLEND);
    const p = this.use('composite', COMPOSITE_INDEX[mode]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, under.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, top.tex);
    gl.uniform1i(p.u.u_under, 0);
    gl.uniform1i(p.u.u_top, 1);
    gl.uniform1f(p.u.u_level, level);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
    this.releaseTarget(under);
    return out;
  }

  /**
   * A custom compositor (0.2.4): `under` (what is below) and the track's `pic` into a new pooled
   * target, mixed back to `under` by the Level. `under` is released when it came from the pool.
   */
  private customComposite(under: Target, pic: Target, c: { kind: CompositorKind; params: Params }, level: number, frame: [number, number], scale: number): Target {
    return this.attempt(`compositor:${c.kind}`, () => this.customCompositeBy(under, pic, c, level, frame, scale), () => under);
  }

  private customCompositeBy(under: Target, pic: Target, c: { kind: CompositorKind; params: Params }, level: number, frame: [number, number], scale: number): Target {
    const gl = this.gl;
    const n = compositorNumbers(c.kind, c.params, frame);
    const source = n.flip ? pic : under;
    const map = n.flip ? under : pic;
    const heights = n.kind === 1 ? this.heightPlane(map, n.b, n.c[3] * scale) : null;
    const out = this.acquire();
    gl.viewport(0, 0, this.targetSize[0], this.targetSize[1]);
    gl.disable(gl.BLEND);
    const p = this.use('custom', n.kind);
    gl.bindFramebuffer(gl.FRAMEBUFFER, out.fb);
    gl.useProgram(p.prog);
    const bind = (unit: number, t: Target, name: string) => { gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, t.tex); gl.uniform1i(p.u[name], unit); };
    bind(0, under, 'u_below');
    bind(1, source, 'u_src');
    bind(2, map, 'u_map');
    bind(3, heights ?? map, 'u_heights');
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    gl.uniform2i(p.u.u_rs, this.targetSize[0], this.targetSize[1]);
    gl.uniform1f(p.u.u_level, level);
    gl.uniform1i(p.u.u_packed, this.floatTargets ? 0 : 1);
    if (n.kind === 2) {
      const v = n.bump!;
      gl.uniform4f(p.u.u_a, v.source[0], v.source[1], v.source[2], v.light === 'directional' ? 0 : v.light === 'spotlight' ? 1 : 2);
      gl.uniform4f(p.u.u_b, v.destination[0], v.destination[1], v.focus, v.shininess);
      gl.uniform4f(p.u.u_c, v.intensity, v.ambience, v.height, ({ red: 0, green: 1, blue: 2, alpha: 3 } as Record<string, number>)[v.channel] ?? 1);
      gl.uniform4f(p.u.u_d, v.whiteIsHigh ? 1 : 0, 0, 0, 0);
    } else {
      gl.uniform4fv(p.u.u_a, n.a);
      gl.uniform4fv(p.u.u_b, n.b);
      gl.uniform4fv(p.u.u_c, n.c);
      gl.uniform4f(p.u.u_d, 0, 0, 0, 0);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (let i = 3; i >= 0; i--) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
    this.releaseTarget(under);
    return out;
  }

  /** A target for heights: one 32-bit float each (0.2.5; four before, for the same values), or two bytes where floats cannot be drawn to. */
  private heightTarget(w: number, h: number, packed: boolean): Target {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, packed ? gl.RGBA8 : gl.R32F, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb };
  }

  /** Height Map's smoothed heights of `map` (`heightPlane` in compositors.ts), Gaussian `sigma` render pixels. */
  private heightPlane(map: Target, b: [number, number, number, number], sigma: number): Target {
    const gl = this.gl;
    const [w, h] = this.targetSize;
    const packed = !this.floatTargets;
    const key = `${w}x${h}`;
    if (this.heightTargets?.size !== key) {
      if (this.heightTargets) for (const t of this.heightTargets.t) this.deleteTarget(t);
      this.heightTargets = { size: key, t: [this.heightTarget(w, h, packed), this.heightTarget(w, h, packed)] };
    }
    const [a, c] = this.heightTargets.t;
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.activeTexture(gl.TEXTURE0);
    const { n, step } = heightTaps(sigma);
    const pass = (dest: Target, src: WebGLTexture, kind: number, dir: [number, number]) => {
      const p = this.use('heights', kind);
      gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
      gl.useProgram(p.prog);
      gl.bindTexture(gl.TEXTURE_2D, src);
      gl.uniform1i(p.u.u_tex, 0);
      gl.uniform1i(p.u.u_packed, packed ? 1 : 0);
      gl.uniform4f(p.u.u_b, b[0], b[1], b[2], 0);
      gl.uniform1i(p.u.u_n, n);
      gl.uniform1i(p.u.u_step, step);
      gl.uniform1f(p.u.u_sigma, sigma);
      gl.uniform2i(p.u.u_dir, dir[0], dir[1]);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    };
    pass(a, map.tex, 0, [0, 0]);
    // At full size whatever the quality: each unit of slope moves the picture by thousands of pixels, so a
    // reduced-size surface (`WIDE`) would put pixels up to a few pixels elsewhere (measured, 0.2.5).
    pass(c, a.tex, 1, [1, 0]);
    pass(a, c.tex, 1, [0, 1]);
    gl.bindTexture(gl.TEXTURE_2D, null);
    return a;
  }

  /** An effect chain on a frame-sized picture, ping-ponging through pooled targets; returns the result. */
  private applyEffects(src: Target, fx: readonly Effect[], frame: [number, number], scale: number): Target {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.viewport(0, 0, this.targetSize[0], this.targetSize[1]);
    let a = src;
    let spare: Target | null = null;
    for (const e of fx) {
      const dst = spare ?? this.acquire();
      this.drawEffect(dst, a, e, frame, scale);
      spare = this.inUse.has(a) ? a : null;
      a = dst;
    }
    if (spare) this.releaseTarget(spare);
    return a;
  }

  private presentTarget(t: Target, w: number, h: number, keepAlpha: boolean): void {
    const gl = this.gl;
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    const p = this.use('present');
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform2f(p.u.u_size, w, h);
    gl.uniform1i(p.u.u_keepAlpha, keepAlpha ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Effects before Pan/Crop: the source is drawn upright into a source-sized
   * target (at `sourceLevel`), processed there in source pixels, and the
   * result replaces the source for placement. Leaves the viewport changed.
   */
  private processSource(tex: WebGLTexture, layer: LayerInput, pre: readonly Effect[], scale: number, blendTex: { tex: WebGLTexture; weight: number } | null): { tex: WebGLTexture; size: [number, number] } {
    const gl = this.gl;
    const [sw, sh] = layer.srcSize;
    const level = sourceLevel(layer.placement.scale, scale);
    const w = Math.max(1, Math.ceil(sw * level));
    const h = Math.max(1, Math.ceil(sh * level));
    const [a, b] = this.sourcePair(w, h);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    this.clear(a, 0);
    const identity: Placement = { m: [1, 0, 0, 1, 0, 0], clip: [0, 0, sw, sh], limits: [0, 0, sw, sh], scale: [1, 1] };
    this.drawPlace(a, tex, { ...layer, placement: identity }, level, 1, blendTex);
    let src = a;
    let dst = b;
    for (const fx of pre) {
      this.drawEffect(dst, src, fx, [sw, sh], level);
      [src, dst] = [dst, src];
    }
    return { tex: src.tex, size: [w / level, h / level] };
  }

  /** Reads back the presented frame (tests and diagnostics only). */
  readPixels(): Uint8Array {
    const gl = this.gl;
    const out = new Uint8Array(this.canvas.width * this.canvas.height * 4);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, this.canvas.width, this.canvas.height, gl.RGBA, gl.UNSIGNED_BYTE, out);
    return out;
  }

  private clear(t: Target, alpha: 0 | 1): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.clearColor(0, 0, 0, alpha);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  private blend(layer: LayerInput): void {
    const gl = this.gl;
    gl.enable(gl.BLEND);
    if (layer.mode === 'dissolve') {
      gl.blendColor(0, 0, 0, layer.weight);
      gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA);
    } else {
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    }
  }

  private drawPlace(dest: Target, tex: WebGLTexture, layer: LayerInput, scale: number, alpha: number, blendTex: { tex: WebGLTexture; weight: number } | null = null): void {
    const gl = this.gl;
    const { clip, limits, scale: s, box } = layer.placement;
    const m = layer.vegas ? endsMapping(layer.placement) : layer.placement.m;
    const p = this.use('place');
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform1f(p.u.u_scale, scale);
    // GLSL mat2 is column-major: columns (m0, m2) and (m1, m3).
    gl.uniformMatrix2fv(p.u.u_m, false, [m[0], m[2], m[1], m[3]]);
    gl.uniform2f(p.u.u_mo, m[4], m[5]);
    gl.uniform4f(p.u.u_clip, clip[0], clip[1], clip[2], clip[3]);
    gl.uniform4f(p.u.u_limits, limits[0], limits[1], limits[2], limits[3]);
    gl.uniform2f(p.u.u_src, layer.srcSize[0], layer.srcSize[1]);
    gl.uniform1i(p.u.u_orient, layer.orientation / 90);
    gl.uniform1f(p.u.u_srcPerPx, 2 / ((s[0] + s[1]) * scale));
    gl.uniform1f(p.u.u_alpha, alpha);
    gl.uniform1i(p.u.u_studio, layer.studio ? 1 : 0);
    gl.uniform1i(p.u.u_windowed, box ? 1 : 0);
    if (box) {
      gl.uniformMatrix2fv(p.u.u_box, false, [box[0], box[2], box[1], box[3]]);
      gl.uniform2f(p.u.u_boxo, box[4], box[5]);
    }
    // The second sampler is always bound (to the same texture when unused); u_mix 0 skips it.
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, blendTex?.tex ?? tex);
    gl.uniform1i(p.u.u_tex2, 1);
    gl.uniform1f(p.u.u_mix, blendTex ? Math.min(1, Math.max(0, blendTex.weight)) : 0);
    gl.activeTexture(gl.TEXTURE0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** A copy of the placed picture before its effects (Apply to FX), in a pooled target the caller releases. */
  private keepPlain(src: Target): Target {
    const t = this.acquire();
    this.gl.disable(this.gl.BLEND);
    this.drawCopy(t, src, 1);
    return t;
  }

  /** Pixels of a mask coverage texture at most (about 16 megapixels: a 4K source at full size). */
  static readonly MAX_MASK_PIXELS = 4096 * 4096;

  /**
   * The mask's coverage as a texture in source pixels, at the scale effects
   * before Pan/Crop use (`sourceLevel`: at least one coverage pixel per
   * rendered pixel), rasterized on the CPU (`maskCoverage`) only when its
   * paths or resolution change; cached with the source textures (8 bits).
   */
  private maskTexture(layer: LayerInput, mask: NonNullable<LayerInput['mask']>, scale: number): WebGLTexture {
    const gl = this.gl;
    const [sw, sh] = layer.srcSize;
    let level = sourceLevel(layer.placement.scale, scale);
    while (level > 1 / 64 && Math.ceil(sw * level) * Math.ceil(sh * level) > Compositor.MAX_MASK_PIXELS) level /= 2;
    const w = Math.max(1, Math.ceil(sw * level));
    const h = Math.max(1, Math.ceil(sh * level));
    const version = `${maskSignature(mask.state)}@${w}x${h}`;
    let t = this.textures.get(mask.key);
    if (t && t.version === version) { t.lastUsed = this.frameCounter; return t.tex; }
    if (!t) {
      t = { tex: gl.createTexture()!, version: '', lastUsed: this.frameCounter, bytes: 0 };
      this.textures.set(mask.key, t);
    }
    t.bytes = w * h;
    t.lastUsed = this.frameCounter;
    this.evictTextures();
    // The raster covers exactly w / level × h / level source pixels (the texture's edge is the source's when level divides evenly).
    const cov = maskCoverage(mask.state, [w / level, h / level], w, h);
    const bytes = new Uint8Array(w * h);
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.round(cov.data[i] * 255);
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, bytes);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    this.setSampling(gl.LINEAR);
    t.size = [w / level, h / level];
    t.mip = this.mipmaps;
    t.version = version;
    return t.tex;
  }

  /** The masked picture into `dest`: `src` cut by the mask, or `plain` with `src` mixed in where the mask is (Apply to FX). */
  private drawMask(dest: Target, src: Target, plain: Target | null, layer: LayerInput, mask: NonNullable<LayerInput['mask']>, scale: number): void {
    this.attempt('mask', () => this.drawMaskNow(dest, src, plain, layer, mask, scale), () => { this.gl.viewport(0, 0, this.targetSize[0], this.targetSize[1]); this.drawCopyOpaque(dest, src); });
  }

  private drawMaskNow(dest: Target, src: Target, plain: Target | null, layer: LayerInput, mask: NonNullable<LayerInput['mask']>, scale: number): void {
    const gl = this.gl;
    const tex = this.maskTexture(layer, mask, scale);
    const span = this.textures.get(mask.key)!.size!;
    gl.viewport(0, 0, this.targetSize[0], this.targetSize[1]);
    gl.disable(gl.BLEND);
    const { m } = layer.placement;
    const p = this.use('mask');
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, (plain ?? src).tex);
    gl.uniform1i(p.u.u_plain, 1);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.u.u_mask, 2);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniformMatrix2fv(p.u.u_m, false, [m[0], m[2], m[1], m[3]]);
    gl.uniform2f(p.u.u_mo, m[4], m[5]);
    gl.uniform2f(p.u.u_src, span[0], span[1]);
    gl.uniform1i(p.u.u_fx, plain ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Color Curves' lookup table (RGBA32F, CURVE_TABLE × 1), uploaded when the curves change. */
  private lutTex: WebGLTexture | null = null;
  private lutFor: Float32Array | null = null;

  private curveLut(table: Float32Array): WebGLTexture {
    const gl = this.gl;
    if (!this.lutTex) {
      this.lutTex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, CURVE_TABLE, 1);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    if (this.lutFor !== table) {
      // The table is data, not a picture: no premultiplication on upload (source uploads turn it on).
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, CURVE_TABLE, 1, gl.RGBA, gl.FLOAT, table);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      this.lutFor = table;
    }
    return this.lutTex;
  }

  /** The 0.2.1 effects (see SAMPLE_EFFECT). */
  private drawSampleEffect(dest: Target, src: Target, fx: Effect, frame: [number, number], scale: number): void {
    const gl = this.gl;
    const p = this.use('sampleEffect', SAMPLE_KIND[fx.kind]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, fx.kind === 'color-curves' ? this.curveLut(curveTables(fx.params)) : null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform1i(p.u.u_lut, 1);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    const [w, h] = frame;
    if (fx.kind === 'mirror') {
      const [nx, ny] = mirrorNormal(fx.params.angle);
      const b = fx.params.background;
      gl.uniform4f(p.u.u_a, fx.params.center[0] * w, fx.params.center[1] * h, nx, ny);
      gl.uniform4f(p.u.u_b, b[0], b[1], b[2], b[3]);
    } else if (fx.kind === 'spherize') {
      const [rx, ry] = spherizeRadii(w, h, fx.params);
      gl.uniform4f(p.u.u_a, fx.params.center[0] * w, fx.params.center[1] * h, rx, ry);
      gl.uniform4f(p.u.u_b, fx.params.amount, 0, 0, 0);
    } else if (fx.kind === 'convolution') {
      const k = convolutionWeights(fx.params);
      gl.uniform4f(p.u.u_a, k.offset, 0, 0, 0);
      gl.uniform1fv(p.u.u_k, k.w);
    } else if (fx.kind === 'bump-map') {
      const v = fx.params;
      gl.uniform4f(p.u.u_a, v.source[0], v.source[1], v.source[2], v.light === 'directional' ? 0 : v.light === 'spotlight' ? 1 : 2);
      gl.uniform4f(p.u.u_b, v.destination[0], v.destination[1], v.focus, v.shininess);
      gl.uniform4f(p.u.u_c, v.intensity, v.ambience, v.height, ({ red: 0, green: 1, blue: 2, alpha: 3 } as Record<string, number>)[v.channel] ?? 1);
      gl.uniform4f(p.u.u_d, v.whiteIsHigh ? 1 : 0, 0, 0, 0);
    } else if (fx.kind === 'deform') {
      const v = fx.params;
      gl.uniform4f(p.u.u_b, v.background[0], v.background[1], v.background[2], v.background[3]);
      gl.uniform4f(p.u.u_c, v.curveLeft, v.curveRight, v.curveTop, v.curveBottom);
      gl.uniform1fv(p.u.u_k, [v.amount, v.centerImage ? 1 : 0, v.squeezeLeft, v.squeezeRight, v.squeezeTop, v.squeezeBottom, v.shearHorizontal, v.shearVertical, 0]);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** One FX24 pass (0.2.4's effects): `kind` overrides the effect's own pass number; `aux` is a second picture. */
  private drawFx24Pass(dest: Target, src: Target, u: ReturnType<typeof pack>, kind: number, frame: [number, number], scale: number, aux: Target | null = null): void {
    const gl = this.gl;
    const p = this.use('fx24', kind);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, aux?.tex ?? null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform1i(p.u.u_aux, 1);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    gl.uniform1f(p.u.u_time, u.time);
    gl.uniform1fv(p.u.u_p, u.p);
    gl.uniform4fv(p.u.u_c, u.c);
    gl.uniform4fv(p.u.u_el, u.el);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** 0.2.4's effects: one pass, or for Glow and Unsharp Mask the shared blur and a combining pass. */
  private drawFx24(dest: Target, src: Target, fx: Effect, frame: [number, number], scale: number): void {
    const kind = fx.kind as Parameters<typeof pack>[0];
    if (kind !== 'glow' && kind !== 'unsharp-mask') {
      this.drawFx24Pass(dest, src, pack(kind, fx.params as Params, frame[0], frame[1]), pack(kind, {}, 1, 1).kind, frame, scale);
      return;
    }
    // Blur sizes are in render pixels (the preview's lower resolution scales them).
    const u = pack(kind, fx.params as Params, frame[0] * scale, frame[1] * scale);
    let base = src;
    let extracted: Target | null = null;
    if (kind === 'glow') {
      extracted = this.borrow();
      this.drawFx24Pass(extracted, src, u, 100, frame, scale);
      base = extracted;
    }
    const blurred = this.borrow();
    this.blur2(blurred, base, u.p[1], u.p[1], true);
    this.drawFx24Pass(dest, src, u, kind === 'glow' ? 102 : 101, frame, scale, blurred);
    this.giveBack(blurred);
    if (extracted) this.giveBack(extracted);
  }

  /** One FX25 pass (0.2.5's effects); `aux` is a second picture. */
  private drawFx25Pass(dest: Target, src: Target, u: Packed025, kind: number, frame: [number, number], scale: number, aux: Target | null = null): void {
    const gl = this.gl;
    const p = this.use('fx25', kind);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, aux?.tex ?? null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform1i(p.u.u_aux, 1);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    gl.uniform1f(p.u.u_time, u.time);
    gl.uniform1fv(p.u.u_p, u.p);
    gl.uniform4fv(p.u.u_c, u.c);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** Both passes of the shared blur (σ in render pixels), edges held, in the current viewport's size. */
  private blurInto(dest: Target, src: Target, sx: number, sy: number): void {
    this.blur2(dest, src, sx, sy, true);
  }

  /** 0.2.5's effects (`effects025.ts`): one pass, or the passes their reference (`apply025`) makes. */
  private drawFx25(dest: Target, src: Target, fx: Effect, frame: [number, number], scale: number): void {
    const gl = this.gl;
    const kind = fx.kind as Parameters<typeof pack025>[0];
    const q = fx.params as Params;
    if (neutral025(kind, q)) { this.drawCopyOpaque(dest, src); return; }
    const u = pack025(kind, q, frame[0], frame[1]);
    if (kind === 'starburst-2') {
      const lights = this.borrow();
      this.drawFx25Pass(lights, src, u, 101, frame, scale);
      const sum = this.borrow();
      this.clear(sum, 0);
      for (const r of u.p[2] > 0 ? starRays(q, frame[0], frame[1]) : []) {
        const reach = r.reach * scale;
        let cur = lights;
        for (const step of streakPasses(reach)) {
          const next = this.borrow();
          const pass: Packed025 = { ...u, p: u.p.slice() };
          pass.p.splice(0, 5, r.dx, r.dy, step, streakDecay(reach), streakSum(reach, step));
          this.drawFx25Pass(next, cur, pass, 102, frame, scale);
          if (cur !== lights) this.giveBack(cur);
          cur = next;
        }
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE);
        this.drawCopy(sum, cur, streakGain(reach, r.weight, u.p[1]));
        gl.disable(gl.BLEND);
        if (cur !== lights) this.giveBack(cur);
      }
      this.drawFx25Pass(dest, src, u, 103, frame, scale, sum);
      this.giveBack(sum);
      this.giveBack(lights);
      return;
    }
    if (kind === 'soft-contrast-2') {
      const p = u.p;
      const glow = p[5] > 0;
      const vignette = p[7] > 0.5 && p[8] > 0;
      let cur = glow || vignette ? this.borrow() : dest;
      this.drawFx25Pass(cur, src, u, u.kind, frame, scale);
      if (glow) {
        const aux = this.borrow();
        this.blurInto(aux, cur, p[6] * scale, p[6] * scale);
        const next = vignette ? this.borrow() : dest;
        this.drawFx25Pass(next, cur, u, 104, frame, scale, aux);
        this.giveBack(aux);
        this.giveBack(cur);
        cur = next;
      }
      if (vignette) {
        let aux: Target | null = null;
        if (p[7] < 1.5) { aux = this.borrow(); this.blurInto(aux, cur, p[16] * scale, p[17] * scale); }
        this.drawFx25Pass(dest, cur, u, 105, frame, scale, aux);
        if (aux) this.giveBack(aux);
        this.giveBack(cur);
      }
      return;
    }
    let aux: Target | null = null;
    if (kind === 'newsprint') { aux = this.borrow(); this.blurInto(aux, src, u.p[3] * scale, u.p[3] * scale); }
    else if (kind === 'chroma-blur') { aux = this.borrow(); this.blurInto(aux, src, u.p[0] * scale, u.p[1] * scale); }
    else if (kind === 'chroma-keyer' && u.p[7] > 0) {
      const mask = this.borrow();
      this.drawFx25Pass(mask, src, u, 100, frame, scale);
      aux = this.borrow();
      this.blurInto(aux, mask, u.p[7] * scale, u.p[7] * scale);
      this.giveBack(mask);
    }
    this.drawFx25Pass(dest, src, u, u.kind, frame, scale, aux);
    if (aux) this.giveBack(aux);
  }

  /** The layer whose effects are being drawn: Flicker Control finds its neighbouring frames there. */
  private layerNow: LayerInput | null = null;
  /** Tables on the GPU by the array they came from, the latest last. */
  private tables = new Map<Float32Array, WebGLTexture>();
  private letters: WebGLTexture | null = null;

  private program26(run: string): Program {
    return this.programs.use(`fx26 ${run}`, { fs: run === 'mesh' ? MESH_FRAGMENT : shader026(run), vs: run === 'mesh' ? MESH_VERTEX : VERTEX, uniforms: ['u_in0', 'u_in1', 'u_in2', 'u_in3', 'u_in4', 'u_in5', 'u_in6', 'u_in7', 'u_in8', 'u_table', 'u_scale', 'u_frame', 'u_p'] });
  }

  /** A table of four-number rows as a texture 1024 wide. The sixteen latest stay. */
  private tableTexture(t: Float32Array): WebGLTexture {
    const gl = this.gl;
    let tex = this.tables.get(t);
    if (tex) { this.tables.delete(t); this.tables.set(t, tex); return tex; }
    const n = t.length / 4;
    const rows = Math.ceil(n / 1024);
    const data = rows * 1024 === n ? t : new Float32Array(rows * 4096);
    if (data !== t) data.set(t);
    tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 1024, rows);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 1024, rows, gl.RGBA, gl.FLOAT, data);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    this.tables.set(t, tex);
    if (this.tables.size > 16) { const [old, oldTex] = this.tables.entries().next().value!; gl.deleteTexture(oldTex); this.tables.delete(old); }
    return tex;
  }

  /** One pass of a 0.2.6 effect. */
  private drawPass26(dest: Target, inputs: readonly WebGLTexture[], pass: Pass026, frame: [number, number], scale: number, run = pass.run, numbers = pass.p): void {
    const gl = this.gl;
    const p = this.program26(run);
    const triangles = run === 'mesh' ? Float32Array.from(meshTriangles(pass).flat(2)) : null;
    const table = triangles ?? pass.table;
    const tableTex = table ? this.tableTexture(table) : null;
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    if (triangles) { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); }
    gl.useProgram(p.prog);
    // Every sampler gets a unit of its own; those a pass does not read show its first picture.
    for (let i = 0; i < 9; i++) {
      const at = p.u[`u_in${i}`];
      if (at === null && i >= inputs.length) continue;
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, inputs[i] ?? inputs[0]);
      gl.uniform1i(at, i);
    }
    gl.activeTexture(gl.TEXTURE0 + 9);
    gl.bindTexture(gl.TEXTURE_2D, tableTex);
    gl.uniform1i(p.u.u_table, 9);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    if (numbers?.length) gl.uniform1fv(p.u.u_p, numbers);
    gl.drawArrays(gl.TRIANGLES, 0, triangles ? triangles.length / 4 : 3);
    for (let i = 9; i >= 0; i--) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
    if (triangles) { gl.deleteTexture(tableTex); this.tables.delete(triangles); }
  }

  /** 0.2.6's effects (`effects026.ts`): the passes of their plan, each result given back after its last reader. */
  private drawFx26(dest: Target, src: Target, fx: Effect, frame: [number, number], scale: number): void {
    const q = fx.params as Params;
    const around = fx.kind === 'flicker-control' ? this.neighbours(fx.id, frame, scale) : [];
    const plan = plan026(fx.kind as Parameters<typeof plan026>[0], fx.kind === 'flicker-control' && around.length < ((q.weights as number[] | undefined)?.length ?? 1) - 1 ? { ...q, weights: [] } : q, frame[0], frame[1]);
    if (!plan.length) { this.drawCopyOpaque(dest, src); for (const t of around) this.giveBack(t); return; }
    const results: (Target | null)[] = [src];
    const last = plan.map((_, i) => Math.max(i + 1, ...plan.map((p, j) => (p.from.includes(i + 1) ? j + 1 : 0))));
    plan.forEach((pass, i) => {
      const out = i === plan.length - 1 ? dest : this.borrow();
      const inputs = pass.from.map((k) => (k < 0 ? around[-k - 1] : results[k]!).tex);
      if (pass.run === 'blur') this.blur2(out, results[pass.from[0]]!, pass.p![0] * scale, pass.p![1] * scale, pass.p![2] > 0);
      else if (pass.run === 'coverage') this.drawCoverage(out, pass, frame, scale);
      else if (pass.run === 'text') this.drawLetters(out, inputs[0], pass, frame, scale);
      else this.drawPass26(out, inputs, pass, frame, scale);
      results.push(out);
      for (let k = 1; k <= i + 1; k++) { const t = results[k]; if (t && t !== dest && last[k - 1] <= i + 1) { this.giveBack(t); results[k] = null; } }
    });
    for (const t of around) this.giveBack(t);
  }

  /** Bézier Masking's masks drawn on the CPU (as Pan/Crop's are) and kept while they do not change. */
  private drawCoverage(dest: Target, pass: Pass026, frame: [number, number], scale: number): void {
    const key = `fxmask:${maskSignature(pass.mask!)}@${frame.join('x')}`;
    const layer = { key, version: 'static', source: () => null } as unknown as LayerInput;
    const tex = this.maskTexture({ ...layer, srcSize: frame, placement: { scale: [1, 1] } as unknown as Placement }, { key, state: pass.mask! }, scale);
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    const p = this.program26('spread');
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.uniform1i(p.u.u_in0, 0);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** Timecode: the letters drawn by the browser, laid over the picture. */
  private drawLetters(dest: Target, src: WebGLTexture, pass: Pass026, frame: [number, number], scale: number): void {
    const gl = this.gl;
    const t = rasterizeTimecode(pass.text ?? '', pass.p!, Math.round(frame[0] * scale), Math.round(frame[1] * scale));
    if (t) {
      this.letters ??= gl.createTexture()!;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.letters);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, t.canvas);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    }
    this.drawPass26(dest, t ? [src, this.letters!] : [src, src], pass, frame, scale, 'overlay', t ? [t.x, t.y, t.canvas.width, t.canvas.height] : [0, 0, 0, 0]);
  }

  /** Flicker Control's neighbouring frames, each drawn as the effect's input was then. The caller gives them back. */
  private neighbours(id: string, frame: [number, number], scale: number): Target[] {
    const mine = this.layerNow;
    const around = mine?.around?.[id];
    if (!around) return [];
    const gl = this.gl;
    const vp = Int32Array.from(gl.getParameter(gl.VIEWPORT) as Int32Array);
    const out: Target[] = [];
    for (const layer of around.layers) {
      this.layerNow = layer;
      let tex = this.texture(layer, scale);
      if (!tex) break;
      let placed = layer;
      const pre = layer.pre.filter((e) => !e.bypass);
      const own = around.at === 'pre';
      const [size, level]: [[number, number], number] = own ? [layer.srcSize, frame[0] === layer.srcSize[0] ? scale : 1] : [frame, scale];
      if (!own && pre.length) {
        const r = this.processSource(tex, layer, pre, scale, null);
        tex = r.tex;
        placed = { ...layer, orientation: 0, studio: false, srcSize: r.size };
      }
      gl.viewport(vp[0], vp[1], vp[2], vp[3]);
      let a = this.borrow();
      let b = this.borrow();
      gl.disable(gl.BLEND);
      this.clear(a, 0);
      const [sw, sh] = layer.srcSize;
      this.drawPlace(a, tex, own ? { ...layer, placement: { m: [1, 0, 0, 1, 0, 0], clip: [0, 0, sw, sh], limits: [0, 0, sw, sh], scale: [1, 1] } } : this.area ? { ...placed, placement: shifted(placed.placement, this.area[0] / scale, this.area[1] / scale) } : placed, level, 1);
      for (const fx of own ? pre : layer.effects.filter((e) => !e.bypass)) { this.drawEffect(b, a, fx, size, level); [a, b] = [b, a]; }
      this.giveBack(b);
      out.push(a);
    }
    this.layerNow = mine;
    gl.viewport(vp[0], vp[1], vp[2], vp[3]);
    return out;
  }

  /** One effect, or its picture unchanged where this device's driver has no program for it. */
  private drawEffect(dest: Target, src: Target, fx: Effect, frame: [number, number], scale: number): void {
    this.attempt(fx.kind, () => this.drawEffectNow(dest, src, fx, frame, scale), () => this.drawCopyOpaque(dest, src));
  }

  private drawEffectNow(dest: Target, src: Target, fx: Effect, frame: [number, number], scale: number): void {
    if (isKind024(fx.kind)) { this.drawFx24(dest, src, fx, frame, scale); return; }
    if (isKind025(fx.kind)) { this.drawFx25(dest, src, fx, frame, scale); return; }
    if (isKind026(fx.kind)) { this.drawFx26(dest, src, fx, frame, scale); return; }
    if (fx.kind === 'gaussian-blur' || fx.kind === 'linear-blur') { this.drawBlurEffect(dest, src, fx, frame, scale); return; }
    if (fx.kind !== 'hsl' && fx.kind !== 'invert' && fx.kind !== 'vignette') { this.drawSampleEffect(dest, src, fx, frame, scale); return; }
    const gl = this.gl;
    const p = this.use('effect', EFFECT_KIND[fx.kind]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    if (fx.kind === 'hsl') {
      gl.uniform4f(p.u.u_a, fx.params.hue, fx.params.saturation, fx.params.lightness, 0);
    } else if (fx.kind === 'invert') {
      gl.uniform4f(p.u.u_a, fx.params.amount, 0, 0, 0);
    } else {
      const v = fx.params;
      gl.uniform4f(p.u.u_a, v.outer, v.inner, v.aspect, v.feather);
      gl.uniform4f(p.u.u_b, v.center[0], v.center[1], (v.rotation * Math.PI) / 180, v.invert ? 1 : 0);
      gl.uniform4f(p.u.u_color, v.color[0], v.color[1], v.color[2], v.color[3]);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** One transition step, or a plain dissolve where this device's driver has no program for it. */
  private drawStep(dest: Target, a: Target, b: Target, aAlpha: number, bAlpha: number, aOver: boolean, step: TransitionStep, frame: [number, number], scale: number): void {
    this.attempt(`transition:${step.spec.kind}`, () => this.drawTransition(dest, a, b, aAlpha, bAlpha, aOver, step, frame, scale), () => {
      const gl = this.gl;
      this.clear(dest, 0);
      gl.enable(gl.BLEND);
      if (aOver) { gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); this.drawCopy(dest, b, bAlpha); this.drawCopy(dest, a, aAlpha * (1 - step.p)); }
      else { gl.blendFunc(gl.ONE, gl.ONE); this.drawCopy(dest, a, aAlpha * (1 - step.p)); this.drawCopy(dest, b, bAlpha * step.p); }
      gl.disable(gl.BLEND);
    });
  }

  /** dest = transition(A, B): A = a (or a over b with `aOver`), B = b, each scaled by its alpha. */
  private drawTransition(dest: Target, a: Target, b: Target, aAlpha: number, bAlpha: number, aOver: boolean, step: TransitionStep, frame: [number, number], scale: number): void {
    if (isKind027(step.spec.kind)) { this.drawTransition027(dest, a, b, aAlpha, bAlpha, aOver, step, frame, scale); return; }
    const gl = this.gl;
    const u = transitionUniforms(step.spec, frame[0], frame[1]);
    const p = this.use('transition', u.kind);
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, a.tex);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, b.tex);
    gl.uniform1i(p.u.u_a, 0);
    gl.uniform1i(p.u.u_b, 1);
    gl.uniform1f(p.u.u_aAlpha, aAlpha);
    gl.uniform1f(p.u.u_bAlpha, bAlpha);
    gl.uniform1i(p.u.u_aOver, aOver ? 1 : 0);
    gl.uniform1f(p.u.u_p, step.p);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform4fv(p.u.u_q0, u.q0);
    gl.uniform4fv(p.u.u_q1, u.q1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** One of 0.2.7's transitions (`transitions027.ts`); the picture going in or out alone at its ends, as the others. */
  private drawTransition027(dest: Target, a: Target, b: Target, aAlpha: number, bAlpha: number, aOver: boolean, step: TransitionStep, frame: [number, number], scale: number): void {
    const gl = this.gl;
    if (step.p <= 0 || step.p >= 1) {
      const plain: TransitionStep = { ...step, spec: createTransition('linear-wipe') };
      this.drawStep(dest, a, b, aAlpha, bAlpha, aOver, plain, frame, scale);
      return;
    }
    const plan = plan027(step.spec.kind as Kind027, step.spec.params, step.p, frame[0], frame[1]);
    let [from, to] = [a, b];
    const [ax, ay, bx, by] = plan.blur;
    const borrowed: Target[] = [];
    // What is blurred is the picture going as it is seen: over what is below it, where it leaves.
    if ((ax > 0 || ay > 0) && aOver) {
      const whole = this.borrow();
      gl.disable(gl.BLEND);
      this.drawCopy(whole, b, bAlpha);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.drawCopy(whole, a, aAlpha);
      gl.disable(gl.BLEND);
      borrowed.push(whole);
      from = whole;
      [aAlpha, aOver] = [1, false];
    }
    if (ax > 0 || ay > 0) { const t = this.borrow(); this.blur2(t, from, ax * scale, ay * scale, true); borrowed.push(t); from = t; }
    if (bx > 0 || by > 0) { const t = this.borrow(); this.blur2(t, to, bx * scale, by * scale, true); borrowed.push(t); to = t; }
    const p = this.use('transition027', plan.run);
    // Cards change every frame: their texture is this transition's own, not one of the kept tables.
    const table = plan.table ? (plan.run === RUN.cards ? this.cardTexture(plan.table) : this.tableTexture(plan.table)) : null;
    gl.disable(gl.BLEND);
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    for (const [i, tex] of [from.tex, to.tex, table ?? from.tex].entries()) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, tex); }
    gl.uniform1i(p.u.u_a, 0);
    gl.uniform1i(p.u.u_b, 1);
    gl.uniform1i(p.u.u_table, 2);
    gl.uniform1f(p.u.u_aAlpha, aAlpha);
    gl.uniform1f(p.u.u_bAlpha, bAlpha);
    gl.uniform1i(p.u.u_aOver, aOver ? 1 : 0);
    gl.uniform1i(p.u.u_n, plan.n);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform1fv(p.u.u_p, plan.p);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    for (const i of [2, 1, 0]) { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, null); }
    for (const t of borrowed) this.giveBack(t);
  }

  private cardsTex: WebGLTexture | null = null;
  /** A frame's cards (at most 258 of seven rows: two lines of 1024). */
  private cardTexture(t: Float32Array): WebGLTexture {
    const gl = this.gl;
    gl.activeTexture(gl.TEXTURE2);
    if (!this.cardsTex) {
      this.cardsTex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, this.cardsTex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, 1024, 2);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    }
    const n = t.length / 4;
    gl.bindTexture(gl.TEXTURE_2D, this.cardsTex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, Math.min(1024, n), 1, gl.RGBA, gl.FLOAT, t);
    if (n > 1024) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 1, n - 1024, 1, gl.RGBA, gl.FLOAT, t, 4096);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    return this.cardsTex;
  }

  private drawCopy(dest: Target, src: Target, alpha: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    const p = this.use('copy');
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform1f(p.u.u_alpha, alpha);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    const gl = this.gl;
    for (const t of this.textures.values()) this.deleteEntry(t);
    for (const t of this.tables.values()) gl.deleteTexture(t);
    if (this.cardsTex) gl.deleteTexture(this.cardsTex);
    this.tables.clear();
    for (const t of this.targets) this.deleteTarget(t);
    for (const t of [...this.pool, ...this.inUse]) this.deleteTarget(t);
    for (const pair of this.sourceTargets.values()) for (const t of pair) this.deleteTarget(t);
    for (const list of this.sized.values()) for (const t of list) this.deleteTarget(t);
    this.sized.clear();
    for (const t of this.heightTargets?.t ?? []) this.deleteTarget(t);
    this.textures.clear();
    this.sourceTargets.clear();
    this.targets = [];
    this.pool = [];
    this.inUse.clear();
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
