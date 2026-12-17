/**
 * Random edit sequences (seeded, reproducible) against the core editing
 * functions. After every step the project must be exactly what saving and
 * reopening gives (so every state the editor can reach is a valid file), the
 * compositing hierarchy must be normalized, and undoing must restore the
 * earlier project. A failure prints the seed and the step list.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../src/core/edit.ts';
import { normalizeCompositing, makeCompositingChild, makeCompositingParent, COMPOSITE_MODES } from '../src/core/compositing.ts';
import { parseProject, serializeProject } from '../src/core/projectFile.ts';
import { createEffect, effectInfo, upgradeEffect } from '../src/core/effects.ts';
import { KINDS_025, RETIRED } from '../src/core/effects025Info.ts';
import { writeParamsAt, type Channels, type Params } from '../src/core/params.ts';
import { NOTES } from '../src/core/tempo.ts';
import { createAudioEffect } from '../src/core/audioEffects.ts';
import { createTransition, TRANSITION_KINDS } from '../src/core/transitions.ts';
import { DEFAULT_RULER, type FadeCurve, type Project, type TimelineEvent } from '../src/core/model.ts';
const FADE_CURVES: FadeCurve[] = ['linear', 'fast', 'slow', 'smooth', 'sharp'];
import { videoLayers, audioParts, audioFadeGain } from '../src/core/timeline.ts';
import type { AudioEvent } from '../src/core/model.ts';
import { S, sampleProject } from './helpers.ts';
import { affineAbout, createMask, ellipsePath, rectanglePath, transformPath, writeMaskAt } from '../src/core/mask.ts';
import type { VideoEvent } from '../src/core/model.ts';
import { COMPOSITOR_KINDS, createCompositor } from '../src/core/compositors.ts';

const FX024 = ['swirl', 'glow', 'border', 'lens-flare', 'unsharp-mask', 'tv-simulator', 'color-corrector-secondary'] as const;
const AFX024 = ['reverb', 'chorus', 'express-delay', 'express-flange', 'smooth-enhance'] as const;

const AFX025 = ['amplitude-modulation', 'simple-delay', 'parametric-eq'] as const;

const F = S / 30;

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 0x100000000; };
  return {
    next,
    int: (n: number) => Math.floor(next() * n),
    pick: <T,>(a: readonly T[]): T => a[Math.floor(next() * a.length)],
    chance: (p: number) => next() < p,
  };
}

/** An effect of a kind with some numbers set anywhere in their ranges, two of them keyed (0.2.5). */
function randomEffect(r: ReturnType<typeof rng>, kind: string): VideoEvent['effects'][number] {
  const numbers = effectInfo(kind).params.filter((d) => d.type === 'number') as unknown as { id: string; min: number; max: number }[];
  const some = (): Params => (numbers.length ? Object.fromEntries([0, 1].map(() => r.pick(numbers)).map((d) => [d.id, d.min + r.next() * (d.max - d.min)])) : {});
  const fx = createEffect(kind as never, some() as never);
  if (!numbers.length || r.chance(0.4)) return fx;
  const keyed = some();
  const anim: Channels = Object.fromEntries(Object.entries(keyed).map(([id, value]) => [id, [{ time: r.int(60) * F, value, interp: 'linear' }]]));
  const { params, anim: keys } = writeParamsAt(fx.params as Params, anim, r.int(90) * F, some());
  return { ...fx, params, anim: keys } as typeof fx;
}

const allEvents = (p: Project): TimelineEvent[] => p.tracks.flatMap((t) => t.events);

