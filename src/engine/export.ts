/**
 * Deterministic file rendering. Every frame is decoded exactly (no dropping,
 * full resolution) and drawn by its own compositor; audio comes from the same
 * mixer as playback. Output streams to a file when the browser allows it, so
 * long renders never accumulate in memory.
 */

import { AudioSample, AudioSampleSource, BufferTarget, CanvasSource, Mp4OutputFormat, Output, StreamTarget, WebMOutputFormat, canEncodeAudio, canEncodeVideo, type Target } from 'mediabunny';
import type { Project } from '../core/model.ts';
import { projectEnd } from '../core/model.ts';
import { videoLayers } from '../core/timeline.ts';
import { TICKS_PER_SECOND, frameTicks, rateToFps, type Ticks } from '../core/time.ts';
import { mixInto, neededAudio } from '../audio/mixer.ts';
import { PcmCache } from '../audio/pcm.ts';
import { FrameProvider } from '../media/frames.ts';
import type { MediaLibrary } from '../media/library.ts';
import { Compositor } from '../render/compositor.ts';
import { buildFrame } from './frame.ts';

export type Container = 'mp4' | 'webm';

export interface ExportPlan {
  container: Container;
  videoCodec: 'avc' | 'vp9' | 'vp8';
  audioCodec: 'aac' | 'opus' | null;
  videoBitrate: number;
  audioBitrate: number;
  notes: string[];
}

export class ExportError extends Error {}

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

/** Writes to a file chosen with the File System Access API, or returns null if unavailable. */
export async function pickExportFile(container: Container, suggestedName: string): Promise<FileSystemWritableFileStream | null> {
  const picker = (window as unknown as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  if (!picker) return null;
  const handle = await picker({
    suggestedName,
    types: [{ description: container === 'mp4' ? 'MP4 video' : 'WebM video', accept: container === 'mp4' ? { 'video/mp4': ['.mp4'] } : { 'video/webm': ['.webm'] } }],
  });
  return handle.createWritable();
}

/**
 * Renders the whole project. With `writable` the file is streamed to disk;
 * otherwise the result is returned as a Blob.
 */
export async function runExport(
  p: Project,
  library: MediaLibrary,
  plan: ExportPlan,
  writable: FileSystemWritableFileStream | null,
  onProgress: (pr: ExportProgress) => void,
  signal: AbortSignal,
): Promise<Blob | null> {
  const { width, height, rate, sampleRate } = p.settings;
  const end = projectEnd(p);
  if (end <= 0) throw new ExportError('The timeline is empty.');
  const ft = frameTicks(rate);
  const frameCount = Math.ceil(end / ft);
  const canvas = new OffscreenCanvas(width, height);
  const compositor = new Compositor(canvas);
  const frames = new FrameProvider(library);
  const pcm = new PcmCache(library);
  const target: Target = writable ? new StreamTarget(writable as unknown as WritableStream, { chunked: true }) : new BufferTarget();
  const output = new Output({
    format: plan.container === 'mp4' ? new Mp4OutputFormat({ fastStart: writable ? false : 'in-memory' }) : new WebMOutputFormat(),
    target,
  });
  const video = new CanvasSource(canvas, { codec: plan.videoCodec, bitrate: plan.videoBitrate, keyFrameInterval: 2 });
  output.addVideoTrack(video, { frameRate: rateToFps(rate) });
  const audio = plan.audioCodec ? new AudioSampleSource({ codec: plan.audioCodec, bitrate: plan.audioBitrate }) : null;
  if (audio) output.addAudioTrack(audio);

  const started = performance.now();
  let audioDone = 0; // project samples already encoded
  const totalSamples = Math.round((end * sampleRate) / TICKS_PER_SECOND);
  const addAudioUntil = async (tick: Ticks) => {
    if (!audio) return;
    const until = Math.min(totalSamples, Math.ceil((tick * sampleRate) / TICKS_PER_SECOND));
    while (audioDone < until) {
      const n = Math.min(sampleRate, totalSamples - audioDone);
      const t0 = (audioDone * TICKS_PER_SECOND) / sampleRate;
      const t1 = ((audioDone + n) * TICKS_PER_SECOND) / sampleRate;
      await Promise.all(neededAudio(p, pcm, t0, t1).map((r) => pcm.load(r.assetId, r.i0, r.i1)));
      const data = new Float32Array(n * 2);
      if (mixInto(p, pcm, audioDone, n, data.subarray(0, n), data.subarray(n))) throw new ExportError('Some audio could not be decoded for export.');
      const sample = new AudioSample({ data, format: 'f32-planar', numberOfChannels: 2, sampleRate, timestamp: audioDone / sampleRate });
      try {
        await audio.add(sample);
      } finally {
        sample.close();
      }
      audioDone += n;
    }
  };

  try {
    await output.start();
    for (let i = 0; i < frameCount; i++) {
      if (signal.aborted) throw new DOMException('Export canceled', 'AbortError');
      const t = i * ft;
      await addAudioUntil(t + TICKS_PER_SECOND);
      const built = await buildFrame(p, t, library, frames, 'sequential');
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
    await output.finalize();
    if (!writable) return new Blob([(target as BufferTarget).buffer!], { type: plan.container === 'mp4' ? 'video/mp4' : 'video/webm' });
    return null;
  } catch (e) {
    if (output.state === 'started' || output.state === 'pending') await output.cancel().catch(() => {});
    if (writable) await writable.abort().catch(() => {});
    throw e;
  } finally {
    frames.dispose();
    compositor.dispose();
  }
}
