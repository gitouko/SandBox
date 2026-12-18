/**
 * Deterministic file rendering. Every frame is decoded exactly (no dropping,
 * full resolution) and drawn by its own compositor; audio comes from the same
 * mixer as playback. Output streams to a file when the browser allows it, so
 * long renders never accumulate in memory.
 *
 * A render covers the whole project or a time range (`renderRange`). A range
 * is evaluated in place: frame i of the project is rendered from project
 * time i × frame, exactly as in a full render, and only the timestamps
 * written to the file start at zero. Pitched audio is processed from the
 * start of its runs as always, so the range sounds as that part of the full
 * render does.
 *
 * The file's picture can have a size and a frame rate of its own (0.2.6,
 * `core/output.ts`): frame n then shows the project at start + n × frame of the
 * output's rate, composed at the output's size.
 *
 * A render either completes or changes nothing: the destination file is
 * written through the File System Access API's pending copy and replaced only
 * after the output is finalized. Required media that is offline or cannot be
 * decoded fails the render with a message naming it.
 */

import { AudioSample, AudioSampleSource, BufferTarget, CanvasSource, FlacOutputFormat, Mp4OutputFormat, Output, StreamTarget, WavOutputFormat, WebMOutputFormat, canEncodeAudio, canEncodeVideo, type StreamTargetChunk, type Target } from 'mediabunny';
import type { Project } from '../core/model.ts';
import { projectEnd } from '../core/model.ts';
import { audibleTracks, videoLayers } from '../core/timeline.ts';
import { TICKS_PER_SECOND, ceilToFrame, frameAt, frameStart, nominalFrameTicks, rateToFps, type Rate, type Ticks } from '../core/time.ts';
import { outputBox, outputFrames, outputProblem, type OutputPicture } from '../core/output.ts';
import { mixInto, neededAudio, prepareRange } from '../audio/mixer.ts';
import { PcmCache } from '../audio/pcm.ts';
import { PitchCache, workerBackend } from '../audio/pitch.ts';
import { EventFxCache } from '../audio/eventFx.ts';
import { FrameProvider } from '../media/frames.ts';
import type { MediaLibrary } from '../media/library.ts';
import { Compositor } from '../render/compositor.ts';
import { RenderError, buildFrame } from './frame.ts';

export type Container = 'mp4' | 'webm' | 'wav' | 'flac';

/** Audio-only containers: no picture is rendered. */
export const AUDIO_ONLY: ReadonlySet<Container> = new Set(['wav', 'flac']);

/**
 * WAV's sample formats (0.2.7), as VEGAS's WAV templates offer them: 16- and 24-bit integers
 * (rounded, clipped at full scale) and 32-bit floating point (nothing clipped).
 */
export const WAV_DEPTHS = [[16, 'pcm-s16', '16-bit'], [24, 'pcm-s24', '24-bit'], [32, 'pcm-f32', '32-bit floating point']] as const;
export type WavBits = (typeof WAV_DEPTHS)[number][0];
export type WavCodec = (typeof WAV_DEPTHS)[number][1];
export const isWavBits = (v: unknown): v is WavBits => WAV_DEPTHS.some(([b]) => b === v);
export const wavCodec = (bits: WavBits | undefined): WavCodec => (WAV_DEPTHS.find(([b]) => b === bits) ?? WAV_DEPTHS[0])[1];

const FILE_TYPES: Record<Container, { description: string; mime: string; ext: string }> = {
  mp4: { description: 'MP4 video', mime: 'video/mp4', ext: '.mp4' },
  webm: { description: 'WebM video', mime: 'video/webm', ext: '.webm' },
  wav: { description: 'WAV audio', mime: 'audio/wav', ext: '.wav' },
  flac: { description: 'FLAC audio', mime: 'audio/flac', ext: '.flac' },
};

