/**
 * Duration-preserving pitch shifting with Signalsmith Stretch (MIT, vendored
 * in third_party/ and compiled to `stretch/stretch.wasm` by `build.sh`).
 *
 * A segment of source audio becomes the same number of samples at another
 * pitch. The segment is gated: the processor hears silence before and after
 * it, never neighbouring source material, so nothing outside the segment can
 * become audible. The processor's latency (input plus output, 150 ms) is
 * compensated exactly: output sample k corresponds to input sample k.
 *
 * The processor's random engine has a fixed seed (it is only consulted for
 * extreme time stretches anyway) and WebAssembly arithmetic is deterministic,
 * so equal input gives bit-identical output in playback and export.
 */

interface Exports {
  memory: WebAssembly.Memory;
  _initialize?: () => void;
  ss_create(channels: number, block: number, interval: number): number;
  ss_destroy(s: number): void;
  ss_input(s: number, capacity: number): number;
  ss_output(s: number): number;
  ss_capacity(s: number): number;
  ss_input_latency(s: number): number;
  ss_output_latency(s: number): number;
  ss_reset(s: number): void;
  ss_set_transpose(s: number, factor: number, tonality: number): void;
  ss_set_formant(s: number, factor: number, keep: number): void;
  ss_process(s: number, inputSamples: number, outputSamples: number): void;
}

export interface StretchModule {
  exports: Exports;
  /** Reusable processors by configuration; creating one allocates its FFT tables. */
  instances: Map<string, number>;
}

/** Instantiates the module from its bytes. The WASI imports only serve libc's unused stdio paths. */
export async function createStretchModule(bytes: BufferSource): Promise<StretchModule> {
  const unused = () => { throw new Error('Unexpected call into WASI from the pitch processor'); };
  const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: { fd_close: unused, fd_seek: unused, fd_write: unused } });
  const exports = instance.exports as unknown as Exports;
  exports._initialize?.();
  return { exports, instances: new Map() };
}

export const transposeRatio = (cents: number): number => 2 ** (cents / 1200);

/**
 * Analysis block and hop. Measured on sines from 82 Hz to 1.6 kHz shifted by
 * up to an octave either way (tests/bench/pitch.ts), a 150 ms block with an
 * eighth-block hop keeps the mean pitch error near 1.6 cents (Signalsmith's
 * 120 ms quarter-hop default: about 4 cents, up to 20 cents on low notes)
 * without measurably more pre-echo, and short gated segments come out
 * closer to an ideally shifted tone than with shorter blocks.
 */
export const BLOCK_SECONDS = 0.15;
const HOP_DIVISOR = 8;

/** Tonality limit used by Signalsmith's web release: above 8 kHz partials keep more of the timbre. */
const TONALITY_HZ = 8000;

/**
 * What a segment is processed with: the transposition and, where not the usual, the analysis block
 * in seconds and the formants (0.3.4): moved by `formant`, from where they are in the input when
 * `keep`, else from where the transposition puts them.
 */
export interface Voice {
  cents: number;
  block?: number;
  formant?: number;
  keep?: boolean;
  /** A transposition that changes (0.3.4): its cents at every `GLIDE_STEP`-th sample of the segment, instead of `cents`. */
  glide?: Float32Array;
}
export const GLIDE_STEP = 512;
const voiceOf = (v: number | Voice): Voice => (typeof v === 'number' ? { cents: v } : v);

function processor(mod: StretchModule, channels: number, sampleRate: number, seconds = BLOCK_SECONDS): number {
  const block = Math.round(seconds * sampleRate);
  const key = `${channels}:${block}`;
  let s = mod.instances.get(key);
  if (s === undefined) {
    s = mod.exports.ss_create(channels, block, Math.round(block / HOP_DIVISOR));
    mod.instances.set(key, s);
  }
  return s;
}

/** Input plus output latency of the processor, in samples: how much later than its input a sample comes out. */
export function stretchLatency(mod: StretchModule, channels: number, sampleRate: number): number {
  const s = processor(mod, channels, sampleRate);
  return mod.exports.ss_input_latency(s) + mod.exports.ss_output_latency(s);
}

/** Samples handed to the processor per step, so its buffers stay small and long segments arrive progressively. */
const PIECE = 1 << 15;

/**
 * Processes one segment step by step. Only one shifter per module may run at
 * a time (processors are shared and reset at the start of each segment).
 */
