/**
 * Development-side half of the reference comparisons (0.2.7): draws frames and mixes sound of a
 * native VEGAS project, or a `.sbx`, with one clip standing for its media, through the same engine as
 * the preview and the export, and tells which events and settings make a frame. Driven by
 * `tests/e2e/compare_reference.py`; nothing here is part of the app.
 */
import { resolveAsset, setAssetLead, setAssetLoop } from '../../src/core/edit.ts';
import { animTime, mediaTime, projectEnd, sourceSize, sourceTime, velocityOf, type Project, type VideoEvent } from '../../src/core/model.ts';
import { velocityAt } from '../../src/core/velocity.ts';
import { panAt, placement } from '../../src/core/pancrop.ts';
import { parseProject } from '../../src/core/projectFile.ts';
import { videoLayers, videoTree, type TrackLayers } from '../../src/core/timeline.ts';
import { TICKS_PER_SECOND, frameStart, ticksToSeconds, type Rate, type Ticks } from '../../src/core/time.ts';
import { importVeg } from '../../src/core/veg/import.ts';
import { readVeg } from '../../src/core/veg/read.ts';
import { PcmCache } from '../../src/audio/pcm.ts';
import { PitchCache, workerBackend } from '../../src/audio/pitch.ts';
import { EventFxCache } from '../../src/audio/eventFx.ts';
import { mixInto, mixTracks, neededAudio, prepareRange } from '../../src/audio/mixer.ts';
import { buildFrame } from '../../src/engine/frame.ts';
import { FrameProvider } from '../../src/media/frames.ts';
import { MediaLibrary, probeFile } from '../../src/media/library.ts';
import { Compositor } from '../../src/render/compositor.ts';

let project: Project;
let library: MediaLibrary;
let frames: FrameProvider;
const compositor = new Compositor(new OffscreenCanvas(16, 16));

