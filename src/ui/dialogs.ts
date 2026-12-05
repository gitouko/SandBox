/** Modal dialogs: export, media relinking, project properties, transitions, time selection, shortcuts and about. */

import { APP_VERSION, type App } from '../app.ts';
import type { Asset, AudioEvent, Id, ProjectSettings, TimelineEvent, VideoEvent } from '../core/model.ts';
import { findEvent, projectEnd, sourceLimit } from '../core/model.ts';
import { expandGroups, moveEvents, partialOverlap, setFade, setOverlap, setPitch, setTransition, slipEvents, trimEvents, updateEvent } from '../core/edit.ts';
import { INTERPS, INTERP_LABELS, type Interp } from '../core/anim.ts';
import { videoFades } from '../core/timeline.ts';
import { TRANSITION_INFO, TRANSITION_KINDS, createTransition, type TransitionKind, type TransitionSpec } from '../core/transitions.ts';
import { PROJECT_RATES, TICKS_PER_SECOND, formatTimecode, frameTicks, parseTimecode, rateLabel, type Ticks } from '../core/time.ts';
import { renderRange } from '../engine/export.ts';
import { paramControl } from './params.ts';
import { probeFile, ImportError } from '../media/library.ts';
import { RenderError } from '../engine/frame.ts';
import { exportProblems, hasAudibleAudio, pickExportFile, planExport, runExport, type Container, type ExportDestination, type ExportPlan } from '../engine/export.ts';
import { checkControl, dbField, formatSeconds, h, icon, numberControl, parseNumber } from './dom.ts';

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

export function exportDialog(app: App, selectionOnly = false): void {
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
  const sel = app.timeSelection;
  const region = h('select', { 'aria-label': 'Range', title: 'Render the whole project or only the time selection (the selection is rendered in its original context: animation, transitions and pitched audio continue as in the full render)' },
    h('option', { value: 'all' }, 'Entire project'),
    h('option', { value: 'selection', disabled: !sel }, sel ? `Time selection (${formatTimecode(sel[0], p.settings.rate)} – ${formatTimecode(sel[1], p.settings.rate)})` : 'Time selection (none)'));
  region.value = selectionOnly && sel ? 'selection' : 'all';
  region.addEventListener('change', () => void describe());
  const info = h('div', { class: 'export-info' });
  const silenceBox = h('input', { type: 'checkbox' });
  const silence = h('label', { class: 'check', hidden: true }, silenceBox, h('span', {}, 'Render without sound'));
  const progress = h('progress', { max: '1', value: '0', class: 'export-progress', hidden: true });
  const status = h('div', { class: 'export-status', 'aria-live': 'polite' });
  const d = modal('Render As',
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Format'), format),
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Range'), region),
    info, silence, progress, status,
  );
  const range = (): [Ticks, Ticks] | null => (region.value === 'selection' && app.timeSelection ? app.timeSelection : null);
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
      const r = renderRange(p, range());
      info.replaceChildren(
        h('div', {}, `${p.settings.width}×${p.settings.height}, ${rateLabel(p.settings.rate)} fps, ${formatSeconds((r.end - r.start) / TICKS_PER_SECOND)} (${r.frames} frames${range() ? `, from ${formatTimecode(r.start, p.settings.rate)}` : ''})`),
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
    const chosen: ExportPlan = { ...plan, acceptSilence: silenceBox.checked, range: range() ?? undefined };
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
    region.disabled = true;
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
      region.disabled = false;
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
    // An empty or malformed size keeps the current one rather than becoming 16 px.
    const even = (v: string, current: number) => { const n = parseNumber(v); return n === null ? current : Math.max(16, Math.min(8192, Math.round(n / 2) * 2)); };
    const next: ProjectSettings = { ...s, width: even(w.value, s.width), height: even(hgt.value, s.height), rate: { ...PROJECT_RATES[Number(rate.value)] }, sampleRate: Number(sr.value) };
    app.edit('Project properties', (p) => ({ ...p, settings: next }));
    d.close();
  }, 'primary'));
}

