/**
 * Builds the compositor input for one timeline instant. Shared by the paused
 * preview (exact random access), playback and export (sequential lanes), so
 * all three evaluate layers, crossfades, Pan/Crop and effects identically.
 *
 * Interactive use is forgiving: a frame that cannot be decoded right now is
 * left out and the next draw tries again. Export is strict: required picture
 * content that cannot be decoded fails the render instead of vanishing. The
 * only legitimate absence is before a source's first frame; past its last
 * frame the decoder keeps returning that frame, so it holds to the event end.
 */

import type { VideoSample } from 'mediabunny';
import type { GeneratedSource, Project, TextStyle, VideoEvent } from '../core/model.ts';
import { animTime, mediaTime, sourceSize } from '../core/model.ts';
import { effectAt } from '../core/effects.ts';
import { generatorParamsAt } from '../core/generators.ts';
import type { Params } from '../core/params.ts';
import { panAt, placement } from '../core/pancrop.ts';
import { videoLayers } from '../core/timeline.ts';
import { formatTimecode, ticksToSeconds, type Ticks } from '../core/time.ts';
import { SUPERSEDED, type FrameProvider } from '../media/frames.ts';
import type { MediaLibrary } from '../media/library.ts';
import type { Generated, LayerInput, TrackInput } from '../render/compositor.ts';
import { rasterizeText, textKey } from '../render/text.ts';

type Color = [number, number, number, number];

/** A generator's parameters (other than text) as the GENERATE shader's uniforms. */
export function generatedUniforms(kind: GeneratedSource['generator'], q: Params, frame: [number, number]): Generated {
  const [w, h] = frame;
  const v = (id: string) => q[id] as number[];
  switch (kind) {
    case 'color-gradient': {
      const a = (Number(q.angle) * Math.PI) / 180;
      const extent = Math.abs(Math.cos(a)) * w + Math.abs(Math.sin(a)) * h;
      return { kind: 1, c1: v('color1') as Color, c2: v('color2') as Color, a: [q.mode === 'radial' ? 1 : 0, a, Number(q.size), extent], b: [v('center')[0], v('center')[1], 0.5 * Math.hypot(w, h), 0] };
    }
    case 'checkerboard':
      return { kind: 2, c1: v('color1') as Color, c2: v('color2') as Color, a: [v('cell')[0], v('cell')[1], v('offset')[0], v('offset')[1]], b: [(Number(q.rotation) * Math.PI) / 180, 0, 0, 0] };
    case 'shapes':
      return { kind: 3, c1: v('color') as Color, c2: [0, 0, 0, 0], a: [v('size')[0], v('size')[1], v('center')[0], v('center')[1]], b: [q.shape === 'ellipse' ? 1 : 0, Number(q.opacity), 0, 0] };
    default:
      return { kind: 0, c1: v('color') as Color, c2: [0, 0, 0, 0], a: [0, 0, 0, 0], b: [0, 0, 0, 0] };
  }
}

export type FetchMode = 'exact' | 'sequential';

/** A render that cannot produce correct output. */
export class RenderError extends Error {}

export interface BuiltFrame {
  tracks: TrackInput[];
  /** False when an exact request was superseded; the frame should be dropped. */
  current: boolean;
  /** Closes the decoded frames once the compositor has drawn them. */
  release: () => void;
}

const EPS = 1e-7;

export async function buildFrame(p: Project, t: Ticks, library: MediaLibrary, frames: FrameProvider, mode: FetchMode, strict = false): Promise<BuiltFrame> {
  const frame: [number, number] = [p.settings.width, p.settings.height];
  const owned: { close(): void }[] = [];
  let current = true;
  // allSettled: when one layer fails, wait for the others so every decoded frame can be closed.
  const settled = await Promise.allSettled(videoLayers(p, t).map(async ({ track, layers }): Promise<TrackInput> => {
    const results = await Promise.allSettled(layers.map(async ({ event, mode: blend, weight, steps }): Promise<LayerInput | null> => {
      const e = event as VideoEvent;
      const src = sourceSize(p, e);
      // Animation time never wraps; only reading looping media does.
      const local = animTime(e, t);
      const effects = e.effects.map((fx) => effectAt(fx, local));
      const split = Math.min(effects.length, e.panCropIndex ?? 0);
      const base = {
        srcSize: src,
        placement: placement(panAt(e.panCrop, local, src), src, frame, e.panCrop.keepAspect),
        pre: effects.slice(0, split),
        effects: effects.slice(split),
        opacity: e.opacity,
        mode: blend,
        weight,
        steps,
      };
      if (e.source.kind === 'generated') {
        const gen = e.source;
        if (gen.generator === 'text') {
          const style = gen.params as unknown as TextStyle;
          return { ...base, key: textKey(style, frame[0], frame[1]), version: 'static', orientation: 0, source: () => rasterizeText(style, frame[0], frame[1]) };
        }
        const q = generatorParamsAt(gen.params, gen.anim, local);
        const sig = JSON.stringify(q);
        // Static generators with equal parameters share one texture; animated ones redraw theirs.
        return { ...base, key: gen.anim ? `gen:${e.id}` : `gen:${gen.generator}:${sig}`, version: sig, orientation: 0, source: () => null, generate: generatedUniforms(gen.generator, q, frame) };
      }
      const asset = p.assets[e.source.assetId];
      const media = library.get(e.source.assetId);
      const name = asset?.name ?? e.source.assetId;
      const at = () => formatTimecode(t, p.settings.rate);
      if (!asset || !media) {
        if (strict) throw new RenderError(`${name} is offline (needed at ${at()}).`);
        return null;
      }
      // Media identity is part of the texture version, so relinked media never shows an old upload.
      const generation = library.generation(asset.id);
      if (media.image) {
        const image = media.image;
        return { ...base, key: `img:${asset.id}`, version: `g${generation}`, orientation: 0, source: () => image };
      }
      if (!media.video) {
        if (strict) throw new RenderError(`${name}: this browser cannot decode its video (needed at ${at()}).`);
        return null;
      }
      const seconds = ticksToSeconds(mediaTime(asset, local));
      let sample: VideoSample | null;
      try {
        const got = mode === 'exact' ? await frames.exact(asset.id, seconds) : await frames.sequential(e.id, asset.id, seconds);
        if (got === SUPERSEDED) { current = false; return null; }
        sample = got;
      } catch (err) {
        if (strict) throw new RenderError(`${name} could not be decoded at ${at()} (${(err as Error).message || (err as Error).name}).`);
        console.warn('Frame fetch failed', err);
        sample = null;
      }
      if (!sample) {
        if (strict && seconds + EPS >= (media.videoStart ?? 0)) throw new RenderError(`${name} returned no picture at ${at()}.`);
        return null;
      }
      owned.push(sample);
      const s = sample;
      return {
        ...base,
        key: `ev:${e.id}`,
        version: `${asset.id}#${generation}@${s.timestamp}`,
        orientation: asset.video?.rotation ?? 0,
        source: () => {
          const vf = s.toVideoFrame();
          owned.push(vf);
          return vf;
        },
      };
    }));
    const inputs: LayerInput[] = [];
    for (const r of results) {
      if (r.status === 'rejected') throw r.reason;
      if (r.value) inputs.push(r.value);
    }
    return { opacity: track.volume, layers: inputs };
  }));
  const tracks: TrackInput[] = [];
  for (const r of settled) {
    if (r.status === 'rejected') {
      for (const o of owned) o.close();
      throw r.reason;
    }
    tracks.push(r.value);
  }
  return {
    tracks,
    current,
    release: () => { for (const o of owned) o.close(); },
  };
}
