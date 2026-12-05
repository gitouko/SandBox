/** The editing workspace: menus, toolbar, panels, splitters, notices and shortcuts. */

import type { App } from '../app.ts';
import { addTrack } from '../core/edit.ts';
import { projectEnd } from '../core/model.ts';
import { ProjectFileError } from '../core/projectFile.ts';
import { store } from '../persist/store.ts';
import { aboutDialog, eventPropertiesDialog, exportDialog, relinkDialog, replaceMediaDialog, settingsDialog, shortcutsDialog, timeSelectionDialog, transitionDialog } from './dialogs.ts';
import { h, icon, iconButton } from './dom.ts';
import { EventWindow } from './eventWindow.ts';
import { closeMenu, showMenu, type MenuItem } from './menu.ts';
import { Organizer } from './organizer.ts';
import { MediaPanel, pickMediaFiles } from './panels.ts';
import { FORMAT_VERSION } from '../core/projectFile.ts';
import { GENERATOR_INFO, GENERATOR_KINDS } from '../core/generators.ts';
import type { ComponentType } from '../core/components.ts';
import { PreviewView } from './preview.ts';
import { TimelineView } from './timeline.ts';

export class Workspace {
  readonly el: HTMLElement;
  private timeline: TimelineView;
  private preview: PreviewView;
  private media: MediaPanel;
  private organizers: Record<ComponentType, Organizer>;
  private eventWindow: EventWindow;
  private notices: HTMLElement;
  private titleEl: HTMLElement;
  private toggles: { snap: HTMLButtonElement; xfade: HTMLButtonElement; undo: HTMLButtonElement; redo: HTMLButtonElement };
  private tabs: Record<'media' | ComponentType, HTMLButtonElement>;
  private readonly app: App;

