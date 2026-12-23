/**
 * Writes the .veg that `check_v034.py` V imports: subclips from the middle of `index.mp4` (frames that carry
 * their own number) and of `oracle.wav`. node tests/e2e/subclip_veg.ts <file>
 */
import { writeFileSync } from 'node:fs';
import { project, U } from '../vegWriter.ts';

const clip = (file: string, n: number, start: bigint, length: bigint, reverse = 0) => `META:\\SubClip\\{C:\\${file}} (${n})[${start}][${length}][${reverse}]`;
const take = (media: number, length: bigint, name: string) => [{ media, offset: 0n, remain: length, name }];
writeFileSync(process.argv[2], project({
  fps: 30,
  media: [
    { id: 20, path: clip('index.mp4', 1, 2n * U, U) }, { id: 21, path: clip('oracle.wav', 1, U, U) },
    { id: 22, path: clip('index.mp4', 2, U, U / 2n, 1) },
  ],
  events: [
    { kind: 3, start: 0n, length: U / 2n, offset: 0n, takes: take(20, U, 'a second') },
    // Longer than the subclip: VEGAS repeats it.
    { kind: 3, start: 5n * U, length: (5n * U) / 2n, offset: 0n, takes: take(20, U, 'a second') },
    { kind: 3, start: 10n * U, length: U / 5n, offset: 0n, takes: take(22, U / 2n, 'backward') },
    { kind: 2, start: 0n, length: U / 2n, offset: 0n, takes: take(21, U, 'sound') },
  ],
}));
