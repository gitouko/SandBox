/**
 * 0.3.4: Audio Track FX as VEGAS 5 writes them, one chunk per plug-in in a list of its own, which
 * every version before read as no effects at all, without a word about it. Synthetic files with
 * the list's layout; the owner's project the layout was read from when present
 * (tests/e2e/media/veg, private).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { readVeg } from '../src/core/veg/read.ts';
import { UNREAD_ITEM, importVeg } from '../src/core/veg/import.ts';
import { originalProblem, reviseNative } from '../src/core/veg/revise.ts';
import { recoverableCount, reevaluateNative } from '../src/core/veg/recover.ts';
import { parseProjectFile, serializeProject } from '../src/core/projectFile.ts';
import { createAudioEffect, type AudioEffect } from '../src/core/audioEffects.ts';
import { setTrack } from '../src/core/edit.ts';
import type { Project, Track } from '../src/core/model.ts';
import { audioChain, audioItem, guid, project, S, U } from './vegWriter.ts';
import { mixBlocks, pcmOf } from './audio024.ts';

const GATE = '869419DD-501F-11D3-8CDC-00C04F6B8E4C';
const EQ = '8CB69A0A-10E8-11D2-9B89-00104B8D13C2';
const COMPRESSOR = '23C9F225-40EC-11D2-9D36-00C04F8EDC1E';
const DISTORTION = '39224540-6F92-11D0-AEBC-00A0C9053912';
const DELAY = '00000001-0F56-11D2-9887-00A0C969725B';
const FORMAT = 'C400F99B-0C6E-444C-8F20-98DB216BE56E';

/** Settings: a format GUID, then words. */
const words = (...v: number[]) => { const s = new S(0).raw(guid(FORMAT)); for (const x of v) s.raw(new S(4).u32(0, x).bytes); return s.bytes; };
const floats = (f: number[], ...w: number[]) => { const s = new S(0).raw(guid(FORMAT)); for (const x of f) s.raw(new S(4).f32(0, x).bytes); for (const x of w) s.raw(new S(4).u32(0, x).bytes); return s.bytes; };
const gate = audioItem(GATE, 'Track Noise Gate', words(3, 100, -800, 0, 0));
const squash = (ratio: number, input = 0) => audioItem(COMPRESSOR, 'Track Compressor', floats([input, 0, -20, ratio, 15, 250], 1, 0, 0, 0, 0));
const delay = (short = 0) => audioItem(DELAY, 'ExpressFX Delay', words(500, 140, 900, 0), { short });
const events = [{ kind: 3 as const, start: 0n, length: U, offset: 0n, id: 1n }, { kind: 2 as const, start: 0n, length: 2n * U, offset: 0n, id: 2n }];
const veg5 = (audioItems: Uint8Array[], more: object = {}) => project({ version: 0x050000, events, audioItems, ...more });
const audio = (p: Project) => p.tracks.find((t): t is Track => t.type === 'audio')!;
const load = (b: Uint8Array) => importVeg(readVeg(b), 'old.veg');
const codes = (r: ReturnType<typeof load>) => r.report.items.map((i) => i.code);

test('every item of the list is a plug-in of the track, in the file\'s order, duplicates too', () => {
  const doc = readVeg(veg5([gate, squash(4), delay(), squash(8)]));
  assert.equal(doc.version, 0x050000);
  const t = doc.tracks[1];
  assert.deepEqual(t.audioFx.map((a) => [a.plugin, a.name]), [[GATE, 'Track Noise Gate'], [COMPRESSOR, 'Track Compressor'], [DELAY, 'ExpressFX Delay'], [COMPRESSOR, 'Track Compressor']]);
  assert.ok(t.audioFx.every((a) => a.item!.missing === 0 && !a.bypass && !a.unread));
  assert.equal(doc.tracks[0].audioFx.length, 0, 'the video track has none');
  assert.ok(doc.tracks[1].events.every((e) => !e.audioFx.length), 'no event got one');
  const { project: p } = load(veg5([gate, squash(4), delay(), squash(8)]));
  const fx = audio(p).audioEffects!;
  assert.deepEqual(fx.map((f) => f.kind), ['track-gate', 'track-compressor', 'express-delay', 'track-compressor']);
  assert.deepEqual([fx[1], fx[3]].map((f) => (f.params as { ratio: number }).ratio), [4, 8]);
  assert.equal(new Set(fx.map((f) => f.id)).size, 4);
  assert.deepEqual(audio(p).native!.records!.map((r) => [r.position, r.mapped]), fx.map((f, i) => [i, f.id]));
  const again = audio(parseProjectFile(serializeProject(p, '0.3.4')).project);
  assert.deepEqual(again.audioEffects, fx);
  assert.deepEqual(again.native, audio(p).native);
});

