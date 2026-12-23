/**
 * The component organizer, shared by the Video FX, Audio FX, Transitions and
 * Media Generators tabs: search (names, descriptions and categories),
 * category filters, favorites (kept in this browser, not in projects), the
 * components of the chosen category, the presets of the chosen component
 * with previews, and its description.
 *
 * Previews are rendered by the real compositor from built-in synthetic
 * pictures, lazily and cached; what a tile shows is what the preset does.
 * A tap or click chooses a preset (0.3.2; the component's first one until
 * then), so a finger can apply any preset exactly. Applying follows the same
 * rules as everywhere else: double-click, Enter, the chosen row's + or the
 * Apply button applies the chosen preset to the selection (effects and pitch
 * to the selected events, transitions to their existing fades, generators at
 * the cursor); dragging a component or preset onto the timeline applies it
 * where it is dropped. Descriptions can be hidden (a preference) to give the
 * list and the presets more room.
 */

import type { App } from '../app.ts';
import { COMPONENTS, PITCH_SHIFT_ID, TYPE_LABELS, type Component, type ComponentType, type Preset } from '../core/components.ts';
import { createEffect, isEffectKind } from '../core/effects.ts';
import { TRACK_AUDIO_FX, isAudioEffectKind } from '../core/audioEffects.ts';
import { GENERATOR_INFO, isGeneratorKind, type GeneratorKind } from '../core/generators.ts';
import { defaultPanState, placement } from '../core/pancrop.ts';
import { createTransition, isTransitionKind } from '../core/transitions.ts';
import type { TextStyle, Track } from '../core/model.ts';
import { Compositor, type LayerInput } from '../render/compositor.ts';
import { rasterizeText, textKey } from '../render/text.ts';
import { generatedUniforms } from '../engine/frame.ts';
import { store } from '../persist/store.ts';
import { h, icon } from './dom.ts';
import { showMenu } from './menu.ts';
import { promptName } from './trackUi.ts';
import { deleteUserPreset, exportUserPresets, importUserPresets, onUserPresetsChange, renameUserPreset, userPresetsOf, type UserPreset } from '../persist/userPresets.ts';
import type { App as AppT } from '../app.ts';
import { AUDIO_TYPE, COMPOSITOR_TYPE, FX_MIME, GEN_TYPE, TRANSITION_TYPE } from './timeline.ts';
import { COMPOSITOR_INFO, compositorKindOf } from '../core/compositors.ts';

let favorites = new Set<string>();
const favoritesLoaded = store.loadPref<string[]>('organizerFavorites').then((f) => { if (Array.isArray(f)) favorites = new Set(f.filter((x) => typeof x === 'string')); }).catch(() => {});

const HINTS: Record<ComponentType, string> = {
  'video-fx': 'Double-click a preset (or Apply) to add it to the selected video events, or drag it onto an event.',
  'audio-fx': 'Double-click a preset (or Apply) to add it to the Audio Event FX of the selected audio events (Event Pitch sets their own pitch), or drag it onto an audio event.',
  transition: 'Drag onto an overlap, a cut or an event edge; double-click (or Apply) to use it on the selected events\' existing fades.',
  generator: 'Double-click a preset (or Apply) to add it at the cursor, or drag it onto a video track.',
  compositor: 'Drag onto a video track (or double-click / Apply for the active video track) to make it the track\'s Custom compositing mode: the track\'s picture guides what is below it.',
};

export class Organizer {
  readonly el: HTMLElement;
  private readonly app: App;
  private readonly type: ComponentType;
  private search: HTMLInputElement;
  private cats: HTMLElement;
  private list: HTMLElement;
  private presets: HTMLElement;
  private desc: HTMLElement;
  private foot: HTMLElement;
  private category = 'All';
  private chosen: string | null = null;
  /** The chosen preset of the chosen component: `f<index>` (factory) or `u<id>` (user preset). */
  private presetKey = 'f0';
  /** Opens Event FX for an event (after adding an effect or a generator). */
  onOpenEvent: ((id: string, tab?: string) => void) | null = null;
  /** Opens an audio event's Audio Event FX. */
  onOpenAudioFx: ((eventId: string) => void) | null = null;
  /** Opens a track's FX chain (0.3.4). */
  onTrackFx: ((trackId: string) => void) | null = null;
  /** Opens a track's custom compositor (0.2.4). */
  onCompositor: ((trackId: string) => void) | null = null;

