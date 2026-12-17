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
import { REVERSE_FRAME_BIAS, animTime, mediaTime, sourceSize, sourceTime, velocityOf } from '../core/model.ts';
import { velocityAt } from '../core/velocity.ts';
import { effectAt, type Effect, type EffectClock } from '../core/effects.ts';
import { flickerFrames } from '../core/effects026.ts';
import { TEST_PATTERNS, generatorParamsAt } from '../core/generators.ts';
import { compositorParams } from '../core/compositors.ts';
import type { Params } from '../core/params.ts';
import { panAt, placement } from '../core/pancrop.ts';
import { maskAt } from '../core/mask.ts';
import { motionAt } from '../core/motion.ts';
import { chainOf, trackLevelAt, videoTree, type TrackLayers, type VideoLayer } from '../core/timeline.ts';
import { formatTimecode, frameAt, frameStart, nominalFrameTicks, rateToFps, ticksToSeconds, type Rate, type Ticks } from '../core/time.ts';
import { SUPERSEDED, newFrameBatch, type FrameProvider } from '../media/frames.ts';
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
    case 'test-pattern':
      return { kind: 4, c1: [0, 0, 0, 1], c2: [0, 0, 0, 0], a: [Math.max(0, TEST_PATTERNS.findIndex(([v]) => v === q.pattern)), Number(q.level), 0, 0], b: [0, 0, 0, 0] };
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
  /** Video Output FX at the frame's time (bypassed ones included; the compositor skips them). */
  output: Effect[];
  /** False when an exact request was superseded; the frame should be dropped. */
  current: boolean;
  /** Closes the decoded frames once the compositor has drawn them. */
  release: () => void;
}

const EPS = 1e-7;

