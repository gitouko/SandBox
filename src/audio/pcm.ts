/**
 * Decoded audio in bounded chunks at each file's native sample rate.
 * Playback and export request the ranges they need ahead of time; the mixer
 * reads only chunks already resident (missing chunks play as silence and are
 * requested). Least recently used chunks are evicted beyond the budget.
 * Chunks belong to one attachment of an asset's media (its generation), so a
 * relinked file never plays audio decoded from the previous one.
 */

import { AudioSampleSink } from 'mediabunny';
import type { Id } from '../core/model.ts';
import type { MediaLibrary } from '../media/library.ts';

const CHUNK_SECONDS = 4;
/** About 3 minutes of stereo 48 kHz audio. */
const BUDGET_SAMPLES = 48000 * 180;
/**
 * Chunks read this recently are in use by the mix in progress and are never
 * evicted: past the budget, many simultaneous sources would otherwise evict
 * each other's current audio and play dropouts. The budget is exceeded only
 * by what is actually playing.
 */
const IN_USE_MS = 2000;

interface Chunk {
  l: Float32Array;
  r: Float32Array;
  lastUsed: number;
}

export class PcmCache {
  private chunks = new Map<string, Chunk>();
  private loading = new Map<string, Promise<void>>();
  private sinks = new Map<Id, { generation: number; sink: AudioSampleSink }>();
  private resident = 0;
  private readonly library: MediaLibrary;

  constructor(library: MediaLibrary) {
    this.library = library;
  }

  rateOf(assetId: Id): number {
    return this.library.get(assetId)?.audio?.sampleRate ?? 0;
  }

  private chunkLength(rate: number): number {
    return rate * CHUNK_SECONDS;
  }

  /** Ensures chunks covering native sample frames [i0, i1) are loaded. */
  load(asset: Id, i0: number, i1: number): Promise<void> {
    // Decoded samples belong to the physical source, shared by the entries that read it.
    const assetId = this.library.resource(asset);
    const rate = this.rateOf(assetId);
    if (!rate) return Promise.resolve();
    const len = this.chunkLength(rate);
    const jobs: Promise<void>[] = [];
    for (let c = Math.max(0, Math.floor(i0 / len)); c * len < i1; c++) jobs.push(this.loadChunk(assetId, c, rate));
    return Promise.all(jobs).then(() => {});
  }

  private key(assetId: Id, index: number, generation = this.library.generation(assetId)): string {
    return `${this.library.resource(assetId)}@${generation}:${index}`;
  }

  private loadChunk(assetId: Id, index: number, rate: number): Promise<void> {
    const key = this.key(assetId, index);
    const have = this.chunks.get(key);
    if (have) { have.lastUsed = performance.now(); return Promise.resolve(); }
    let p = this.loading.get(key);
    if (!p) {
      p = this.decode(assetId, index, rate)
        .catch((e) => console.warn('Audio decode failed', e))
        .finally(() => this.loading.delete(key));
      this.loading.set(key, p);
    }
    return p;
  }

  private async decode(assetId: Id, index: number, rate: number): Promise<void> {
    const track = this.library.get(assetId)?.audio;
    if (!track) return;
    const generation = this.library.generation(assetId);
    let entry = this.sinks.get(assetId);
    if (entry?.generation !== generation) { entry = { generation, sink: new AudioSampleSink(track) }; this.sinks.set(assetId, entry); }
    const sink = entry.sink;
    const len = this.chunkLength(rate);
    const start = index * len;
    const l = new Float32Array(len);
    const r = new Float32Array(len);
    let scratch = new Float32Array(0);
    for await (const s of sink.samples(start / rate, (start + len) / rate)) {
      const n = s.numberOfFrames;
      if (scratch.length < n) scratch = new Float32Array(n);
      // Native rates come from the container; positions are whole samples.
      const at = Math.round(s.timestamp * rate) - start;
      const channels = s.numberOfChannels;
      for (let ch = 0; ch < Math.min(2, channels); ch++) {
        s.copyTo(scratch, { planeIndex: ch, format: 'f32-planar' });
        const dst = ch === 0 ? l : r;
        for (let i = Math.max(0, -at); i < n && at + i < len; i++) dst[at + i] = scratch[i];
      }
      if (channels === 1) r.set(l.subarray(Math.max(0, at), Math.min(len, at + n)), Math.max(0, at));
      s.close();
    }
    if (this.library.generation(assetId) !== generation) return;
    this.chunks.set(this.key(assetId, index, generation), { l, r, lastUsed: performance.now() });
    this.resident += len;
    this.evict();
  }

  private evict(): void {
    if (this.resident <= BUDGET_SAMPLES) return;
    const sorted = [...this.chunks.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed);
    const now = performance.now();
    for (const [key, c] of sorted) {
      if (this.resident <= BUDGET_SAMPLES || now - c.lastUsed < IN_USE_MS) break;
      this.chunks.delete(key);
      this.resident -= c.l.length;
    }
  }

  /** Stereo sample at native frame i, or null when its chunk is not resident. */
  chunkAt(assetId: Id, i: number, rate: number): { chunk: Chunk; base: number } | null {
    const len = this.chunkLength(rate);
    const index = Math.floor(i / len);
    const c = this.chunks.get(this.key(assetId, index));
    if (!c) return null;
    c.lastUsed = performance.now();
    return { chunk: c, base: index * len };
  }

  clear(): void {
    this.chunks.clear();
    this.sinks.clear();
    this.resident = 0;
  }

  forget(asset: Id): void {
    const assetId = this.library.resource(asset);
    for (const [key, c] of this.chunks) if (key.startsWith(`${assetId}@`)) { this.chunks.delete(key); this.resident -= c.l.length; }
    this.sinks.delete(assetId);
  }
}