  constructor(app: App, type: ComponentType) {
    this.app = app;
    this.type = type;
    this.search = h('input', { type: 'search', class: 'org-search', placeholder: `Search ${TYPE_LABELS[type]}`, 'aria-label': `Search ${TYPE_LABELS[type]}` });
    this.search.addEventListener('input', () => this.renderList());
    this.search.addEventListener('keydown', (e) => e.stopPropagation());
    this.cats = h('div', { class: 'org-cats', role: 'tablist', 'aria-label': 'Categories' });
    this.list = h('div', { class: 'org-list', role: 'listbox', 'aria-label': TYPE_LABELS[type] });
    this.presets = h('div', { class: 'org-presets', role: 'listbox', 'aria-label': 'Presets' });
    this.desc = h('div', { class: 'org-desc' });
    this.foot = h('div', { class: 'org-foot' });
    const presets = type === 'video-fx' || type === 'audio-fx';
    const more = h('button', { type: 'button', class: 'org-more', title: presets ? 'Options: descriptions, user preset backup' : 'Options: descriptions', 'aria-label': `${TYPE_LABELS[type]} options`, 'aria-haspopup': 'true' }, icon('menu', 14));
    more.addEventListener('click', () => {
      const r = more.getBoundingClientRect();
      const show = app.prefs.showEffectDescriptions;
      showMenu(r.left, r.bottom + 2, [
        { label: 'Show Descriptions', checked: show, title: 'What each component does, under the list (Settings › Workspace)', run: () => app.setPref('showEffectDescriptions', !show) },
        ...(presets ? [null,
          { label: 'Export User Presets…', title: 'Saves every user preset (Video FX, Audio FX and Track Motion) to a file', run: () => exportPresetsFile(app) },
          { label: 'Import User Presets…', title: 'Adds the presets of a backup file (ones with the same name are kept unless you choose to replace them)', run: () => importPresetsFile(app) },
        ] : []),
      ], more);
    });
    const top = h('div', { class: 'org-top' }, this.search, more);
    if (presets) onUserPresetsChange(() => this.renderList());
    this.el = h('div', { class: 'organizer', 'data-type': type },
      top,
      this.cats,
      h('div', { class: 'org-main' }, this.list, this.presets),
      this.desc,
      this.foot,
    );
    let shown = app.prefs.showEffectDescriptions;
    let track: string | null | undefined;
    this.desc.hidden = !shown;
    app.subscribe(() => {
      // The track Apply to Track means follows the active one.
      const now = this.type === 'audio-fx' ? this.audioTrack()?.id ?? null : undefined;
      if (now !== track) { track = now; this.renderFoot(this.components().find((x) => x.id === this.chosen && this.visible().includes(x))); }
      if (app.prefs.showEffectDescriptions === shown) return;
      shown = app.prefs.showEffectDescriptions;
      this.desc.hidden = !shown;
      this.renderFoot(this.components().find((x) => x.id === this.chosen && this.visible().includes(x)));
    });
    this.chosen = this.components()[0]?.id ?? null;
    void favoritesLoaded.then(() => this.render());
    this.render();
  }

  private components(): Component[] {
    return COMPONENTS.filter((c) => c.type === this.type && !c.retired);
  }

  /** The user presets of a component (Video FX and Audio FX only; 0.2.2). */
  private userPresets(c: Component): UserPreset[] {
    return c.type === 'video-fx' || c.type === 'audio-fx' ? userPresetsOf(c.type, c.id) : [];
  }

  private visible(): Component[] {
    const q = this.search.value.trim().toLowerCase();
    return this.components().filter((c) => {
      if (this.category === 'Favorites' && !favorites.has(c.id)) return false;
      if (this.category !== 'All' && this.category !== 'Favorites' && c.category !== this.category) return false;
      return !q || `${c.name} ${c.description} ${c.category} ${c.presets.map((p) => p.name).join(' ')} ${this.userPresets(c).map((p) => p.name).join(' ')}`.toLowerCase().includes(q);
    });
  }

  render(): void {
    const categories = ['All', 'Favorites', ...new Set(this.components().map((c) => c.category))];
    this.cats.replaceChildren(...categories.map((c) => {
      const b = h('button', { type: 'button', class: `org-cat${c === this.category ? ' on' : ''}`, role: 'tab', 'aria-selected': String(c === this.category) }, c === 'Favorites' ? h('span', { class: 'star on', 'aria-hidden': 'true' }, '★') : null, c);
      b.addEventListener('click', () => { this.category = c; this.render(); });
      return b;
    }));
    this.renderList();
  }

