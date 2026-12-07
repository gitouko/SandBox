/**
 * Integer project time.
 *
 * All authoritative positions and durations are integer ticks stored in plain
 * JS numbers. 141,120,000 = 2^9 · 3^2 · 5^4 · 7^2, so one frame or one sample
 * is a whole number of ticks for 23.976 to 240 fps (NTSC rates included) and
 * 8 kHz to 192 kHz audio. Number.MAX_SAFE_INTEGER covers about ±738 days.
 *
 * Other frame rates (23.5 fps, a literal 29.97 = 2997/100, 239.99…) have
 * frames that are not a whole number of ticks. Their frame n starts at
 * `round(n × 141,120,000 × den / num)`, computed exactly (BigInt) and never by
 * adding up rounded durations, so there is no drift; consecutive frames then
 * differ by one tick at most.
 *
 * Rules:
 * - Frame boundaries are `frameStart(index, rate)` and the frame holding a
 *   time is `frameAt`. `frameTicks` is the exact duration and exists only for
 *   rates whose frames are whole ticks (`isExactRate`); use
 *   `nominalFrameTicks` where an approximate duration is enough (pixels,
 *   playback statistics), and `framesToTicks`/`ticksToFrames` to show times
 *   as frame counts. Never compute `index * den * TICKS_PER_SECOND` in plain
 *   numbers: it leaves the safe-integer range.
 * - Intervals are half-open: [start, start + length).
 * - Seconds from container parsers are converted with `secondsToTicks`
 *   (nearest tick). WebCodecs microsecond timestamps are already rounded and
 *   are never treated as authoritative.
 */

export type Ticks = number;

export const TICKS_PER_SECOND = 141_120_000;

export interface Rate {
  num: number;
  den: number;
}

/** Frame rates a project may use; each has an exact integer frame duration. */
export const PROJECT_RATES: readonly Rate[] = [
  { num: 24000, den: 1001 },
  { num: 24, den: 1 },
  { num: 25, den: 1 },
  { num: 30000, den: 1001 },
  { num: 30, den: 1 },
  { num: 48, den: 1 },
  { num: 50, den: 1 },
  { num: 60000, den: 1001 },
  { num: 60, den: 1 },
];

export function isExactRate(rate: Rate): boolean {
  return Number.isInteger(rate.num) && Number.isInteger(rate.den) && rate.num > 0 && rate.den > 0 &&
    (TICKS_PER_SECOND * rate.den) % rate.num === 0;
}

/** Highest and lowest project frame rates. */
export const MAX_FRAME_RATE = 240;
export const MIN_FRAME_RATE = 1;
/** Decimal places a custom rate may be typed with (239.99 has two, 23.976 three). */
export const RATE_DECIMALS = 3;

/**
 * Why `rate` cannot be a project rate, or null when it can: a fraction of
 * whole numbers up to 1,000,000 from 1 to 240 frames per second. Rates whose
 * frames are not whole ticks have rounded boundaries (see the module comment).
 */
export function rateProblem(rate: Rate): string | null {
  if (!Number.isInteger(rate.num) || !Number.isInteger(rate.den) || rate.num < 1 || rate.den < 1 || rate.num > 1_000_000 || rate.den > 1_000_000) return 'Type whole numbers (up to 1,000,000) for the rate.';
  const fps = rate.num / rate.den;
  if (fps < MIN_FRAME_RATE || fps > MAX_FRAME_RATE) return `The rate must be from ${MIN_FRAME_RATE} to ${MAX_FRAME_RATE} frames per second.`;
  return null;
}

/**
 * The rate a typed decimal stands for, exactly as typed: "29.97" is
 * 2997/100, not NTSC's 30000/1001 (which the rate list offers by name), and
 * "120" is 120/1. A fraction "num/den" is taken as it is. Null for anything
 * else, or more than `RATE_DECIMALS` decimals.
 */
