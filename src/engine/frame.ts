/**
 * Builds the compositor input for one timeline instant. Shared by the paused
 * preview (exact random access), playback and export (sequential lanes), so
 * all three evaluate layers, crossfades, Pan/Crop and effects identically.
 */

import type { VideoSample } from 'mediabunny';
import type { Project, VideoEvent } from '../core/model.ts';
import { animTime, sourceSize } from '../core/model.ts';
import { evalPan, placement } from '../core/pancrop.ts';
import { videoLayers } from '../core/timeline.ts';
import { ticksToSeconds, type Ticks } from '../core/time.ts';
import { SUPERSEDED, type FrameProvider } from '../media/frames.ts';
import type { MediaLibrary } from '../media/library.ts';
import type { LayerInput, TrackInput } from '../render/compositor.ts';
import { rasterizeText, textKey } from '../render/text.ts';

export type FetchMode = 'exact' | 'sequential';

export interface BuiltFrame {
  tracks: TrackInput[];
  /** False when an exact request was superseded; the frame should be dropped. */
  current: boolean;
  /** Closes the decoded frames once the compositor has drawn them. */
  release: () => void;
}

export async function buildFrame(p: Project, t: Ticks, library: MediaLibrary, frames: FrameProvider, mode: FetchMode): Promise<BuiltFrame> {
  const frame: [number, number] = [p.settings.width, p.settings.height];
  const owned: { close(): void }[] = [];
  let current = true;
  const tracks = await Promise.all(videoLayers(p, t).map(async ({ track, layers }): Promise<TrackInput> => {
    const inputs = await Promise.all(layers.map(async ({ event, mode: blend, weight }): Promise<LayerInput | null> => {
      const e = event as VideoEvent;
      const src = sourceSize(p, e);
      const local = animTime(e, t);
      const base = {
        srcSize: src,
        placement: placement(evalPan(e.panCrop, local), src, frame, e.panCrop.keepAspect),
        effects: e.effects,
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
      if (!asset || !media) return null;
      if (media.image) {
        const image = media.image;
        return { ...base, key: `img:${asset.id}`, version: 'static', orientation: 0, source: () => image };
      }
      const seconds = ticksToSeconds(local);
      let sample: VideoSample | null;
      try {
        const got = mode === 'exact' ? await frames.exact(asset.id, seconds) : await frames.sequential(e.id, asset.id, seconds);
        if (got === SUPERSEDED) { current = false; return null; }
        sample = got;
      } catch (err) {
        console.warn('Frame fetch failed', err);
        sample = null;
      }
      if (!sample) return null;
      owned.push(sample);
      const s = sample;
      return {
        ...base,
        key: `ev:${e.id}`,
        version: `${asset.id}@${s.timestamp}`,
        orientation: asset.video?.rotation ?? 0,
        source: () => {
          const vf = s.toVideoFrame();
          owned.push(vf);
          return vf;
        },
      };
    }));
    return { opacity: track.volume, layers: inputs.filter((l): l is LayerInput => l !== null) };
  }));
  return {
    tracks,
    current,
    release: () => { for (const o of owned) o.close(); },
  };
}
