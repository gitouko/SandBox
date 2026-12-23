/**
 * The Project Media panel (0.2.1). Its entries are the project's logical
 * media entries (assets): each has its own identity, Media FX and looping,
 * whichever file it reads. Grouped view gathers the entries that read one file
 * under that file (expandable); Individual view lists every entry on its own.
 * Click selects an entry (Ctrl+click adds, Shift+click a range), so several
 * can be replaced by one file at once. A group's menu offers the entries'
 * commands for all of them, the selected ones or one of them.
 */

import type { App } from '../app.ts';
import type { Asset, Id, Subclip } from '../core/model.ts';
import { entryName } from '../core/model.ts';
import { physicalKey } from '../media/library.ts';
import { TICKS_PER_SECOND } from '../core/time.ts';
import { formatBytes, formatSeconds, h, icon } from './dom.ts';
import { showMenu, type MenuItem } from './menu.ts';
import { ASSET_MIME, SUBCLIP_DATA } from './timeline.ts';
import { subclipDialog, subclipMenu } from './eventMenus.ts';
import { removeSubclips, subclipUses, subclipsOf } from '../core/subclips.ts';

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
  private lastSubclips: unknown = null;
  private lastMedia = '';
  private readonly app: App;
  /** Selected entries (asset ids), for replacing several at once. */
  private selected = new Set<Id>();
  private anchor: Id | null = null;
  /** Expanded groups, by file. */
  private open = new Set<string>();
  private viewBtns: HTMLButtonElement[];
  onRelink: ((assets: Asset | Asset[]) => void) | null = null;
  onReplace: ((assets: Asset[]) => void) | null = null;
  onMediaFx: ((asset: Asset) => void) | null = null;
  onProperties: ((asset: Asset) => void) | null = null;
  onGroupProperties: ((assets: Asset[]) => void) | null = null;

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
    const subclips = subclipsOf(this.app.project);
    const lib = this.app.library;
    const mode = this.app.prefs.mediaView;
    // Media identity and thumbnail readiness: relinking or a finished thumbnail redraws the list.
    const media = `${mode}|${[...this.selected].join()}|${[...this.open].join()}|${Object.keys(assets).map((id) => `${lib.resource(id)}${lib.generation(id)}${lib.thumbnail(id) ? '+' : ''}`).join(',')}`;
    if (assets === this.lastAssets && subclips === this.lastSubclips && media === this.lastMedia) return;
    this.lastAssets = assets;
    this.lastSubclips = subclips;
    this.lastMedia = media;
    this.viewBtns.forEach((b, i) => { const on = (i === 0) === (mode === 'grouped'); b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    for (const id of [...this.selected]) if (!assets[id] && !subclips.some((s) => s.id === id)) this.selected.delete(id);
    // Subclips (0.3.4) stand under the entry they are part of.
    const under = new Map<Id, Subclip[]>();
    for (const s of subclips) under.set(s.assetId, [...(under.get(s.assetId) ?? []), s]);
    const withParts = (a: Asset, member: boolean): HTMLElement[] => [this.item(a, member), ...(under.get(a.id) ?? []).map((s) => this.subclipRow(s, a))];
    const list = Object.values(assets);
    if (!list.length) {
      this.list.replaceChildren(h('div', { class: 'empty' }, icon('import', 28), h('p', {}, 'No media yet'), h('p', { class: 'hint' }, 'Import video, audio or images, or drop files here. Files stay on your computer.')));
      return;
    }
    if (mode === 'individual') { this.list.replaceChildren(...list.flatMap((a) => withParts(a, false))); return; }
    // Grouped: entries reading one file (same physical identity) together, in first-seen order.
    const groups = new Map<string, Asset[]>();
    for (const a of list) {
      const key = physicalKey(a) ?? `entry:${a.id}`;
      groups.set(key, [...(groups.get(key) ?? []), a]);
    }
    const rows: HTMLElement[] = [];
    for (const [key, members] of groups) {
      if (members.length === 1) { rows.push(...withParts(members[0], false)); continue; }
      rows.push(this.groupRow(key, members));
      if (this.open.has(key)) rows.push(...members.flatMap((a) => withParts(a, true)));
    }
    this.list.replaceChildren(...rows);
  }

  /** Brings an entry or a subclip into view and selects it, opening the group it is in. */
  reveal(id: Id): void {
    const p = this.app.project;
    const owner = p.assets[id] ? id : subclipsOf(p).find((s) => s.id === id)?.assetId;
    const a = owner ? p.assets[owner] : undefined;
    if (!a) return;
    const key = physicalKey(a);
    if (key && Object.values(p.assets).filter((x) => physicalKey(x) === key).length > 1) this.open.add(key);
    this.selected = new Set([id]);
    this.anchor = id;
    this.lastAssets = null;
    this.render();
    const row = this.list.querySelector<HTMLElement>(`[data-id="${CSS.escape(id)}"]`);
    row?.scrollIntoView({ block: 'nearest' });
    row?.focus({ preventScroll: true });
  }

  private subclipRow(s: Subclip, a: Asset): HTMLElement {
    const app = this.app;
    const missing = !app.library.has(a.id);
    const uses = subclipUses(app.project, s.id).length;
    const sec = (t: number) => `${(t / TICKS_PER_SECOND).toFixed(3)} s`;
    const what = s.stream ?? (a.video && a.kind !== 'audio' && a.audio ? 'both' : a.audio && a.kind === 'audio' ? 'audio' : 'video');
    const el = h('div', { class: `media-item member subclip${missing ? ' missing' : ''}${this.selected.has(s.id) ? ' selected' : ''}`, 'data-id': s.id, role: 'treeitem', 'aria-selected': String(this.selected.has(s.id)), draggable: missing ? 'false' : 'true', tabindex: '0', title: `${s.name}: a part of ${entryName(a)}${s.native ? `\nVEGAS media: ${s.native.path}` : ''}` },
      h('div', { class: 'thumb icon-thumb' }, icon('subclip', 22)),
      h('div', { class: 'media-meta' },
        h('div', { class: 'media-name' }, s.name),
        h('div', { class: 'media-info' }, `${sec(s.length)} · from ${sec(s.start)} to ${sec(s.start + s.length)}${s.reverse ? ' · reversed' : ''}${what === 'audio' ? ' · sound' : what === 'video' ? ' · picture' : ''} · ${uses} event${uses === 1 ? '' : 's'}`),
      ),
    );
    const add = () => { if (!missing) app.insertSubclip(s.id, app.time, app.activeTrack, app.activeTrack); };
    el.addEventListener('dragstart', (e) => { e.dataTransfer!.setData(ASSET_MIME, SUBCLIP_DATA + s.id); e.dataTransfer!.effectAllowed = 'copy'; });
    el.addEventListener('click', () => { this.selected = new Set([s.id]); this.anchor = s.id; this.lastAssets = null; this.render(); });
    el.addEventListener('dblclick', add);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); if (e.key === 'F2') subclipDialog(app, s.id); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); showMenu(e.clientX, e.clientY, subclipMenu(app, s, (id) => this.reveal(id))); });
    return el;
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

  /** A file read by several entries: expand to see them; its menu acts on them all, a selection of them, or one. */
  private groupRow(key: string, members: Asset[]): HTMLElement {
    const a = members[0];
    const missing = members.some((m) => !this.app.library.has(m.id));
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
      missing ? h('button', { type: 'button', class: 'relink', onclick: (ev: Event) => { ev.stopPropagation(); this.onRelink?.(members); } }, icon('link', 14), 'Locate') : null,
    );
    el.addEventListener('dblclick', toggle);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } if (e.key === 'ArrowRight' && !open) toggle(); if (e.key === 'ArrowLeft' && open) toggle(); });
    el.addEventListener('click', () => { this.selected = new Set(members.map((m) => m.id)); this.anchor = a.id; this.lastAssets = null; this.render(); });
    el.addEventListener('contextmenu', (e) => { e.preventDefault(); showMenu(e.clientX, e.clientY, this.groupMenu(members, open, toggle)); });
    return el;
  }

  /**
   * The group's commands: the same commands as an entry's menu, aimed
   * explicitly at all entries, the selected ones or one of them. Entries keep
   * their own settings; where they differ the menu names each entry instead
   * of picking one.
   */
  private groupMenu(members: Asset[], open: boolean, toggle: () => void): (MenuItem | null)[] {
    const app = this.app;
    const missing = !app.library.has(members[0].id);
    const chosen = members.filter((m) => this.selected.has(m.id));
    const some = chosen.length > 0 && chosen.length < members.length;
    const label = (m: Asset) => {
      const n = this.uses(m.id);
      const fx = m.effects?.length ?? 0;
      return `${entryName(m)}  (${n} event${n === 1 ? '' : 's'}${fx ? `, ${fx} Media FX` : ''}${m.loop ? ', looping' : ''})`;
    };
    const each = (run: (m: Asset) => void, disabled?: (m: Asset) => boolean): MenuItem[] => members.map((m) => ({ label: label(m), run: () => run(m), disabled: disabled?.(m) }));
    const add = (m: Asset) => app.insertAsset(m.id, app.time, app.activeTrack, app.activeTrack);
    // Entries that would add the same picture and sound: same Media FX (ignoring ids) and looping.
    const config = (m: Asset) => JSON.stringify([(m.effects ?? []).map(({ id: _id, ...f }) => f), !!m.loop]);
    const distinct = new Set(members.map(config)).size;
    const addTarget = chosen.length === 1 ? chosen[0] : distinct === 1 ? members[0] : null;
    const looping = members.filter((m) => m.loop).length;
    const unused = members.filter((m) => this.uses(m.id) === 0 && !subclipsOf(app.project).some((s) => s.assetId === m.id));
    const withFx = members.filter((m) => m.effects?.length);
    const others = (from: Asset) => (some ? chosen : members).filter((m) => m.id !== from.id);
    return [
      { label: open ? 'Collapse' : 'Expand', run: toggle },
      null,
      addTarget
        ? { label: 'Add at Cursor', key: 'Enter', run: () => add(addTarget), disabled: missing }
        : { label: 'Add at Cursor', title: 'The entries differ (Media FX or looping): choose which one to add', run: () => {}, disabled: missing, items: each(add) },
      null,
      { label: `Replace All ${members.length} Entries…`, run: () => this.onReplace?.(members) },
      ...(some ? [{ label: `Replace ${chosen.length} Selected Entr${chosen.length === 1 ? 'y' : 'ies'}…`, run: () => this.onReplace?.(chosen) }] : []),
      { label: 'Replace One Entry', run: () => {}, items: each((m) => this.onReplace?.([m])) },
      { label: 'Locate File…', title: 'Locate the file for the entries that read it', run: () => this.onRelink?.(members) },
      null,
      {
        label: 'Media FX', run: () => {}, disabled: !members[0].video || members[0].kind === 'audio',
        items: [
          ...each((m) => this.onMediaFx?.(m)),
          ...(withFx.length ? [null, ...withFx.map((m): MenuItem => ({ label: `Copy ${entryName(m)}'s Media FX to ${others(m).length} ${some ? 'Selected' : 'Other'} Entr${others(m).length === 1 ? 'y' : 'ies'}`, disabled: !others(m).length, run: () => app.copyMediaFx(m.id, others(m).map((x) => x.id)) }))] : []),
        ],
      },
      { label: 'Media Properties', run: () => {}, items: [{ label: 'Shared File and All Entries…', run: () => this.onGroupProperties?.(members) }, null, ...each((m) => this.onProperties?.(m))] },
      {
        label: looping === 0 || looping === members.length ? 'Loop Media (all entries)' : `Loop Media (mixed: ${looping} of ${members.length})`,
        checked: looping === members.length, disabled: members[0].kind === 'image',
        title: looping && looping < members.length ? 'Some entries loop and some do not: choosing this makes all of them loop' : undefined,
        run: () => app.setLoops(members.map((m) => m.id), looping !== members.length),
      },
      null,
      unused.length === members.length
        ? { label: 'Remove from Project', run: () => app.removeAssets(unused.map((m) => m.id), `Remove ${members.length} media entries`) }
        : { label: unused.length ? `Remove ${unused.length} Unused Entr${unused.length === 1 ? 'y' : 'ies'}` : 'Remove from Project (in use)', disabled: !unused.length, title: 'Entries that events read stay in the project', run: () => app.removeAssets(unused.map((m) => m.id), `Remove ${unused.length} unused media entr${unused.length === 1 ? 'y' : 'ies'}`) },
    ];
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
    const el = h('div', { class: `media-item${missing ? ' missing' : ''}${member ? ' member' : ''}${this.selected.has(a.id) ? ' selected' : ''}`, 'data-id': a.id, role: 'treeitem', 'aria-selected': String(this.selected.has(a.id)), draggable: missing ? 'false' : 'true', tabindex: '0', title: `${own}${own !== a.name ? `\nReads ${a.name}` : ''}${a.origin ? `\nVEGAS media: ${a.origin}` : ''}\n${formatBytes(a.size)} · ${codecs}` },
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
      const parts = subclipsOf(app.project).filter((s) => s.assetId === a.id).length;
      const used = this.uses(a.id) > 0 || parts > 0;
      showMenu(e.clientX, e.clientY, [
        { label: 'Add at Cursor', key: 'Enter', run: add, disabled: missing },
        null,
        { label: 'Replace Media…', run: () => this.onReplace?.([a]) },
        ...(sel.length > 1 ? [{ label: `Replace ${sel.length} Selected Entries…`, run: () => this.onReplace?.(sel) }] : []),
        { label: 'Locate File…', run: () => this.onRelink?.(a) },
        { label: 'New Subclip…', title: 'Names a part of this file, to use on the timeline again and again', disabled: a.kind === 'image', run: () => subclipDialog(app, null, a.id) },
        null,
        { label: 'Media FX…', run: () => this.onMediaFx?.(a), disabled: !a.video || a.kind === 'audio' },
        { label: 'Media Properties…', run: () => this.onProperties?.(a) },
        { label: 'Loop Media', checked: !!a.loop, disabled: a.kind === 'image', run: () => app.setLoop(a.id, !a.loop) },
        null,
        ...(parts ? [{ label: `Remove Its ${parts} Subclip${parts === 1 ? '' : 's'}`, title: 'Events made from them stay as they are', run: () => app.edit('Remove subclips', (p) => removeSubclips(p, subclipsOf(p).filter((s) => s.assetId === a.id).map((s) => s.id))) }] : []),
        { label: used ? `Remove from Project (${this.uses(a.id) ? 'in use' : 'has subclips'})` : 'Remove from Project', disabled: used, run: () => app.removeAsset(a.id, `Remove ${own}`) },
      ]);
    });
    return el;
  }
}
