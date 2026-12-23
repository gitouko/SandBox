/**
 * Browser check of 0.2.8's source timing (run by `tests/e2e/check_v028.py` after `make_media.sh`):
 * a controlled VEGAS project reads the timing oracle (frames carrying their own index, a chirp in
 * each channel) through the real decoders, mixer and compositor, with its AAC laid out each way a
 * file can say (or not say) where its sound starts; then renders of the project are put back in as
 * its media, generation after generation, through the real export. Expected frames and samples are
 * computed here from the oracle's own definition, never from SandBox.
 */
import { resolveAsset, setAssetLoop } from '../../src/core/edit.ts';
import { eventSoundLoop, projectEnd, sourceTime, type Project } from '../../src/core/model.ts';
import { TICKS_PER_SECOND as S, frameStart } from '../../src/core/time.ts';
import { importVeg } from '../../src/core/veg/import.ts';
import type { VegDocument, VegEvent, VegMedia, VegTrack } from '../../src/core/veg/document.ts';
import { PcmCache } from '../../src/audio/pcm.ts';
import { PitchCache, workerBackend } from '../../src/audio/pitch.ts';
import { EventFxCache } from '../../src/audio/eventFx.ts';
import { mixInto, neededAudio, prepareRange } from '../../src/audio/mixer.ts';
import { buildFrame } from '../../src/engine/frame.ts';
import { encoderPriming, leadInFor, planExport, runExport } from '../../src/engine/export.ts';
import { FrameProvider } from '../../src/media/frames.ts';
import { MediaLibrary, probeFile } from '../../src/media/library.ts';
import { Compositor } from '../../src/render/compositor.ts';

const RATE = { num: 30000, den: 1001 };
const W = 320;
const H = 180;
const SR = 48000;
/** The oracle: 150 frames, a chirp per channel (make_media.sh). */
const FRAMES = 150;
const PERIOD = frameStart(FRAMES, RATE);
const chirp = (ch: number, t: number) => (ch === 0 ? 0.5 * Math.sin(2 * Math.PI * (150 * t + 300 * t * t)) : 0.5 * Math.sin(2 * Math.PI * (1200 * t - 100 * t * t)));

const results: { name: string; pass: boolean; detail: string }[] = [];
const out: Record<string, string> = {};
const check = (name: string, pass: boolean, detail: string) => { results.push({ name, pass, detail }); };

/** VEGAS's 100 ns units for a project frame, as VEGAS rounds it. */
const unitsOfFrame = (f: number) => BigInt(Math.round((f * 1e7 * RATE.den) / RATE.num));
const unitsOfSeconds = (s: number) => BigInt(Math.round(s * 1e7));

function vegEvent(kind: 2 | 3, id: bigint, start: bigint, length: bigint, offset: bigint, mediaId = 1): VegEvent {
  return {
    id, kind, flags: 0, start, length, name: '', rate: 1, activeTake: 0, takes: [{ mediaId, stream: 0, offset, remain: 0n, name: '' }], level: 1,
    fadeIn: 0n, fadeOut: 0n, curves: [4, 4, 4, 4], effects: [], audioFx: [], audioFxUnread: false, envelopes: [], headerSize: 0x60,
    ...(kind === 2 ? { audio: { channels: 1000, flags: 0, method: 0, pitch: 0, structSize: 0x28 } } : { video: { flags: 0, keepAspect: true, undersample: 1 } }),
  };
}
const track = (kind: 2 | 3, events: VegEvent[]): VegTrack => ({ kind, name: '', flags: 0, headerSize: 0x38, effects: [], postEffects: [], audioFx: [], audioFxUnread: false, envelopes: [], events });
const MEDIA: VegMedia[] = [
  { id: 1, path: 'C:\\oracle.mp4', generated: false, structSize: 0x60 },
  { id: 2, path: 'C:\\oracle.mp4', generated: false, structSize: 0x60, subclip: { path: 'C:\\oracle.mp4', start: 0n, length: unitsOfSeconds(20), reverse: true, fields: ['0', '200000000', '1'] } },
];
function vegProject(video: VegEvent[], audio: VegEvent[]): Project {
  const doc: VegDocument = {
    version: 0x0b0100, chunks: 0, issues: [], markers: [], outputFx: [], groups: [], media: MEDIA, tracks: [track(3, video), track(2, audio)],
    settings: { width: W, height: H, fps: RATE.num / RATE.den, pixelAspect: 1, pixelFormat: 32, sampleRate: SR, timecode: 0, bpm: 120, beatsPerMeasure: 4, beatNote: 4, videoItemSize: 0x2c0 },
  };
  return importVeg(doc, 'timing.veg').project;
}