function step(p: Project, r: ReturnType<typeof rng>, clip: { c: E.Clipboard | null }): { project: Project; op: string } {
  const evs = allEvents(p);
  const ids = () => {
    const n = 1 + r.int(3);
    return Array.from({ length: n }, () => r.pick(evs).id);
  };
  const t = () => (r.chance(0.7) ? r.int(40 * 30) * F : r.int(40 * S));
  const ops: [string, () => Project][] = [
    ['insert av', () => E.insertMedia(p, 'av', t()).project],
    ['insert snd', () => E.insertMedia(p, 'snd', t()).project],
    ['insert img', () => E.insertMedia(p, 'img', t()).project],
    ['insert generator', () => E.insertGenerator(p, 'solid-color', t()).project],
    ['add video track', () => E.addTrack(p, 'video', r.int(p.tracks.length + 1)).project],
    ['add audio track', () => E.addTrack(p, 'audio', r.int(p.tracks.length + 1)).project],
  ];
  if (evs.length) {
    ops.push(
      ['split', () => E.splitEvents(p, r.chance(0.5) ? ids() : null, t()).project],
      ['move', () => E.moveEvents(p, ids(), (r.int(200) - 100) * F, r.int(3) - 1, r.pick(['video', 'audio'] as const))],
      ['move off-frame', () => E.moveEvents(p, ids(), r.int(S) - S / 2)],
      ['trim start', () => E.trimEvents(p, ids(), 'start', (r.int(120) - 60) * F)],
      ['trim end', () => E.trimEvents(p, ids(), 'end', (r.int(120) - 60) * F)],
      ['slip', () => E.slipEvents(p, ids(), (r.int(60) - 30) * F).project],
      ['delete', () => E.deleteEvents(p, ids())],
      ['duplicate', () => E.duplicateEvents(p, ids()).project],
      ['group', () => E.groupEvents(p, ids())],
      ['ungroup', () => E.ungroupEvents(p, ids())],
      ['copy', () => { clip.c = E.copyEvents(p, ids()); return p; }],
      ['pitch', () => E.setPitch(p, ids(), r.int(4800) - 2400)],
      ['audio fade', () => E.setAudioFade(p, ids(), r.pick(['in', 'out'] as const), r.chance(0.2) ? 0 : r.int(4 * S), r.pick(FADE_CURVES))],
      ['video fade', () => { const e = r.pick(evs); return E.setFade(p, e.id, r.pick(['in', 'out'] as const), r.int(3 * S)); }],
      ['transition', () => { const e = r.pick(evs); return E.setTransition(p, e.id, r.pick(['in', 'out'] as const), r.chance(0.2) ? null : createTransition(r.pick(TRANSITION_KINDS))); }],
      ['drop transition', () => { const e = r.pick(evs); return E.dropTransition(p, e.id, e.start + r.int(Math.max(1, e.length)), createTransition(r.pick(TRANSITION_KINDS)), S).project; }],
      ['effect', () => E.addEffect(p, ids(), 'hsl').project],
      // 0.2.4: the new video effects go through splits, pastes and reopening like the others.
      ['effect 0.2.4', () => E.addEffect(p, ids(), r.pick(FX024)).project],
    );
    // 0.2.5: an event-only stage, with the tempo-synced ones beside it.
    const sounds = evs.filter((e): e is AudioEvent => e.type === 'audio');
    if (sounds.length) ops.push(['event fx 0.2.5', () => E.setEventAudioEffects(p, r.pick(sounds).id, r.chance(0.2) ? [] : [createAudioEffect('gapper-snipper', { frequency: 0.5 + r.next() * 8, effect: r.pick(['gapper', 'snipper']) }), createAudioEffect(r.pick(AFX025))])]);
    const visual = evs.filter((e): e is VideoEvent => e.type === 'video');
    if (visual.length) {
      // 0.2.5: the new kinds with keyframes; retired ones, and their replacement on request; generators with a size of their own.
      ops.push(
        ['effect 0.2.5', () => E.updateEvent<VideoEvent>(p, r.pick(visual).id, (v) => ({ ...v, effects: [...v.effects.slice(-2), randomEffect(r, r.pick(KINDS_025))] }))],
        ['retired effect', () => E.updateEvent<VideoEvent>(p, r.pick(visual).id, (v) => ({ ...v, effects: [...v.effects.slice(-2), randomEffect(r, r.pick([...RETIRED]))] }))],
        ['use the current version', () => E.updateEvent<VideoEvent>(p, r.pick(visual).id, (v) => ({ ...v, effects: v.effects.map((f) => upgradeEffect(f, r.int(60) * F)) }))],
        ['generator size', () => E.updateEvent<VideoEvent>(p, r.pick(visual).id, (v) => (v.source.kind === 'generated' ? { ...v, source: { ...v.source, size: [16 + r.int(4000), 16 + r.int(2000)] } } : v))],
      );
      // 0.2.3: Pan/Crop masks (a new mask, or a key written at a random animation time) go through
      // every other edit too (split, trim, paste, rate…); every state must still save and reopen exactly.
      ops.push(
        ['mask', () => { const e = r.pick(visual); const x = r.int(800), y = r.int(400); return E.updateEvent<VideoEvent>(p, e.id, (v) => ({ ...v, panCrop: { ...v.panCrop, mask: createMask(v.offset + r.int(3) * F, [rectanglePath('r', x, y, x + 1 + r.int(600), y + 1 + r.int(300)), { ...ellipsePath('o', 10, 20, 300 + r.int(500), 200 + r.int(300)), mode: r.pick(['positive', 'negative', 'disabled'] as const), feather: r.pick(['none', 'in', 'out', 'both'] as const), featherAmount: r.int(50) / 100 }]) } })); }],
        ['mask key', () => { const e = r.pick(visual); if (!e.panCrop.mask) return p; return E.updateEvent<VideoEvent>(p, e.id, (v) => ({ ...v, panCrop: { ...v.panCrop, mask: writeMaskAt(v.panCrop.mask!, v.offset + r.int(90) * F, (ps) => ps.map((q) => transformPath({ ...q, opacity: r.int(101) / 100 }, affineAbout(320, 180, 0.5 + r.next(), 0.5 + r.next(), r.int(360), r.int(40) - 20, r.int(40) - 20)))) } })); }],
      );
    }
    const pairs: [TimelineEvent, TimelineEvent][] = [];
    for (const tr of p.tracks) for (let i = 1; i < tr.events.length; i++) pairs.push([tr.events[i - 1], tr.events[i]]);
    if (pairs.length) {
      ops.push(
        ['set overlap', () => { const [a, b] = r.pick(pairs); return E.setOverlap(p, a.id, b.id, r.int(3 * S)).project; }],
        ['crossfade toggle', () => { const [a, b] = r.pick(pairs); return E.setCrossfade(p, a.id, b.id, r.chance(0.5)); }],
      );
    }
  }
  if (clip.c) {
    const c = clip.c;
    ops.push(
      ['paste', () => E.pasteEvents(p, c, t()).project],
      ['paste repeat', () => E.pasteRepeat(p, c, t(), 1 + r.int(4), r.chance(0.5) ? E.clipSpan(c) : r.int(3 * S) + 1, (x) => Math.round(x / F) * F).project],
    );
  }
  const video = p.tracks.filter((x) => x.type === 'video');
  if (p.tracks.length > 1) {
    ops.push(
      ['remove track', () => E.removeTrack(p, r.pick(p.tracks).id)],
      ['move track', () => E.moveTrack(p, r.pick(p.tracks).id, r.int(p.tracks.length + 1))],
    );
  }
  if (video.length) {
    ops.push(
      ['make child', () => makeCompositingChild(p, r.pick(video).id, r.chance(0.5))],
      ['make parent', () => makeCompositingParent(p, r.pick(video).id, r.chance(0.5))],
      ['composite mode', () => E.setTrack(p, r.pick(video).id, r.chance(0.5) ? { compositeMode: r.pick(COMPOSITE_MODES) } : { parentMode: r.pick(COMPOSITE_MODES) })],
      ['track fx', () => E.setTrack(p, r.pick(video).id, { videoEffects: r.chance(0.3) ? [] : [createEffect('invert')] })],
      // 0.2.4: Custom compositing (removed again by a built-in mode, kept across child/parent changes).
      ['custom compositor', () => E.setTrack(p, r.pick(video).id, { compositor: r.chance(0.25) ? undefined : { ...createCompositor(r.pick(COMPOSITOR_KINDS), `c${r.int(1e6)}`, { flip: r.chance(0.3) }), bypass: r.chance(0.2) } })],
      ['mute', () => { const x = r.pick(p.tracks); return E.setTrack(p, x.id, { mute: !x.mute }); }],
      ['solo', () => { const x = r.pick(p.tracks); return E.setTrack(p, x.id, { solo: !x.solo }); }],
    );
  }
  const audio = p.tracks.filter((x) => x.type === 'audio');
  if (audio.length) ops.push(['audio fx', () => E.setTrack(p, r.pick(audio).id, { audioEffects: r.chance(0.3) ? [] : [createAudioEffect('gain', { gain: -6 }), createAudioEffect('pan', { pan: r.next() * 2 - 1 })] })]);
  if (audio.length) ops.push(['audio fx 0.2.4', () => E.setTrack(p, r.pick(audio).id, { audioEffects: r.chance(0.3) ? [] : [createAudioEffect(r.pick(AFX024))] })]);
  // 0.2.5: effects that follow the project's tempo, and the tempo itself.
  const synced = () => createAudioEffect(r.pick(['chorus', 'amplitude-modulation', 'simple-delay'] as const), { sync: true, note: r.pick(NOTES).id, multiplier: 0.25 + r.int(8) / 4 } as never);
  if (audio.length) ops.push(['audio fx 0.2.5', () => E.setTrack(p, r.pick(audio).id, { audioEffects: [createAudioEffect(r.pick(AFX025)), synced()] })]);
  ops.push(
    ['tempo', () => ({ ...p, settings: { ...p.settings, ruler: { ...DEFAULT_RULER, ...p.settings.ruler, bpm: 40 + r.int(200) } } })],
    ['add marker', () => E.addMarker(p, t(), r.chance(0.5) ? 'm' : '').project],
    ['output fx', () => E.setOutputEffects(p, r.chance(0.3) ? [] : [createEffect('vignette')])],
    // 0.2.4: the Master Bus (neutral values are not stored, so reopening must give the same project).
    ['master', () => E.setMaster(p, r.pick([{ gain: [r.int(5) / 4, r.int(5) / 4] as [number, number] }, { mute: r.chance(0.5) || undefined }, { fader: r.chance(0.5) ? 'pre' as const : undefined }, { bypassFx: r.chance(0.5) || undefined }]))],
    ['master fx', () => E.setMasterEffects(p, r.chance(0.3) ? [] : [createAudioEffect(r.pick(AFX024)), ...(r.chance(0.5) ? [createAudioEffect('gain', { gain: -3 })] : [])])],
  );
  if (p.markers?.length) {
    const m = p.markers;
    ops.push(
      ['move marker', () => E.updateMarkers(p, new Map([[r.pick(m).id, { time: t() }]]))],
      ['delete marker', () => E.deleteMarkers(p, [r.pick(m).id])],
    );
  }
  const [op, fn] = r.pick(ops);
  return { project: fn(), op };
}

