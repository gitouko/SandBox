/**
 * Application controller: owns the project history, selection, media,
 * playback and persistence, and notifies the workspace of changes. Every
 * edit goes through `edit` (one undo step) or a `begin`/`update`/`end`
 * transaction (one undo step per drag).
 *
 * Unsaved work is tracked by identity: projects are immutable, so the work is
 * saved exactly when the current project is the object last written to a file.
 *
 * Live preview: a configuration window with changes not yet applied proposes
 * them (`propose`). The preview, playback and the timeline show the proposed
 * project (`viewProject`) while the Live Preview preference is on; the
 * committed project stays what is saved, autosaved, undone, rendered and
 * captured. A proposal is a function of the committed project, so an edit
 * made meanwhile (or an undo) is reconciled by applying it again; one that no
 * longer applies is withdrawn. Applying commits it as one undo step.
 * Asynchronous work (imports, relinks, saves) records the project session it
 * started in and is discarded if another project was opened meanwhile.
 */

import { History } from './core/history.ts';
import type { Asset, AudioEvent, Id, Project, ProjectSettings, TimelineEvent, Track } from './core/model.ts';
import { assetMismatch, createProject, DEFAULT_SETTINGS, entryName, eventSoundLoop, findEvent, newId, projectEnd, sourceRange } from './core/model.ts';
import { COMPOSITOR_INFO, createCompositor, type CompositorKind } from './core/compositors.ts';
import { addTrack, grouping, trimEvents, addAsset, addEffect, addEventAudioEffects, addMarker, adjustPitch, copyEvents, deleteEvents, deleteMarkers, dropTransition, duplicateEvents, expandGroups, groupEvents, insertGenerator, insertMedia, pasteEvents, copyAssetEffects, removeAsset, removeAssets, replaceAssets, replacementPlan, resolveAsset, setAssetLead, setAssetLoop, setAssetsLoop, setPitch, setTrack, splitEvents, transitionSelection, ungroupEvents, updateMarkers, getNewTrackDefaults, setNewTrackDefaults, type TrackDefaults, type Clipboard, type ReplacementPlan, type TransitionTarget } from './core/edit.ts';
import { hasLocked, lockedChanges } from './core/locks.ts';
import { addStream, closeGaps, eventsAfter, eventsToEnd, healEvents, missingStream, synchronize, pasteAttributes, setSwitch, type AttributeId, type SwitchValues } from './core/switches.ts';
import { addSubclip, counterpart, freeName, insertSubclip, rangeOfEvent, subclipById } from './core/subclips.ts';
import { activeEvents } from './core/timeline.ts';
import { normalizeGain, peakOf } from './audio/normalize.ts';
import { makeCompositingChild, makeCompositingParent, type CompositeMode, COMPOSITE_LABELS } from './core/compositing.ts';
import { EFFECT_INFO, type EffectKind, type EffectParams } from './core/effects.ts';
import { AUDIO_EFFECT_INFO, TRACK_AUDIO_FX, createAudioEffect, type AudioEffectKind } from './core/audioEffects.ts';
import { GENERATOR_INFO, type GeneratorKind } from './core/generators.ts';
import type { Params } from './core/params.ts';
import type { Affine } from './core/motion.ts';
import { FORMAT_VERSION, parseProjectFile, serializeProject, validateProject, validateTrackDefaults, type SessionInfo } from './core/projectFile.ts';
import { TRANSITION_INFO, type TransitionSpec } from './core/transitions.ts';
import { TICKS_PER_SECOND, floorToFrame, snapToFrame, stepFrames, type Ticks } from './core/time.ts';
import { PcmCache } from './audio/pcm.ts';
import { PitchCache, workerBackend } from './audio/pitch.ts';
import { EventFxCache } from './audio/eventFx.ts';
import { FrameProvider } from './media/frames.ts';
import { MediaLibrary, closeMedia, physicalKey, probeFile, ImportError, type LoadedMedia, type ProbedMedia } from './media/library.ts';
import { Compositor } from './render/compositor.ts';
import { failureText } from './render/programs.ts';
import { drawnName } from './render/names.ts';
import { buildFrame } from './engine/frame.ts';
import { Player } from './engine/player.ts';
import { onStoredElsewhere, store, requestPersistence, setStorageFailureHandler, storageStatus } from './persist/store.ts';
import { DEFAULT_PREFS, prefsRecord, validPrefs, type Prefs, type StoredPrefs } from './persist/prefs.ts';
import { applyAppearance } from './ui/theme.ts';
import { rippleDelete, rippleInsert, rippleTrim, type RippleScope } from './core/ripple.ts';
import { readVeg } from './core/veg/read.ts';
import { importVeg, type ImportReport } from './core/veg/import.ts';
import { originalImport } from './core/veg/current.ts';
import type { SelectionAnchor } from './core/selection.ts';

export const APP_VERSION = '0.3.4';

export type { PreviewQuality, Prefs } from './persist/prefs.ts';
export { DEFAULT_PREFS } from './persist/prefs.ts';

const bypassed = new WeakMap<Project, Project>();

/**
 * `p` with every audio effect bypassed, on tracks and on events (cached per project). Event pitch,
 * playback rate, gain, fades and channels are the events' own properties and stay.
 */
function withoutAudioFx(p: Project): Project {
  let out = bypassed.get(p);
  if (!out) {
    const off = <F extends { bypass: boolean }>(chain: F[]) => chain.map((fx) => ({ ...fx, bypass: true }));
    out = {
      ...p,
      tracks: p.tracks.map((t) => {
        if (t.type !== 'audio') return t;
        const events = t.events.some((e) => e.type === 'audio' && e.effects?.some((fx) => !fx.bypass)) ? t.events.map((e) => (e.type === 'audio' && e.effects?.length ? { ...e, effects: off(e.effects) } : e)) : t.events;
        const audioEffects = t.audioEffects?.some((fx) => !fx.bypass) ? off(t.audioEffects) : t.audioEffects;
        return events === t.events && audioEffects === t.audioEffects ? t : { ...t, events, ...(audioEffects ? { audioEffects } : {}) };
      }),
      // 0.2.4: Master FX too (the faders, mute and automation are not effects and stay).
      ...(p.master?.effects?.some((fx) => !fx.bypass) ? { master: { ...p.master, effects: off(p.master.effects) } } : {}),
    };
    bypassed.set(p, out);
  }
  return out;
}

/**
 * Picture in Picture whose handles the preview shows (0.2.5): the one in the open effect window.
 * Dragging a handle edits the same parameters through the same transaction as typing them.
 */
export interface PipTarget {
  /** The settings at the cursor and the picture they are fractions of; null where it shows nothing (bypassed, the cursor outside). */
  read: () => { params: Params; size: [number, number]; toFrame: Affine } | null;
  edit: (label: string, patch: Params, final: boolean) => void;
  cancel: () => void;
}

/**
 * A pick on the Video Preview that an effect window waits for (0.3.3: Color Corrector (Secondary)'s
 * eyedroppers and Select effect range). While one waits, the preview's clicks go to it: one point, or
 * (`range`) a point or a rectangle dragged. The points are the project frame's pixels.
 */
export interface PickTarget {
  mode: 'point' | 'range';
  /** What the preview says while it waits. */
  hint: string;
  done: (from: [number, number], to: [number, number]) => void;
  /** Esc on the preview, another pick, or the window closing. */
  cancel: () => void;
}

/** A change a window proposes before it is applied: a function of the committed project. */
export interface Proposal {
  owner: object;
  label: string;
  apply: (p: Project) => Project;
}

/** What the undo list calls each switch. */
const SWITCH_NAMES: Readonly<Record<keyof SwitchValues, string>> = { mute: 'Mute event', locked: 'Lock event', loop: 'Loop event', invertPhase: 'Invert phase', normalize: 'Normalize', reduceInterlace: 'Reduce interlace flicker', keepAspect: 'Maintain aspect ratio', undersample: 'Undersample rate' };

export interface Notice {
  id: number;
  text: string;
  kind: 'info' | 'warn' | 'error';
  actions?: { label: string; run: () => void }[];
  sticky?: boolean;
}