export const SHORTCUTS: [string, string][] = [
  ['Space', 'Play / pause'], ['Left / Right', 'Previous / next frame'], ['Home / End', 'Go to start / end'],
  ['S', 'Split at cursor'], ['Delete', 'Delete selected events'], ['Ctrl+C / Ctrl+X / Ctrl+V', 'Copy / cut / paste at cursor'],
  ['Ctrl+D', 'Duplicate'], ['Ctrl+Z / Ctrl+Y', 'Undo / redo'], ['Ctrl+A', 'Select all events'], ['G / U', 'Group / ungroup'],
  ['Alt+Enter', 'Event properties'],
  ['Drag on the ruler', 'Time selection (drag its edges to resize, its bar to move; double-click the bar: whole project)'],
  ['Shift+click on the ruler', 'Extend the time selection'],
  ['Q', 'Loop playback of the time selection'],
  ['= / -', 'Audio selected: pitch up / down a semitone; otherwise zoom in / out'],
  ['Shift+= / Shift+-', 'Pitch up / down an octave (12 semitones)'],
  ['Ctrl+= / Ctrl+-', 'Pitch up / down a cent (0.01 semitone)'],
  ['Ctrl+Shift+= or -', 'Reset pitch'],
  ['Numpad + / -', 'Same as = / - (Shift: octave)'],
  ['\\', 'Fit project in timeline'], ['Ctrl+wheel', 'Zoom timeline'], ['Shift+wheel', 'Scroll timeline'],
  ['Ctrl+S / Ctrl+O', 'Save / open project'], ['Ctrl+I', 'Import media'], ['Ctrl+M', 'Render as…'], ['Esc', 'Cancel drag / close window'],
  ['Keyframes: Ins / Del', 'Add / delete keyframes (in the keyframe view)'], ['Keyframes: Page Up / Down', 'Previous / next keyframe'],
  ['Keyframes: Up / Down', 'Previous / next row'], ['Keyframes: wheel / Shift+wheel', 'Scroll rows / scroll in time'],
  ['Event FX chain: Alt+Left / Right', 'Move the focused chain item earlier / later (Pan/Crop included)'],
  ['Double-click a transition', 'Transition properties'],
];

export function shortcutsDialog(): void {
  const d = modal('Keyboard Shortcuts', h('table', { class: 'shortcuts' }, ...SHORTCUTS.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, v)))));
  d.footer.append(button('Close', () => d.close(), 'primary'));
}

export function aboutDialog(): void {
  const d = modal('About SandBox',
    h('p', {}, h('strong', {}, `SandBox ${APP_VERSION} (prototype)`)),
    h('p', {}, 'A free, open-source, browser-based video editor for YouTube Poops, YTPMVs and any other creative editing. Your media stays on your computer.'),
    h('p', {}, 'Licensed under the GNU General Public License, version 3 or later. Uses Mediabunny (MPL-2.0) for media containers and Signalsmith Stretch with Signalsmith Linear (MIT) for pitch shifting. ', h('a', { href: 'THIRD_PARTY_LICENSES.txt', target: '_blank', rel: 'noopener' }, 'Third-party licenses')),
  );
  d.footer.append(button('Close', () => d.close(), 'primary'));
}

/**
 * Event Properties: exact values for the selected events, applied as you
 * type (each change one undo step). Timing edits move, trim or slip the
 * focused event together with its group, so linked audio and video stay in
 * sync; a value the source or the timeline cannot honour is limited, and the
 * dialog says so. Opacity applies to every selected video event, gain and
 * pitch to every selected audio event, as absolute values; fields whose
 * selected events differ show "mixed" until a value is typed.
 */
