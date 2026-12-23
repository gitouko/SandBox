/**
 * Pitch processing worker: runs `SegmentShifter` over one run at a time and
 * posts the output in pieces. A cancel message stops the run between pieces.
 */

import wasmUrl from './stretch/stretch.wasm?url';
import { SegmentShifter, createStretchModule, type StretchModule, type Voice } from './stretch.ts';

interface Job { id: number; rate: number; cents: number | Voice; input: Float32Array[] }

let mod: Promise<StretchModule> | null = null;
const queue: Job[] = [];
const canceled = new Set<number>();
let running = false;

const scope = self as unknown as { onmessage: ((ev: MessageEvent) => void) | null; postMessage(m: unknown, transfer?: Transferable[]): void };

scope.onmessage = (ev: MessageEvent) => {
  const m = ev.data as Job | { cancel: number };
  if ('cancel' in m) canceled.add(m.cancel);
  else queue.push(m);
  if (!running) void run();
};

/** Lets cancel messages arrive between pieces. */
const yieldTask = () => new Promise<void>((r) => setTimeout(r, 0));

async function run(): Promise<void> {
  running = true;
  try {
    let job: Job | undefined;
    while ((job = queue.shift())) {
      if (canceled.delete(job.id)) continue;
      try {
        mod ??= fetch(wasmUrl).then((r) => r.arrayBuffer()).then(createStretchModule);
        const sh = new SegmentShifter(await mod, job.input, job.rate, job.cents);
        while (!sh.finished) {
          await yieldTask();
          if (canceled.delete(job.id)) { sh.close(); break; }
          const offset = sh.delivered;
          const data = sh.step();
          scope.postMessage({ id: job.id, offset, data }, data.map((c) => c.buffer));
        }
        if (sh.finished) scope.postMessage({ id: job.id, done: true });
      } catch (e) {
        scope.postMessage({ id: job.id, error: (e as Error).message || String(e) });
      }
    }
  } finally {
    running = false;
  }
}