/** Every entry bound to `file`, looping, as Replace Media does for a VEGAS project. */
async function bind(p: Project, file: File): Promise<{ project: Project; library: MediaLibrary; lead: number | undefined; first: number }> {
  const library = new MediaLibrary();
  let project = p;
  let lead: number | undefined;
  let first = 0;
  for (const a of Object.values(p.assets)) {
    const probed = await probeFile(file, a.id);
    project = resolveAsset(project, a.id, probed.asset, probed.unstatedLead);
    project = setAssetLoop(project, a.id, true) ?? project;
    library.attach(a.id, probed.media);
    lead = project.assets[a.id].audio?.lead;
    first = probed.media.audio ? await probed.media.audio.getFirstTimestamp() : 0;
  }
  return { project, library, lead, first };
}

async function sound(p: Project, library: MediaLibrary): Promise<[Float32Array, Float32Array]> {
  const n = Math.round((projectEnd(p) * SR) / S);
  const L = new Float32Array(n);
  const R = new Float32Array(n);
  const pcm = new PcmCache(library);
  const pitch = new PitchCache(library, pcm, workerBackend);
  const fx = new EventFxCache(library, workerBackend);
  for (let at = 0; at < n; at += SR) {
    const len = Math.min(SR, n - at);
    const t0 = (at * S) / SR;
    const t1 = ((at + len) * S) / SR;
    await Promise.all(neededAudio(p, pcm, t0, t1).map((r) => pcm.load(r.assetId, r.i0, r.i1)));
    const [r0, r1] = prepareRange(p, t0, t1);
    await pitch.prepare(p, r0, r1, true);
    await fx.prepare(p, pcm, pitch, r0, r1, true);
    if (mixInto(p, pcm, at, len, L.subarray(at, at + len), R.subarray(at, at + len), pitch, fx)) throw new Error('missing sound');
  }
  pitch.dispose(); fx.dispose();
  return [L, R];
}

const compositor = new Compositor(new OffscreenCanvas(16, 16));
/** The index the frame at project frame n carries (−1: no picture there, black). */
async function frameIndex(p: Project, library: MediaLibrary, frames: FrameProvider, n: number): Promise<number> {
  const built = await buildFrame(p, frameStart(n, RATE), library, frames, 'exact', true, undefined, RATE);
  // The oracle's frame 0 is black too: no picture at all is told apart by having no layer.
  const empty = built.tracks.every((t) => !t.layers.length);
  try { compositor.render(built.tracks, [W, H], 1, { output: built.output, capture: true }); } finally { built.release(); }
  if (empty) return -1;
  const px = compositor.captured!.data;
  const y = (H >> 1) * W;
  let index = 0;
  for (let b = 0; b < 10; b++) if (px[(y + b * 32 + 16) * 4] > 128) index |= 1 << b;
  return index;
}

/** Per event: how far the sound comes after what the oracle predicts (samples, by cross-correlation within ±8) and their correlation. */
function compare(got: Float32Array, ch: number, s0: number, s1: number, expect: (i: number) => number): { lag: number; corr: number; peak: number } {
  const a = got.subarray(s0, s1);
  const b = Float32Array.from({ length: s1 - s0 }, (_, k) => expect(s0 + k));
  const reach = 8;
  let best = { lag: 0, corr: -2 };
  for (let lag = -reach; lag <= reach; lag++) {
    let xy = 0, xx = 0, yy = 0;
    for (let k = reach; k < a.length - reach; k++) { const x = a[k + lag]; const y = b[k]; xy += x * y; xx += x * x; yy += y * y; }
    const c = xy / Math.sqrt(xx * yy + 1e-20);
    if (c > best.corr) best = { lag, corr: c };
  }
  void ch;
  return { ...best, peak: a.reduce((m, v) => Math.max(m, Math.abs(v)), 0) };
}

const file = async (name: string) => new File([await (await fetch(`/tests/e2e/media/${name}`)).blob()], name, { lastModified: 1700000000000 });
const b64 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); };