export function parseRate(text: string): Rate | null {
  const t = text.trim().replace(',', '.');
  const frac = /^(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (frac) return reduceRate({ num: Number(frac[1]), den: Number(frac[2]) });
  const dec = new RegExp(`^(\\d+)(?:\\.(\\d{1,${RATE_DECIMALS}}))?$`).exec(t);
  if (!dec) return null;
  const decimals = dec[2] ?? '';
  const den = 10 ** decimals.length;
  const num = Number(dec[1]) * den + (decimals ? Number(decimals) : 0);
  if (!num) return null;
  return reduceRate({ num, den });
}

/** `rate` in lowest terms. */
export function reduceRate(rate: Rate): Rate {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(rate.num, rate.den) || 1;
  return { num: rate.num / g, den: rate.den / g };
}

/** Ticks per frame. Throws for rates without an exact integer frame duration (see `nominalFrameTicks`). */
export function frameTicks(rate: Rate): Ticks {
  if (!isExactRate(rate)) throw new RangeError(`Frame rate ${rate.num}/${rate.den} has no exact tick duration`);
  return (TICKS_PER_SECOND / rate.num) * rate.den;
}

/** A frame's duration, rounded for rates whose frames are not whole ticks: for drawing and statistics, never to compute boundaries. */
export function nominalFrameTicks(rate: Rate): number {
  return isExactRate(rate) ? frameTicks(rate) : (TICKS_PER_SECOND * rate.den) / rate.num;
}

/** The longest frame of `rate`: one tick more than the shorter ones when frames are not whole ticks. */
export function longestFrame(rate: Rate): Ticks {
  return isExactRate(rate) ? frameTicks(rate) : Math.ceil((TICKS_PER_SECOND * rate.den) / rate.num);
}

const TPS_BIG = BigInt(TICKS_PER_SECOND);

/** round(n × TPS × den / num), ties away from zero, exactly. */
function roundedBoundary(n: number, rate: Rate): Ticks {
  const x = BigInt(n) * TPS_BIG * BigInt(rate.den);
  const num = BigInt(rate.num);
  const q = x >= 0n ? (2n * x + num) / (2n * num) : -((-2n * x + num) / (2n * num));
  return Number(q);
}

export function rateToFps(rate: Rate): number {
  return rate.num / rate.den;
}

export function rateLabel(rate: Rate): string {
  return rate.den === 1 ? `${rate.num}` : (rate.num / rate.den).toFixed(3);
}

/** Index of the frame containing `t` (floors toward −∞). */
export function frameAt(t: Ticks, rate: Rate): number {
  if (isExactRate(rate)) return Math.floor(t / frameTicks(rate));
  let n = Math.floor((t * rate.num) / (TICKS_PER_SECOND * rate.den));
  while (roundedBoundary(n, rate) > t) n--;
  while (roundedBoundary(n + 1, rate) <= t) n++;
  return n;
}

/** Where frame `index` starts. */
export function frameStart(index: number, rate: Rate): Ticks {
  return isExactRate(rate) ? index * frameTicks(rate) : roundedBoundary(index, rate);
}

/** The nearest frame boundary (halfway goes to the later one). */
export function snapToFrame(t: Ticks, rate: Rate): Ticks {
  const n = frameAt(t, rate);
  const a = frameStart(n, rate);
  const b = frameStart(n + 1, rate);
  return t - a < b - t ? a : b;
}

export function floorToFrame(t: Ticks, rate: Rate): Ticks {
  return frameStart(frameAt(t, rate), rate);
}

export function ceilToFrame(t: Ticks, rate: Rate): Ticks {
  const a = floorToFrame(t, rate);
  return a === t ? t : frameStart(frameAt(t, rate) + 1, rate);
}

/** A frame count as ticks: whole counts are frame boundaries, fractions lie between them. */
export function framesToTicks(frames: number, rate: Rate): Ticks {
  const n = Math.floor(frames);
  const a = frameStart(n, rate);
  if (n === frames) return a;
  return a + Math.round((frames - n) * (frameStart(n + 1, rate) - a));
}

/** Ticks as a frame count (fractional between boundaries); the inverse of `framesToTicks`. */
export function ticksToFrames(t: Ticks, rate: Rate): number {
  const n = frameAt(t, rate);
  const a = frameStart(n, rate);
  if (a === t) return n;
  return n + (t - a) / (frameStart(n + 1, rate) - a);
}

/** A duration of `frames` frames starting at `anchor`, in ticks (frame boundaries stay boundaries at every rate). */
export function durationTicks(anchor: Ticks, frames: number, rate: Rate): Ticks {
  return framesToTicks(ticksToFrames(anchor, rate) + frames, rate) - anchor;
}

/** `ticks` from `anchor` as a frame count; the inverse of `durationTicks`. */
export function durationFrames(anchor: Ticks, ticks: Ticks, rate: Rate): number {
  return ticksToFrames(anchor + ticks, rate) - ticksToFrames(anchor, rate);
}

/** `t` moved by `n` frames along the project's frame grid (from the frame holding `t`). */
export function stepFrames(t: Ticks, n: number, rate: Rate): Ticks {
  return frameStart(frameAt(t, rate) + n, rate);
}

export function sampleTicks(sampleRate: number): Ticks {
  if (TICKS_PER_SECOND % sampleRate !== 0) throw new RangeError(`Sample rate ${sampleRate} has no exact tick duration`);
  return TICKS_PER_SECOND / sampleRate;
}

/** Index of the sample containing `t` at an exact sample rate. */
export function sampleAt(t: Ticks, sampleRate: number): number {
  return Math.floor(t / sampleTicks(sampleRate));
}

export function secondsToTicks(seconds: number): Ticks {
  return Math.round(seconds * TICKS_PER_SECOND);
}

export function ticksToSeconds(t: Ticks): number {
  return t / TICKS_PER_SECOND;
}

/** Ticks to WebCodecs microseconds (rounded); only for API boundaries. */
export function ticksToMicros(t: Ticks): number {
  return Math.round((t * 1_000_000) / TICKS_PER_SECOND);
}

/**
 * `hh:mm:ss:ff` label using non-drop frame counting. Non-drop timecode is
 * written with colons; a semicolon before the frames marks drop-frame
 * timecode (`timing.ts`, SMPTE Drop), which this is not.
 */
export function formatTimecode(t: Ticks, rate: Rate): string {
  const frame = Math.max(0, frameAt(t, rate));
  const base = Math.round(rate.num / rate.den);
  const ff = frame % base;
  const totalSeconds = Math.floor(frame / base);
  const ss = totalSeconds % 60;
  const mm = Math.floor(totalSeconds / 60) % 60;
  const hh = Math.floor(totalSeconds / 3600);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${two(hh)}:${two(mm)}:${two(ss)}:${two(ff)}`;
}

/**
 * Ticks from typed time, rounded to a frame boundary (unless `snap` is
 * false): "hh:mm:ss:ff" (four fields: frames last), "hh:mm:ss;ff",
 * "mm:ss;ff" or "ss;ff" (frames after a semicolon, as 0.1.3 wrote them),
 * "mm:ss.sss" or plain seconds ("1.5"). Null for anything else or a
 * negative time. Timecode with frames counts frames as `formatTimecode` does
 * (non-drop: a second label is `round(fps)` frames), so it reads back exactly
 * what was written at any rate; without frames the clock is real time.
 */
export function parseTimecode(text: string, rate: Rate, snap = true): Ticks | null {
  let t = text.trim().replace(',', '.');
  // Four colon-separated fields are hh:mm:ss:ff.
  if (!t.includes(';') && t.split(':').length === 4) t = t.replace(/:(\d+)$/, ';$1');
  const num = (s: string) => (/^\d+(\.\d*)?$|^\.\d+$/.test(s) ? Number(s) : NaN);
  let frames = 0;
  const [clock, ff] = t.split(';');
  if (ff !== undefined) {
    if (!/^\d+$/.test(ff)) return null;
    frames = Number(ff);
  }
  const parts = clock.split(':');
  if (!clock || parts.length > 3 || parts.some((p) => !p)) return null;
  const values = parts.map(num);
  if (values.some((v) => !Number.isFinite(v))) return null;
  if (ff !== undefined && values.some((v) => !Number.isInteger(v))) return null;
  const seconds = values.reduce((acc, v) => acc * 60 + v, 0);
  const base = Math.round(rate.num / rate.den);
  if (frames >= base && t.includes(':')) return null;
  const ticks = ff !== undefined ? frameStart(seconds * base + frames, rate) : secondsToTicks(seconds);
  if (ticks < 0) return null;
  return snap ? snapToFrame(ticks, rate) : ticks;
}