export function eventPropertiesDialog(app: App): void {
  const pick = () => app.selectedEvents();
  if (!pick().length) { app.notify('Select one or more events first.', 'warn'); return; }
  const first = pick()[0];
  const focusId: Id = (app.focusEvent()?.event ?? first).id;
  const rate = () => app.project.settings.rate;
  const ft = () => frameTicks(rate());
  const timeOpts = (onTicks: (t: number, final: boolean) => void, title: string) => ({
    step: 1, digits: 0, integer: true, title,
    format: (frames: number) => formatTimecode(frames * ft(), rate()),
    parse: (t: string) => { const v = parseTimecode(t, rate()); return v === null ? null : v / ft(); },
    onInput: (frames: number, final: boolean) => { if (final) onTicks(frames * ft(), final); },
  });
  const focus = () => app.project.tracks.flatMap((t) => t.events).find((e) => e.id === focusId) ?? null;
  const limited = (what: string) => app.notify(`${what} was limited by the source media or the start of the timeline.`, 'warn');
  const position = numberControl('Position', 0, timeOpts((t) => {
    const e = focus();
    if (!e) return;
    app.edit('Event position', (p) => moveEvents(p, [e.id], t - e.start));
    if (focus()?.start !== t) limited('The position');
  }, 'Start of the event on the timeline; its group moves with it'));
  const length = numberControl('Length', 0, { ...timeOpts((t) => {
    const e = focus();
    if (!e) return;
    app.edit('Event length', (p) => trimEvents(p, [e.id], 'end', t - e.length));
    if (focus()?.length !== t) limited('The length');
  }, 'Duration on the timeline; its group changes with it'), min: 1 });
  const offset = numberControl('Source start', 0, timeOpts((t) => {
    const e = focus();
    if (!e) return;
    let applied = 0;
    app.edit('Slip event', (p) => { const r = slipEvents(p, [e.id], t - e.offset); applied = r.applied; return r.project; });
    if (applied !== t - e.offset) limited('The source start');
  }, 'Where the event starts reading its source (slip): the content moves under the event, position and length stay'));
  const setVideo = (label: string, fn: (e: VideoEvent) => VideoEvent) => app.edit(label, (p) => pick().filter((e) => e.type === 'video').reduce((acc, e) => updateEvent<VideoEvent>(acc, e.id, fn), p));
  const setAudio = (label: string, fn: (e: AudioEvent) => AudioEvent) => app.edit(label, (p) => pick().filter((e) => e.type === 'audio').reduce((acc, e) => updateEvent<AudioEvent>(acc, e.id, fn), p));
  const opacity = numberControl('Opacity', 100, { step: 1, min: 0, max: 100, digits: 1, unit: '%', onInput: (v, final) => { if (final) setVideo('Event opacity', (e) => ({ ...e, opacity: v / 100 })); } });
  const gain = dbField('Gain', 1, 16, (v, final) => { if (final) setAudio('Event gain', (e) => ({ ...e, gain: v })); }, undefined, 'Event gain');
  const pitch = numberControl('Pitch', 0, {
    step: 1, min: -24, max: 24, digits: 2, unit: 'st',
    title: 'Transposition in semitones, two decimals (cents); the duration does not change',
    onInput: (st, final) => { if (final) app.edit('Event pitch', (p) => setPitch(p, pick().filter((e) => e.type === 'audio').map((e) => e.id), Math.round(st * 100))); },
  });
  const pitchCents = h('span', { class: 'hint' });
  const info = h('div', { class: 'export-info' });
  const timingNote = h('p', { class: 'hint' });
  const videoRows = h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, 'Video'), opacity.el);
  const audioRows = h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, 'Audio'), gain.el,
    h('div', { class: 'button-row' }, pitch.el, pitchCents, h('button', { type: 'button', onclick: () => app.edit('Reset pitch', (p) => setPitch(p, pick().filter((e) => e.type === 'audio').map((e) => e.id), 0)) }, 'Reset')));
  const d = modal('Event Properties',
    info,
    h('div', { class: 'prop-section' }, h('div', { class: 'section-label' }, 'Timing'), position.el, length.el, offset.el, timingNote),
    videoRows,
    audioRows,
  );
  d.el.classList.add('properties');
  const same = <T,>(values: T[], ctrl: { set(v: number): void; setMixed(): void }, toNumber: (v: T) => number) => {
    if (!values.length) return;
    if (values.every((v) => v === values[0])) ctrl.set(toNumber(values[0]));
    else ctrl.setMixed();
  };
  const refresh = () => {
    const sel = pick();
    if (!sel.length) { d.close(); return; }
    const e = focus() ?? sel[0];
    const group = expandGroups(app.project, [e.id]);
    // Timing edits are relative moves of one event and its group; with more selected they would be ambiguous.
    const single = sel.every((x) => group.has(x.id));
    for (const c of [position, length, offset]) c.setDisabled(!single);
    position.set(e.start / ft());
    length.set(e.length / ft());
    offset.set(e.offset / ft());
    const limit = sourceLimit(app.project, e);
    timingNote.textContent = single
      ? `${group.size > 1 ? `Linked: ${group.size} events change together. ` : ''}${Number.isFinite(limit) ? `Source length ${formatTimecode(limit, rate())}.` : e.source.kind === 'media' && app.project.assets[e.source.assetId]?.loop ? 'The source loops, so the event may run past its end.' : ''}`
      : 'Timing applies to one event (and its group) at a time; select a single event to edit it.';
    const videos = sel.filter((x): x is VideoEvent => x.type === 'video');
    const audios = sel.filter((x): x is AudioEvent => x.type === 'audio');
    videoRows.hidden = !videos.length;
    audioRows.hidden = !audios.length;
    same(videos.map((x) => x.opacity), opacity, (v) => v * 100);
    same(audios.map((x) => x.gain), gain, (v) => v);
    same(audios.map((x) => x.pitch), pitch, (v) => v / 100);
    const pitches = [...new Set(audios.map((x) => x.pitch))];
    pitchCents.textContent = pitches.length === 1 ? `${pitches[0]} cents` : `${pitches.length} values`;
    const names = [...new Set(sel.map((x: TimelineEvent) => (x.source.kind === 'media' ? app.project.assets[x.source.assetId]?.name ?? '' : 'Generated text')))];
    info.textContent = `${sel.length === 1 ? '1 event' : `${sel.length} events`}: ${names.slice(0, 3).join(', ')}${names.length > 3 ? ', …' : ''}${sel.length > 1 ? ` · editing ${formatTimecode(e.start, rate())}` : ''}`;
  };
  const off = app.subscribe(refresh);
  d.onClose = () => off();
  d.footer.append(button('Close', () => d.close(), 'primary'));
  refresh();
}