  private renderList(): void {
    const items = this.visible();
    if (!items.some((c) => c.id === this.chosen)) { this.chosen = items[0]?.id ?? null; this.presetKey = 'f0'; }
    if (!items.length) {
      const q = this.search.value.trim();
      this.list.replaceChildren(h('div', { class: 'org-empty' }, q ? `Nothing matches “${q}”.` : this.category === 'Favorites' ? 'No favorites yet: click a star to keep a component here.' : 'Nothing here.'));
    } else {
      this.list.replaceChildren(...items.map((c) => this.item(c)));
    }
    this.renderPresets();
  }

  private item(c: Component): HTMLElement {
    const fav = favorites.has(c.id);
    const star = h('button', { type: 'button', class: `star${fav ? ' on' : ''}`, title: fav ? 'Remove from favorites' : 'Add to favorites', 'aria-label': fav ? `Remove ${c.name} from favorites` : `Add ${c.name} to favorites`, 'aria-pressed': String(fav) }, fav ? '★' : '☆');
    star.addEventListener('click', (e) => {
      e.stopPropagation();
      if (favorites.has(c.id)) favorites.delete(c.id); else favorites.add(c.id);
      void store.savePref('organizerFavorites', [...favorites]).catch(() => {});
      this.renderList();
    });
    const chosen = c.id === this.chosen;
    const el = h('div', { class: `org-item${chosen ? ' on' : ''}`, role: 'option', 'aria-selected': String(chosen), tabindex: '0', draggable: 'true', title: c.description }, star, h('span', { class: 'org-name' }, c.name));
    if (chosen) {
      const p = this.preset(c);
      const add = h('button', { type: 'button', class: 'org-add', title: `Apply ${c.name}: ${p.name}`, 'aria-label': `Apply ${c.name}, preset ${p.name}` }, icon('plus', 14));
      // Its own clicks only: the row's click and double-click must not apply a second time. The preset
      // is read when tapped: choosing another one does not rebuild the row.
      add.addEventListener('click', (e) => { e.stopPropagation(); if (e.detail <= 1) this.apply(c, this.preset(c)); });
      add.addEventListener('dblclick', (e) => { e.stopPropagation(); e.preventDefault(); });
      el.append(add);
    }
    el.addEventListener('click', () => { if (this.chosen !== c.id) { this.chosen = c.id; this.presetKey = 'f0'; this.renderList(); } });
    el.addEventListener('dblclick', () => this.apply(c, this.preset(c)));
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this.apply(c, this.preset(c)); }
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const next = (e.key === 'ArrowDown' ? el.nextElementSibling : el.previousElementSibling) as HTMLElement | null;
        next?.click();
        next?.focus();
      }
    });
    el.addEventListener('dragstart', (e) => this.drag(e, c, 0));
    return el;
  }

  /** The chosen preset of `c` (its first factory preset unless another was chosen). */
  private preset(c: Component): Preset {
    const k = this.presetKey;
    if (k.startsWith('u')) {
      const u = this.userPresets(c).find((x) => x.id === k.slice(1));
      if (u) return { name: u.name, params: u.params };
    }
    return c.presets[Number(k.slice(1))] ?? c.presets[0];
  }

  /** Chooses a preset in place: tiles are not rebuilt, so a double-click on the same tile still lands on it. */
  private choosePreset(c: Component, key: string): void {
    this.presetKey = key;
    for (const t of this.presets.querySelectorAll<HTMLElement>('.org-preset')) {
      const on = t.dataset.key === key;
      t.classList.toggle('on', on);
      t.setAttribute('aria-selected', String(on));
    }
    const p = this.preset(c);
    const add = this.list.querySelector<HTMLElement>('.org-item.on .org-add');
    if (add) { add.title = `Apply ${c.name}: ${p.name}`; add.setAttribute('aria-label', `Apply ${c.name}, preset ${p.name}`); }
    this.renderFoot(c);
  }

  private renderFoot(c: Component | undefined): void {
    if (!c) { this.foot.replaceChildren(); return; }
    const p = this.preset(c);
    const apply = h('button', { type: 'button', class: 'primary org-apply', title: `Apply ${c.name}: ${p.name}. ${HINTS[this.type]}`, 'aria-label': `Apply ${c.name}, preset ${p.name}` }, icon('plus', 14), 'Apply');
    apply.addEventListener('click', (e) => { if (e.detail <= 1) this.apply(c, p); });
    // With descriptions shown the chosen preset leads the row and the hint follows, as one row did before;
    // without them the row names the component too, since nothing else on screen does.
    const label = this.app.prefs.showEffectDescriptions
      ? h('span', { class: 'org-foot-name wrap' }, h('b', {}, p.name), h('span', { class: 'hint' }, ` · ${HINTS[this.type]}`))
      : h('span', { class: 'org-foot-name', title: `${c.name}: ${p.name}` }, h('b', {}, c.name), h('span', { class: 'hint' }, ` · ${p.name}`));
    // Audio effects go on events (each its own) or on a whole track: two buttons, so neither is ever guessed.
    const track = c.type === 'audio-fx' && isAudioEffectKind(c.id) && TRACK_AUDIO_FX.includes(c.id) ? this.audioTrack() : undefined;
    const toTrack = track === undefined ? null : h('button', { type: 'button', class: 'org-apply-track', disabled: !track, title: track ? `Add ${c.name}: ${p.name} to the Track FX of ${track.name || 'this audio track'}: it changes everything on the track` : 'Choose an audio track first (tap or click its header)' }, icon('fx', 12), 'Apply to Track');
    toTrack?.addEventListener('click', (e) => { if (e.detail > 1 || !track || !isAudioEffectKind(c.id)) return; if (this.app.addTrackAudioEffect(c.id, track.id, structuredClone(p.params))) this.onTrackFx?.(track.id); });
    this.foot.replaceChildren(label, ...(toTrack ? [toTrack] : []), apply);
  }

  /** The audio track effects go to: the active one, or the only one there is; null when there is a choice to make. */
  private audioTrack(): Track | null {
    const audio = this.app.project.tracks.filter((t) => t.type === 'audio');
    return audio.find((t) => t.id === this.app.activeTrack) ?? (audio.length === 1 ? audio[0] : null);
  }

  private renderPresets(): void {
    const c = this.components().find((x) => x.id === this.chosen && this.visible().includes(x));
    if (!c) {
      this.presets.replaceChildren();
      this.desc.replaceChildren(h('span', { class: 'hint' }, HINTS[this.type]));
      this.renderFoot(undefined);
      return;
    }
    const users = this.userPresets(c);
    // A chosen user preset may have been deleted meanwhile.
    const k0 = this.presetKey;
    const key = k0.startsWith('u') ? (users.some((u) => `u${u.id}` === k0) ? k0 : 'f0') : c.presets[Number(k0.slice(1))] ? k0 : 'f0';
    this.presetKey = key;
    const tileOf = (k: string, attrs: Record<string, string>, ...children: (Node | string)[]) => {
      const tile = h('div', { class: `org-preset${k === key ? ' on' : ''}${k.startsWith('u') ? ' user' : ''}`, role: 'option', 'aria-selected': String(k === key), tabindex: '0', draggable: 'true', 'data-key': k, ...attrs }, ...children);
      tile.addEventListener('click', () => { if (this.presetKey !== k) this.choosePreset(c, k); });
      return tile;
    };
    this.presets.replaceChildren(...c.presets.map((p, i) => {
      const canvas = h('canvas', { class: 'org-thumb', width: String(THUMB[0]), height: String(THUMB[1]), 'aria-hidden': 'true' });
      const tile = tileOf(`f${i}`, { title: `${c.name}: ${p.name}` }, canvas, h('span', { class: 'org-preset-name' }, p.name));
      tile.addEventListener('dblclick', () => this.apply(c, p));
      tile.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.apply(c, p); } });
      tile.addEventListener('dragstart', (e) => this.drag(e, c, i));
      whenSeen(canvas, () => drawPreview(canvas, c, p));
      return tile;
    }), ...users.map((u) => {
      // User presets (0.2.2): after the factory ones, marked, dragged by their stable id.
      const p: Preset = { name: u.name, params: u.params };
      const canvas = h('canvas', { class: 'org-thumb', width: String(THUMB[0]), height: String(THUMB[1]), 'aria-hidden': 'true' });
      const tile = tileOf(`u${u.id}`, { 'data-preset': u.id, title: `${c.name}: ${u.name} (user preset; right-click or long-press to rename or delete)` }, canvas, h('span', { class: 'org-preset-name' }, h('span', { class: 'org-user-mark', 'aria-label': 'User preset' }, 'U'), u.name));
      tile.addEventListener('dblclick', () => this.apply(c, p));
      tile.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); this.apply(c, p); } });
      tile.addEventListener('dragstart', (e) => this.drag(e, c, 0, u.id));
      tile.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        showMenu(e.clientX, e.clientY, [
          { label: 'Apply', run: () => this.apply(c, p) },
          { label: 'Rename…', run: () => promptName('Rename Preset', 'Name', u.name, (name) => { const r = renameUserPreset(u.id, name); if (!r.ok) this.app.notify(r.reason === 'factory' ? 'Factory presets are protected: choose another name.' : r.reason === 'exists' ? 'A user preset with that name exists.' : 'That name cannot be used.', 'warn'); }) },
          { label: 'Delete', run: () => { if (confirm(`Delete the user preset "${u.name}"? Effects that already use its values keep them.`)) deleteUserPreset(u.id); } },
        ], tile);
      });
      whenSeen(canvas, () => drawPreview(canvas, c, p, `${c.id}#u:${u.id}:${JSON.stringify(u.params)}`));
      return tile;
    }));
    this.desc.replaceChildren(h('div', { class: 'org-desc-name' }, c.name, h('span', { class: 'hint' }, ` · ${c.category}`)), h('div', {}, c.description));
    this.renderFoot(c);
  }

  private drag(e: DragEvent, c: Component, preset: number, user?: string): void {
    const dt = e.dataTransfer!;
    dt.setData(FX_MIME, JSON.stringify(user ? { id: c.id, preset, user } : { id: c.id, preset }));
    if (c.type === 'generator') dt.setData(GEN_TYPE, '');
    if (c.type === 'audio-fx') dt.setData(AUDIO_TYPE, '');
    if (c.type === 'transition') dt.setData(TRANSITION_TYPE, '');
    if (c.type === 'compositor') dt.setData(COMPOSITOR_TYPE, '');
    dt.effectAllowed = 'copy';
  }

  /** Applies a preset to the selection (or at the cursor, for generators). */
  private apply(c: Component, p: Preset): void {
    const app = this.app;
    if (c.type === 'video-fx' && isEffectKind(c.id)) {
      const added = app.addEffect(c.id, undefined, structuredClone(p.params) as never);
      if (added) this.onOpenEvent?.(added.eventId, added.fxId);
    } else if (c.type === 'audio-fx' && c.id === PITCH_SHIFT_ID) {
      app.applyPitch(Number(p.params.cents));
    } else if (c.type === 'audio-fx' && isAudioEffectKind(c.id)) {
      const added = app.addAudioEffect(c.id, undefined, structuredClone(p.params));
      if (added) this.onOpenAudioFx?.(added.eventId);
    } else if (c.type === 'transition' && isTransitionKind(c.id)) {
      app.transitionSelected(createTransition(c.id, p.params, p.interp));
    } else if (c.type === 'generator' && isGeneratorKind(c.id)) {
      const id = app.insertGenerator(c.id, structuredClone(p.params), app.time);
      if (id) this.onOpenEvent?.(id);
    } else if (c.type === 'compositor' && compositorKindOf(c.id)) {
      const t = app.project.tracks.find((x) => x.id === app.activeTrack);
      if (t?.type !== 'video') { app.notify('Select a video track (click its header), or drag the compositor onto one.', 'warn'); return; }
      if (app.setCompositor(t.id, compositorKindOf(c.id)!, structuredClone(p.params))) this.onCompositor?.(t.id);
    }
  }
}

