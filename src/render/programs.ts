/**
 * The compositor's shader programs (0.3.4): each is built when something first draws with it,
 * never at startup, and is named in every failure.
 *
 * Before 0.3.4 all seventeen were linked before the editor opened, the largest with the code of
 * twenty effects behind one number; where a phone's driver refused one of them ("Shader link
 * failed:" with nothing after it, from Chrome on Android), the editor did not open at all. Now
 * the shaders that choose by a number (`kind`) are built once per number with that number as a
 * constant, so the driver compiles only the code of the effect at hand, and one it still refuses
 * takes away that effect and nothing else.
 */

export interface Program {
  prog: WebGLProgram;
  u: Record<string, WebGLUniformLocation | null>;
}

export interface ProgramFailure {
  /** The shader and, where it has one, the number it was built for: `fx25 7`. */
  program: string;
  stage: 'context' | 'create' | 'vertex' | 'fragment' | 'link';
  /** The driver's own words; often empty on phones. */
  log: string;
  glError: number;
  attempts: number;
  /** Characters of the vertex and the fragment shader. */
  size: [number, number];
}

export const failureText = (f: ProgramFailure): string =>
  `${f.program}: ${f.stage === 'link' ? 'linking' : f.stage === 'context' ? 'getting a WebGL 2 context' : f.stage === 'create' ? 'creating it' : `compiling its ${f.stage} shader`} failed, ${f.log.trim() ? `"${f.log.trim().slice(0, 600)}"` : 'and the driver gave no reason'}`
  + ` (GL error 0x${f.glError.toString(16)}, ${f.attempts} attempt${f.attempts === 1 ? '' : 's'}, ${f.size[0]} + ${f.size[1]} characters)`;

export class ProgramError extends Error {
  readonly failure: ProgramFailure;
  constructor(failure: ProgramFailure) {
    super(`Shader ${failureText(failure)}`);
    this.name = 'ProgramError';
    this.failure = failure;
  }
}

export interface Shader {
  fs: string;
  vs?: string;
  uniforms: readonly string[];
  /** The whole-number uniform that chooses what the shader does: made a constant, one program per value. */
  kind?: string;
}

/** `fs` with its `uniform int <name>` as the constant `value` (and a variable that only copies it, constant too). */
export function specialize(fs: string, name: string, value: number): string {
  const declared = new RegExp(`uniform int ${name};[^\n]*`);
  if (!declared.test(fs) || !Number.isInteger(value)) throw new Error(`No shader variant of ${name} = ${value}.`);
  return fs.replace(declared, `const int ${name} = ${value};`).replace(new RegExp(`(^|[^\\w])int (\\w+) = ${name};`), `$1const int $2 = ${name};`);
}

/** Texture lookups at full precision: phones honour the language's default for them, which is `lowp`. */
const precise = (fs: string): string => (/precision highp sampler2D;/.test(fs) ? fs : fs.replace(/precision highp float;/, 'precision highp float;\nprecision highp sampler2D;'));

export class Programs {
  private readonly gl: WebGL2RenderingContext;
  private readonly built = new Map<string, Program>();
  /** What could not be built, kept so that no frame tries again; `retry` and a restored context do. */
  readonly failures = new Map<string, ProgramFailure>();

  constructor(gl: WebGL2RenderingContext) { this.gl = gl; }

  get count(): number { return this.built.size; }

