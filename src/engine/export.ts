/**
 * Deterministic file rendering. Every frame is decoded exactly (no dropping,
 * full resolution) and drawn by its own compositor; audio comes from the same
 * mixer as playback. Output streams to a file when the browser allows it, so
 * long renders never accumulate in memory.
 *
 * A render either completes or changes nothing: the destination file is
 * written through the File System Access API's pending copy and replaced only
 * after the output is finalized. Required media that is offline or cannot be
 * decoded fails the render with a message naming it.
 */

import { AudioSample, AudioSampleSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, StreamTarget, WebMOutputFormat, canEncodeAudio, canEncodeVideo, type StreamTargetChunk, type Target } from 'mediabunny';
import type { Project } from '../core/model.ts';
import { projectEnd } from '../core/model.ts';
import { audibleTracks, videoLayers } from '../core/timeline.ts';
import { TICKS_PER_SECOND, frameTicks, rateToFps, type Ticks } from '../core/time.ts';
import { mixInto, neededAudio } from '../audio/mixer.ts';
import { PcmCache } from '../audio/pcm.ts';
import { PitchCache, workerBackend } from '../audio/pitch.ts';
import { FrameProvider } from '../media/frames.ts';
import type { MediaLibrary } from '../media/library.ts';
import { Compositor } from '../render/compositor.ts';
import { RenderError, buildFrame } from './frame.ts';

export type Container = 'mp4' | 'webm';

export interface ExportPlan {
  container: Container;
  videoCodec: 'avc' | 'vp9' | 'vp8';
  audioCodec: 'aac' | 'opus' | null;
  videoBitrate: number;
  audioBitrate: number;
  notes: string[];
  /** The user accepted a render without sound although the project has audio (no audio encoder). */
  acceptSilence?: boolean;
}

export class ExportError extends RenderError {}

/** Picks codecs the browser can actually encode at the project's size, or explains why it cannot. */
export async function planExport(p: Project, container: Container): Promise<ExportPlan> {
  const { width, height, sampleRate } = p.settings;
  const pixels = width * height * rateToFps(p.settings.rate);
  const videoBitrate = Math.round(Math.min(40e6, Math.max(2e6, pixels * 0.15)));
  const audioBitrate = 192_000;
  const notes: string[] = [];
  const video = { width, height, bitrate: videoBitrate };
  const audio = { numberOfChannels: 2, sampleRate, bitrate: audioBitrate };
  const videoCandidates = container === 'mp4' ? (['avc'] as const) : (['vp9', 'vp8'] as const);
  let videoCodec: ExportPlan['videoCodec'] | null = null;
  for (const c of videoCandidates) if (await canEncodeVideo(c, video)) { videoCodec = c; break; }
  if (!videoCodec) throw new ExportError(container === 'mp4' ? 'This browser cannot encode H.264 video at the project size. Try WebM.' : 'This browser cannot encode VP9 or VP8 video at the project size. Try MP4.');
  let audioCodec: ExportPlan['audioCodec'] = null;
  if (container === 'mp4' && (await canEncodeAudio('aac', audio))) audioCodec = 'aac';
  else if (await canEncodeAudio('opus', audio)) {
    audioCodec = 'opus';
    if (container === 'mp4') notes.push('This browser has no AAC encoder, so the MP4 uses Opus audio. Most modern players accept it; some older ones (and QuickTime) do not.');
  } else notes.push('This browser cannot encode AAC or Opus audio; the file will have no sound.');
  return { container, videoCodec, audioCodec, videoBitrate, audioBitrate, notes };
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
  const handle = await picker({
    suggestedName,
    types: [{ description: container === 'mp4' ? 'MP4 video' : 'WebM video', accept: container === 'mp4' ? { 'video/mp4': ['.mp4'] } : { 'video/webm': ['.webm'] } }],
  });
  const previousSize = (await handle.getFile()).size;
  return { handle, writable: await handle.createWritable(), previousSize };
}

/** True when some audible audio event would contribute to the render. */
export function hasAudibleAudio(p: Project): boolean {
  return audibleTracks(p, 'audio').some((t) => t.volume > 0 && t.events.some((e) => e.type === 'audio' && e.gain > 0));
}

/**
 * Problems that would make the render silently differ from the timeline:
 * offline media and streams this browser cannot decode. Muted tracks and
 * silent events don't count.
 */
