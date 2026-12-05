/** Modal dialogs: export, media relinking, project properties, shortcuts and about. */

import { APP_VERSION, type App } from '../app.ts';
import type { Asset, ProjectSettings } from '../core/model.ts';
import { projectEnd } from '../core/model.ts';
import { PROJECT_RATES, TICKS_PER_SECOND, rateLabel } from '../core/time.ts';
import { RenderError } from '../engine/frame.ts';
import { exportProblems, hasAudibleAudio, pickExportFile, planExport, runExport, type Container, type ExportDestination, type ExportPlan } from '../engine/export.ts';
import { formatSeconds, h, icon } from './dom.ts';

export function modal(title: string, ...content: (Node | string)[]): { el: HTMLElement; close: () => void; body: HTMLElement; footer: HTMLElement; onClose: (() => void) | null } {
  const body = h('div', { class: 'dialog-body' }, ...content);
  const footer = h('footer', { class: 'dialog-footer' });
  const box = h('section', { class: 'dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
    h('header', { class: 'window-title' }, h('span', {}, title)), body, footer);
  const backdrop = h('div', { class: 'backdrop' }, box);
  const previous = document.activeElement as HTMLElement | null;
  const result = { el: box, close: () => {}, body, footer, onClose: null as (() => void) | null };
  result.close = () => { backdrop.remove(); previous?.focus?.(); result.onClose?.(); };
  backdrop.addEventListener('keydown', (e) => {
    e.stopPropagation();
    if (e.key === 'Escape' && !box.dataset.busy) result.close();
  });
  document.body.append(backdrop);
  setTimeout(() => (box.querySelector('button.primary, input, select, button') as HTMLElement | null)?.focus(), 0);
  return result;
}

const button = (label: string, run: () => void, cls = ''): HTMLButtonElement => h('button', { type: 'button', class: cls, onclick: run }, label);

export function exportDialog(app: App): void {
  if (app.exporting) return;
  const p = app.project;
  const end = projectEnd(p);
  if (end <= 0) { app.notify('The timeline is empty; add media before rendering.', 'warn'); return; }
  const problems = exportProblems(p, app.library);
  if (problems.length) {
    app.notify(`The render would not match the timeline: ${problems.join('; ')}. ${problems.some((x) => x.endsWith('offline')) ? 'Locate the missing media first.' : ''}`.trim(), 'error');
    return;
  }
  app.player.pause();
  app.exporting = true;
  const format = h('select', { 'aria-label': 'Format' }, h('option', { value: 'mp4' }, 'MP4 (H.264 video, AAC audio)'), h('option', { value: 'webm' }, 'WebM (VP9 video, Opus audio)'));
  const info = h('div', { class: 'export-info' });
  const silenceBox = h('input', { type: 'checkbox' });
  const silence = h('label', { class: 'check', hidden: true }, silenceBox, h('span', {}, 'Render without sound'));
  const progress = h('progress', { max: '1', value: '0', class: 'export-progress', hidden: true });
  const status = h('div', { class: 'export-status', 'aria-live': 'polite' });
  const d = modal('Render As',
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Format'), format),
    info, silence, progress, status,
  );
  d.onClose = () => { app.exporting = false; };
  const audible = hasAudibleAudio(p);
  let plan: ExportPlan | null = null;
  let running = false;
  const updateStart = () => { start.disabled = running || !plan || (!plan.audioCodec && audible && !silenceBox.checked); };
  silenceBox.addEventListener('change', updateStart);
  const describe = async () => {
    plan = null;
    updateStart();
    info.textContent = 'Checking encoder support…';
    const container = format.value as Container;
    try {
      const next = await planExport(p, container);
      if (format.value !== container) return;
      plan = next;
      info.replaceChildren(
        h('div', {}, `${p.settings.width}×${p.settings.height}, ${rateLabel(p.settings.rate)} fps, ${formatSeconds(end / TICKS_PER_SECOND)}`),
        h('div', {}, `Video ${next.videoCodec.toUpperCase()} ${(next.videoBitrate / 1e6).toFixed(1)} Mb/s · Audio ${next.audioCodec ? `${next.audioCodec.toUpperCase()} ${next.audioBitrate / 1000} kb/s` : 'none'}`),
        ...next.notes.map((n) => h('div', { class: 'note' }, n)),
      );
      silence.hidden = !!next.audioCodec || !audible;
    } catch (e) {
      info.replaceChildren(h('div', { class: 'note error' }, (e as Error).message));
    }
    updateStart();
  };
  format.addEventListener('change', () => void describe());
  let controller: AbortController | null = null;
  const cancel = button('Cancel', () => { if (controller) controller.abort(); else if (!running) d.close(); });
  const start = button('Render', () => void go(), 'primary');
  d.footer.append(cancel, start);
  const go = async () => {
    // Set before the first await, so a second click cannot start another render.
    if (running || !plan) return;
    running = true;
    d.el.dataset.busy = '1';
    updateStart();
    const container = format.value as Container;
    const chosen: ExportPlan = { ...plan, acceptSilence: silenceBox.checked };
    const base = app.fileName.replace(/\.sbx$/i, '') || 'SandBox';
    let dest: ExportDestination | null = null;
    try {
      dest = await pickExportFile(container, `${base}.${container}`);
    } catch (e) {
      running = false;
      delete d.el.dataset.busy;
      updateStart();
      if ((e as DOMException).name !== 'AbortError') status.replaceChildren(h('span', { class: 'note error' }, `Could not open the file: ${(e as Error).message}`));
      return;
    }
    const outName = dest?.handle.name ?? `${base}.${container}`;
    controller = new AbortController();
    format.disabled = true;
    silenceBox.disabled = true;
    progress.hidden = false;
    status.textContent = '';
    const t0 = performance.now();
    try {
      const blob = await runExport(p, app.library, chosen, dest?.writable ?? null, (pr) => {
        progress.value = pr.frame / pr.frames;
        const rate = pr.frame / (pr.elapsedMs / 1000);
        const left = (pr.frames - pr.frame) / rate;
        status.textContent = `Frame ${pr.frame} of ${pr.frames} · ${rate.toFixed(1)} fps · about ${formatSeconds(left)} left`;
      }, controller.signal);
      const seconds = (performance.now() - t0) / 1000;
      if (blob) {
        const url = URL.createObjectURL(blob);
        const a = h('a', { href: url, download: outName });
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
      app.notify(`Rendered ${outName} in ${formatSeconds(seconds)}.`);
      d.close();
    } catch (e) {
      const untouched = !dest ? '' : dest.previousSize > 0 ? ` ${outName} was not changed.` : ` Nothing was written; ${outName} was left empty and can be deleted.`;
      if ((e as DOMException).name === 'AbortError') status.textContent = `Render canceled.${untouched}`;
      else status.replaceChildren(h('span', { class: 'note error' }, `${e instanceof RenderError ? e.message : `Render failed: ${(e as Error).message}`}${untouched}`));
      delete d.el.dataset.busy;
      format.disabled = false;
      silenceBox.disabled = false;
      progress.hidden = true;
    } finally {
      controller = null;
      running = false;
      updateStart();
    }
  };
  void describe();
}

export function relinkDialog(app: App, only?: Asset): void {
  const list = h('div', { class: 'relink-list' });
  const d = modal('Locate Missing Media', h('p', {}, 'SandBox references your media files where they are; it never copies or uploads them. Point it to each file again, or to a folder that contains them.'), list);
  const render = () => {
    const missing = only ? [only].filter((a) => !app.library.has(a.id)) : app.missingAssets();
    if (!missing.length) { d.close(); app.notify('All media is connected.'); return; }
    list.replaceChildren(...missing.map((a) => h('div', { class: 'relink-item' },
      icon(a.kind === 'audio' ? 'wave' : 'film', 18),
      h('span', { class: 'media-name' }, a.name),
      h('span', { class: 'hint' }, `${(a.size / 1024 / 1024).toFixed(1)} MB`),
      button('Locate…', () => void pickOne(a)),
    )));
  };
  const pickOne = async (a: Asset) => {
    const picker = (window as unknown as { showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]> }).showOpenFilePicker;
    let file: File | null = null;
    let handle: FileSystemFileHandle | null = null;
    if (picker) {
      try { [handle] = await picker({ multiple: false }); file = await handle.getFile(); } catch { return; }
    } else {
      file = await new Promise<File | null>((res) => { const i = h('input', { type: 'file' }); i.addEventListener('change', () => res(i.files?.[0] ?? null)); i.click(); });
    }
    if (file) { await app.relink(a, file, handle); render(); }
  };
  const folder = async () => {
    const picker = (window as unknown as { showDirectoryPicker?: (o?: object) => Promise<FileSystemDirectoryHandle> }).showDirectoryPicker;
    if (!picker) return;
    let dir: FileSystemDirectoryHandle;
    try { dir = await picker({ mode: 'read' }); } catch { return; }
    const missing = app.missingAssets();
    let found = 0;
    const walk = async (d2: FileSystemDirectoryHandle, depth: number): Promise<void> => {
      for await (const entry of (d2 as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
        if (entry.kind === 'directory' && depth < 3) await walk(entry as FileSystemDirectoryHandle, depth + 1);
        else if (entry.kind === 'file') {
          const asset = missing.find((a) => a.name === entry.name && !app.library.has(a.id));
          if (!asset) continue;
          const fh = entry as FileSystemFileHandle;
          const file = await fh.getFile();
          if (file.size === asset.size && (await app.relink(asset, file, fh, true))) found++;
        }
      }
    };
    await walk(dir, 0);
    app.notify(found ? `Reconnected ${found} file${found === 1 ? '' : 's'}.` : 'No matching files were found in that folder.', found ? 'info' : 'warn');
    render();
  };
  d.footer.append(
    ...('showDirectoryPicker' in window ? [button('Search a Folder…', () => void folder())] : []),
    button('Close', () => d.close(), 'primary'),
  );
  render();
}

export function settingsDialog(app: App): void {
  const s = app.project.settings;
  const w = h('input', { type: 'number', min: '16', max: '8192', step: '2', value: String(s.width), 'aria-label': 'Width' });
  const hgt = h('input', { type: 'number', min: '16', max: '8192', step: '2', value: String(s.height), 'aria-label': 'Height' });
  const rate = h('select', { 'aria-label': 'Frame rate' }, ...PROJECT_RATES.map((r, i) => h('option', { value: String(i), selected: r.num === s.rate.num && r.den === s.rate.den }, `${rateLabel(r)} fps`)));
  const sr = h('select', { 'aria-label': 'Sample rate' }, ...[44100, 48000].map((v) => h('option', { value: String(v), selected: v === s.sampleRate }, `${v / 1000} kHz`)));
  const presets = h('select', { 'aria-label': 'Size preset' }, h('option', { value: '' }, 'Custom'),
    ...[[3840, 2160], [2560, 1440], [1920, 1080], [1280, 720], [1080, 1920], [1080, 1080], [854, 480], [640, 480]].map(([a, b]) => h('option', { value: `${a}x${b}`, selected: a === s.width && b === s.height }, `${a}×${b}`)));
  presets.addEventListener('change', () => { if (presets.value) { const [a, b] = presets.value.split('x'); w.value = a; hgt.value = b; } });
  const d = modal('Project Properties',
    h('div', { class: 'panel-grid' },
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Preset'), presets),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Frame rate'), rate),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Width'), w),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Height'), hgt),
      h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Audio'), sr),
    ),
    h('p', { class: 'hint' }, 'Changing the size keeps each event\'s Pan/Crop box in source pixels; pictures may need refitting.'),
  );
  d.footer.append(button('Cancel', () => d.close()), button('OK', () => {
    const even = (v: string) => Math.max(16, Math.min(8192, Math.round(Number(v) / 2) * 2 || 16));
    const next: ProjectSettings = { ...s, width: even(w.value), height: even(hgt.value), rate: { ...PROJECT_RATES[Number(rate.value)] }, sampleRate: Number(sr.value) };
    app.edit('Project properties', (p) => ({ ...p, settings: next }));
    d.close();
  }, 'primary'));
}

