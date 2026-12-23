/** The editing workspace: menus, toolbar, panels, splitters, notices and shortcuts. */

import type { App } from '../app.ts';
import { addTrack } from '../core/edit.ts';
import { markerEnd, projectEnd } from '../core/model.ts';
import { ProjectFileError } from '../core/projectFile.ts';
import { store } from '../persist/store.ts';
import { promptName } from './trackUi.ts';
import { cycleTakes } from '../core/edit.ts';
import { FACTORY_LAYOUTS, MAX_LAYOUTS, deleteLayout, saveLayout, userLayouts, type SideTab, type WindowLayout } from './layouts.ts';
import { openSettings, type SettingsHost } from './settingsWindow.ts';
import { openWelcome, type WelcomeHost } from './welcome.ts';
import { openHelp } from './helpWindow.ts';
import { feedbackDialog } from './feedback.ts';
import { brandUrl } from './brand.ts';
import { onStoredElsewhere, type RecoveryEntry } from '../persist/store.ts';
import type { SettingsGroup } from '../persist/prefs.ts';
import { TimelineBar } from './timelineBar.ts';
import { RIPPLE_SCOPES } from '../core/ripple.ts';
import { editItems, pasteAttributesItem, selectItems, switchItems } from './eventMenus.ts';
import { aboutDialog, eventPropertiesDialog, exportDialog, mediaGroupPropertiesDialog, mediaPropertiesDialog, modal, pasteRepeatDialog, relinkDialog, replaceMediaDialog, settingsDialog, shortcutsDialog, timeSelectionDialog } from './dialogs.ts';
import { ChainWindow } from './chainWindow.ts';
import { importReportDialog, recoveryDialog } from './importReport.ts';
import { VegFormatError } from '../core/veg/riff.ts';
import { ExternalPreview } from './externalPreview.ts';
import { transitionWindow } from './transitionWindow.ts';
import { openTrackMotion, type TrackMotionWindow } from './trackMotionWindow.ts';
import { GRID_UNITS, RULER_FORMATS, dropFramesPerMinute, gridOf, rulerOf } from '../core/timing.ts';
import { checkControl, numberControl } from './dom.ts';
import { formatRuler } from '../core/timing.ts';
import type { GridUnit, RulerFormat } from '../core/model.ts';
import { h, icon, iconButton } from './dom.ts';
import { EventWindow } from './eventWindow.ts';
import { closeMenu, showMenu, type MenuItem } from './menu.ts';
import { Organizer } from './organizer.ts';
import { eventPitchWindow } from './pitchWindow.ts';
import { MediaPanel, pickMediaFiles } from './panels.ts';
import { FORMAT_VERSION } from '../core/projectFile.ts';
import { GENERATOR_INFO, GENERATOR_KINDS } from '../core/generators.ts';
import type { ComponentType } from '../core/components.ts';
import { PreviewView } from './preview.ts';
import { MasterPanel } from './masterPanel.ts';
import { TimelineView } from './timeline.ts';

export interface RecentEntry { name: string; handle: FileSystemFileHandle; at: number }

/** What main.ts read from storage before building the workspace. */
export interface WorkspaceStart { layout?: { side?: number; upper?: number } | null; recent?: unknown }
/** Entries in File › Recent Projects. */
const MAX_RECENT = 15;

export class Workspace {
  readonly el: HTMLElement;
  private timeline: TimelineView;
  private bar: TimelineBar;
  private preview: PreviewView;
  private media: MediaPanel;
  private organizers: Record<ComponentType, Organizer>;
  private eventWindow: EventWindow;
  private chainWindow: ChainWindow;
  private master: MasterPanel;
  private masterSplit: HTMLElement | null = null;
  private upper: HTMLElement | null = null;
  /** The open Track Motion window, if any (tests reach it through the workspace). */
  trackMotion: TrackMotionWindow | null = null;
  readonly external: ExternalPreview;
  private notices: HTMLElement;
  private titleEl: HTMLElement;
  private toggles: { quantize: HTMLButtonElement; metronome: HTMLButtonElement; undo: HTMLButtonElement; redo: HTMLButtonElement };
  private tabs: Record<'media' | ComponentType, HTMLButtonElement>;
  private readonly app: App;

