/**
 * The native import report: what a VEGAS project brought in, what it kept
 * without rendering, and what it could not represent, aggregated by kind
 * (thousands of identical findings are one row with a count) with a way to
 * step through the places each occurs. Also a summary of what a project
 * still holds as native records, for the render warning.
 */

import type { App } from '../app.ts';
import type { Id, Project } from '../core/model.ts';
import { findEvent } from '../core/model.ts';
import { STATUS_LABELS, type CompatItem, type CompatStatus, type ImportReport } from '../core/veg/import.ts';
import { recoverableCount, reevaluateNative } from '../core/veg/recover.ts';
import { REVISION_PARTS, mayRevise, originalProblem, reviseNative, type RevisionPart } from '../core/veg/revise.ts';
import { readVeg } from '../core/veg/read.ts';
import { importVeg } from '../core/veg/import.ts';
import { countText, currentCompatibility, currentReportText } from '../core/veg/current.ts';
import { APP_VERSION } from '../app.ts';
import { formatTimecode } from '../core/time.ts';
import { h } from './dom.ts';
import { modal, relinkDialog } from './dialogs.ts';
import { previewToggle } from './toolWindow.ts';
import { NO_VEGAS_COMPARISON, PROCESSING_LABELS, processingLines } from '../core/veg/summary.ts';
import type { ProcessingCounts } from '../core/model.ts';

const STATUS_HELP: Record<CompatStatus, string> = {
  verified: 'Compared with VEGAS output.',
  implemented: 'Carried over and working; exact VEGAS parity not compared yet.',
  partial: 'Carried over with some parameters or behavior missing.',
  inferred: 'Carried over on an inferred interpretation; confirm against VEGAS.',
  preserved: 'Kept in the project (saved with it) but not rendered or processed.',
  unsupported: 'Not represented; the result differs from VEGAS here.',
  unreadable: 'Could not be read from the file.',
};

const ORDER: CompatStatus[] = ['unreadable', 'unsupported', 'partial', 'inferred', 'preserved', 'implemented', 'verified'];

/** Plain-text version of the report, for copying into a bug report. */
export function reportText(r: ImportReport): string {
  const lines = [`${r.file}: ${r.label}`, `${r.tracks} tracks, ${r.events} events${r.skipped ? ` (${r.skipped} skipped)` : ''}, ${r.media.length} media files`, '', ...processingLines(r.summary), ''];
  for (const s of ORDER) {
    const items = r.items.filter((i) => i.status === s);
    if (!items.length) continue;
    lines.push(`${STATUS_LABELS[s]}:`);
    for (const i of items) lines.push(`  ${i.count}× ${i.title}${i.native ? ` [${i.native}]` : ''}`);
  }
  lines.push('', 'Media:', ...r.media.map((m) => `  ${m.name} (${m.uses} events) — ${m.path}`));
  return lines.join('\n');
}

/** The processing summary (0.2.5): each effect, generator and custom compositor counted once. */
function summaryTable(c: ProcessingCounts & { removed?: number }): HTMLElement {
  return h('div', { class: 'processing-summary', role: 'table', 'aria-label': 'Processing summary' },
    h('div', { class: 'hint' }, 'Processing: every effect, generator and custom compositor counted once (the findings below count occurrences; one effect can be in several)'),
    ...PROCESSING_LABELS.map(([k, label, what]) => h('div', { role: 'row', title: `${label}: ${what}` }, h('b', { role: 'cell', 'data-kind': k }, c[k].toLocaleString()), h('span', { role: 'cell' }, label))),
    ...(c.removed ? [h('div', { role: 'row' }, h('b', { role: 'cell' }, c.removed.toLocaleString()), h('span', { role: 'cell' }, 'Carried over, since removed or changed here'))] : []),
    h('div', { class: 'hint' }, NO_VEGAS_COMPARISON));
}

/** The kept Original Import Report as report items (places resolved to the current tracks where they still exist). */
function originalItems(p: Project): CompatItem[] {
  const index = new Map(p.tracks.map((t, i) => [t.id, i]));
  return (p.native?.original?.findings ?? []).map((f) => ({
    code: f.code, status: f.status as CompatStatus, area: f.area as CompatItem['area'], title: f.title, ...(f.native ? { native: f.native } : {}), count: f.count,
    where: (f.places ?? []).filter((x) => (x.track && index.has(x.track)) || (x.event && findEvent(p, x.event))).map((x) => ({ track: x.track ? index.get(x.track)! : -1, ...(x.event ? { event: x.event } : {}), ...(x.time !== undefined ? { time: x.time } : {}) })),
  }));
}

