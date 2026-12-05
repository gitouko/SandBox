/**
 * Application controller: owns the project history, selection, media,
 * playback and persistence, and notifies the workspace of changes. Every
 * edit goes through `edit` (one undo step) or a `begin`/`update`/`end`
 * transaction (one undo step per drag).
 *
 * Unsaved work is tracked by identity: projects are immutable, so the work is
 * saved exactly when the current project is the object last written to a file.
 * Asynchronous work (imports, relinks, saves) records the project session it
 * started in and is discarded if another project was opened meanwhile.
 */

import { History } from './core/history.ts';
import type { Asset, Id, Project, TimelineEvent, Track } from './core/model.ts';
import { assetMismatch, createProject, DEFAULT_SETTINGS, findEvent, projectEnd } from './core/model.ts';
import { addAsset, addEffect, adjustPitch, copyEvents, deleteEvents, dropTransition, duplicateEvents, expandGroups, groupEvents, insertGenerator, insertMedia, pasteEvents, removeAsset, replaceAsset, replacementPlan, setAssetLoop, setPitch, splitEvents, transitionSelection, ungroupEvents, type Clipboard, type ReplacementPlan, type TransitionTarget } from './core/edit.ts';
import { EFFECT_INFO, type EffectKind, type EffectParams } from './core/effects.ts';
import { GENERATOR_INFO, type GeneratorKind } from './core/generators.ts';
import type { Params } from './core/params.ts';
import { FORMAT_VERSION, parseProjectFile, serializeProject, type SessionInfo } from './core/projectFile.ts';
import { TRANSITION_INFO, type TransitionSpec } from './core/transitions.ts';
import { TICKS_PER_SECOND, frameTicks, snapToFrame, type Ticks } from './core/time.ts';
import { PcmCache } from './audio/pcm.ts';
import { PitchCache, workerBackend } from './audio/pitch.ts';
import { FrameProvider } from './media/frames.ts';
import { MediaLibrary, probeFile, ImportError, type LoadedMedia } from './media/library.ts';
import { Compositor } from './render/compositor.ts';
import { Player } from './engine/player.ts';
import { store, requestPersistence } from './persist/store.ts';

export const APP_VERSION = '0.1.3';

export type PreviewQuality = 'auto' | 'full' | 'half' | 'quarter';