export class App {
  readonly history = new History<Project>(createProject());
  readonly library = new MediaLibrary();
  readonly frames = new FrameProvider(this.library);
  readonly pcm = new PcmCache(this.library);
  readonly pitchRuns = new PitchCache(this.library, this.pcm, workerBackend);
  /** Audio Event FX processing (0.2.1). */
  readonly eventFx = new EventFxCache(this.library, workerBackend);
  readonly compositor: Compositor;
  readonly player: Player;
  selection = new Set<Id>();
  /** Where Shift+click ranges start: the track and time span of the last clicked event (selection-only state). */
  selectionAnchor: SelectionAnchor | null = null;
  /** Track that receives pastes and inserts. */
  activeTrack: Id | null = null;
  clipboard: Clipboard | null = null;
  prefs: Prefs = { ...DEFAULT_PREFS };
  fileName = 'Untitled.sbx';
  fileHandle: FileSystemFileHandle | null = null;
  /** Increments whenever another project replaces this one. */
  session = 0;
  /** True while a render is running. */
  exporting = false;
  /** Set just before a reload the person agreed to (update notice), so the page does not ask a second time. */
  leaving = false;
  notices: Notice[] = [];
  /** The "media not connected" notice, dismissed once everything is linked. */
  missingNotice: number | null = null;
  /** Display size of the preview canvas in device pixels, for 'auto' quality. */
  previewPixels: [number, number] = [960, 540];
  /** Before/after Video Output FX in the preview (0.2.4): the left share shown without them; 0 is off. Session only, never saved, never rendered. */
  compareSplit = 0;
  /** Display size of the External Video Preview, when it is open (Auto quality serves the larger of the two). */
  externalPixels: () => [number, number] | null = () => null;
  /**
   * The timeline's time selection [start, end) in ticks: editing-session
   * information, independent of event selection; it never changes the
   * project (no undo step) and is saved with it as session information.
   */
  timeSelection: [Ticks, Ticks] | null = null;
  /** Playback repeats the time selection. */
  loopPlayback = false;
  /** Format version of the file the project was opened from (older files are not silently overwritten). */
  openedVersion = FORMAT_VERSION;
  private proposal: Proposal | null = null;
  /** The proposal applied to the committed project it was computed from. */
  private proposed: { base: Project; result: Project } | null = null;
  /** The open effect window's Picture in Picture, for the preview's handles. */
  pipTarget: PipTarget | null = null;
  /** The pick the preview's clicks go to (0.3.3); null when none waits. */
  pickTarget: PickTarget | null = null;
  private listeners = new Set<() => void>();
  private pending = false;
  private autosaveTimer = 0;
  private noticeId = 0;
  private offeredMatch = false;
  /** The project as last saved to (or opened from) a file; null when never saved in this form. */
  private savedProject: Project | null;

  /** Fields of the stored preferences this version does not know (a newer SandBox's), written back unchanged. */
  private prefsUnknown: Record<string, unknown> = {};
  private prefsSchema = 1;
  /** Other tabs of this site hear preference changes, so one tab's settings never overwrite another's later. */
  private prefsChannel: BroadcastChannel | null = null;

  /**
   * `initial` holds what was read from storage before the workspace was built (main.ts), so no
   * preference arrives after the person may already have changed it.
   */
  constructor(previewCanvas: HTMLCanvasElement, initial?: { prefs?: StoredPrefs; trackDefaults?: unknown; newProjectSettings?: unknown }) {
    if (initial?.prefs) {
      this.prefs = initial.prefs.prefs;
      this.prefsUnknown = initial.prefs.unknown;
      this.prefsSchema = initial.prefs.schema;
    }
    grouping.ignored = this.prefs.ignoreGrouping;
    if (initial?.trackDefaults) setNewTrackDefaults(validateTrackDefaults(initial.trackDefaults));
    // Only settings that pass the project file's own validation.
    try { if (initial?.newProjectSettings) this.newSettings = validateProject({ settings: initial.newProjectSettings, assets: {}, tracks: [] }).settings; } catch { /* ignore stale preferences */ }
    onStoredElsewhere('trackDefaults', () => void store.loadPref<unknown>('trackDefaults').then((d) => { setNewTrackDefaults(validateTrackDefaults(d ?? {})); this.changed(); }).catch(() => {}));
    onStoredElsewhere('newProjectSettings', () => void store.loadPref<unknown>('newProjectSettings').then((v) => {
      try { this.newSettings = v ? validateProject({ settings: v, assets: {}, tracks: [] }).settings : null; } catch { this.newSettings = null; }
      this.changed();
    }).catch(() => {}));
    setStorageFailureHandler((what, message) => this.notify(
      what === 'autosave' ? `Autosave could not be written (${message}). Save the project to a file to keep your work.`
        : `${what === 'settings' ? 'Settings' : 'Media connections'} could not be stored in this browser (${message}). They apply until this page is closed.`, 'warn', undefined, true));
    if (typeof BroadcastChannel !== 'undefined') {
      this.prefsChannel = new BroadcastChannel('sandbox-prefs');
      // Another tab changed some settings: take exactly those (validated), and store the result, so
      // two tabs changing different settings at once both keep both.
      this.prefsChannel.onmessage = (e: MessageEvent) => {
        const patch = validPrefs((e.data as { patch?: unknown })?.patch);
        if (!Object.keys(patch).length) return;
        const before = this.prefs;
        this.prefs = { ...this.prefs, ...patch };
        void store.savePref('prefs', prefsRecord(this.prefs, this.prefsUnknown, this.prefsSchema)).catch(() => {});
        this.prefsChanged(before);
      };
    }
    this.compositor = new Compositor(previewCanvas);
    this.compositor.onLost = () => this.notify('The graphics context was lost; waiting for the browser to restore it.', 'warn');
    this.compositor.onRestored = () => { this.notify('Graphics restored.'); this.player.requestRender(); };
    this.compositor.onMissing = (what, failure) => {
      this.logError(`shader: ${failureText(failure)}`);
      this.notify(`This device's graphics driver cannot draw ${drawnName(what)}. The preview leaves it out; a render of this project here stops and says so instead of leaving it out. Help › Report a Bug has the details that help fix it.`, 'warn', [{ label: 'Try again', run: () => this.retryGraphics() }], true);
    };
    this.compositor.onFailed = () => { this.logError(`shader: ${failureText(this.compositor.failure!)}`); this.changed(); };
    this.player = new Player({
      project: () => this.playProject(this.viewProject),
      metronome: () => (this.prefs.metronome ? { volume: this.prefs.metronomeVolume, accent: this.prefs.metronomeAccent } : null),
      monitor: () => ({ mono: this.prefs.monitorMono, dim: this.prefs.monitorDim ? 10 ** (this.prefs.dimDb / 20) : 1 }),
      trackMeters: () => this.prefs.audioTrackMeters,
      compare: () => this.compareSplit,
      library: this.library,
      frames: this.frames,
      pcm: this.pcm,
      pitch: this.pitchRuns,
      fx: this.eventFx,
      compositor: this.compositor,
      scale: () => this.previewScale(),
      loop: () => (this.loopPlayback ? this.timeSelection : null),
    });
    this.savedProject = this.history.present;
    this.player.onTime = () => this.changed();
    this.player.onState = () => this.changed();
    this.player.onProblem = (message) => this.notify(message, 'error');
    this.library.onChange = () => this.changed();
  }

  get project(): Project {
    return this.history.present;
  }

  /**
   * Set Default Track Properties: the chosen settings of `trackId` become what
   * new tracks of its type start with (application level, stored; existing
   * tracks do not change). Unchecked items go back to SandBox's defaults.
   */
  setTrackDefaults(trackId: Id, use: { volume?: boolean; panType?: boolean; compositeMode?: boolean; trackFx?: boolean }): void {
    const t = this.project.tracks.find((x) => x.id === trackId);
    if (!t) return;
    const d = getNewTrackDefaults();
    if (t.type === 'audio') {
      d.audio = {};
      if (use.volume) d.audio.volume = t.volume;
      if (use.panType) d.audio.panType = t.panType ?? 'balance-0';
      if (use.trackFx && t.audioEffects?.length) d.audio.audioEffects = structuredClone(t.audioEffects);
      if (!Object.keys(d.audio).length) delete d.audio;
    } else {
      d.video = {};
      if (use.compositeMode) d.video.compositeMode = t.compositeMode ?? 'source-alpha';
      if (use.trackFx && t.videoEffects?.length) d.video.videoEffects = structuredClone(t.videoEffects);
      if (!Object.keys(d.video).length) delete d.video;
    }
    setNewTrackDefaults(d);
    void store.savePref('trackDefaults', d).catch(() => {});
    this.changed();
  }

  /** Default Track Properties back to SandBox's own (Settings › Import & Rendering). */
  resetTrackDefaults(): void {
    setNewTrackDefaults({});
    void store.savePref('trackDefaults', {}).catch(() => {});
    this.changed();
  }

  get trackDefaults(): TrackDefaults {
    return getNewTrackDefaults();
  }

  /** What playback and renders hear: `p`, without its audio effects while Bypass All Audio FX is on. */
  playProject(p: Project): Project {
    return this.prefs.bypassAudioFx ? withoutAudioFx(p) : p;
  }

  /**
   * What the preview, playback and timeline show: the committed project, or
   * the proposal applied to it while Live Preview is on. Saving, autosave,
   * undo, rendering and snapshots use `project`.
   */
  get viewProject(): Project {
    const pr = this.proposal;
    if (!pr || !this.prefs.livePreview) return this.project;
    if (this.proposed?.base !== this.project) {
      try {
        const result = pr.apply(this.project);
        // A change to a locked event is not shown either; applying it says why.
        this.proposed = { base: this.project, result: lockedChanges(this.project, result).length ? this.project : result };
      } catch (e) {
        // The proposal no longer applies to the project as it is now (e.g. its event was deleted).
        console.warn('Proposal withdrawn', e);
        this.proposal = null;
        this.proposed = null;
        return this.project;
      }
    }
    return this.proposed.result;
  }

