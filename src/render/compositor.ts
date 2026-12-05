/**
 * WebGL 2 compositor. Draws one frame from the timeline's layers:
 *
 *   source (decoded, uploaded or generated) → effects before Pan/Crop (in
 *   source pixels) → Pan/Crop placement → effects after it (in frame pixels)
 *   → event opacity → within the track: 'over', a dissolving fade-in, or
 *   transitions against the picture below → track opacity → over the tracks
 *   below → over black.
 *
 * Preview and export use this same code; only the render scale differs.
 * Intermediate layers are RGBA16F when the GPU can render to it, else RGBA8.
 * Events with no effects before Pan/Crop take the direct path (one placement
 * pass), unchanged from 0.1.2.
 */

import type { Effect } from '../core/effects.ts';
import type { Placement } from '../core/pancrop.ts';
import type { TransitionStep } from '../core/timeline.ts';
import { DIRECTION_INDEX, SHAPE_INDEX, directionVector, type TransitionSpec } from '../core/transitions.ts';
import { COPY, EFFECT, GENERATE, PLACE, PRESENT, TRANSITION, VERTEX } from './shaders.ts';

export type Upload = TexImageSource | VideoFrame;

/** A built-in generator drawn by the GPU (not text): `generators.ts` parameters as uniforms. */
export interface Generated {
  kind: 0 | 1 | 2 | 3;
  c1: [number, number, number, number];
  c2: [number, number, number, number];
  a: [number, number, number, number];
  b: [number, number, number, number];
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
  placement: Placement;
  /** Effects before Pan/Crop, on the source picture. */
  pre: readonly Effect[];
  /** Effects after Pan/Crop, on the placed frame. */
  effects: readonly Effect[];
  opacity: number;
  mode: 'over' | 'dissolve' | 'transition';
  weight: number;
  steps?: readonly TransitionStep[];
}

export interface TrackInput {
  opacity: number;
  layers: LayerInput[];
}

interface Program {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

interface Target {
  tex: WebGLTexture;
  fb: WebGLFramebuffer;
}

interface CachedTexture {
  tex: WebGLTexture;
  /** Generated textures are render targets. */
  fb?: WebGLFramebuffer;
  size?: [number, number];
  version: string;
  lastUsed: number;
}

const MAX_CACHED_TEXTURES = 48;
/** Source-sized processing targets kept for effects before Pan/Crop (by size). */
const MAX_SOURCE_TARGETS = 2;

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

export class Compositor {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  private place!: Program;
  private effect!: Program;
  private copy!: Program;
  private present!: Program;
  private generator!: Program;
  private transition!: Program;
  private vao!: WebGLVertexArrayObject;
  private targets: Target[] = [];
  private targetSize: [number, number] = [0, 0];
  /** Pairs of source-sized targets for effects before Pan/Crop, by size, least recently used first. */
  private sourceTargets = new Map<string, Target[]>();
  private textures = new Map<string, CachedTexture>();
  private floatTargets = false;
  private frameCounter = 0;
  lost = false;
  onLost: (() => void) | null = null;
  onRestored: (() => void) | null = null;

