/** VEGAS time: signed 64-bit counts of 100 ns. */

import { TICKS_PER_SECOND, type Ticks } from '../time.ts';

const UNITS = 10_000_000n;
const TPS = BigInt(TICKS_PER_SECOND);

/** Units → ticks (× 1764/125), to the nearest tick (ties away from zero), refusing values beyond the safe range. */
export function unitsToTicks(u: bigint): Ticks {
  const n = u * TPS;
  const q = n >= 0n ? (n + UNITS / 2n) / UNITS : -((-n + UNITS / 2n) / UNITS);
  if (q > BigInt(Number.MAX_SAFE_INTEGER) || q < -BigInt(Number.MAX_SAFE_INTEGER)) throw new RangeError('A time in the project is beyond SandBox\'s range.');
  return Number(q);
}