  /** Whether `owner` has a proposal showing (or pending while Live Preview is off). */
  hasProposal(owner?: object): boolean {
    return !!this.proposal && (!owner || this.proposal.owner === owner);
  }

  /** Shows a proposed change (replacing any other proposal) without committing it. */
  propose(owner: object, label: string, apply: (p: Project) => Project): void {
    this.proposal = { owner, label, apply };
    this.proposed = null;
    this.player.requestRender();
    this.changed();
  }

  /** Discards `owner`'s proposal (Cancel, Esc, closing a window). */
  withdraw(owner: object): void {
    if (this.proposal?.owner !== owner) return;
    this.proposal = null;
    this.proposed = null;
    this.player.requestRender();
    this.changed();
  }

  /** Commits `owner`'s proposal as one undo step; true when it changed the project. */
  applyProposal(owner: object): boolean {
    const pr = this.proposal;
    if (!pr || pr.owner !== owner) return false;
    this.proposal = null;
    this.proposed = null;
    let failed = false;
    const changed = this.edit(pr.label, (p) => {
      try { return pr.apply(p); } catch (e) { failed = true; this.notify(`${pr.label} could not be applied: ${(e as Error).message}`, 'error'); return p; }
    });
    if (!changed && !failed) { this.player.requestRender(); this.changed(); }
    return changed;
  }

  get time(): Ticks {
    return this.player.time();
  }

  /** Whether the project has changes not written to its file, including imports and settings in an empty project. */
  get dirty(): boolean {
    return this.project !== this.savedProject;
  }

  /** Records that `project`, serialized during `session`, reached the file `handle`. Newer edits stay unsaved. */
  markSaved(project: Project, session: number, handle: FileSystemFileHandle | null, name: string): void {
    if (session !== this.session) return;
    this.savedProject = project;
    this.fileHandle = handle;
    this.fileName = name;
    this.changed();
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Schedules one workspace refresh for the next animation frame. */
  changed(): void {
    if (this.pending) return;
    this.pending = true;
    requestAnimationFrame(() => {
      this.pending = false;
      for (const fn of this.listeners) fn();
    });
  }

  previewScale(): number {
    const { width, height } = this.viewProject.settings;
    const q = this.prefs.previewQuality;
    if (q === 'full') return 1;
    if (q === 'half') return 0.5;
    if (q === 'quarter') return 0.25;
    const ext = this.externalPixels();
    const px = ext ? [Math.max(ext[0], this.previewPixels[0]), Math.max(ext[1], this.previewPixels[1])] : this.previewPixels;
    const fit = Math.min(px[0] / width, px[1] / height);
    return Math.min(1, Math.max(0.25, fit));
  }

  setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
    this.setPrefs({ [key]: value } as Partial<Prefs>);
  }

  /** Several preferences at once (Settings resets, profiles, restored backups): one write, one notice to other tabs. */
  setPrefs(patch: Partial<Prefs>): void {
    const before = this.prefs;
    this.prefs = { ...this.prefs, ...patch };
    void store.savePref('prefs', prefsRecord(this.prefs, this.prefsUnknown, this.prefsSchema)).catch(() => {});
    try { this.prefsChannel?.postMessage({ patch }); } catch { /* the channel is closed when the page goes away */ }
    this.prefsChanged(before);
  }

  /** What a change of preferences does besides being read where it is used. */
  private prefsChanged(before: Prefs): void {
    const now = this.prefs;
    grouping.ignored = now.ignoreGrouping;
    const look = now.accent !== before.accent || now.theme !== before.theme || now.background !== before.background;
    if (look || now.density !== before.density) applyAppearance(now);
    if (now.previewQuality !== before.previewQuality || now.livePreview !== before.livePreview || now.bypassAudioFx !== before.bypassAudioFx || look) this.player.requestRender();
    this.changed();
  }

  /** Whether preferences and recovery can be kept in this browser, for Settings and the Welcome window. */
  get storageProblem(): string | null {
    return storageStatus.unavailable ? `This browser's storage is not available (${storageStatus.unavailable}): settings, recent projects and autosave last only until the page is closed.` : null;
  }

  /** The last errors shown or thrown this session, for a bug report's diagnostics (the person reviews them before sharing). */
  readonly errorLog: { at: number; text: string }[] = [];
  /** Names of every file this session opened, imported or tried to (a bug report's diagnostics leave them out). */
  readonly fileNames = new Set<string>();

  logError(text: string): void {
    this.errorLog.push({ at: Date.now(), text: text.slice(0, 500) });
    if (this.errorLog.length > 20) this.errorLog.shift();
  }

  notify(text: string, kind: Notice['kind'] = 'info', actions?: Notice['actions'], sticky = false): number {
    const id = ++this.noticeId;
    if (kind !== 'info') this.logError(`${kind}: ${text}`);
    this.notices = [...this.notices.slice(-4), { id, text, kind, actions, sticky: sticky || !!actions }];
    if (!sticky && !actions) setTimeout(() => this.dismiss(id), kind === 'error' ? 9000 : 5000);
    this.changed();
    return id;
  }

  /** Asks the graphics driver once more for what it refused (0.3.4). */
  retryGraphics(): void {
    this.compositor.retry();
    this.player.requestRender();
    this.changed();
  }

  /** Notices that offer an edit of the open project. */
  private offers: number[] = [];

  dismiss(id: number): void {
    this.notices = this.notices.filter((n) => n.id !== id);
    this.changed();
  }

  // Editing

  private afterEdit(): void {
    // Undo and redo of a replacement change which file an entry reads.
    this.library.sync(this.project.assets);
    // Selection may reference deleted events.
    for (const id of [...this.selection]) if (!findEvent(this.project, id)) this.selection.delete(id);
    if (this.activeTrack && !this.project.tracks.some((t) => t.id === this.activeTrack)) this.activeTrack = null;
    this.scheduleAutosave();
    this.player.requestRender();
    this.changed();
  }

  /**
   * `next`, or the project as it is where that would change a locked event (0.3.4, `core/locks.ts`):
   * said once for a gesture, then quietly for as long as it lasts.
   */
  private unlocked(next: Project, before: Project = this.project): Project {
    if (!hasLocked(before)) return next;
    const ids = lockedChanges(before, next);
    if (!ids.length) { this.lockSaid = 0; return next; }
    if (performance.now() - this.lockSaid > 3000) {
      const name = (id: Id) => { const e = findEvent(before, id)?.event; return e?.source.kind === 'media' ? before.assets[e.source.assetId]?.name ?? 'an event' : 'an event'; };
      this.notify(`Not done: it would change ${ids.length === 1 ? `a locked event (${name(ids[0])})` : `${ids.length} locked events`}. Unlock ${ids.length === 1 ? 'it' : 'them'} first (Switches in the event's menu).`, 'warn', [{ label: ids.length === 1 ? 'Show It' : 'Show Them', run: () => this.select(ids) }]);
    }
    this.lockSaid = performance.now();
    return before;
  }
  private lockSaid = 0;

  /** `media`: what changes is a media entry, which locked events may read as well as others. */
  edit(label: string, fn: (p: Project) => Project, media = false): boolean {
    if (this.history.inTransaction) return false;
    const next = fn(this.project);
    const changed = this.history.commit(media ? next : this.unlocked(next), label);
    if (changed) this.afterEdit();
    return changed;
  }

  begin(): void {
    if (!this.history.inTransaction) this.history.begin();
  }

  update(next: Project): void {
    if (!this.history.inTransaction) return;
    this.history.update(this.unlocked(next, this.history.start));
    this.player.requestRender();
    this.changed();
  }

  end(label: string): void {
    if (!this.history.inTransaction) return;
    if (this.history.end(label)) this.afterEdit();
    else this.changed();
  }

  cancel(): void {
    this.history.cancel();
    this.player.requestRender();
    this.changed();
  }

  undo(): void {
    if (this.history.undo()) this.afterEdit();
  }

  redo(): void {
    if (this.history.redo()) this.afterEdit();
  }

  // Selection

  select(ids: Iterable<Id>, additive = false): void {
    const set = expandGroups(this.project, ids);
    if (!additive) this.selection = set;
    else for (const id of set) this.selection.add(id);
    this.changed();
  }

  toggleSelect(id: Id): void {
    const set = expandGroups(this.project, [id]);
    const on = !this.selection.has(id);
    for (const x of set) if (on) this.selection.add(x); else this.selection.delete(x);
    this.changed();
  }

  clearSelection(): void {
    if (!this.selection.size) return;
    this.selection = new Set();
    this.changed();
  }

  selectedEvents(): TimelineEvent[] {
    const out: TimelineEvent[] = [];
    for (const t of this.project.tracks) for (const e of t.events) if (this.selection.has(e.id)) out.push(e);
    return out;
  }

  /** The video event the inspector and preview handles edit: the first selected video event. */
  focusEvent(): { event: TimelineEvent; track: Track } | null {
    for (const t of this.project.tracks) for (const e of t.events) if (this.selection.has(e.id) && e.type === 'video') return { event: e, track: t };
    return null;
  }

  // Transport

  seek(t: Ticks): void {
    this.player.seek(Math.max(0, Math.round(t)));
    this.changed();
  }

