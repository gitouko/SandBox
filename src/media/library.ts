/**
 * Local media: probing imported files, holding their decoders, thumbnails
 * and waveform peaks. Files are read in place (never uploaded or copied) and
 * only the byte ranges a decoder asks for are loaded.
 */

import { ADTS, AudioSampleSink, BlobSource, FLAC, Input, MATROSKA, MP3, MP4, OGG, QTFF, VideoSampleSink, WAVE, WEBM, type InputAudioTrack, type InputVideoTrack } from 'mediabunny';
import type { Asset, Id } from '../core/model.ts';
import { newId } from '../core/model.ts';
import { type Ticks, secondsToTicks } from '../core/time.ts';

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
export interface ProbedMedia {
  asset: Asset;
  media: LoadedMedia;
  warnings: string[];
  /** AAC sound whose file does not state the silence its encoder put first (`AudioInfo.lead`). */
  unstatedLead?: boolean;
  /** Streams the file has that this browser cannot decode (0.3.2), named for the person (`codecLabel`). */
  undecodable?: { video?: string; audio?: string };
}

const CODEC_NAMES: Record<string, string> = {
  avc: 'H.264 (AVC)', hevc: 'HEVC (H.265)', vp8: 'VP8', vp9: 'VP9', av1: 'AV1', prores: 'ProRes',
  aac: 'AAC', opus: 'Opus', mp3: 'MP3', vorbis: 'Vorbis', flac: 'FLAC', ac3: 'AC-3', eac3: 'E-AC-3', alaw: 'A-law', ulaw: 'μ-law',
};
/** HEVC's general_profile_idc, the second field of its codec string (ISO/IEC 14496-15 annex E). */
const HEVC_PROFILES: Record<string, string> = { 1: 'Main', 2: 'Main 10', 3: 'Main Still Picture', 4: 'Range Extensions: 4:2:2, 4:4:4 or 12-bit' };

/**
 * A stream's codec as a person would name it, with the HEVC profile and the exact codec string the
 * browser was asked about ("HEVC (H.265) Main 10, hvc1.2.4.L93.B0"). Whether a browser decodes HEVC
 * depends on the profile, the computer's hardware and the browser, so a report needs all three.
 */
export function codecLabel(codec: string | null | undefined, params: string | null | undefined): string {
  const name = codec ? CODEC_NAMES[codec] ?? (codec.startsWith('pcm') ? 'PCM' : codec) : 'an unknown codec';
  const profile = codec === 'hevc' && params ? HEVC_PROFILES[/^(?:hev1|hvc1)\.[ABC]?(\d+)\./.exec(params)?.[1] ?? ''] : undefined;
  return `${name}${profile ? ` ${profile}` : ''}${params && params !== codec ? `, ${params}` : ''}`;
}

async function trackLabel(track: InputVideoTrack | InputAudioTrack): Promise<string> {
  let params: string | null = null;
  try { params = await track.getCodecParameterString(); } catch { /* the name alone */ }
  return codecLabel(track.codec, params);
}

