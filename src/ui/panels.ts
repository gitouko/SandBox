/**
 * The Project Media panel (0.2.1). Its entries are the project's logical
 * media entries (assets): each has its own identity, Media FX and looping,
 * whichever file it reads. Grouped view gathers the entries that read one file
 * under that file (expandable); Individual view lists every entry on its own.
 * Click selects an entry (Ctrl+click adds, Shift+click a range), so several
 * can be replaced by one file at once; a group's menu replaces all of it.
 */

import type { App } from '../app.ts';
import type { Asset, Id } from '../core/model.ts';
import { entryName } from '../core/model.ts';
import { physicalKey } from '../media/library.ts';
import { TICKS_PER_SECOND } from '../core/time.ts';
import { formatBytes, formatSeconds, h, icon } from './dom.ts';
import { showMenu } from './menu.ts';
import { ASSET_MIME } from './timeline.ts';

export const MEDIA_ACCEPT = 'video/mp4,video/webm,video/quicktime,audio/*,image/png,image/jpeg,image/webp,.mp4,.m4v,.mov,.webm,.mkv,.mp3,.wav,.m4a,.aac,.ogg,.opus,.flac,.png,.jpg,.jpeg,.webp';

export async function pickMediaFiles(): Promise<{ files: File[]; handles: (FileSystemFileHandle | null)[] }> {
  const picker = (window as unknown as { showOpenFilePicker?: (o: object) => Promise<FileSystemFileHandle[]> }).showOpenFilePicker;
  if (picker) {
    try {
      const handles = await picker({ multiple: true, types: [{ description: 'Media', accept: { 'video/*': ['.mp4', '.m4v', '.mov', '.webm', '.mkv'], 'audio/*': ['.mp3', '.wav', '.m4a', '.aac', '.ogg', '.opus', '.flac'], 'image/*': ['.png', '.jpg', '.jpeg', '.webp'] } }] });
      return { files: await Promise.all(handles.map((x) => x.getFile())), handles };
    } catch (e) {
      if ((e as DOMException).name === 'AbortError') return { files: [], handles: [] };
    }
  }
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', multiple: true, accept: MEDIA_ACCEPT });
    input.addEventListener('change', () => resolve({ files: [...(input.files ?? [])], handles: [] }));
    input.addEventListener('cancel', () => resolve({ files: [], handles: [] }));
    input.click();
  });
}

export class MediaPanel {
  readonly el: HTMLElement;
  private list: HTMLElement;
  private lastAssets: unknown = null;
  private lastMedia = '';
  private readonly app: App;
  /** Selected entries (asset ids), for replacing several at once. */
  private selected = new Set<Id>();
  private anchor: Id | null = null;
  /** Expanded groups, by file. */
  private open = new Set<string>();
  private viewBtns: HTMLButtonElement[];
  onRelink: ((asset: Asset) => void) | null = null;
  onReplace: ((assets: Asset[]) => void) | null = null;
  onMediaFx: ((asset: Asset) => void) | null = null;
  onProperties: ((asset: Asset) => void) | null = null;