const bytes = async (path: string) => new Uint8Array(await (await fetch(path)).arrayBuffer());
function base64(b: Uint8Array): string {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** Variants of the project for finding what makes a difference: tracks left out (1-based), effects off by kind or scope. */
interface Variant {
  only?: number[];
  without?: number[];
  off?: ('event-fx' | 'track-fx' | 'motion' | 'output-fx')[];
  /** Effects off from this position on in every event chain (a chain cut short). */
  chain?: number;
  /** Effects of these kinds left out. */
  drop?: string[];
  /** Audio events without their fades. */
  noFades?: boolean;
  settings?: Partial<Project['settings']>;
}
function variant(p: Project, v: Variant): Project {
  const off = new Set(v.off ?? []);
  return {
    ...p,
    settings: { ...p.settings, ...v.settings },
    ...(off.has('output-fx') ? { outputEffects: [] } : {}),
    tracks: p.tracks.map((t, i) => {
      const hidden = (v.only && !v.only.includes(i + 1)) || v.without?.includes(i + 1);
      const { videoEffects, motion, parentMotion, audioEffects, ...rest } = t;
      return {
        ...rest,
        ...(videoEffects && !off.has('track-fx') ? { videoEffects } : {}),
        ...(audioEffects && !off.has('track-fx') ? { audioEffects: audioEffects.filter((f) => !v.drop?.includes(f.kind)) } : {}),
        ...(motion && !off.has('motion') ? { motion } : {}), ...(parentMotion && !off.has('motion') ? { parentMotion } : {}),
        events: hidden ? [] : t.events.map((e) => (v.noFades && e.type === 'audio' ? { ...e, fadeIn: undefined, fadeOut: undefined } : e.type === 'video' && (off.has('event-fx') || v.chain !== undefined || v.drop) ? { ...e, effects: off.has('event-fx') ? [] : e.effects.slice(0, v.chain).filter((f) => !v.drop?.includes(f.kind)) } : e)),
      };
    }),
  };
}

const api = {
  /**
   * Opens a `.veg` or `.sbx` and binds every media entry to `clip` (looped, as VEGAS loops media).
   * `lead`, when given, overrides the samples skipped at the start of the clip's sound (Media Properties' field).
   */
  async open(file: string, clip: string, loop = true, lead?: number | null) {
    frames?.dispose();
    const data = await bytes(file);
    let native: unknown = null;
    if (file.endsWith('.sbx')) project = parseProject(new TextDecoder().decode(data));
    else { const r = importVeg(readVeg(data), file.split('/').pop()!); project = r.project; native = r.report.summary; }
    library = new MediaLibrary();
    const name = clip.split('/').pop()!;
    const f = new File([(await bytes(clip)) as BlobPart], name, { lastModified: 1700000000000 });
    for (const a of Object.values(project.assets)) {
      const probed = await probeFile(f, a.id);
      if (a.unresolved) project = resolveAsset(project, a.id, probed.asset, probed.unstatedLead);
      library.attach(a.id, probed.media);
      if (loop) project = setAssetLoop(project, a.id, true) ?? project;
      if (typeof lead === 'number') project = setAssetLead(project, a.id, lead);
    }
    frames = new FrameProvider(library);
    return { settings: project.settings, seconds: ticksToSeconds(projectEnd(project)), tracks: project.tracks.map((t) => [t.type, t.events.length]), summary: native };
  },
  /** Frames n0 … n0 + count − 1 of an output of `rate` at w × h: RGB bytes, top row first, one after another. */
  async frames(n0: number, count: number, rate: Rate, w: number, h: number, v: Variant = {}) {
    const p = variant(project, v);
    const size: [number, number] = [p.settings.width, p.settings.height];
    const scale = Math.min(w / size[0], h / size[1]);
    const cw = Math.round(size[0] * scale);
    const ch = Math.round(size[1] * scale);
    const out = new Uint8Array(w * h * 3 * count);
    for (let i = 0; i < count; i++) {
      const built = await buildFrame(p, frameStart(n0 + i, rate), library, frames, count > 1 ? 'sequential' : 'exact', true, undefined, rate);
      try {
        compositor.render(built.tracks, size, scale, { output: built.output, quality: p.settings.quality, studio: p.settings.videoLevels === 'studio', capture: true });
      } finally { built.release(); }
      // Lanes of events that are over give their decoders back, as a render's do.
      if (count > 1) frames.releaseLanes(0, new Set(videoLayers(p, frameStart(n0 + i + 1, rate)).flatMap((x) => x.layers.map((l) => l.event.id))));
      const got = compositor.captured!;
      const x0 = (w - cw) >> 1;
      const y0 = (h - ch) >> 1;
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
        const a = (y * cw + x) * 4;
        const b = (i * h * w + (y + y0) * w + x + x0) * 3;
        out[b] = got.data[a]; out[b + 1] = got.data[a + 1]; out[b + 2] = got.data[a + 2];
      }
    }
    return base64(out);
  },
  /** The whole project's sound (or the tracks', before the Master Bus): float32, left then right. */
  async sound(v: Variant = {}, master = true) {
    const p = variant(project, v);
    const sr = p.settings.sampleRate;
    const n = Math.round((projectEnd(p) * sr) / TICKS_PER_SECOND);
    const L = new Float32Array(n);
    const R = new Float32Array(n);
    const pcm = new PcmCache(library);
    const pitch = new PitchCache(library, pcm, workerBackend);
    const fx = new EventFxCache(library, workerBackend);
    for (let at = 0; at < n; at += sr) {
      const len = Math.min(sr, n - at);
      const t0 = (at * TICKS_PER_SECOND) / sr;
      const t1 = ((at + len) * TICKS_PER_SECOND) / sr;
      await Promise.all(neededAudio(p, pcm, t0, t1).map((r) => pcm.load(r.assetId, r.i0, r.i1)));
      const [r0, r1] = prepareRange(p, t0, t1);
      await pitch.prepare(p, r0, r1, true);
      await fx.prepare(p, pcm, pitch, r0, r1, true);
      const missing = (master ? mixInto : mixTracks)(p, pcm, at, len, L.subarray(at, at + len), R.subarray(at, at + len), pitch, fx);
      if (missing) throw new Error('Some sound could not be decoded.');
    }
    pitch.dispose(); fx.dispose();
    const all = new Float32Array(n * 2);
    all.set(L); all.set(R, n);
    return { rate: sr, frames: n, data: base64(new Uint8Array(all.buffer)) };
  },
  /** What makes the frame at tick `t`: per track from the bottom, its events with source times, framing and evaluated settings. */
  at(t: Ticks) {
    const p = project;
    const size: [number, number] = [p.settings.width, p.settings.height];
    const round = (v: number) => Math.round(v * 1e4) / 1e4;
    const walk = (n: TrackLayers): unknown => ({
      track: p.tracks.indexOf(n.track) + 1, mode: n.track.compositeMode ?? 'source-alpha', level: n.track.volume,
      fx: (n.track.videoEffects ?? []).map((e) => e.kind), motion: !!n.track.motion, compositor: n.track.compositor?.kind,
      layers: n.layers.map((l) => {
        const e = l.event as VideoEvent;
        const asset = e.source.kind === 'media' ? p.assets[e.source.assetId] : null;
        const local = animTime(e, t);
        const src = sourceSize(p, e);
        const pan = panAt(e.panCrop, local, src);
        const env = velocityOf(e);
        return {
          event: p.tracks[p.tracks.indexOf(n.track)].events.indexOf(e) + 1, native: e.native?.id, start: round(ticksToSeconds(e.start)), length: round(ticksToSeconds(e.length)),
          source: asset ? round(ticksToSeconds(mediaTime(asset, sourceTime(e, t)))) : (e.source as { generator: string }).generator,
          rate: e.rate ?? 1, reverse: !!e.reverse, ...(env ? { velocity: round(velocityAt(env, local)) } : {}), take: e.native?.activeTake ?? 0,
          box: [pan.x, pan.y, pan.w, pan.h, pan.rotation].map(round), clip: placement(pan, src, size, e.panCrop.keepAspect).clip.map(round), keepAspect: e.panCrop.keepAspect,
          opacity: e.opacity, blend: l.mode, weight: round(l.weight),
          fx: e.effects.map((f, i) => `${i < (e.panCropIndex ?? 0) ? '<' : ''}${f.kind}${f.bypass ? ' (off)' : ''}${f.anim ? ' ~' : ''}`),
          kept: (e.native?.records ?? []).filter((r) => !r.mapped).map((r) => `${r.name}@${r.position ?? ''}`),
        };
      }),
      children: n.children.map(walk),
    });
    return videoTree(p, t).map(walk);
  },
  project: () => project,
  set: (p: Project) => { project = p; },
};
(window as unknown as { reference: typeof api }).reference = api;