/**
 * Replace Media: substitutes another file for an asset everywhere it is used,
 * keeping every event's timing, source offsets, Pan/Crop, effects, pitch,
 * gain and crossfades. Unlike relinking (the same media found again), the
 * content is meant to change. The replacement must have the streams the
 * events use; if it is shorter than the source times they read, it may loop.
 */
export async function replaceMediaDialog(app: App, asset: Asset): Promise<void> {
  const picker = (window as unknown as { showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]> }).showOpenFilePicker;
  let file: File | null = null;
  let handle: FileSystemFileHandle | null = null;
  if (picker) {
    try { [handle] = await picker({ multiple: false }); file = await handle.getFile(); } catch { return; }
  } else {
    file = await new Promise<File | null>((res) => { const i = h('input', { type: 'file' }); i.addEventListener('change', () => res(i.files?.[0] ?? null)); i.addEventListener('cancel', () => res(null)); i.click(); });
  }
  if (!file) return;
  const session = app.session;
  let probed: Awaited<ReturnType<typeof probeFile>>;
  try {
    probed = await probeFile(file);
  } catch (e) {
    app.notify(e instanceof ImportError ? e.message : `${file.name}: ${(e as Error).message}`, 'error');
    return;
  }
  const discardProbe = () => { probed.media.input?.dispose(); probed.media.image?.close(); };
  if (session !== app.session || !app.project.assets[asset.id]) { discardProbe(); return; }
  const plan = app.planReplacement(asset.id, probed.asset);
  const found = probed.asset;
  const describe = (a: Asset) => [
    a.video ? `${a.kind === 'image' ? 'image' : 'video'} ${a.video.width}×${a.video.height}` : 'no picture',
    a.audio ? `audio ${(a.audio.sampleRate / 1000).toFixed(1)} kHz` : 'no sound',
    a.kind === 'image' ? '' : formatSeconds(a.duration / TICKS_PER_SECOND),
  ].filter(Boolean).join(' · ');
  const loopBox = checkControl(`Loop ${found.name}`, false, () => update(), 'Repeat the file: events keep their source times, the media is read at those times wrapped into the file. Animation keeps running; it does not restart at each repeat.');
  const replaceBtn = button('Replace', () => go(), 'primary');
  const notes = h('div', { class: 'replace-notes' }, ...plan.notes.map((n: string) => h('p', { class: 'note' }, n)));
  const d = modal('Replace Media',
    h('div', { class: 'export-info' },
      h('div', {}, h('strong', {}, asset.name), ` — ${describe(asset)}`),
      h('div', {}, '→ ', h('strong', {}, found.name), ` — ${describe(found)}`),
      h('div', { class: 'hint' }, `${plan.events} event${plan.events === 1 ? '' : 's'} use this media. Their timing, source offsets, Pan/Crop, effects, pitch, gain and crossfades stay as they are.`),
    ),
    ...plan.errors.map((e: string) => h('p', { class: 'note error' }, e)),
    notes,
    ...(plan.tooShort ? [h('p', { class: 'note' }, plan.tooShort), loopBox.el] : []),
  );
  d.onClose = () => { if (!done) discardProbe(); };
  let done = false;
  const update = () => {
    const loopChecked = (loopBox.el.querySelector('input') as HTMLInputElement).checked;
    replaceBtn.disabled = plan.errors.length > 0 || (!!plan.tooShort && !loopChecked);
  };
  const go = () => {
    const loop = !!plan.tooShort && (loopBox.el.querySelector('input') as HTMLInputElement).checked;
    if (session !== app.session) { d.close(); return; }
    done = app.replaceMedia(asset.id, probed, handle, loop);
    d.close();
  };
  d.footer.append(button('Cancel', () => d.close()), replaceBtn);
  update();
}

