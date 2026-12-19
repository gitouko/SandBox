/**
 * The Welcome window (0.3.0): one place to open a VEGAS or SandBox project, pick a recent one,
 * start a new one, recover autosaved work, and reach Settings and Help. Every button runs the same
 * command as the menus (pickers open from the click itself, as browsers require), and the window
 * stays open until something was actually opened, so cancelling a picker changes nothing.
 */

import { APP_VERSION, type App } from '../app.ts';
import { store, type RecoveryEntry } from '../persist/store.ts';
import { limitations, probe } from '../capabilities.ts';
import { checkControl, h } from './dom.ts';
import { modal } from './dialogs.ts';
import { brandUrl } from './brand.ts';

export interface WelcomeHost {
  /** Resolve true when a project was opened (false: cancelled, refused or failed; the current project is unchanged). */
  openProject(native: boolean): Promise<boolean>;
  openRecent(index: number): Promise<boolean>;
  recentNames(): { name: string; at: number }[];
  newProject(): boolean;
  restore(entry: RecoveryEntry): Promise<void>;
  settings(): void;
  help(): void;
  /** Resolves when the recovery list is final (records with nothing to recover removed). */
  ready(): Promise<unknown>;
}

let openNow: { close: () => void } | null = null;

export function openWelcome(app: App, host: WelcomeHost): void {
  openNow?.close();
  const done = (opened: boolean) => { if (opened) d.close(); };
  const action = (label: string, hint: string, run: () => void, primary = false) => h('button', { type: 'button', class: `welcome-action${primary ? ' primary' : ''}`, onclick: run }, h('span', { class: 'welcome-action-label' }, label), h('span', { class: 'welcome-action-hint' }, hint));

  const recover = h('section', { class: 'welcome-recover', 'aria-label': 'Recover' });
  const recent = h('section', { class: 'welcome-recent', 'aria-label': 'Recent projects' });
  const notes = h('div', { class: 'welcome-notes' });

  const drawRecent = () => {
    const list = host.recentNames().slice(0, 8);
    recent.replaceChildren(h('h3', {}, 'Recent projects'), list.length
      ? h('ul', { class: 'welcome-list' }, ...list.map((r, i) => h('li', {}, h('button', { type: 'button', class: 'link-btn', title: `Last opened or saved ${new Date(r.at).toLocaleString()}`, onclick: () => void host.openRecent(i).then(done) }, r.name))))
      : h('p', { class: 'hint' }, 'Projects you open or save appear here (in browsers that can reopen files).'));
  };

  const drawRecovery = async () => {
    let entries: RecoveryEntry[] = [];
    await host.ready();
    try { entries = await store.listRecovery(); } catch { entries = []; }
    const offered = entries.filter((r) => !r.live).slice(0, 5);
    const others = entries.filter((r) => r.live).length;
    if (!offered.length && !others) { recover.hidden = true; return; }
    recover.hidden = false;
    recover.replaceChildren(h('h3', {}, 'Continue where you left off'),
      ...(offered.length ? [h('ul', { class: 'welcome-list' }, ...offered.map((r) => h('li', { class: 'welcome-recovery-item' },
        h('span', { class: 'config-name' }, r.name),
        h('span', { class: 'hint' }, `${new Date(r.savedAt).toLocaleString()}${r.unsaved !== false ? ' · unsaved changes' : ' · saved to its file'}`),
        h('button', { type: 'button', class: 'primary', onclick: () => { d.close(); void host.restore(r); } }, 'Restore'),
        h('button', { type: 'button', onclick: async () => {
          if (r.unsaved !== false && !confirm(`Discard the autosave of "${r.name}"? Its unsaved changes cannot be recovered afterwards.`)) return;
          await store.deleteRecovery(r.key).catch(() => {});
          void drawRecovery();
        } }, 'Discard'))))] : []),
      ...(others ? [h('p', { class: 'hint' }, `${others} project${others === 1 ? ' is' : 's are'} open in another SandBox tab; ${others === 1 ? 'its' : 'their'} autosave${others === 1 ? '' : 's'} stay${others === 1 ? 's' : ''} with ${others === 1 ? 'it' : 'them'}.`)] : []));
  };

  const drawNotes = async () => {
    const items: string[] = [];
    if (app.storageProblem) items.push(app.storageProblem);
    items.push(...limitations(await probe()));
    notes.replaceChildren(...(items.length ? [h('h3', {}, 'In this browser'), h('ul', { class: 'welcome-list hint' }, ...items.map((t) => h('li', {}, t))),
      h('button', { type: 'button', class: 'link-btn', onclick: () => { d.close(); host.settings(); } }, 'Details in Settings › Preview & Performance')] : []));
  };

  const show = checkControl('Show this window when SandBox starts', app.prefs.showWelcome, (v) => app.setPref('showWelcome', v));
  const d = modal('Welcome to SandBox',
    h('div', { class: 'welcome' },
      h('div', { class: 'welcome-brand' },
        h('img', { src: brandUrl('title-v2-360.webp'), alt: 'SandBox', width: '220', height: '189', decoding: 'async' }),
        h('p', { class: 'welcome-version' }, `Version ${APP_VERSION} · public alpha`),
        h('p', { class: 'hint' }, 'Your media and projects stay on this device.')),
      h('div', { class: 'welcome-main' },
        recover,
        h('section', { class: 'welcome-start', 'aria-label': 'Start' },
          h('h3', {}, 'Start'),
          action('Open VEGAS Project (.veg)…', 'Import a VEGAS Pro project; the .veg is only read', () => void host.openProject(true).then(done)),
          action('Open SandBox Project (.sbx)…', 'A project saved by SandBox', () => void host.openProject(false).then(done)),
          action('New Project', 'An empty project with your new-project defaults', () => done(host.newProject()), true)),
        recent,
        notes)),
  );
  d.el.classList.add('welcome-window');
  d.footer.append(
    show.el,
    h('span', { class: 'spacer' }),
    h('button', { type: 'button', onclick: () => { d.close(); host.settings(); } }, 'Settings & Configurations'),
    h('button', { type: 'button', onclick: () => { d.close(); host.help(); } }, 'Help & Introduction'),
    h('button', { type: 'button', onclick: () => d.close() }, 'Close'),
  );
  openNow = d;
  const prev = d.onClose;
  d.onClose = () => { prev?.(); if (openNow === d) openNow = null; };
  drawRecent();
  void drawRecovery();
  void drawNotes();
}
