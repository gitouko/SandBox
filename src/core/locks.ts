/**
 * Locked events (0.3.4): no edit changes them, whichever command, drag, dialog or shortcut asked.
 *
 * The rule is kept in one place, where an edited project replaces the one before (`App.edit` and
 * its live previews): every locked event must still be there, on its track, unchanged. An edit that
 * would move, trim, cut, retime, replace or delete even one of them is refused as a whole, so that
 * linked, grouped and rippled events never come apart. What does not touch the event itself is no
 * edit of it: unlocking, its groups, the crossfade marks other events leave on it, what an import
 * kept with it, its track's place and settings, and the file its media entry reads.
 */

import type { Id, Project, TimelineEvent, Track } from './model.ts';

const cache = new WeakMap<Track, readonly TimelineEvent[]>();
const NONE: readonly TimelineEvent[] = [];

/** A track's locked events. */
export function lockedOn(t: Track): readonly TimelineEvent[] {
  let l = cache.get(t);
  if (!l) { l = t.events.some((e) => e.locked) ? t.events.filter((e) => e.locked) : NONE; cache.set(t, l); }
  return l;
}

export const hasLocked = (p: Project): boolean => p.tracks.some((t) => lockedOn(t).length > 0);

/** What of an event an edit may change while it is locked. */
const FREE = new Set(['locked', 'groupId', 'crossfadeFrom', 'continues', 'native']);

function changed(a: TimelineEvent, b: TimelineEvent): boolean {
  const [x, y] = [a as unknown as Record<string, unknown>, b as unknown as Record<string, unknown>];
  for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (!FREE.has(k) && x[k] !== y[k] && JSON.stringify(x[k]) !== JSON.stringify(y[k])) return true;
  return false;
}

/** The locked events of `before` that `after` changes or no longer has. */
export function lockedChanges(before: Project, after: Project): Id[] {
  if (before === after || before.tracks === after.tracks) return [];
  const out: Id[] = [];
  let tracks: Map<Id, Track> | null = null;
  for (const t of before.tracks) {
    const locked = lockedOn(t);
    if (!locked.length) continue;
    const now = (tracks ??= new Map(after.tracks.map((x) => [x.id, x]))).get(t.id);
    if (now?.events === t.events) continue;
    const byId = new Map(now?.events.map((e) => [e.id, e]));
    for (const e of locked) { const b = byId.get(e.id); if (!b || (b !== e && changed(e, b))) out.push(e.id); }
  }
  return out;
}