  /** Stop: ends playback (or a start still preparing) and returns the cursor to where it started; nothing while stopped. */
  stopPlayback(): void {
    if (!this.player.active) return;
    const back = this.player.startedAt;
    this.player.pause();
    this.seek(back);
  }

  /** The Space bar: starts playback, or ends it as Settings › Space bar during playback says (pause, or stop and return). */
  togglePlayback(): void {
    if (!this.player.active) void this.player.play();
    else if (this.prefs.spaceAction === 'stop') this.stopPlayback();
    else this.player.pause();
  }

  step(frames: number): void {
    if (this.player.active) this.player.pause();
    this.seek(stepFrames(this.player.position, frames, this.project.settings.rate));
  }

  // Commands

  split(): void {
    // With nothing selected every event under the cursor is split, except the locked ones.
    const ids = this.selection.size ? [...this.selection] : hasLocked(this.project) ? this.project.tracks.flatMap((t) => activeEvents(t, this.time)).filter((e) => !e.locked).map((e) => e.id) : null;
    let right: Id[] = [];
    this.edit('Split', (p) => {
      const r = splitEvents(p, ids, this.time);
      right = r.rightIds;
      return r.project;
    });
    if (right.length && this.selection.size) this.select(right);
  }

  // Switches, healing, gaps and attributes (0.3.4)

  /** Sets a switch on the selected events it is for (one undo step). */
  setSwitch<K extends keyof SwitchValues>(key: K, value: SwitchValues[K], ids: readonly Id[] = [...this.selection]): void {
    const on = value === true ? '' : value === false ? ' off' : '';
    this.edit(`${SWITCH_NAMES[key]}${on}`, (p) => setSwitch(p, ids, key, value));
  }

  private normalizing: AbortController | null = null;

  /** Measures and applies Normalize to the selected audio events, or turns it off. A later call takes the place of one still measuring. */
  async normalize(on: boolean, ids: readonly Id[] = this.selectedAudio()): Promise<void> {
    this.normalizing?.abort();
    if (!on) { this.setSwitch('normalize', null, ids); return; }
    const want = new Set(ids);
    const events = this.project.tracks.flatMap((t) => t.events).filter((e): e is AudioEvent => e.type === 'audio' && want.has(e.id));
    if (!events.length) { this.notify('Select one or more audio events first.', 'warn'); return; }
    const session = this.session;
    const stop = (this.normalizing = new AbortController());
    const note = events.length > 3 ? this.notify(`Measuring ${events.length} events…`, 'info', [{ label: 'Stop', run: () => stop.abort() }]) : null;
    const gains = new Map<Id, number>();
    const offline = new Set<string>();
    let silent = 0;
    // Copies of one part of one file are measured once.
    const seen = new Map<string, number>();
    try {
      for (const e of events) {
        const a = this.project.assets[e.source.assetId];
        if (!a) continue;
        const key = [a.id, ...sourceRange(e), e.channels ?? '', JSON.stringify(eventSoundLoop(a, e))].join('|');
        let peak = seen.get(key);
        if (peak === undefined) {
          try { peak = await peakOf(this.pcm, a, e, stop.signal); } catch (err) { if (stop.signal.aborted) throw err; offline.add(a.name); continue; }
          seen.set(key, peak);
        }
        if (peak <= 0) silent++;
        gains.set(e.id, normalizeGain(peak));
      }
    } catch { return; } finally { if (note !== null) this.dismiss(note); if (this.normalizing === stop) this.normalizing = null; }
    if (stop.signal.aborted || session !== this.session) return;
    if (gains.size) this.edit(gains.size > 1 ? `Normalize ${gains.size} events` : 'Normalize', (p) => setSwitch(p, [...gains.keys()], 'normalize', gains));
    if (offline.size) this.notify(`Not measured, because the media is offline or cannot be decoded here: ${[...offline].slice(0, 3).join(', ')}${offline.size > 3 ? ', …' : ''}.`, 'warn');
    if (silent) this.notify(`${silent === 1 ? 'One event is' : `${silent} events are`} silent: nothing to bring up.`);
  }

  heal(): void {
    let r: ReturnType<typeof healEvents> | null = null;
    this.edit('Heal split', (p) => (r = healEvents(p, this.selection)).project);
    const got = r as ReturnType<typeof healEvents> | null;
    if (!got?.joined) this.notify(got?.why ? `Nothing to join: ${got.why}.` : 'Select the pieces to join: events that touch on one track and go on in their source.', 'warn');
  }

  closeGaps(): void {
    let n = 0;
    this.edit('Close gaps', (p) => { const r = closeGaps(p, this.selection); n = r.closed; return r.project; });
    if (!n) this.notify(this.selection.size > 1 ? 'There are no gaps among the selected events.' : 'Select the events to bring together.', 'warn');
  }

  selectToEnd(): void { this.select(eventsToEnd(this.project, this.selection)); }
  selectAfterCursor(): void { this.select(eventsAfter(this.project, this.time)); }

  /** Pastes the chosen attributes of the copied events onto the selection. */
  pasteAttributes(which: ReadonlySet<AttributeId>): void {
    if (!this.edit('Paste event attributes', (p) => pasteAttributes(p, this.clipboard, this.selection, which, newId))) this.notify('Nothing was pasted: copy an event of the same type (video or audio) first, and choose what to take from it.', 'warn');
  }

  /** Adds the stream an event's file has beside the one it plays, linked and in step with it. */
  addStream(id: Id): void {
    let added: Id | null = null;
    this.edit('Add missing stream', (p) => {
      const e = findEvent(p, id)?.event;
      const type = e && missingStream(p, e);
      if (!type) return p;
      const q = p.tracks.some((t) => t.type === type) ? p : addTrack(p, type, type === 'video' ? 0 : p.tracks.length).project;
      const r = addStream(q, id, (t, x) => counterpart(q, t, x), newId);
      added = r?.id ?? null;
      return r?.project ?? p;
    });
    if (added) this.select([added, id]);
    else this.notify('There is no other stream to add: the file has none, or a linked event plays it already.', 'warn');
  }

  synchronize(slip: boolean): void {
    if (!this.edit(slip ? 'Synchronize by slipping' : 'Synchronize by moving', (p) => synchronize(p, this.selection, slip))) this.notify('Nothing to synchronize: the selected events are in step with the events they are linked with, or have none that plays the same file at the same speed.');
  }

  // Subclips (0.3.4)

  /** Makes a subclip of what an event plays; the timeline is not changed. Returns its id. */
  createSubclip(event: TimelineEvent, name?: string): Id | null {
    const range = rangeOfEvent(this.project, event);
    if (!range) { this.notify('A subclip is a part of a video or audio file: this event has none (a still, generated media, or a place past the end of its file).', 'warn'); return null; }
    const a = this.project.assets[range.assetId];
    // Linked picture and sound of one file: a subclip of both.
    const both = event.groupId && this.project.tracks.some((t) => t.events.some((e) => e.groupId === event.groupId && e.type !== event.type && e.source.kind === 'media' && e.source.assetId === a.id && e.start === event.start));
    let id: Id | null = null;
    this.edit('Create subclip', (p) => { const r = addSubclip(p, { ...range, ...(both ? { stream: undefined } : {}), name: freeName(p, name ?? `${entryName(a).replace(/\.[^.]+$/, '')} part`) }); id = r?.id ?? null; return r?.project ?? p; });
    if (id) this.notify(`Subclip "${subclipById(this.project, id)?.name}" is in Project Media. The timeline was not changed.`);
    return id;
  }

  insertSubclip(id: Id, at: Ticks, videoTrack?: Id | null, audioTrack?: Id | null): void {
    let ids: Id[] = [];
    const scope = this.ripple;
    this.edit('Add subclip to timeline', (p) => {
      const r = insertSubclip(p, id, at, videoTrack, audioTrack);
      ids = r.ids;
      return scope ? rippleInsert(r.project, ids, scope) : r.project;
    });
    if (ids.length) this.select(ids);
  }

  /** The ripple scope while Auto Ripple is on, else null. */
  get ripple(): RippleScope | null {
    return this.prefs.autoRipple ? this.prefs.rippleScope : null;
  }

  deleteSelection(): void {
    if (!this.selection.size) return;
    const scope = this.ripple;
    this.edit(scope ? 'Delete (ripple)' : 'Delete', (p) => (scope ? rippleDelete(p, this.selection, scope) : deleteEvents(p, this.selection)));
  }

  /** Trim Start / Trim End (Alt+[ / Alt+]): the selected events under the cursor start or end there. */
  trimToCursor(edge: 'start' | 'end'): void {
    const t = this.time;
    const hit = this.selectedEvents().filter((e) => e.start < t && t < e.start + e.length);
    if (!hit.length) { this.notify(this.selection.size ? 'The cursor is not inside a selected event.' : 'Select the events to trim first.', 'warn'); return; }
    const scope = this.ripple;
    this.edit(edge === 'start' ? 'Trim start' : 'Trim end', (p) => {
      let q = p;
      for (const e of hit) {
        const cur = findEvent(q, e.id)?.event;
        if (!cur) continue;
        const d = edge === 'start' ? t - cur.start : t - (cur.start + cur.length);
        if (d) q = scope ? rippleTrim(q, [cur.id], edge, d, scope) : trimEvents(q, [cur.id], edge, d);
      }
      return q;
    });
  }