  constructor(canvas: HTMLCanvasElement | OffscreenCanvas) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: true }) as WebGL2RenderingContext | null;
    if (!gl) throw new Error('WebGL 2 is not available in this browser.');
    this.gl = gl;
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.lost = true;
      this.onLost?.();
    });
    canvas.addEventListener('webglcontextrestored', () => {
      this.textures.clear();
      this.sourceTargets.clear();
      this.targets = [];
      this.targetSize = [0, 0];
      this.init();
      this.lost = false;
      this.onRestored?.();
    });
    this.init();
  }

  private init(): void {
    const gl = this.gl;
    this.floatTargets = !!gl.getExtension('EXT_color_buffer_float');
    this.place = this.program(PLACE, ['u_tex', 'u_scale', 'u_m', 'u_mo', 'u_clip', 'u_limits', 'u_src', 'u_orient', 'u_srcPerPx', 'u_alpha']);
    this.effect = this.program(EFFECT, ['u_tex', 'u_scale', 'u_frame', 'u_kind', 'u_a', 'u_b', 'u_color']);
    this.copy = this.program(COPY, ['u_tex', 'u_alpha']);
    this.present = this.program(PRESENT, ['u_tex', 'u_size']);
    this.generator = this.program(GENERATE, ['u_kind', 'u_frame', 'u_scale', 'u_c1', 'u_c2', 'u_a', 'u_b']);
    this.transition = this.program(TRANSITION, ['u_a', 'u_b', 'u_aAlpha', 'u_bAlpha', 'u_aOver', 'u_kind', 'u_p', 'u_frame', 'u_scale', 'u_q0', 'u_q1']);
    this.vao = gl.createVertexArray()!;
  }

  private program(fs: string, uniforms: string[]): Program {
    const gl = this.gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Shader compile failed: ${gl.getShaderInfoLog(s)}`);
      return s;
    };
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Shader link failed: ${gl.getProgramInfoLog(prog)}`);
    const u: Program['u'] = {};
    for (const name of uniforms) u[name] = gl.getUniformLocation(prog, name);
    return { prog, u };
  }

  get usesFloatTargets(): boolean {
    return this.floatTargets;
  }

  private makeTarget(w: number, h: number, float = this.floatTargets): Target {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, 1, float ? gl.RGBA16F : gl.RGBA8, w, h);
    this.setSampling(gl.LINEAR);
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    return { tex, fb };
  }

  private deleteTarget(t: Target): void {
    this.gl.deleteTexture(t.tex);
    this.gl.deleteFramebuffer(t.fb);
  }

  private ensureTargets(w: number, h: number): void {
    if (this.targetSize[0] === w && this.targetSize[1] === h && this.targets.length) return;
    for (const t of this.targets) this.deleteTarget(t);
    this.targets = [];
    // master, track, two layer targets, and a second track target for transitions.
    for (let i = 0; i < 5; i++) this.targets.push(this.makeTarget(w, h));
    this.targetSize = [w, h];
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

  private texture(layer: LayerInput, frame: [number, number], scale: number): WebGLTexture | null {
    const gl = this.gl;
    let t = this.textures.get(layer.key);
    if (t && t.version === layer.version) {
      t.lastUsed = this.frameCounter;
      return t.tex;
    }
    if (layer.generate) return this.generate(layer, t, frame, scale);
    const src = layer.source();
    if (!src) return t?.tex ?? null;
    if (!t) {
      t = { tex: gl.createTexture()!, version: '', lastUsed: 0 };
      this.textures.set(layer.key, t);
      this.evictTextures();
    }
    gl.bindTexture(gl.TEXTURE_2D, t.tex);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src as TexImageSource);
    this.setSampling(gl.LINEAR);
    t.version = layer.version;
    t.lastUsed = this.frameCounter;
    return t.tex;
  }

  /**
   * Draws a generator into its cached texture at the frame's size times the
   * render scale (the texture's resolution does not change the geometry:
   * placement samples it in frame units).
   */
  private generate(layer: LayerInput, cached: CachedTexture | undefined, frame: [number, number], scale: number): WebGLTexture {
    const gl = this.gl;
    const w = Math.max(1, Math.round(frame[0] * scale));
    const h = Math.max(1, Math.round(frame[1] * scale));
    const version = `${layer.version}@${w}x${h}`;
    if (cached?.version === version) { cached.lastUsed = this.frameCounter; return cached.tex; }
    let t = cached;
    if (!t || t.size?.[0] !== w || t.size?.[1] !== h) {
      if (t) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb!); }
      const target = this.makeTarget(w, h, false);
      t = { tex: target.tex, fb: target.fb, size: [w, h], version: '', lastUsed: 0 };
      this.textures.set(layer.key, t);
      this.evictTextures();
    }
    const g = layer.generate!;
    const p = this.generator;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb!);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    gl.useProgram(p.prog);
    gl.uniform1i(p.u.u_kind, g.kind);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    gl.uniform2f(p.u.u_scale, w / frame[0], h / frame[1]);
    gl.uniform4fv(p.u.u_c1, g.c1);
    gl.uniform4fv(p.u.u_c2, g.c2);
    gl.uniform4fv(p.u.u_a, g.a);
    gl.uniform4fv(p.u.u_b, g.b);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    t.version = version;
    t.lastUsed = this.frameCounter;
    return t.tex;
  }

  private evictTextures(): void {
    if (this.textures.size <= MAX_CACHED_TEXTURES) return;
    const sorted = [...this.textures.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key, t] of sorted.slice(0, this.textures.size - MAX_CACHED_TEXTURES)) {
      this.gl.deleteTexture(t.tex);
      if (t.fb) this.gl.deleteFramebuffer(t.fb);
      this.textures.delete(key);
    }
  }

  /** Forgets a cached texture, e.g. when a decode lane closes. */
  dropTexture(key: string): void {
    const t = this.textures.get(key);
    if (t) { this.gl.deleteTexture(t.tex); if (t.fb) this.gl.deleteFramebuffer(t.fb); this.textures.delete(key); }
  }

  /**
   * Renders the frame at `scale` render pixels per frame pixel and presents
   * it to the canvas (resized to the render size).
   */
  render(tracks: TrackInput[], frame: [number, number], scale: number): void {
    if (this.lost) return;
    const gl = this.gl;
    this.frameCounter++;
    const w = Math.max(1, Math.round(frame[0] * scale));
    const h = Math.max(1, Math.round(frame[1] * scale));
    this.ensureTargets(w, h);
    const [master, , evA, evB] = this.targets;
    let trackT = this.targets[1];
    let trackT2 = this.targets[4];
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, w, h);
    this.clear(master);

    for (const track of tracks) {
      const direct = track.opacity >= 1 && track.layers.every((l) => l.mode === 'over');
      const dest = () => (direct ? master : trackT);
      if (!direct) this.clear(trackT);
      for (const layer of track.layers) {
        let tex = this.texture(layer, frame, scale);
        if (layer.generate) gl.viewport(0, 0, w, h);
        if (!tex) continue;
        let srcLayer = layer;
        const pre = layer.pre.filter((e) => !e.bypass);
        if (pre.length) {
          const processed = this.processSource(tex, layer, pre, scale);
          tex = processed.tex;
          // The processed picture is upright; its texture spans `size` source pixels.
          srcLayer = { ...layer, orientation: 0, srcSize: processed.size };
          gl.viewport(0, 0, w, h);
        }
        const active = layer.effects.filter((e) => !e.bypass);
        const alpha = layer.opacity;
        if (layer.mode === 'transition') {
          // The event's picture (opacity applied in the transition) into a layer target.
          gl.disable(gl.BLEND);
          this.clear(evA);
          this.drawPlace(evA, tex, srcLayer, scale, 1);
          let src = evA;
          let dst = evB;
          for (const fx of active) {
            this.drawEffect(dst, src, fx, frame, scale);
            [src, dst] = [dst, src];
          }
          const steps = layer.steps ?? [];
          const entrance = steps.find((s) => !s.exit);
          const exit = steps.find((s) => s.exit);
          if (entrance && exit) {
            this.drawTransition(dst, trackT, src, 1, alpha, false, entrance, frame, scale);
            this.drawTransition(trackT2, dst, trackT, 1, 1, false, exit, frame, scale);
          } else if (entrance) {
            this.drawTransition(trackT2, trackT, src, 1, alpha, false, entrance, frame, scale);
          } else if (exit) {
            this.drawTransition(trackT2, src, trackT, alpha, 1, true, exit, frame, scale);
          }
          if (entrance || exit) [trackT, trackT2] = [trackT2, trackT];
          continue;
        }
        if (!active.length) {
          this.blend(layer);
          this.drawPlace(dest(), tex, srcLayer, scale, alpha);
        } else {
          gl.disable(gl.BLEND);
          this.clear(evA);
          this.drawPlace(evA, tex, srcLayer, scale, 1);
          let src = evA;
          let dst = evB;
          for (const fx of active) {
            this.drawEffect(dst, src, fx, frame, scale);
            [src, dst] = [dst, src];
          }
          this.blend(layer);
          this.drawCopy(dest(), src, alpha);
        }
      }
      if (!direct) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        this.drawCopy(master, trackT, track.opacity);
      }
    }
    gl.disable(gl.BLEND);

    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.present.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, master.tex);
    gl.uniform1i(this.present.u.u_tex, 0);
    gl.uniform2f(this.present.u.u_size, w, h);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /**
   * Effects before Pan/Crop: the source is drawn upright into a source-sized
   * target (at `sourceLevel`), processed there in source pixels, and the
   * result replaces the source for placement. Leaves the viewport changed.
   */
  private processSource(tex: WebGLTexture, layer: LayerInput, pre: readonly Effect[], scale: number): { tex: WebGLTexture; size: [number, number] } {
    const gl = this.gl;
    const [sw, sh] = layer.srcSize;
    const level = sourceLevel(layer.placement.scale, scale);
    const w = Math.max(1, Math.ceil(sw * level));
    const h = Math.max(1, Math.ceil(sh * level));
    const [a, b] = this.sourcePair(w, h);
    gl.viewport(0, 0, w, h);
    gl.disable(gl.BLEND);
    this.clear(a);
    const identity: Placement = { m: [1, 0, 0, 1, 0, 0], clip: [0, 0, sw, sh], limits: [0, 0, sw, sh], scale: [1, 1] };
    this.drawPlace(a, tex, { ...layer, placement: identity }, level, 1);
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

  private clear(t: Target): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fb);
    gl.clearColor(0, 0, 0, 0);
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

  private drawPlace(dest: Target, tex: WebGLTexture, layer: LayerInput, scale: number, alpha: number): void {
    const gl = this.gl;
    const { m, clip, limits, scale: s } = layer.placement;
    const p = this.place;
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
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private drawEffect(dest: Target, src: Target, fx: Effect, frame: [number, number], scale: number): void {
    const gl = this.gl;
    const p = this.effect;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(p.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(p.u.u_tex, 0);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    if (fx.kind === 'hsl') {
      gl.uniform1i(p.u.u_kind, 0);
      gl.uniform4f(p.u.u_a, fx.params.hue, fx.params.saturation, fx.params.lightness, 0);
    } else if (fx.kind === 'invert') {
      gl.uniform1i(p.u.u_kind, 1);
      gl.uniform4f(p.u.u_a, fx.params.amount, 0, 0, 0);
    } else {
      const v = fx.params;
      gl.uniform1i(p.u.u_kind, 2);
      gl.uniform4f(p.u.u_a, v.outer, v.inner, v.aspect, v.feather);
      gl.uniform4f(p.u.u_b, v.center[0], v.center[1], (v.rotation * Math.PI) / 180, v.invert ? 1 : 0);
      gl.uniform4f(p.u.u_color, v.color[0], v.color[1], v.color[2], v.color[3]);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  /** dest = transition(A, B): A = a (or a over b with `aOver`), B = b, each scaled by its alpha. */
  private drawTransition(dest: Target, a: Target, b: Target, aAlpha: number, bAlpha: number, aOver: boolean, step: TransitionStep, frame: [number, number], scale: number): void {
    const gl = this.gl;
    const p = this.transition;
    const u = transitionUniforms(step.spec, frame[0], frame[1]);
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
    gl.uniform1i(p.u.u_kind, u.kind);
    gl.uniform1f(p.u.u_p, step.p);
    gl.uniform2f(p.u.u_frame, frame[0], frame[1]);
    gl.uniform1f(p.u.u_scale, scale);
    gl.uniform4fv(p.u.u_q0, u.q0);
    gl.uniform4fv(p.u.u_q1, u.q1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.activeTexture(gl.TEXTURE0);
  }

  private drawCopy(dest: Target, src: Target, alpha: number): void {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, dest.fb);
    gl.useProgram(this.copy.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, src.tex);
    gl.uniform1i(this.copy.u.u_tex, 0);
    gl.uniform1f(this.copy.u.u_alpha, alpha);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(): void {
    const gl = this.gl;
    for (const t of this.textures.values()) { gl.deleteTexture(t.tex); if (t.fb) gl.deleteFramebuffer(t.fb); }
    for (const t of this.targets) this.deleteTarget(t);
    for (const pair of this.sourceTargets.values()) for (const t of pair) this.deleteTarget(t);
    this.textures.clear();
    this.sourceTargets.clear();
    this.targets = [];
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
