/**
 * 0.3.3: anchored range selection, shared by Shift+click and the Selection Tool's Range.
 *
 * - `anchoredRange` selects exactly what 0.3.2's Shift+click selected (its loop is repeated here as the
 *   reference) on random projects, anchors and clicks, both directions, across tracks, empty places too.
 * - The anchor follows its track by id: a moved track keeps it, a deleted track ends it.
 * - The Edit and Selection tools are workspace state: no preference, nothing in a saved project.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AudioEvent, Id, Project, TimelineEvent, Track } from '../src/core/model.ts';
import { createProject, eventEnd } from '../src/core/model.ts';
import { anchorAt, anchoredRange, resolveAnchor, type SelectionAnchor } from '../src/core/selection.ts';
import { eventsInRange } from '../src/core/timeline.ts';
import { DEFAULT_PREFS, PREF_META } from '../src/persist/prefs.ts';
import { serializeProject } from '../src/core/projectFile.ts';
import { S } from './helpers.ts';

function audio(id: Id, start: number, length: number): AudioEvent {
  return { id, type: 'audio', start, length, offset: 0, groupId: null, source: { kind: 'media', assetId: 'a' }, gain: 1, pitch: 0 };
}

function project(tracks: [number, number][][]): Project {
  const p = createProject();
  let n = 0;
  const made: Track[] = tracks.map((evs, i) => ({
    id: `t${i}`, type: 'audio', name: `T${i}`, mute: false, solo: false, volume: 1,
    events: evs.map(([s, l]) => audio(`e${n++}`, Math.round(s * S), Math.round(l * S))).sort((a, b) => a.start - b.start),
  }));
  return { ...p, tracks: made };
}

/** Shift+click as 0.3.2 wrote it inline in the timeline. */
function reference(p: Project, anchor: { trackIndex: number; start: number; end: number } | null, trackIndex: number, t0: number, t1: number): Id[] {
  const a = anchor && p.tracks[anchor.trackIndex] ? anchor : { trackIndex, start: t0, end: t1 };
  const [i0, i1] = [Math.min(a.trackIndex, trackIndex), Math.max(a.trackIndex, trackIndex)];
  const [s0, s1] = [Math.min(a.start, t0), Math.max(a.end, t1)];
  const ids: Id[] = [];
  for (let i = i0; i <= i1; i++) for (const e of eventsInRange(p.tracks[i], s0, s1)) if (e.start < s1 && eventEnd(e) > s0) ids.push(e.id);
  return ids;
}

const byId = (p: Project, id: Id): { track: Track; event: TimelineEvent } => {
  for (const track of p.tracks) for (const event of track.events) if (event.id === id) return { track, event };
  throw new Error(id);
};

test('a range runs from the anchor to the clicked event either way, across the tracks between', () => {
  const p = project([[[0, 2], [5, 1]], [[1, 1], [6, 2]], [[3, 1], [9, 1]]]);
  const first = byId(p, 'e1'); // track 0, 5–6 s
  const a = anchorAt(p, first.track, first.event);
  assert.deepEqual(a, { trackId: 't0', trackIndex: 0, start: 5 * S, end: 6 * S });
  // Forward and down: tracks 0–2, 5–10 s.
  assert.deepEqual(anchoredRange(p, a, 2, 9 * S, 10 * S), ['e1', 'e3', 'e5']);
  // Backward and down: tracks 0–2, 3–6 s.
  assert.deepEqual(anchoredRange(p, a, 2, 3 * S, 4 * S), ['e1', 'e4']);
  // No anchor: the clicked event's own span on its own track.
  assert.deepEqual(anchoredRange(p, null, 1, 6 * S, 8 * S), ['e3']);
  // An empty place: the time itself is the end.
  assert.deepEqual(anchoredRange(p, a, 1, 7 * S, 7 * S), ['e1', 'e3']);
});

test('it selects exactly what Shift+click selected in 0.3.2 (random projects, anchors and clicks)', () => {
  let seed = 33;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let k = 0; k < 400; k++) {
    const tracks = Array.from({ length: 1 + Math.floor(rnd() * 5) }, () => Array.from({ length: Math.floor(rnd() * 7) }, () => [rnd() * 30, 0.05 + rnd() * 4] as [number, number]));
    const p = project(tracks);
    const all = p.tracks.flatMap((t, i) => t.events.map((e) => ({ e, i })));
    const pick = () => all[Math.floor(rnd() * all.length)];
    const anchor = all.length && rnd() < 0.8 ? (() => { const x = pick(); return { trackIndex: x.i, start: x.e.start, end: eventEnd(x.e) }; })() : null;
    const ti = Math.floor(rnd() * p.tracks.length);
    const click = all.length && rnd() < 0.7 ? pick() : null;
    const [i, t0, t1] = click ? [click.i, click.e.start, eventEnd(click.e)] : (() => { const t = Math.round(rnd() * 34 * S); return [ti, t, t]; })();
    const shared = anchor ? { ...anchor, trackId: p.tracks[anchor.trackIndex].id } : null;
    assert.deepEqual(anchoredRange(p, resolveAnchor(p, shared), i, t0, t1), reference(p, anchor, i, t0, t1), `case ${k}`);
  }
});

test('the anchor follows its track: moved, it keeps the track; deleted, it ends', () => {
  const p = project([[[0, 2]], [[5, 1]], [[9, 1]]]);
  const a: SelectionAnchor = anchorAt(p, p.tracks[1], p.tracks[1].events[0]);
  assert.equal(resolveAnchor(p, a), a);
  const moved = { ...p, tracks: [p.tracks[1], p.tracks[0], p.tracks[2]] };
  assert.deepEqual(resolveAnchor(moved, a), { ...a, trackIndex: 0 });
  // The range starts on the anchor's own track wherever it went.
  assert.deepEqual(anchoredRange(moved, resolveAnchor(moved, a), 2, 9 * S, 10 * S), ['e1', 'e2']);
  assert.equal(resolveAnchor({ ...p, tracks: [p.tracks[0], p.tracks[2]] }, a), null);
  assert.equal(resolveAnchor(p, null), null);
});

test('the timeline tools are workspace state: not a preference, not in a saved project', () => {
  assert.ok(!Object.keys(DEFAULT_PREFS).some((k) => /select|timelineTool/i.test(k)));
  assert.ok(!Object.keys(PREF_META).some((k) => /select|timelineTool/i.test(k)));
  const text = serializeProject(project([[[0, 1]]]), '0.3.3', {});
  assert.ok(!/anchor|timelineTool|selectAdd|rangeTaps/.test(text));
});