export interface ExportPlan {
  container: Container;
  /** Null for audio-only formats. */
  videoCodec: 'avc' | 'vp9' | 'vp8' | null;
  audioCodec: 'aac' | 'opus' | WavCodec | 'flac' | null;
  videoBitrate: number;
  audioBitrate: number;
  notes: string[];
  /** The user accepted a render without sound although the project has audio (no audio encoder). */
  acceptSilence?: boolean;
  /** The file's own picture; absent: the project's size and rate (0.2.6). */
  picture?: OutputPicture;
  /** Render only this range of the timeline [start, end) in ticks (see `renderRange`). */
  range?: [Ticks, Ticks];
}

export interface RenderRange {
  /** Project time of the first rendered frame and the end of the last. */
  start: Ticks;
  end: Ticks;
  /** Project frames [f0, f1) at the project's rate. */
  f0: number;
  f1: number;
  /** How many frames the file has, and the project time of each (`at(frames)` ends the last). */
  frames: number;
  at: (i: number) => Ticks;
  /** Project audio samples [s0, s1) at the project's rate. */
  s0: number;
  s1: number;
}

/**
 * What a render covers. The whole project: frames from 0 until the last
 * event ends (the last frame may end after it) and audio samples until the
 * last event's end. A range [a, b): the frames whose start lies nearest its
 * ends (frame boundaries are exact at every rate, see `time.ts`), at least one
 * frame, so a frame-aligned selection renders exactly its frames (1.000 s to
 * 3.000 s at 60 fps: project frames 60 to 179, 120 frames); audio covers
 * samples round(f0 × frame / sample) up to round(f1 × frame / sample), which
 * at 48 kHz is the same duration exactly (off by under half a sample for
 * rates whose frames are not whole samples, such as 29.97 fps).
 */
export function renderRange(p: Project, range: [Ticks, Ticks] | null | undefined, output?: Rate): RenderRange {
  const r = projectRange(p, range);
  if (!output || (output.num === p.settings.rate.num && output.den === p.settings.rate.den)) return r;
  return { ...r, frames: outputFrames(r.end - r.start, output), at: (i) => r.start + frameStart(i, output) };
}

function projectRange(p: Project, range: [Ticks, Ticks] | null | undefined): RenderRange {
  const rate = p.settings.rate;
  const tps = TICKS_PER_SECOND / p.settings.sampleRate;
  if (!range) {
    const end = projectEnd(p);
    const f1 = frameAt(ceilToFrame(end, rate), rate);
    return { start: 0, end, f0: 0, f1, frames: f1, at: (i) => frameStart(i, rate), s0: 0, s1: Math.round(end / tps) };
  }
  // The frame boundary nearest each end (halfway to the later one).
  const nearest = (t: Ticks) => { const n = frameAt(t, rate); return t - frameStart(n, rate) < frameStart(n + 1, rate) - t ? n : n + 1; };
  const f0 = Math.max(0, nearest(range[0]));
  const f1 = Math.max(f0 + 1, nearest(range[1]));
  const a = frameStart(f0, rate);
  const b = frameStart(f1, rate);
  return { start: a, end: b, f0, f1, frames: f1 - f0, at: (i) => frameStart(f0 + i, rate), s0: Math.round(a / tps), s1: Math.round(b / tps) };
}

export class ExportError extends RenderError {}

