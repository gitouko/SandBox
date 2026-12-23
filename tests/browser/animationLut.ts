import { lutValue, parseCube } from '../../src/core/lut.ts';
/** A small table that is no identity: channels mixed with each other and bent. */
export function cubeText(k: number): string {
  const n = 5;
  const rows: string[] = [];
  for (let b = 0; b < n; b++) for (let g = 0; g < n; g++) for (let r = 0; r < n; r++) rows.push([g * b, b * r, r].map((v, i) => ((v / (n - 1) ** (i < 2 ? 2 : 1)) ** (1 / (1 + k))).toFixed(5)).join(' '));
  return lutValue(parseCube(`LUT_3D_SIZE ${n}\n${rows.join('\n')}\n`, 'turned'));
}
