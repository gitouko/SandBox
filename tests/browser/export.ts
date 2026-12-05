/**
 * Browser check: the export path end to end, including its failure modes.
 * Open /tests/browser/export.html from `npm run dev` after running
 * tests/e2e/make_media.sh. Each scenario renders a small project into a
 * simulated destination file that follows FileSystemWritableFileStream
 * semantics: writes go to a pending copy, close() replaces the destination,
 * abort() discards the pending copy and leaves the destination untouched.
 */
import { ALL_FORMATS, BufferSource, Input, VideoSampleSink } from 'mediabunny';
import { addAsset, insertMedia, trimEvents } from '../../src/core/edit.ts';
import { DEFAULT_SETTINGS, createProject, type Project } from '../../src/core/model.ts';
import { TICKS_PER_SECOND } from '../../src/core/time.ts';
import { RenderError } from '../../src/engine/frame.ts';
import { planExport, runExport, type ExportPlan } from '../../src/engine/export.ts';
import { MediaLibrary, probeFile } from '../../src/media/library.ts';

const S = TICKS_PER_SECOND;
const ORIGINAL = new Uint8Array([79, 76, 68]); // "OLD": what the destination held before the render

/** A WritableStream with the File System Access API's commit-on-close behavior. */
class FakeFile extends WritableStream<{ type: 'write'; position: number; data: Uint8Array }> {
  readonly log: string[];
  destination: Uint8Array = ORIGINAL;
  constructor(failAfterBytes = Infinity) {
    const log: string[] = [];
    let pending = new Uint8Array(0);
    let written = 0;
    const self = { commit: (_b: Uint8Array) => {} };
    super({
      write(chunk) {
        written += chunk.data.byteLength;
        if (written > failAfterBytes) throw new DOMException('Simulated disk full', 'QuotaExceededError');
        const end = chunk.position + chunk.data.byteLength;
        if (end > pending.length) { const grown = new Uint8Array(end); grown.set(pending); pending = grown; }
        pending.set(chunk.data, chunk.position);
        if (!log.includes('write')) log.push('write');
      },
      close() { log.push('close'); self.commit(pending); },
      abort() { log.push('abort'); },
    });
    this.log = log;
    self.commit = (b) => { this.destination = b; };
  }

  /** Like FileSystemWritableFileStream.write: takes the stream's lock for the duration of the call. */
  async write(chunk: { type: 'write'; position: number; data: Uint8Array }): Promise<void> {
    const w = this.getWriter();
    try { await w.write(chunk); } finally { w.releaseLock(); }
  }
}

/** A blob whose streamed reads fail past `limit` bytes, like a file that became unreadable on disk. */
class FailingBlob extends Blob {
  private readonly limit: number;
  constructor(inner: Blob, limit: number) {
    super([inner]);
    this.limit = limit;
  }
  override stream(): ReadableStream<Uint8Array<ArrayBuffer>> {
    const reader = super.stream().getReader();
    let sent = 0;
    const limit = this.limit;
    return new ReadableStream({
      async pull(c) {
        if (sent >= limit) { c.error(new DOMException('The requested file could not be read.', 'NotReadableError')); return; }
        const { done, value } = await reader.read();
        if (done) { c.close(); return; }
        const n = Math.min(value.length, limit - sent);
        c.enqueue(value.subarray(0, n));
        sent += n;
      },
    });
  }
}

/** Media whose bytes from `failFrom` on cannot be streamed (Mediabunny reads files through blob streams). */
function unreadableFrom(file: File, failFrom: number): File {
  return new (class extends File {
    override slice(start = 0, end?: number, type?: string): Blob {
      const inner = File.prototype.slice.call(file, start, end, type);
      return (end ?? file.size) <= failFrom ? inner : new FailingBlob(inner, Math.max(0, failFrom - start));
    }
  })([file], file.name, { lastModified: file.lastModified });
}

async function media(name: string, failFrom?: number) {
  const blob = await (await fetch(`/tests/e2e/media/${name}`)).blob();
  const file = new File([blob], name, { lastModified: 1700000000000 });
  return probeFile(failFrom === undefined ? file : unreadableFrom(file, Math.round(file.size * failFrom)));
}

function baseProject(): Project {
  return createProject({ ...DEFAULT_SETTINGS, width: 640, height: 360 });
}

async function project(library: MediaLibrary, clips: { name: string; at: number; length?: number; failFrom?: number }[]): Promise<Project> {
  let p = baseProject();
  for (const c of clips) {
    const { asset, media: m } = await media(c.name, c.failFrom);
    library.attach(asset.id, m);
    if (!p.assets[asset.id]) p = addAsset(p, asset);
    const r = insertMedia(p, asset.id, c.at * S);
    p = r.project;
    if (c.length !== undefined) p = trimEvents(p, r.ids, 'end', c.length * S - asset.duration);
  }
  return p;
}