test('settings VEGAS cut short are used as far as they go, said so, and never filled in', () => {
  const next = audioItem(COMPRESSOR, 'Track Compressor', floats([1, 2, 3, 4, 5, 6], 1, 0));
  const doc = readVeg(veg5([delay(2), next]));
  const [d, c] = doc.tracks[1].audioFx;
  assert.equal(d.settings.length, 30);
  assert.equal(d.item!.missing, 2);
  assert.equal(c.item!.missing, 0);
  const r = load(veg5([delay(2), next]));
  assert.deepEqual(audio(r.project).audioEffects![0].params, { mix: 0.5, delay: 14, decay: 0.9 });
  const said = r.report.items.find((i) => i.code === 'track-audio-fx-short')!;
  assert.equal(said.native, '30 of 32 bytes');
  assert.equal(audio(r.project).native!.records![0].read, 'inferred');
});

test('an item that does not fit its own sizes keeps its place and bytes and is reported; the rest are read', () => {
  const edit = (at: number, v: number) => { const x = squash(4).slice(); new DataView(x.buffer).setUint32(at, v, true); return x; };
  const name = 'Track Compressor'.length;
  const cases: [string, Uint8Array][] = [
    ['another layout', edit(0, 12)],
    ['first size', edit(4, 0x7fffffff)],
    ['second size', edit(0x0c, 3)],
    ['oversized name', edit(0x24, 0xffffff)],
    ['name one short: no terminator', edit(0x24, name - 1)],
    ['settings size', edit(0x28 + name * 2 + 2, 1 << 30)],
    ['second settings size', edit(0x28 + name * 2 + 6, 5)],
    ['cut in the settings', squash(4).slice(0, 100)],
    ['cut in the name', squash(4).slice(0, 48)],
    ['only a header', squash(4).slice(0, 8)],
    ['nothing', new Uint8Array(0)],
  ];
  for (const [what, bad] of cases) {
    const doc = readVeg(veg5([gate, bad, delay()]));
    const fx = doc.tracks[1].audioFx;
    assert.equal(fx.length, 3, what);
    assert.ok(fx[1].unread, what);
    assert.deepEqual(fx[1].settings, bad, what);
    assert.equal(doc.issues.length, 1, what);
    const r = load(veg5([gate, bad, delay()]));
    assert.deepEqual(audio(r.project).audioEffects!.map((f) => f.kind), ['track-gate', 'express-delay'], what);
    assert.ok(codes(r).includes('track-audio-fx-item-unread'), what);
    const kept = audio(r.project).native!.records![1];
    assert.equal(kept.layout, UNREAD_ITEM);
    // Its bytes are not settings: Re-evaluate must not read them as such.
    assert.equal(recoverableCount(r.project), 0, what);
    assert.equal(reevaluateNative(r.project).added.size, 0, what);
  }
});

test('every truncation of a file with the list reads or is refused, never misread or thrown out of', () => {
  const file = veg5([gate, squash(4), delay(2)]);
  for (let n = 0; n < file.length; n += 7) {
    try { const doc = readVeg(file.slice(0, n)); assert.ok(doc.tracks.every((t) => t.audioFx.length <= 3)); } catch (e) { assert.equal((e as Error).name, 'VegFormatError'); }
  }
  const list = file.length - 0; // flips over the whole file: only format errors may escape
  for (let i = 40; i < list; i += 11) {
    const x = file.slice();
    x[i] ^= 0xff;
    try { importVeg(readVeg(x), 'x.veg'); } catch (e) { assert.equal((e as Error).name, 'VegFormatError', `byte ${i}: ${(e as Error).message}`); }
  }
});

