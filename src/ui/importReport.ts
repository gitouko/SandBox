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
import { recoverableCount } from '../core/veg/recover.ts';
import { APP_VERSION } from '../app.ts';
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
  const json = h('button', { type: 'button', title: 'Save this report as a JSON file on this computer (for a bug report). Nothing is sent anywhere.', onclick: () => diagnosticDialog(app, report) }, 'Export JSON…');
  const recover = recoverableCount(app.project);
  const reeval = h('button', { type: 'button', title: 'Turn kept native effects that SandBox now has into its own effects (one undo step)', disabled: !recover, onclick: () => { d.close(); recoveryDialog(app); } }, recover ? `Re-evaluate (${recover})…` : 'Nothing to Re-evaluate');
  d.footer.append(copy, json, reeval, locate, h('button', { type: 'button', class: missing.length ? '' : 'primary', onclick: () => d.close() }, 'Close'));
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
 * Re-evaluate Native Compatibility: runs it (one undo step) and shows what changed and what the
 * project still keeps without rendering.
 */
export function recoveryDialog(app: App): void {
  const before = recoverableCount(app.project);
  const r = before ? app.reevaluateNative() : null;
  const body: (HTMLElement | string)[] = [];
  if (!r) {
    body.push(h('p', {}, before ? 'No kept native effect could be carried over (their settings could not be read).' : 'This project keeps no native effects that SandBox has now. Nothing was changed.'));
  } else {
    const total = [...r.added.values()].reduce((a, b) => a + b, 0);
    body.push(h('p', {}, `${total} native effect${total === 1 ? '' : 's'} now render${total === 1 ? 's' : ''} as SandBox effects (Edit › Undo reverts this in one step). The native settings stay saved with the project.`));
    body.push(h('ul', {}, ...[...r.added].sort((a, b) => b[1] - a[1]).map(([name, n]) => h('li', {}, `${n}× ${name}`))));
    if (r.appended) body.push(h('p', { class: 'hint' }, `${r.appended} were added at the end of their chain: those chains were edited, so their native place could not be matched.`));
    if (r.unreadable.size) body.push(h('p', { class: 'hint' }, `Not readable, left as kept: ${[...r.unreadable].map(([n, c]) => `${c}× ${n}`).join(', ')}.`));
    const partial = new Map<string, number>();
    for (const n of r.notes) if (n.status !== 'implemented') partial.set(n.title, (partial.get(n.title) ?? 0) + 1);
    if (partial.size) body.push(h('details', {}, h('summary', {}, 'Notes'), h('ul', {}, ...[...partial].map(([t, n]) => h('li', {}, `${n}× ${t}`)))));
  }
  const still = nativeSummary(app.project);
  body.push(h('p', { class: 'hint' }, still.length ? `Still kept without rendering: ${still.slice(0, 12).map((x) => `${x.count}× ${x.name}`).join(', ')}${still.length > 12 ? ', …' : ''}.` : 'Nothing native is left unrendered.'));
  const d = modal('Re-evaluate Native Compatibility', ...body);
  d.footer.append(h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close'));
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
export function diagnosticJson(report: ImportReport, project: Project, includePaths: boolean): string {
  const clean = (s: string | undefined) => (s === undefined ? undefined : includePaths ? s : redactPaths(s));
  return JSON.stringify({
    kind: 'sandbox-native-compatibility', app: `SandBox ${APP_VERSION}`, created: new Date().toISOString(), paths: includePaths ? 'included' : 'left out',
    file: clean(report.file), native: { label: report.label, version: report.version },
    counts: { tracks: report.tracks, events: report.events, skipped: report.skipped, media: report.media.length },
    findings: report.items.map((i) => ({ code: i.code, status: i.status, area: i.area, title: clean(i.title), native: clean(i.native), count: i.count, where: i.where.map((w) => ({ track: w.track, ...(w.time !== undefined ? { time: w.time } : {}) })) })),
    media: report.media.map((m) => ({ name: m.name, uses: m.uses, ...(includePaths ? { path: m.path } : {}) })),
    current: { stillKept: nativeSummary(project), recoverable: recoverableCount(project) },
  }, null, 2);
}

function diagnosticDialog(app: App, report: ImportReport): void {
  let paths = false;
  const box = h('input', { type: 'checkbox' }) as HTMLInputElement;
  box.addEventListener('change', () => { paths = box.checked; });
  const d = modal('Export Report as JSON',
    h('p', {}, 'Saves the import report and the project\'s current native findings as a JSON file on this computer. SandBox sends nothing anywhere; share the file yourself if you want to.'),
    h('label', { class: 'check' }, box, ' Include full media paths (they can contain your user and folder names)'));
  const save = h('button', { type: 'button', class: 'primary', onclick: () => {
    const blob = new Blob([diagnosticJson(report, app.project, paths)], { type: 'application/json' });
    const a = h('a', { href: URL.createObjectURL(blob), download: `${report.file.replace(/\.[^.]+$/, '')} compatibility.json` }) as HTMLAnchorElement;
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    d.close();
  } }, 'Save JSON');
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), save);
}
