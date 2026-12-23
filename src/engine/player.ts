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
import { TICKS_PER_SECOND, floorToFrame, frameAt, sampleTicks, type Ticks } from '../core/time.ts';
import { mixInto, neededAudio, newMeter, prepareRange, warmSegment } from '../audio/mixer.ts';
import { addClicks, type MetronomeOptions } from '../audio/metronome.ts';
import { AudioOutput } from '../audio/output.ts';
import type { PcmCache } from '../audio/pcm.ts';
import type { PitchCache } from '../audio/pitch.ts';
import type { EventFxCache } from '../audio/eventFx.ts';
import type { FrameProvider } from '../media/frames.ts';
import type { MediaLibrary } from '../media/library.ts';
import { videoLayers } from '../core/timeline.ts';
import type { Compositor } from '../render/compositor.ts';
import { buildFrame, type FetchMode } from './frame.ts';

const BLOCK = 2048;
/** The window over which the measured update rate is averaged. */
const RATE_WINDOW_MS = 1000;

/**
 * Application-level accounting of preview pictures (0.2.4): what SandBox drew into its canvas,
 * not what a monitor displayed (browsers do not report that). Counts are since the page loaded
 * or the last `resetStats`; `skipped` and `droppedFrames` use exact frame indices.
 */
export interface FrameStats {
  /** Draws started, paused and playing. */
  requested: number;
  /** Draws that completed while still the newest request: pictures SandBox presented. */
  rendered: number;
  /** Draws dropped because a newer position replaced them (or playback started) before they were drawn. */
  superseded: number;
  /** Draws that failed (decoding or rendering). */
  failed: number;
  /** Presented pictures of the same project frame as the one before (redraws after edits, the same frame again). */
  repeated: number;
  /** Project frames playback passed over without presenting them. */
  skipped: number;
  /** Seeks (explicit position changes). */
  seeks: number;
  /** Wraps of loop playback. */
  loops: number;
  /** The project frame index of the last presented picture (−1: none). */
  frame: number;
}

const emptyStats = (): FrameStats => ({ requested: 0, rendered: 0, superseded: 0, failed: 0, repeated: 0, skipped: 0, seeks: 0, loops: 0, frame: -1 });
/** How far ahead sound is mixed: this much, and more (up to the most) where making a part of it takes a device long (0.3.4). */
const AHEAD_SECONDS = 0.4;
const MOST_AHEAD_SECONDS = 2;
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
  /** Before/after Video Output FX comparison in the preview (0.2.4): the share of the width shown without them. */
  compare?: () => number;
  /** Monitor-only listening adjustments (0.2.4): never part of the project's mix or a render. */
  monitor?: () => { mono: boolean; dim: number };
  /** Whether the audio tracks are metered (0.2.5). */
  trackMeters?: () => boolean;
}

/**
 * What one scheduled block measured (0.2.4), kept until it reaches the speakers: the project's
 * output (after the Master Bus and the safety stage) per channel, the levels before the safety
 * stage, and what the listener hears after monitoring (Mono, Dim, the metronome).
 */
export interface BlockLevels {
  /** Output frame (AudioContext) at which the block starts playing. */
  frame: number;
  out: [number, number];
  /** Before the safety stage. */
  pre: [number, number];
  over: number;
  limited: number;
  monitor: [number, number];
}