export interface Prefs {
  snapping: boolean;
  previewQuality: PreviewQuality;
  lockAspect: boolean;
}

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
  readonly compositor: Compositor;
  readonly player: Player;
  selection = new Set<Id>();
  /** Track that receives pastes and inserts. */
  activeTrack: Id | null = null;
  clipboard: Clipboard | null = null;
  prefs: Prefs = { snapping: true, previewQuality: 'auto', lockAspect: true };
  fileName = 'Untitled.sbx';
  fileHandle: FileSystemFileHandle | null = null;
  /** Increments whenever another project replaces this one. */
  session = 0;
  /** True while a render is running. */
  exporting = false;
  notices: Notice[] = [];
  /** The "media not connected" notice, dismissed once everything is linked. */
  missingNotice: number | null = null;
  /** Display size of the preview canvas in device pixels, for 'auto' quality. */
  previewPixels: [number, number] = [960, 540];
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
  private listeners = new Set<() => void>();
  private pending = false;
  private autosaveTimer = 0;
  private noticeId = 0;
  private offeredMatch = false;
  /** The project as last saved to (or opened from) a file; null when never saved in this form. */
  private savedProject: Project | null;

  constructor(previewCanvas: HTMLCanvasElement) {
    this.compositor = new Compositor(previewCanvas);
    this.compositor.onLost = () => this.notify('The graphics context was lost; waiting for the browser to restore it.', 'warn');
    this.compositor.onRestored = () => { this.notify('Graphics restored.'); this.player.requestRender(); };
    this.player = new Player({
      project: () => this.project,
      library: this.library,
      frames: this.frames,
      pcm: this.pcm,
      pitch: this.pitchRuns,
      compositor: this.compositor,
      scale: () => this.previewScale(),
      loop: () => (this.loopPlayback ? this.timeSelection : null),
    });
    this.savedProject = this.history.present;
    this.player.onTime = () => this.changed();
    this.player.onState = () => this.changed();
    this.library.onChange = () => this.changed();
    void store.loadPref<Prefs>('prefs').then((p) => { if (p) { this.prefs = { ...this.prefs, ...p }; this.changed(); } }).catch(() => {});
  }

  get project(): Project {
    return this.history.present;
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
    const { width, height } = this.project.settings;
    const q = this.prefs.previewQuality;
    if (q === 'full') return 1;
    if (q === 'half') return 0.5;
    if (q === 'quarter') return 0.25;
    const fit = Math.min(this.previewPixels[0] / width, this.previewPixels[1] / height);
    return Math.min(1, Math.max(0.25, fit));
  }

  setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): void {
    this.prefs = { ...this.prefs, [key]: value };
    void store.savePref('prefs', this.prefs).catch(() => {});
    if (key === 'previewQuality') this.player.requestRender();
    this.changed();
  }

  notify(text: string, kind: Notice['kind'] = 'info', actions?: Notice['actions'], sticky = false): number {
    const id = ++this.noticeId;
    this.notices = [...this.notices.slice(-4), { id, text, kind, actions, sticky: sticky || !!actions }];
    if (!sticky && !actions) setTimeout(() => this.dismiss(id), kind === 'error' ? 9000 : 5000);
    this.changed();
    return id;
  }

  dismiss(id: number): void {
    this.notices = this.notices.filter((n) => n.id !== id);
    this.changed();
  }

  // Editing

  private afterEdit(): void {
    // Selection may reference deleted events.
    for (const id of [...this.selection]) if (!findEvent(this.project, id)) this.selection.delete(id);
    if (this.activeTrack && !this.project.tracks.some((t) => t.id === this.activeTrack)) this.activeTrack = null;
    this.scheduleAutosave();
    this.player.requestRender();
    this.changed();
  }

  edit(label: string, fn: (p: Project) => Project): boolean {
    if (this.history.inTransaction) return false;
    const changed = this.history.commit(fn(this.project), label);
    if (changed) this.afterEdit();
    return changed;
  }

  begin(): void {
    if (!this.history.inTransaction) this.history.begin();
  }

  update(next: Project): void {
    if (!this.history.inTransaction) return;
    this.history.update(next);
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

  step(frames: number): void {
    if (this.player.playing) this.player.pause();
    const f = frameTicks(this.project.settings.rate);
    this.seek((Math.floor(this.player.position / f) + frames) * f);
  }

  // Commands

  split(): void {
    const ids = this.selection.size ? [...this.selection] : null;
    let right: Id[] = [];
    this.edit('Split', (p) => {
      const r = splitEvents(p, ids, this.time);
      right = r.rightIds;
      return r.project;
    });
    if (right.length && ids) this.select(right);
  }

  deleteSelection(): void {
    if (!this.selection.size) return;
    this.edit('Delete', (p) => deleteEvents(p, this.selection));
  }

  copy(): void {
    this.clipboard = copyEvents(this.project, this.selection);
    this.changed();
  }

  cut(): void {
    this.copy();
    this.edit('Cut', (p) => deleteEvents(p, this.selection));
  }

  paste(): void {
    const clip = this.clipboard;
    if (!clip) return;
    let ids: Id[] = [];
    this.edit('Paste', (p) => {
      const r = pasteEvents(p, clip, this.time);
      ids = r.ids;
      return r.project;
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

  /**
   * Sets the pitch of audio events (the Pitch Shift entry of the Audio FX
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

  // Time selection and loop playback

  /** Sets the time selection (snapped to frames; empty or reversed ranges clear it). Not an undo step. */
  setTimeSelection(range: [Ticks, Ticks] | null): void {
    let next: [Ticks, Ticks] | null = null;
    if (range) {
      const rate = this.project.settings.rate;
      const a = snapToFrame(Math.max(0, Math.min(range[0], range[1])), rate);
      const b = snapToFrame(Math.max(range[0], range[1]), rate);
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
        this.library.attach(asset.id, media);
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
  }

  insertAsset(assetId: Id, at: Ticks, videoTrack?: Id | null, audioTrack?: Id | null): void {
    let ids: Id[] = [];
    this.edit('Add to timeline', (p) => {
      const r = insertMedia(p, assetId, at, videoTrack, audioTrack);
      ids = r.ids;
      return r.project;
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
   * being opened meanwhile. `quiet` suppresses the mismatch notice.
   */
  async relink(asset: Asset, file: File, handle?: FileSystemFileHandle | null, quiet = false): Promise<boolean> {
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
    const mismatch = assetMismatch(recorded, found);
    if (mismatch) {
      discard(media);
      if (!quiet) this.notify(`${file.name} is not the media ${recorded.name} refers to: ${mismatch}. Locate the original file.`, 'error');
      return false;
    }
    this.attachMedia(asset.id, media);
    if (handle) void store.saveHandle(asset.id, handle).catch(() => {});
    if (recorded.kind !== 'image' && recorded.video && !media.video) this.notify(`${recorded.name}: this browser cannot decode its video, so its picture will be missing.`, 'warn');
    if (recorded.audio && !media.audio) this.notify(`${recorded.name}: this browser cannot decode its audio, so it will be silent.`, 'warn');
    return true;
  }

  /** Connects media to an asset, dropping everything derived from previously attached media. */
  private attachMedia(id: Id, media: LoadedMedia): void {
    this.frames.forget(id);
    this.pcm.forget(id);
    this.pitchRuns.forget(id);
    this.library.attach(id, media);
    if (this.missingNotice !== null && !this.missingAssets().length) { this.dismiss(this.missingNotice); this.missingNotice = null; }
    this.player.requestRender();
    this.changed();
  }

  planReplacement(id: Id, found: Asset): ReplacementPlan {
    return replacementPlan(this.project, id, found);
  }

  /**
   * Replaces the asset `id` by the probed file in every event, as one undo
   * step. The new file becomes a new asset; the old asset's media stays
   * attached (its decoded frames and audio are dropped), so undo and redo
   * switch between both instantly. Returns false when the edit was refused.
   */
  replaceMedia(id: Id, probed: { asset: Asset; media: LoadedMedia; warnings: string[] }, handle: FileSystemFileHandle | null, loop: boolean): boolean {
    const plan = replacementPlan(this.project, id, probed.asset);
    if (plan.errors.length || (plan.tooShort && !loop) || !this.project.assets[id]) { discard(probed.media); return false; }
    this.library.attach(probed.asset.id, probed.media);
    if (!this.edit(`Replace ${this.project.assets[id].name}`, (p) => replaceAsset(p, id, probed.asset, loop))) {
      this.library.release(probed.asset.id);
      return false;
    }
    if (handle) void store.saveHandle(probed.asset.id, handle).catch(() => {});
    this.frames.forget(id);
    this.pcm.forget(id);
    this.pitchRuns.forget(id);
    for (const w of probed.warnings) this.notify(w, 'warn');
    if (this.missingNotice !== null && !this.missingAssets().length) { this.dismiss(this.missingNotice); this.missingNotice = null; }
    this.notify(`Replaced with ${probed.asset.name}${loop ? ' (looping)' : ''}. Undo restores the previous media.`);
    return true;
  }

  /** Turns looping of an asset's media on or off; off is refused while events read past the end of the file. */
  setLoop(id: Id, loop: boolean): void {
    const next = setAssetLoop(this.project, id, loop);
    if (!next) { this.notify(`${this.project.assets[id]?.name ?? 'This media'} cannot stop looping: events read past the end of the file. Shorten them first.`, 'warn'); return; }
    this.edit(loop ? 'Loop media' : 'Stop looping media', () => next);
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
    this.library.clear();
    this.selection = new Set();
    this.activeTrack = null;
    this.timeSelection = null;
    this.history.reset(project);
    this.savedProject = saved ? project : null;
    this.fileHandle = null;
    if (this.missingNotice !== null) { this.dismiss(this.missingNotice); this.missingNotice = null; }
    this.player.seek(0);
    this.changed();
  }

  newProject(): void {
    this.replaceProject(createProject(DEFAULT_SETTINGS), true);
    this.openedVersion = FORMAT_VERSION;
    this.fileName = 'Untitled.sbx';
    this.offeredMatch = false;
    void store.clearAutosave().catch(() => {});
  }

  serialize(project: Project = this.project): string {
    return serializeProject(project, APP_VERSION, this.sessionInfo());
  }

  /**
   * Loads project text; media must then be relinked or reconnected. `unsaved`
   * marks recovered work that was never written to a file.
   */
  load(text: string, name: string, unsaved = false): void {
    const file = parseProjectFile(text);
    this.replaceProject(file.project, !unsaved);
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

  async autosave(): Promise<void> {
    try {
      await store.saveAutosave({ json: this.serialize(), savedAt: Date.now(), name: this.fileName, unsaved: this.dirty });
      void requestPersistence();
    } catch (e) {
      this.notify(`Autosave failed: ${(e as Error).message}. Save the project to a file to keep your work.`, 'warn');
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
  media.input?.dispose();
  media.image?.close();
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

