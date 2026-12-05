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
 */

import type { Project } from '../core/model.ts';
import { projectEnd } from '../core/model.ts';
import { TICKS_PER_SECOND, floorToFrame, frameTicks, sampleTicks, type Ticks } from '../core/time.ts';
import { mixInto, neededAudio } from '../audio/mixer.ts';
import { AudioOutput } from '../audio/output.ts';
import type { PcmCache } from '../audio/pcm.ts';
import type { PitchCache } from '../audio/pitch.ts';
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
  compositor: Compositor;
  /** Render pixels per frame pixel for the preview. */
  scale: () => number;
}

export class Player {
  playing = false;
  /** Paused position, or the position playback started from. */
  position: Ticks = 0;
  onTime: ((t: Ticks) => void) | null = null;
  onState: ((playing: boolean) => void) | null = null;
  /** Milliseconds the last frame took to build and draw. */
  lastRenderMs = 0;
  droppedFrames = 0;

  private output: AudioOutput | null = null;
  private deps: PlayerDeps;
  private stillPending = false;
  private stillRunning = false;
  private generation = 0;
  private startSample = 0;
  private startFrame = 0;
  private scheduledTo = 0;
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
    return Math.round((this.startSample + played) * tps);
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
    while (this.stillPending && !this.playing) {
      this.stillPending = false;
      const p = this.deps.project();
      const t = floorToFrame(this.position, p.settings.rate);
      await this.draw(p, t, 'exact');
    }
    this.stillRunning = false;
  }

  private async draw(p: Project, t: Ticks, mode: FetchMode): Promise<boolean> {
    const t0 = performance.now();
    const built = await buildFrame(p, t, this.deps.library, this.deps.frames, mode);
    try {
      if (!built.current) return false;
      if (mode === 'exact' && this.playing) return false;
      this.deps.compositor.render(built.tracks, [p.settings.width, p.settings.height], this.deps.scale());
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
    if (this.position >= projectEnd(p)) this.position = 0;
    const generation = ++this.generation;
    const tps = sampleTicks(p.settings.sampleRate);
    // Preroll: the first second of audio and the first picture, so both start together.
    const start = this.position;
    const until = start + 1.0 * tps * p.settings.sampleRate;
    const loads = neededAudio(p, this.deps.pcm, start, until).map((n) => this.deps.pcm.load(n.assetId, n.i0, n.i1));
    // Pitched runs process from their start; a failure here only means that part plays silent.
    loads.push(this.deps.pitch.prepare(p, start, until).catch(() => {}));
    await Promise.race([Promise.all([...loads, this.draw(p, floorToFrame(start, p.settings.rate), 'sequential')]), new Promise((r) => setTimeout(r, 3000))]);
    if (generation !== this.generation) return;
    this.startSample = Math.round(start / tps);
    this.startFrame = out.earliestStartFrame();
    this.scheduledTo = this.startSample;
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
    const audibleSample = this.startSample + Math.max(0, out.audibleFrame() - this.startFrame);
    const target = audibleSample + Math.ceil(AHEAD_SECONDS * sr);
    const now = audibleSample * tps;
    for (const n of neededAudio(p, this.deps.pcm, now, now + PREFETCH_SECONDS * sr * tps)) void this.deps.pcm.load(n.assetId, n.i0, n.i1);
    this.deps.pitch.prepare(p, now, now + PREFETCH_SECONDS * sr * tps).catch(() => {});
    while (this.scheduledTo < target) {
      const l = new Float32Array(BLOCK);
      const r = new Float32Array(BLOCK);
      mixInto(p, this.deps.pcm, this.scheduledTo, BLOCK, l, r, this.deps.pitch);
      out.push(this.startFrame + (this.scheduledTo - this.startSample), l, r);
      this.scheduledTo += BLOCK;
    }
  }

  private tick = (): void => {
    if (!this.playing) return;
    const p = this.deps.project();
    const t = this.time();
    const end = projectEnd(p);
    if (t >= end) {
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
    const ft = floorToFrame(Math.min(end - 1, t + Math.min(250, this.drawEstimate) * (TICKS_PER_SECOND / 1000)), p.settings.rate);
    if (!this.drawing && ft !== this.lastShown) {
      if (this.lastShown >= 0 && ft - this.lastShown > frameTicks(p.settings.rate)) this.droppedFrames += (ft - this.lastShown) / frameTicks(p.settings.rate) - 1;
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
