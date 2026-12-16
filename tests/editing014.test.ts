import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addMarker, copyEvents, deleteMarkers, insertMedia, pasteRepeat, setAudioFade, splitEvents, updateMarkers, clipSpan, MAX_PASTED_EVENTS } from '../src/core/edit.ts';
import { createEffect } from '../src/core/effects.ts';
import { createAudioEffect } from '../src/core/audioEffects.ts';
import { audioFadeGain } from '../src/core/timeline.ts';
import type { AudioEvent, Project } from '../src/core/model.ts';
import { frameTicks, snapToFrame } from '../src/core/time.ts';
import { beatTicks } from '../src/core/timing.ts';
import { FORMAT_VERSION, MAX_MARKERS, parseProject, serializeProject } from '../src/core/projectFile.ts';
import { S, events, sampleProject } from './helpers.ts';

const RATE = { num: 60, den: 1 };
const NONE = { fadeIn: 0, fadeOut: 0 };

function audioProject(): { project: Project; id: string } {
  const { project } = insertMedia(sampleProject(), 'snd', 0);
  return { project, id: events(project).find((e) => e.type === 'audio')!.id };
}

test('Paste Repeat: n copies at anchor + round(k × interval), no drift, internal crossfades kept per copy', () => {
  const { project } = insertMedia(sampleProject(), 'av', 0);
  const ids = events(project).map((e) => e.id);
  const clip = copyEvents(project, ids)!;
  // A musical interval (one beat at 137 BPM) is not a whole number of ticks.
  const beat = beatTicks({ format: 'measures-beats', start: 0, bpm: 137, beatsPerMeasure: 4, beatNote: 4 });
  assert.notEqual(beat, Math.round(beat));
  const at = 20 * S;
  const r = pasteRepeat(project, clip, at, 200, beat);
  assert.equal(r.starts.length, 200);
  r.starts.forEach((s, k) => assert.equal(s, at + Math.round(k * beat), `copy ${k}`));
  assert.equal(r.ids.length, 200 * clip.items.length);
  // With frame placement every start is on a frame and the last never drifts by more than half a frame.
  const placed = pasteRepeat(project, clip, at, 200, beat, (t) => snapToFrame(t, RATE));
  placed.starts.forEach((s, k) => {
    assert.equal(s % frameTicks(RATE), 0);
    assert.ok(Math.abs(s - (at + k * beat)) <= frameTicks(RATE) / 2 + 1, `copy ${k}`);
  });
  // End to End is the clipboard's span.
  assert.equal(clipSpan(clip), 10 * S);
  // Nothing is pasted when the count is zero or the result would be too large.
  assert.equal(pasteRepeat(project, clip, at, 0, beat).project, project);
  assert.equal(pasteRepeat(project, clip, at, Math.floor(MAX_PASTED_EVENTS / clip.items.length) + 1, beat).project, project);
});

test('Paste Repeat carries crossfades between copied events to every copy', () => {
  let { project } = insertMedia(sampleProject(), 'snd', 0);
  ({ project } = insertMedia(project, 'snd', 3 * S));
  const aud = project.tracks.find((t) => t.type === 'audio')!;
  const second = aud.events.find((e) => e.start === 3 * S)!;
  assert.ok(second.crossfadeFrom?.length, 'auto crossfade made the original overlap a crossfade');
  const clip = copyEvents(project, aud.events.map((e) => e.id))!;
  const off = { ...project, settings: { ...project.settings, autoCrossfade: false } };
  const r = pasteRepeat(off, clip, 30 * S, 3, 10 * S);
  const t = r.project.tracks.find((x) => x.type === 'audio')!;
  for (const s of r.starts) {
    const a = t.events.find((e) => e.start === s)!;
    const b = t.events.find((e) => e.start === s + 3 * S)!;
    assert.deepEqual(b.crossfadeFrom, [a.id], `copy at ${s / S} s`);
  }
});

test('markers stay sorted by time, rename and move by id, and delete', () => {
  let p = sampleProject();
  const a = addMarker(p, 3 * S, 'drop');
  p = a.project;
  const b = addMarker(p, S);
  p = b.project;
  const c = addMarker(p, 2 * S, 'verse');
  p = c.project;
  assert.deepEqual(p.markers!.map((m) => m.time), [S, 2 * S, 3 * S]);
  p = updateMarkers(p, new Map([[b.id, { time: 4 * S, name: 'outro' }]]));
  assert.deepEqual(p.markers!.map((m) => m.name), ['verse', 'drop', 'outro']);
  assert.equal(updateMarkers(p, new Map([['nope', { time: 0 }]])), p, 'unknown ids change nothing');
  p = deleteMarkers(p, [a.id, c.id]);
  assert.deepEqual(p.markers!.map((m) => m.id), [b.id]);
  assert.equal(addMarker(p, -5).project.markers![0].time, 0, 'negative times clamp to the start');
});

