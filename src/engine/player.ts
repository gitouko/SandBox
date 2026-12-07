/**
 * Preview and playback.
 *
 * Paused: each position change renders the exact frame; requests coalesce so
 * only the newest position is decoded and stale results are dropped.
 *
 * Playing: the audio output is the master clock. Audio is mixed in blocks
 * ahead of the audible position (edits reach the sound within that lead);
 * each animation frame shows the video frame for the time currently reaching
 * the speakers. If drawing falls behind, the next draw jumps to the current
 * time instead of queueing late frames.
 *
 * Loop playback: output samples map to project samples that wrap from the
 * loop's end to its start (`projectSample`), so the audio clock, the mix and
 * the picture all follow the same wrapped time and stay in sync across the
 * boundary. Playback that starts outside the loop starts at its beginning.
 * Animation is evaluated at project time, so nothing restarts at the wrap.
 */

import type { Project } from '../core/model.ts';
import { projectEnd } from '../core/model.ts';
import { TICKS_PER_SECOND, floorToFrame, nominalFrameTicks, sampleTicks, type Ticks } from '../core/time.ts';
import { mixInto, neededAudio, prepareRange } from '../audio/mixer.ts';
import { addClicks, type MetronomeOptions } from '../audio/metronome.ts';
import { AudioOutput } from '../audio/output.ts';
import type { PcmCache } from '../audio/pcm.ts';
import type { PitchCache } from '../audio/pitch.ts';
import type { EventFxCache } from '../audio/eventFx.ts';
import type { FrameProvider } from '../media/frames.ts';
import type { MediaLibrary } from '../media/library.ts';
import type { Compositor } from '../render/compositor.ts';
import { buildFrame, type FetchMode } from './frame.ts';

const BLOCK = 2048;
const AHEAD_SECONDS = 0.4;
const PREFETCH_SECONDS = 3;

export interface PlayerDeps {
  project: () => Project;
  library: MediaLibrary;
  frames: FrameProvider;
  pcm: PcmCache;
  pitch: PitchCache;
  /** Audio Event FX processing. */
  fx: EventFxCache;
  compositor: Compositor;
  /** Render pixels per frame pixel for the preview. */
  scale: () => number;
  /** The range to repeat, or null to play to the end. */
  loop: () => [Ticks, Ticks] | null;
  /** Metronome settings while it is on (playback only; renders never include it). */
  metronome?: () => MetronomeOptions | null;
}

export class Player {
  playing = false;
  /** Where the last playback started (Stop returns there). */
  startedAt: Ticks = 0;
  /** Paused position, or the position playback started from. */
  position: Ticks = 0;
  onTime: ((t: Ticks) => void) | null = null;
  onState: ((playing: boolean) => void) | null = null;
  /** Milliseconds the last frame took to build and draw. */
  lastRenderMs = 0;
  droppedFrames = 0;
  /** Some needed audio (decoding or pitch processing) was not ready for the latest mixed block: it played silent. */
  audioMissing = false;

  private output: AudioOutput | null = null;
  private deps: PlayerDeps;
  private stillPending = false;
  private stillRunning = false;
  private generation = 0;
  private startSample = 0;
  private startFrame = 0;
  /** Output samples mixed since playback started. */
  private scheduledTo = 0;
  /** The loop in project samples while playing with loop playback, else null. */
  private loopSamples: [number, number] | null = null;
  private drawing = false;
  private lastShown = -1;
  private drawEstimate = 0;
  private raf = 0;
  private timer = 0;

  constructor(deps: PlayerDeps) {
    this.deps = deps;
  }

  private audio(): AudioOutput {
    const rate = this.deps.project().settings.sampleRate;
    if (!this.output || this.output.sampleRate !== rate) {
      void this.output?.close();
      this.output = new AudioOutput(rate);
    }
    return this.output;
  }

  /** Current position: the audible time while playing. */
  time(): Ticks {
    if (!this.playing || !this.output) return this.position;
    const tps = sampleTicks(this.output.sampleRate);
    const played = Math.max(0, this.output.audibleFrame() - this.startFrame);
    return Math.round(this.projectSample(played) * tps);
  }