/**
 * Native Compatibility Report (0.2.2): two views of an imported project.
 * Original Import — what the import found (this session's full report, or
 * the record kept with the project). Current Compatibility — the project as
 * it is now (`currentCompatibility`), refreshed while the dialog is open.
 */
export function importReportDialog(app: App, report: ImportReport | null, view: 'original' | 'current' = report ? 'original' : 'current'): void {
  const p0 = app.project;
  if (!report && !p0.native) return;
  let filter: CompatStatus | 'all' = 'all';
  const list = h('div', { class: 'report-list', role: 'list' });
  const chips = h('div', { class: 'report-chips', role: 'toolbar', 'aria-label': 'Filter by status' });
  const summary = h('div', { class: 'export-info' });
  const tabOriginal = h('button', { type: 'button', class: 'org-cat', role: 'tab' }, 'Original Import');
  const tabCurrent = h('button', { type: 'button', class: 'org-cat', role: 'tab' }, 'Current Compatibility');
  const tabs = h('div', { class: 'report-tabs', role: 'tablist', 'aria-label': 'Report' }, tabOriginal, tabCurrent);
  let items: CompatItem[] = [];
  const renderChips = () => {
    const counts = new Map<CompatStatus, number>();
    for (const i of items) counts.set(i.status, (counts.get(i.status) ?? 0) + 1);
    if (filter !== 'all' && !counts.get(filter)) filter = 'all';
    chips.replaceChildren(...(['all', ...ORDER] as const).filter((s) => s === 'all' || counts.get(s)).map((s) => h('button', { type: 'button', class: `org-cat${filter === s ? ' on' : ''}`, title: s === 'all' ? 'Every finding' : STATUS_HELP[s], onclick: () => { filter = s; renderChips(); renderList(); } },
      s === 'all' ? `All ${items.length}` : `${STATUS_LABELS[s]} ${counts.get(s)}`)));
  };
  const renderList = () => list.replaceChildren(...items.filter((i) => filter === 'all' || i.status === filter).map((i) => row(app, i)));
  const render = () => {
    const p = app.project;
    tabOriginal.classList.toggle('on', view === 'original');
    tabCurrent.classList.toggle('on', view === 'current');
    tabOriginal.setAttribute('aria-selected', String(view === 'original'));
    tabCurrent.setAttribute('aria-selected', String(view === 'current'));
    if (view === 'original') {
      const orig = p.native?.original;
      items = report ? report.items : originalItems(p);
      const missing = report ? report.media.filter((m) => !app.library.has(m.assetId) && app.project.assets[m.assetId]) : [];
      summary.replaceChildren(
        h('div', {}, h('b', {}, report?.file ?? p.native?.file ?? ''), ` — ${report?.label ?? p.native?.label ?? ''}`),
        report
          ? h('div', {}, `${report.tracks} tracks, ${report.events} events${report.skipped ? `, ${report.skipped} not represented` : ''}; ${report.media.length} media file${report.media.length === 1 ? '' : 's'}${missing.length ? `, ${missing.length} still to locate` : ''}.`)
          : orig ? h('div', {}, `Imported by ${orig.app}: ${orig.counts.tracks} tracks, ${orig.counts.events} events${orig.counts.skipped ? `, ${orig.counts.skipped} not represented` : ''}, ${orig.counts.media} media files.${orig.fingerprint ? ` Native file: ${orig.fingerprint.size.toLocaleString()} bytes, FNV-1a ${orig.fingerprint.fnv1a}.` : ''}`)
            : h('div', { class: 'warn-text' }, 'The original import findings were not kept: this project was imported by a SandBox version before 0.2.2. The Current Compatibility view still lists what the project holds.'),
        report?.summary ?? orig?.summary ? summaryTable((report?.summary ?? orig?.summary)!) : '',
        h('div', { class: 'hint' }, 'What the import found, as it was: later edits and recovery do not change this view. The VEGAS file was only read, never changed.'),
      );
    } else {
      const cur = currentCompatibility(p);
      items = cur?.items ?? [];
      summary.replaceChildren(
        h('div', {}, h('b', {}, cur?.file ?? ''), ` — ${cur?.label ?? ''} — as the project is now`),
        cur ? h('div', {}, `${cur.counts.tracks} tracks, ${cur.counts.events} events, ${cur.counts.media} media entries. Native effects: ${cur.effects.carried} carried at import, ${cur.effects.recovered} recovered later, ${cur.effects.removed} carried and since removed, ${cur.effects.kept} kept without rendering.`) : '',
        cur ? summaryTable(cur.processing) : '',
        cur && !cur.original ? h('div', { class: 'warn-text' }, 'This project was imported before 0.2.2: findings that left nothing in the project (unsupported properties) were not kept and cannot be listed. What the project still holds is listed below.') : '',
        cur?.gone.length ? h('details', {}, h('summary', {}, `${cur.gone.length} original finding${cur.gone.length === 1 ? '' : 's'} no longer apply (their tracks or events were removed)`), h('ul', {}, ...cur.gone.map((g) => h('li', {}, `${g.count}× ${g.title}`)))) : '',
        h('div', { class: 'hint' }, 'Computed from the project itself, so it follows your edits, recovery and relinking, and is the same after saving and reopening.'),
      );
    }
    renderChips();
    renderList();
  };
  tabOriginal.addEventListener('click', () => { view = 'original'; render(); });
  tabCurrent.addEventListener('click', () => { view = 'current'; render(); });
  const d = modal('Native Compatibility Report', tabs, summary, chips, list);
  d.el.classList.add('report-dialog');
  // The current view follows the project while the dialog is open.
  let queued = false;
  const unsubscribe = app.subscribe(() => { if (view !== 'current' || queued) return; queued = true; requestAnimationFrame(() => { queued = false; render(); }); });
  const prevClose = d.onClose;
  d.onClose = () => { unsubscribe(); prevClose?.(); };
  const copy = h('button', { type: 'button', onclick: () => {
    const cur = currentCompatibility(app.project);
    const text = view === 'current' && cur ? currentReportText(cur, STATUS_LABELS) : report ? reportText(report) : cur ? currentReportText(cur, STATUS_LABELS) : '';
    void navigator.clipboard?.writeText(text).then(() => app.notify('Report copied.'), () => app.notify('The clipboard is not available here.', 'warn'));
  } }, 'Copy as Text');
  const missing = report ? report.media.filter((m) => !app.library.has(m.assetId) && app.project.assets[m.assetId]) : [];
  const locate = h('button', { type: 'button', class: missing.length ? 'primary' : '', onclick: () => { d.close(); relinkDialog(app); }, disabled: !missing.length }, missing.length ? `Locate Media (${missing.length})…` : 'All Media Located');
  const json = h('button', { type: 'button', title: 'Save both reports as a JSON file on this computer (for a bug report). Nothing is sent anywhere.', onclick: () => diagnosticDialog(app, report) }, 'Export JSON…');
  const recover = recoverableCount(app.project);
  const reeval = h('button', { type: 'button', title: 'Turn kept native effects that SandBox now has into its own effects, and correct what earlier versions read wrongly (one undo step)', disabled: !recover && !mayRevise(app.project), onclick: () => { d.close(); recoveryDialog(app); } }, recover ? `Re-evaluate (${recover})…` : mayRevise(app.project) ? 'Re-evaluate…' : 'Nothing to Re-evaluate');
  d.footer.append(copy, json, reeval, ...(report ? [locate] : []), h('button', { type: 'button', class: missing.length ? '' : 'primary', onclick: () => d.close() }, 'Close'));
  render();
}

