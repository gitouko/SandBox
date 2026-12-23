/**
 * Native compatibility, then and now (0.2.2).
 *
 * The Original Import Report is the import's own findings, kept bounded with
 * the project (`Project.native.original`): the source's identity (name,
 * VEGAS version, size and hash), the import's counts, and each finding with a
 * few of its places. Later work never rewrites it.
 *
 * The Current Compatibility Report is computed from the project as it is now,
 * so it survives saving and reopening and follows every edit:
 *
 * - Native effect records are counted from the records themselves: kept and
 *   not rendered; carried at import; recovered later (Re-evaluate); carried
 *   and since removed by the user (its SandBox effect is gone, the native
 *   settings remain kept).
 * - Pan/Crop masks (0.2.3) from the native record and the event's editable
 *   mask: applied (at import or recovered later), switched off, removed by
 *   the user, kept unapplied, or kept beside a mask of the event's own.
 * - What the project keeps without applying — custom
 *   compositor classes, unread track motion parts, unknown track switches,
 *   envelopes SandBox does not have, alternative takes — is read from the
 *   kept data.
 * - The import's other findings (unsupported properties that left nothing to
 *   keep, inferred and partial interpretations) are carried from the original
 *   record while their tracks or events still exist; where all of them were
 *   deleted the finding no longer applies.
 *
 * A project imported before 0.2.2 has no original record: that is reported
 * as missing history, never as "nothing unsupported".
 */

import type { Id, NativeRecord, OriginalFinding, OriginalImport, Project, TimelineEvent, Track } from '../model.ts';
import type { CompatItem, CompatLocation, CompatStatus, ImportReport } from './import.ts';
import { compositorIdentity, videoFxIdentity } from './catalog.ts';
import { COMPARED, legacyKind } from './legacyFx.ts';
import { processingCounts, processingLines } from './summary.ts';
import { COMPOSITE_LABELS } from '../compositing.ts';
import { COMPOSITOR_INFO } from '../compositors.ts';
import { maskFindings, maskShape } from './nativeMask.ts';

export const ORIGINAL_SCHEMA = 1;
/** Places kept per original finding. */
const PLACES = 8;
/** Findings the original record keeps (the most significant first). */
const KEEP = 600;
const WHERE_LIMIT = 200;