export function exportProblems(p: Project, library: MediaLibrary): string[] {
  const problems = new Map<string, string>();
  const add = (assetId: string, what: string) => {
    const name = p.assets[assetId]?.name ?? assetId;
    problems.set(`${assetId}:${what}`, `${name}: ${what}`);
  };
  for (const track of audibleTracks(p, 'video')) {
    if (track.volume <= 0) continue;
    for (const e of track.events) {
      if (e.type !== 'video' || e.source.kind !== 'media') continue;
      const m = library.get(e.source.assetId);
      if (!m) add(e.source.assetId, 'offline');
      else if (!m.image && !m.video) add(e.source.assetId, 'this browser cannot decode its video');
    }
  }
  for (const track of audibleTracks(p, 'audio')) {
    if (track.volume <= 0) continue;
    for (const e of track.events) {
      if (e.type !== 'audio' || e.gain <= 0) continue;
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
  const { width, height, rate, sampleRate } = p.settings;
  const end = projectEnd(p);
  let compositor: Compositor | null = null;
  let frames: FrameProvider | null = null;
  let pcm: PcmCache | null = null;
  let pitch: PitchCache | null = null;
  let output: Output | null = null;
  try {
    if (end <= 0) throw new ExportError('The timeline is empty.');
    const problems = exportProblems(p, library);
    if (problems.length) throw new ExportError(`The render would not match the timeline: ${problems.join('; ')}.`);
    if (!plan.audioCodec && hasAudibleAudio(p) && !plan.acceptSilence) throw new ExportError('This browser cannot encode audio; confirm rendering without sound first.');
    const ft = frameTicks(rate);
    const frameCount = Math.ceil(end / ft);
    const canvas = new OffscreenCanvas(width, height);
    compositor = new Compositor(canvas);
    frames = new FrameProvider(library);
    pcm = new PcmCache(library);
    pitch = new PitchCache(library, pcm, workerBackend);
    const target: Target = file ? new StreamTarget(guardedStream(file), { chunked: true }) : new BufferTarget();
    output = new Output({
      format: plan.container === 'mp4' ? new Mp4OutputFormat({ fastStart: file ? false : 'in-memory' }) : new WebMOutputFormat(),
      target,
    });
    const video = new CanvasSource(canvas, { codec: plan.videoCodec, bitrate: plan.videoBitrate, keyFrameInterval: 2 });
    output.addVideoTrack(video, { frameRate: rateToFps(rate) });
    const audio = plan.audioCodec ? new AudioSampleSource({ codec: plan.audioCodec, bitrate: plan.audioBitrate }) : null;
    if (audio) output.addAudioTrack(audio);

    const started = performance.now();
    let audioDone = 0; // project samples already encoded
    const totalSamples = Math.round((end * sampleRate) / TICKS_PER_SECOND);
    const mixPcm = pcm;
    const mixPitch = pitch;
    const addAudioUntil = async (tick: Ticks) => {
      if (!audio) return;
      const until = Math.min(totalSamples, Math.ceil((tick * sampleRate) / TICKS_PER_SECOND));
      while (audioDone < until) {
        const n = Math.min(sampleRate, totalSamples - audioDone);
        const t0 = (audioDone * TICKS_PER_SECOND) / sampleRate;
        const t1 = ((audioDone + n) * TICKS_PER_SECOND) / sampleRate;
        await Promise.all(neededAudio(p, mixPcm, t0, t1).map((r) => mixPcm.load(r.assetId, r.i0, r.i1)));
        // Pitched audio is required like any other: a failure fails the render, never plays unshifted.
        await mixPitch.prepare(p, t0, t1, true).catch((e: Error) => { throw new ExportError(`${e.message} The render was stopped.`); });
        const data = new Float32Array(n * 2);
        if (mixInto(p, mixPcm, audioDone, n, data.subarray(0, n), data.subarray(n), mixPitch)) throw new ExportError('Some audio could not be decoded or processed for export.');
        const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate, timestamp: audioDone / sampleRate });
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
    for (let i = 0; i < frameCount; i++) {
      aborted();
      const t = i * ft;
      await addAudioUntil(t + TICKS_PER_SECOND);
      const built = await buildFrame(p, t, library, frames, 'sequential', true);
      try {
        compositor.render(built.tracks, [width, height], 1);
      } finally {
        built.release();
      }
      if (compositor.lost) throw new ExportError('The graphics context was lost during export.');
      await video.add(t / TICKS_PER_SECOND, ft / TICKS_PER_SECOND);
      frames.releaseLanes(0, new Set(videoLayers(p, t + ft).flatMap((x) => x.layers.map((l) => l.event.id))));
      onProgress({ frame: i + 1, frames: frameCount, elapsedMs: performance.now() - started });
    }
    await addAudioUntil(end);
    aborted();
    await output.finalize();
    if (file) {
      await file.close();
      return null;
    }
    return new Blob([(target as BufferTarget).buffer!], { type: plan.container === 'mp4' ? 'video/mp4' : 'video/webm' });
  } catch (e) {
    if (output && output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
    if (file) await file.abort().catch(() => {});
    throw e;
  } finally {
    frames?.dispose();
    compositor?.dispose();
    pitch?.dispose();
    pcm?.clear();
  }
}