  /** The project sample heard `n` output samples after playback started (wrapping inside the loop). */
  private projectSample(n: number): number {
    const loop = this.loopSamples;
    if (!loop) return this.startSample + n;
    const first = loop[1] - this.startSample;
    return n < first ? this.startSample + n : loop[0] + ((n - first) % (loop[1] - loop[0]));
  }

  /** Project time ranges covering the next `ticks` of playback from output sample `n`. */
  private ahead(n: number, ticks: Ticks, tps: number): [Ticks, Ticks][] {
    const t0 = this.projectSample(n) * tps;
    const loop = this.loopSamples;
    if (!loop || t0 + ticks <= loop[1] * tps) return [[t0, t0 + ticks]];
    const rest = Math.min(ticks - (loop[1] * tps - t0), (loop[1] - loop[0]) * tps);
    return [[t0, loop[1] * tps], [loop[0] * tps, loop[0] * tps + rest]];
  }

  /** The loop range or the time selection changed: playback continues from where it is with the new range. */
  loopChanged(): void {
    if (!this.playing) return;
    this.position = this.time();
    void this.restart();
  }

  // Paused preview

  /** Renders the current position as soon as possible, coalescing requests. */
  requestRender(): void {
    if (this.playing) return;
    this.stillPending = true;
    if (!this.stillRunning) void this.renderStills();
  }

  private async renderStills(): Promise<void> {
    this.stillRunning = true;
    try {
      while (this.stillPending && !this.playing) {
        this.stillPending = false;
        const p = this.deps.project();
        const t = floorToFrame(this.position, p.settings.rate);
        // A frame that fails to build is reported, and the next request draws again: one failure must not stop the preview.
        try { await this.draw(p, t, 'exact'); } catch (e) { console.error('Preview frame failed', e); }
      }
    } finally {
      this.stillRunning = false;
    }
  }

  private async draw(p: Project, t: Ticks, mode: FetchMode): Promise<boolean> {
    const t0 = performance.now();
    const built = await buildFrame(p, t, this.deps.library, this.deps.frames, mode);
    try {
      if (!built.current) return false;
      if (mode === 'exact' && this.playing) return false;
      this.deps.compositor.render(built.tracks, [p.settings.width, p.settings.height], this.deps.scale(), { output: built.output, quality: p.settings.quality });
      this.lastRenderMs = performance.now() - t0;
      return true;
    } finally {
      built.release();
    }
  }

  seek(t: Ticks): void {
    this.position = Math.max(0, t);
    if (this.playing) {
      void this.restart();
    } else {
      this.onTime?.(this.position);
      this.requestRender();
    }
  }

  // Playback

  async play(): Promise<void> {
    if (this.playing) return;
    const out = this.audio();
    await out.resume();
    const p = this.deps.project();
    const tps = sampleTicks(p.settings.sampleRate);
    const loop = this.deps.loop();
    if (loop) {
      // Outside the loop, playback starts at its beginning.
      if (this.position < loop[0] || this.position >= loop[1]) this.position = loop[0];
      const ls = Math.round(loop[0] / tps);
      this.loopSamples = [ls, Math.max(ls + 1, Math.round(loop[1] / tps))];
    } else {
      this.loopSamples = null;
      if (this.position >= projectEnd(p)) this.position = 0;
    }
    const generation = ++this.generation;
    // Preroll: the first second of audio and the first picture, so both start together.
    const start = this.position;
    this.startedAt = start;
    this.startSample = Math.round(start / tps);
    const loads: Promise<unknown>[] = [];
    for (const [a, b] of this.ahead(0, TICKS_PER_SECOND, tps)) {
      loads.push(...neededAudio(p, this.deps.pcm, a, b).map((n) => this.deps.pcm.load(n.assetId, n.i0, n.i1)));
      // Pitched runs process from their start; a failure here only means that part plays silent.
      const [r0, r1] = prepareRange(p, a, b);
      loads.push(this.deps.pitch.prepare(p, r0, r1).catch(() => {}));
      loads.push(this.deps.fx.prepare(p, this.deps.pcm, this.deps.pitch, r0, r1).catch(() => {}));
    }
    await Promise.race([Promise.all([...loads, this.draw(p, floorToFrame(start, p.settings.rate), 'sequential')]), new Promise((r) => setTimeout(r, 3000))]);
    if (generation !== this.generation) return;
    this.startFrame = out.earliestStartFrame();
    this.scheduledTo = 0;
    this.lastShown = -1;
    this.droppedFrames = 0;
    out.start(this.startFrame);
    this.playing = true;
    this.schedule();
    this.timer = window.setInterval(() => this.schedule(), 25);
    this.raf = requestAnimationFrame(this.tick);
    this.onState?.(true);
  }