export async function buildFrame(p: Project, t: Ticks, library: MediaLibrary, frames: FrameProvider, mode: FetchMode, strict = false, channel = 'preview', shownRate: Rate = p.settings.rate): Promise<BuiltFrame> {
  const frame: [number, number] = [p.settings.width, p.settings.height];
  const owned: { close(): void }[] = [];
  let current = true;
  // One picture's exact requests share a batch, so they never supersede each other.
  const batch = newFrameBatch();
  const projectFps = rateToFps(p.settings.rate);
  // Resampling looks at how often pictures are shown: a render's own rate where it has one (0.2.6).
  const shownFps = rateToFps(shownRate);
  const clock = (since: Ticks, at: Ticks): EffectClock => ({ since, ruler: at + (p.settings.ruler?.start ?? 0), fps: projectFps });

  /** Where the split chain an event belongs to began: a split does not start its moving effects again. */
  const began = (e: VideoEvent): Ticks => {
    const track = p.tracks.find((x) => x.events.includes(e));
    return (e.continues && track && chainOf(track, e.id)?.first.start) || e.start;
  };

  const layerInput = async (layer: VideoLayer, now: Ticks = t, until: string | null = null): Promise<LayerInput | null> => {
    const { event, mode: blend, weight, steps } = layer;
    const e = event as VideoEvent;
    const src = sourceSize(p, e);
    const lane = until === null ? '' : `~${Math.round((now - t) / nominalFrameTicks(p.settings.rate))}`;
    // Animation time never wraps; only reading looping media does.
    const local = animTime(e, now);
    const own = clock(now - began(e), now);
    const stop = until === null ? e.effects.length : e.effects.findIndex((fx) => fx.id === until);
    const effects = e.effects.slice(0, stop).map((fx) => effectAt(fx, local, own));
    const split = Math.min(effects.length, e.panCropIndex ?? 0);
    // Masks (0.2.3) at animation time, like the box; none when they change nothing (the plain path stays).
    const mask = maskAt(e.panCrop, local, src);
    const base = {
      srcSize: src,
      placement: placement(panAt(e.panCrop, local, src), src, frame, e.panCrop.keepAspect),
      pre: effects.slice(0, split),
      effects: effects.slice(split),
      opacity: e.opacity,
      mode: blend,
      weight,
      steps,
      ...(mask ? { mask: { key: `mask:${e.id}`, state: mask } } : {}),
    };
    if (e.source.kind === 'generated') {
      const gen = e.source;
      if (gen.generator === 'text') {
        const style = gen.params as unknown as TextStyle;
        return { ...base, key: textKey(style, src[0], src[1]), version: 'static', orientation: 0, source: () => rasterizeText(style, src[0], src[1]) };
      }
      const q = generatorParamsAt(gen.params, gen.anim, local);
      const sig = JSON.stringify(q);
      // Static generators with equal parameters (and size) share one texture; animated ones redraw theirs.
      return { ...base, key: gen.anim ? `gen:${e.id}` : `gen:${gen.generator}:${sig}${gen.size ? `@${gen.size.join('x')}` : ''}`, version: sig, orientation: 0, source: () => null, generate: generatedUniforms(gen.generator, q, src) };
    }
    const asset = p.assets[e.source.assetId];
    // Media FX (0.2.1): the entry's own chain, at the media time this event reads, before the event's chain and Pan/Crop.
    if (asset?.effects?.length) {
      const mt = mediaTime(asset, sourceTime(e, now));
      base.pre = [...asset.effects.map((fx) => effectAt(fx, mt, clock(mt, now))), ...base.pre];
    }
    const media = library.get(e.source.assetId);
    const name = asset?.name ?? e.source.assetId;
    const at = () => formatTimecode(now, p.settings.rate);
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
    const seconds = ticksToSeconds(mediaTime(asset, sourceTime(e, now) - (e.reverse ? REVERSE_FRAME_BIAS : 0)));
    let sample: VideoSample | null;
    try {
      const got = until !== null ? await frames.exact(asset.id, seconds, `${channel}${lane}`, batch) : mode === 'exact' ? await frames.exact(asset.id, seconds, channel, batch) : await frames.sequential(e.id, asset.id, seconds);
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
    const input: LayerInput = {
      ...base,
      key: `ev:${e.id}${lane}`,
      version: `${asset.id}#${generation}@${s.timestamp}`,
      orientation: asset.video?.rotation ?? 0,
      ...(p.settings.videoLevels === 'studio' ? { studio: true } : {}),
      source: () => {
        const vf = s.toVideoFrame();
        owned.push(vf);
        return vf;
      },
    };
    // Frame Blend: a source with fewer frames per second than the project shows, between two of
    // its frames, both mixed by how far the time is from the first to the second (their actual
    // timestamps, so variable frame rates blend correctly). Never across the end of the file or a loop.
    const fps = asset.video?.fps ?? 0;
    const resample = e.resample ?? p.settings.resample;
    const envelope = velocityOf(e);
    const shown = fps * (e.rate ?? 1) * (envelope ? Math.abs(velocityAt(envelope, local)) : 1);
    const blendFrames = resample === 'smart' ? Math.abs(shown - shownFps) > 1e-3 : resample === 'frame-blend' && fps < shownFps - 1e-3;
    if (until === null) await flickerFramesOf(layer, input);
    if (until === null && blendFrames && fps > 0 && seconds > s.timestamp + EPS) {
      let next: VideoSample | null = null;
      try {
        if (mode === 'sequential') next = frames.sequentialNext(e.id);
        else {
          const got = await frames.exact(asset.id, s.timestamp + Math.max(s.duration, 1e-6) + EPS, `${channel}-blend`, batch);
          next = got === SUPERSEDED ? null : got;
        }
      } catch { next = null; }
      if (next) {
        owned.push(next);
        const gap = next.timestamp - s.timestamp;
        const w = gap > EPS ? (seconds - s.timestamp) / gap : 0;
        if (w > 0 && w < 1) {
          const n = next;
          input.next = { key: `evb:${e.id}`, version: `${asset.id}#${generation}@${n.timestamp}`, weight: w, source: () => { const vf = n.toVideoFrame(); owned.push(vf); return vf; } };
        }
      }
    }
    return input;
  };

  /**
   * Flicker Control's neighbouring frames (0.2.6): the layer as it was at the project frames round
   * this one that the event has, up to the effect. Where one is missing (the event's ends, a frame
   * that does not decode) this frame counts for it.
   */
  const flickerFramesOf = async (layer: VideoLayer, input: LayerInput): Promise<void> => {
    const e = layer.event as VideoEvent;
    for (const [i, fx] of e.effects.entries()) {
      if (fx.kind !== 'flicker-control' || fx.bypass || (fx.params as Params).mode !== 'reduction') continue;
      const shown = [...input.pre, ...input.effects].find((x) => x.id === fx.id)!;
      const q = shown.params as Params;
      const want = flickerFrames(Number(q.window), Number(q.sensitivity));
      const layers: LayerInput[] = [];
      const weights = [want[0].weight];
      for (const n of want.slice(1)) {
        const at = frameStart(frameAt(t, p.settings.rate) + n.offset, p.settings.rate);
        const got = at >= e.start && at < e.start + e.length ? await layerInput(layer, at, fx.id).catch(() => null) : null;
        if (got) { layers.push(got); weights.push(n.weight); } else weights[0] += n.weight;
      }
      (input.around ??= {})[fx.id] = { at: i < (e.panCropIndex ?? 0) ? 'pre' : 'post', layers };
      const put = (list: readonly Effect[]) => list.map((x) => (x.id === fx.id ? ({ ...x, params: { ...q, weights } } as unknown as Effect) : x));
      input.pre = put(input.pre);
      input.effects = put(input.effects);
    }
  };

  // allSettled: when one layer fails, wait for the others so every decoded frame can be closed.
  const trackInput = async (node: TrackLayers): Promise<TrackInput> => {
    const [layers, children] = await Promise.all([
      Promise.allSettled(node.layers.map((l) => layerInput(l))),
      Promise.allSettled(node.children.map(trackInput)),
    ]);
    const inputs: LayerInput[] = [];
    for (const r of layers) {
      if (r.status === 'rejected') throw r.reason;
      if (r.value) inputs.push(r.value);
    }
    const kids: TrackInput[] = [];
    for (const r of children) {
      if (r.status === 'rejected') throw r.reason;
      kids.push(r.value);
    }
    const track = node.track;
    const out: TrackInput = { opacity: trackLevelAt(track, t), layers: inputs };
    if (track.compositeMode) out.mode = track.compositeMode;
    // A custom compositor (0.2.4) replaces the mode unless bypassed; animated in project time.
    if (track.compositor && !track.compositor.bypass) out.compositor = { kind: track.compositor.kind, params: compositorParams(track.compositor, t) };
    if (kids.length) { out.children = kids; if (track.parentMode) out.parentMode = track.parentMode; }
    // Track FX are animated in project time: moving events does not move them.
    if (track.videoEffects?.length) out.effects = track.videoEffects.map((fx) => effectAt(fx, t, clock(t, t)));
    // Track and Parent Motion too; neutral motion is left out (the direct path stays).
    const motion = motionAt(track.motion, t);
    if (motion) out.motion = motion;
    const parent = kids.length ? motionAt(track.parentMotion, t) : null;
    if (parent) out.parentMotion = parent;
    return out;
  };

  const settled = await Promise.allSettled(videoTree(p, t).map(trackInput));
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
    output: (p.outputEffects ?? []).map((fx) => effectAt(fx, t, clock(t, t))),
    current,
    release: () => { for (const o of owned) o.close(); },
  };
}