/** Picks codecs the browser can actually encode at the project's size, or explains why it cannot. */
export async function planExport(p: Project, container: Container, picture?: OutputPicture, bitrate?: number, wavBits?: WavBits): Promise<ExportPlan> {
  const { sampleRate } = p.settings;
  const { width, height, rate } = picture ?? p.settings;
  const problem = picture && !AUDIO_ONLY.has(container) ? outputProblem(picture) : null;
  if (problem) throw new ExportError(problem);
  const pixels = width * height * rateToFps(rate);
  const videoBitrate = Math.round(bitrate ? bitrate * 1e6 : Math.min(40e6, Math.max(2e6, pixels * 0.15)));
  const audioBitrate = 192_000;
  const notes: string[] = [];
  const video = { width, height, bitrate: videoBitrate };
  const audio = { numberOfChannels: 2, sampleRate, bitrate: audioBitrate };
  if (container === 'wav') return { container, videoCodec: null, audioCodec: wavCodec(wavBits), videoBitrate: 0, audioBitrate: 0, notes };
  if (container === 'flac') {
    if (!(await canEncodeAudio('flac', { numberOfChannels: 2, sampleRate }))) throw new ExportError('This browser cannot encode FLAC audio. Render as WAV instead.');
    return { container, videoCodec: null, audioCodec: 'flac', videoBitrate: 0, audioBitrate: 0, notes };
  }
  const videoCandidates = container === 'mp4' ? (['avc'] as const) : (['vp9', 'vp8'] as const);
  let videoCodec: ExportPlan['videoCodec'] | null = null;
  for (const c of videoCandidates) if (await canEncodeVideo(c, video)) { videoCodec = c; break; }
  if (!videoCodec) throw new ExportError(container === 'mp4' ? 'This browser cannot encode H.264 video at this size and rate. Try a smaller size.' : 'This browser cannot encode VP9 or VP8 video at this size and rate.');
  let audioCodec: ExportPlan['audioCodec'] = null;
  if (container === 'mp4' && (await canEncodeAudio('aac', audio))) audioCodec = 'aac';
  else if (await canEncodeAudio('opus', audio)) {
    audioCodec = 'opus';
    if (container === 'mp4') notes.push('This browser has no AAC encoder, so the MP4 uses Opus audio. Most modern players accept it; some older ones (and QuickTime) do not.');
  } else notes.push('This browser cannot encode AAC or Opus audio; the file will have no sound.');
  return { container, videoCodec, audioCodec, videoBitrate, audioBitrate, notes, ...(picture ? { picture } : {}) };
}

export interface ExportProgress {
  frame: number;
  frames: number;
  elapsedMs: number;
}

export interface ExportDestination {
  handle: FileSystemFileHandle;
  writable: FileSystemWritableFileStream;
  /** Size of the chosen file before rendering; 0 when the picker created it. */
  previousSize: number;
}