  /** Stops playback, leaving the playhead where it is. */
  pause(): void {
    if (!this.playing) return;
    this.position = this.time();
    this.stopTransport();
    this.onState?.(false);
    this.onTime?.(this.position);
    this.requestRender();
  }

  toggle(): void {
    if (this.playing) this.pause();
    else void this.play();
  }

  private stopTransport(): void {
    this.playing = false;
    this.generation++;
    this.output?.stop();
    clearInterval(this.timer);
    cancelAnimationFrame(this.raf);
    this.deps.frames.releaseLanes(0);
  }

  private async restart(): Promise<void> {
    this.stopTransport();
    await this.play();
  }

  private schedule(): void {
    const out = this.output;
    if (!this.playing || !out) return;
    const p = this.deps.project();
    const sr = out.sampleRate;
    const tps = sampleTicks(sr);
    const audible = Math.max(0, out.audibleFrame() - this.startFrame);
    const target = audible + Math.ceil(AHEAD_SECONDS * sr);
    for (const [a, b] of this.ahead(audible, PREFETCH_SECONDS * TICKS_PER_SECOND, tps)) {
      for (const n of neededAudio(p, this.deps.pcm, a, b)) void this.deps.pcm.load(n.assetId, n.i0, n.i1);
      const [r0, r1] = prepareRange(p, a, b);
      this.deps.pitch.prepare(p, r0, r1).catch(() => {});
      this.deps.fx.prepare(p, this.deps.pcm, this.deps.pitch, r0, r1).catch(() => {});
    }
    while (this.scheduledTo < target) {
      const l = new Float32Array(BLOCK);
      const r = new Float32Array(BLOCK);
      // A block that crosses the loop's end is mixed in two parts.
      let missing = false;
      for (let i = 0; i < BLOCK;) {
        const s = this.projectSample(this.scheduledTo + i);
        const n = this.loopSamples ? Math.min(BLOCK - i, this.loopSamples[1] - s) : BLOCK - i;
        missing = mixInto(p, this.deps.pcm, s, n, l.subarray(i, i + n), r.subarray(i, i + n), this.deps.pitch, this.deps.fx) || missing;
        const click = this.deps.metronome?.();
        if (click) addClicks(p.settings, s, n, l.subarray(i, i + n), r.subarray(i, i + n), click, this.loopSamples ? this.loopSamples[0] : -Infinity);
        i += n;
      }
      this.audioMissing = missing;
      out.push(this.startFrame + this.scheduledTo, l, r);
      this.scheduledTo += BLOCK;
    }
  }

  private tick = (): void => {
    if (!this.playing) return;
    const p = this.deps.project();
    const t = this.time();
    const loop = this.loopSamples ? this.deps.loop() : null;
    const end = loop ? loop[1] : projectEnd(p);
    if (!loop && t >= end) {
      this.position = end;
      this.stopTransport();
      this.onState?.(false);
      this.onTime?.(end);
      this.requestRender();
      return;
    }
    this.onTime?.(t);
    // A frame appears about one draw time after it is requested; aim for that moment.
    this.drawEstimate = this.drawEstimate * 0.8 + this.lastRenderMs * 0.2;
    let aim = t + Math.min(250, this.drawEstimate) * (TICKS_PER_SECOND / 1000);
    if (loop && aim >= loop[1]) aim = loop[0] + ((aim - loop[1]) % (loop[1] - loop[0]));
    const ft = floorToFrame(Math.min(end - 1, aim), p.settings.rate);
    if (!this.drawing && ft !== this.lastShown) {
      if (this.lastShown >= 0 && ft - this.lastShown > nominalFrameTicks(p.settings.rate) + 1) this.droppedFrames += Math.round((ft - this.lastShown) / nominalFrameTicks(p.settings.rate)) - 1;
      this.drawing = true;
      const generation = this.generation;
      void this.draw(p, ft, 'sequential').finally(() => {
        this.drawing = false;
        if (generation === this.generation) this.lastShown = ft;
      });
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    this.stopTransport();
    void this.output?.close();
  }
}