export async function probeFile(file: File, id: Id = newId()): Promise<ProbedMedia> {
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
    const undecodable: NonNullable<ProbedMedia['undecodable']> = {};
    if (video && !(await video.canDecode())) {
      undecodable.video = await trackLabel(video);
      video = undefined;
    }
    if (audio && !(await audio.canDecode())) {
      undecodable.audio = await trackLabel(audio);
      audio = undefined;
    }
    // Said once, with what was kept: a file whose picture cannot be decoded is not imported as if it were whole.
    const convert = 'Converting it on your computer to H.264 video with AAC sound in an MP4 file usually works everywhere.';
    if (!video && !audio) {
      const what = [undecodable.video && `its ${undecodable.video} video`, undecodable.audio && `its ${undecodable.audio} audio`].filter(Boolean).join(' or ');
      throw new ImportError(`${file.name}: this browser cannot decode ${what}. ${convert}`);
    }
    if (undecodable.video) warnings.push(`${file.name}: only its sound can be used. This browser cannot decode its ${undecodable.video} video. ${convert}`);
    if (undecodable.audio) warnings.push(`${file.name}: only its picture can be used. This browser cannot decode its ${undecodable.audio} audio.`);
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
      const own = secondsToTicks(await video.computeDuration());
      if (own > 0) asset.video.duration = own;
    }
    if (audio) asset.audio = { sampleRate: audio.sampleRate, channels: audio.numberOfChannels, codec: audio.codec ?? 'unknown' };
    const videoStart = video ? await video.getFirstTimestamp() : undefined;
    // A stated delay (edit list, iTunes gapless information) puts the first samples before time 0.
    const unstatedLead = audio?.codec === 'aac' && (await audio.getFirstTimestamp()) >= 0;
    return { asset, media: { file, input, video, videoStart, audio }, warnings, ...(unstatedLead ? { unstatedLead } : {}), ...(undecodable.video || undecodable.audio ? { undecodable } : {}) };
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
  /** The physical source: the file the logical media entries bound to it read. */
  media: LoadedMedia;
  /** Distinguishes successive attachments, so results computed for older media are discarded. */
  generation: number;
  thumb: Promise<void> | null;
  thumbReady: ImageBitmap | null;
  peaks: Promise<void> | null;
  peaksReady: Peaks | null;
}

/**
 * The physical identity of an asset's media: its size and content fingerprint
 * (null for an unresolved native asset, whose file is not known yet). Logical
 * media entries with the same identity read one physical source.
 */
export function physicalKey(a: Pick<Asset, 'size' | 'fingerprint' | 'unresolved'>): string | null {
  return a.unresolved || !a.fingerprint ? null : `f:${a.size}:${a.fingerprint}`;
}

/**
 * Runtime handles of the project's media and the data derived from them.
 *
 * Two levels (0.2.1): logical media entries (the project's assets, each with
 * its own id, Media FX and looping) are bound to physical sources (opened
 * files, keyed by `physicalKey`). Entries bound to the same file share its
 * decoder input, thumbnail, waveform and, through `resource`, the decoded
 * frames and samples the caches keep; they never share editing state.
 *
 * Thumbnails and peaks belong to one attachment of a source: attaching or
 * dropping it discards them (closing bitmaps) and any computation still
 * running for the previous media. A source no entry is bound to any more
 * (a replacement that undo may bring back) stays open until the project is
 * closed or the entries using it are removed. Offline entries cache nothing.
 */
export class MediaLibrary {
  private sources = new Map<string, Entry>();
  private bound = new Map<Id, string>();
  private generations = 0;
  /** Changes whenever some entry may read something else than before (0.3.4): a cheap test for what was looked up earlier. */
  epoch = 0;
  /** Called when media attaches or detaches and when a thumbnail or waveform becomes ready. */
  onChange: ((id: Id) => void) | null = null;

  /** The physical source `id` reads: an asset id (through its binding) or a source key. */
  private entry(id: Id): Entry | undefined {
    const key = this.bound.get(id);
    return key ? this.sources.get(key) : this.sources.get(id);
  }

  get(id: Id): LoadedMedia | undefined {
    return this.entry(id)?.media;
  }

  /** What the attached media says of its own timing: its picture's length, and whether an AAC sound leaves its encoder's silence unstated. */
  async timingOf(id: Id): Promise<{ videoDuration?: Ticks; unstatedLead?: boolean } | null> {
    const m = this.get(id);
    if (!m || m.image) return null;
    const out: { videoDuration?: Ticks; unstatedLead?: boolean } = {};
    if (m.video) { const own = secondsToTicks(await m.video.computeDuration()); if (own > 0) out.videoDuration = own; }
    if (m.audio?.codec === 'aac' && (await m.audio.getFirstTimestamp()) >= 0) out.unstatedLead = true;
    return out;
  }

  has(id: Id): boolean {
    return !!this.entry(id);
  }

  /** Identity of the media currently attached to `id`; 0 when offline. */
  generation(id: Id): number {
    return this.entry(id)?.generation ?? 0;
  }