test('an unknown plug-in stays in its place; unknown words are kept and not taken for bypass', () => {
  const alien = audioItem('11111111-2222-3333-4444-555555555555', 'Somebody\'s Exciter', words(1, 2, 3));
  const odd = audioItem(COMPRESSOR, 'Track Compressor', floats([0, 0, -20, 4, 15, 250], 1, 0, 0, 0, 0), { words: [0, 1] });
  const r = load(veg5([alien, odd]));
  const records = audio(r.project).native!.records!;
  assert.equal(records[0].name, 'Somebody\'s Exciter');
  assert.equal(records[0].mapped, undefined);
  assert.ok(codes(r).includes('track-audio-fx'));
  assert.deepEqual(records[1].params, { word08: 0, word10: 1 });
  assert.equal(audio(r.project).audioEffects![0].bypass, false);
  assert.ok(codes(r).includes('track-audio-fx-words'));
});

test('a value past its control is held at the end and reported', () => {
  const r = load(veg5([audioItem(COMPRESSOR, 'Track Compressor', floats([30, 0, -20, 4, 15, 250], 1, 0))]));
  assert.equal((audio(r.project).audioEffects![0].params as { input: number }).input, 25);
  assert.equal(r.report.items.find((i) => i.code === 'audio-range')!.native, 'Input gain 30');
  assert.equal(audio(r.project).native!.records![0].read, 'partial');
});

test('a file with both forms uses the later one once; an empty later one does not hide the older', () => {
  const later = [{ plugin: DELAY, name: 'ExpressFX Delay', settings: words(250, 100, 500, 0), bypass: true }];
  const both = load(veg5([gate, squash(4)], { audioChain: audioChain(later) }));
  assert.deepEqual(audio(both.project).audioEffects!.map((f) => [f.kind, f.bypass]), [['express-delay', true]]);
  assert.ok(codes(both).includes('track-audio-fx-older'));
  const empty = load(veg5([gate, squash(4)], { audioChain: audioChain([]) }));
  assert.deepEqual(audio(empty.project).audioEffects!.map((f) => f.kind), ['track-gate', 'track-compressor']);
});

/** What 0.3.3 made of the same file: no effects, no records, no findings about them. */
function before(p: Project): Project {
  return { ...p, tracks: p.tracks.map((t) => {
    if (t.type !== 'audio') return t;
    const { audioEffects: _fx, native, ...rest } = t;
    const left = native?.records?.filter((r) => r.kind !== 'audio-fx');
    return { ...rest, ...(native?.notes || left?.length ? { native: { ...(left?.length ? { records: left } : {}), ...(native?.notes ? { notes: native.notes } : {}) } } : {}) } as Track;
  }) };
}
const parts = new Set(['audiotrackfx'] as const);

test('a project an earlier version imported gets the effects from its .veg, before the ones added since', () => {
  const original = load(veg5([gate, squash(4), delay(2)])).project;
  const old = before(original);
  assert.equal(originalProblem(old, original), null);
  assert.equal(reviseNative(old, { parts }).project, old, 'nothing without the file');
  const got = audio(reviseNative(old, { parts, original }).project);
  assert.deepEqual(got.audioEffects!.map((f) => f.kind), ['track-gate', 'track-compressor', 'express-delay']);
  assert.ok(got.native!.records!.every((r) => got.audioEffects!.some((f) => f.id === r.mapped)));

  // With an effect of the person's own, which stays as it is, last.
  const mine = createAudioEffect('distortion', { wet: 3 });
  const added = reviseNative(setTrack(old, audio(old).id, { audioEffects: [mine] }), { parts, original });
  assert.deepEqual(audio(added.project).audioEffects!.map((f) => f.kind), ['track-gate', 'track-compressor', 'express-delay', 'distortion']);
  assert.equal(audio(added.project).audioEffects![3], mine);

  // One rebuilt by hand with the same settings is not doubled.
  const twin = { ...(audio(original).audioEffects![1] as AudioEffect), id: 'mine' } as AudioEffect;
  const rebuilt = audio(reviseNative(setTrack(old, audio(old).id, { audioEffects: [twin] }), { parts, original }).project);
  assert.deepEqual(rebuilt.audioEffects!.map((f) => f.kind), ['track-gate', 'express-delay', 'track-compressor']);
  assert.equal(rebuilt.native!.records![1].mapped, 'mine');
});