/** FNV-1a, 32 bits, as 8 hex digits: the native file's identity without keeping the file. */
export function fnv1a(bytes: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const SIGNIFICANCE: CompatStatus[] = ['unreadable', 'unsupported', 'partial', 'inferred', 'preserved', 'implemented', 'verified'];

/** The import's findings as the project keeps them (track indexes become track ids). */
export function originalImport(report: ImportReport, project: Project, app: string, bytes?: Uint8Array): OriginalImport {
  const sorted = report.items.slice().sort((a, b) => SIGNIFICANCE.indexOf(a.status) - SIGNIFICANCE.indexOf(b.status));
  const findings: OriginalFinding[] = sorted.slice(0, KEEP).map((i) => {
    const f: OriginalFinding = { code: i.code, status: i.status, area: i.area, title: i.title.slice(0, 600), count: i.count };
    if (i.native) f.native = i.native.slice(0, 600);
    const places = i.where.slice(0, PLACES).map((w) => {
      const p: NonNullable<OriginalFinding['places']>[number] = {};
      const track = project.tracks[w.track];
      if (track) p.track = track.id;
      if (w.event) p.event = w.event;
      if (w.time !== undefined) p.time = Math.max(0, Math.round(w.time));
      return p;
    }).filter((p) => p.track || p.event);
    if (places.length) f.places = places;
    return f;
  });
  const out: OriginalImport = {
    schema: ORIGINAL_SCHEMA, app,
    counts: { tracks: report.tracks, events: report.events, skipped: report.skipped, media: report.media.length },
    findings, summary: report.summary,
  };
  if (bytes) out.fingerprint = { size: bytes.length, fnv1a: fnv1a(bytes) };
  return out;
}

export interface CurrentReport {
  file: string;
  label: string;
  version: number;
  original: OriginalImport | null;
  counts: { tracks: number; events: number; media: number };
  items: CompatItem[];
  /** Every effect, generator and custom compositor counted once, as it is now (0.2.5). */
  processing: ReturnType<typeof processingCounts>;
  /** Effect records: carried at import, recovered later, removed by the user since, kept unrendered. */
  effects: { carried: number; recovered: number; removed: number; kept: number };
  /** Original findings that no longer apply: every track or event they concerned was removed. */
  gone: { title: string; native?: string; count: number }[];
}

/** Findings the current report computes from the project itself (not carried from the original record). */
const RECOMPUTED = new Set([
  'fx-mapped', 'fx-inferred', 'fx-unsupported', 'track-fx-unsupported', 'track-audio-fx', 'track-audio-fx-mapped', 'track-audio-fx-neutral', 'track-audio-fx-default', 'track-audio-fx-pitched',
  'track-audio-fx-pitch', 'audio-event-fx', 'audio-event-fx-mapped', 'transition', 'pan-mask', 'pan-mask-off', 'composite-custom', 'track-flags', 'takes', 'gen-unsupported',
  'output-fx', 'output-fx-mapped', 'fx-legacy-read', 'gen-solid', 'media-unused', 'master-bus', 'region', 'track-fx-mapped', 'track-envelope', 'event-envelope', 'composite-custom-mapped', 'composite-custom-known', 'gen-test-pattern', 'legacy-particles',
]);

class Items {
  readonly map = new Map<string, CompatItem>();
  add(code: string, status: CompatStatus, area: CompatItem['area'], title: string, where?: CompatLocation, native?: string, count = 1): void {
    const key = `${code}|${native ?? ''}|${title}`;
    let item = this.map.get(key);
    if (!item) { item = { code, status, area, title, ...(native ? { native } : {}), count: 0, where: [] }; this.map.set(key, item); }
    item.count += count;
    if (where && item.where.length < WHERE_LIMIT) item.where.push(where);
  }
}

/** Every SandBox effect id the project holds (to tell whether a carried record's effect still exists). */
function effectIds(p: Project): Set<Id> {
  const ids = new Set<Id>();
  for (const fx of p.outputEffects ?? []) ids.add(fx.id);
  for (const fx of p.master?.effects ?? []) ids.add(fx.id);
  for (const a of Object.values(p.assets)) for (const fx of a.effects ?? []) ids.add(fx.id);
  for (const t of p.tracks) {
    for (const fx of t.videoEffects ?? []) ids.add(fx.id);
    for (const fx of t.audioEffects ?? []) ids.add(fx.id);
    for (const e of t.events) for (const fx of (e as { effects?: { id: Id }[] }).effects ?? []) ids.add(fx.id);
  }
  return ids;
}

/**
 * An original finding as it applies now, with how its count is known; null
 * when it no longer applies (every place it had, all recorded, is gone).
 * Findings without places (the project as a whole) keep their count.
 */
export function carriedFinding(f: OriginalFinding, eventPlace: ReadonlyMap<Id, CompatLocation>, trackIndex: ReadonlyMap<Id, number>): CompatItem | null {
  const places = f.places ?? [];
  const alive = places.filter((x) => (x.event ? eventPlace.has(x.event) : x.track ? trackIndex.has(x.track) : false));
  const where = alive.map((x) => (x.event ? eventPlace.get(x.event)! : { track: trackIndex.get(x.track!)!, ...(x.time !== undefined ? { time: x.time } : {}) }));
  const base = { code: f.code, status: f.status as CompatStatus, area: f.area as CompatItem['area'], title: f.title, ...(f.native ? { native: f.native } : {}), where };
  if (!places.length) return { ...base, count: f.count };
  if (places.length >= f.count) return alive.length ? { ...base, count: alive.length } : null;
  const removed = places.length - alive.length;
  if (!removed) return { ...base, count: f.count, basis: 'imported' };
  return { ...base, count: f.count - removed, basis: 'at-most', known: alive.length };
}

/** A finding's count as the reports print it: exact (`12×`), as imported (`12×*`) or a bound (`3–12×`). */
export function countText(i: Pick<CompatItem, 'count' | 'basis' | 'known'>): string {
  if (i.basis === 'at-most') return i.known ? `${i.known}–${i.count}×` : `≤${i.count}×`;
  return `${i.count}×${i.basis === 'imported' ? '*' : ''}`;
}

/** The project's native compatibility as it is now; null for a project that did not come from a native file. */
export function currentCompatibility(p: Project): CurrentReport | null {
  if (!p.native) return null;
  const items = new Items();
  const ids = effectIds(p);
  const effects = { carried: 0, recovered: 0, removed: 0, kept: 0 };
  const trackIndex = new Map(p.tracks.map((t, i) => [t.id, i]));
  const eventPlace = new Map<Id, CompatLocation>();
  p.tracks.forEach((t, i) => { for (const e of t.events) eventPlace.set(e.id, { track: i, event: e.id, time: e.start }); });

  const scopeName = (r: NativeRecord, where: 'event' | 'track' | 'output', track?: Track): string => {
    // Project-level records (0.2.4): video plug-ins are the Video Output FX, audio ones the master bus's.
    if (where === 'output') return r.kind === 'audio-fx' ? 'Master Audio FX' : 'Video Output FX';
    if (where === 'track') return track?.type === 'audio' ? 'Audio Track FX' : 'Video Track FX';
    return r.kind === 'audio-fx' ? 'Audio Event FX' : 'Event FX';
  };
  const record = (r: NativeRecord, where: 'event' | 'track' | 'output', loc: CompatLocation | undefined, track?: Track, event?: TimelineEvent) => {
    if (r.kind === 'video-fx' || r.kind === 'audio-fx') {
      const scope = scopeName(r, where, track);
      if (r.mapped && ids.has(r.mapped)) {
        const identity = r.kind === 'video-fx' ? videoFxIdentity(r.layout ?? '', r.plugin) : null;
        const inferred = identity?.source === 'inferred';
        // 0.2.5: legacy records read by their layout (Deform's was checked against a VEGAS render of controlled settings).
        const read = r.kind === 'video-fx' && r.layout !== 'ofx' && !!legacyKind(r.plugin);
        const seen = COMPARED.has(identity?.sandbox ?? '');
        const basis = inferred ? ' (identity inferred)' : read ? (seen ? ' (settings read from its record; its drawing compared with VEGAS renders)' : ' (settings read from its record, not compared with VEGAS renders)') : '';
        if (r.recovered) effects.recovered++; else effects.carried++;
        if (r.read === 'partial' && r.layout !== 'ofx' && legacyKind(r.plugin) === 'film-effects-2') items.add('legacy-particles', 'partial', 'processing', `${r.name} (${scope}): its particles (dust, hairs, scratches and the like) are kept, not drawn`, loc, r.plugin);
        items.add(r.recovered ? 'fx-recovered' : 'fx-carried', inferred || (read && !seen) ? 'inferred' : 'implemented', 'processing', `${r.name} (${scope}): rendered by SandBox${r.recovered ? ' — recovered after the import' : ''}${basis}${r.bypass ? ', bypassed' : ''}`, loc, r.plugin);
      } else if (r.mapped) {
        effects.removed++;
        items.add('fx-removed', 'preserved', 'processing', `${r.name} (${scope}): carried over, since removed from its chain (the native settings stay kept)`, loc, r.plugin);
      } else {
        effects.kept++;
        items.add('fx-kept', 'preserved', 'processing', `${r.name} (${scope}): kept, not rendered${r.bypass ? ' (bypassed in VEGAS)' : ''}`, loc, r.plugin);
      }
      return;
    }
    if (r.kind === 'transition') { items.add('transition', 'preserved', 'processing', 'Transition plug-in kept; the fade plays as a dissolve', loc, r.plugin); return; }
    if (r.kind === 'compositor') {
      const known = compositorIdentity(r.plugin);
      const mode = track?.compositeMode ?? 'source-alpha';
      // 0.2.4: a class whose mode is established composites as that mode (at import, or after Re-evaluate);
      // a mode the user chose since is the user's.
      if (r.mapped && mode === r.mapped) items.add('composite-custom-mapped', 'implemented', 'processing', `Custom compositor class composited as ${COMPOSITE_LABELS[mode]}${r.recovered ? ' — recovered after the import' : ''} (${known?.evidence ?? 'mapped'}; not yet compared with VEGAS renders)`, loc, r.plugin);
      else if (r.mapped) items.add('composite-custom-changed', 'preserved', 'processing', `Custom compositor class (composited as ${COMPOSITE_LABELS[r.mapped as keyof typeof COMPOSITE_LABELS] ?? r.mapped} at first): the track's mode was changed since (${COMPOSITE_LABELS[mode]}); the class is kept`, loc, r.plugin);
      else if (known?.compositor) items.add('composite-custom-known', 'preserved', 'processing', `Custom track compositing by ${known.name}: identified, settings layout not established; the class is kept (${track?.compositor ? `the track now uses SandBox's ${COMPOSITOR_INFO[track.compositor.kind].name}` : 'Source Alpha is used'})`, loc, r.plugin);
      else if (known?.mode) items.add('composite-custom', 'unsupported', 'processing', `Custom compositor class SandBox now composites as ${COMPOSITE_LABELS[known.mode]}, not applied in this project yet: Source Alpha is used (Re-evaluate Native Compatibility applies it)`, loc, r.plugin);
      else items.add('composite-custom', 'unsupported', 'processing', 'Custom track compositing by an unidentified compositor plug-in: Source Alpha is used, the class is kept', loc, r.plugin);
      return;
    }
    if (r.kind === 'generator' && r.mapped === 'test-pattern') {
      // 0.2.4: generated while the event still shows it; media the user put there since is theirs.
      const shown = event?.type === 'video' && event.source.kind === 'generated' && event.source.generator === 'test-pattern';
      items.add(shown ? 'gen-test-pattern' : 'gen-replaced', shown ? 'inferred' : 'preserved', 'media', shown ? `${r.name}: generated by SandBox's Test Pattern${r.recovered ? ' — recovered after the import' : ''} (pattern read from the number VEGAS stores; drawn SandBox's way, not compared with VEGAS renders)` : `${r.name}: the event shows other media now; the native settings are kept`, loc, r.plugin);
      return;
    }
    if (r.kind === 'generator' && r.mapped === 'text') return; // reported from the original finding (what its text layout leaves out)
    if (r.kind === 'generator' && r.mapped) {
      // 0.2.5: carried generators keep their record; media put there since is the user's.
      const shown = event?.type === 'video' && event.source.kind === 'generated' && event.source.generator === r.mapped;
      items.add(shown ? 'gen-carried' : 'gen-replaced', shown ? 'implemented' : 'preserved', 'media', shown ? `${r.name} (generated media): generated by SandBox${r.recovered ? ' — recovered after the import' : ''}` : `${r.name}: the event shows other media now; the native settings are kept`, loc, r.plugin);
      return;
    }
    if (r.kind === 'master-bus') {
      const g = p.master?.gain;
      const db = (v: number) => (v > 0 ? `${(20 * Math.log10(v)).toFixed(1).replace('-', '−')} dB` : '−∞');
      items.add('master-bus', g || p.master?.mute ? 'inferred' : 'preserved', 'processing', g || p.master?.mute ? `Master Bus from the VEGAS project: left ${db(g?.[0] ?? 1)}, right ${db(g?.[1] ?? 1)}${p.master?.mute ? ', muted' : ''} now` : 'Master Bus from the VEGAS project: its faders were set back since; the record is kept', loc);
      return;
    }
    if (r.kind === 'region') { items.add('region', 'preserved', 'structure', 'Regions are markers at their start; their lengths are kept', loc); return; }
    if (r.kind === 'media') { items.add('media-unused', 'preserved', 'media', `${r.name} (generated media in VEGAS's media list that no event uses): its settings are kept`, loc, r.plugin); return; }
    if (r.kind === 'generator') { items.add('gen-kept', r.mapped ? 'implemented' : 'unsupported', 'processing', r.mapped ? `${r.name}: generated by SandBox` : `${r.name} (generated media): kept, not generated (the event shows nothing)`, loc, r.plugin); return; }
    if (r.kind === 'take') { items.add('takes', 'preserved', 'structure', 'Alternative takes kept (the active one plays)', loc); return; }
    if (r.kind === 'track-motion') return; // its parts are reported from the original findings below
    items.add('record-kept', 'preserved', 'structure', `${r.name}: kept`, loc, r.plugin);
  };

  for (const r of p.native.records ?? []) record(r, 'output', undefined);
  p.tracks.forEach((t, ti) => {
    for (const r of t.native?.records ?? []) record(r, 'track', { track: ti }, t);
    for (const n of t.native?.notes ?? []) {
      if (n.startsWith('flags ')) {
        const bits = parseInt(n.slice(8), 16) & ~1;
        if (bits) items.add('track-flags', 'preserved', 'structure', 'Track switches SandBox does not interpret yet (kept as a note; nothing is applied)', { track: ti }, `0x${bits.toString(16)}`);
      } else if (n.startsWith('envelope ')) items.add('track-envelope', 'unsupported', 'processing', 'Track envelope of a kind SandBox does not have: not applied', { track: ti }, n);
    }
    for (const e of t.events) {
      const loc = { track: ti, event: e.id, time: e.start };
      for (const r of e.native?.records ?? []) record(r, 'event', loc, t, e);
      const mask = e.native?.mask;
      // Masks (0.2.3): applied, recovered, switched off, removed by the user, kept unapplied — from the event now.
      if (mask) for (const f of maskFindings(mask, e.type === 'video' ? e.panCrop.mask : undefined)) items.add(f.code, f.status, f.area, f.title, loc, maskShape(mask));
      for (const n of e.native?.notes ?? []) if (n.startsWith('envelope')) items.add('event-envelope', 'unsupported', 'processing', 'Event envelope not applied (kept as a note)', loc, n);
    }
  });

  // The import's other findings, while their places exist. The original record keeps a few
  // places per finding: when it kept them all, the count now is exact (how many remain); when it
  // sampled them, removing unrecorded places cannot be seen, so the count is the import's
  // (`imported`) or, once recorded places are gone, an upper bound (`at-most`) — and a finding
  // whose recorded places are all gone may still apply to its unrecorded ones.
  const original = p.native.original ?? null;
  const gone: CurrentReport['gone'] = [];
  for (const f of original?.findings ?? []) {
    if (RECOMPUTED.has(f.code) || f.code.startsWith('pan-mask') || /^deform-(none|compared|combined)/.test(f.code)) continue;
    const it = carriedFinding(f, eventPlace, trackIndex);
    if (!it) { gone.push({ title: f.title, ...(f.native ? { native: f.native } : {}), count: f.count }); continue; }
    items.map.set(`orig|${f.code}|${f.native ?? ''}|${f.title}`, it);
  }

  const events = p.tracks.reduce((n, t) => n + t.events.length, 0);
  return {
    file: p.native.file, label: p.native.label, version: p.native.version, original,
    counts: { tracks: p.tracks.length, events, media: Object.keys(p.assets).length },
    items: [...items.map.values()].sort((a, b) => SIGNIFICANCE.indexOf(a.status) - SIGNIFICANCE.indexOf(b.status) || b.count - a.count),
    effects,
    processing: processingCounts(p),
    gone,
  };
}

/** The current report as plain text. */
export function currentReportText(r: CurrentReport, labels: Record<CompatStatus, string>): string {
  const lines = [`${r.file}: ${r.label} — current compatibility`, `${r.counts.tracks} tracks, ${r.counts.events} events, ${r.counts.media} media entries now`,
    `Native effects: ${r.effects.carried} carried at import, ${r.effects.recovered} recovered later, ${r.effects.removed} carried and since removed, ${r.effects.kept} kept without rendering`,
    r.original ? `Original import by ${r.original.app}${r.original.fingerprint ? ` (file ${r.original.fingerprint.size} bytes, FNV-1a ${r.original.fingerprint.fnv1a})` : ''}` : 'The original import findings were not kept (imported by a SandBox version before 0.2.2): what follows comes from what the project still holds.', '', ...processingLines(r.processing), ''];
  for (const s of SIGNIFICANCE) {
    const items = r.items.filter((i) => i.status === s);
    if (!items.length) continue;
    lines.push(`${labels[s]}:`);
    for (const i of items) lines.push(`  ${countText(i)} ${i.title}${i.native ? ` [${i.native}]` : ''}`);
  }
  if (r.items.some((i) => i.basis)) lines.push('', '* as imported: the import recorded only some places of this finding, so places removed since cannot all be seen. A range (3–12×) or ≤12× is what can be said after some recorded places were removed.');
  if (r.gone.length) lines.push('No longer applies (the tracks or events were removed):', ...r.gone.map((g) => `  ${g.count}× ${g.title}${g.native ? ` [${g.native}]` : ''}`));
  return lines.join('\n');
}