/** The first path where two JSON values differ, for readable failures. */
const canon = (v: unknown): string => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
function firstDiff(a: unknown, b: unknown, path = ''): string | null {
  if (canon(a) === canon(b)) return null;
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of keys) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return `${path}: saved ${canon(a)?.slice(0, 400)} / in memory ${canon(b)?.slice(0, 400)}`;
}

function invariants(p: Project, where: string): void {
  const text = serializeProject(p, 'fuzz');
  const reopened = parseProject(text);
  const mem = JSON.parse(JSON.stringify(p));
  const d = firstDiff(reopened, mem);
  assert.ok(!d, `${where}: the project is not what saving and reopening gives at ${d}`);
  assert.deepEqual(normalizeCompositing(p.tracks), p.tracks, `${where}: compositing depths not normalized`);
  for (const tr of p.tracks) {
    for (let i = 1; i < tr.events.length; i++) assert.ok(tr.events[i - 1].start <= tr.events[i].start, `${where}: events out of order on ${tr.name}`);
    for (const e of tr.events) assert.ok(e.length > 0, `${where}: empty event`);
  }
  // Evaluation never throws and stays finite.
  for (const at of [0, 3 * S, 11 * S + 7, 25 * S]) {
    for (const tl of videoLayers(p, at)) for (const l of tl.layers) assert.ok(Number.isFinite(l.weight ?? 1), `${where}: layer weight`);
    for (const part of audioParts(p, at, at + S)) assert.ok(Number.isFinite(part.fades.fadeIn) && Number.isFinite(part.fades.fadeOut), `${where}: audio part`);
  }
}