  constructor(app: App) {
    this.app = app;
    this.list = h('div', { class: 'media-list', role: 'tree', 'aria-label': 'Project media', 'aria-multiselectable': 'true' });
    const importBtn = h('button', { type: 'button', class: 'primary', onclick: () => void this.import() }, icon('import', 14), 'Import Media…');
    const view = (v: 'grouped' | 'individual', label: string, title: string) => h('button', { type: 'button', class: 'toggle view-btn', title, 'aria-pressed': 'false', onclick: () => { app.setPref('mediaView', v); this.lastAssets = null; this.render(); } }, label);
    this.viewBtns = [view('grouped', 'Grouped', 'Entries that read the same file are shown under it (expand to see each)'), view('individual', 'Individual', 'Every media entry on its own, with the file it reads')];
    this.el = h('div', { class: 'media-panel' },
      h('div', { class: 'panel-toolbar' }, importBtn, h('span', { class: 'view-switch', role: 'group', 'aria-label': 'Media view' }, ...this.viewBtns), h('span', { class: 'hint' }, 'Drag to the timeline or double-click to add at the cursor')),
      this.list,
    );
    this.el.addEventListener('dragover', (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); this.el.classList.add('drop'); } });
    this.el.addEventListener('dragleave', () => this.el.classList.remove('drop'));
    this.el.addEventListener('drop', (e) => {
      e.preventDefault();
      this.el.classList.remove('drop');
      if (e.dataTransfer?.files.length) void app.importFiles([...e.dataTransfer.files]);
    });
  }

  private async import(): Promise<void> {
    const { files, handles } = await pickMediaFiles();
    if (files.length) await this.app.importFiles(files, handles);
  }

  render(): void {
    const assets = this.app.project.assets;
    const lib = this.app.library;
    const mode = this.app.prefs.mediaView;
    // Media identity and thumbnail readiness: relinking or a finished thumbnail redraws the list.
    const media = `${mode}|${[...this.selected].join()}|${[...this.open].join()}|${Object.keys(assets).map((id) => `${lib.resource(id)}${lib.generation(id)}${lib.thumbnail(id) ? '+' : ''}`).join(',')}`;
    if (assets === this.lastAssets && media === this.lastMedia) return;
    this.lastAssets = assets;
    this.lastMedia = media;
    this.viewBtns.forEach((b, i) => { const on = (i === 0) === (mode === 'grouped'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    for (const id of [...this.selected]) if (!assets[id]) this.selected.delete(id);
    const list = Object.values(assets);
    if (!list.length) {
      this.list.replaceChildren(h('div', { class: 'empty' }, icon('import', 28), h('p', {}, 'No media yet'), h('p', { class: 'hint' }, 'Import video, audio or images, or drop files here. Files stay on your computer.')));
      return;
    }
    if (mode === 'individual') { this.list.replaceChildren(...list.map((a) => this.item(a, false))); return; }
    // Grouped: entries reading one file (same physical identity) together, in first-seen order.
    const groups = new Map<string, Asset[]>();
    for (const a of list) {
      const key = physicalKey(a) ?? `entry:${a.id}`;
      groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    const rows: HTMLElement[] = [];
    for (const [key, members] of groups) {
      if (members.length === 1) { rows.push(this.item(members[0], false)); continue; }
      rows.push(this.groupRow(key, members));
      if (this.open.has(key)) rows.push(...members.map((a) => this.item(a, true)));
    }
    this.list.replaceChildren(...rows);
  }

  private thumb(a: Asset, missing: boolean): HTMLElement {
    if (a.kind === 'audio' || missing) return h('div', { class: 'thumb icon-thumb' }, icon(a.kind === 'audio' ? 'wave' : a.kind === 'image' ? 'eye' : 'film', 22));
    const thumb = h('canvas', { class: 'thumb', width: '96', height: '54' });
    const g = thumb.getContext('2d')!;
    g.fillStyle = '#111316';
    g.fillRect(0, 0, 96, 54);
    const bmp = this.app.library.thumbnail(a.id);
    if (bmp) g.drawImage(bmp, 0, 0, 96, 54);
    return thumb;
  }

  private describe(a: Asset, missing: boolean): string {
    const parts: string[] = [];
    if (a.video && a.kind !== 'audio') parts.push(`${a.video.width}×${a.video.height}`);
    if (a.video?.fps) parts.push(`${a.video.fps.toFixed(a.video.fps % 1 ? 3 : 0)} fps`);
    if (a.audio) parts.push(`${(a.audio.sampleRate / 1000).toFixed(1)} kHz ${a.audio.channels === 1 ? 'mono' : 'stereo'}`);
    return missing ? 'Offline: locate the file to reconnect' : `${a.kind === 'image' ? 'Image' : formatSeconds(a.duration / TICKS_PER_SECOND)}${a.loop ? ' · looping' : ''} · ${parts.join(' · ')}`;
  }

  private uses(id: Id): number {
    let n = 0;
    for (const t of this.app.project.tracks) for (const e of t.events) if (e.source.kind === 'media' && e.source.assetId === id) n++;
    return n;
  }

  /** A file read by several entries: expand to see them; its menu acts on all of them. */
  private groupRow(key: string, members: Asset[]): HTMLElement {
    const a = members[0];
    const missing = !this.app.library.has(a.id);
    const open = this.open.has(key);
    const fx = members.filter((m) => m.effects?.some((f) => !f.bypass)).length;
    const toggle = () => { if (open) this.open.delete(key); else this.open.add(key); this.lastAssets = null; this.render(); };
    const el = h('div', { class: `media-item media-group${missing ? ' missing' : ''}`, role: 'treeitem', 'aria-expanded': String(open), tabindex: '0', title: `${a.name}: read by ${members.length} media entries` },
      h('button', { type: 'button', class: 'expander', 'aria-label': open ? 'Collapse' : 'Expand', onclick: (ev: Event) => { ev.stopPropagation(); toggle(); } }, open ? '▾' : '▸'),
      this.thumb(a, missing),
      h('div', { class: 'media-meta' },
        h('div', { class: 'media-name' }, a.name),
        h('div', { class: 'media-info' }, `${members.length} entries${fx ? ` · Media FX on ${fx}` : ''} · ${this.describe(a, missing)}`),
      ),
    );
    el.addEventListener('dblclick', toggle);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } if (e.key === 'ArrowRight' && !open) toggle(); if (e.key === 'ArrowLeft' && open) toggle(); });
    el.addEventListener('click', () => { this.selected = new Set(members.map((m) => m.id)); this.anchor = a.id; this.lastAssets = null; this.render(); });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      showMenu(e.clientX, e.clientY, [
        { label: open ? 'Collapse' : 'Expand', run: toggle },
        null,
        { label: `Replace All ${members.length} Entries…`, run: () => this.onReplace?.(members) },
        { label: 'Locate File…', run: () => this.onRelink?.(a), disabled: !missing },
      ]);
    });
    return el;
  }

  private select(a: Asset, e: MouseEvent): void {
    const ids = Object.keys(this.app.project.assets);
    if (e.shiftKey && this.anchor && ids.includes(this.anchor)) {
      const [i, j] = [ids.indexOf(this.anchor), ids.indexOf(a.id)].sort((x, y) => x - y);
      this.selected = new Set(ids.slice(i, j + 1));
    } else if (e.ctrlKey || e.metaKey) {
      if (this.selected.has(a.id)) this.selected.delete(a.id); else this.selected.add(a.id);
      this.anchor = a.id;
    } else {
      this.selected = new Set([a.id]);
      this.anchor = a.id;
    }
    this.lastAssets = null;
    this.render();
  }

  private item(a: Asset, member: boolean): HTMLElement {
    const app = this.app;
    const missing = !app.library.has(a.id);
    const codecs = [a.kind !== 'audio' ? a.video?.codec : null, a.audio?.codec].filter(Boolean).join(' / ');
    const own = entryName(a);
    const fx = a.effects?.filter((f) => !f.bypass).length ?? 0;
    const el = h('div', { class: `media-item${missing ? ' missing' : ''}${member ? ' member' : ''}${this.selected.has(a.id) ? ' selected' : ''}`, role: 'treeitem', 'aria-selected': String(this.selected.has(a.id)), draggable: missing ? 'false' : 'true', tabindex: '0', title: `${own}${own !== a.name ? `\nReads ${a.name}` : ''}${a.origin ? `\nVEGAS media: ${a.origin}` : ''}\n${formatBytes(a.size)} · ${codecs}` },
      this.thumb(a, missing),
      h('div', { class: 'media-meta' },
        h('div', { class: 'media-name' }, own, fx ? h('span', { class: 'badge', title: `${fx} Media FX` }, 'fx') : null),
        own !== a.name && !missing ? h('div', { class: 'media-info' }, `→ ${a.name}`) : null,
        h('div', { class: 'media-info' }, `${this.describe(a, missing)} · ${this.uses(a.id)} event${this.uses(a.id) === 1 ? '' : 's'}`),
      ),
      missing ? h('button', { type: 'button', class: 'relink', onclick: (ev: Event) => { ev.stopPropagation(); this.onRelink?.(a); } }, icon('link', 14), 'Locate') : null,
    );
    el.addEventListener('dragstart', (e) => { e.dataTransfer!.setData(ASSET_MIME, a.id); e.dataTransfer!.effectAllowed = 'copy'; });
    el.addEventListener('click', (e) => this.select(a, e));
    const add = () => { if (!missing) app.insertAsset(a.id, app.time, app.activeTrack, app.activeTrack); };
    el.addEventListener('dblclick', add);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      if (!this.selected.has(a.id)) { this.selected = new Set([a.id]); this.anchor = a.id; this.lastAssets = null; this.render(); }
      const sel = [...this.selected].map((id) => app.project.assets[id]).filter(Boolean);
      const used = this.uses(a.id) > 0;
      showMenu(e.clientX, e.clientY, [
        { label: 'Add at Cursor', key: 'Enter', run: add, disabled: missing },
        null,
        { label: 'Replace Media…', run: () => this.onReplace?.([a]) },
        ...(sel.length > 1 ? [{ label: `Replace ${sel.length} Selected Entries…`, run: () => this.onReplace?.(sel) }] : []),
        { label: 'Locate File…', run: () => this.onRelink?.(a) },
        { label: 'Media FX…', run: () => this.onMediaFx?.(a), disabled: !a.video || a.kind === 'audio' },
        { label: 'Media Properties…', run: () => this.onProperties?.(a) },
        { label: 'Loop Media', checked: !!a.loop, disabled: a.kind === 'image', run: () => app.setLoop(a.id, !a.loop) },
        null,
        { label: used ? 'Remove from Project (in use)' : 'Remove from Project', disabled: used, run: () => app.removeAsset(a.id, `Remove ${own}`) },
      ]);
    });
    return el;
  }
}