  copy(): void {
    this.clipboard = copyEvents(this.project, this.selection);
    this.changed();
  }

  cut(): void {
    this.copy();
    const scope = this.ripple;
    this.edit(scope ? 'Cut (ripple)' : 'Cut', (p) => (scope ? rippleDelete(p, this.selection, scope) : deleteEvents(p, this.selection)));
  }

  paste(): void {
    const clip = this.clipboard;
    if (!clip) return;
    let ids: Id[] = [];
    const scope = this.ripple;
    this.edit(scope ? 'Paste (ripple)' : 'Paste', (p) => {
      const r = pasteEvents(p, clip, this.time);
      ids = r.ids;
      return scope ? rippleInsert(r.project, ids, scope) : r.project;
    });
    this.select(ids);
  }

  duplicate(): void {
    if (!this.selection.size) return;
    let ids: Id[] = [];
    this.edit('Duplicate', (p) => {
      const r = duplicateEvents(p, this.selection);
      ids = r.ids;
      return r.project;
    });
    this.select(ids);
  }

  group(): void {
    this.edit('Group', (p) => groupEvents(p, this.selection));
  }

  ungroup(): void {
    this.edit('Ungroup', (p) => ungroupEvents(p, this.selection));
  }

  selectAll(): void {
    this.select(this.project.tracks.flatMap((t) => t.events.map((e) => e.id)));
  }

  /**
   * Adds an effect as one undo step. With no `target`, or a `target` that is
   * selected, every selected video event gets it (each its own instance); an
   * unselected `target` gets it alone and becomes the selection. Audio events
   * never get video effects. Returns the event to show in Event FX and the
   * effect added to it.
   */
  addEffect(kind: EffectKind, target?: Id, params?: Partial<EffectParams>): { eventId: Id; fxId: Id } | null {
    const videoSelected = this.selectedEvents().filter((e) => e.type === 'video').map((e) => e.id);
    const alone = target !== undefined && !this.selection.has(target);
    const ids = alone ? [target] : videoSelected;
    if (!ids.length) { this.notify('Select one or more video events first.', 'warn'); return null; }
    let added = new Map<Id, Id>();
    this.edit(ids.length > 1 ? `Add ${EFFECT_INFO[kind].name} to ${ids.length} events` : `Add ${EFFECT_INFO[kind].name}`, (p) => {
      const r = addEffect(p, ids, kind, params);
      added = r.added;
      return r.project;
    });
    if (alone) this.select([target]);
    const eventId = target && added.has(target) ? target : this.focusEvent()?.event.id ?? ids[0];
    const fxId = added.get(eventId);
    return fxId ? { eventId, fxId } : null;
  }

  /** Adds an effect to the end of an audio track's Track FX (0.3.4): its events together, not each on its own. Returns the effect's id. */
  addTrackAudioEffect(kind: AudioEffectKind, trackId: Id, params?: Params): Id | null {
    const t = this.project.tracks.find((x) => x.id === trackId);
    if (t?.type !== 'audio' || !TRACK_AUDIO_FX.includes(kind)) return null;
    const fx = createAudioEffect(kind, params);
    const name = AUDIO_EFFECT_INFO[kind].name;
    this.edit(`Add ${name} to the track`, (p) => setTrack(p, trackId, { audioEffects: [...(t.audioEffects ?? []), fx] }));
    this.notify(`${name} added to the Track FX of ${t.name || 'the audio track'}: it changes everything on that track.`);
    return fx.id;
  }

  /**
   * Adds an audio effect to the end of the Audio Event FX of the selected audio events (or of
   * `target` alone when it is not selected; same rule as `addEffect`). One undo step. Returns the
   * event to show and the new effect's id there.
   */
  addAudioEffect(kind: AudioEffectKind, target?: Id, params?: Partial<Params>): { eventId: Id; fxId: Id } | null {
    const alone = target !== undefined && !this.selection.has(target);
    const ids = alone ? [target] : this.selectedAudio();
    if (!ids.length) { this.notify('Select one or more audio events first.', 'warn'); return null; }
    const fx = createAudioEffect(kind, params);
    const name = AUDIO_EFFECT_INFO[kind].name;
    this.edit(ids.length > 1 ? `Add ${name} to ${ids.length} events` : `Add ${name}`, (p) => addEventAudioEffects(p, ids, [fx]));
    if (alone) this.select([target]);
    const eventId = target ?? ids[0];
    const e = findEvent(this.project, eventId)?.event;
    const fxId = e?.type === 'audio' ? e.effects?.[e.effects.length - 1]?.id : undefined;
    return fxId ? { eventId, fxId } : null;
  }

  /**
   * Re-evaluate Native Compatibility: native effects the project kept without rendering become
   * SandBox components where SandBox has them now (`core/veg/recover.ts`). One undo step; null
   * when nothing changed.
   */
  /**
   * Sets the pitch of audio events (the Event Pitch entry of the Audio FX
   * organizer): the events' own pitch property, so it never stacks with
   * another pitch stage. Same targeting rule as `addEffect`.
   */
  applyPitch(cents: number, target?: Id): void {
    const alone = target !== undefined && !this.selection.has(target);
    const ids = alone ? [target] : this.selectedAudio();
    if (!ids.length) { this.notify('Select one or more audio events to change their pitch.', 'warn'); return; }
    this.edit(cents ? `Pitch ${formatPitch(cents)}` : 'Reset pitch', (p) => setPitch(p, ids, cents));
    if (alone) this.select([target]);
    this.notify(`${ids.length === 1 ? 'Pitch' : `Pitch of ${ids.length} events`}: ${formatPitch(cents)}`);
  }

  // Generated media and transitions

  /** Places generated media at `at` on `trackId` (or the active video track); one undo step; selects it. */
  insertGenerator(kind: GeneratorKind, params: Params, at: Ticks, trackId?: Id | null): Id | null {
    let id: Id | null = null;
    this.edit(`Insert ${GENERATOR_INFO[kind].name}`, (p) => {
      const r = insertGenerator(p, kind, snapToFrame(Math.max(0, at), p.settings.rate), trackId ?? this.activeTrack, params);
      id = r.id;
      return r.project;
    });
    if (id) this.select([id]);
    return id;
  }

  /** Default length of a transition made from a cut or an edge: one second, on the frame grid. */
  transitionLength(): Ticks {
    return snapToFrame(TICKS_PER_SECOND, this.project.settings.rate);
  }

  /** Applies a dropped transition (see `dropTransition`); returns where it went. */
  dropTransition(spec: TransitionSpec, eventId: Id, t: Ticks): TransitionTarget | null {
    let result: ReturnType<typeof dropTransition> | null = null;
    this.edit(`${TRANSITION_INFO[spec.kind].name} transition`, (p) => {
      result = dropTransition(p, eventId, t, spec, this.transitionLength());
      return result.project;
    });
    const r = result as ReturnType<typeof dropTransition> | null;
    if (r?.note) this.notify(r.note, r.target ? 'info' : 'warn');
    return r?.target ?? null;
  }

  /** Sets the transition of every existing fade of the selected video events (one undo step). */
  transitionSelected(spec: TransitionSpec): void {
    const ids = this.selectedEvents().filter((e) => e.type === 'video').map((e) => e.id);
    if (!ids.length) { this.notify('Select video events, or drag the transition onto an overlap, a cut or an event edge.', 'warn'); return; }
    let count = 0;
    this.edit(`${TRANSITION_INFO[spec.kind].name} transition`, (p) => {
      const r = transitionSelection(p, ids, spec);
      count = r.count;
      return r.project;
    });
    if (!count) this.notify('The selected events have no crossfades or fades yet: drag the transition onto an overlap, a cut or an event edge.', 'warn');
    else this.notify(`${TRANSITION_INFO[spec.kind].name} on ${count} transition${count === 1 ? '' : 's'}.`);
  }

  // Track compositing

  /** A built-in mode; on the track itself it also ends Custom compositing (its compositor is removed; undo restores it). */
  setCompositeMode(trackId: Id, mode: CompositeMode, parent = false): void {
    this.edit(`${parent ? 'Parent composite mode' : 'Compositing mode'}: ${COMPOSITE_LABELS[mode]}`, (p) => setTrack(p, trackId, parent ? { parentMode: mode } : { compositeMode: mode, compositor: undefined }));
  }

  /**
   * Custom compositing (0.2.4): the track's compositor becomes `kind` with `params` over its
   * defaults (the same kind keeps its id and keyframes, its values replaced); null removes it.
   * Video tracks only. Returns the track id when it changed.
   */
  setCompositor(trackId: Id, kind: CompositorKind | null, params?: Params): Id | null {
    const t = this.project.tracks.find((x) => x.id === trackId);
    if (!t || t.type !== 'video') return null;
    if (!kind) {
      if (!t.compositor) return null;
      this.edit('Compositing mode: built-in', (p) => setTrack(p, trackId, { compositor: undefined }));
      return trackId;
    }
    const c = createCompositor(kind, t.compositor?.kind === kind ? t.compositor.id : newId(), params);
    this.edit(`Compositing mode: Custom (${COMPOSITOR_INFO[kind].name})`, (p) => setTrack(p, trackId, { compositor: c }));
    return trackId;
  }