/**
 * Properties of one transition: an event's fade-in (`in`: its crossfades and
 * entrance fade) or its exit fade (`out`). Type, curve, parameters and
 * duration; each change is one undo step and shows in the preview at once.
 */
export function transitionDialog(app: App, id: Id, edge: 'in' | 'out'): void {
  const ev = () => { const r = findEvent(app.project, id); return r?.event.type === 'video' ? { e: r.event, track: r.track } : null; };
  const spec = (): TransitionSpec => { const r = ev(); return (edge === 'in' ? r?.e.transition : r?.e.transitionOut) ?? createTransition('dissolve'); };
  const set = (label: string, next: TransitionSpec) => app.edit(label, (p) => setTransition(p, id, edge, next));
  const rate = () => app.project.settings.rate;
  const ft = () => frameTicks(rate());
  const kind = h('select', { 'aria-label': 'Transition' }, ...TRANSITION_KINDS.map((k) => h('option', { value: k }, TRANSITION_INFO[k].name)));
  kind.addEventListener('change', () => { const s0 = spec(); set(`${TRANSITION_INFO[kind.value as TransitionKind].name} transition`, createTransition(kind.value as TransitionKind, undefined, s0.interp)); build(); });
  const curve = h('select', { 'aria-label': 'Progress curve', title: 'How the transition progresses over its duration' }, ...INTERPS.map((i) => h('option', { value: i }, INTERP_LABELS[i])));
  curve.addEventListener('change', () => set('Transition curve', { ...spec(), interp: curve.value as Interp }));
  const params = h('div', { class: 'prop-section' });
  const note = h('p', { class: 'hint' });
  /** The partner of a crossfade: the earlier event the fade-in comes from with the longest overlap. */
  const partner = () => {
    const r = ev();
    if (!r || edge !== 'in') return null;
    let best: { id: Id; len: Ticks } | null = null;
    for (const a of r.track.events) {
      const len = partialOverlap(a, r.e);
      if (len && r.e.crossfadeFrom?.includes(a.id) && (!best || len > best.len)) best = { id: a.id, len };
    }
    return best;
  };
  const duration = numberControl('Duration', 0, {
    step: 1, digits: 0, integer: true, min: 1,
    format: (frames) => formatTimecode(frames * ft(), rate()),
    parse: (t) => { const v = parseTimecode(t, rate()); return v === null ? null : v / ft(); },
    title: 'Length of the transition (timecode or seconds). A crossfade changes the overlap of its two events, centered on it, as far as their media allows',
    onInput: (frames, final) => {
      if (!final) return;
      const len = frames * ft();
      const pr = partner();
      const r = ev();
      if (!r) return;
      if (pr) {
        let made = 0;
        let why: string | null = null;
        app.edit('Transition duration', (p) => { const x = setOverlap(p, pr.id, id, len); made = x.length; why = x.note; return x.project; });
        if (made !== len && why) app.notify(why, 'warn');
      } else {
        app.edit('Fade duration', (p) => setFade(p, id, edge, len));
      }
      refresh();
    },
  });
  const controls: ((v: TransitionSpec) => void)[] = [];
  const build = () => {
    const s0 = spec();
    const info = TRANSITION_INFO[s0.kind];
    controls.length = 0;
    params.replaceChildren(h('div', { class: 'section-label' }, info.name), ...(info.params.length ? info.params.map((d) => {
      const c = paramControl(d, (v, final) => { if (final) set(`${info.name} ${d.label.toLowerCase()}`, { ...spec(), params: { ...spec().params, [d.id]: v } }); }, () => {}, info.defaults[d.id]);
      controls.push((sp) => c.update(sp.params[d.id]));
      return c.el;
    }) : [h('p', { class: 'hint' }, 'No settings: the pictures blend by the progress curve.')]));
    refresh();
  };
  const refresh = () => {
    const r = ev();
    if (!r) { d.close(); return; }
    const s0 = spec();
    kind.value = s0.kind;
    curve.value = s0.interp;
    for (const c of controls) c(s0);
    const f = videoFades(r.track, r.e);
    const len = edge === 'in' ? f.fadeIn : f.fadeOut;
    duration.set(len / ft());
    const pr = partner();
    note.textContent = edge === 'out'
      ? 'Exit fade: the event goes to what is below it on the track (transparency on the top track shows the tracks below).'
      : pr ? `Crossfade from the earlier event over their overlap${(r.e.fadeIn ?? 0) > pr.len ? ' (an entrance fade is longer and sets the duration)' : ''}. The incoming event is the one shown on the right of the overlap.`
        : 'Entrance fade: the event comes in over what is below it on the track.';
  };
  const d = modal(edge === 'in' ? 'Transition (fade in)' : 'Transition (fade out)',
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Transition'), kind),
    h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Curve'), curve),
    duration.el,
    params,
    note,
  );
  d.el.classList.add('properties');
  const remove = button(edge === 'in' && partner() ? 'Reset to Dissolve' : 'Remove fade', () => {
    if (edge === 'in' && partner()) set('Dissolve transition', createTransition('dissolve'));
    else app.edit(edge === 'in' ? 'Remove fade in' : 'Remove fade out', (p) => setTransition(setFade(p, id, edge, 0), id, edge, null));
    d.close();
  });
  d.footer.append(remove, button('Close', () => d.close(), 'primary'));
  const unsubscribe = app.subscribe(() => { if (!app.history.inTransaction) refresh(); });
  d.onClose = () => unsubscribe();
  build();
}