/** What is seen and heard at t: per track, each layer's source position, mode, weight and transition steps; each sound's source position and gain. */
function perceived(p: Project, t: number): string {
  const v = videoLayers(p, t).map((x) => x.layers.map((l) => [l.event.type, JSON.stringify(l.event.source), l.event.offset + t - l.event.start, l.mode, +l.weight.toFixed(9), l.steps?.map((st) => [st.spec.kind, +st.p.toFixed(9), st.exit])]));
  const a = audioParts(p, t, t + 1).filter(({ event: e }) => e.start <= t && t < e.start + e.length)
    .map(({ event: e, track, fades }) => [track.id, e.source.assetId, e.offset + t - e.start, +audioFadeGain(e as AudioEvent, fades, t).toFixed(9)]).sort((x, y) => JSON.stringify(x) < JSON.stringify(y) ? -1 : 1);
  return JSON.stringify([v, a]);
}

for (const seed of Array.from({ length: Number(process.env.FUZZ_SEEDS ?? 12) }, (_, i) => i + 1)) {
  test(`fuzz: 120 random edits (seed ${seed}) keep every state a valid, normalized, reopenable project`, () => {
    const r = rng(seed);
    let p = sampleProject();
    const history: [Project, string][] = [[p, JSON.stringify(p)]];
    const ops: string[] = [];
    const clip = { c: null as E.Clipboard | null };
    for (let i = 0; i < 120; i++) {
      const res = step(p, r, clip);
      ops.push(res.op);
      try {
        invariants(res.project, `seed ${seed} step ${i} (${res.op})`);
        // 0.1.5: a split changes nothing that is seen or heard.
        if (res.op === 'split') {
          for (let k = 0; k < 60; k++) {
            const t = Math.round(r.next() * 45 * S);
            assert.equal(perceived(res.project, t), perceived(p, t), `seed ${seed} step ${i}: a split changed what is seen or heard at ${t / S} s`);
          }
        }
      } catch (e) {
        throw new Error(`${(e as Error).message}\nsteps: ${ops.join(', ')}`);
      }
      p = res.project;
      history.push([p, JSON.stringify(p)]);
    }
    // Immutability: no later edit changed an earlier state (undo restores exactly).
    history.forEach(([h, json], i) => assert.equal(JSON.stringify(h), json, `seed ${seed}: state ${i} was changed by a later edit`));
  });
}