  makeChild(trackId: Id, family = false): void {
    this.edit('Make compositing child', (p) => makeCompositingChild(p, trackId, family));
  }

  makeParent(trackId: Id): void {
    this.edit('Make compositing parent', (p) => makeCompositingParent(p, trackId));
  }

  // Markers

  /** Inserts a marker at `t` (the cursor by default); returns its id. */
  insertMarker(t: Ticks = this.time, name = ''): Id {
    let id = '';
    this.edit('Insert marker', (p) => { const r = addMarker(p, this.place(t), name); id = r.id; return r.project; });
    return id;
  }

  /** Makes a region of the time selection, or of the selected events' span without one; null when there is neither. */
  insertRegion(): Id | null {
    let range = this.timeSelection;
    if (!range && this.selection.size) {
      const all = this.project.tracks.flatMap((t) => t.events).filter((e) => this.selection.has(e.id));
      if (all.length) range = [Math.min(...all.map((e) => e.start)), Math.max(...all.map((e) => e.start + e.length))];
    }
    if (!range || range[1] <= range[0]) { this.notify('Select a time range (drag along the ruler) or events first: R makes a region of it.'); return null; }
    const [a, b] = range;
    let id = '';
    this.edit('Insert region', (p) => { const r = addMarker(p, a, '', b - a); id = r.id; return r.project; });
    return id;
  }

  /** Resizes or moves a region, or makes one of a marker. */
  setRegion(id: Id, time: Ticks, length: Ticks): void {
    this.edit('Change region', (p) => updateMarkers(p, new Map([[id, { time: Math.max(0, time), length }]])));
  }

  renameMarker(id: Id, name: string): void {
    this.edit('Rename marker', (p) => updateMarkers(p, new Map([[id, { name }]])));
  }

  moveMarker(id: Id, time: Ticks): void {
    this.edit('Move marker', (p) => updateMarkers(p, new Map([[id, { time: Math.max(0, time) }]])));
  }

  deleteMarker(...ids: Id[]): void {
    this.edit(ids.length > 1 ? 'Delete markers' : 'Delete marker', (p) => deleteMarkers(p, ids));
  }

  /**
   * A time placed by Quantize to Frames: on the nearest frame boundary when
   * it is on, except for audio-only edits (`video` false) while Free Audio-Only
   * Edits is on; otherwise on the nearest project sample.
   */
  place(t: Ticks, video = true): Ticks {
    const s = this.project.settings;
    if (this.prefs.quantize && (video || !this.prefs.audioOnlyFree)) return snapToFrame(t, s.rate);
    const st = TICKS_PER_SECOND / s.sampleRate;
    return Math.round(t / st) * st;
  }

  // Snapshots

  /**
   * The rendered frame at the cursor, as the committed project renders it
   * (pending previews are not captured): every effect, transition, generator,
   * compositing mode and Output FX, no editing overlays. `scale` 1 is the
   * project's full resolution; `transparent` keeps the frame's alpha instead
   * of black. Returns straight (unpremultiplied) RGBA, top row first.
   */
  /** `internal` (0.3.3): the values effects work on, without a studio-levels project's spread to full range. */
  async captureFrame(scale: number, transparent: boolean, p: Project = this.project, internal = false): Promise<ImageData> {
    const t = floorToFrame(this.time, p.settings.rate);
    const w = Math.max(1, Math.round(p.settings.width * scale));
    const h = Math.max(1, Math.round(p.settings.height * scale));
    const comp = new Compositor(new OffscreenCanvas(w, h));
    try {
      const built = await buildFrame(p, t, this.library, this.frames, 'exact', false, 'snapshot');
      try {
        comp.render(built.tracks, [p.settings.width, p.settings.height], scale, { output: built.output, quality: p.settings.quality, studio: !internal && p.settings.videoLevels === 'studio', transparent, capture: true, strict: true });
      } finally {
        built.release();
      }
      const cap = comp.captured;
      if (!cap) throw new Error('the graphics context could not render the frame');
      const out = new Uint8ClampedArray(cap.data.length);
      for (let i = 0; i < cap.data.length; i += 4) {
        const a = transparent ? cap.data[i + 3] : 255;
        const k = transparent ? (a ? 255 / a : 0) : 1;
        out[i] = Math.min(255, Math.round(cap.data[i] * k));
        out[i + 1] = Math.min(255, Math.round(cap.data[i + 1] * k));
        out[i + 2] = Math.min(255, Math.round(cap.data[i + 2] * k));
        out[i + 3] = a;
      }
      return new ImageData(out, cap.width, cap.height);
    } finally {
      comp.dispose();
    }
  }

  // Time selection and loop playback

  /** Sets the time selection (snapped to frames; empty or reversed ranges clear it). Not an undo step. */
  setTimeSelection(range: [Ticks, Ticks] | null): void {
    let next: [Ticks, Ticks] | null = null;
    if (range) {
      // On frames with Quantize to Frames (as VEGAS places selections), else on samples.
      const a = this.place(Math.max(0, Math.min(range[0], range[1])));
      const b = this.place(Math.max(range[0], range[1]));
      if (b > a) next = [a, b];
    }
    const same = next === this.timeSelection || (next && this.timeSelection && next[0] === this.timeSelection[0] && next[1] === this.timeSelection[1]);
    if (same) return;
    this.timeSelection = next;
    this.player.loopChanged();
    this.scheduleAutosave();
    this.changed();
  }

  setLoopPlayback(on: boolean): void {
    if (this.loopPlayback === on) return;
    this.loopPlayback = on;
    this.player.loopChanged();
    this.changed();
  }

  sessionInfo(): SessionInfo {
    return this.timeSelection ? { timeSelection: this.timeSelection } : {};
  }

  // Pitch

  private pitchNotice: number | null = null;

  /** Selected audio events. */
  selectedAudio(): Id[] {
    return this.selectedEvents().filter((e) => e.type === 'audio').map((e) => e.id);
  }

  /** Transposes every selected audio event by `cents` from its own pitch; `reset` sets them to 0. One undo step. */
  shiftPitch(cents: number, reset = false): void {
    const ids = this.selectedAudio();
    if (!ids.length) { this.notify('Select one or more audio events to change their pitch.', 'warn'); return; }
    const label = reset ? 'Reset pitch' : `Pitch ${cents > 0 ? '+' : ''}${Math.abs(cents) % 100 ? `${cents} cents` : `${cents / 100} semitone${Math.abs(cents) === 100 ? '' : 's'}`}`;
    const changed = this.edit(label, (p) => (reset ? setPitch(p, ids, 0) : adjustPitch(p, ids, cents)));
    const pitches = this.selectedEvents().flatMap((e) => (e.type === 'audio' ? [e.pitch] : []));
    const values = [...new Set(pitches)].map(formatPitch);
    const text = `${ids.length === 1 ? 'Pitch' : `Pitch of ${ids.length} events`}: ${values.length > 3 ? `${values.slice(0, 3).join(', ')}, …` : values.join(', ')}${changed ? '' : ' (at the limit)'}`;
    if (this.pitchNotice !== null) this.dismiss(this.pitchNotice);
    this.pitchNotice = this.notify(text);
  }

  // Media

  /** Imports files; returns the new asset ids. Unsupported files are reported, not fatal. */
  async importFiles(files: File[], handles: (FileSystemFileHandle | null)[] = []): Promise<Id[]> {
    for (const f of files) this.fileNames.add(f.name);
    const session = this.session;
    const ids: Id[] = [];
    const assets: Asset[] = [];
    for (let i = 0; i < files.length; i++) {
      const file = files[i];
      try {
        const { asset, media, warnings } = await probeFile(file);
        if (session !== this.session) { discard(media); return []; }
        // Reuse an existing asset with the same content.
        const same = Object.values(this.project.assets).find((a) => a.fingerprint === asset.fingerprint && a.size === asset.size);
        if (same) {
          if (!this.library.has(same.id) && !assetMismatch(same, asset)) this.attachMedia(same.id, media);
          else discard(media);
          ids.push(same.id);
          continue;
        }
        this.library.attach(asset.id, media, physicalKey(asset) ?? undefined);
        if (handles[i]) void store.saveHandle(asset.id, handles[i]!).catch(() => {});
        assets.push(asset);
        ids.push(asset.id);
        for (const w of warnings) this.notify(w, 'warn');
      } catch (e) {
        this.notify(e instanceof ImportError ? e.message : `${file.name}: could not be imported (${(e as Error).message}).`, 'error');
      }
    }
    if (assets.length) {
      this.edit(assets.length === 1 ? `Import ${assets[0].name}` : `Import ${assets.length} files`, (p) => assets.reduce(addAsset, p));
      this.offerMatchSettings(assets);
      this.player.requestRender();
    }
    return ids;
  }