  /**
   * The key decoded data of `id` is cached under: its physical source, so
   * entries reading one file share decoded frames and samples (the asset id
   * itself when offline).
   */
  resource(id: Id): Id {
    return this.bound.get(id) ?? id;
  }

  /** Asset ids bound to a physical source (grouped Project Media). */
  boundTo(key: string): Id[] {
    return [...this.bound].filter(([, k]) => k === key).map(([id]) => id);
  }

  /**
   * Binds `id` to the physical source `key`, attaching `media` for it. When
   * the source is already open, `media` is redundant and closed: the entry
   * shares the open one. Without a key the entry gets a source of its own.
   */
  attach(id: Id, media: LoadedMedia, key = `a:${id}`): void {
    const open = this.sources.get(key);
    if (open) {
      if (open.media !== media) closeMedia(media);
    } else {
      this.epoch++; this.sources.set(key, { media, generation: ++this.generations, thumb: null, thumbReady: null, peaks: null, peaksReady: null });
    }
    const was = this.bound.get(id);
    this.epoch++; this.bound.set(id, key);
    if (was && was !== key && !this.boundTo(was).length && !was.startsWith('f:')) this.drop(was);
    this.onChange?.(id);
  }

  /** Whether a physical source is open (it may serve an entry later, e.g. after undo). */
  isOpen(key: string): boolean {
    return this.sources.has(key);
  }

  /**
   * Follows the project's bindings: each asset reads the open source of its
   * identity, or is offline. Undo and redo of a replacement change identities
   * without attaching anything; this keeps the bindings in step.
   */
  sync(assets: Readonly<Record<Id, Asset>>): void {
    let changed = false;
    for (const a of Object.values(assets)) {
      const key = physicalKey(a);
      const was = this.bound.get(a.id);
      if (key && this.sources.has(key)) {
        if (was !== key) { this.bound.set(a.id, key); changed = true; }
      } else if (was && was.startsWith('f:')) {
        this.epoch++; this.bound.delete(a.id);
        changed = true;
      }
    }
    if (changed) this.onChange?.('');
  }

  /** Unbinds `id`; its source closes when no other entry reads it. */
  release(id: Id): void {
    const key = this.bound.get(id);
    if (!key) return;
    this.epoch++; this.bound.delete(id);
    if (!this.boundTo(key).length) this.drop(key);
    this.onChange?.(id);
  }

  private drop(key: string): boolean {
    const e = this.sources.get(key);
    if (!e) return false;
    this.epoch++; this.sources.delete(key);
    closeMedia(e.media);
    e.thumbReady?.close();
    e.thumbReady = null;
    e.peaksReady = null;
    return true;
  }

  clear(): void {
    for (const key of [...this.sources.keys()]) this.drop(key);
    const ids = [...this.bound.keys()];
    this.epoch++; this.bound.clear();
    for (const id of ids) this.onChange?.(id);
  }

  /**
   * A small poster frame, or null until it is ready (`onChange` fires then).
   * The bitmap stays owned by the library: draw it right away, don't keep it.
   */
  thumbnail(id: Id): ImageBitmap | null {
    const e = this.entry(id);
    if (!e) return null;
    e.thumb ??= this.makeThumbnail(e).then((bmp) => {
      if (![...this.sources.values()].includes(e)) { bmp?.close(); return; }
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
    const e = this.entry(id);
    if (!e) return null;
    e.peaks ??= this.computePeaks(e).then((peaks) => {
      if (!peaks || ![...this.sources.values()].includes(e)) return;
      e.peaksReady = peaks;
      this.onChange?.(id);
    }, (err) => console.warn('Waveform failed', err));
    return e.peaksReady;
  }

  private async computePeaks(e: Entry): Promise<Peaks | null> {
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
      if (![...this.sources.values()].includes(e)) return null;
    }
    return { rate, data };
  }
}

/** Closes what a probe opened (decoder input, image). */
export function closeMedia(media: LoadedMedia): void {
  media.input?.dispose();
  media.image?.close();
}