/** Precise start, end and length of the time selection, and loop playback. */
export function timeSelectionDialog(app: App): void {
  const rate = () => app.project.settings.rate;
  const ft = () => frameTicks(rate());
  const current = (): [Ticks, Ticks] => app.timeSelection ?? [app.time, app.time + ft() * Math.round(rate().num / rate().den)];
  const timeOpts = (title: string, onTicks: (t: Ticks) => void) => ({
    step: 1, digits: 0, integer: true, min: 0, title,
    format: (frames: number) => formatTimecode(frames * ft(), rate()),
    parse: (t: string) => { const v = parseTimecode(t, rate()); return v === null ? null : v / ft(); },
    onInput: (frames: number, final: boolean) => { if (final) onTicks(frames * ft()); },
  });
  const start = numberControl('Start', 0, timeOpts('First frame of the selection', (t) => { const [, b] = current(); app.setTimeSelection([t, Math.max(b, t + ft())]); refresh(); }));
  const end = numberControl('End', 0, timeOpts('End of the selection (the first frame after it)', (t) => { const [a] = current(); app.setTimeSelection([Math.min(a, t - ft()), t]); refresh(); }));
  const length = numberControl('Length', 0, { ...timeOpts('Duration of the selection', (t) => { const [a] = current(); app.setTimeSelection([a, a + Math.max(ft(), t)]); refresh(); }), min: 1 });
  const loop = checkControl('Loop playback', app.loopPlayback, (v) => app.setLoopPlayback(v), 'Playback repeats the selection (Q)');
  const info = h('p', { class: 'hint' });
  const refresh = () => {
    const [a, b] = current();
    start.set(a / ft());
    end.set(b / ft());
    length.set((b - a) / ft());
    loop.set(app.loopPlayback);
    info.textContent = app.timeSelection ? `${(b - a) / ft()} frames. Rendering the selection evaluates the project in place: what renders is exactly that part of the full render.` : 'No selection yet: typing a value creates one.';
  };
  const d = modal('Time Selection', start.el, end.el, length.el, loop.el, info);
  d.el.classList.add('properties');
  d.footer.append(
    button('Whole Project', () => { app.setTimeSelection([0, projectEnd(app.project)]); refresh(); }),
    button('Clear', () => { app.setTimeSelection(null); refresh(); }),
    button('Close', () => d.close(), 'primary'),
  );
  refresh();
}

