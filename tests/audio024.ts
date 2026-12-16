/** Shared stand-ins for 0.2.4's audio tests: decoded sources from functions, and mixes split into blocks. */
import type { PcmCache } from '../src/audio/pcm.ts';
import { mixInto, newMeter, type MixMeter } from '../src/audio/mixer.ts';
import { addAsset, insertMedia } from '../src/core/edit.ts';
import { createProject, type Project } from '../src/core/model.ts';
import { asset, S } from './helpers.ts';

export const SR = 48000;

/** A PcmCache stand-in: each asset one whole chunk computed from `f(i)` (sample index at the asset's rate). */
export function pcmOf(sources: Record<string, { seconds: number; f: (i: number) => number; rate?: number }>): PcmCache {
  const chunks = new Map<string, { l: Float32Array; r: Float32Array; lastUsed: number }>();
  for (const [id, s] of Object.entries(sources)) {
    const n = Math.round((s.rate ?? SR) * s.seconds);
    const l = new Float32Array(n);
    for (let i = 0; i < n; i++) l[i] = s.f(i);
    chunks.set(id, { l, r: l, lastUsed: 0 });
  }
  return {
    rateOf: (id: string) => (sources[id] ? sources[id].rate ?? SR : 0),
    chunkAt: (id: string, i: number) => {
      const c = chunks.get(id);
      return c && i >= 0 && i < c.l.length ? { chunk: c, base: 0 } : null;
    },
  } as unknown as PcmCache;
}

/** A project with one audio track holding asset `a` (`seconds` long) at `at` seconds. */
export function oneEvent(seconds: number, at = 0): Project {
  let p = createProject();
  p = addAsset(p, asset('a', 'audio', seconds, { video: undefined, audio: { sampleRate: SR, channels: 1, codec: 'pcm' } }));
  return insertMedia(p, 'a', Math.round(at * S)).project;
}

/** Mixes [start, start + total) in blocks of the given sizes (cycled). */
export function mixBlocks(p: Project, pcm: PcmCache, start: number, total: number, blocks: number[], meter: MixMeter | null = null): [Float32Array, Float32Array] {
  const l = new Float32Array(total);
  const r = new Float32Array(total);
  let i = 0;
  let b = 0;
  while (i < total) {
    const n = Math.min(blocks[b++ % blocks.length], total - i);
    mixInto(p, pcm, start + i, n, l.subarray(i, i + n), r.subarray(i, i + n), null, null, meter);
    i += n;
  }
  return [l, r];
}

export const mix = (p: Project, pcm: PcmCache, start: number, total: number) => mixBlocks(p, pcm, start, total, [total]);

export const maxDiff = (a: Float32Array, b: Float32Array): number => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };
export const rms = (x: Float32Array, a = 0, b = x.length): number => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, b - a)); };
export const peak = (x: Float32Array, a = 0, b = x.length): number => { let m = 0; for (let i = a; i < b; i++) m = Math.max(m, Math.abs(x[i])); return m; };
export { newMeter };