// Previews

const THUMB: [number, number] = [128, 72];
const FRAME: [number, number] = [1920, 1080];
let previewer: Compositor | null | undefined;
const previews = new Map<string, ImageBitmap | OffscreenCanvas>();
let pictures: [OffscreenCanvas, OffscreenCanvas] | null = null;

/** Two synthetic pictures (a color chart and a striped pattern) that previews are made from. */
function samplePictures(): [OffscreenCanvas, OffscreenCanvas] {
  if (pictures) return pictures;
  const [w, hh] = [320, 180];
  const a = new OffscreenCanvas(w, hh);
  const g = a.getContext('2d')!;
  const bars = ['#c0c0c0', '#c0c000', '#00c0c0', '#00c000', '#c000c0', '#c00000', '#0000c0'];
  bars.forEach((c, i) => { g.fillStyle = c; g.fillRect((i * w) / bars.length, 0, w / bars.length + 1, hh * 0.7); });
  const grad = g.createLinearGradient(0, 0, w, 0);
  grad.addColorStop(0, '#000');
  grad.addColorStop(1, '#fff');
  g.fillStyle = grad;
  g.fillRect(0, hh * 0.7, w, hh * 0.3);
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.arc(w * 0.5, hh * 0.38, hh * 0.16, 0, Math.PI * 2);
  g.fill();
  const b = new OffscreenCanvas(w, hh);
  const gb = b.getContext('2d')!;
  for (let i = 0; i < 12; i++) { gb.fillStyle = i % 2 ? '#e07b28' : '#2a3f7a'; gb.fillRect(0, (i * hh) / 12, w, hh / 12 + 1); }
  gb.fillStyle = '#f2f2f2';
  gb.font = 'bold 64px sans-serif';
  gb.textAlign = 'center';
  gb.textBaseline = 'middle';
  gb.fillText('B', w / 2, hh / 2);
  pictures = [a, b];
  return pictures;
}

