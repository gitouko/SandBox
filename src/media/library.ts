/**
 * Local media: probing imported files, holding their decoders, thumbnails
 * and waveform peaks. Files are read in place (never uploaded or copied) and
 * only the byte ranges a decoder asks for are loaded.
 */

import { ADTS, AudioSampleSink, BlobSource, FLAC, Input, MATROSKA, MP3, MP4, OGG, QTFF, VideoSampleSink, WAVE, WEBM, type InputAudioTrack, type InputVideoTrack } from 'mediabunny';
import type { Asset, Id } from '../core/model.ts';
import { newId } from '../core/model.ts';
import { secondsToTicks } from '../core/time.ts';

/** Local file containers SandBox opens; streaming formats (HLS, MPEG-TS) are left out of the bundle. */
const FORMATS = [MP4, QTFF, WEBM, MATROSKA, MP3, WAVE, ADTS, OGG, FLAC];

const IMAGE_TYPES = /^image\/(png|jpeg|webp|gif|bmp|avif)$/;
const IMAGE_EXT = /\.(png|jpe?g|webp|gif|bmp|avif)$/i;

export class ImportError extends Error {}

export interface LoadedMedia {
  file: File;
  input?: Input;
  video?: InputVideoTrack;
  /** Timestamp (seconds) of the first video frame; the source shows nothing before it. */
  videoStart?: number;
  audio?: InputAudioTrack;
  image?: ImageBitmap;
}

/**
 * Content identity for relinking: SHA-256 over the size and the first and last
 * MiB (the whole file below 2 MiB). It is a partial-content identity: two
 * files of equal size that differ only in their middle get the same value.
 */
export async function fingerprint(file: File): Promise<string> {
  const part = 1 << 20;
  const head = await file.slice(0, part).arrayBuffer();
  const tail = file.size > part ? await file.slice(Math.max(part, file.size - part)).arrayBuffer() : new ArrayBuffer(0);
  const data = new Uint8Array(16 + head.byteLength + tail.byteLength);
  new DataView(data.buffer).setFloat64(0, file.size);
  data.set(new Uint8Array(head), 16);
  data.set(new Uint8Array(tail), 16 + head.byteLength);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, '0')).join('');
}

function isImage(file: File): boolean {
  return IMAGE_TYPES.test(file.type) || (!file.type && IMAGE_EXT.test(file.name));
}

/** Opens a file and describes it. Codec support is checked against the actual stream configuration. */
export async function probeFile(file: File, id: Id = newId()): Promise<{ asset: Asset; media: LoadedMedia; warnings: string[] }> {
  const base = { id, name: file.name, size: file.size, lastModified: file.lastModified, fingerprint: await fingerprint(file) };
  const warnings: string[] = [];
  if (isImage(file)) {
    let image: ImageBitmap;
    try {
      // Premultiplied, because WebGL ignores its unpack premultiply flag for ImageBitmaps
      // and the compositor works in premultiplied alpha.
      image = await createImageBitmap(file, { premultiplyAlpha: 'premultiply' });
    } catch {
      throw new ImportError(`${file.name}: the image could not be decoded.`);
    }
    const ext = file.type.split('/')[1] ?? file.name.split('.').pop() ?? 'image';
    return {
      asset: { ...base, kind: 'image', duration: 0, video: { width: image.width, height: image.height, codec: ext, fps: 0, rotation: 0 } },
      media: { file, image },
      warnings,
    };
  }

  const input = new Input({ source: new BlobSource(file), formats: FORMATS });
  try {
    let formatName: string;
    try {
      formatName = (await input.getFormat()).name;
    } catch {
      throw new ImportError(`${file.name}: unsupported or unrecognized file format.`);
    }
    let video = (await input.getPrimaryVideoTrack()) ?? undefined;
    let audio = (await input.getPrimaryAudioTrack()) ?? undefined;
    if (!video && !audio) throw new ImportError(`${file.name}: no video or audio stream found (${formatName}).`);
    if (video && !(await video.canDecode())) {
      warnings.push(`${file.name}: this browser cannot decode its video (${video.codec ?? 'unknown codec'}).`);
      video = undefined;
    }
    if (audio && !(await audio.canDecode())) {
      warnings.push(`${file.name}: this browser cannot decode its audio (${audio.codec ?? 'unknown codec'}).`);
      audio = undefined;
    }
    if (!video && !audio) throw new ImportError(warnings.join(' '));
    const duration = secondsToTicks(await input.computeDuration());
    if (duration <= 0) throw new ImportError(`${file.name}: the file reports no duration.`);
    const asset: Asset = { ...base, kind: video ? 'video' : 'audio', duration };
    if (video) {
      let fps = 0;
      try {
        fps = (await video.computeFrameRateMetrics()).bestGuessFrameRate ?? 0;
      } catch { /* frame rate is informational */ }
      asset.video = {
        width: await video.getDisplayWidth(),
        height: await video.getDisplayHeight(),
        codec: video.codec ?? 'unknown',
        fps,
        rotation: (await video.getRotation()) as 0 | 90 | 180 | 270,
      };
    }
    if (audio) asset.audio = { sampleRate: audio.sampleRate, channels: audio.numberOfChannels, codec: audio.codec ?? 'unknown' };
    const videoStart = video ? await video.getFirstTimestamp() : undefined;
    return { asset, media: { file, input, video, videoStart, audio }, warnings };
  } catch (e) {
    input.dispose();
    throw e;
  }
}