  /** The program `name` (of `kind`), built on first use. Throws `ProgramError` where the driver will not have it. */
  use(name: string, shader: Shader, kind?: number): Program {
    const key = kind === undefined ? name : `${name} ${kind}`;
    const have = this.built.get(key);
    if (have) return have;
    const known = this.failures.get(key);
    if (known) throw new ProgramError(known);
    const fs = precise(shader.kind && kind !== undefined ? specialize(shader.fs, shader.kind, kind) : shader.fs);
    const vs = shader.vs!;
    let failure: ProgramFailure | null = null;
    // Twice, no more: a driver short of memory can refuse once and not again after it has caught up.
    for (let attempts = 1; attempts <= 2; attempts++) {
      const r = this.build(vs, fs, shader.uniforms);
      if ('prog' in r) {
        // In a lost context nothing is built and nothing fails: the frame is drawn again once it is restored.
        if (!this.gl.isContextLost()) this.built.set(key, r);
        return r;
      }
      failure = { program: key, attempts, size: [vs.length, fs.length], ...r };
      this.gl.finish();
    }
    this.failures.set(key, failure!);
    throw new ProgramError(failure!);
  }

  private build(vs: string, fs: string, uniforms: readonly string[]): Program | Pick<ProgramFailure, 'stage' | 'log' | 'glError'> {
    const gl = this.gl;
    // Whatever an earlier call left behind is not this program's error.
    for (let i = 0; i < 8 && gl.getError() !== gl.NO_ERROR; i++);
    const shaders: WebGLShader[] = [];
    let prog: WebGLProgram | null = null;
    const fail = (stage: ProgramFailure['stage'], log: string | null) => {
      const glError = gl.getError();
      for (const s of shaders) gl.deleteShader(s);
      if (prog) gl.deleteProgram(prog);
      // Losing the context while building is no failure of the shader.
      return gl.isContextLost() ? { prog: null as unknown as WebGLProgram, u: {} } : { stage, log: log ?? '', glError };
    };
    for (const [type, stage, src] of [[gl.VERTEX_SHADER, 'vertex', vs], [gl.FRAGMENT_SHADER, 'fragment', fs]] as const) {
      const s = gl.createShader(type);
      if (!s) return fail('create', null);
      shaders.push(s);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) return fail(stage, gl.getShaderInfoLog(s));
    }
    prog = gl.createProgram();
    if (!prog) return fail('create', null);
    for (const s of shaders) gl.attachShader(prog, s);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return fail('link', gl.getProgramInfoLog(prog));
    // A linked program does not need its shaders any more, and a phone does need their memory.
    for (const s of shaders) { gl.detachShader(prog, s); gl.deleteShader(s); }
    const u: Program['u'] = {};
    for (const name of uniforms) u[name] = gl.getUniformLocation(prog, name);
    return { prog, u };
  }

  /** Lets what failed be tried again (once, when next drawn). */
  retry(): void { this.failures.clear(); }

  /** After the context was lost: its programs are gone with it. */
  forget(): void { this.built.clear(); this.failures.clear(); }

  dispose(): void {
    for (const p of this.built.values()) this.gl.deleteProgram(p.prog);
    this.forget();
  }
}

/** The limits and precision a shader has to live within here, for a bug report the person reads before copying it. */
export function describeGl(gl: WebGL2RenderingContext): string[] {
  const n = (p: number) => { const v = gl.getParameter(p) as unknown; return v === null ? '?' : String(v); };
  const high = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT);
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return [
    `GPU: ${ext ? n(ext.UNMASKED_RENDERER_WEBGL) : n(gl.RENDERER)}${gl.isContextLost() ? ' (context lost)' : ''}`,
    `GPU limits: uniform vectors ${n(gl.MAX_VERTEX_UNIFORM_VECTORS)}/${n(gl.MAX_FRAGMENT_UNIFORM_VECTORS)}, varyings ${n(gl.MAX_VARYING_VECTORS)}, textures ${n(gl.MAX_TEXTURE_IMAGE_UNITS)}/${n(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS)}, texture size ${n(gl.MAX_TEXTURE_SIZE)}, attachments ${n(gl.MAX_COLOR_ATTACHMENTS)}, highp ${high ? `${high.precision} bits` : '?'}, float targets ${gl.getExtension('EXT_color_buffer_float') ? 'yes' : 'no'}`,
  ];
}

/** Whether WebGL 2 can be had here, giving the context used to ask back at once (a phone allows only a few). */
export function hasWebGl2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch { return false; }
}