  constructor(app: App, start: WorkspaceStart = {}) {
    this.app = app;
    this.timeline = new TimelineView(app);
    this.preview = new PreviewView(app);
    this.media = new MediaPanel(app);
    this.organizers = {
      'video-fx': new Organizer(app, 'video-fx'),
      'audio-fx': new Organizer(app, 'audio-fx'),
      transition: new Organizer(app, 'transition'),
      generator: new Organizer(app, 'generator'),
      compositor: new Organizer(app, 'compositor'),
    };
    this.eventWindow = new EventWindow(app);
    this.chainWindow = new ChainWindow(app);
    this.master = new MasterPanel(app);
    this.master.onFx = () => this.chainWindow.open({ kind: 'master' });
    this.master.onClose = () => app.setPref('masterPanel', false);
    this.external = new ExternalPreview(app, () => app.compositor.canvas as HTMLCanvasElement);
    app.compositor.onPresent = () => this.external.draw();
    app.externalPixels = () => this.external.pixels();
    this.external.onChange = () => app.changed();
    this.timeline.onTrackFx = (id) => this.chainWindow.open({ kind: 'track', trackId: id });
    this.timeline.onCompositor = (id) => this.chainWindow.open({ kind: 'compositor', trackId: id });
    this.timeline.onTrackMotion = (id, parent) => { this.trackMotion = openTrackMotion(app, id, parent); };
    this.preview.onOutputFx = () => this.chainWindow.open({ kind: 'output' });
    this.preview.onProjectProperties = () => settingsDialog(app);
    // Where there is no mouse or pen, a second window is a tab that covers this one: the preview fills the screen instead (0.3.4).
    this.preview.onExternal = () => { if (!this.external.isOpen && !matchMedia('(any-pointer: fine)').matches) this.preview.toggleFullscreen(); else this.external.toggle(); };
    this.preview.onSnapshot = (save) => void (save ? this.saveSnapshot() : this.copySnapshot());
    this.preview.externalOpen = () => this.external.isOpen;
    // Opening keeps a selection that includes the event (effects may have just been added to all of it).
    const openEvent = (id: string, tab?: string) => { if (!app.selection.has(id)) app.select([id]); this.eventWindow.open(id, tab); };
    this.timeline.onOpenEvent = openEvent;
    for (const o of Object.values(this.organizers)) {
      o.onOpenEvent = openEvent;
      o.onOpenAudioFx = (id) => this.chainWindow.open({ kind: 'event', eventId: id });
      o.onTrackFx = (id) => this.chainWindow.open({ kind: 'track', trackId: id });
      o.onCompositor = (id) => this.chainWindow.open({ kind: 'compositor', trackId: id });
    }
    this.timeline.onTransition = (id, edge) => transitionWindow(app, id, edge);
    this.timeline.onTimeSelection = () => timeSelectionDialog(app);
    this.timeline.onRenderSelection = () => exportDialog(app, true);
    this.media.onRelink = (a) => relinkDialog(app, a);
    this.media.onReplace = (a) => void replaceMediaDialog(app, a);
    this.media.onMediaFx = (a) => this.chainWindow.open({ kind: 'media', assetId: a.id });
    this.media.onProperties = (a) => mediaPropertiesDialog(app, a, (x) => this.chainWindow.open({ kind: 'media', assetId: x.id }), (x) => void replaceMediaDialog(app, x));
    this.media.onGroupProperties = (list) => mediaGroupPropertiesDialog(app, list, (x) => this.chainWindow.open({ kind: 'media', assetId: x.id }), (x) => this.media.onProperties?.(x));
    this.timeline.onAudioFx = (id) => this.chainWindow.open({ kind: 'event', eventId: id });
    this.timeline.onMediaFx = (id) => this.chainWindow.open({ kind: 'media', assetId: id });
    this.timeline.onProperties = () => eventPropertiesDialog(app);
    this.timeline.onShowMedia = (id) => { this.showTab('media'); this.media.reveal(id); };

    const menus: [string, () => (MenuItem | null)[]][] = [
      ['File', () => [
        { label: 'New Project', key: 'Ctrl+Alt+N', run: () => this.newProject() },
        { label: 'Open Project…', key: 'Ctrl+O', run: () => void this.open() },
        { label: 'Import VEGAS Project (.veg)…', run: () => void this.open(true), title: 'Open a VEGAS Pro project as a new SandBox project; the .veg file is only read' },
        { label: 'Save', key: 'Ctrl+S', run: () => void this.save(false) },
        { label: 'Save As…', key: 'Ctrl+Shift+S', run: () => void this.save(true) },
        { label: 'Rename Project…', run: () => this.renameDialog() },
        null,
        ...this.recentItems(),
        null,
        { label: 'Import Media…', key: 'Ctrl+I', run: () => void this.importMedia() },
        { label: 'Locate Missing Media…', run: () => relinkDialog(app), disabled: !app.missingAssets().length },
        { label: 'Native Compatibility Report…', title: 'The original import findings and the project\'s current compatibility', run: () => importReportDialog(app, app.importReport), disabled: !app.importReport && !app.project.native },
        { label: 'Re-evaluate Native Compatibility…', run: () => recoveryDialog(app), title: 'Native effects this project keeps without rendering become SandBox effects where SandBox has them now (one undo step)' },
        null,
        { label: 'Render As…', key: 'Ctrl+M', run: () => exportDialog(app) },
        { label: 'Render Time Selection…', run: () => exportDialog(app, true), disabled: !app.timeSelection },
        null,
        { label: 'Copy Snapshot', run: () => void this.copySnapshot() },
        { label: 'Save Snapshot…', run: () => void this.saveSnapshot() },
        null,
        { label: 'Project Properties…', key: 'Alt+Enter on empty', run: () => settingsDialog(app) },
      ]],
      ['Edit', () => [
        { label: app.history.undoLabel ? `Undo ${app.history.undoLabel}` : 'Undo', key: 'Ctrl+Z', run: () => app.undo(), disabled: !app.history.canUndo },
        { label: app.history.redoLabel ? `Redo ${app.history.redoLabel}` : 'Redo', key: 'Ctrl+Y', run: () => app.redo(), disabled: !app.history.canRedo },
        null,
        { label: 'Cut', key: 'Ctrl+X', run: () => app.cut(), disabled: !app.selection.size },
        { label: 'Copy', key: 'Ctrl+C', run: () => app.copy(), disabled: !app.selection.size },
        { label: 'Paste', key: 'Ctrl+V', run: () => app.paste(), disabled: !app.clipboard },
        { label: 'Paste Repeat…', key: 'Ctrl+B', run: () => pasteRepeatDialog(app), disabled: !app.clipboard },
        pasteAttributesItem(app),
        { label: 'Duplicate', key: 'Ctrl+D', run: () => app.duplicate(), disabled: !app.selection.size },
        { label: 'Delete', key: 'Del', run: () => app.deleteSelection(), disabled: !app.selection.size },
        null,
        { label: 'Split', key: 'S', run: () => app.split() },
        ...editItems(app),
        null,
        { label: 'Switches', title: 'Mute, Lock, Loop and more, for the selected events', disabled: !app.selection.size, run: () => {}, items: switchItems(app) },
        null,
        { label: 'Select All', key: 'Ctrl+A', run: () => app.selectAll() },
        ...selectItems(app),
        { label: 'Edit Tool', checked: this.timeline.timelineTool === 'edit', title: 'Move, trim and change events (the Edit button in the timeline toolbar)', run: () => this.timeline.setTimelineTool('edit') },
        { label: 'Selection Tool', checked: this.timeline.timelineTool === 'select', title: 'Select events by tapping them or dragging a box, without a keyboard; nothing is moved or trimmed (the Select button in the timeline toolbar)', run: () => this.timeline.setTimelineTool('select') },
        { label: 'Clear Selection', run: () => this.timeline.clearSelection(), disabled: !app.selection.size },
        { label: 'Group', key: 'G', run: () => app.group(), disabled: app.selection.size < 2 },
        { label: 'Ungroup', key: 'U', run: () => app.ungroup(), disabled: !app.selection.size },
        null,
        { label: 'Time Selection…', run: () => timeSelectionDialog(app) },
        { label: 'Clear Time Selection', run: () => app.setTimeSelection(null), disabled: !app.timeSelection },
        null,
        { label: 'Event Properties…', key: 'Alt+Enter', run: () => eventPropertiesDialog(app), disabled: !app.selection.size },
        { label: 'Event Pitch…', key: '= / −', title: 'The selected audio events\' own pitch: steps of a cent, a semitone or an octave, or a typed value', run: () => eventPitchWindow(app) },
      ]],
      ['Insert', () => [
        { label: 'Video Track', run: () => app.edit('Insert video track', (p) => addTrack(p, 'video', 0).project) },
        { label: 'Audio Track', run: () => app.edit('Insert audio track', (p) => addTrack(p, 'audio').project) },
        null,
        { label: 'Marker', key: 'M', run: () => app.insertMarker() },
        { label: 'Region from Selection', key: 'R', run: () => { app.insertRegion(); } },
        null,
        { label: 'Text at Cursor', key: 'T', run: () => this.timeline.insertTextAt(app.time) },
        ...GENERATOR_KINDS.filter((k) => k !== 'text').map((k) => ({ label: `${GENERATOR_INFO[k].name} at Cursor`, run: () => { const id = app.insertGenerator(k, {}, app.time); if (id) openEvent(id); } })),
      ]],
      ['View', () => [
        { label: 'Event FX and Pan/Crop', run: () => { const f = app.focusEvent(); if (f) this.eventWindow.open(f.event.id); else app.notify('Select a video event first.', 'warn'); } },
        { label: 'Video Output FX', run: () => this.chainWindow.open({ kind: 'output' }) },
        { label: 'External Video Preview', checked: this.external.isOpen, run: () => this.preview.onExternal?.() },
        { label: 'Master Bus', checked: app.prefs.masterPanel, run: () => app.setPref('masterPanel', !app.prefs.masterPanel), title: 'The Master Bus panel: master faders, meters, Master FX and monitoring (hiding it never turns the bus off)' },
        { label: 'Master Audio FX', run: () => this.chainWindow.open({ kind: 'master' }) },
        { label: 'Event Velocity Envelopes', checked: app.prefs.showVelocity, run: () => app.setPref('showVelocity', !app.prefs.showVelocity), title: 'The lines on video events that set how fast their media runs (add one from an event\'s right-click menu)' },
        { label: 'Audio Track Meters', checked: app.prefs.audioTrackMeters, run: () => app.setPref('audioTrackMeters', !app.prefs.audioTrackMeters), title: 'Peak meters in the audio tracks\' headers: what each track sends to the Master Bus' },
        null,
        { label: 'Zoom In', key: '= (no audio selected)', run: () => this.timeline.zoom(1.5) },
        { label: 'Zoom Out', key: '- (no audio selected)', run: () => this.timeline.zoom(1 / 1.5) },
        { label: 'Fit Project', key: '\\', run: () => this.timeline.fit() },
        null,
        { label: 'Go to Previous Marker', key: 'Ctrl+Left', run: () => this.jumpMarker(-1) },
        { label: 'Go to Next Marker', key: 'Ctrl+Right', run: () => this.jumpMarker(1) },
        null,
        { label: 'Loop Playback', key: 'Q', checked: app.loopPlayback, run: () => app.setLoopPlayback(!app.loopPlayback) },
        null,
        { label: 'Window Layouts', run: () => {}, items: [
          ...FACTORY_LAYOUTS.map((l, i) => ({ label: l.name, key: i === 0 ? 'Ctrl+Alt+D' : `Alt+${i + 1}`, run: () => this.applyLayout(l) })),
          ...(userLayouts().length ? [null, ...userLayouts().map((l, i) => ({ label: l.name, key: i < 7 ? `Alt+${i + 4}` : undefined, run: () => this.applyLayout(l) }))] : []),
          null,
          { label: 'Save Layout As…', run: () => this.saveLayoutAs() },
          { label: 'Delete Layout', disabled: !userLayouts().length, run: () => {}, items: userLayouts().map((l) => ({ label: l.name, run: () => { if (confirm(`Delete the window layout "${l.name}"?`)) { deleteLayout(l.name); app.notify(`Window layout "${l.name}" deleted.`); } } })) },
        ] },
      ]],
      ['Options', () => {
        const pr = app.prefs;
        const settingsItem: MenuItem = { label: 'Settings & Configurations…', key: 'Ctrl+,', run: () => this.settings() };
        const flip = (k: 'quantize' | 'snapping' | 'snapGrid' | 'snapMarkers' | 'snapAllEvents' | 'audioOnlyFree' | 'metronome' | 'metronomeAccent' | 'livePreview') => () => app.setPref(k, !pr[k]);
        const s = app.project.settings;
        const grid = gridOf(s);
        const ruler = rulerOf(s);
        return [
          settingsItem,
          null,
          { label: 'Quantize to Frames', key: 'Alt+F8', checked: pr.quantize, run: flip('quantize') },
          { label: 'Free Audio-Only Edits (no frame quantizing)', checked: pr.audioOnlyFree, run: flip('audioOnlyFree'), title: 'Audio-only moves, trims and fades land on samples even with Quantize to Frames on' },
          null,
          { label: 'Enable Snapping', key: 'F8', checked: pr.snapping, run: flip('snapping') },
          { label: 'Snap to Grid', key: 'Ctrl+F8', checked: pr.snapGrid, run: flip('snapGrid') },
          { label: 'Snap to Markers', key: 'Shift+F8', checked: pr.snapMarkers, run: flip('snapMarkers') },
          { label: 'Snap to All Events', key: 'Ctrl+Shift+F8', checked: pr.snapAllEvents, run: flip('snapAllEvents') },
          null,
          {
            label: `Grid: ${grid.unit === 'ruler' ? 'Ruler marks' : `${grid.count > 1 ? `${grid.count} × ` : ''}${GRID_UNITS.find((x) => x.value === grid.unit)?.label ?? grid.unit}`}`, run: () => {},
            items: [
              ...(['ruler', 'measure', 'beat', 'quarter', 'eighth', 'sixteenth', 'triplet-eighth', 'frame', 'second'] as GridUnit[]).map((u) => ({
                label: GRID_UNITS.find((x) => x.value === u)!.label, checked: grid.unit === u && (u === 'ruler' || grid.count === 1),
                run: () => app.edit('Grid spacing', (p) => ({ ...p, settings: { ...p.settings, grid: u === 'ruler' ? undefined : { unit: u, count: 1 } } })),
              })),
            ],
          },
          {
            label: `Ruler: ${RULER_FORMATS.find((f) => f.value === ruler.format)?.label ?? ruler.format}`, run: () => {},
            items: [
              ...RULER_FORMATS.map((f) => ({
                label: f.label, checked: ruler.format === f.value, disabled: f.value === 'smpte-drop' && !dropFramesPerMinute(s.rate),
                run: () => app.edit('Ruler format', (p) => ({ ...p, settings: { ...p.settings, ruler: { ...rulerOf(p.settings), format: f.value as RulerFormat } } })),
              })),
            ],
          },
          { label: 'Grid Spacing and Ruler…', run: () => settingsDialog(app, 'ruler') },
          null,
          { label: 'Metronome', checked: pr.metronome, run: flip('metronome') },
          { label: 'Metronome Volume and Accent…', run: () => this.metronomeDialog() },
          null,
          { label: 'Live Preview of Proposed Changes', checked: pr.livePreview, run: flip('livePreview') },
          { label: 'Automatic Crossfades (new overlaps)', checked: app.project.settings.autoCrossfade, run: () => this.toggleCrossfades() },
          null,
          { label: 'Auto Ripple', key: 'Ctrl+L', checked: pr.autoRipple, run: () => app.setPref('autoRipple', !pr.autoRipple) },
          {
            label: `Auto Ripple Mode: ${RIPPLE_SCOPES.find((r) => r.value === pr.rippleScope)?.label}`, run: () => {},
            items: RIPPLE_SCOPES.map((r) => ({ label: r.label, checked: pr.rippleScope === r.value, run: () => app.setPref('rippleScope', r.value) })),
          },
          { label: 'Ignore Event Grouping', key: 'Ctrl+Shift+U', checked: pr.ignoreGrouping, run: () => app.setPref('ignoreGrouping', !pr.ignoreGrouping) },
          { label: 'Bypass All Audio FX', checked: pr.bypassAudioFx, run: () => app.setPref('bypassAudioFx', !pr.bypassAudioFx), title: 'Leave track audio effects out of playback and renders until turned off' },
        ];
      }],
      ['Help', () => [
        { label: 'Help & Introduction', key: 'F1', run: () => openHelp() },
        { label: 'Welcome', run: () => this.welcome() },
        { label: 'Keyboard Shortcuts', key: '?', run: () => shortcutsDialog() },
        null,
        { label: 'Report a Bug or Send Feedback…', run: () => feedbackDialog(app) },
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
      quantize: toggle('frames', 'Quantize to Frames (Alt+F8)', () => app.setPref('quantize', !app.prefs.quantize)),
      metronome: toggle('metronome', 'Metronome (playback only)', () => app.setPref('metronome', !app.prefs.metronome)),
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
      iconButton('marker', 'Insert marker at cursor (M)', () => app.insertMarker()),
      h('span', { class: 'sep' }),
      // Snapping and automatic crossfades are on the timeline toolbar, as in VEGAS.
      this.toggles.quantize, this.toggles.metronome,
      h('span', { class: 'sep' }),
      h('button', { class: 'render-btn', type: 'button', title: 'Render the project to a video file (Ctrl+M)', onclick: () => exportDialog(app) }, icon('render', 16), h('span', { class: 'render-label' }, 'Render')),
      h('span', { class: 'sep' }),
      iconButton('speaker', 'Master Bus', () => this.togglePane('master-open'), { class: 'icon-btn narrow-only' }),
      iconButton('properties', 'Settings & Configurations (Ctrl+,)', () => this.settings()),
      iconButton('help', 'Help (F1)', () => openHelp()),
    );

    const tab = (key: 'media' | ComponentType, label: string) => h('button', { class: `tab${key === 'media' ? ' on' : ''}`, role: 'tab', type: 'button', onclick: () => this.showTab(key) }, label);
    this.tabs = {
      media: tab('media', 'Project Media'),
      'video-fx': tab('video-fx', 'Video FX'),
      'audio-fx': tab('audio-fx', 'Audio FX'),
      transition: tab('transition', 'Transitions'),
      generator: tab('generator', 'Media Generators'),
      compositor: tab('compositor', 'Compositors'),
    };
    for (const o of Object.values(this.organizers)) o.el.hidden = true;
    const left = h('section', { class: 'side panel', 'aria-label': 'Media, effects, transitions and generators' },
      h('div', { class: 'tabs', role: 'tablist' }, ...Object.values(this.tabs)),
      this.media.el, ...Object.values(this.organizers).map((o) => o.el));
    this.notices = h('div', { class: 'notices', 'aria-live': 'polite' });
    const vSplit = h('div', { class: 'splitter vertical', role: 'separator', 'aria-orientation': 'vertical', tabindex: '0', title: 'Drag to resize' });
    const hSplit = h('div', { class: 'splitter horizontal', role: 'separator', 'aria-orientation': 'horizontal', tabindex: '0', title: 'Drag to resize' });
    const mSplit = h('div', { class: 'splitter vertical master-split', role: 'separator', 'aria-orientation': 'vertical', tabindex: '0', title: 'Drag to resize the Master Bus' });
    const upper = h('div', { class: 'upper' }, left, vSplit, this.preview.el, mSplit, this.master.el);
    this.masterSplit = mSplit;
    this.upper = upper;
    this.bar = new TimelineBar(app, this.timeline.zoomBar, { toggleCrossfades: () => this.toggleCrossfades(), trim: (edge) => app.trimToCursor(edge), pitch: () => eventPitchWindow(app), tools: this.timeline });
    const timelineSection = h('section', { class: 'timeline-panel panel', 'aria-label': 'Timeline' }, this.timeline.el, this.bar.el);
    this.el = h('div', { class: 'workspace' },
      h('header', { class: 'topbar' },
        // Narrow screens (phones, small tablets): the side and master panes open over the preview.
        iconButton('menu', 'Media, effects, transitions and generators', () => this.togglePane('side-open'), { class: 'icon-btn narrow-only pane-toggle' }),
        h('a', { class: 'brand', href: '../', title: 'SandBox home page (opens in a new tab)', target: '_blank', rel: 'noopener' },
          h('img', { class: 'brand-title', src: brandUrl('title-v1-64.webp'), alt: 'SandBox', width: '100', height: '22' }),
          h('img', { class: 'brand-icon', src: brandUrl('icon-128.webp'), alt: 'SandBox', width: '22', height: '22' })),
        menubar, toolbar, h('span', { class: 'spacer' }), this.titleEl),
      upper, hSplit, timelineSection,
      this.notices,
    );
    document.body.append(this.eventWindow.el, this.chainWindow.el);
    this.splitter(vSplit, 'x', (v) => this.el.style.setProperty('--side-width', `${v}px`), () => left.getBoundingClientRect().width, 220, 700);
    this.splitter(hSplit, 'y', (v) => this.el.style.setProperty('--upper-height', `${v}px`), () => upper.getBoundingClientRect().height, 200, window.innerHeight - 200);
    // The Master Bus's width is a preference (it grows to the left).
    this.splitter(mSplit, 'x', (v) => this.el.style.setProperty('--master-width', `${-v}px`), () => -this.master.el.getBoundingClientRect().width, -600, -96, (v) => app.setPref('masterWidth', Math.round(-v)));
    this.setPaneSizes(start.layout ?? {});

    window.addEventListener('keydown', (e) => this.key(e));
    // The autosave timer may not get to run once the page is going away, so write it now.
    window.addEventListener('beforeunload', (e) => {
      if (app.dirty) { app.flushAutosave(); if (!app.leaving) e.preventDefault(); }
    });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') app.flushAutosave(); });
    // A tab closing with nothing unsaved leaves no autosave behind (its project is in its file, or empty).
    window.addEventListener('pagehide', (e) => { if (!e.persisted && !app.dirty) void store.clearAutosave().catch(() => {}); });
    // A tap outside an open pane closes it (narrow screens only; on wide ones the classes do nothing).
    this.el.addEventListener('pointerdown', (e) => {
      const t = e.target as HTMLElement;
      if ((this.el.classList.contains('side-open') || this.el.classList.contains('master-open')) && !t.closest('.side, .master, .pane-toggle, .narrow-only, .menu')) this.el.classList.remove('side-open', 'master-open');
    }, { capture: true });
    document.addEventListener('dragover', (e) => e.preventDefault());
    document.addEventListener('drop', (e) => e.preventDefault());
    app.subscribe(() => this.render());
    this.recent = validRecent(start.recent);
    onStoredElsewhere('recentProjects', () => void store.loadPref<unknown>('recentProjects').then((v) => { this.recent = validRecent(v); }).catch(() => {}));
    this.render();
  }

  /** Opens or closes a pane that lies over the preview on narrow screens (the other one closes). */
  private togglePane(cls: 'side-open' | 'master-open'): void {
    const open = !this.el.classList.contains(cls);
    this.el.classList.remove('side-open', 'master-open');
    this.el.classList.toggle(cls, open);
  }

  /** Pane sizes as stored (`layout` preference), and setting them (a restored backup). */
  paneSizes(): { side?: number; upper?: number } {
    return { side: parseFloat(this.el.style.getPropertyValue('--side-width')) || undefined, upper: parseFloat(this.el.style.getPropertyValue('--upper-height')) || undefined };
  }

  setPaneSizes(l: { side?: number; upper?: number }): void {
    if (l.side) this.el.style.setProperty('--side-width', `${Math.min(700, Math.max(220, l.side))}px`);
    if (l.upper) this.el.style.setProperty('--upper-height', `${Math.max(120, l.upper)}px`);
    void store.savePref('layout', this.paneSizes()).catch(() => {});
  }

  private settingsHost(): SettingsHost {
    return {
      applyLayout: (l) => this.applyLayout(l),
      currentLayout: (name) => this.currentLayout(name),
      paneSizes: () => this.paneSizes(),
      setPaneSizes: (l) => this.setPaneSizes(l),
      projectProperties: () => settingsDialog(this.app),
      welcome: () => this.welcome(),
      restore: (r) => this.restore(r),
      clearRecent: () => { this.recent = []; this.saveRecent(); this.app.notify('Recent projects cleared (the files are not touched).'); },
      recentCount: () => this.recent.length,
    };
  }

  settings(group?: SettingsGroup): void {
    openSettings(this.app, this.settingsHost(), group);
  }

  private welcomeHost(): WelcomeHost {
    return {
      openProject: (native) => this.open(native),
      openRecent: (i) => (this.recent[i] ? this.openRecent(this.recent[i]) : Promise.resolve(false)),
      recentNames: () => this.recent.map((r) => ({ name: r.name, at: r.at })),
      newProject: () => this.newProject(),
      restore: (r) => this.restore(r),
      settings: () => this.settings(),
      help: () => openHelp(),
      ready: () => this.pruned,
    };
  }

  private pruned: Promise<unknown> = Promise.resolve();

  welcome(): void {
    openWelcome(this.app, this.welcomeHost());
  }

  /**
   * Opens an autosave as the current project (another tab's, or one from before a crash or from an
   * older SandBox). This tab then keeps it in its own record, and the old record is removed only
   * after that one was written, so the work is never in no record at all.
   */
  async restore(r: RecoveryEntry): Promise<void> {
    const app = this.app;
    if (app.dirty && !confirm(`Replace the current project with the autosave of "${r.name}"? Unsaved changes in the current project will be lost.`)) return;
    const opened = await this.openText(r.json, r.name, null, r.unsaved ?? true);
    if (!opened) return;
    if (await app.autosave()) await store.deleteRecovery(r.key).catch(() => {});
  }

  private splitter(el: HTMLElement, axis: 'x' | 'y', set: (v: number) => void, current: () => number, min: number, max: number, done?: (v: number) => void): void {
    const save = () => {
      if (done) { done(current()); return; }
      void store.savePref('layout', {
        side: parseFloat(this.el.style.getPropertyValue('--side-width')) || undefined,
        upper: parseFloat(this.el.style.getPropertyValue('--upper-height')) || undefined,
      }).catch(() => {});
    };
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

  /** The workspace as it is now, as a layout to keep. */
  currentLayout(name: string): WindowLayout {
    const app = this.app;
    const tab = (Object.entries(this.tabs).find(([, b]) => b.classList.contains('on'))?.[0] ?? 'media') as SideTab;
    return {
      name, side: Math.round(this.upper?.firstElementChild?.getBoundingClientRect().width ?? 340), upper: (this.upper?.getBoundingClientRect().height ?? window.innerHeight / 2) / Math.max(1, window.innerHeight),
      master: app.prefs.masterPanel, masterWidth: app.prefs.masterWidth, meters: app.prefs.audioTrackMeters, tab, eventFx: this.eventWindow.isOpen,
    };
  }

  /** Arranges the workspace as a layout says. */
  applyLayout(l: WindowLayout): void {
    const app = this.app;
    this.el.style.setProperty('--side-width', `${l.side}px`);
    this.el.style.setProperty('--upper-height', `${Math.round(Math.min(window.innerHeight - 200, Math.max(200, l.upper * window.innerHeight)))}px`);
    app.setPrefs({ masterPanel: l.master, masterWidth: l.masterWidth, audioTrackMeters: l.meters });
    this.showTab(l.tab);
    if (l.eventFx) { const f = app.focusEvent(); if (f?.event.type === 'video') this.eventWindow.open(f.event.id); }
    else this.eventWindow.close();
    void store.savePref('layout', { side: l.side, upper: parseFloat(this.el.style.getPropertyValue('--upper-height')) || undefined }).catch(() => {});
    app.notify(`Window layout: ${l.name}`);
  }

  private saveLayoutAs(): void {
    promptName('Save Window Layout', 'Layout name', '', (name) => {
      const r = saveLayout(this.currentLayout(name));
      this.app.notify(r === 'saved' ? `Window layout "${name}" saved.` : r === 'factory' ? 'That is the name of one of SandBox\'s own layouts: choose another.' : `There are ${MAX_LAYOUTS} layouts already: delete one first.`, r === 'saved' ? 'info' : 'warn');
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
    this.bar.render();
    this.preview.render();
    this.media.render();
    this.eventWindow.render();
    this.chainWindow.render();
    const showMaster = app.prefs.masterPanel;
    this.master.el.hidden = !showMaster;
    if (this.masterSplit) this.masterSplit.hidden = !showMaster;
    this.upper?.classList.toggle('with-master', showMaster);
    this.el.style.setProperty('--master-width', `${app.prefs.masterWidth}px`);
    this.master.render();
    this.toggles.undo.disabled = !app.history.canUndo;
    this.toggles.redo.disabled = !app.history.canRedo;
    for (const [btn, on] of [[this.toggles.quantize, app.prefs.quantize], [this.toggles.metronome, app.prefs.metronome]] as const) {
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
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

  /** True when a new project was started. */
  private newProject(): boolean {
    if (this.app.dirty && !confirm('Start a new project? Unsaved changes in this one will be lost (its autosave is removed).')) return false;
    this.app.newProject();
    return true;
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
        void this.remember(handle, name);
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

  /** Opens a SandBox project, or (with `native`, or when the chosen file is one) imports a VEGAS project. */
  async open(native = false): Promise<boolean> {
    const app = this.app;
    if (app.dirty && !confirm('Open another project? Unsaved changes in this one will be lost.')) return false;
    type Picker = (o: object) => Promise<FileSystemFileHandle[]>;
    const picker = (window as unknown as { showOpenFilePicker?: Picker }).showOpenFilePicker;
    const types = native
      ? [{ description: 'VEGAS project', accept: { 'application/x-vegas-project': ['.veg'] } }]
      : [{ description: 'SandBox or VEGAS project', accept: { 'application/x-sandbox-project': ['.sbx', '.veg'] } }];
    let file: File | null = null;
    let handle: FileSystemFileHandle | null = null;
    try {
      if (picker) {
        [handle] = await picker({ types });
        file = await handle.getFile();
      } else {
        file = await new Promise<File | null>((res) => { const i = h('input', { type: 'file', accept: native ? '.veg' : '.sbx,.veg' }); i.addEventListener('change', () => res(i.files?.[0] ?? null)); i.click(); });
      }
    } catch { return false; }
    if (!file) return false;
    if (/\.veg$/i.test(file.name)) return this.importNative(file);
    return this.openText(await file.text(), file.name, handle);
  }

  /** Imports a VEGAS project; a file that cannot be read leaves the current project as it is. */
  async importNative(file: File): Promise<boolean> {
    const app = this.app;
    const notice = app.notify(`Reading ${file.name}…`);
    let report;
    try {
      // The file is only read: nothing is ever written to it.
      const bytes = new Uint8Array(await file.arrayBuffer());
      report = app.importNative(bytes, file.name);
    } catch (e) {
      app.dismiss(notice);
      const msg = e instanceof VegFormatError || e instanceof ProjectFileError ? e.message : `${(e as Error).message || (e as Error).name}`;
      app.notify(`Could not import ${file.name}: ${msg} The current project was not changed.`, 'error');
      return false;
    }
    app.dismiss(notice);
    this.timeline.fit();
    app.player.requestRender();
    importReportDialog(app, report);
    return true;
  }

  async openText(text: string, name: string, handle: FileSystemFileHandle | null = null, unsaved = false): Promise<boolean> {
    const app = this.app;
    try {
      app.load(text, name, unsaved);
    } catch (e) {
      app.notify(e instanceof ProjectFileError ? e.message : `Could not open ${name}: ${(e as Error).message}`, 'error');
      return false;
    }
    app.fileHandle = handle;
    void this.remember(handle, name);
    const session = app.session;
    await app.reconnectStoredHandles(false);
    if (session !== app.session) return true;
    this.timeline.fit();
    const missing = app.missingAssets().length;
    if (missing) {
      const id = app.missingNotice = app.notify(`${missing} media file${missing === 1 ? ' is' : 's are'} not connected yet.`, 'warn', [
        { label: 'Reconnect', run: async () => { app.dismiss(id); const n = await app.reconnectStoredHandles(true); if (app.missingAssets().length) relinkDialog(app); else if (n) app.notify('All media reconnected.'); } },
        { label: 'Locate…', run: () => { app.dismiss(id); relinkDialog(app); } },
      ]);
    }
    app.player.requestRender();
    return true;
  }

  /**
   * At startup: the Welcome window (which lists recoverable work first), or, when the person turned
   * it off, a notice offering the newest autosave that no open tab owns. Nothing is discarded unasked.
   */
  async startup(showWelcome: boolean): Promise<void> {
    // Autosaves of closed tabs whose projects were saved to their files hold nothing to recover; the
    // Welcome window opens at once and lists what is left once they are gone.
    this.pruned = store.pruneRecovery().catch(() => 0);
    if (showWelcome) { this.welcome(); return; }
    await this.pruned;
    let list: RecoveryEntry[] = [];
    try { list = (await store.listRecovery()).filter((r) => !r.live); } catch { return; }
    const rec = list[0];
    if (!rec) return;
    const when = new Date(rec.savedAt).toLocaleString();
    const id = this.app.notify(`Restore "${rec.name}", autosaved ${when}${list.length > 1 ? ` (${list.length - 1} more in Help › Welcome)` : ''}?`, 'info', [
      { label: 'Restore', run: () => { this.app.dismiss(id); void this.restore(rec); } },
      { label: 'Later', run: () => this.app.dismiss(id) },
    ]);
  }

  // Markers

  /** Moves the cursor to the previous or next marker. */
  private jumpMarker(dir: -1 | 1): void {
    const app = this.app;
    const t = app.time;
    const list = [...new Set((app.project.markers ?? []).flatMap((m) => (m.length ? [m.time, markerEnd(m)] : [m.time])))].sort((a, b) => a - b);
    const m = dir > 0 ? list.find((x) => x > t) : [...list].reverse().find((x) => x < t);
    if (m !== undefined) app.seek(m);
    else app.notify(list.length ? `No marker ${dir > 0 ? 'after' : 'before'} the cursor.` : 'The project has no markers yet: press M to insert one at the cursor.');
  }

  private metronomeDialog(): void {
    const app = this.app;
    const on = checkControl('Metronome during playback', app.prefs.metronome, (v) => app.setPref('metronome', v));
    const accent = checkControl('Accent the first beat of each measure', app.prefs.metronomeAccent, (v) => app.setPref('metronomeAccent', v));
    const vol = numberControl('Volume', app.prefs.metronomeVolume * 100, { step: 1, min: 0, max: 100, digits: 0, unit: '%', onInput: (v, f) => { if (f) app.setPref('metronomeVolume', v / 100); } });
    const r = rulerOf(app.project.settings);
    const d = modal('Metronome', on.el, vol.el, accent.el, h('p', { class: 'hint' }, `Clicks follow the project tempo (${r.bpm} BPM, ${r.beatsPerMeasure}/${r.beatNote}) from measure 1 at the project start, in playback only: renders never include them. Tempo and meter: Project Properties › Ruler.`));
    d.el.classList.add('properties');
    d.footer.append(h('button', { type: 'button', class: 'primary', onclick: () => d.close() }, 'Close'));
  }

  // Snapshots

  /** The current frame (committed project, full resolution) as a PNG on the clipboard. */
  private async copySnapshot(): Promise<void> {
    const app = this.app;
    const write = navigator.clipboard?.write?.bind(navigator.clipboard);
    if (!write || typeof ClipboardItem === 'undefined') {
      app.notify('This browser cannot put images on the clipboard; use Save Snapshot instead.', 'warn');
      return;
    }
    // The item is created at once with a pending image, so the click still counts as the user's action.
    const png = this.snapshotBlob(1, false, 'image/png');
    try {
      await write([new ClipboardItem({ 'image/png': png })]);
      const p = app.project.settings;
      app.notify(`Copied the frame at ${formatRuler(app.time, p)} (${p.width}×${p.height}) to the clipboard.`);
    } catch (e) {
      app.notify(`Could not copy the snapshot: ${(e as Error).message}. Try Save Snapshot.`, 'error');
    }
  }

  private async snapshotBlob(scale: number, transparent: boolean, type: string): Promise<Blob> {
    const img = await this.app.captureFrame(scale, transparent);
    const c = new OffscreenCanvas(img.width, img.height);
    const g = c.getContext('2d')!;
    g.putImageData(img, 0, 0);
    return c.convertToBlob(type === 'image/jpeg' ? { type, quality: 0.95 } : { type });
  }

  /** Save Snapshot: PNG (optionally transparent) or JPEG, at project or preview resolution; optionally added to Project Media. */
  private saveSnapshot(): void {
    const app = this.app;
    const p = app.project.settings;
    const format = h('select', { 'aria-label': 'Format' }, h('option', { value: 'png' }, 'PNG'), h('option', { value: 'jpeg' }, 'JPEG (no transparency: black background)'));
    const size = h('select', { 'aria-label': 'Size' }, h('option', { value: 'full' }, `Project size (${p.width}×${p.height})`), h('option', { value: 'preview' }, `Preview size (${Math.round(p.width * app.previewScale())}×${Math.round(p.height * app.previewScale())})`));
    const transparent = checkControl('Transparent background (PNG)', false, () => update(), 'Keep the frame\'s own alpha instead of the black background: areas no track covers stay transparent');
    const addMedia = checkControl('Add to Project Media', true, () => {});
    const update = () => { (transparent.el.querySelector('input') as HTMLInputElement).disabled = format.value !== 'png'; };
    format.addEventListener('change', update);
    const d = modal('Save Snapshot', h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Format'), format), h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Size'), size), transparent.el, addMedia.el,
      h('p', { class: 'hint' }, `The frame at ${formatRuler(app.time, p)} as the project renders it (changes not yet applied in an open window are not included), without editing guides.`));
    d.el.classList.add('properties');
    const go = async () => {
      const jpeg = format.value === 'jpeg';
      const scale = size.value === 'full' ? 1 : app.previewScale();
      const clear = !jpeg && (transparent.el.querySelector('input') as HTMLInputElement).checked;
      const base = `${app.fileName.replace(/\.sbx$/i, '') || 'SandBox'} ${formatRuler(app.time, p).replace(/[:;.]/g, '-')}`;
      const name = `${base}.${jpeg ? 'jpg' : 'png'}`;
      const blobP = this.snapshotBlob(scale, clear, jpeg ? 'image/jpeg' : 'image/png');
      type Picker = (o: object) => Promise<FileSystemFileHandle>;
      const picker = (window as unknown as { showSaveFilePicker?: Picker }).showSaveFilePicker;
      d.close();
      try {
        if (picker) {
          const handle = await picker({ suggestedName: name, types: [jpeg ? { description: 'JPEG image', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } } : { description: 'PNG image', accept: { 'image/png': ['.png'] } }] });
          const w = await handle.createWritable();
          try { await w.write(await blobP); await w.close(); } catch (e) { await w.abort().catch(() => {}); throw e; }
          app.notify(`Saved ${handle.name}.`);
          if ((addMedia.el.querySelector('input') as HTMLInputElement).checked) await app.importFiles([await handle.getFile()], [handle]);
        } else {
          const blob = await blobP;
          const url = URL.createObjectURL(blob);
          h('a', { href: url, download: name }).click();
          setTimeout(() => URL.revokeObjectURL(url), 30_000);
          if ((addMedia.el.querySelector('input') as HTMLInputElement).checked) await app.importFiles([new File([blob], name, { type: blob.type, lastModified: Date.now() })]);
        }
      } catch (e) {
        if ((e as DOMException).name !== 'AbortError') app.notify(`Could not save the snapshot: ${(e as Error).message}`, 'error');
      }
    };
    d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { type: 'button', class: 'primary', onclick: () => void go() }, 'Save…'));
    update();
  }

  // Recent projects

  private recent: RecentEntry[] = [];

  private saveRecent(): void {
    void store.savePref('recentProjects', this.recent).catch(() => {});
  }

  /** Puts a project file first in the list (after a successful open or save); the same file appears once. */
  private async remember(handle: FileSystemFileHandle | null, name: string): Promise<void> {
    if (!handle) return;
    const kept: RecentEntry[] = [];
    for (const r of this.recent) {
      let same = false;
      try { same = await r.handle.isSameEntry(handle); } catch { same = false; }
      if (!same) kept.push(r);
    }
    this.recent = [{ name, handle, at: Date.now() }, ...kept].slice(0, MAX_RECENT);
    this.saveRecent();
  }

  private recentItems(): (MenuItem | null)[] {
    if (!this.recent.length) return [{ label: 'Recent Projects: none yet', run: () => {}, disabled: true }];
    return [
      ...this.recent.map((r, i) => ({ label: `${i + 1}  ${r.name}`, title: `Last opened or saved ${new Date(r.at).toLocaleString()}`, run: () => void this.openRecent(r) })),
      { label: 'Clear Recent Projects', run: () => { this.recent = []; this.saveRecent(); this.app.notify('Recent projects cleared (the files are not touched).'); } },
    ];
  }

  /** Opens a recent project: asks for permission again if the browser needs it; a file that moved or vanished can be removed from the list. */
  private async openRecent(r: RecentEntry): Promise<boolean> {
    const app = this.app;
    if (app.dirty && !confirm('Open another project? Unsaved changes in this one will be lost.')) return false;
    type Perm = { queryPermission(o: object): Promise<PermissionState>; requestPermission(o: object): Promise<PermissionState> };
    try {
      const h2 = r.handle as unknown as Perm;
      let state = await h2.queryPermission({ mode: 'readwrite' });
      if (state !== 'granted') state = await h2.requestPermission({ mode: 'readwrite' });
      if (state !== 'granted') { app.notify(`${r.name}: permission to open it was not given.`, 'warn'); return false; }
      const file = await r.handle.getFile();
      return await this.openText(await file.text(), file.name, r.handle);
    } catch (e) {
      const gone = (e as DOMException).name === 'NotFoundError';
      const id = app.notify(gone ? `${r.name} is no longer where it was (moved, renamed or deleted).` : `Could not open ${r.name}: ${(e as Error).message}`, 'warn', [
        { label: 'Remove from list', run: () => { app.dismiss(id); this.recent = this.recent.filter((x) => x !== r); this.saveRecent(); } },
        { label: 'Open…', run: () => { app.dismiss(id); void this.open(); } },
      ]);
      return false;
    }
  }

  // Renaming

  /**
   * Rename Project: the project's file is renamed in place where the browser
   * can (FileSystemHandle.move). Chromium refuses to replace an existing file
   * unless SandBox already may write to it, so a rename that could replace a
   * recent project with that name is refused here; a browser without native
   * renaming gets a clearly labeled Save As instead (the original file stays).
   * An unsaved project just takes the name for its first save.
   */
  private renameDialog(): void {
    const app = this.app;
    const input = h('input', { type: 'text', value: app.fileName.replace(/\.sbx$/i, ''), 'aria-label': 'Project name', maxlength: '200' });
    const note = h('p', { class: 'hint' });
    const handle = app.fileHandle as (FileSystemFileHandle & { move?: (name: string) => Promise<void> }) | null;
    note.textContent = !handle ? 'This project has no file yet: the name is used when you save it.'
      : handle.move ? 'Renames the project file in its folder.' : 'This browser cannot rename files: Save As writes a copy under the new name; the original file stays where it is.';
    const d = modal('Rename Project', h('label', { class: 'field wide' }, h('span', { class: 'field-label' }, 'Name'), input), note);
    d.el.classList.add('properties');
    const go = async () => {
      const base = input.value.trim().replace(/\.sbx$/i, '');
      if (!base || /[\\/:*?"<>|]/.test(base) || base.length > 200) { note.textContent = 'Use a name without \\ / : * ? " < > | (at most 200 characters).'; return; }
      const name = `${base}.sbx`;
      if (name === app.fileName) { d.close(); return; }
      d.close();
      await this.saving;
      if (!handle) { app.fileName = name; app.changed(); app.notify(`The project is now called ${name}; it is written there when you save.`); return; }
      if (!handle.move) { app.fileName = name; await this.save(true); return; }
      for (const r of this.recent) {
        if (r.name !== name) continue;
        let writable = false;
        try { writable = (await (r.handle as unknown as { queryPermission(o: object): Promise<PermissionState> }).queryPermission({ mode: 'readwrite' })) === 'granted'; } catch { writable = false; }
        if (writable && !(await r.handle.isSameEntry(handle).catch(() => false))) {
          app.notify(`Not renamed: a project named ${name} that SandBox can write to may be in the same folder, and renaming could replace it. Use Save As to choose the location.`, 'warn');
          return;
        }
      }
      try {
        type Perm = { requestPermission(o: object): Promise<PermissionState> };
        if ((await (handle as unknown as Perm).requestPermission({ mode: 'readwrite' })) !== 'granted') { app.notify('Not renamed: permission to change the file was not given.', 'warn'); return; }
        await handle.move(name);
        const old = app.fileName;
        app.fileName = handle.name;
        app.changed();
        await this.remember(handle, handle.name);
        app.notify(`Renamed ${old} to ${handle.name}.`);
      } catch (e) {
        const id = app.notify(`The file could not be renamed (${(e as Error).message}); it was not changed.`, 'error', [
          { label: 'Save As…', run: () => { app.dismiss(id); app.fileName = name; void this.save(true); } },
        ]);
      }
    };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') void go(); });
    d.footer.append(h('button', { type: 'button', onclick: () => d.close() }, 'Cancel'), h('button', { type: 'button', class: 'primary', onclick: () => void go() }, handle && !handle.move ? 'Save As…' : 'Rename'));
    setTimeout(() => input.select(), 0);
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
    // The F8 family (VEGAS): reserved by some systems; the Options menu and toolbar always work.
    if (k === 'F8') {
      if (e.altKey) run(() => app.setPref('quantize', !app.prefs.quantize));
      else if (ctrl && e.shiftKey) run(() => app.setPref('snapAllEvents', !app.prefs.snapAllEvents));
      else if (ctrl) run(() => app.setPref('snapGrid', !app.prefs.snapGrid));
      else if (e.shiftKey) run(() => app.setPref('snapMarkers', !app.prefs.snapMarkers));
      else run(() => app.setPref('snapping', !app.prefs.snapping));
      return;
    }
    if (e.altKey && !ctrl && e.code === 'KeyT') { run(() => { const ids = app.selectedEvents().filter((x) => x.takes?.length).map((x) => x.id); if (ids.length) app.edit(e.shiftKey ? 'Previous take' : 'Next take', (p) => cycleTakes(p, ids, e.shiftKey ? -1 : 1)); else app.notify('No selected event has other takes (add one from the event\'s right-click menu, Takes).'); }); return; }
    if (e.altKey && !ctrl && (e.code === 'BracketLeft' || e.code === 'BracketRight')) { run(() => app.trimToCursor(e.code === 'BracketLeft' ? 'start' : 'end')); return; }
    if (ctrl && e.shiftKey && e.code === 'KeyU') { run(() => { app.setPref('ignoreGrouping', !app.prefs.ignoreGrouping); app.notify(app.prefs.ignoreGrouping ? 'Ignore Event Grouping is on: edits act on events alone.' : 'Ignore Event Grouping is off.'); }); return; }
    if (ctrl && !e.shiftKey && e.code === 'KeyL') { run(() => app.setPref('autoRipple', !app.prefs.autoRipple)); return; }
    if (e.altKey && k === 'Enter') { run(() => (app.selection.size ? eventPropertiesDialog(app) : settingsDialog(app))); return; }
    // Window layouts: Ctrl+Alt+D the default one; Alt with a digit SandBox's own (1–3) and the person's (4 on).
    if (ctrl && e.altKey && e.code === 'KeyD') { run(() => this.applyLayout(FACTORY_LAYOUTS[0])); return; }
    if (e.altKey && !ctrl && /^Digit[1-9]$/.test(e.code)) {
      const n = Number(e.code.slice(5)) - 1;
      const l = n < FACTORY_LAYOUTS.length ? FACTORY_LAYOUTS[n] : userLayouts()[n - FACTORY_LAYOUTS.length];
      if (l) { run(() => this.applyLayout(l)); return; }
    }
    if (ctrl && (k === 'ArrowLeft' || k === 'ArrowRight')) { run(() => this.jumpMarker(k === 'ArrowLeft' ? -1 : 1)); return; }
    if (k === 'F1') { run(() => openHelp()); return; }
    if (ctrl && !e.altKey && k === ',') { run(() => this.settings()); return; }
    if (ctrl) {
      const lower = k.toLowerCase();
      if (lower === 'z' && !e.shiftKey) run(() => app.undo());
      else if (lower === 'y' || (lower === 'z' && e.shiftKey)) run(() => app.redo());
      else if (lower === 'c') run(() => app.copy());
      else if (lower === 'x') run(() => app.cut());
      else if (lower === 'v') run(() => app.paste());
      else if (lower === 'b') run(() => pasteRepeatDialog(app));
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
      // A control that already took the key (a tree item's toggle) keeps it: no second, global action.
      case ' ': if (!e.defaultPrevented) run(() => app.togglePlayback()); break;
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
      // Works during playback too: the marker lands at the time being heard.
      case 'm': case 'M': run(() => app.insertMarker()); break;
      case 'r': case 'R': run(() => { app.insertRegion(); }); break;
      case '+': case '=': run(() => this.timeline.zoom(1.5)); break;
      case '-': case '_': run(() => this.timeline.zoom(1 / 1.5)); break;
      case '\\': run(() => this.timeline.fit()); break;
      case '?': run(() => shortcutsDialog()); break;
      // Rename the active track (VEGAS: F2).
      case 'F2': if (app.activeTrack) { const id = app.activeTrack; run(() => this.timeline.startRename(id)); } break;
      case 'Escape':
        if (this.timeline.escape()) e.preventDefault();
        else if (this.eventWindow.isOpen) run(() => this.eventWindow.close());
        else if (this.chainWindow.isOpen) run(() => this.chainWindow.close());
        else app.clearSelection();
        break;
    }
  }
}

/** Recent projects as stored: entries with a name and a file handle (browsers without handles keep none). */
function validRecent(v: unknown): RecentEntry[] {
  return (Array.isArray(v) ? v : []).filter((r): r is RecentEntry => !!r && typeof r.name === 'string' && !!r.handle && typeof r.at === 'number').slice(0, MAX_RECENT);
}
