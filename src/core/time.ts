/**
 * Integer project time.
 *
 * All authoritative positions and durations are integer ticks stored in plain
 * JS numbers. 141,120,000 = 2^9 · 3^2 · 5^4 · 7^2, so one frame or one sample
 * is a whole number of ticks for 23.976 to 240 fps (NTSC rates included) and
 * 8 kHz to 192 kHz audio. Number.MAX_SAFE_INTEGER covers about ±738 days.
 *
 * Rules:
 * - Frame boundaries are `index * frameTicks(rate)`. Never compute
 *   `index * den * TICKS_PER_SECOND` directly: it leaves the safe-integer range
 *   after about 35 minutes of NTSC frames.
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

/** Highest project frame rate. */
export const MAX_FRAME_RATE = 240;

/**
 * Why `rate` cannot be a project rate, or null when it can: a fraction of
 * whole numbers from 1 to 240 frames per second whose frames last a whole
 * number of ticks (every NTSC rate ×1000/1001 and most whole rates do; rates
 * such as 23 or 29 fps, whose frames would need rounded boundaries, do not yet).
 */
export function rateProblem(rate: Rate): string | null {
  if (!Number.isInteger(rate.num) || !Number.isInteger(rate.den) || rate.num < 1 || rate.den < 1 || rate.num > 1_000_000 || rate.den > 1_000_000) return 'Type whole numbers (up to 1,000,000) for the rate.';
  const fps = rate.num / rate.den;
  if (fps < 1 || fps > MAX_FRAME_RATE) return `The rate must be from 1 to ${MAX_FRAME_RATE} frames per second.`;
  if (!isExactRate(rate)) return `${fps.toFixed(3)} fps frames do not last a whole number of SandBox time units; such rates are not supported yet.`;
  return null;
}

/** `rate` in lowest terms. */
export function reduceRate(rate: Rate): Rate {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);
  const g = gcd(rate.num, rate.den) || 1;
  return { num: rate.num / g, den: rate.den / g };
}

/** Ticks per frame. Throws for rates without an exact integer frame duration. */
export function frameTicks(rate: Rate): Ticks {
  if (!isExactRate(rate)) throw new RangeError(`Frame rate ${rate.num}/${rate.den} has no exact tick duration`);
  return (TICKS_PER_SECOND / rate.num) * rate.den;
}

export function rateToFps(rate: Rate): number {
  return rate.num / rate.den;
}

export function rateLabel(rate: Rate): string {
  return rate.den === 1 ? `${rate.num}` : (rate.num / rate.den).toFixed(3);
}

/** Index of the frame containing `t` (floors toward −∞). */
export function frameAt(t: Ticks, rate: Rate): number {
  return Math.floor(t / frameTicks(rate));
}

export function frameStart(index: number, rate: Rate): Ticks {
  return index * frameTicks(rate);
}

export function snapToFrame(t: Ticks, rate: Rate): Ticks {
  const f = frameTicks(rate);
  return Math.round(t / f) * f;
}

export function floorToFrame(t: Ticks, rate: Rate): Ticks {
  const f = frameTicks(rate);
  return Math.floor(t / f) * f;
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
 * "mm:ss;ff" or "ss;ff" (frames after a semicolon, as 0.1.3 wrote them;
 * non-drop counting as in `formatTimecode`), "mm:ss.sss" or plain seconds
 * ("1.5"). Null for anything else or a negative time.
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
  const ticks = secondsToTicks(seconds) + frames * frameTicks(rate);
  if (ticks < 0) return null;
  return snap ? snapToFrame(ticks, rate) : ticks;
}
