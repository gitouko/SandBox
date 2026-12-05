/**
 * WebGL 2 compositor. Draws one frame from the timeline's layers:
 *
 *   source → Pan/Crop placement → event effects (chain order) → event opacity
 *   → within the track: 'over' or crossfade 'dissolve' → track opacity
 *   → over the tracks below → over black.
 *
 * Preview and export use this same code; only the render scale differs.
 * Intermediate layers are RGBA16F when the GPU can render to it, else RGBA8.
 */

import type { Effect } from '../core/effects.ts';
import type { Placement } from '../core/pancrop.ts';
import { COPY, EFFECT, PLACE, PRESENT, VERTEX } from './shaders.ts';

export type Upload = TexImageSource | VideoFrame;

export interface LayerInput {
  /** Texture cache key: the image asset, the text style or the decode lane. */
  key: string;
  /** Changes when the pixels change; the source is uploaded only then. */
  version: string;
  /** Called only when the cached texture is missing or outdated. */
  source: () => Upload | null;
  srcSize: [number, number];
  orientation: 0 | 90 | 180 | 270;
  placement: Placement;
  effects: readonly Effect[];
  opacity: number;
  mode: 'over' | 'dissolve';
  weight: number;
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
  version: string;
  lastUsed: number;
}

const MAX_CACHED_TEXTURES = 48;

export class Compositor {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  private gl: WebGL2RenderingContext;
  private place!: Program;
  private effect!: Program;
  private copy!: Program;
  private present!: Program;
  private vao!: WebGLVertexArrayObject;
  private targets: Target[] = [];
  private targetSize: [number, number] = [0, 0];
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

  private ensureTargets(w: number, h: number): void {
    if (this.targetSize[0] === w && this.targetSize[1] === h && this.targets.length) return;
    const gl = this.gl;
    for (const t of this.targets) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    this.targets = [];
    for (let i = 0; i < 4; i++) {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texStorage2D(gl.TEXTURE_2D, 1, this.floatTargets ? gl.RGBA16F : gl.RGBA8, w, h);
      this.setSampling(gl.LINEAR);
      const fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.targets.push({ tex, fb });
    }
    this.targetSize = [w, h];
  }

  private setSampling(filter: number): void {
    const gl = this.gl;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  private texture(layer: LayerInput): WebGLTexture | null {
    const gl = this.gl;
    let t = this.textures.get(layer.key);
    if (t && t.version === layer.version) {
      t.lastUsed = this.frameCounter;
      return t.tex;
    }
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

  private evictTextures(): void {
    if (this.textures.size <= MAX_CACHED_TEXTURES) return;
    const sorted = [...this.textures.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    for (const [key, t] of sorted.slice(0, this.textures.size - MAX_CACHED_TEXTURES)) {
      this.gl.deleteTexture(t.tex);
      this.textures.delete(key);
    }
  }

  /** Forgets a cached texture, e.g. when a decode lane closes. */
  dropTexture(key: string): void {
    const t = this.textures.get(key);
    if (t) { this.gl.deleteTexture(t.tex); this.textures.delete(key); }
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
    const [master, trackT, evA, evB] = this.targets;
    gl.bindVertexArray(this.vao);
    gl.viewport(0, 0, w, h);
    this.clear(master);

    for (const track of tracks) {
      const direct = track.opacity >= 1 && track.layers.every((l) => l.mode === 'over');
      const dest = direct ? master : trackT;
      if (!direct) this.clear(trackT);
      for (const layer of track.layers) {
        const tex = this.texture(layer);
        if (!tex) continue;
        const active = layer.effects.filter((e) => !e.bypass);
        const alpha = layer.opacity;
        if (!active.length) {
          this.blend(layer);
          this.drawPlace(dest, tex, layer, scale, alpha);
        } else {
          gl.disable(gl.BLEND);
          this.clear(evA);
          this.drawPlace(evA, tex, layer, scale, 1);
          let src = evA;
          let dst = evB;
          for (const fx of active) {
            this.drawEffect(dst, src, fx, frame, scale);
            [src, dst] = [dst, src];
          }
          this.blend(layer);
          this.drawCopy(dest, src, alpha);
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
      gl.uniform4f(p.u.u_b, v.cx, v.cy, (v.rotation * Math.PI) / 180, v.invert ? 1 : 0);
      gl.uniform4f(p.u.u_color, v.color[0], v.color[1], v.color[2], v.color[3]);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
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
    for (const t of this.textures.values()) gl.deleteTexture(t.tex);
    for (const t of this.targets) { gl.deleteTexture(t.tex); gl.deleteFramebuffer(t.fb); }
    this.textures.clear();
    this.targets = [];
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}
