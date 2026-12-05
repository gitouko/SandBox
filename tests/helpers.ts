import type { Asset, Project } from '../src/core/model.ts';
import { createProject } from '../src/core/model.ts';
import { addAsset } from '../src/core/edit.ts';
import { TICKS_PER_SECOND } from '../src/core/time.ts';

export const S = TICKS_PER_SECOND;
export const FRAME30 = S / 30;

export function asset(id: string, kind: Asset['kind'], seconds: number, extra: Partial<Asset> = {}): Asset {
  return {
    id, kind, name: `${id}.bin`, size: 1000, lastModified: 0, fingerprint: `fp-${id}`,
    duration: kind === 'image' ? 0 : seconds * S,
    video: kind === 'audio' ? undefined : { width: 1920, height: 1080, codec: 'avc', fps: 30, rotation: 0 },
    audio: kind === 'image' ? undefined : { sampleRate: 48000, channels: 2, codec: 'aac' },
    ...extra,
  };
}

/** Project with a 10 s A/V clip "av", a 4 s audio clip "snd" and a still "img". */
export function sampleProject(): Project {
  let p = createProject();
  p = addAsset(p, asset('av', 'video', 10));
  p = addAsset(p, asset('snd', 'audio', 4, { video: undefined }));
  p = addAsset(p, asset('img', 'image', 0, { audio: undefined, video: { width: 640, height: 480, codec: 'png', fps: 0, rotation: 0 } }));
  return p;
}

export function events(p: Project) {
  return p.tracks.flatMap((t, ti) => t.events.map((e) => ({ ...e, ti })));
}