  /** Suggests matching the project to the first imported video while the timeline is still empty. */
  private offerMatchSettings(assets: Asset[]): void {
    if (this.offeredMatch || projectEnd(this.project) > 0) return;
    const v = assets.find((a) => a.kind === 'video' && a.video && a.video.fps > 0)?.video;
    if (!v) return;
    this.offeredMatch = true;
    const s = this.project.settings;
    const rate = closestRate(v.fps);
    if (v.width === s.width && v.height === s.height && rate.num === s.rate.num && rate.den === s.rate.den) return;
    const label = `${v.width}×${v.height}, ${(rate.num / rate.den).toFixed(rate.den === 1 ? 0 : 3)} fps`;
    const id = this.notify(`Match the project to this video (${label})?`, 'info', [
      { label: 'Match', run: () => { this.dismiss(id); this.edit('Match project settings', (p) => ({ ...p, settings: { ...p.settings, width: even(v.width), height: even(v.height), rate } })); } },
      { label: 'Keep', run: () => this.dismiss(id) },
    ]);
    this.offers.push(id);
  }

  insertAsset(assetId: Id, at: Ticks, videoTrack?: Id | null, audioTrack?: Id | null): void {
    let ids: Id[] = [];
    const scope = this.ripple;
    this.edit('Add to timeline', (p) => {
      const r = insertMedia(p, assetId, at, videoTrack, audioTrack);
      ids = r.ids;
      return scope ? rippleInsert(r.project, ids, scope) : r.project;
    });
    this.select(ids);
  }

  missingAssets(): Asset[] {
    return Object.values(this.project.assets).filter((a) => !this.library.has(a.id));
  }

  /**
   * Attaches `file` to an existing asset after verifying it is the same media
   * (`assetMismatch`): a different file is refused, never substituted.
   * Returns false when refused, failed, or made obsolete by another project
   * being opened meanwhile. `quiet` suppresses the mismatch notice; `other`
   * (0.3.4) gets a different file with the reason, and with it the probed
   * media, instead of the notice: to ask whether to use it in the entry's place.
   */
  async relink(asset: Asset, file: File, handle?: FileSystemFileHandle | null, quiet = false, other?: (why: string, probed: ProbedMedia) => void): Promise<boolean> {
    const session = this.session;
    let probed: Awaited<ReturnType<typeof probeFile>>;
    try {
      probed = await probeFile(file, asset.id);
    } catch (e) {
      if (!quiet) this.notify(e instanceof ImportError ? e.message : `${file.name}: ${(e as Error).message}`, 'error');
      return false;
    }
    const { asset: found, media } = probed;
    const recorded = this.project.assets[asset.id];
    if (session !== this.session || !recorded || recorded.fingerprint !== asset.fingerprint) { discard(media); return false; }
    if (recorded.unresolved) return this.resolve(recorded, probed, handle ?? null, quiet);
    const mismatch = assetMismatch(recorded, found);
    if (mismatch) {
      if (other) { other(mismatch, probed); return false; }
      discard(media);
      if (!quiet) this.notify(`${file.name} is not the media ${recorded.name} refers to: ${mismatch}. Locate the original file.`, 'error');
      return false;
    }
    // Every entry still missing that reads this very file is found with it (0.3.4): one file, located once.
    const key = physicalKey(recorded);
    for (const a of [recorded, ...this.missingAssets().filter((x) => x.id !== recorded.id && key !== null && physicalKey(x) === key)]) {
      this.attachMedia(a.id, media);
      if (handle) void store.saveHandle(a.id, handle).catch(() => {});
    }
    const cannot = probed.undecodable;
    if (recorded.kind !== 'image' && recorded.video && !media.video) this.notify(`${recorded.name}: this browser cannot decode its ${cannot?.video ? `${cannot.video} ` : ''}video, so its picture will be missing.`, 'warn');
    if (recorded.audio && !media.audio) this.notify(`${recorded.name}: this browser cannot decode its ${cannot?.audio ? `${cannot.audio} ` : ''}audio, so it will be silent.`, 'warn');
    return true;
  }

  /**
   * Adopts a located file for an unresolved asset of an imported native
   * project (one undo step). Its identity was unknown, so any file is
   * accepted that has the streams its events use.
   */
  private resolve(recorded: Asset, probed: ProbedMedia, handle: FileSystemFileHandle | null, quiet: boolean): boolean {
    const { asset: found, media } = probed;
    const using = this.project.tracks.flatMap((t) => t.events).filter((e) => e.source.kind === 'media' && e.source.assetId === recorded.id);
    const needPicture = using.some((e) => e.type === 'video');
    const needSound = using.some((e) => e.type === 'audio');
    const refuse = (why: string) => { discard(media); if (!quiet) this.notify(`${found.name} cannot stand for ${recorded.name}: ${why}.`, 'error'); return false; };
    const cannot = probed.undecodable;
    if (needPicture && !found.video) return refuse(cannot?.video ? `its events need a picture, and this browser cannot decode its ${cannot.video} video` : 'its events need a picture and it has none');
    if (needSound && !found.audio) return refuse(cannot?.audio ? `its events need sound, and this browser cannot decode its ${cannot.audio} audio` : 'its events need sound and it has none');
    if (!this.edit(`Locate ${recorded.name}`, (p) => resolveAsset(p, recorded.id, found, probed.unstatedLead), true)) { discard(media); return false; }
    this.attachMedia(recorded.id, media);
    if (handle) void store.saveHandle(recorded.id, handle).catch(() => {});
    // A subclip's events do not loop (0.2.8): past the file's end they show nothing, as in VEGAS.
    const needs = Math.max(0, ...using.filter((e) => !e.subclip && e.loop === undefined).map((e) => sourceRange(e)[1]));
    const asset = this.project.assets[recorded.id];
    if (asset.kind !== 'image' && !asset.loop && needs > asset.duration + TICKS_PER_SECOND / 1000 && !quiet) {
      const notice = this.notify(`${asset.name} is ${(asset.duration / TICKS_PER_SECOND).toFixed(2)} s long, but its events read up to ${(needs / TICKS_PER_SECOND).toFixed(2)} s. Past its end a picture holds its last frame and sound is silent.`, 'warn', [
        { label: 'Loop the file', run: () => { this.setLoop(recorded.id, true); this.dismiss(notice); } },
      ]);
      this.offers.push(notice);
    }
    if (found.name.toLowerCase() !== recorded.name.toLowerCase() && !quiet) this.notify(`${found.name} now stands for ${recorded.name} in every event that used it.`);
    return true;
  }

  /** Connects media to an asset (its file, shared with entries reading the same one), dropping what was derived from its previous media. */
  private attachMedia(id: Id, media: LoadedMedia): void {
    this.frames.forget(id);
    this.pcm.forget(id);
    this.pitchRuns.forget(id);
    const a = this.project.assets[id];
    this.library.attach(id, media, (a && physicalKey(a)) ?? undefined);
    if (this.missingNotice !== null && !this.missingAssets().length) { this.dismiss(this.missingNotice); this.missingNotice = null; }
    this.player.requestRender();
    this.changed();
  }

  planReplacement(id: Id, found: Asset): ReplacementPlan {
    return replacementPlan(this.project, id, found);
  }

  /**
   * Binds the logical media entries `ids` to the probed file, as one undo
   * step (0.2.1): each keeps its id, events, Media FX and native origin; only
   * the file it reads changes. Entries not listed are untouched, even when
   * they read the same file. The previous files stay open, so undo and redo
   * switch instantly. Returns false when the edit was refused.
   */
  replaceMedia(ids: Id | readonly Id[], probed: ProbedMedia, handle: FileSystemFileHandle | null, loop: boolean): boolean {
    const list = (typeof ids === 'string' ? [ids] : [...ids]).filter((id) => this.project.assets[id]);
    const plans = list.map((id) => replacementPlan(this.project, id, probed.asset));
    if (!list.length || plans.some((pl) => pl.errors.length || (pl.tooShort && !loop))) { discard(probed.media); return false; }
    const names = list.map((id) => entryName(this.project.assets[id]));
    for (const id of list) { this.frames.forget(id); this.pcm.forget(id); this.pitchRuns.forget(id); }
    if (!this.edit(list.length === 1 ? `Replace ${names[0]}` : `Replace ${list.length} media entries`, (p) => replaceAssets(p, list, probed.asset, loop, probed.unstatedLead), true)) {
      discard(probed.media);
      return false;
    }
    const key = physicalKey(this.project.assets[list[0]]) ?? undefined;
    for (const id of list) {
      this.library.attach(id, probed.media, key);
      if (handle) void store.saveHandle(id, handle).catch(() => {});
    }
    for (const w of probed.warnings) this.notify(w, 'warn');
    if (this.missingNotice !== null && !this.missingAssets().length) { this.dismiss(this.missingNotice); this.missingNotice = null; }
    this.notify(`${list.length === 1 ? names[0] : `${list.length} entries`} now read${list.length === 1 ? 's' : ''} ${probed.asset.name}${loop ? ' (looping)' : ''}. Undo restores the previous media.`);
    this.player.requestRender();
    return true;
  }

