/**
 * Real-time audio output and the playback clock.
 *
 * The main thread mixes blocks ahead of time; an AudioWorklet copies each
 * block out at the exact context frame it was scheduled for (late portions
 * are skipped, gaps play silence), so an underrun never shifts sync. The
 * clock is derived from what the speakers are playing now
 * (`getOutputTimestamp`), which includes output latency.
 */

const WORKLET = `
class SandboxOutput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.blocks = [];
    this.active = false;
    this.underruns = 0;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.type === 'push') this.blocks.push(m);
      else if (m.type === 'stop') { this.blocks = []; this.active = false; }
      else if (m.type === 'start') { this.blocks = []; this.active = true; this.from = m.frame; }
    };
  }
  process(_inputs, outputs) {
    const out = outputs[0];
    const L = out[0];
    const R = out[1] || out[0];
    const n = L.length;
    if (!this.active) return true;
    const f0 = currentFrame;
    while (this.blocks.length && this.blocks[0].frame + this.blocks[0].l.length <= f0) this.blocks.shift();
    let covered = 0;
    for (const b of this.blocks) {
      if (b.frame >= f0 + n) break;
      const s = Math.max(f0, b.frame);
      const e = Math.min(f0 + n, b.frame + b.l.length);
      L.set(b.l.subarray(s - b.frame, e - b.frame), s - f0);
      R.set(b.r.subarray(s - b.frame, e - b.frame), s - f0);
      covered += e - s;
    }
    if (f0 >= this.from && covered < n) this.underruns++;
    return true;
  }
}
registerProcessor('sandbox-output', SandboxOutput);
`;

export class AudioOutput {
  readonly ctx: AudioContext;
  private node: AudioWorkletNode | null = null;
  private ready: Promise<void>;

  constructor(sampleRate: number) {
    this.ctx = new AudioContext({ sampleRate, latencyHint: 'interactive' });
    const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
    this.ready = this.ctx.audioWorklet.addModule(url).then(() => {
      URL.revokeObjectURL(url);
      this.node = new AudioWorkletNode(this.ctx, 'sandbox-output', { numberOfInputs: 0, outputChannelCount: [2] });
      this.node.connect(this.ctx.destination);
    });
  }

  get sampleRate(): number {
    return this.ctx.sampleRate;
  }

  /** Resumes the context; must be called from a user gesture the first time. */
  async resume(): Promise<void> {
    await this.ready;
    if (this.ctx.state !== 'running') await this.ctx.resume();
  }

  /** Context frame currently reaching the speakers. */
  audibleFrame(): number {
    const ts = this.ctx.getOutputTimestamp();
    if (ts.contextTime === undefined || ts.performanceTime === undefined || ts.contextTime === 0) {
      return (this.ctx.currentTime - (this.ctx.outputLatency || 0) - this.ctx.baseLatency) * this.ctx.sampleRate;
    }
    return (ts.contextTime + (performance.now() - ts.performanceTime) / 1000) * this.ctx.sampleRate;
  }

  /** Context frame at which newly scheduled audio can still start safely. */
  earliestStartFrame(leadSeconds = 0.08): number {
    return Math.ceil((this.ctx.currentTime + leadSeconds) * this.ctx.sampleRate);
  }

  start(frame: number): void {
    this.node?.port.postMessage({ type: 'start', frame });
  }

  push(frame: number, l: Float32Array, r: Float32Array): void {
    this.node?.port.postMessage({ type: 'push', frame, l, r }, [l.buffer, r.buffer]);
  }

  stop(): void {
    this.node?.port.postMessage({ type: 'stop' });
  }

  async close(): Promise<void> {
    await this.ctx.close();
  }
}