// Part A: one project, the oracle's AAC laid out four ways (and PCM).
const pictures = [
  vegEvent(3, 1n, 0n, unitsOfFrame(10), unitsOfFrame(20)),                    // on a frame
  vegEvent(3, 2n, unitsOfFrame(10), unitsOfFrame(10), unitsOfFrame(40) - 2n), // 0.2 µs before one: that frame
  vegEvent(3, 3n, unitsOfFrame(20), unitsOfFrame(10), unitsOfFrame(160)),     // past the end: round the file
  vegEvent(3, 4n, unitsOfFrame(30), unitsOfFrame(10), unitsOfSeconds(5)),     // a reversed subclip read 15 s from its end: past the file
  vegEvent(3, 5n, unitsOfFrame(40), unitsOfFrame(10), unitsOfFrame(70) + unitsOfFrame(1) / 2n, 1), // mid-frame: the frame it is in
];
pictures[3].takes[0].mediaId = 2;
const sounds = [
  vegEvent(2, 11n, 0n, unitsOfFrame(10), unitsOfSeconds(0.25) + 3541n),       // a fraction of a sample in
  vegEvent(2, 12n, unitsOfFrame(10), unitsOfFrame(10), unitsOfSeconds(1)),
  vegEvent(2, 13n, unitsOfFrame(20), unitsOfFrame(10), unitsOfSeconds(6)),     // past the end: round the file by whole samples
  vegEvent(2, 14n, unitsOfFrame(30), unitsOfFrame(10), unitsOfSeconds(5), 2),  // the subclip's sound: silent
];
const base = vegProject(pictures, sounds);
const expectPictures = [[20, 1], [40, 1], [10, 1], [-1, 0], [70, 1]];

for (const [layout, name, wantLead] of [['PCM', 'oracle.wav', undefined], ['AAC, edit list stating 1024', 'oracle-stated.mp4', undefined], ['AAC as SandBox 0.2.8 renders it (2112, stated)', 'oracle-028.mp4', undefined], ['AAC as VEGAS renders it (2112, unstated)', 'oracle-vegas.mp4', 2112]] as const) {
  try {
    const { project, library, lead } = await bind(base, await file(name));
    check(`${layout}: start of sound`, lead === wantLead, `lead ${lead ?? 'none'}, expected ${wantLead ?? 'none'}`);
    const [L, R] = await sound(project, library);
    const events = project.tracks[1].events;
    for (const [i, e] of events.entries()) {
      const s0 = Math.round((e.start * SR) / S) + 64;
      const s1 = Math.round(((e.start + e.length) * SR) / S) - 64;
      const period = eventSoundLoop(project.assets[(e.source as { assetId: string }).assetId], e)?.period ?? 0;
      const at = (k: number) => { let s = sourceTime(e, (k * S) / SR); if (period) s = ((s % period) + period) % period; return s / S; };
      for (const [ch, got] of [[0, L], [1, R]] as const) {
        const r = compare(got, ch, s0, s1, (k) => (e.subclip && (at(k) < 0 || at(k) >= PERIOD / S) ? 0 : chirp(ch, at(k))));
        if (e.subclip) check(`${layout}: sound event ${i + 1} (a subclip past the file) is silent, ch ${ch}`, r.peak === 0, `peak ${r.peak.toFixed(5)}`);
        else check(`${layout}: sound event ${i + 1} reads the oracle's own samples, ch ${ch}`, r.lag === 0 && r.corr > (name.endsWith('.wav') ? 0.9999 : 0.995), `lag ${r.lag}, correlation ${r.corr.toFixed(5)}`);
      }
    }
    if (name.endsWith('.mp4')) {
      const frames = new FrameProvider(library);
      for (const [i, [want]] of expectPictures.entries()) {
        const got = [];
        for (let k = 0; k < 10; k += 3) got.push(await frameIndex(project, library, frames, 10 * i + k));
        const expected = [0, 3, 6, 9].map((k) => (want < 0 ? -1 : (want + k) % FRAMES));
        check(`${layout}: picture event ${i + 1} shows frames ${expected.join(', ')}`, got.join() === expected.join(), `got ${got.join(', ')}`);
      }
      frames.dispose();
    }
  } catch (e) {
    check(`${layout}`, false, `threw ${(e as Error).message}`);
  }
}

