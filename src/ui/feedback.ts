/**
 * Report a Bug or Send Feedback (0.3.0): where to report (the repository's Issues), what helps, and
 * optional diagnostics the person reads, edits and copies themselves. Nothing is sent by SandBox:
 * the browser opens GitHub only when the person follows the link, and the diagnostics never contain
 * media, project contents, file or media names, paths or anything typed into the project.
 */

import { APP_VERSION, type App } from '../app.ts';
import { build } from 'virtual:sandbox-help';
import { probe, required } from '../capabilities.ts';
import { storageStatus } from '../persist/store.ts';
import { FORMAT_VERSION } from '../core/projectFile.ts';
import { h } from './dom.ts';
import { modal } from './dialogs.ts';
import { saveTextFile } from './files.ts';
import { redact } from './redact.ts';

export const ISSUES_URL = 'https://github.com/gitouko/SandBox/issues/new/choose';

function gpu(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'none';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return String(ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  } catch { return 'unknown'; }
}

/** The diagnostics text, built from what this page knows; the person sees all of it before copying. */
export async function diagnostics(app: App): Promise<string> {
  const p = app.project;
  const names = [...app.fileNames, ...[...app.fileNames].map((n) => n.replace(/\.[^.]+$/, '')), app.fileName, app.fileName.replace(/\.sbx$/i, ''), ...Object.values(p.assets).flatMap((a) => [a.name, a.original ?? '', a.origin ?? '', ...(a.origin?.split(/[\\/]/) ?? [])]), ...p.tracks.map((t) => t.name ?? '')];
  const events = p.tracks.reduce((n, t) => n + t.events.length, 0);
  const ua = navigator as Navigator & { userAgentData?: { brands?: { brand: string; version: string }[]; platform?: string; mobile?: boolean } };
  const lines = [
    `SandBox ${APP_VERSION} (${build.commit.slice(0, 12)}, ${build.deploy})`,
    `Date: ${new Date().toISOString()}`,
    `Browser: ${ua.userAgentData?.brands?.map((b) => `${b.brand} ${b.version}`).join(', ') ?? ''} ${ua.userAgentData?.platform ?? ''}${ua.userAgentData?.mobile ? ' (mobile)' : ''}`.trim(),
    `User agent: ${navigator.userAgent}`,
    `Screen: ${screen.width}×${screen.height} at ${devicePixelRatio}x, window ${innerWidth}×${innerHeight}, touch points ${navigator.maxTouchPoints}`,
    `GPU: ${gpu()}`,
    `Needs: ${required().map((r) => `${r.id} ${r.ok ? 'yes' : 'NO'}`).join(', ')}`,
    `Formats: ${(await probe()).map((x) => `${x.label}: ${x.support}`).join('; ')}`,
    `Storage: ${storageStatus.unavailable ? `unavailable (${storageStatus.unavailable})` : 'available'}${storageStatus.lastFailure ? `; last failure ${storageStatus.lastFailure.what}: ${storageStatus.lastFailure.message}` : ''}`,
    `Project: format ${app.openedVersion} (this version writes ${FORMAT_VERSION}), ${p.settings.width}×${p.settings.height}, ${p.settings.rate.num}/${p.settings.rate.den} fps, ${p.tracks.length} tracks, ${events} events, ${Object.keys(p.assets).length} media entries${p.native ? ', imported from VEGAS' : ''}; ${app.missingAssets().length} not connected`,
    'Recent errors:',
    ...(app.errorLog.length ? app.errorLog.map((e) => `  ${new Date(e.at).toLocaleTimeString()} ${e.text}`) : ['  none']),
  ];
  return redact(lines.join('\n'), names);
}

export function feedbackDialog(app: App): void {
  const text = h('textarea', { class: 'diagnostics', rows: '12', spellcheck: 'false', 'aria-label': 'Diagnostics (you can edit them before copying)' });
  text.value = 'Collecting…';
  void diagnostics(app).then((d) => { text.value = d; });
  const copy = h('button', { type: 'button', onclick: async () => {
    try { await navigator.clipboard.writeText(text.value); app.notify('Diagnostics copied: paste them into your report.'); } catch { text.select(); app.notify('Select the text and copy it (the browser did not allow copying here).', 'warn'); }
  } }, 'Copy diagnostics');
  const save = h('button', { type: 'button', onclick: () => void saveTextFile('SandBox diagnostics.txt', text.value, 'Text file', '.txt', 'text/plain').catch((e: Error) => app.notify(e.message, 'error')) }, 'Save to a file…');
  const d = modal('Report a Bug or Send Feedback',
    h('p', {}, 'Reports and ideas go to SandBox\'s public issue tracker on GitHub (a free GitHub account is needed to post there). SandBox itself sends nothing.'),
    h('ol', { class: 'feedback-steps' },
      h('li', {}, 'What you did, step by step, and what you expected.'),
      h('li', {}, 'What happened instead (a screenshot helps).'),
      h('li', {}, 'Whether it happens again, and with which project or media (describe them; attach files only if you are happy for them to be public).')),
    h('p', { class: 'hint' }, 'Optional diagnostics: your browser, device, what it can decode and encode, and recent error messages. Names of files, media and tracks are replaced. Read them, change anything you like, then copy them into your report.'),
    text,
    h('div', { class: 'button-row' }, copy, save));
  d.el.classList.add('feedback-dialog');
  d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Close'), h('a', { class: 'button primary', href: ISSUES_URL, target: '_blank', rel: 'noopener' }, 'Open the issue tracker'));
}
