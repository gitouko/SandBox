/**
 * The native import report: what a VEGAS project brought in, what it kept
 * without rendering, and what it could not represent, aggregated by kind
 * (thousands of identical findings are one row with a count) with a way to
 * step through the places each occurs. Also a summary of what a project
 * still holds as native records, for the render warning.
 */

import type { App } from '../app.ts';
import type { Project } from '../core/model.ts';
import { findEvent } from '../core/model.ts';
import { STATUS_LABELS, type CompatItem, type CompatStatus, type ImportReport } from '../core/veg/import.ts';
import { formatTimecode } from '../core/time.ts';
import { h } from './dom.ts';
import { modal, relinkDialog } from './dialogs.ts';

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
  const lines = [`${r.file}: ${r.label}`, `${r.tracks} tracks, ${r.events} events${r.skipped ? ` (${r.skipped} skipped)` : ''}, ${r.media.length} media files`, ''];
  for (const s of ORDER) {
    const items = r.items.filter((i) => i.status === s);
    if (!items.length) continue;
    lines.push(`${STATUS_LABELS[s]}:`);
    for (const i of items) lines.push(`  ${i.count}× ${i.title}${i.native ? ` [${i.native}]` : ''}`);
  }
  lines.push('', 'Media:', ...r.media.map((m) => `  ${m.name} (${m.uses} events) — ${m.path}`));
  return lines.join('\n');
}

export function importReportDialog(app: App, report: ImportReport): void {
  const counts = new Map<CompatStatus, number>();
  for (const i of report.items) counts.set(i.status, (counts.get(i.status) ?? 0) + 1);
  let filter: CompatStatus | 'all' = 'all';
  const list = h('div', { class: 'report-list', role: 'list' });
  const chips = h('div', { class: 'report-chips', role: 'toolbar', 'aria-label': 'Filter by status' });
  const renderChips = () => chips.replaceChildren(...(['all', ...ORDER] as const).filter((s) => s === 'all' || counts.get(s)).map((s) => {
    const b = h('button', { type: 'button', class: `org-cat${filter === s ? ' on' : ''}`, title: s === 'all' ? 'Every finding' : STATUS_HELP[s], onclick: () => { filter = s; renderChips(); renderList(); } },
      s === 'all' ? `All ${report.items.length}` : `${STATUS_LABELS[s]} ${counts.get(s)}`);
    return b;
  }));
  const renderList = () => {
    const items = report.items.filter((i) => filter === 'all' || i.status === filter);
    list.replaceChildren(...items.map((i) => row(app, i)));
  };
  const missing = report.media.filter((m) => !app.library.has(m.assetId) && app.project.assets[m.assetId]);
  const summary = h('div', { class: 'export-info' },
    h('div', {}, h('b', {}, report.file), ` — ${report.label}`),
    h('div', {}, `${report.tracks} tracks, ${report.events} events${report.skipped ? `, ${report.skipped} not represented` : ''}; ${report.media.length} media file${report.media.length === 1 ? '' : 's'}${missing.length ? `, ${missing.length} still to locate` : ''}.`),
    h('div', { class: 'hint' }, 'The VEGAS file was only read; it was not changed. Save the project to keep it as a SandBox project (.sbx). Kept (preserved) native settings are saved with it.'),
  );
  const d = modal('Native Import Report', summary, chips, list);
  d.el.classList.add('report-dialog');
  const copy = h('button', { type: 'button', onclick: () => { void navigator.clipboard?.writeText(reportText(report)).then(() => app.notify('Report copied.'), () => app.notify('The clipboard is not available here.', 'warn')); } }, 'Copy as Text');
  const locate = h('button', { type: 'button', class: missing.length ? 'primary' : '', onclick: () => { d.close(); relinkDialog(app); }, disabled: !missing.length }, missing.length ? `Locate Media (${missing.length})…` : 'All Media Located');
  d.footer.append(copy, locate, h('button', { type: 'button', class: missing.length ? '' : 'primary', onclick: () => d.close() }, 'Close'));
  renderChips();
  renderList();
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
    h('span', { class: 'report-count' }, `${item.count}×`),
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
  for (const r of p.native?.records ?? []) add(r.name);
  for (const t of p.tracks) {
    for (const r of t.native?.records ?? []) add(r.name);
    for (const e of t.events) {
      for (const r of e.native?.records ?? []) add(r.kind === 'generator' ? `${r.name} (generated media)` : r.name);
      for (const note of e.native?.notes ?? []) if (note.startsWith('envelope')) add('Event envelope');
    }
  }
  return [...n].map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count);
}