function row(app: App, item: CompatItem): HTMLElement {
  let at = 0;
  const where = h('span', { class: 'hint report-where' });
  const go = () => {
    const w = item.where[at];
    if (!w) return;
    if (w.event && findEvent(app.project, w.event)) app.select([w.event]);
    if (w.time !== undefined) app.seek(w.time);
    where.textContent = `${at + 1} of ${item.where.length}${item.count > item.where.length ? '+' : ''}${w.time !== undefined ? ` at ${formatTimecode(w.time, app.project.settings.rate)}` : ''}${w.track >= 0 ? `, track ${w.track + 1}` : ''}`;
  };
  const nav = item.where.length ? h('span', { class: 'report-nav' },
    h('button', { type: 'button', class: 'mini', title: 'Previous place', onclick: () => { at = (at - 1 + item.where.length) % item.where.length; go(); } }, '‹'),
    h('button', { type: 'button', class: 'mini', title: 'Show the first place where this occurs', onclick: () => go() }, 'Show'),
    h('button', { type: 'button', class: 'mini', title: 'Next place', onclick: () => { at = (at + 1) % item.where.length; go(); } }, '›'),
    where) : null;
  return h('div', { class: 'report-item', role: 'listitem' },
    h('span', { class: 'report-status', 'data-status': item.status, title: STATUS_HELP[item.status] }, STATUS_LABELS[item.status]),
    h('span', { class: 'report-count', title: item.basis === 'imported' ? 'The import\'s count: it recorded only some places, so places removed since may not all be seen' : item.basis === 'at-most' ? 'Some recorded places were removed; the import did not record every place, so this is a range' : 'Exact' }, countText(item)),
    h('div', { class: 'report-text' },
      h('div', {}, item.title),
      item.native ? h('div', { class: 'hint report-native' }, item.native) : null,
      nav),
  );
}