test('what the person removed or changed after a current import is never put back', () => {
  const original = load(veg5([gate, squash(4)])).project;
  const without = setTrack(original, audio(original).id, { audioEffects: [] });
  const r = reviseNative(without, { parts, original });
  assert.equal(r.project, without);
  const done = reviseNative(before(original), { parts, original }).project;
  assert.equal(reviseNative(done, { parts, original }).project, done, 'and a second time changes nothing');
});

const FILE = new URL('./e2e/media/veg/vegas5.veg', import.meta.url);
test('the owner\'s VEGAS 5 project: 13 effects on tracks 7 to 9, everything else as before', { skip: !existsSync(FILE) }, () => {
  const doc = readVeg(new Uint8Array(readFileSync(FILE)));
  assert.equal(doc.issues.length, 0);
  assert.deepEqual([doc.version, doc.chunks, doc.media.length, doc.tracks.length], [0x050000, 11279, 5, 9]);
  const kindsOf = [GATE, EQ, COMPRESSOR, DISTORTION];
  assert.deepEqual(doc.tracks.map((t) => t.audioFx.map((a) => a.plugin)), [[], [], [], [], [], [], kindsOf, [...kindsOf, DELAY], kindsOf]);
  assert.deepEqual(doc.tracks.flatMap((t) => t.audioFx.map((a) => a.item!.at)), [0x219280, 0x219318, 0x219410, 0x2194c0, 0x219d70, 0x219e08, 0x219f00, 0x219fb0, 0x21a258, 0x27fca8, 0x27fd40, 0x27fe38, 0x27fee8]);
  assert.deepEqual(doc.tracks.flatMap((t) => t.audioFx.filter((a) => a.item!.missing).map((a) => [a.name, a.settings.length, a.item!.missing])), [['Sony ExpressFX Delay', 30, 2]]);
  const { project: p } = importVeg(doc, 'vegas5.veg');
  const events = p.tracks.flatMap((t) => t.events);
  assert.deepEqual([events.length, events.filter((e) => e.type === 'video').length, events.filter((e) => e.type === 'audio').length], [1796, 975, 821]);
  const chains = p.tracks.filter((t): t is Track => t.type === 'audio').map((t) => t.audioEffects!);
  const base = ['track-gate', 'track-eq', 'track-compressor', 'distortion'];
  assert.deepEqual(chains.map((c) => c.map((f) => f.kind)), [base, [...base, 'express-delay'], base]);
  assert.deepEqual(chains.map((c) => (c[2].params as { ratio: number }).ratio), [50, 1, 1]);
  const { input, output } = chains[2][2].params as { input: number; output: number };
  // 25 dB as the file holds it: versions before stopped at 20 without saying so.
  assert.deepEqual([input, output], [25, 25]);
  assert.ok(chains.every((c) => { const q = c[3].params as { dry: number; wet: number }; return q.dry === -60 && q.wet === 24; }));
  assert.deepEqual(chains[1][4].params, { mix: 0.5, delay: 14, decay: 0.9 });
});

test('imported track effects are heard, and bypass takes them away', () => {
  const r = load(veg5([squash(20), delay()]));
  const p = r.project;
  const id = Object.keys(p.assets)[0];
  const pcm = pcmOf({ [id]: { seconds: 2, f: (i) => (i < 4800 ? 0.8 * Math.sin(i / 10) : 0) } });
  const mix = (q: Project) => mixBlocks(q, pcm, 0, 24000, [512])[0];
  const plain = mix(before(p));
  const wet = mix(p);
  const energy = (x: Float32Array, a: number, b: number) => x.subarray(a, b).reduce((s, v) => s + v * v, 0);
  assert.ok(energy(plain, 0, 4800) > 100);
  assert.equal(energy(plain, 6000, 12000), 0);
  assert.ok(energy(wet, 6000, 12000) > 1, 'echoes after the sound');
  const off = setTrack(p, audio(p).id, { audioEffects: audio(p).audioEffects!.map((f) => ({ ...f, bypass: true })) });
  assert.deepEqual(mix(off), plain);
});