export class SegmentShifter {
  /** Output samples delivered so far. */
  delivered = 0;
  private done = 0;
  private readonly keepFrom: number;
  private readonly s: number;
  private readonly cap: number;
  private readonly inPtr: number;
  private readonly mod: StretchModule;
  private readonly input: Float32Array[];
  private readonly glide: Float32Array | null;
  private readonly tonality: number;
  /** A processor of its own, to be let go of at the end. */
  private own = false;

  constructor(mod: StretchModule, input: Float32Array[], sampleRate: number, voice: number | Voice) {
    const { cents, block = BLOCK_SECONDS, formant = 1, keep = false, glide } = voiceOf(voice);
    this.glide = glide ?? null;
    this.tonality = TONALITY_HZ / sampleRate;
    this.mod = mod;
    this.input = input;
    const ex = mod.exports;
    if (formant !== 1 || keep) {
      // Resetting a processor does not clear its running guess of the voice's pitch: a segment with
      // formants starts with a new one, so that it sounds the same whatever was processed before it.
      const samples = Math.round(block * sampleRate);
      this.s = ex.ss_create(input.length, samples, Math.round(samples / HOP_DIVISOR));
      this.own = true;
      ex.ss_set_formant(this.s, formant, keep ? 1 : 0);
    } else this.s = processor(mod, input.length, sampleRate, block);
    ex.ss_reset(this.s);
    ex.ss_set_transpose(this.s, transposeRatio(cents), TONALITY_HZ / sampleRate);
    this.keepFrom = ex.ss_input_latency(this.s) + ex.ss_output_latency(this.s);
    this.inPtr = ex.ss_input(this.s, PIECE);
    // Planar buffers: channel c starts at c × capacity (the largest size this processor was given).
    this.cap = ex.ss_capacity(this.s);
  }

  get length(): number {
    return this.input[0]?.length ?? 0;
  }

  get finished(): boolean {
    return this.delivered >= this.length;
  }

  /** Lets go of a processor made for this segment; the others are kept for the next. */
  close(): void {
    if (!this.own) return;
    this.own = false;
    this.mod.exports.ss_destroy(this.s);
  }

  /** Runs the processor over the next piece and returns the output samples it completed (possibly none). */
  step(): Float32Array[] {
    const ex = this.mod.exports;
    const n = this.length;
    const channels = this.input.length;
    const count = Math.min(this.glide ? GLIDE_STEP : PIECE, this.keepFrom + n - this.done);
    // What comes out of this step belongs to the input `keepFrom` samples back.
    if (this.glide) { const g = this.glide; const x = Math.max(0, (this.done + count / 2 - this.keepFrom) / GLIDE_STEP); const k = Math.min(g.length - 1, Math.floor(x)); ex.ss_set_transpose(this.s, transposeRatio(g[k] + (g[Math.min(g.length - 1, k + 1)] - g[k]) * (x - k)), this.tonality); }
    let heap = new Float32Array(ex.memory.buffer);
    for (let c = 0; c < channels; c++) {
      const src = this.input[c];
      const base = this.inPtr / 4 + c * this.cap;
      for (let i = 0; i < count; i++) {
        const k = this.done + i;
        heap[base + i] = k < n ? src[k] : 0;
      }
    }
    ex.ss_process(this.s, count, count);
    // Processing may have grown the memory; views must be made afresh.
    heap = new Float32Array(ex.memory.buffer);
    const outBase = ex.ss_output(this.s) / 4;
    const first = Math.max(0, this.keepFrom - this.done);
    const take = Math.max(0, Math.min(count, this.keepFrom + n - this.done) - first);
    const out: Float32Array[] = [];
    for (let c = 0; c < channels; c++) out.push(heap.slice(outBase + c * this.cap + first, outBase + c * this.cap + first + take));
    this.done += count;
    this.delivered += take;
    if (this.finished) this.close();
    return out;
  }
}

/**
 * Pitch-shifts `input` (planar channels of one segment) by `cents`, returning
 * the same number of samples per channel, aligned with the input. Zero cents
 * returns copies.
 */
export function shiftSegment(mod: StretchModule, input: Float32Array[], sampleRate: number, voice: number | Voice): Float32Array[] {
  const n = input[0]?.length ?? 0;
  const v = voiceOf(voice);
  if (n === 0 || (v.cents === 0 && !v.keep && (v.formant ?? 1) === 1)) return input.map((c) => c.slice());
  const out = input.map(() => new Float32Array(n));
  const sh = new SegmentShifter(mod, input, sampleRate, v);
  while (!sh.finished) {
    const at = sh.delivered;
    sh.step().forEach((part, c) => out[c].set(part, at));
  }
  return out;
}