  /** Turns looping of an asset's media on or off; off is refused while events read past the end of the file. */
  setLoop(id: Id, loop: boolean): void {
    const next = setAssetLoop(this.project, id, loop);
    if (!next) { this.notify(`${this.project.assets[id]?.name ?? 'This media'} cannot stop looping: events read past the end of the file. Shorten them first.`, 'warn'); return; }
    this.edit(loop ? 'Loop media' : 'Stop looping media', () => next);
  }

  /** Samples skipped at the start of an entry's sound (Media Properties). */
  setLead(id: Id, lead: number): void {
    if (this.edit('Sound start', (p) => setAssetLead(p, id, lead))) { this.pcm.forget(id); this.pitchRuns.forget(id); }
  }

  /** Looping for several entries in one undo step; refused as a whole when one cannot stop looping. */
  setLoops(ids: readonly Id[], loop: boolean): void {
    const { project, refused } = setAssetsLoop(this.project, ids, loop);
    if (refused.length) { this.notify(`${refused.map((id) => entryName(this.project.assets[id])).join(', ')} cannot stop looping: events read past the end of the file. Shorten them first.`, 'warn'); return; }
    this.edit(loop ? `Loop ${ids.length} media entries` : `Stop looping ${ids.length} media entries`, () => project);
  }

  /** Gives other entries copies of one entry's Media FX (one undo step). */
  copyMediaFx(from: Id, to: readonly Id[]): void {
    const a = this.project.assets[from];
    if (a) this.edit(`Copy Media FX of ${entryName(a)}`, (p) => copyAssetEffects(p, from, to));
  }

  /** Removes the listed entries no event reads, in one undo step, and releases their media. */
  removeAssets(ids: readonly Id[], label: string): void {
    const before = this.project.assets;
    if (!this.edit(label, (p) => removeAssets(p, ids))) return;
    for (const id of ids) if (before[id] && !this.project.assets[id]) { this.frames.forget(id); this.pcm.forget(id); this.pitchRuns.forget(id); this.library.release(id); }
  }

  /** Removes an unused asset from the project and releases its media. */
  removeAsset(id: Id, label: string): void {
    if (!this.edit(label, (p) => removeAsset(p, id))) return;
    this.frames.forget(id);
    this.pcm.forget(id);
    this.pitchRuns.forget(id);
    this.library.release(id);
  }

  /** Reconnects media through stored file handles; permission prompts need a user gesture. */
  async reconnectStoredHandles(prompt: boolean): Promise<number> {
    const session = this.session;
    let n = 0;
    for (const asset of this.missingAssets()) {
      if (session !== this.session) break;
      try {
        const h = await store.loadHandle(asset.id);
        if (!h) continue;
        const opts = { mode: 'read' } as const;
        type Perm = { queryPermission(o: object): Promise<PermissionState>; requestPermission(o: object): Promise<PermissionState> };
        let state = await (h as unknown as Perm).queryPermission(opts);
        if (state !== 'granted' && prompt) state = await (h as unknown as Perm).requestPermission(opts);
        if (state !== 'granted') continue;
        if (await this.relink(asset, await h.getFile(), h)) n++;
      } catch { /* handle no longer valid */ }
    }
    return n;
  }

  // Projects

  /** Replaces the whole project; everything still pending for the previous one becomes obsolete. */
  private replaceProject(project: Project, saved: boolean): void {
    this.session++;
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = 0;
    this.player.pause();
    this.frames.dispose();
    this.pcm.clear();
    this.pitchRuns.clear();
    this.eventFx.clear();
    this.library.clear();
    this.selection = new Set();
    this.selectionAnchor = null;
    this.activeTrack = null;
    this.timeSelection = null;
    this.proposal = null;
    this.proposed = null;
    this.history.reset(project);
    this.savedProject = saved ? project : null;
    this.fileHandle = null;
    if (this.missingNotice !== null) { this.dismiss(this.missingNotice); this.missingNotice = null; }
    // Offers about the project that was open must not act on this one.
    for (const id of this.offers.splice(0)) this.dismiss(id);
    this.player.seek(0);
    this.changed();
  }

  /** Settings new projects start with (Project Properties › Start all new projects with these settings). */
  private newSettings: ProjectSettings | null = null;

  setNewProjectSettings(s: ProjectSettings, quiet = false): void {
    this.newSettings = structuredClone(s);
    void store.savePref('newProjectSettings', this.newSettings).catch(() => {});
    if (!quiet) this.notify('New projects will start with these settings.');
    this.changed();
  }

  /** The settings new projects start with; null for SandBox's own. */
  get newProjectDefaults(): ProjectSettings | null {
    return this.newSettings;
  }

  /** New projects start with SandBox's own settings again (open and saved projects are not changed). */
  resetNewProjectSettings(): void {
    this.newSettings = null;
    void store.deletePref('newProjectSettings').catch(() => {});
    this.changed();
  }

  /** Validated new-project defaults from a restored backup; false when they are not usable. */
  restoreNewProjectSettings(v: unknown): boolean {
    try { this.setNewProjectSettings(validateProject({ settings: v, assets: {}, tracks: [] }).settings, true); return true; } catch { return false; }
  }

  /** Validated Default Track Properties from a restored backup. */
  restoreTrackDefaults(v: unknown): void {
    const d = validateTrackDefaults(v);
    setNewTrackDefaults(d);
    void store.savePref('trackDefaults', d).catch(() => {});
    this.changed();
  }

  newProject(): void {
    this.replaceProject(createProject(this.newSettings ?? DEFAULT_SETTINGS), true);
    // The last import's report belongs to that project (File › Native Compatibility Report… is off now).
    this.importReport = null;
    this.openedVersion = FORMAT_VERSION;
    this.fileName = 'Untitled.sbx';
    this.offeredMatch = false;
    void store.clearAutosave().catch(() => {});
  }

  serialize(project: Project = this.project): string {
    return serializeProject(project, APP_VERSION, this.sessionInfo());
  }

  /** The report of the last native project imported in this session (null after opening anything else). */
  importReport: ImportReport | null = null;

  /**
   * Imports a native VEGAS project (`.veg`) as a new, unsaved SandBox
   * project. The file is only read: it is never written. Throws (leaving the
   * current project as it is) when the file cannot be read as a project.
   */
  importNative(bytes: Uint8Array, name: string): ImportReport {
    this.fileNames.add(name);
    const doc = readVeg(bytes);
    const { project, report } = importVeg(doc, name);
    // The Original Import Report stays with the project (bounded), so it outlives this session.
    if (project.native) project.native.original = originalImport(report, project, `SandBox ${APP_VERSION}`, bytes);
    // The imported project must be one SandBox can save and reopen exactly.
    const checked = validateProject(JSON.parse(JSON.stringify(project)));
    this.replaceProject(checked, false);
    this.fileName = name.replace(/\.veg$/i, '') + '.sbx';
    this.offeredMatch = true;
    this.openedVersion = FORMAT_VERSION;
    this.importReport = report;
    return report;
  }

  /**
   * Loads project text; media must then be relinked or reconnected. `unsaved`
   * marks recovered work that was never written to a file.
   */
  load(text: string, name: string, unsaved = false): void {
    this.fileNames.add(name);
    const file = parseProjectFile(text);
    this.replaceProject(file.project, !unsaved);
    this.importReport = null;
    this.fileName = name;
    this.offeredMatch = true;
    this.openedVersion = file.version;
    if (file.session.timeSelection) this.setTimeSelection(file.session.timeSelection);
  }

  scheduleAutosave(): void {
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = window.setTimeout(() => { this.autosaveTimer = 0; void this.autosave(); }, 1500);
  }

  /** Writes a pending autosave now, e.g. when the page is being hidden or closed. */
  flushAutosave(): void {
    if (!this.autosaveTimer && !this.dirty) return;
    clearTimeout(this.autosaveTimer);
    this.autosaveTimer = 0;
    void this.autosave();
  }

  /** Writes this tab's autosave now; false when storage refused it. */
  async autosave(): Promise<boolean> {
    try {
      await store.saveAutosave({ json: this.serialize(), savedAt: Date.now(), name: this.fileName, unsaved: this.dirty, version: APP_VERSION });
      void requestPersistence();
      return true;
    } catch {
      // Reported once by the storage failure handler (sticky); Settings › Storage & Recovery shows the last failure.
      return false;
    }
  }
}

/** Pitch in semitones with cents: "+7", "−5.25", "0". */
export function formatPitch(cents: number): string {
  if (!cents) return '0 st';
  const st = cents / 100;
  return `${cents > 0 ? '+' : '−'}${Math.abs(st).toFixed(cents % 100 ? 2 : 0)} st`;
}

function discard(media: LoadedMedia): void {
  closeMedia(media);
}

function even(n: number): number {
  return Math.max(16, n - (n % 2));
}

/** Nearest exact project frame rate for a measured source rate. */
export function closestRate(fps: number): { num: number; den: number } {
  const rates = [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [48, 1], [50, 1], [60000, 1001], [60, 1]];
  let best = rates[4];
  for (const r of rates) if (Math.abs(r[0] / r[1] - fps) < Math.abs(best[0] / best[1] - fps)) best = r;
  return { num: best[0], den: best[1] };
}

