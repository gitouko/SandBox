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
import type { Project, VideoEvent } from '../core/model.ts';
import { animTime, mediaTime, sourceSize } from '../core/model.ts';
import { effectAt } from '../core/effects.ts';
import { panAt, placement } from '../core/pancrop.ts';
import { videoLayers } from '../core/timeline.ts';
import { formatTimecode, ticksToSeconds, type Ticks } from '../core/time.ts';
import { SUPERSEDED, type FrameProvider } from '../media/frames.ts';
import type { MediaLibrary } from '../media/library.ts';
import type { LayerInput, TrackInput } from '../render/compositor.ts';
import { rasterizeText, textKey } from '../render/text.ts';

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
    const results = await Promise.allSettled(layers.map(async ({ event, mode: blend, weight }): Promise<LayerInput | null> => {
      const e = event as VideoEvent;
      const src = sourceSize(p, e);
      // Animation time never wraps; only reading looping media does.
      const local = animTime(e, t);
      const base = {
        srcSize: src,
        placement: placement(panAt(e.panCrop, local, src), src, frame, e.panCrop.keepAspect),
        effects: e.effects.map((fx) => effectAt(fx, local)),
        opacity: e.opacity,
        mode: blend,
        weight,
      };
      if (e.source.kind === 'text') {
        const style = e.source;
        return { ...base, key: textKey(style, frame[0], frame[1]), version: 'static', orientation: 0, source: () => rasterizeText(style, frame[0], frame[1]) };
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