  constructor(app: App) {
    this.app = app;
    this.timeline = new TimelineView(app);
    this.preview = new PreviewView(app);
    this.media = new MediaPanel(app);
    this.organizers = {
      'video-fx': new Organizer(app, 'video-fx'),
      'audio-fx': new Organizer(app, 'audio-fx'),
      transition: new Organizer(app, 'transition'),
      generator: new Organizer(app, 'generator'),
    };
    this.eventWindow = new EventWindow(app);
    // Opening keeps a selection that includes the event (effects may have just been added to all of it).
    const openEvent = (id: string, tab?: string) => { if (!app.selection.has(id)) app.select([id]); this.eventWindow.open(id, tab); };
    this.timeline.onOpenEvent = openEvent;
    for (const o of Object.values(this.organizers)) o.onOpenEvent = openEvent;
    this.timeline.onTransition = (id, edge) => transitionDialog(app, id, edge);
    this.timeline.onTimeSelection = () => timeSelectionDialog(app);
    this.timeline.onRenderSelection = () => exportDialog(app, true);
    this.media.onRelink = (a) => relinkDialog(app, a);
    this.media.onReplace = (a) => void replaceMediaDialog(app, a);
    this.timeline.onProperties = () => eventPropertiesDialog(app);

    const menus: [string, () => (MenuItem | null)[]][] = [
      ['File', () => [
        { label: 'New Project', key: 'Ctrl+Alt+N', run: () => this.newProject() },
        { label: 'Open Project…', key: 'Ctrl+O', run: () => void this.open() },
        { label: 'Save', key: 'Ctrl+S', run: () => void this.save(false) },
        { label: 'Save As…', key: 'Ctrl+Shift+S', run: () => void this.save(true) },
        null,
        { label: 'Import Media…', key: 'Ctrl+I', run: () => void this.importMedia() },
        { label: 'Locate Missing Media…', run: () => relinkDialog(app), disabled: !app.missingAssets().length },
        null,
        { label: 'Render As…', key: 'Ctrl+M', run: () => exportDialog(app) },
        { label: 'Render Time Selection…', run: () => exportDialog(app, true), disabled: !app.timeSelection },
        { label: 'Project Properties…', run: () => settingsDialog(app) },
      ]],
      ['Edit', () => [
        { label: app.history.undoLabel ? `Undo ${app.history.undoLabel}` : 'Undo', key: 'Ctrl+Z', run: () => app.undo(), disabled: !app.history.canUndo },
        { label: app.history.redoLabel ? `Redo ${app.history.redoLabel}` : 'Redo', key: 'Ctrl+Y', run: () => app.redo(), disabled: !app.history.canRedo },
        null,
        { label: 'Cut', key: 'Ctrl+X', run: () => app.cut(), disabled: !app.selection.size },
        { label: 'Copy', key: 'Ctrl+C', run: () => app.copy(), disabled: !app.selection.size },
        { label: 'Paste', key: 'Ctrl+V', run: () => app.paste(), disabled: !app.clipboard },
        { label: 'Duplicate', key: 'Ctrl+D', run: () => app.duplicate(), disabled: !app.selection.size },
        { label: 'Delete', key: 'Del', run: () => app.deleteSelection(), disabled: !app.selection.size },
        null,
        { label: 'Split', key: 'S', run: () => app.split() },
        { label: 'Select All', key: 'Ctrl+A', run: () => app.selectAll() },
        { label: 'Group', key: 'G', run: () => app.group(), disabled: app.selection.size < 2 },
        { label: 'Ungroup', key: 'U', run: () => app.ungroup(), disabled: !app.selection.size },
        null,
        { label: 'Time Selection…', run: () => timeSelectionDialog(app) },
        { label: 'Clear Time Selection', run: () => app.setTimeSelection(null), disabled: !app.timeSelection },
        null,
        { label: 'Event Properties…', key: 'Alt+Enter', run: () => eventPropertiesDialog(app), disabled: !app.selection.size },
      ]],
      ['Insert', () => [
        { label: 'Video Track', run: () => app.edit('Insert video track', (p) => addTrack(p, 'video', 0).project) },
        { label: 'Audio Track', run: () => app.edit('Insert audio track', (p) => addTrack(p, 'audio').project) },
        null,
        { label: 'Text at Cursor', key: 'T', run: () => this.timeline.insertTextAt(app.time) },
        ...GENERATOR_KINDS.filter((k) => k !== 'text').map((k) => ({ label: `${GENERATOR_INFO[k].name} at Cursor`, run: () => { const id = app.insertGenerator(k, {}, app.time); if (id) openEvent(id); } })),
      ]],
      ['View', () => [
        { label: 'Event FX and Pan/Crop', run: () => { const f = app.focusEvent(); if (f) this.eventWindow.open(f.event.id); else app.notify('Select a video event first.', 'warn'); } },
        null,
        { label: 'Zoom In', key: '= (no audio selected)', run: () => this.timeline.zoom(1.5) },
        { label: 'Zoom Out', key: '- (no audio selected)', run: () => this.timeline.zoom(1 / 1.5) },
        { label: 'Fit Project', key: '\\', run: () => this.timeline.fit() },
        null,
        { label: 'Loop Playback', key: 'Q', checked: app.loopPlayback, run: () => app.setLoopPlayback(!app.loopPlayback) },
        { label: 'Snapping', checked: app.prefs.snapping, run: () => app.setPref('snapping', !app.prefs.snapping) },
        { label: 'Automatic Crossfades (new overlaps)', checked: app.project.settings.autoCrossfade, run: () => this.toggleCrossfades() },
      ]],
      ['Help', () => [
        { label: 'Keyboard Shortcuts', key: '?', run: () => shortcutsDialog() },
        { label: 'About SandBox', run: () => aboutDialog() },
      ]],
    ];
    const menubar = h('nav', { class: 'menubar', role: 'menubar' }, ...menus.map(([label, items]) => {
      const b = h('button', { class: 'menubar-item', type: 'button', role: 'menuitem', 'aria-haspopup': 'true' }, label);
      b.addEventListener('click', () => { const r = b.getBoundingClientRect(); showMenu(r.left, r.bottom, items(), b); });
      b.addEventListener('pointerenter', () => { if (document.querySelector('.menu')) { const r = b.getBoundingClientRect(); showMenu(r.left, r.bottom, items(), b); } });
      return b;
    }));

    const toggle = (name: string, label: string, run: () => void) => {
      const b = iconButton(name, label, run);
      b.classList.add('toggle-btn');
      return b;
    };
    this.toggles = {
      undo: iconButton('undo', 'Undo (Ctrl+Z)', () => app.undo()),
      redo: iconButton('redo', 'Redo (Ctrl+Y)', () => app.redo()),
      snap: toggle('magnet', 'Snapping', () => app.setPref('snapping', !app.prefs.snapping)),
      xfade: toggle('xfade', 'Automatic crossfades for overlaps created from now on (existing overlaps stay as they are)', () => this.toggleCrossfades()),
    };
    this.titleEl = h('span', { class: 'doc-title' });
    const toolbar = h('div', { class: 'toolbar', role: 'toolbar', 'aria-label': 'Main toolbar' },
      iconButton('new', 'New project', () => this.newProject()),
      iconButton('open', 'Open project (Ctrl+O)', () => void this.open()),
      iconButton('save', 'Save project (Ctrl+S)', () => void this.save(false)),
      iconButton('import', 'Import media (Ctrl+I)', () => void this.importMedia()),
      h('span', { class: 'sep' }),
      this.toggles.undo, this.toggles.redo,
      h('span', { class: 'sep' }),
      iconButton('split', 'Split at cursor (S)', () => app.split()),
      iconButton('trash', 'Delete (Del)', () => app.deleteSelection()),
      iconButton('text', 'Insert text at cursor', () => this.timeline.insertTextAt(app.time)),
      h('span', { class: 'sep' }),
      this.toggles.snap, this.toggles.xfade,
      h('span', { class: 'sep' }),
      h('button', { class: 'render-btn', type: 'button', title: 'Render the project to a video file (Ctrl+M)', onclick: () => exportDialog(app) }, icon('render', 16), 'Render'),
    );

    const tab = (key: 'media' | ComponentType, label: string) => h('button', { class: `tab${key === 'media' ? ' on' : ''}`, role: 'tab', type: 'button', onclick: () => this.showTab(key) }, label);
    this.tabs = {
      media: tab('media', 'Project Media'),
      'video-fx': tab('video-fx', 'Video FX'),
      'audio-fx': tab('audio-fx', 'Audio FX'),
      transition: tab('transition', 'Transitions'),
      generator: tab('generator', 'Media Generators'),
    };
    for (const o of Object.values(this.organizers)) o.el.hidden = true;
    const left = h('section', { class: 'side panel', 'aria-label': 'Media, effects, transitions and generators' },
      h('div', { class: 'tabs', role: 'tablist' }, ...Object.values(this.tabs)),
      this.media.el, ...Object.values(this.organizers).map((o) => o.el));
    this.notices = h('div', { class: 'notices', 'aria-live': 'polite' });
    const vSplit = h('div', { class: 'splitter vertical', role: 'separator', 'aria-orientation': 'vertical', tabindex: '0', title: 'Drag to resize' });
    const hSplit = h('div', { class: 'splitter horizontal', role: 'separator', 'aria-orientation': 'horizontal', tabindex: '0', title: 'Drag to resize' });
    const upper = h('div', { class: 'upper' }, left, vSplit, this.preview.el);
    const timelineSection = h('section', { class: 'timeline-panel panel', 'aria-label': 'Timeline' }, this.timeline.el);
    this.el = h('div', { class: 'workspace' },
      h('header', { class: 'topbar' }, h('span', { class: 'brand' }, h('span', { class: 'brand-mark' }), 'SandBox'), menubar, toolbar, h('span', { class: 'spacer' }), this.titleEl),
      upper, hSplit, timelineSection,
      this.notices,
    );
    document.body.append(this.eventWindow.el);
    this.splitter(vSplit, 'x', (v) => this.el.style.setProperty('--side-width', `${v}px`), () => left.getBoundingClientRect().width, 220, 700);
    this.splitter(hSplit, 'y', (v) => this.el.style.setProperty('--upper-height', `${v}px`), () => upper.getBoundingClientRect().height, 200, window.innerHeight - 200);
    void store.loadPref<{ side?: number; upper?: number }>('layout').then((l) => {
      if (l?.side) this.el.style.setProperty('--side-width', `${l.side}px`);
      if (l?.upper) this.el.style.setProperty('--upper-height', `${l.upper}px`);
    }).catch(() => {});

    window.addEventListener('keydown', (e) => this.key(e));
    // The autosave timer may not get to run once the page is going away, so write it now.
    window.addEventListener('beforeunload', (e) => {
      if (app.dirty) { app.flushAutosave(); e.preventDefault(); }
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') app.flushAutosave(); });
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => e.preventDefault());
    app.subscribe(() => this.render());
    this.render();
  }

  private splitter(el: HTMLElement, axis: 'x' | 'y', set: (v: number) => void, current: () => number, min: number, max: number): void {
    const save = () => void store.savePref('layout', {
      side: parseFloat(this.el.style.getPropertyValue('--side-width')) || undefined,
      upper: parseFloat(this.el.style.getPropertyValue('--upper-height')) || undefined,
    }).catch(() => {});
    el.addEventListener('pointerdown', (e) => {
      const start = axis === 'x' ? e.clientX : e.clientY;
      const base = current();
      el.setPointerCapture(e.pointerId);
      const move = (ev: PointerEvent) => set(Math.min(max, Math.max(min, base + (axis === 'x' ? ev.clientX : ev.clientY) - start)));
      const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); save(); };
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
    });
    el.addEventListener('keydown', (e) => {
      const d = (e.key === 'ArrowLeft' || e.key === 'ArrowUp') ? -20 : (e.key === 'ArrowRight' || e.key === 'ArrowDown') ? 20 : 0;
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      set(Math.min(max, Math.max(min, current() + d)));
      save();
    });
  }

  private showTab(tab: 'media' | ComponentType): void {
    this.media.el.hidden = tab !== 'media';
    for (const [k, o] of Object.entries(this.organizers)) o.el.hidden = tab !== k;
    for (const [k, b] of Object.entries(this.tabs)) { b.classList.toggle('on', tab === k); b.setAttribute('aria-selected', String(tab === k)); }
  }

  private toggleCrossfades(): void {
    const on = !this.app.project.settings.autoCrossfade;
    this.app.edit(on ? 'Enable automatic crossfades' : 'Disable automatic crossfades', (p) => ({ ...p, settings: { ...p.settings, autoCrossfade: on } }));
  }

  render(): void {
    const app = this.app;
    this.timeline.render();
    this.preview.render();
    this.media.render();
    this.eventWindow.render();
    this.toggles.undo.disabled = !app.history.canUndo;
    this.toggles.redo.disabled = !app.history.canRedo;
    this.toggles.snap.classList.toggle('on', app.prefs.snapping);
    this.toggles.snap.setAttribute('aria-pressed', String(app.prefs.snapping));
    this.toggles.xfade.classList.toggle('on', app.project.settings.autoCrossfade);
    this.toggles.xfade.setAttribute('aria-pressed', String(app.project.settings.autoCrossfade));
    const title = `${app.dirty ? '• ' : ''}${app.fileName}`;
    this.titleEl.textContent = title;
    document.title = `${title} - SandBox`;
    this.renderNotices();
  }

  private noticeKey = '';

  private renderNotices(): void {
    const key = this.app.notices.map((n) => n.id).join(',');
    if (key === this.noticeKey) return;
    this.noticeKey = key;
    this.notices.replaceChildren(...this.app.notices.map((n) => h('div', { class: `notice ${n.kind}`, role: n.kind === 'error' ? 'alert' : 'status' },
      h('span', {}, n.text),
      ...(n.actions ?? []).map((a) => h('button', { type: 'button', onclick: a.run }, a.label)),
      iconButton('close', 'Dismiss', () => this.app.dismiss(n.id)),
    )));
  }

  // Files

  private newProject(): void {
    if (this.app.dirty && !confirm('Start a new project? Unsaved changes in this one will be lost (the last autosave is replaced).')) return;
    this.app.newProject();
  }

  private async importMedia(): Promise<void> {
    const { files, handles } = await pickMediaFiles();
    if (files.length) await this.app.importFiles(files, handles);
  }

  private saving: Promise<void> = Promise.resolve();

  /** Saves to the project's file (or a new one); one save runs at a time. */
  save(as: boolean): Promise<void> {
    const run = this.saving.then(() => this.saveNow(as));
    this.saving = run.catch(() => {});
    return run;
  }

  private async saveNow(asNew: boolean): Promise<void> {
    let as = asNew;
    const app = this.app;
    // The exact state written; edits made while the write is in progress stay unsaved.
    const session = app.session;
    const project = app.project;
    const text = app.serialize(project);
    type Picker = (o: object) => Promise<FileSystemFileHandle>;
    const picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
    try {
      let name = app.fileName;
      // A file from an older SandBox is not overwritten without asking: the newer format would not open there.
      if (!as && app.fileHandle && app.openedVersion < FORMAT_VERSION && !confirm(`${app.fileName} was saved by an older SandBox (project format ${app.openedVersion}). Saving converts it to format ${FORMAT_VERSION}, which older versions cannot open.\n\nOK: overwrite it. Cancel: save a copy under a new name instead.`)) as = true;
      if (picker) {
        let handle = as ? null : app.fileHandle;
        handle ??= await picker({ suggestedName: app.fileName, types: [{ description: 'SandBox project', accept: { 'application/x-sandbox-project': ['.sbx'] } }] });
        // The browser writes to a temporary file that replaces the original only on close().
        const w = await handle.createWritable();
        try {
          await w.write(text);
          await w.close();
        } catch (e) {
          await w.abort().catch(() => {});
          throw e;
        }
        name = handle.name;
        app.markSaved(project, session, handle, name);
        if (session === app.session) app.openedVersion = FORMAT_VERSION;
      } else {
        const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
        h('a', { href: url, download: name.endsWith('.sbx') ? name : `${name}.sbx` }).click();
        setTimeout(() => URL.revokeObjectURL(url), 30_000);
        app.markSaved(project, session, null, name);
      }
      if (session === app.session) void app.autosave();
      app.notify(`Saved ${name}. Media files are referenced, not embedded.`);
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') app.notify(`Could not save: ${(e as Error).message}. The file on disk was not changed.`, 'error');
    }
  }

  async open(): Promise<void> {
    const app = this.app;
    if (app.dirty && !confirm('Open another project? Unsaved changes in this one will be lost.')) return;
    type Picker = (o: object) => Promise<FileSystemFileHandle[]>;
    const picker = (window as unknown as { showOpenFilePicker?: Picker }).showOpenFilePicker;
    let file: File | null = null;
    let handle: FileSystemFileHandle | null = null;
    try {
      if (picker) {
        [handle] = await picker({ types: [{ description: 'SandBox project', accept: { 'application/x-sandbox-project': ['.sbx'] } }] });
        file = await handle.getFile();
      } else {
        file = await new Promise<File | null>((res) => { const i = h('input', { type: 'file', accept: '.sbx' }); i.addEventListener('change', () => res(i.files?.[0] ?? null)); i.click(); });
      }
    } catch { return; }
    if (!file) return;
    await this.openText(await file.text(), file.name, handle);
  }

  async openText(text: string, name: string, handle: FileSystemFileHandle | null = null, unsaved = false): Promise<void> {
    const app = this.app;
    try {
      app.load(text, name, unsaved);
    } catch (e) {
      app.notify(e instanceof ProjectFileError ? e.message : `Could not open ${name}: ${(e as Error).message}`, 'error');
      return;
    }
    app.fileHandle = handle;
    const session = app.session;
    await app.reconnectStoredHandles(false);
    if (session !== app.session) return;
    this.timeline.fit();
    const missing = app.missingAssets().length;
    if (missing) {
      const id = app.missingNotice = app.notify(`${missing} media file${missing === 1 ? ' is' : 's are'} not connected yet.`, 'warn', [
        { label: 'Reconnect', run: async () => { app.dismiss(id); const n = await app.reconnectStoredHandles(true); if (app.missingAssets().length) relinkDialog(app); else if (n) app.notify('All media reconnected.'); } },
        { label: 'Locate…', run: () => { app.dismiss(id); relinkDialog(app); } },
      ]);
    }
    app.player.requestRender();
  }

  /** Offers the autosaved session at startup. */
  async offerRecovery(): Promise<void> {
    let rec;
    try { rec = await store.loadAutosave(); } catch { return; }
    if (!rec) return;
    const when = new Date(rec.savedAt).toLocaleString();
    const id = this.app.notify(`Restore the autosaved session from ${when}?`, 'info', [
      { label: 'Restore', run: () => {
        if (this.app.dirty && !confirm('Replace the current project with the autosaved session? Unsaved changes in the current project will be lost.')) return;
        this.app.dismiss(id);
        void this.openText(rec.json, rec.name, null, rec.unsaved ?? true);
      } },
      { label: 'Discard', run: () => { this.app.dismiss(id); void store.clearAutosave(); } },
    ]);
  }

  // Keyboard

  /**
   * Pitch shortcuts, which take = and - (and their numpad keys) whenever audio
   * events are selected; otherwise those keys zoom the timeline as before.
   * Physical keys (`code`) decide, so Shift+= means "an octave up" although
   * it types "+"; layouts without those keys fall back to the typed character.
   */
  private pitchKey(e: KeyboardEvent): (() => void) | null {
    if (e.altKey || !this.app.selectedAudio().length) return null;
    const up = e.code === 'Equal' || e.code === 'NumpadAdd' || (!['Minus', 'NumpadSubtract'].includes(e.code) && (e.key === '+' || e.key === '='));
    const down = e.code === 'Minus' || e.code === 'NumpadSubtract' || (!up && (e.key === '-' || e.key === '_'));
    if (!up && !down) return null;
    const app = this.app;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && e.shiftKey) return () => app.shiftPitch(0, true);
    const sign = up ? 1 : -1;
    if (ctrl) return () => app.shiftPitch(sign);
    return () => app.shiftPitch(sign * (e.shiftKey ? 1200 : 100));
  }

  private key(e: KeyboardEvent): void {
    const target = e.target as HTMLElement;
    if (target.closest('input, textarea, select, [contenteditable]') && !(target instanceof HTMLInputElement && (target.type === 'range' || target.type === 'checkbox'))) return;
    if (document.querySelector('.backdrop')) return;
    const app = this.app;
    const ctrl = e.ctrlKey || e.metaKey;
    const k = e.key;
    const run = (fn: () => void) => { e.preventDefault(); closeMenu(); fn(); };
    // Ctrl+= and Ctrl+- are the browser's zoom keys: taken over only while audio is selected.
    const pitch = this.pitchKey(e);
    if (pitch) { run(pitch); return; }
    if (e.altKey && k === 'Enter') { run(() => eventPropertiesDialog(app)); return; }
    if (ctrl) {
      const lower = k.toLowerCase();
      if (lower === 'z' && !e.shiftKey) run(() => app.undo());
      else if (lower === 'y' || (lower === 'z' && e.shiftKey)) run(() => app.redo());
      else if (lower === 'c') run(() => app.copy());
      else if (lower === 'x') run(() => app.cut());
      else if (lower === 'v') run(() => app.paste());
      else if (lower === 'd') run(() => app.duplicate());
      else if (lower === 'a') run(() => app.selectAll());
      else if (lower === 's') run(() => void this.save(e.shiftKey));
      else if (lower === 'o') run(() => void this.open());
      else if (lower === 'i') run(() => void this.importMedia());
      else if (lower === 'm') run(() => exportDialog(app));
      else if (lower === 'n' && e.altKey) run(() => this.newProject());
      return;
    }
    if (e.altKey) return;
    switch (k) {
      case ' ': run(() => app.player.toggle()); break;
      case 'ArrowLeft': run(() => app.step(e.shiftKey ? -10 : -1)); break;
      case 'ArrowRight': run(() => app.step(e.shiftKey ? 10 : 1)); break;
      case 'Home': run(() => app.seek(0)); break;
      case 'End': run(() => app.seek(projectEnd(app.project))); break;
      case 's': case 'S': run(() => app.split()); break;
      case 'Delete': case 'Backspace': run(() => app.deleteSelection()); break;
      case 'g': case 'G': run(() => app.group()); break;
      case 'u': case 'U': run(() => app.ungroup()); break;
      case 't': case 'T': run(() => this.timeline.insertTextAt(app.time)); break;
      case 'q': case 'Q': run(() => app.setLoopPlayback(!app.loopPlayback)); break;
      case '+': case '=': run(() => this.timeline.zoom(1.5)); break;
      case '-': case '_': run(() => this.timeline.zoom(1 / 1.5)); break;
      case '\\': run(() => this.timeline.fit()); break;
      case '?': run(() => shortcutsDialog()); break;
      case 'Escape':
        if (this.timeline.escape()) e.preventDefault();
        else if (this.eventWindow.isOpen) run(() => this.eventWindow.close());
        else app.clearSelection();
        break;
    }
  }
}