async function inspect(bytes: Uint8Array) {
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS });
  const video = await input.getPrimaryVideoTrack();
  const audio = await input.getPrimaryAudioTrack();
  const frames = video ? (await video.computePacketStats()).packetCount : 0;
  const luma = async (t: number) => {
    const sample = await new VideoSampleSink(video!).getSample(t);
    const c = new OffscreenCanvas(64, 36);
    const g = c.getContext('2d')!;
    sample!.draw(g, 0, 0, 64, 36);
    sample!.close();
    const d = g.getImageData(0, 0, 64, 36).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += d[i] + d[i + 1] + d[i + 2];
    return sum / (d.length / 4) / 3;
  };
  return { frames, audio: !!audio, luma, dispose: () => input.dispose() };
}

interface Result { name: string; pass: boolean; detail: string }
const results: Result[] = [];

async function scenario(name: string, run: () => Promise<{ pass: boolean; detail: string }>) {
  try {
    results.push({ name, ...(await run()) });
  } catch (e) {
    results.push({ name, pass: false, detail: `threw ${(e as Error).name}: ${(e as Error).message}` });
  }
  render();
}

function render() {
  const out = document.getElementById('out')!;
  out.innerHTML = `<table><tr><th>Scenario</th><th>Result</th><th>Detail</th></tr>${results.map((r) =>
    `<tr><td>${r.name}</td><td class="${r.pass ? 'pass' : 'fail'}">${r.pass ? 'pass' : 'FAIL'}</td><td>${r.detail.replace(/</g, '&lt;')}</td></tr>`).join('')}</table>`;
}

/** Renders and reports the outcome: either the committed file, or the error. */
async function render1(p: Project, library: MediaLibrary, file: FakeFile, plan?: ExportPlan, abortAt?: number) {
  const controller = new AbortController();
  let frames = 0;
  try {
    await runExport(p, library, plan ?? await planExport(p, 'mp4'), file as unknown as FileSystemWritableFileStream, (pr) => {
      frames = pr.frame;
      if (abortAt !== undefined && pr.frame >= abortAt) controller.abort();
    }, controller.signal);
    return { ok: true as const, frames };
  } catch (e) {
    return { ok: false as const, error: e as Error, frames };
  }
}

const untouched = (f: FakeFile) => f.destination === ORIGINAL && !f.log.includes('close');

await scenario('Normal render commits a complete file', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'clipA.mp4', at: 0, length: 1 }]);
  const f = new FakeFile();
  const r = await render1(p, lib, f);
  if (!r.ok) return { pass: false, detail: r.error.message };
  const info = await inspect(f.destination);
  info.dispose();
  const pass = f.log.join() === 'write,close' && info.frames === 30 && info.audio;
  return { pass, detail: `log ${f.log.join()}; ${info.frames} frames; audio ${info.audio}` };
});

await scenario('Empty timeline region renders black, not an error', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'clipA.mp4', at: 0, length: 0.5 }, { name: 'clipA.mp4', at: 1, length: 0.5 }]);
  const f = new FakeFile();
  const r = await render1(p, lib, f);
  if (!r.ok) return { pass: false, detail: r.error.message };
  const info = await inspect(f.destination);
  const gap = await info.luma(0.75);
  const content = await info.luma(1.2);
  info.dispose();
  return { pass: info.frames === 45 && gap < 4 && content > 30, detail: `${info.frames} frames; gap luma ${gap.toFixed(1)}, content luma ${content.toFixed(1)}` };
});

await scenario('Audio shorter than video: render completes', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'shortaudio.mp4', at: 0 }]);
  const f = new FakeFile();
  const r = await render1(p, lib, f);
  if (!r.ok) return { pass: false, detail: r.error.message };
  const info = await inspect(f.destination);
  info.dispose();
  return { pass: info.frames === 60, detail: `${info.frames} frames` };
});

await scenario('Video shorter than audio: last frame holds to the event end', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'shortvideo.mp4', at: 0 }]);
  const f = new FakeFile();
  const r = await render1(p, lib, f);
  if (!r.ok) return { pass: false, detail: r.error.message };
  const info = await inspect(f.destination);
  const held = await info.luma(1.5);
  info.dispose();
  return { pass: info.frames === 60 && held > 30, detail: `${info.frames} frames; luma at 1.5 s ${held.toFixed(1)}` };
});

