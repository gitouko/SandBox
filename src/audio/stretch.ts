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

/** Pitch range: two octaves either way, in integer cents. */
export const MIN_PITCH_CENTS = -2400;
export const MAX_PITCH_CENTS = 2400;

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

function processor(mod: StretchModule, channels: number, sampleRate: number): number {
  const block = Math.round(BLOCK_SECONDS * sampleRate);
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

  constructor(mod: StretchModule, input: Float32Array[], sampleRate: number, cents: number) {
    this.mod = mod;
    this.input = input;
    const ex = mod.exports;
    this.s = processor(mod, input.length, sampleRate);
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

  /** Runs the processor over the next piece and returns the output samples it completed (possibly none). */
  step(): Float32Array[] {
    const ex = this.mod.exports;
    const n = this.length;
    const channels = this.input.length;
    const count = Math.min(PIECE, this.keepFrom + n - this.done);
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
    return out;
  }
}

/**
 * Pitch-shifts `input` (planar channels of one segment) by `cents`, returning
 * the same number of samples per channel, aligned with the input. Zero cents
 * returns copies.
 */
export function shiftSegment(mod: StretchModule, input: Float32Array[], sampleRate: number, cents: number): Float32Array[] {
  const n = input[0]?.length ?? 0;
  if (cents === 0 || n === 0) return input.map((c) => c.slice());
  const out = input.map(() => new Float32Array(n));
  const sh = new SegmentShifter(mod, input, sampleRate, cents);
  while (!sh.finished) {
    const at = sh.delivered;
    sh.step().forEach((part, c) => out[c].set(part, at));
  }
  return out;
}