export const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'], ['Left / Right', 'Previous / next frame'], ['Home / End', 'Go to start / end'],
  ['S', 'Split at cursor'], ['Delete', 'Delete selected events'], ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / cut / paste at cursor'],
  ['Ctrl+D', 'Duplicate'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['Ctrl+A', 'Select all events'], ['G / U', 'Group / ungroup'],
  ['+ / -', 'Zoom in / out'], ['\\', 'Fit project in timeline'], ['Ctrl+wheel', 'Zoom timeline'], ['Shift+wheel', 'Scroll timeline'],
  ['Ctrl+S / Ctrl+O', 'Save / open project'], ['Ctrl+I', 'Import media'], ['Ctrl+M', 'Render as…'], ['Esc', 'Cancel drag / close window'],
];

export function shortcutsDialog(): void {
  const d = modal('Keyboard Shortcuts', h('table', { class: 'shortcuts' }, ...SHORTCUTS.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, v)))));
  d.footer.append(button('Close', () => d.close(), 'primary'));
}

export function aboutDialog(): void {
  const d = modal('About SandBox',
    h('p', {}, h('strong', {}, `SandBox ${APP_VERSION} (prototype)`)),
    h('p', {}, 'A free, open-source, browser-based video editor for YouTube Poops, YTPMVs and any other creative editing. Your media stays on your computer.'),
    h('p', {}, 'Licensed under the GNU General Public License, version 3 or later. Uses Mediabunny (MPL-2.0) for media containers.'),
  );
  d.footer.append(button('Close', () => d.close(), 'primary'));
}