export interface Peaks {
  /** Peaks per second. */
  rate: number;
  /** Interleaved min/max per bucket, -1..1. */
  data: Float32Array;
}

interface Entry {
  media: LoadedMedia;
  /** Distinguishes successive attachments of one asset, so results computed for older media are discarded. */
  generation: number;
  thumb: Promise<void> | null;
  thumbReady: ImageBitmap | null;
  peaks: Promise<void> | null;
  peaksReady: Peaks | null;
}

/**
 * Runtime handles of the project's assets and the data derived from them.
 * Thumbnails and peaks belong to one attachment of an asset: attaching or
 * releasing media discards them (closing bitmaps) and any computation still
 * running for the previous media. Offline assets cache nothing, so a request
 * made before media reconnects simply runs again afterwards.
 */
export class MediaLibrary {
  private entries = new Map<Id, Entry>();
  private generations = 0;
  /** Called when media attaches or detaches and when a thumbnail or waveform becomes ready. */
  onChange: ((id: Id) => void) | null = null;

  get(id: Id): LoadedMedia | undefined {
    return this.entries.get(id)?.media;
  }

  has(id: Id): boolean {
    return this.entries.has(id);
  }

  /** Identity of the media currently attached to `id`; 0 when offline. */
  generation(id: Id): number {
    return this.entries.get(id)?.generation ?? 0;
  }

  attach(id: Id, media: LoadedMedia): void {
    this.drop(id);
    this.entries.set(id, { media, generation: ++this.generations, thumb: null, thumbReady: null, peaks: null, peaksReady: null });
    this.onChange?.(id);
  }

  release(id: Id): void {
    if (this.drop(id)) this.onChange?.(id);
  }

  private drop(id: Id): boolean {
    const e = this.entries.get(id);
    if (!e) return false;
    this.entries.delete(id);
    e.media.input?.dispose();
    e.media.image?.close();
    e.thumbReady?.close();
    e.thumbReady = null;
    e.peaksReady = null;
    return true;
  }

  clear(): void {
    for (const id of [...this.entries.keys()]) this.release(id);
  }

  /**
   * A small poster frame, or null until it is ready (`onChange` fires then).
   * The bitmap stays owned by the library: draw it right away, don't keep it.
   */
  thumbnail(id: Id): ImageBitmap | null {
    const e = this.entries.get(id);
    if (!e) return null;
    e.thumb ??= this.makeThumbnail(e).then((bmp) => {
      if (this.entries.get(id) !== e) { bmp?.close(); return; }
      e.thumbReady = bmp;
      if (bmp) this.onChange?.(id);
    }, (err) => console.warn('Thumbnail failed', err));
    return e.thumbReady;
  }

  private async makeThumbnail(e: Entry): Promise<ImageBitmap | null> {
    const m = e.media;
    const w = 160;
    const h = 90;
    const canvas = new OffscreenCanvas(w, h);
    const g = canvas.getContext('2d')!;
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    const fit = (sw: number, sh: number) => {
      const k = Math.min(w / sw, h / sh);
      return [(w - sw * k) / 2, (h - sh * k) / 2, sw * k, sh * k] as const;
    };
    if (m.image) {
      g.drawImage(m.image, ...fit(m.image.width, m.image.height));
    } else if (m.video) {
      const sink = new VideoSampleSink(m.video);
      const first = await m.video.getFirstTimestamp();
      const sample = await sink.getSample(first + Math.min(1, (await m.video.computeDuration()) * 0.1));
      if (!sample) return null;
      sample.draw(g, ...fit(sample.displayWidth, sample.displayHeight));
      sample.close();
    } else {
      return null;
    }
    return canvas.transferToImageBitmap();
  }

  /** Waveform peaks, or null until computed in the background (`onChange` fires then). */
  waveform(id: Id): Peaks | null {
    const e = this.entries.get(id);
    if (!e) return null;
    e.peaks ??= this.computePeaks(id, e).then((peaks) => {
      if (!peaks || this.entries.get(id) !== e) return;
      e.peaksReady = peaks;
      this.onChange?.(id);
    }, (err) => console.warn('Waveform failed', err));
    return e.peaksReady;
  }

  private async computePeaks(id: Id, e: Entry): Promise<Peaks | null> {
    const audio = e.media.audio;
    if (!audio) return null;
    const rate = 200;
    const duration = await audio.computeDuration();
    const buckets = Math.ceil(duration * rate) + 1;
    const data = new Float32Array(buckets * 2);
    const sink = new AudioSampleSink(audio);
    let scratch = new Float32Array(0);
    for await (const sample of sink.samples()) {
      const n = sample.numberOfFrames;
      const sr = sample.sampleRate;
      for (let ch = 0; ch < Math.min(2, sample.numberOfChannels); ch++) {
        if (scratch.length < n) scratch = new Float32Array(n);
        sample.copyTo(scratch, { planeIndex: ch, format: 'f32-planar' });
        for (let i = 0; i < n; i++) {
          const b = Math.floor((sample.timestamp + i / sr) * rate);
          if (b < 0 || b >= buckets) continue;
          const v = scratch[i];
          if (v < data[b * 2]) data[b * 2] = v;
          if (v > data[b * 2 + 1]) data[b * 2 + 1] = v;
        }
      }
      sample.close();
      // Leaving the loop ends the decode; the media was replaced or released.
      if (this.entries.get(id) !== e) return null;
    }
    return { rate, data };
  }
}