test('independent audio fades: lengths, curves, clearing, and the gain they produce', () => {
  const { project, id } = audioProject();
  let p = setAudioFade(project, [id], 'in', S / 2, 'fast');
  p = setAudioFade(p, [id], 'out', S, 'linear');
  const e = events(p).find((x) => x.id === id) as AudioEvent & { ti: number };
  assert.equal(e.fadeIn, S / 2);
  assert.equal(e.fadeOut, S);
  assert.equal(e.fadeInCurve, 'fast');
  // Gain rises from 0 at the start to 1 at the end of the fade-in, and falls to 0 at the end.
  assert.equal(audioFadeGain(e, NONE, e.start), 0);
  assert.ok(Math.abs(audioFadeGain(e, NONE, e.start + S / 2) - 1) < 1e-9);
  assert.ok(Math.abs(audioFadeGain(e, NONE, e.start + 2 * S) - 1) < 1e-9);
  assert.ok(Math.abs(audioFadeGain(e, NONE, e.start + e.length - S / 2) - 0.5) < 1e-9, 'linear fade-out halfway');
  assert.ok(audioFadeGain(e, NONE, e.start + e.length) < 1e-9);
  // null leaves the length alone (curve only); 0 removes the fade.
  const curved = events(setAudioFade(p, [id], 'in', null, 'slow')).find((x) => x.id === id) as AudioEvent;
  assert.equal(curved.fadeIn, S / 2);
  assert.equal(curved.fadeInCurve, 'slow');
  const cleared = events(setAudioFade(p, [id], 'in', 0, 'linear')).find((x) => x.id === id) as AudioEvent;
  assert.equal(cleared.fadeIn, undefined);
  assert.equal(cleared.fadeInCurve, undefined);
  assert.equal(events(setAudioFade(p, [id], 'out', 100 * S)).find((x) => x.id === id)!.fadeOut, e.length, 'limited to the event');
});

test('format 4+ round-trips compositing, track and output FX, audio track FX, fades, ruler, grid and markers', () => {
  let { project, id } = audioProject();
  ({ project } = insertMedia(project, 'av', 0));
  project = { ...project, tracks: project.tracks.map((t) => t.type === 'video'
    ? { ...t, compositeMode: 'screen', videoEffects: [createEffect('hsl')] }
    : { ...t, audioEffects: [createAudioEffect('gain', { gain: 0.5 }), createAudioEffect('pan', { pan: -0.25 })] }) };
  project = setAudioFade(project, [id], 'in', S / 4, 'smooth');
  project = { ...project, outputEffects: [createEffect('vignette')], settings: { ...project.settings, ruler: { format: 'measures-beats', start: S, bpm: 140, beatsPerMeasure: 3, beatNote: 8 }, grid: { unit: 'eighth', count: 1 }, quality: 'best', resample: 'frame-blend' } };
  project = addMarker(project, 2 * S, 'hook').project;
  const text = serializeProject(project, 'test');
  assert.equal(JSON.parse(text).version, FORMAT_VERSION);
  assert.ok(FORMAT_VERSION >= 4);
  const loaded = parseProject(text);
  assert.deepEqual(loaded, JSON.parse(JSON.stringify(project)));
});