// Part B: renders put back in as the project's media, five generations: halves swapped each time
// (a source time half the file ahead, going round it), so after n generations a frame shows the
// oracle's frame n × 75 ahead and the sound is n × 2.5025 s ahead, to the sample.
const HALF = 75;
const swap = vegProject(
  [vegEvent(3, 21n, 0n, unitsOfFrame(HALF), unitsOfFrame(HALF)), vegEvent(3, 22n, unitsOfFrame(HALF), unitsOfFrame(HALF), unitsOfFrame(2 * HALF))],
  [vegEvent(2, 31n, 0n, unitsOfFrame(HALF), unitsOfFrame(HALF)), vegEvent(2, 32n, unitsOfFrame(HALF), unitsOfFrame(HALF), unitsOfFrame(2 * HALF))],
);
// The codec this browser renders MP4 sound with, what its encoder puts first, and the lead-in an AAC
// render gets for it (here forced onto whatever the codec is, to run the mechanism where AAC is missing).
const probe = vegProject([], [vegEvent(2, 50n, 0n, unitsOfFrame(2), 0n)]);
const codec = (await planExport(probe, 'mp4')).audioCodec as 'aac' | 'opus';
const priming = await encoderPriming(codec);
const forced = leadInFor('aac', priming);
const meta = { codec, priming, leadIn: forced };
check(`render codec ${codec}: its encoder puts ${priming} samples first, so the lead-in is ${forced} (2112 together)`, priming >= 0 && forced + Math.min(priming, 2112) === 2112, JSON.stringify(meta));
for (const [label, leadIn] of [[`stated lead-in of ${forced} (as AAC renders)`, forced], ['the codec\'s own start only', 0]] as const) {
  let clip = await file('oracle-028.mp4');
  for (let n = 1; n <= 5; n++) {
    try {
      const { project, library, lead, first } = await bind(swap, clip);
      if (n > 1) check(`${label}: generation ${n - 1} put back in is read from its first sample`, lead === undefined && first < 0, `lead ${lead ?? 'none'}, first timestamp ${first.toFixed(5)} s`);
      const plan = { ...(await planExport(project, 'mp4', { width: W, height: H, rate: RATE, fit: 'letterbox' })), leadIn };
      const blob = await runExport(project, library, plan, null, () => {}, new AbortController().signal);
      const bytes = new Uint8Array(await blob!.arrayBuffer());
      out[`${leadIn === forced ? 'lead' : 'plain'}-gen${n}.mp4`] = b64(bytes);
      clip = new File([bytes], `gen${n}.mp4`, { lastModified: 1700000000000 + n });
      // What the engine reads from this render, as the next generation would: frames and sound.
      const shown = vegProject([vegEvent(3, 41n, 0n, unitsOfFrame(2 * HALF), 0n)], [vegEvent(2, 42n, 0n, unitsOfFrame(2 * HALF), 0n)]);
      const read = await bind(shown, clip);
      const frames = new FrameProvider(read.library);
      const got = [];
      for (const k of [0, 1, 37, 74, 75, 76, 112, 149]) got.push(await frameIndex(read.project, read.library, frames, k));
      frames.dispose();
      const expected = [0, 1, 37, 74, 75, 76, 112, 149].map((k) => (k + n * HALF) % FRAMES);
      check(`${label}: generation ${n} shows the oracle's frames ${n * HALF} ahead`, got.join() === expected.join(), `got ${got.join(', ')}; expected ${expected.join(', ')}`);
      const [L] = await sound(read.project, read.library);
      const ahead = (n * HALF * RATE.den) / RATE.num;
      const len = Math.round((PERIOD * SR) / S);
      const r = compare(L, 0, 2000, len - 2000, (k) => { const t = k / SR + ahead; return chirp(0, ((t * S) % PERIOD) / S); });
      check(`${label}: generation ${n}'s sound is the oracle ${(n * 2.5025).toFixed(4)} s ahead, to the sample`, r.lag === 0 && r.corr > 0.95, `lag ${r.lag}, correlation ${r.corr.toFixed(4)}`);
    } catch (e) {
      check(`${label}: generation ${n}`, false, `threw ${(e as Error).message}`);
      break;
    }
  }
}

Object.assign(window, { results, renders: out, meta, done: true });
