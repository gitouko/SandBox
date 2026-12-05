/** Project Media and Video FX panels. */

import type { App } from '../app.ts';
import type { Asset, Id } from '../core/model.ts';
import { EFFECT_INFO, type EffectKind } from '../core/effects.ts';
import { TICKS_PER_SECOND } from '../core/time.ts';
import { formatBytes, formatSeconds, h, icon, iconButton } from './dom.ts';
import { showMenu } from './menu.ts';
import { ASSET_MIME, FX_MIME } from './timeline.ts';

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
  onRelink: ((asset: Asset) => void) | null = null;
  onReplace: ((asset: Asset) => void) | null = null;

  constructor(app: App) {
    this.app = app;
    this.list = h('div', { class: 'media-list', role: 'list' });
    const importBtn = h('button', { type: 'button', class: 'primary', onclick: () => void this.import() }, icon('import', 14), 'Import Media…');
    this.el = h('div', { class: 'media-panel' },
      h('div', { class: 'panel-toolbar' }, importBtn, h('span', { class: 'hint' }, 'Drag to the timeline or double-click to add at the cursor')),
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
    // Media identity and thumbnail readiness: relinking or a finished thumbnail redraws the list.
    const media = Object.keys(assets).map((id) => `${lib.generation(id)}${lib.thumbnail(id) ? '+' : ''}`).join(',');
    if (assets === this.lastAssets && media === this.lastMedia) return;
    this.lastAssets = assets;
    this.lastMedia = media;
    const list = Object.values(assets);
    if (!list.length) {
      this.list.replaceChildren(h('div', { class: 'empty' }, icon('import', 28), h('p', {}, 'No media yet'), h('p', { class: 'hint' }, 'Import video, audio or images, or drop files here. Files stay on your computer.')));
      return;
    }
    this.list.replaceChildren(...list.map((a) => this.item(a)));
  }

  private item(a: Asset): HTMLElement {
    const app = this.app;
    const missing = !app.library.has(a.id);
    const thumb = h('canvas', { class: 'thumb', width: '96', height: '54' });
    const g = thumb.getContext('2d')!;
    g.fillStyle = '#111316';
    g.fillRect(0, 0, 96, 54);
    const bmp = missing || a.kind === 'audio' ? null : app.library.thumbnail(a.id);
    if (bmp) g.drawImage(bmp, 0, 0, 96, 54);
    const parts: string[] = [];
    if (a.video && a.kind !== 'audio') parts.push(`${a.video.width}×${a.video.height}`);
    if (a.video?.fps) parts.push(`${a.video.fps.toFixed(a.video.fps % 1 ? 3 : 0)} fps`);
    if (a.audio) parts.push(`${(a.audio.sampleRate / 1000).toFixed(1)} kHz ${a.audio.channels === 1 ? 'mono' : 'stereo'}`);
    const codecs = [a.kind !== 'audio' ? a.video?.codec : null, a.audio?.codec].filter(Boolean).join(' / ');
    const el = h('div', { class: `media-item${missing ? ' missing' : ''}`, role: 'listitem', draggable: missing ? 'false' : 'true', tabindex: '0', title: `${a.name}\n${formatBytes(a.size)} · ${codecs}` },
      a.kind === 'audio' || missing ? h('div', { class: 'thumb icon-thumb' }, icon(a.kind === 'audio' ? 'wave' : a.kind === 'image' ? 'eye' : 'film', 22)) : thumb,
      h('div', { class: 'media-meta' },
        h('div', { class: 'media-name' }, a.name),
        h('div', { class: 'media-info' }, missing ? 'Offline: locate the file to reconnect' : `${a.kind === 'image' ? 'Image' : formatSeconds(a.duration / TICKS_PER_SECOND)}${a.loop ? ' · looping' : ''} · ${parts.join(' · ')}`),
      ),
      missing ? h('button', { type: 'button', class: 'relink', onclick: () => this.onRelink?.(a) }, icon('link', 14), 'Locate') : null,
    );
    el.addEventListener('dragstart', (e) => { e.dataTransfer!.setData(ASSET_MIME, a.id); e.dataTransfer!.effectAllowed = 'copy'; });
    const add = () => { if (!missing) app.insertAsset(a.id, app.time, app.activeTrack, app.activeTrack); };
    el.addEventListener('dblclick', add);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter') add(); });
    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      const used = app.project.tracks.some((t) => t.events.some((ev) => ev.source.kind === 'media' && ev.source.assetId === a.id));
      showMenu(e.clientX, e.clientY, [
        { label: 'Add at Cursor', key: 'Enter', run: add, disabled: missing },
        null,
        { label: 'Replace Media…', run: () => this.onReplace?.(a) },
        { label: 'Locate File…', run: () => this.onRelink?.(a) },
        { label: 'Loop Media', checked: !!a.loop, disabled: a.kind === 'image', run: () => app.setLoop(a.id, !a.loop) },
        null,
        { label: used ? 'Remove from Project (in use)' : 'Remove from Project', disabled: used, run: () => app.removeAsset(a.id, `Remove ${a.name}`) },
      ]);
    });
    return el;
  }
}

const FX_TEXT: Record<EffectKind, string> = {
  hsl: 'Turns hue and scales saturation and luminance in the HSL model.',
  invert: 'Blends each color channel toward its opposite.',
  vignette: 'Covers the frame edges with a feathered elliptical color.',
};

export class FxPanel {
  readonly el: HTMLElement;
  private readonly app: App;
  onOpenEvent: ((id: Id, tab?: string) => void) | null = null;

  constructor(app: App) {
    this.app = app;
    this.el = h('div', { class: 'fx-panel', role: 'list' },
      ...(Object.keys(EFFECT_INFO) as EffectKind[]).map((k) => {
        const item = h('div', { class: 'fx-item', role: 'listitem', draggable: 'true', tabindex: '0' },
          h('div', { class: 'fx-icon' }, icon('fx', 20)),
          h('div', { class: 'media-meta' }, h('div', { class: 'media-name' }, EFFECT_INFO[k].name), h('div', { class: 'media-info' }, FX_TEXT[k])),
          iconButton('plus', `Add ${EFFECT_INFO[k].name} to the selected video events`, () => this.apply(k)),
        );
        item.addEventListener('dragstart', (e) => { e.dataTransfer!.setData(FX_MIME, k); e.dataTransfer!.effectAllowed = 'copy'; });
        item.addEventListener('keydown', (e) => { if (e.key === 'Enter') this.apply(k); });
        return item;
      }),
      h('p', { class: 'hint pad' }, 'Select video events and press +, or drag an effect onto an event: onto a selected event it goes to every selected video event, onto another event to that event alone.'),
    );
  }

  private apply(kind: EffectKind): void {
    const added = this.app.addEffect(kind);
    if (added) this.onOpenEvent?.(added.eventId, added.fxId);
  }
}