test('format 4 values are validated; older files load without the new fields', () => {
  let { project, id } = audioProject();
  project = setAudioFade(project, [id], 'out', S / 4);
  project = addMarker(project, S, 'a').project;
  project = { ...project, settings: { ...project.settings, ruler: { format: 'time-frames', start: 0, bpm: 120, beatsPerMeasure: 4, beatNote: 4 } } };
  const doc = JSON.parse(serializeProject(project, 'test'));
  const bad = (mutate: (d: any) => void, pattern: RegExp) => {
    const d = structuredClone(doc);
    mutate(d);
    assert.throws(() => parseProject(JSON.stringify(d)), pattern);
  };
  const audioTrack = (d: any) => d.project.tracks.find((t: any) => t.type === 'audio');
  bad((d) => { d.project.settings.ruler.bpm = 0; }, /bpm/);
  bad((d) => { d.project.settings.ruler.beatNote = 3; }, /beatNote/);
  bad((d) => { d.project.settings.ruler.format = 'feet-frames'; }, /format/);
  bad((d) => { d.project.settings.grid = { unit: 'parsec', count: 1 }; }, /unit/);
  bad((d) => { d.project.settings.sampleRate = 12345; }, /sampleRate/);
  bad((d) => { audioTrack(d).events[0].fadeOutCurve = 'wobbly'; }, /fadeOutCurve/);
  bad((d) => { d.project.tracks[0].compositeMode = 'plasma'; }, /compositeMode/);
  bad((d) => { audioTrack(d).audioEffects = [{ id: 'x1', kind: 'plate-reverb', bypass: false, params: {} }]; }, /kind/);
  bad((d) => { d.project.markers = [{ id: 'm1', time: -1, name: '' }]; }, /time/);
  bad((d) => { d.project.markers = Array.from({ length: MAX_MARKERS + 1 }, (_, i) => ({ id: `m${i}`, time: i, name: '' })); }, /markers/);
  // Compositing belongs to video tracks: on an audio track it is an unknown field and dropped.
  const a = structuredClone(doc);
  audioTrack(a).compositeMode = 'multiply';
  assert.equal((parseProject(JSON.stringify(a)).tracks.find((t) => t.type === 'audio') as { compositeMode?: string }).compositeMode, undefined);
  // A version 3 file cannot carry version 4 fields: they are not read.
  const old = structuredClone(doc);
  old.version = 3;
  const p = parseProject(JSON.stringify(old));
  assert.equal(p.markers, undefined);
  assert.equal(p.settings.ruler, undefined);
  assert.equal((p.tracks.find((t) => t.type === 'audio')!.events[0] as AudioEvent).fadeOut, undefined);
});

test('splitting an audio event keeps its fade-in on the left half and its fade-out on the right half', () => {
  const { project, id } = audioProject();
  let p = setAudioFade(project, [id], 'in', S, 'fast');
  p = setAudioFade(p, [id], 'out', S / 2, 'slow');
  const { project: q, rightIds } = splitEvents(p, [id], 2 * S);
  const left = events(q).find((e) => e.id === id) as AudioEvent;
  const right = events(q).find((e) => e.id === rightIds[0]) as AudioEvent;
  assert.deepEqual([left.fadeIn, left.fadeInCurve, left.fadeOut, left.fadeOutCurve], [S, 'fast', undefined, undefined]);
  assert.deepEqual([right.fadeIn, right.fadeInCurve, right.fadeOut, right.fadeOutCurve], [undefined, undefined, S / 2, 'slow']);
  // 0.1.5: a fade that reaches past the cut keeps its length: the halves form a split chain that
  // fades as the original did; saving and reopening keeps it.
  const { project: r, rightIds: r2 } = splitEvents(p, [id], S / 2);
  assert.equal((events(r).find((e) => e.id === id) as AudioEvent).fadeIn, S);
  assert.equal((events(r).find((e) => e.id === r2[0]) as AudioEvent).continues, true);
  assert.deepEqual(parseProject(serializeProject(r, 'test')), JSON.parse(JSON.stringify(r)));
});

test('format 5: chains, the Parametric EQ and Difference Squared round-trip; older formats refuse the new kinds', () => {
  let { project } = insertMedia(sampleProject(), 'av', 0);
  project = splitEvents(project, null, 3 * S).project;
  project = { ...project, tracks: project.tracks.map((t) => (t.type === 'audio' ? { ...t, audioEffects: [createAudioEffect('eq', { b2gain: 6 })] } : { ...t, compositeMode: 'difference-squared' as const })) };
  const text = serializeProject(project, 'test');
  assert.equal(JSON.parse(text).version, FORMAT_VERSION);
  assert.deepEqual(parseProject(text), JSON.parse(JSON.stringify(project)));
  const v4 = JSON.parse(text);
  v4.version = 4;
  for (const e of v4.project.tracks.flatMap((t: { events: { continues?: boolean }[] }) => t.events)) delete e.continues;
  assert.throws(() => parseProject(JSON.stringify(v4)), /kind|compositeMode/);
  const audioOnly = structuredClone(v4);
  for (const t of audioOnly.project.tracks) delete t.compositeMode;
  assert.throws(() => parseProject(JSON.stringify(audioOnly)), /kind/);
  const modeOnly = structuredClone(v4);
  for (const t of modeOnly.project.tracks) delete t.audioEffects;
  assert.throws(() => parseProject(JSON.stringify(modeOnly)), /compositeMode/);
  // A version 4 file's `continues` is not read (that format had no chains).
  const flagged = structuredClone(modeOnly);
  for (const t of flagged.project.tracks) { delete t.compositeMode; for (const e of t.events) e.continues = true; }
  assert.ok(parseProject(JSON.stringify(flagged)).tracks.every((t) => t.events.every((e) => !e.continues)));
});
