/**
 * What became of a native project's processing (0.2.5): every effect on every event, track or
 * output, every generator on an event and every custom compositor counted once, in one of five
 * ways. The findings of the reports count something else (occurrences: one effect can be in
 * several findings), so their numbers do not add up to these.
 *
 * None of this says a picture matches VEGAS's: that needs a render of the same project by VEGAS
 * to compare with, and is stated apart.
 */

import type { NativeRecord, ProcessingCounts, Project } from '../model.ts';
import { compositorIdentity, videoFxIdentity } from './catalog.ts';
import { COMPARED, legacyKind } from './legacyFx.ts';
import type { MapNote } from './nativeFx.ts';

export const PROCESSING_LABELS: readonly (readonly [keyof ProcessingCounts, string, string])[] = [
  ['processed', 'Mapped and processed', 'its settings are read directly and SandBox\'s own version of it runs'],
  ['inferred', 'Mapped with inferred meaning', 'it runs, but what something in its settings means, or which effect it is, is inferred'],
  ['partial', 'Partially processed', 'it runs, but part of what it stores is not processed'],
  ['kept', 'Kept, not processed', 'its settings are saved with the project and change nothing'],
  ['unreadable', 'Not readable or not fully kept', 'its record could not be read, or was too large to keep whole'],
];
export const NO_VEGAS_COMPARISON = 'None of this means a picture or sound equals VEGAS\'s: SandBox\'s effects are its own versions, and the import does not compare with a VEGAS render of this project. Where a kind of setting was checked against one, its finding says so.';

/** How far a mapped effect was understood, from what the mapper noted: the least of it counts. */
export function readingOf(notes: readonly MapNote[], inferred = false): NativeRecord['read'] {
  return notes.some((n) => n.status === 'partial') ? 'partial' : inferred || notes.some((n) => n.status === 'inferred') ? 'inferred' : undefined;
}

const KINDS = new Set(['video-fx', 'audio-fx', 'generator', 'compositor', 'transition', 'master-bus']);

/** How a kept record stands now: `exists` tells whether the effect it became is still there. */
function standing(r: NativeRecord, exists: boolean): keyof ProcessingCounts | 'removed' {
  if (r.mapped) {
    if (!exists) return 'removed';
    if (r.read === 'partial' || r.read === 'inferred') return r.read;
    // Records from before 0.2.5 do not say: what is known of the identity does.
    if (r.kind === 'video-fx' && (videoFxIdentity(r.layout ?? '', r.plugin).source === 'inferred' || (r.layout !== 'ofx' && legacyKind(r.plugin) && !COMPARED.has(legacyKind(r.plugin)!)))) return 'inferred';
    return 'processed';
  }
  return r.read === 'unread' || r.cut ? 'unreadable' : 'kept';
}

/** The project's native processing as it is now; `removed`: carried over, and removed by the user since. */
export function processingCounts(p: Project): ProcessingCounts & { removed: number } {
  const out = { processed: 0, inferred: 0, partial: 0, kept: 0, unreadable: 0, removed: 0 };
  const add = (records: readonly NativeRecord[] | undefined, exists: (r: NativeRecord) => boolean) => {
    for (const r of records ?? []) if (KINDS.has(r.kind)) out[standing(r, exists(r))]++;
  };
  const has = (chain: readonly { id: string }[] | undefined) => { const ids = new Set((chain ?? []).map((f) => f.id)); return (r: NativeRecord) => ids.has(r.mapped!); };
  const outputs = has([...(p.outputEffects ?? []), ...(p.master?.effects ?? [])]);
  add(p.native?.records, (r) => (r.kind === 'master-bus' ? !!p.master?.gain || !!p.master?.mute : outputs(r)));
  for (const t of p.tracks) {
    const track = has([...(t.videoEffects ?? []), ...(t.postEffects ?? []), ...(t.compositor ? [t.compositor] : []), ...(t.audioEffects ?? [])]);
    add(t.native?.records, (r) => (r.kind === 'compositor' ? (t.compositeMode ?? 'source-alpha') === r.mapped && !!compositorIdentity(r.plugin) : track(r)));
    for (const e of t.events) {
      const own = has(e.type === 'video' ? e.effects : e.effects);
      add(e.native?.records, (r) => (r.kind === 'generator' ? e.type === 'video' && e.source.kind === 'generated' && e.source.generator === r.mapped : own(r)));
    }
  }
  return out;
}

/** The summary as lines of text. */
export function processingLines(c: ProcessingCounts & { removed?: number }): string[] {
  const total = PROCESSING_LABELS.reduce((n, [k]) => n + c[k], 0) + (c.removed ?? 0);
  return [
    `Processing summary: ${total} effects, generators and custom compositors (each counted once; the findings below count occurrences, and one effect can be in several)`,
    ...PROCESSING_LABELS.map(([k, label, what]) => `  ${c[k]}  ${label}: ${what}`),
    ...(c.removed ? [`  ${c.removed}  Carried over, since removed or changed in SandBox`] : []),
    `  ${NO_VEGAS_COMPARISON}`,
  ];
}