await scenario('Variable frame rate source: every output frame is rendered', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'vfr.mp4', at: 0 }]);
  const f = new FakeFile();
  const r = await render1(p, lib, f);
  if (!r.ok) return { pass: false, detail: r.error.message };
  const info = await inspect(f.destination);
  // Frames 7–9 of each ten are missing in the source; the frame before them holds.
  const gap = await info.luma(0.27);
  info.dispose();
  // The source ends after its last kept frame (n = 56), so the event is 57 frames long.
  const expected = Math.ceil((Object.values(p.assets)[0].duration / S) * 30 - 1e-6);
  return { pass: expected === 57 && info.frames === expected && gap > 30, detail: `${info.frames} frames (event ${expected}); luma inside a source gap ${gap.toFixed(1)}` };
});

await scenario('Undecodable frames fail the render and leave the destination untouched', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'faststart.mp4', at: 0, failFrom: 0.5 }]);
  const f = new FakeFile();
  const r = await render1(p, lib, f);
  if (r.ok) return { pass: false, detail: `reported success after ${r.frames} frames; log ${f.log.join()}` };
  const named = r.error instanceof RenderError && r.error.message.includes('faststart.mp4');
  return { pass: named && untouched(f) && f.log.includes('abort'), detail: `${r.error.name}: ${r.error.message} (after ${r.frames} frames); log ${f.log.join()}` };
});

await scenario('Cancel discards the partial file', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'clipA.mp4', at: 0, length: 2 }]);
  const f = new FakeFile();
  const r = await render1(p, lib, f, undefined, 5);
  if (r.ok) return { pass: false, detail: 'completed despite cancel' };
  return { pass: r.error.name === 'AbortError' && untouched(f) && f.log.includes('abort'), detail: `${r.error.name}; log ${f.log.join()}; destination ${f.destination === ORIGINAL ? 'unchanged' : 'REPLACED'}` };
});

await scenario('Encoder setup failure before rendering is reported and cleaned up', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'clipA.mp4', at: 0, length: 0.5 }]);
  const plan = { ...(await planExport(p, 'mp4')), videoBitrate: -1 };
  const f = new FakeFile();
  const r = await render1(p, lib, f, plan);
  if (r.ok) return { pass: false, detail: 'reported success' };
  return { pass: untouched(f) && f.log.includes('abort'), detail: `${r.error.name}: ${r.error.message}; log ${f.log.join()}` };
});

await scenario('Encoder rejecting its configuration fails the render', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'clipA.mp4', at: 0, length: 0.5 }]);
  // This Chrome has no HEVC encoder, so configuring one fails inside the render.
  const plan = { ...(await planExport(p, 'mp4')), videoCodec: 'hevc' } as unknown as ExportPlan;
  const f = new FakeFile();
  const r = await render1(p, lib, f, plan);
  if (r.ok) return { pass: false, detail: `reported success; log ${f.log.join()}` };
  return { pass: untouched(f) && f.log.includes('abort'), detail: `${r.error.name}: ${r.error.message}; log ${f.log.join()}` };
});

await scenario('Write failure while finalizing is reported; destination untouched', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'clipA.mp4', at: 0, length: 0.5 }]);
  const f = new FakeFile(1000);
  const r = await render1(p, lib, f);
  if (r.ok) return { pass: false, detail: `reported success; log ${f.log.join()}` };
  return { pass: untouched(f), detail: `${r.error.name}: ${r.error.message}; log ${f.log.join()}` };
});

await scenario('Audio the browser cannot decode is not silently dropped', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'clipA.mp4', at: 0, length: 0.5 }]);
  const id = Object.keys(p.assets)[0];
  const m = lib.get(id)!;
  lib.attach(id, { ...m, audio: undefined });
  const f = new FakeFile();
  const r = await render1(p, lib, f);
  if (r.ok) return { pass: false, detail: `reported success without the audio; log ${f.log.join()}` };
  return { pass: r.error instanceof RenderError && untouched(f), detail: r.error.message };
});

await scenario('Offline media is refused before rendering', async () => {
  const lib = new MediaLibrary();
  const p = await project(lib, [{ name: 'clipA.mp4', at: 0, length: 0.5 }]);
  lib.release(Object.keys(p.assets)[0]);
  const f = new FakeFile();
  const r = await render1(p, lib, f);
  if (r.ok) return { pass: false, detail: `reported success; log ${f.log.join()}` };
  return { pass: r.error instanceof RenderError && untouched(f), detail: r.error.message };
});

(window as unknown as { results: Result[] }).results = results;
(window as unknown as { done: boolean }).done = true;
