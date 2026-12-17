/**
 * R250, Kirkpatrick and Stoll's shift-register random numbers, seeded by a linear congruential
 * generator, as VEGAS's Film Grain draws from it: the same seed always gives the same grain.
 * Adapted from BananaV's `r250.rs` (GPL-3.0-or-later, revision b90f413).
 */
export function r250(seed: number): () => number {
  let state = seed >>> 0;
  const rand = () => { state = (Math.imul(state, 214013) + 2531011) >>> 0; return (state >>> 16) & 0x7fff; };
  const x = new Uint32Array(250);
  for (let i = 249; i >= 0; i--) {
    const r1 = rand();
    const r2 = rand();
    const r3 = rand();
    x[i] = r3 + Math.imul(r2, 0x20000) + Math.imul(r1, 4);
  }
  // 32 words made independent, a bit each.
  let bit = 0x80000000;
  let mask = 0xffffffff;
  for (let k = 3; bit !== 0; k += 7) {
    x[k] = (x[k] & mask) | bit;
    bit >>>= 1;
    mask >>>= 1;
  }
  let i = 0;
  let j = 103;
  return () => {
    x[i] ^= x[j];
    const v = x[i];
    i = (i + 1) % 250;
    j = (j + 1) % 250;
    return v;
  };
}