export class Player {
  playing = false;
  /**
   * From `play` until the transport runs (audio and the first picture are prepared first) or the start
   * is called off: Pause, Stop, a seek or a new project then act on that start, instead of playback
   * beginning after it was asked to end.
   */
  private starting = false;
  /** Where the current or last playback started (Stop returns there); set when `play` is called. */
  startedAt: Ticks = 0;
  /** Paused position, or the position playback started from. */
  position: Ticks = 0;
  onTime: ((t: Ticks) => void) | null = null;
  onState: ((playing: boolean) => void) | null = null;
  /** Playback could not start (0.3.4): why, for the person. */
  onProblem: ((message: string) => void) | null = null;
  /** Milliseconds the last presented frame took to build and draw. */
  lastRenderMs = 0;
  /** Project frames skipped since playback last started (exact frame indices). */
  droppedFrames = 0;
  readonly stats: FrameStats = emptyStats();
  /** Bumped by `resetStats`: draws in flight across a reset are not counted. */
  private statsGen = 0;
  /** When the last unique playback frames were presented (performance.now), for the measured rate. */
  private shownAt: number[] = [];
  /** Some needed audio (decoding or pitch processing) was not ready for the latest mixed block: it played silent. */
  audioMissing = false;
  /** Blocks mixed but not yet (all) heard, oldest first. */
  private pendingLevels: BlockLevels[] = [];
  private pendingTracks: { frame: number; tracks: Map<string, [number, number]> }[] = [];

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
      const out = new AudioOutput(rate);
      this.output = out;
      // The system can take the audio away (a phone call, iOS suspending a page in the background,
      // another app claiming the output): playback stops where it was heard, so Play resumes cleanly
      // instead of the picture running on a frozen clock.
      out.ctx.addEventListener('statechange', () => { if (this.output === out && this.playing && out.ctx.state !== 'running') this.pause(); });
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
        try { await this.present(p, t, 'exact'); } catch (e) { console.error('Preview frame failed', e); }
      }
    } finally {
      this.stillRunning = false;
    }
  }

  /** Draws frame time `t` and accounts for it: true only when the picture was drawn and still current. */
  private async present(p: Project, t: Ticks, mode: FetchMode): Promise<boolean> {
    const s = this.stats;
    const gen = this.statsGen;
    s.requested++;
    let ok: boolean;
    // A draw that started before `resetStats` is not counted after it (its request was not).
    try { ok = await this.draw(p, t, mode); } catch (e) { if (gen === this.statsGen) s.failed++; throw e; }
    if (gen !== this.statsGen) return ok;
    if (!ok) { s.superseded++; return false; }
    const n = frameAt(t, p.settings.rate);
    if (n === s.frame) s.repeated++;
    s.rendered++;
    s.frame = n;
    return true;
  }

  /**
   * The rate at which playback presented new frames over the last second (frames per second), or
   * null when paused or nothing was presented recently: a measurement, never the project's rate.
   */
  updateRate(now = performance.now()): number | null {
    if (!this.playing) return null;
    const a = this.shownAt;
    while (a.length && now - a[0] > RATE_WINDOW_MS) a.shift();
    if (a.length < 2 || now - a[a.length - 1] > RATE_WINDOW_MS / 2) return null;
    return ((a.length - 1) * 1000) / (a[a.length - 1] - a[0]);
  }

  resetStats(): void {
    this.statsGen++;
    Object.assign(this.stats, emptyStats());
    this.shownAt = [];
  }

  private async draw(p: Project, t: Ticks, mode: FetchMode): Promise<boolean> {
    const t0 = performance.now();
    const { frames } = this.deps;
    if (mode === 'sequential') {
      frames.expect(new Set(videoLayers(p, t).flatMap((x) => x.layers.map((l) => l.event.id))));
      frames.beginDraw();
    }
    const built = await buildFrame(p, t, this.deps.library, frames, mode);
    if (mode === 'sequential') frames.endDraw();
    try {
      if (!built.current) return false;
      if (mode === 'exact' && this.playing) return false;
      this.deps.compositor.render(built.tracks, [p.settings.width, p.settings.height], this.deps.scale(), { output: built.output, quality: p.settings.quality, studio: p.settings.videoLevels === 'studio', split: this.deps.compare?.() ?? 0 });
      this.lastRenderMs = performance.now() - t0;
      return true;
    } finally {
      built.release();
    }
  }

  seek(t: Ticks): void {
    this.position = Math.max(0, t);
    this.stats.seeks++;
    if (this.playing || this.starting) {
      void this.restart();
    } else {
      this.onTime?.(this.position);
      this.requestRender();
    }
  }

  // Playback

  /** Playing, or about to: what Space and Stop act on. */
  get active(): boolean {
    return this.playing || this.starting;
  }

  async play(): Promise<void> {
    if (this.playing || this.starting) return;
    this.starting = true;
    const generation = ++this.generation;
    // Stop and Space act on the start from now on; the interface shows it.
    this.onState?.(false);
    try {
      await this.begin(generation);
    } catch (e) {
      // A start that failed must not leave the next one waiting for it.
      if (generation === this.generation) { this.starting = false; this.onState?.(false); }
      if (!this.onProblem) throw e;
      this.onProblem((e as Error).message);
    }
  }

  private async begin(generation: number): Promise<void> {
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
    // Known at once, so a Stop during the preparation below returns here, not to an earlier start.
    const start = this.position;
    this.startedAt = start;
    let out = this.audio();
    // Asked for within the tap or key press that started it: iOS allows sound only there.
    if (!(await out.resume())) {
      // A context a phone call or another app took can stay taken: a new one gets the sound back.
      if (generation !== this.generation) return;
      this.output = null;
      void out.close().catch(() => {});
      out = this.audio();
      if (!(await out.resume())) throw new Error('The browser did not let the sound start. Press Play once more; if that does not help, reload the page (your work is autosaved).');
    }
    if (generation !== this.generation) return;
    this.startSample = Math.round(start / tps);
    const loads: Promise<unknown>[] = [];
    for (const [a, b] of this.ahead(0, TICKS_PER_SECOND, tps)) {
      loads.push(...neededAudio(p, this.deps.pcm, a, b).map((n) => this.deps.pcm.load(n.assetId, n.i0, n.i1)));
      // Pitched runs process from their start; a failure here only means that part plays silent.
      const [r0, r1] = prepareRange(p, a, b);
      loads.push(this.deps.pitch.prepare(p, r0, r1).catch(() => {}));
      loads.push(this.deps.fx.prepare(p, this.deps.pcm, this.deps.pitch, r0, r1).catch(() => {}));
    }
    const first = floorToFrame(start, p.settings.rate);
    let firstShown = false;
    const firstDraw = this.present(p, first, 'sequential').then((ok) => { firstShown = ok; }, () => {});
    // The first second's Track and Master FX too, a part at a time: made when due, they held up the sound's own start.
    const effects = Promise.all(loads).then(async () => {
      for (let state = this.warm(p, 0, TICKS_PER_SECOND, tps); state !== 'done' && this.starting && generation === this.generation; state = this.warm(p, 0, TICKS_PER_SECOND, tps)) await new Promise((r) => setTimeout(r, state === 'waiting' ? 50 : 0));
    });
    await Promise.race([Promise.all([effects, firstDraw]), new Promise((r) => setTimeout(r, 3000))]);
    if (generation !== this.generation) return;
    this.askedAt = 0;
    this.startFrame = out.earliestStartFrame();
    this.scheduledTo = 0;
    // The starting picture is already shown (when it was drawn in time): playback does not draw it twice.
    this.lastShown = firstShown && this.deps.project() === p ? first : -1;
    this.droppedFrames = 0;
    this.shownAt = [];
    out.start(this.startFrame);
    this.starting = false;
    this.playing = true;
    this.schedule();
    this.timer = window.setInterval(() => this.schedule(), 25);
    this.raf = requestAnimationFrame(this.tick);
    this.onState?.(true);
  }

  /** Stops playback, leaving the playhead where it is (or calls off a start still preparing). */
  pause(): void {
    if (!this.playing && !this.starting) return;
    if (this.playing) this.position = this.time();
    this.stopTransport();
    this.onState?.(false);
    this.onTime?.(this.position);
    this.requestRender();
  }

  toggle(): void {
    if (this.active) this.pause();
    else void this.play();
  }

  /**
   * The levels of every block that has started playing since the last call (dropped once read),
   * combined: the meters show what is heard now, never blocks mixed ahead. Null when none.
   */
  levels(): BlockLevels | null {
    const out = this.output;
    if (!this.playing || !out) { this.pendingLevels = []; return null; }
    const now = out.audibleFrame();
    let n = 0;
    while (n < this.pendingLevels.length && this.pendingLevels[n].frame <= now) n++;
    if (!n) return null;
    const heard = this.pendingLevels.splice(0, n);
    const max = (k: 'out' | 'pre' | 'monitor', c: 0 | 1) => Math.max(...heard.map((b) => b[k][c]));
    return {
      frame: heard[n - 1].frame, out: [max('out', 0), max('out', 1)], pre: [max('pre', 0), max('pre', 1)],
      over: heard.reduce((s, b) => s + b.over, 0), limited: heard.reduce((s, b) => s + b.limited, 0), monitor: [max('monitor', 0), max('monitor', 1)],
    };
  }

  /** The same for each audio track (0.2.5): what it sent to the Master Bus in the blocks heard since the last call. Null when none. */
  trackLevels(): Map<string, [number, number]> | null {
    const out = this.output;
    if (!this.playing || !out) { this.pendingTracks = []; return null; }
    const now = out.audibleFrame();
    let n = 0;
    while (n < this.pendingTracks.length && this.pendingTracks[n].frame <= now) n++;
    if (!n) return null;
    const got = new Map<string, [number, number]>();
    for (const b of this.pendingTracks.splice(0, n)) for (const [id, [l, r]] of b.tracks) { const g = got.get(id); got.set(id, g ? [Math.max(g[0], l), Math.max(g[1], r)] : [l, r]); }
    return got;
  }

  private stopTransport(): void {
    this.pendingLevels = [];
    this.pendingTracks = [];
    this.playing = false;
    this.starting = false;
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

  /** When what is needed next was last asked for. */
  private askedAt = 0;
  /** The longest a part of the mix took lately, in ms. */
  private slowest = 0;

  /** Makes one part of what the Track and Master FX need for the next `ticks` from output sample `n` (`warmSegment`). */
  private warm(p: Project, n: number, ticks: Ticks, tps: number): ReturnType<typeof warmSegment> {
    const t0 = performance.now();
    let state: ReturnType<typeof warmSegment> = 'done';
    for (const [a, b] of this.ahead(n, ticks, tps)) if (state === 'done') state = warmSegment(p, this.deps.pcm, this.deps.pitch, this.deps.fx, a, b, this.deps.trackMeters?.() ?? false);
    this.slowest = Math.max(this.slowest * 0.98, performance.now() - t0);
    return state;
  }

  private schedule(): void {
    const out = this.output;
    if (!this.playing || !out) return;
    const p = this.deps.project();
    const sr = out.sampleRate;
    const tps = sampleTicks(sr);
    const audible = Math.max(0, out.audibleFrame() - this.startFrame);
    const target = audible + Math.ceil(Math.min(MOST_AHEAD_SECONDS, Math.max(AHEAD_SECONDS, 0.2 + this.slowest / 500)) * sr);
    // Sound whose moment has passed is not mixed any more: catching up on it kept a slow device behind for good.
    this.scheduledTo = Math.max(this.scheduledTo, Math.floor(audible / BLOCK) * BLOCK);
    // Asked for a few times a second, not on every turn: three seconds ahead, looking through every event there is the work.
    const now = performance.now();
    const ask = now - this.askedAt >= 200;
    if (ask) this.askedAt = now;
    for (const [a, b] of ask ? this.ahead(audible, PREFETCH_SECONDS * TICKS_PER_SECOND, tps) : []) {
      for (const n of neededAudio(p, this.deps.pcm, a, b)) void this.deps.pcm.load(n.assetId, n.i0, n.i1);
      const [r0, r1] = prepareRange(p, a, b);
      this.deps.pitch.prepare(p, r0, r1).catch(() => {});
      this.deps.fx.prepare(p, this.deps.pcm, this.deps.pitch, r0, r1).catch(() => {});
    }
    const monitor = this.deps.monitor?.() ?? { mono: false, dim: 1 };
    while (this.scheduledTo < target) {
      const l = new Float32Array(BLOCK);
      const r = new Float32Array(BLOCK);
      // A block that crosses the loop's end is mixed in two parts.
      let missing = false;
      const meter = newMeter(this.deps.trackMeters?.() ?? false);
      const parts: [number, number][] = [];
      for (let i = 0; i < BLOCK;) {
        const s = this.projectSample(this.scheduledTo + i);
        const n = this.loopSamples ? Math.min(BLOCK - i, this.loopSamples[1] - s) : BLOCK - i;
        missing = mixInto(p, this.deps.pcm, s, n, l.subarray(i, i + n), r.subarray(i, i + n), this.deps.pitch, this.deps.fx, meter) || missing;
        parts.push([s, n]);
        i += n;
      }
      // The project's output as a render would hold it (after the Master Bus and the safety stage).
      const outPeak: [number, number] = [0, 0];
      for (let i = 0; i < BLOCK; i++) { outPeak[0] = Math.max(outPeak[0], Math.abs(l[i])); outPeak[1] = Math.max(outPeak[1], Math.abs(r[i])); }
      // Monitoring, playback only: Mono (the channels' average, so a centred sound keeps its level), Dim,
      // then the metronome's clicks at their own level (neither muted, dimmed nor folded to mono).
      if (monitor.mono || monitor.dim !== 1) {
        for (let i = 0; i < BLOCK; i++) {
          const a = monitor.mono ? (l[i] + r[i]) * 0.5 : l[i];
          const b = monitor.mono ? a : r[i];
          l[i] = a * monitor.dim;
          r[i] = b * monitor.dim;
        }
      }
      const click = this.deps.metronome?.();
      if (click) {
        let i = 0;
        for (const [s, n] of parts) { addClicks(p.settings, s, n, l.subarray(i, i + n), r.subarray(i, i + n), click, this.loopSamples ? this.loopSamples[0] : -Infinity); i += n; }
      }
      const mon: [number, number] = [0, 0];
      for (let i = 0; i < BLOCK; i++) {
        // What reaches the output device never exceeds full scale (the clicks come after the safety stage).
        l[i] = Math.max(-1, Math.min(1, l[i]));
        r[i] = Math.max(-1, Math.min(1, r[i]));
        mon[0] = Math.max(mon[0], Math.abs(l[i]));
        mon[1] = Math.max(mon[1], Math.abs(r[i]));
      }
      this.audioMissing = missing;
      this.pendingLevels.push({ frame: this.startFrame + this.scheduledTo, out: outPeak, pre: meter.peak, over: meter.over, limited: meter.limited, monitor: mon });
      if (this.pendingLevels.length > 256) this.pendingLevels.shift();
      if (meter.tracks) { this.pendingTracks.push({ frame: this.startFrame + this.scheduledTo, tracks: meter.tracks }); if (this.pendingTracks.length > 256) this.pendingTracks.shift(); }
      out.push(this.startFrame + this.scheduledTo, l, r);
      this.scheduledTo += BLOCK;
    }
    this.warm(p, this.scheduledTo, PREFETCH_SECONDS * TICKS_PER_SECOND, tps);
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
      this.drawing = true;
      const generation = this.generation;
      // Only a picture actually drawn (and still current) counts as shown; a failed or superseded
      // draw leaves the last shown frame as it was, so the next tick tries again.
      void this.present(p, ft, 'sequential').then((ok) => {
        if (ok && generation === this.generation) this.shown(p, ft, loop);
      }, () => {}).finally(() => { this.drawing = false; });
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  /** Accounts for a presented playback frame: frames passed over (exact indices), loop wraps, the measured rate. */
  private shown(p: Project, ft: Ticks, loop: [Ticks, Ticks] | null): void {
    const rate = p.settings.rate;
    const n = frameAt(ft, rate);
    if (this.lastShown >= 0) {
      const prev = frameAt(this.lastShown, rate);
      let skipped = 0;
      if (n > prev) skipped = n - prev - 1;
      else if (loop && n < prev) {
        // A wrap: the frames after the previous one to the loop's end, and from its start to this one.
        this.stats.loops++;
        skipped = Math.max(0, frameAt(loop[1] - 1, rate) - prev) + Math.max(0, n - frameAt(loop[0], rate));
      }
      this.droppedFrames += skipped;
      this.stats.skipped += skipped;
    }
    this.lastShown = ft;
    this.shownAt.push(performance.now());
    if (this.shownAt.length > 512) this.shownAt.shift();
  }

  dispose(): void {
    this.stopTransport();
    void this.output?.close();
  }
}
