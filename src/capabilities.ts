/**
 * What this browser can do (0.3.0), measured rather than guessed from its name. The editor needs a
 * few capabilities to open at all (`required`); others decide which formats can be read or written
 * and how files are saved (`probe`, asynchronous, run after the workspace is up). The result feeds the
 * Settings window, Help › Reference and the diagnostics of a bug report.
 */

import { canEncodeAudio, canEncodeVideo } from 'mediabunny';
import { hasWebGl2 } from './render/programs.ts';

export interface Requirement { id: string; label: string; ok: boolean }

/** What the editor needs. Without WebGL 2 it opens since 0.3.4 (no pictures, no video renders; projects can be opened, edited and saved). */
export function required(): Requirement[] {
  const gl = typeof document !== 'undefined' && hasWebGl2();
  return [
    { id: 'secure', label: 'a secure origin (https:// or localhost)', ok: typeof window !== 'undefined' && window.isSecureContext },
    { id: 'webcodecs', label: 'WebCodecs (video and audio decoding)', ok: typeof VideoDecoder !== 'undefined' && typeof AudioDecoder !== 'undefined' },
    { id: 'webgl2', label: 'WebGL 2 (GPU compositing)', ok: gl },
    { id: 'audioworklet', label: 'AudioWorklet (audio playback)', ok: typeof AudioWorkletNode !== 'undefined' },
    { id: 'offscreencanvas', label: 'OffscreenCanvas (rendering and snapshots)', ok: typeof OffscreenCanvas !== 'undefined' },
    { id: 'indexeddb', label: 'IndexedDB (settings and autosave; optional)', ok: typeof indexedDB !== 'undefined' },
  ];
}

export const missingRequired = (r: Requirement[] = required()): Requirement[] => r.filter((x) => !x.ok && x.id !== 'indexeddb' && x.id !== 'webgl2');

export type Support = 'yes' | 'no' | 'unknown';
export interface Probe { group: 'Decode' | 'Encode' | 'Files' | 'Other'; label: string; support: Support; note?: string }

const VIDEO_DECODE: [string, string][] = [['H.264 (AVC)', 'avc1.640028'], ['H.265 (HEVC)', 'hvc1.1.6.L93.B0'], ['VP8', 'vp8'], ['VP9', 'vp09.00.10.08'], ['AV1', 'av01.0.04M.08']];
const AUDIO_DECODE: [string, string][] = [['AAC', 'mp4a.40.2'], ['MP3', 'mp3'], ['Opus', 'opus'], ['Vorbis', 'vorbis'], ['FLAC', 'flac']];

async function decodesVideo(codec: string): Promise<Support> {
  try { return (await VideoDecoder.isConfigSupported({ codec, codedWidth: 1280, codedHeight: 720 })).supported ? 'yes' : 'no'; } catch { return 'no'; }
}

async function decodesAudio(codec: string): Promise<Support> {
  // FLAC and Vorbis need their codec description to be configured; the probe asks with a plain
  // configuration, so a "no" there may only mean "not without one".
  try { return (await AudioDecoder.isConfigSupported({ codec, sampleRate: 48000, numberOfChannels: 2 })).supported ? 'yes' : 'no'; } catch { return 'unknown'; }
}

const yes = (b: boolean): Support => (b ? 'yes' : 'no');

let probed: Promise<Probe[]> | null = null;

/** Measures formats and file access once per page (later calls share the result). */
export function probe(): Promise<Probe[]> {
  probed ??= (async () => {
    const out: Probe[] = [];
    const hasCodecs = typeof VideoDecoder !== 'undefined' && typeof AudioDecoder !== 'undefined';
    for (const [label, codec] of VIDEO_DECODE) out.push({ group: 'Decode', label: `${label} video`, support: hasCodecs ? await decodesVideo(codec) : 'no' });
    for (const [label, codec] of AUDIO_DECODE) out.push({ group: 'Decode', label: `${label} audio`, support: hasCodecs ? await decodesAudio(codec) : 'no' });
    const video = { width: 1920, height: 1080, bitrate: 8e6 };
    const audio = { numberOfChannels: 2, sampleRate: 48000, bitrate: 192_000 };
    const enc = async (f: () => Promise<boolean>): Promise<Support> => { try { return yes(await f()); } catch { return 'no'; } };
    out.push({ group: 'Encode', label: 'H.264 video (MP4)', support: await enc(() => canEncodeVideo('avc', video)) });
    out.push({ group: 'Encode', label: 'AAC audio (MP4)', support: await enc(() => canEncodeAudio('aac', audio)), note: 'Without it, MP4 renders carry Opus audio' });
    out.push({ group: 'Encode', label: 'Opus audio', support: await enc(() => canEncodeAudio('opus', audio)) });
    out.push({ group: 'Encode', label: 'FLAC audio', support: await enc(() => canEncodeAudio('flac', { numberOfChannels: 2, sampleRate: 48000 })) });
    out.push({ group: 'Encode', label: 'WAV audio', support: 'yes', note: 'Written by SandBox itself' });
    const w = window as unknown as Record<string, unknown>;
    out.push({ group: 'Files', label: 'Save straight to a chosen file', support: yes(typeof w.showSaveFilePicker === 'function'), note: 'Otherwise files are downloaded when finished' });
    out.push({ group: 'Files', label: 'Open files with a file picker that remembers them', support: yes(typeof w.showOpenFilePicker === 'function'), note: 'Otherwise media is located again after a reload' });
    out.push({ group: 'Files', label: 'Large renders written to disk while rendering', support: await opfsWritable(), note: 'Otherwise a render is held in memory until it is downloaded' });
    out.push({ group: 'Other', label: 'Copy snapshots to the clipboard', support: yes(typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write) });
    out.push({ group: 'Other', label: 'Persistent storage on request', support: yes(!!navigator.storage?.persist) });
    out.push({ group: 'Other', label: 'Tabs recognize each other\'s autosaves', support: yes(!!(navigator as Navigator & { locks?: unknown }).locks) });
    return out;
  })();
  return probed;
}

/** Whether the origin private file system takes streamed writes here (Chrome 86, Firefox 111, Safari 26). */
export async function opfsWritable(): Promise<Support> {
  try {
    const root = await navigator.storage?.getDirectory?.();
    if (!root) return 'no';
    const fh = await root.getFileHandle('.sandbox-probe', { create: true });
    const ok = typeof (fh as FileSystemFileHandle & { createWritable?: unknown }).createWritable === 'function';
    await root.removeEntry('.sandbox-probe').catch(() => {});
    return yes(ok);
  } catch {
    return 'no';
  }
}

/** Support level for the record and the Welcome window: everything the editor uses, or what is limited. */
export function limitations(probes: Probe[]): string[] {
  const no = (label: string) => probes.some((p) => p.label === label && p.support === 'no');
  const out: string[] = [];
  if (no('H.264 video (MP4)')) out.push('MP4 renders: this browser cannot encode H.264 video (WAV and FLAC audio renders may still work).');
  if (no('AAC audio (MP4)')) out.push('MP4 renders use Opus audio here, not AAC: some players (and VEGAS) may not read it.');
  if (no('H.264 (AVC) video')) out.push('H.264 video cannot be decoded here: most MP4 media will not play.');
  if (no('AAC audio')) out.push('AAC audio cannot be decoded here: the sound of most MP4 media will be missing.');
  if (no('Save straight to a chosen file')) out.push('Projects and renders are downloaded instead of saved to a chosen file.');
  if (no('Open files with a file picker that remembers them')) out.push('Media must be located again after reloading the page.');
  return out;
}
