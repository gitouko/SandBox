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

/**
 * The context time reaching the speakers at `now` (0.3.4). The browser's own answer is taken only where
 * it can be true: what is heard was rendered already, and not long ago. WebKit 26 gives a
 * `performanceTime` that has the playing time added to it, by which nothing ever moved on: the picture
 * stood still and the sound ended after what had been mixed before the start; and any browser can
 * give an old one after an interruption. Otherwise it is the rendered time less the stated latency.
 */
export function audibleTime(ctx: Pick<AudioContext, 'currentTime' | 'baseLatency' | 'outputLatency' | 'getOutputTimestamp'>, now: number): number {
  const rendered = ctx.currentTime;
  const ts = ctx.getOutputTimestamp?.();
  if (ts?.contextTime && ts.performanceTime !== undefined) {
    const heard = ts.contextTime + (now - ts.performanceTime) / 1000;
    if (heard <= rendered + 0.1 && heard >= rendered - MOST_LATENCY) return heard;
  }
  return rendered - (ctx.outputLatency || 0) - (ctx.baseLatency || 0);
}
/** The longest a wireless speaker may keep sound back, with room to spare, in seconds. */
const MOST_LATENCY = 1;

/** How long a context may take to start before it is given up. */
const RESUME_MS = 1500;

export class AudioOutput {
  readonly ctx: AudioContext;
  private node: AudioWorkletNode | null = null;
  private ready: Promise<void>;

  constructor(sampleRate: number) {
    // iOS and iPadOS take a page's sound for background sound, which the ring/silent switch mutes, unless the
    // page says it plays media (the Audio Session API, Safari 16.4).
    const session = (navigator as Navigator & { audioSession?: { type: string } }).audioSession;
    if (session) try { session.type = 'playback'; } catch { /* the switch then decides, as before */ }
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

  /**
   * Starts the context; must be called from a user gesture the first time. The browser is asked at once,
   * before anything is waited for: Safari counts only what a tap does directly, and until 0.3.4 the
   * worklet was loaded first, so on an iPhone the first Play could stay silent or never begin.
   * False where the context does not run within a moment (still taken by a call or another app).
   */
  async resume(): Promise<boolean> {
    if (this.ctx.state !== 'running') {
      const asked = this.ctx.resume().catch(() => {});
      await Promise.race([asked, new Promise((r) => setTimeout(r, RESUME_MS))]);
    }
    await this.ready;
    return (this.ctx.state as string) === 'running';
  }

  /** Context frame currently reaching the speakers. */
  audibleFrame(): number {
    return audibleTime(this.ctx, performance.now()) * this.ctx.sampleRate;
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