/** Opens a file chosen with the File System Access API, or returns null if the API is unavailable. */
export async function pickExportFile(container: Container, suggestedName: string): Promise<ExportDestination | null> {
  const picker = (window as unknown as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  if (!picker) return null;
  const type = FILE_TYPES[container];
  const handle = await picker({ suggestedName, types: [{ description: type.description, accept: { [type.mime]: [type.ext] } }] });
  const previousSize = (await handle.getFile()).size;
  return { handle, writable: await handle.createWritable(), previousSize };
}

const inRange = (e: { start: Ticks; length: Ticks }, range?: [Ticks, Ticks] | null) => !range || (e.start < range[1] && e.start + e.length > range[0]);

/** True when some audible audio event would contribute to the render (of `range`, when given). */
export function hasAudibleAudio(p: Project, range?: [Ticks, Ticks] | null): boolean {
  return audibleTracks(p, 'audio').some((t) => t.volume > 0 && t.events.some((e) => e.type === 'audio' && e.gain > 0 && inRange(e, range)));
}

/**
 * Problems that would make the render silently differ from the timeline:
 * offline media and streams this browser cannot decode. Muted tracks and
 * silent events don't count.
 */
export function exportProblems(p: Project, library: MediaLibrary, range?: [Ticks, Ticks] | null): string[] {
  const problems = new Map<string, string>();
  const add = (assetId: string, what: string) => {
    const name = p.assets[assetId]?.name ?? assetId;
    problems.set(`${assetId}:${what}`, `${name}: ${what}`);
  };
  for (const track of audibleTracks(p, 'video')) {
    if (track.volume <= 0) continue;
    for (const e of track.events) {
      if (e.type !== 'video' || e.source.kind !== 'media' || !inRange(e, range)) continue;
      const m = library.get(e.source.assetId);
      if (!m) add(e.source.assetId, 'offline');
      else if (!m.image && !m.video) add(e.source.assetId, 'this browser cannot decode its video');
    }
  }
  for (const track of audibleTracks(p, 'audio')) {
    if (track.volume <= 0) continue;
    for (const e of track.events) {
      if (e.type !== 'audio' || e.gain <= 0 || !inRange(e, range)) continue;
      const m = library.get(e.source.assetId);
      if (!m) add(e.source.assetId, 'offline');
      else if (!m.audio) add(e.source.assetId, 'this browser cannot decode its audio');
    }
  }
  return [...problems.values()];
}

/**
 * Forwards Mediabunny's positioned writes to the file but ignores its close:
 * the file is committed (`close`) or discarded (`abort`) by `runExport` alone,
 * because Mediabunny closes its target on cancel too, which would replace the
 * destination with a partial file.
 */
function guardedStream(file: FileSystemWritableFileStream): WritableStream<StreamTargetChunk> {
  return new WritableStream<StreamTargetChunk>({ write: (chunk) => file.write(chunk) });
}

/**
 * Renders the whole project. With `file` the result streams to it and is
 * committed only when complete (the function returns null); otherwise the
 * result is returned as a Blob. On failure or cancel the file is discarded and
 * the error is rethrown (an AbortError for cancel).
 */
export async function runExport(
  p: Project,
  library: MediaLibrary,
  plan: ExportPlan,
  file: FileSystemWritableFileStream | null,
  onProgress: (pr: ExportProgress) => void,
  signal: AbortSignal,
): Promise<Blob | null> {
  const { sampleRate } = p.settings;
  const { width, height, rate } = plan.picture ?? p.settings;
  const size: [number, number] = [p.settings.width, p.settings.height];
  const box = outputBox(size, { width, height, fit: plan.picture?.fit ?? 'letterbox' });
  const end = projectEnd(p);
  const r = renderRange(p, plan.range, plan.picture && plan.videoCodec ? rate : undefined);
  let compositor: Compositor | null = null;
  let frames: FrameProvider | null = null;
  let pcm: PcmCache | null = null;
  let pitch: PitchCache | null = null;
  let eventFx: EventFxCache | null = null;
  let output: Output | null = null;
  try {
    if (end <= 0) throw new ExportError('The timeline is empty.');
    if (plan.range && !(plan.range[1] > plan.range[0])) throw new ExportError('The time selection is empty; select a range on the timeline ruler first.');
    const problems = exportProblems(p, library, plan.range);
    if (problems.length) throw new ExportError(`The render would not match the timeline: ${problems.join('; ')}.`);
    if (!plan.audioCodec && hasAudibleAudio(p, plan.range) && !plan.acceptSilence) throw new ExportError('This browser cannot encode audio; confirm rendering without sound first.');
    const ft = nominalFrameTicks(rate);
    const pictures = plan.videoCodec !== null;
    // The project's frame is composed as large as it ends up; borders and half pixels are put around it on a second canvas.
    const direct = Math.round(size[0] * box.scale) === width && Math.round(size[1] * box.scale) === height;
    const canvas = new OffscreenCanvas(width, height);
    const composed = direct ? canvas : new OffscreenCanvas(16, 16);
    const sheet = direct ? null : canvas.getContext('2d', { alpha: false });
    if (pictures) {
      compositor = new Compositor(composed);
      frames = new FrameProvider(library);
    }
    pcm = new PcmCache(library);
    pitch = new PitchCache(library, pcm, workerBackend);
    eventFx = new EventFxCache(library, workerBackend);
    const target: Target = file ? new StreamTarget(guardedStream(file), { chunked: true }) : new BufferTarget();
    const format = plan.container === 'mp4' ? new Mp4OutputFormat({ fastStart: file ? false : 'in-memory' })
      : plan.container === 'webm' ? new WebMOutputFormat()
      : plan.container === 'wav' ? new WavOutputFormat({ large: false })
      : new FlacOutputFormat();
    output = new Output({ format, target });
    const video = plan.videoCodec ? new CanvasSource(canvas, { codec: plan.videoCodec, bitrate: plan.videoBitrate, keyFrameInterval: 2 }) : null;
    if (video) output.addVideoTrack(video, { frameRate: rateToFps(rate) });
    const audio = plan.audioCodec ? new AudioSampleSource(plan.audioBitrate ? { codec: plan.audioCodec, bitrate: plan.audioBitrate } : { codec: plan.audioCodec }) : null;
    if (audio) output.addAudioTrack(audio);

    const started = performance.now();
    let audioDone = r.s0; // project samples already encoded
    const totalSamples = r.s1;
    const mixPcm = pcm;
    const mixPitch = pitch;
    const mixFx = eventFx;
    const addAudioUntil = async (tick: Ticks) => {
      if (!audio) return;
      const until = Math.min(totalSamples, Math.ceil((tick * sampleRate) / TICKS_PER_SECOND));
      while (audioDone < until) {
        const n = Math.min(sampleRate, totalSamples - audioDone);
        const t0 = (audioDone * TICKS_PER_SECOND) / sampleRate;
        const t1 = ((audioDone + n) * TICKS_PER_SECOND) / sampleRate;
        await Promise.all(neededAudio(p, mixPcm, t0, t1).map((r) => mixPcm.load(r.assetId, r.i0, r.i1)));
        // Pitched audio is required like any other: a failure fails the render, never plays unshifted.
        // Segment-mixed tracks read past the block (their segments and pre-roll): prepare that much.
        const [r0, r1] = prepareRange(p, t0, t1);
        await mixPitch.prepare(p, r0, r1, true).catch((e: Error) => { throw new ExportError(`${e.message} The render was stopped.`); });
        await mixFx.prepare(p, mixPcm, mixPitch, r0, r1, true).catch((e: Error) => { throw new ExportError(`Audio Event FX: ${e.message} The render was stopped.`); });
        const data = new Float32Array(n * 2);
        if (mixInto(p, mixPcm, audioDone, n, data.subarray(0, n), data.subarray(n), mixPitch, mixFx)) throw new ExportError('Some audio could not be decoded or processed for export.');
        // The file's timestamps start at zero; the project is evaluated at its own times.
        const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate, timestamp: (audioDone - r.s0) / sampleRate });
        try {
          await audio.add(sample);
        } finally {
          sample.close();
        }
        audioDone += n;
      }
    };

    const aborted = () => { if (signal.aborted) throw new DOMException('Export canceled', 'AbortError'); };
    aborted();
    await output.start();
    if (!video || !compositor || !frames) {
      // Audio only: a second at a time, progress counted in frames of the same range.
      for (let t = r.start; t < r.end; t += TICKS_PER_SECOND) {
        aborted();
        await addAudioUntil(Math.min(r.end, t + TICKS_PER_SECOND));
        onProgress({ frame: Math.min(r.frames, Math.round((Math.min(r.end, t + TICKS_PER_SECOND) - r.start) / ft)), frames: r.frames, elapsedMs: performance.now() - started });
      }
    }
    for (let i = 0; video && compositor && frames && i < r.frames; i++) {
      aborted();
      const t = r.at(i);
      const next = r.at(i + 1);
      await addAudioUntil(t + TICKS_PER_SECOND);
      const built = await buildFrame(p, t, library, frames, 'sequential', true, undefined, rate);
      try {
        compositor.render(built.tracks, size, box.scale, { output: built.output, quality: p.settings.quality, studio: p.settings.videoLevels === 'studio' });
      } finally {
        built.release();
      }
      if (compositor.lost) throw new ExportError('The graphics context was lost during export.');
      if (sheet) {
        sheet.fillStyle = '#000';
        sheet.fillRect(0, 0, width, height);
        sheet.imageSmoothingQuality = 'high';
        sheet.drawImage(composed, box.x, box.y, box.w, box.h);
      }
      await video.add((t - r.start) / TICKS_PER_SECOND, (next - t) / TICKS_PER_SECOND);
      frames.releaseLanes(0, new Set(videoLayers(p, next).flatMap((x) => x.layers.map((l) => l.event.id))));
      onProgress({ frame: i + 1, frames: r.frames, elapsedMs: performance.now() - started });
    }
    await addAudioUntil(r.end);
    aborted();
    await output.finalize();
    if (file) {
      await file.close();
      return null;
    }
    return new Blob([(target as BufferTarget).buffer!], { type: FILE_TYPES[plan.container].mime });
  } catch (e) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
    if (file) await file.abort().catch(() => {});
    throw e;
  } finally {
    frames?.dispose();
    compositor?.dispose();
    pitch?.dispose();
    eventFx?.dispose();
    pcm?.clear();
  }
}
