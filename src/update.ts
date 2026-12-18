/**
 * Update notices (0.3.0): now and then the editor reads its own site's `version.json` and, when a
 * different SandBox has been published there, says so. It never reloads by itself: a person in the
 * middle of an edit or a render decides when. No other request, nothing sent.
 *
 * Reloading (0.3.1): unsaved work is never left behind on the promise of an autosave. Reload goes
 * ahead only for a project with nothing unsaved, or once this tab's recovery copy of exactly the
 * project on screen is stored (`reloadForUpdate`); otherwise the editor stays as it is and says so.
 */

import type { App } from './app.ts';

/** At most one check an hour; the first a minute after opening. */
const INTERVAL_MS = 60 * 60 * 1000;
const FIRST_MS = 60 * 1000;

export interface PublishedVersion { version: string; commit: string }

/** True when the site serves another build than this page's (a different commit, or a different version where the commit is unknown). */
export function isNewer(published: PublishedVersion | null, own: PublishedVersion): boolean {
  if (!published || typeof published.version !== 'string') return false;
  if (published.commit && own.commit && own.commit !== 'unknown' && published.commit !== 'unknown') return published.commit !== own.commit;
  return published.version !== own.version;
}

/** -1, 0 or 1 for two dotted version numbers; null when either is not one. */
export function compareVersions(a: string, b: string): number | null {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  if (![...pa, ...pb].every((n) => Number.isInteger(n) && n >= 0)) return null;
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

/** What the notice says about the build the site serves now: newer, older (a rollback) or another build of the same version. */
export function describeUpdate(published: PublishedVersion, own: PublishedVersion): string {
  const order = compareVersions(published.version, own.version);
  if (order === 1) return `SandBox ${published.version} is available.`;
  if (order === -1) return `The site now serves SandBox ${published.version}, an earlier version than this page's ${own.version}.`;
  if (order === 0) return `The site now serves a different build of SandBox ${published.version}.`;
  return `The site now serves SandBox ${published.version} (this page is ${own.version}).`;
}

/** What `reloadForUpdate` needs from the editor; the browser's own functions in the app, stand-ins in tests. */
export interface ReloadHost {
  /** True while a render is running. */
  exporting(): boolean;
  /** The committed project: a new object after every edit. */
  project(): unknown;
  /** Whether that project has changes not written to its file. */
  dirty(): boolean;
  /** Stores this tab's recovery copy of the project as it is at the call; false (or a rejection) when storage refused it. */
  autosave(): Promise<boolean>;
  ask(message: string): boolean;
  reload(): void;
}

/** `reloaded`; `cancelled` by the person; `not-kept`: the recovery copy could not be stored; `busy`: the project kept changing while it was being stored. */
export type ReloadOutcome = 'reloaded' | 'cancelled' | 'not-kept' | 'busy';

/** How often a copy is written again when edits arrive while it is being stored. */
const ATTEMPTS = 3;

export const RECOVERY_QUESTION = 'This project has unsaved changes.\n\nSandBox will first store a recovery copy in this browser, and reloads only once it is stored. After reloading, Welcome offers it under "Continue where you left off". Saving to a file first is still the safest.\n\nStore a recovery copy and reload?';
export const RENDER_QUESTION = 'A render is running. Reloading stops it, and its file is not kept. Reload anyway?';

/**
 * The update notice's Reload: a clean project reloads at once; unsaved work only after the person
 * agreed and the recovery copy of exactly the project on screen was stored. Edits made while it was
 * being written are written again; a refused, failed or rejected write never reloads.
 */
export async function reloadForUpdate(host: ReloadHost): Promise<ReloadOutcome> {
  let renderAgreed = false;
  if (host.exporting()) {
    if (!host.ask(RENDER_QUESTION)) return 'cancelled';
    renderAgreed = true;
  }
  if (host.dirty()) {
    if (!host.ask(RECOVERY_QUESTION)) return 'cancelled';
    let stored = false;
    for (let i = 0; i < ATTEMPTS && !stored; i++) {
      const project = host.project();
      let ok = false;
      try { ok = (await host.autosave()) === true; } catch { ok = false; }
      if (!ok) return 'not-kept';
      // Stored is what was on screen when the write began; newer edits need another write.
      stored = host.project() === project || !host.dirty();
    }
    if (!stored) return 'busy';
  }
  // A render started while the copy was being written was not part of what the person agreed to.
  if (host.exporting() && !renderAgreed && !host.ask(RENDER_QUESTION)) return 'cancelled';
  host.reload();
  return 'reloaded';
}

export function watchForUpdates(app: App, build: PublishedVersion & { deploy: string }, saveProject: () => Promise<void>): void {
  if (build.deploy === 'local') return;
  let last = 0;
  let told = '';
  let reloading = false;
  const host: ReloadHost = {
    exporting: () => app.exporting,
    project: () => app.project,
    dirty: () => app.dirty,
    autosave: () => app.autosave(),
    ask: (m) => confirm(m),
    reload: () => { app.leaving = true; location.reload(); },
  };
  // `notice`: the update notice, kept when the person cancels so they can choose again later.
  const reload = async (notice?: number) => {
    if (reloading) return;
    reloading = true;
    try {
      const outcome = await reloadForUpdate(host);
      if (outcome === 'not-kept' || outcome === 'busy') { if (notice) app.dismiss(notice); problem(outcome); }
    } finally { reloading = false; }
  };
  const problem = (why: 'not-kept' | 'busy') => {
    const id = app.notify(why === 'not-kept'
      ? 'SandBox did not reload: the recovery copy could not be stored in this browser (Settings › Storage & Recovery says why). Your unsaved work is still here.'
      : 'SandBox did not reload: the project kept changing while its recovery copy was being stored. Your unsaved work is still here.', 'error', [
      { label: 'Retry', run: () => { app.dismiss(id); void reload(); } },
      { label: 'Save Project', run: () => { app.dismiss(id); void saveProject().then(() => { if (app.dirty) problem(why); else void reload(); }); } },
      { label: 'Reload Without Saving…', run: () => {
        if (!confirm('Reload WITHOUT keeping your unsaved changes?\n\nThey are not in a file and not in a recovery copy, so they cannot be recovered afterwards.')) return;
        app.dismiss(id);
        host.reload();
      } },
      { label: 'Cancel', run: () => app.dismiss(id) },
    ]);
  };
  const check = async () => {
    if (!app.prefs.updateNotices || Date.now() - last < INTERVAL_MS) return;
    last = Date.now();
    let published: PublishedVersion | null = null;
    try {
      const r = await fetch(new URL('../version.json', document.baseURI), { cache: 'no-store' });
      if (r.ok) published = (await r.json()) as PublishedVersion;
    } catch { return; }
    if (!published || !isNewer(published, build) || told === published.commit + published.version) return;
    told = published.commit + published.version;
    const id = app.notify(`${describeUpdate(published, build)} Save your work, then reload this page to use it.`, 'info', [
      { label: 'Reload', run: () => void reload(id) },
      { label: 'Later', run: () => app.dismiss(id) },
    ]);
  };
  setTimeout(() => void check(), FIRST_MS);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') void check(); });
}