function layerOf(key: string, src: OffscreenCanvas): LayerInput {
  const size: [number, number] = [src.width, src.height];
  return { key, version: 'v', source: () => src, srcSize: size, orientation: 0, placement: placement(defaultPanState(size, FRAME), size, FRAME, true), pre: [], effects: [], opacity: 1, mode: 'over', weight: 1 };
}

/**
 * Draws a tile when it is first on screen (0.3.4). The browsers behind other tabs drew theirs while the
 * editor was starting: a second graphics context and its programs, for pictures nobody was looking at.
 */
const waiting = new WeakMap<Element, () => void>();
let seen: IntersectionObserver | null = null;
function whenSeen(canvas: HTMLCanvasElement, draw: () => void): void {
  waiting.set(canvas, draw);
  seen ??= new IntersectionObserver((entries) => {
    for (const e of entries) {
      if (!e.isIntersecting) continue;
      seen!.unobserve(e.target);
      waiting.get(e.target)?.();
      waiting.delete(e.target);
    }
  });
  seen.observe(canvas);
}

/** Renders a preset's preview with the real compositor (cached), and draws it into `canvas`. */
function drawPreview(canvas: HTMLCanvasElement, c: Component, p: Preset, cacheKey?: string): void {
  const g = canvas.getContext('2d')!;
  g.fillStyle = '#111316';
  g.fillRect(0, 0, canvas.width, canvas.height);
  if (c.type === 'audio-fx' && c.id !== PITCH_SHIFT_ID) {
    g.fillStyle = '#9fd6c4';
    g.font = 'bold 14px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(c.name, canvas.width / 2, canvas.height / 2 - 8);
    g.font = '10px system-ui, sans-serif';
    g.fillStyle = '#9aa1ab';
    g.fillText(p.name, canvas.width / 2, canvas.height / 2 + 12);
    return;
  }
  if (c.type === 'audio-fx') {
    const cents = Number(p.params.cents);
    g.fillStyle = '#9fd6c4';
    g.font = 'bold 22px system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(cents ? `${cents > 0 ? '+' : '−'}${Math.abs(cents / 100)} st` : '0 st', canvas.width / 2, canvas.height / 2 - 6);
    g.font = '10px system-ui, sans-serif';
    g.fillStyle = '#9aa1ab';
    g.fillText(cents ? `×${(2 ** (cents / 1200)).toFixed(3)} frequency` : 'original pitch', canvas.width / 2, canvas.height / 2 + 16);
    return;
  }
  const key = cacheKey ?? `${c.id}#${c.presets.indexOf(p)}`;
  let img = previews.get(key);
  if (!img) {
    if (previewer === undefined) {
      try { previewer = new Compositor(new OffscreenCanvas(THUMB[0], THUMB[1])); } catch { previewer = null; }
    }
    if (!previewer || previewer.failure) return;
    const [a, b] = samplePictures();
    const scale = THUMB[0] / FRAME[0];
    let tracks;
    if (c.type === 'video-fx' && isEffectKind(c.id)) {
      tracks = [{ opacity: 1, layers: [{ ...layerOf('preview:a', a), effects: [createEffect(c.id, structuredClone(p.params) as never)] }] }];
    } else if (c.type === 'transition' && isTransitionKind(c.id)) {
      const spec = createTransition(c.id, p.params, p.interp);
      tracks = [{ opacity: 1, layers: [layerOf('preview:a', a), { ...layerOf('preview:b', b), mode: 'transition' as const, steps: [{ spec, p: 0.4, exit: false }] }] }];
    } else if (c.type === 'generator' && isGeneratorKind(c.id)) {
      const q = { ...structuredClone(COMPONENTS.find((x) => x.id === c.id)!.presets[0].params), ...structuredClone(p.params) };
      const base = layerOf('preview:gen', a);
      const id: LayerInput = c.id === 'text'
        ? { ...base, key: textKey({ ...(DEFAULT_TEXT), ...q } as TextStyle, FRAME[0], FRAME[1]), source: () => rasterizeText({ ...DEFAULT_TEXT, ...q } as TextStyle, FRAME[0], FRAME[1]), srcSize: FRAME, placement: placement(defaultPanState(FRAME, FRAME), FRAME, FRAME, true) }
        : { ...base, key: `preview:gen:${key}`, version: key, srcSize: FRAME, placement: placement(defaultPanState(FRAME, FRAME), FRAME, FRAME, true), generate: generatedUniforms(c.id, { ...GENERATOR_DEFAULTS(c.id), ...q }, FRAME) };
      // Generators show over a dark checkerboard so transparency is visible.
      tracks = [{ opacity: 1, layers: [{ ...layerOf('preview:bg', checker()) }, id] }];
    } else if (c.type === 'compositor' && compositorKindOf(c.id)) {
      // The color chart below, the striped "B" picture above as the map.
      const q = { ...structuredClone(COMPONENTS.find((x) => x.id === c.id)!.presets[0].params), ...structuredClone(p.params) };
      const kind = compositorKindOf(c.id)!;
      tracks = [{ opacity: 1, layers: [layerOf('preview:a', a)] }, { opacity: 1, compositor: { kind, params: { ...structuredClone(COMPOSITOR_INFO[kind].defaults), ...q } }, layers: [layerOf('preview:b', b)] }];
    } else return;
    previewer.render(tracks, FRAME, scale);
    const copy = new OffscreenCanvas(THUMB[0], THUMB[1]);
    copy.getContext('2d')!.drawImage(previewer.canvas, 0, 0);
    img = copy;
    previews.set(key, img);
  }
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
}