/** What a project still keeps as native records (not rendered), by name: for the render warning and later reports. */
export function nativeSummary(p: Project): { name: string; count: number }[] {
  const n = new Map<string, number>();
  const add = (name: string) => n.set(name, (n.get(name) ?? 0) + 1);
  // Records of effects SandBox carries (`mapped`) are rendered: not listed.
  for (const r of p.native?.records ?? []) if (!r.mapped) add(r.name);
  for (const t of p.tracks) {
    for (const r of t.native?.records ?? []) if (!r.mapped) add(r.name);
    for (const e of t.events) {
      for (const r of e.native?.records ?? []) if (!r.mapped) add(r.kind === 'generator' ? `${r.name} (generated media)` : r.name);
      for (const note of e.native?.notes ?? []) if (note.startsWith('envelope')) add('Event envelope');
    }
  }
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}

/**
 * Re-evaluate Native Compatibility: a proposal, not a change. It lists what
 * would be carried and where native places cannot be matched, previews the
 * result (Live Preview), and commits only on Apply, as one undo step. Cancel,
 * Esc or closing leaves the project as it was.
 */
export function recoveryDialog(app: App): void {
  const owner = {};
  let append = false;
  const label = 'Re-evaluate Native Compatibility';
  // Corrections of what earlier versions made (0.2.6): all that apply, unless switched off.
  const off = new Set<RevisionPart>();
  let original: { name: string; project: Project } | undefined;
  let media: Map<Id, { videoDuration?: number; unstatedLead?: boolean }> | undefined;
  let problem = '';
  const build = (p: Project, every = false) => {
    const r = reevaluateNative(p, { appendUnmatched: append });
    const revised = reviseNative(r.project, { parts: new Set(REVISION_PARTS.map((x) => x.id).filter((x) => every || !off.has(x))), original: original?.project, media });
    return { ...r, project: revised.project, revised };
  };
  const plan = () => build(app.project);
  const sum = (m: Map<string, number> | undefined) => [...(m ?? [])].reduce((a, [, n]) => a + n, 0);
  const body = h('div', { class: 'recovery-body' });
  const apply = h('button', { type: 'button', class: 'primary' }, 'Apply');
  const list = (m: Map<string, number>) => h('ul', {}, ...[...m].sort((a, b) => b[1] - a[1]).map(([name, n]) => h('li', {}, `${n}× ${name}`)));
  // Effects carried plus masks applied: what Apply would change.
  const changes = (r: ReturnType<typeof plan>) => [...r.added.values()].reduce((a, b) => a + b, 0) + r.masks.applied + r.compositing.applied + r.generators.applied + [...r.revised.changed.values()].reduce((a, m) => a + sum(m), 0);
  const render = () => {
    const r = plan();
    const effects = [...r.added.values()].reduce((a, b) => a + b, 0);
    const total = changes(r);
    const parts: (HTMLElement | string)[] = [];
    if (!total) {
      parts.push(h('p', {}, recoverableCount(app.project) ? 'Nothing kept can be carried over as things are (see below).' : 'This project keeps no native effects or masks that SandBox has now.'));
    } else {
      if (effects) parts.push(h('p', {}, `${effects} kept native effect${effects === 1 ? '' : 's'} would render as SandBox effect${effects === 1 ? '' : 's'}. Nothing changes until you choose Apply (one undo step); the native settings stay saved with the project.`), list(r.added));
      if (r.compositing.applied) parts.push(h('p', { class: 'compositing-recovery' }, `${r.compositing.applied} track${r.compositing.applied === 1 ? '' : 's'} with a custom compositor class SandBox now knows would composite as ${r.compositing.applied === 1 ? 'it' : 'they'} did in VEGAS (Difference), instead of Source Alpha; level and hierarchy unchanged. Nothing changes until you choose Apply.`));
      if (r.masks.applied) parts.push(h('p', { class: 'mask-recovery' }, `${r.masks.applied} kept Pan/Crop mask${r.masks.applied === 1 ? '' : 's'} would be applied (editable in the Pan/Crop window's Mask mode)${r.masks.partial ? `; ${r.masks.partial} of them partly (see the report after applying)` : ''}. Nothing changes until you choose Apply.`));
    }
    if (r.generators.applied) parts.push(h('p', { class: 'generator-recovery' }, `${r.generators.applied} Test Pattern event${r.generators.applied === 1 ? '' : 's'} that showed nothing would show SandBox's Test Pattern (the pattern the file stores); only ${r.generators.applied === 1 ? 'its' : 'their'} generated source changes. Nothing changes until you choose Apply.`));
    if (r.generators.own) parts.push(h('p', { class: 'hint' }, `${r.generators.own} Test Pattern event${r.generators.own === 1 ? '' : 's'} already show${r.generators.own === 1 ? 's' : ''} media you chose: left as ${r.generators.own === 1 ? 'it is' : 'they are'}.`));
    if (r.compositing.own) parts.push(h('p', { class: 'hint' }, `${r.compositing.own} track${r.compositing.own === 1 ? '' : 's'} with a known custom compositor class ${r.compositing.own === 1 ? 'has' : 'have'} a compositing mode you chose: left as ${r.compositing.own === 1 ? 'it is' : 'they are'}.`));
    if (r.masks.own) parts.push(h('p', { class: 'hint' }, `${r.masks.own} event${r.masks.own === 1 ? ' has' : 's have'} a mask of ${r.masks.own === 1 ? 'its' : 'their'} own: ${r.masks.own === 1 ? 'its' : 'their'} kept native mask${r.masks.own === 1 ? ' stays' : 's stay'} unapplied, never replacing your work.`));
    if (r.appended) parts.push(h('p', { class: 'warn-text' }, `${r.appended} of them would go to the end of their chain: those chains were edited, so their native place cannot be matched.`));
    const unmatched = r.skipped.size ? r.skipped : null;
    if (unmatched || r.appended) {
      const n = unmatched ? [...unmatched.values()].reduce((a, b) => a + b, 0) : r.appended;
      const box = h('input', { type: 'checkbox', checked: append }) as HTMLInputElement;
      box.addEventListener('change', () => { append = box.checked; render(); });
      parts.push(h('label', { class: 'check' }, box, ` Also carry the ${n} effect${n === 1 ? '' : 's'} whose native place cannot be matched (at the end of their chain)`));
      if (unmatched) parts.push(h('details', {}, h('summary', {}, 'Left as kept records'), list(unmatched)));
    }
    parts.push(corrections(r.revised));
    if (r.unreadable.size) parts.push(h('p', { class: 'hint' }, `Not readable, left as kept: ${[...r.unreadable].map(([n, c]) => `${c}× ${n}`).join(', ')}.`));
    const partial = new Map<string, number>();
    for (const n of [...r.notes, ...r.revised.notes]) if (n.status !== 'implemented') partial.set(n.title, (partial.get(n.title) ?? 0) + 1);
    if (partial.size) parts.push(h('details', {}, h('summary', {}, 'Notes on what would be carried'), h('ul', {}, ...[...partial].map(([t, n]) => h('li', {}, `${n}× ${t}`)))));
    const still = nativeSummary(r.project);
    parts.push(h('p', { class: 'hint' }, still.length ? `Kept without rendering afterwards: ${still.slice(0, 12).map((x) => `${x.count}× ${x.name}`).join(', ')}${still.length > 12 ? ', …' : ''}.` : 'Nothing native would be left unrendered.'));
    body.replaceChildren(...parts);
    apply.disabled = !total;
    if (total) app.propose(owner, label, (p) => { const x = build(p); return changes(x) ? x.project : p; });
    else app.withdraw(owner);
  };
  /** What earlier versions read otherwise: each kind of correction with its switch, and the original file that some need. */
  function corrections(now: ReturnType<typeof reviseNative>): HTMLElement {
    const every = build(app.project, true).revised;
    const rows = REVISION_PARTS.flatMap((part) => {
      const n = sum(every.changed.get(part.id));
      const edited = every.edited.get(part.id) ?? 0;
      if (!n && !edited) return [];
      const box = h('input', { type: 'checkbox', checked: n > 0 && !off.has(part.id), disabled: !n, 'data-part': part.id }) as HTMLInputElement;
      box.addEventListener('change', () => { if (box.checked) off.delete(part.id); else off.add(part.id); render(); });
      const names = [...(every.changed.get(part.id) ?? [])].filter(([name]) => name !== 'Events');
      return [h('label', { class: 'check', title: part.help }, box, ` ${part.label}: ${n}${names.length ? ` (${names.slice(0, 4).map(([name, c]) => `${c}× ${name}`).join(', ')}${names.length > 4 ? ', …' : ''})` : ''}${edited ? `; ${edited} edited since, left as ${edited === 1 ? 'it is' : 'they are'}` : ''}`)];
    });
    const pick = h('input', { type: 'file', accept: '.veg', hidden: true }) as HTMLInputElement;
    pick.addEventListener('change', () => { const f = pick.files?.[0]; if (f) void choose(f); });
    const choosing = h('button', { type: 'button', title: 'Reads the VEGAS project this one came from, for what earlier versions did not keep. The file is only read; nothing is sent anywhere', onclick: () => pick.click() }, original ? 'Choose another .veg…' : 'Choose the original .veg…');
    const m = now.matched;
    const status = problem ? h('span', { class: 'warn-text' }, problem)
      : original && m ? h('span', { class: 'hint' }, `${original.name}: ${m.events} event${m.events === 1 ? '' : 's'} matched${m.missing ? `, ${m.missing} not in it` : ''}${m.ambiguous ? `, ${m.ambiguous} not told apart` : ''}.`)
      : h('span', { class: 'hint' }, 'With the original project, source positions of events with a playback rate, velocity envelopes, resampling, video levels and Color Curves keyframes can be corrected too.');
    return h('fieldset', { class: 'corrections' }, h('legend', {}, 'Corrections since the project was imported'),
      ...(rows.length ? rows : [h('p', { class: 'hint' }, original ? 'Nothing to correct.' : 'Nothing to correct from what the project keeps.')]),
      h('div', { class: 'button-row wrap' }, choosing, pick, status));
  }
  async function choose(f: File): Promise<void> {
    problem = '';
    try {
      const project = importVeg(readVeg(new Uint8Array(await f.arrayBuffer())), f.name).project;
      const why = originalProblem(app.project, project);
      if (why) { problem = why; original = undefined; } else original = { name: f.name, project };
    } catch (e) {
      problem = `${f.name} could not be read: ${(e as Error).message}`;
      original = undefined;
    }
    render();
  }
  const d = modal(label, body);
  const toggle = previewToggle(app);
  const cancel = () => { app.withdraw(owner); d.close(); };
  apply.addEventListener('click', () => {
    const r = plan();
    const effects = [...r.added.values()].reduce((a, b) => a + b, 0);
    const what = [effects ? `${effects} native effect${effects === 1 ? '' : 's'}` : '', r.masks.applied ? `${r.masks.applied} mask${r.masks.applied === 1 ? '' : 's'}` : '', r.compositing.applied ? `${r.compositing.applied} track compositing mode${r.compositing.applied === 1 ? '' : 's'}` : '', r.generators.applied ? `${r.generators.applied} Test Pattern event${r.generators.applied === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');
    const corrected = [...r.revised.changed.values()].reduce((a, m) => a + sum(m), 0);
    if (!what) { if (app.applyProposal(owner)) app.notify(`${corrected} correction${corrected === 1 ? '' : 's'} made. Edit › Undo reverts this in one step.`); d.close(); return; }
    if (app.applyProposal(owner)) app.notify(`${what}${corrected ? ` and ${corrected} correction${corrected === 1 ? '' : 's'}` : ''} now ${effects + r.masks.applied + r.compositing.applied + r.generators.applied === 1 ? 'renders' : 'render'} in SandBox. Edit › Undo reverts this in one step.`);
    d.close();
  });
  d.onCancel = cancel;
  d.onClose = () => app.withdraw(owner);
  d.footer.append(toggle.el, h('button', { type: 'button', onclick: cancel }, 'Cancel'), apply);
  render();
  // The located media say how long their pictures are and where their sound starts.
  const located = Object.values(app.project.assets).filter((a) => a.origin && a.kind !== 'image' && app.library.has(a.id));
  if (located.length) void Promise.all(located.map(async (a) => [a.id, await app.library.timingOf(a.id).catch(() => null)] as const)).then((list) => {
    media = new Map(list.flatMap(([id, t]) => (t ? [[id, t] as const] : [])));
    if (d.el.isConnected) render();
  });
}

/** Folders of Windows and Unix paths reduced to "…" (file names stay). */
export function redactPaths(text: string): string {
  return text
    .replace(/(?:(?<![A-Za-z])[A-Za-z]:|\\\\[^\\/\s]+)\\(?:[^\\/:*?"<>|[\]{}\n]*\\)*/g, '…\\')
    .replace(/(?:\/[^/\s[\]{}:]+)+\//g, '…/');
}

/**
 * The report as a JSON document for a bug report, saved locally (never sent). Paths are left
 * out unless asked for: media keep their file names, folders become "…".
 */
export function diagnosticJson(report: ImportReport | null, project: Project, includePaths: boolean): string {
  const clean = (s: string | undefined) => (s === undefined ? undefined : includePaths ? s : redactPaths(s));
  const cur = currentCompatibility(project);
  const orig = project.native?.original;
  const finding = (i: CompatItem) => ({ code: i.code, status: i.status, area: i.area, title: clean(i.title), native: clean(i.native), count: i.count, countBasis: i.basis ?? 'exact', ...(i.basis === 'at-most' ? { atLeast: i.known ?? 0 } : {}), where: i.where.map((w) => ({ track: w.track, ...(w.time !== undefined ? { time: w.time } : {}) })) });
  return JSON.stringify({
    kind: 'sandbox-native-compatibility', schema: 4, app: `SandBox ${APP_VERSION}`, created: new Date().toISOString(), paths: includePaths ? 'included' : 'left out',
    file: clean(report?.file ?? project.native?.file), native: { label: report?.label ?? project.native?.label, version: report?.version ?? project.native?.version, fingerprint: orig?.fingerprint ?? null },
    original: report
      ? { source: 'this session', importedBy: `SandBox ${APP_VERSION}`, counts: { tracks: report.tracks, events: report.events, skipped: report.skipped, media: report.media.length }, processing: report.summary, findings: report.items.map(finding) }
      : orig ? { source: 'kept with the project', importedBy: orig.app, counts: orig.counts, processing: orig.summary ?? null, findings: originalItems(project).map(finding) } : { source: 'not kept (imported before SandBox 0.2.2)' },
    media: report ? report.media.map((m) => ({ name: m.name, uses: m.uses, ...(includePaths ? { path: m.path } : {}) })) : undefined,
    current: cur ? {
      counts: cur.counts, processing: cur.processing, effects: cur.effects, recoverable: recoverableCount(project), stillKept: nativeSummary(project),
      findings: cur.items.map(finding), noLongerApplies: cur.gone.map((g) => ({ title: clean(g.title), count: g.count })),
    } : null,
  }, null, 2);
}

function diagnosticDialog(app: App, report: ImportReport | null): void {
  let paths = false;
  const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
  box.addEventListener('change', () => { paths = box.checked; });
  const d = modal('Export Report as JSON',
    h('p', {}, 'Saves the original import report and the current compatibility report as a JSON file on this computer. SandBox sends nothing anywhere; share the file yourself if you want to.'),
    h('label', { class: 'check' }, box, ' Include full media paths (they can contain your user and folder names)'));
  const save = h('button', { type: 'button', class: 'primary', onclick: () => {
    const blob = new Blob([diagnosticJson(report, app.project, paths)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `${(report?.file ?? app.project.native?.file ?? 'project').replace(/\.[^.]+$/, '').replace(/^.*[\\/]/, '')} compatibility.json` }) as HTMLAnchorElement;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    d.close();
  } }, 'Save JSON');
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), save);
}
