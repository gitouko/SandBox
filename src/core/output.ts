/**
 * The picture a render writes (0.2.6), apart from the project's own: its size, its frame rate and
 * how the project's frame lies in it. A project at 1280 × 720 and 59.94 fps can be rendered at
 * 1920 × 1080 and 29.97 fps without being changed, as VEGAS's render templates do.
 *
 * The picture is composed at the output's size, not composed small and enlarged: sources, text and
 * effects are drawn as large as they end up. Frame n of the file shows the project at
 * start + n × q / p seconds for a rate of p / q frames a second, exactly (whole ticks for every rate
 * SandBox has), whatever the project's own frames are.
 */

import { TICKS_PER_SECOND, frameStart, rateProblem, type Rate, type Ticks } from './time.ts';

export type OutputFit = 'letterbox' | 'stretch';
export interface OutputPicture {
  width: number;
  height: number;
  rate: Rate;
  /** A frame of another shape: black borders (as VEGAS), or the picture stretched over it. */
  fit: OutputFit;
}

/** Sizes a video file can have here: encoders take pairs of pixels. */
export const OUTPUT_SIZE: readonly [number, number] = [16, 8192];
export const OUTPUT_BITRATE: readonly [number, number] = [0.1, 200];

/** What is wrong with an output, or null. */
export function outputProblem(o: OutputPicture): string | null {
  for (const [name, v] of [['Width', o.width], ['Height', o.height]] as const) {
    if (!Number.isInteger(v) || v < OUTPUT_SIZE[0] || v > OUTPUT_SIZE[1]) return `${name} must be between ${OUTPUT_SIZE[0]} and ${OUTPUT_SIZE[1]} pixels.`;
    if (v % 2) return `${name} must be an even number of pixels: video encoders work on pairs.`;
  }
  return rateProblem(o.rate);
}

/** How many frames a render of `length` ticks has at `rate`: the last one begins before the end. */
export function outputFrames(length: Ticks, rate: Rate): number {
  // (Half a microsecond of grace: a length of exactly n frames has n, not n + 1.)
  const grace = TICKS_PER_SECOND / 2_000_000;
  let n = Math.max(1, Math.round((length * rate.num) / (rate.den * TICKS_PER_SECOND)));
  while (frameStart(n, rate) < length - grace) n++;
  while (n > 1 && frameStart(n - 1, rate) >= length - grace) n--;
  return n;
}

/** Where the project's frame lies in the output, in its pixels, and how much it is scaled. */
export function outputBox(project: readonly [number, number], o: Pick<OutputPicture, 'width' | 'height' | 'fit'>): { x: number; y: number; w: number; h: number; scale: number } {
  const [pw, ph] = project;
  const [sx, sy] = [o.width / pw, o.height / ph];
  // Within half a pixel of the same shape there is nothing to border.
  if (o.fit === 'stretch' || (Math.abs(pw * sy - o.width) <= 1 && Math.abs(ph * sx - o.height) <= 1)) return { x: 0, y: 0, w: o.width, h: o.height, scale: Math.max(sx, sy) };
  const scale = Math.min(sx, sy);
  const [w, h] = [Math.round(pw * scale), Math.round(ph * scale)];
  return { x: Math.round((o.width - w) / 2), y: Math.round((o.height - h) / 2), w, h, scale };
}

/** A kept render setup: what to write and how large; absent parts follow the project. */
export interface OutputSetup {
  name: string;
  container: string;
  picture?: OutputPicture;
  /** Video bit rate in Mb/s; absent: chosen by size and rate. */
  bitrate?: number;
  /** WAV's bits a sample (0.2.7): 16, 24 or 32 (floating point); absent: 16. */
  wavBits?: 16 | 24 | 32;
}
export const MAX_OUTPUT_SETUPS = 100;

/** Stored setups, each kept only where it is whole and in range. */
export function validSetups(v: unknown): OutputSetup[] {
  if (!Array.isArray(v)) return [];
  const out: OutputSetup[] = [];
  for (const x of v.slice(0, MAX_OUTPUT_SETUPS)) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    if (typeof o.name !== 'string' || !o.name.trim() || o.name.length > 80 || !['mp4', 'wav', 'flac'].includes(o.container as string) || out.some((s) => s.name === o.name)) continue;
    const setup: OutputSetup = { name: o.name, container: o.container as string };
    if (o.picture !== undefined) {
      const q = o.picture as Record<string, unknown> | null;
      const r = q?.rate as Record<string, unknown> | undefined;
      const picture = { width: q?.width, height: q?.height, rate: { num: r?.num, den: r?.den }, fit: q?.fit === 'stretch' ? 'stretch' : 'letterbox' } as OutputPicture;
      if (![picture.width, picture.height, picture.rate.num, picture.rate.den].every((n) => typeof n === 'number' && Number.isInteger(n)) || outputProblem(picture)) continue;
      setup.picture = picture;
    }
    if (typeof o.bitrate === 'number' && o.bitrate >= OUTPUT_BITRATE[0] && o.bitrate <= OUTPUT_BITRATE[1]) setup.bitrate = o.bitrate;
    if (o.wavBits === 24 || o.wavBits === 32) setup.wavBits = o.wavBits;
    out.push(setup);
  }
  return out;
}

/** Setups that come with SandBox, for what VEGAS's templates are used for most. */
export const BUILT_IN_OUTPUTS: readonly OutputSetup[] = [
  ['1080p 29.97', 1920, 1080, { num: 30000, den: 1001 }], ['1080p 59.94', 1920, 1080, { num: 60000, den: 1001 }], ['1080p 30', 1920, 1080, { num: 30, den: 1 }], ['1080p 60', 1920, 1080, { num: 60, den: 1 }],
  ['720p 29.97', 1280, 720, { num: 30000, den: 1001 }], ['720p 59.94', 1280, 720, { num: 60000, den: 1001 }], ['480p 29.97 (4:3)', 640, 480, { num: 30000, den: 1001 }], ['360p 29.97', 640, 360, { num: 30000, den: 1001 }],
].map(([name, width, height, rate]): OutputSetup => ({ name: name as string, container: 'mp4', picture: { width: width as number, height: height as number, rate: rate as Rate, fit: 'letterbox' as const } })).concat(
  // 0.2.7: VEGAS's WAV templates.
  { name: 'WAV 16-bit PCM', container: 'wav' }, { name: 'WAV 24-bit PCM', container: 'wav', wavBits: 24 }, { name: 'WAV 32-bit float', container: 'wav', wavBits: 32 });