const GENERATOR_DEFAULTS = (k: GeneratorKind) => structuredClone(GENERATOR_INFO[k].defaults);
const DEFAULT_TEXT = GENERATOR_INFO.text.defaults as unknown as TextStyle;

let checkerPic: OffscreenCanvas | null = null;
function checker(): OffscreenCanvas {
  if (checkerPic) return checkerPic;
  const c = new OffscreenCanvas(320, 180);
  const g = c.getContext('2d')!;
  for (let y = 0; y < 18; y++) for (let x = 0; x < 32; x++) { g.fillStyle = (x + y) % 2 ? '#2a2d31' : '#1f2124'; g.fillRect(x * 10, y * 10, 10, 10); }
  checkerPic = c;
  return c;
}

// User preset backup (0.2.2): a JSON file the user saves and opens; nothing leaves the browser otherwise.

function exportPresetsFile(app: AppT): void {
  const blob = new Blob([exportUserPresets()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'SandBox user presets.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  app.notify('User presets exported.');
}

function importPresetsFile(app: AppT): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,application/json';
  input.addEventListener('change', () => {
    const f = input.files?.[0];
    if (!f) return;
    void f.text().then((text) => {
      try {
        const dry = importUserPresets(text, false, true);
        const replace = dry.conflicts > 0 && confirm(`${dry.conflicts} preset${dry.conflicts === 1 ? ' has' : 's have'} the name of one of your user presets. Replace yours with the backup's? (Cancel keeps yours.)`);
        const r = importUserPresets(text, replace);
        app.notify(`Imported ${r.added} preset${r.added === 1 ? '' : 's'}${r.replaced ? `, replaced ${r.replaced}` : ''}${r.skipped ? `, skipped ${r.skipped}` : ''}.`);
      } catch (e) {
        app.notify((e as Error).message, 'error');
      }
    });
  });
  input.click();
}
