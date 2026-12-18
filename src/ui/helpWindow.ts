/**
 * Help & Introduction (0.3.0): the owner's guide (rendered at build time from `help/*.md`) and a
 * Reference generated from SandBox itself (shortcuts, every component, what this browser can do),
 * with a searchable table of contents. A floating window: the editor stays usable beside it. It needs
 * no GPU and no project, so it opens even when the editor could not start.
 */

import chapters from 'virtual:sandbox-help';
import type { HelpChapter } from 'virtual:sandbox-help';
import { APP_VERSION } from '../app.ts';
import { SHORTCUTS } from './shortcuts.ts';
import { TYPE_LABELS, componentsOf, type ComponentType } from '../core/components.ts';
import { probe, required } from '../capabilities.ts';
import { h } from './dom.ts';
import { toolWindow, type ToolWindow } from './toolWindow.ts';

type Topic = { id: string; title: string; kind: 'chapter' | 'reference'; text: () => string; render: () => Node[] };

const reference: Topic[] = [
  {
    id: 'reference:shortcuts', title: 'Keyboard shortcuts', kind: 'reference',
    text: () => SHORTCUTS.map(([k, v]) => `${k} ${v}`).join(' '),
    render: () => [h('h1', {}, 'Keyboard shortcuts'), h('table', { class: 'shortcuts' }, ...SHORTCUTS.map(([k, v]) => h('tr', {}, h('td', {}, h('kbd', {}, k)), h('td', {}, v))))],
  },
  {
    id: 'reference:components', title: 'Effects, transitions and generators', kind: 'reference',
    text: () => (Object.keys(TYPE_LABELS) as ComponentType[]).flatMap((t) => componentsOf(t).map((c) => `${c.name} ${c.category} ${c.description}`)).join(' '),
    render: () => {
      const out: Node[] = [h('h1', {}, 'Effects, transitions and generators')];
      for (const t of Object.keys(TYPE_LABELS) as ComponentType[]) {
        const list = componentsOf(t);
        out.push(h('h2', { id: `components-${t}` }, `${TYPE_LABELS[t]} (${list.length})`));
        const cats = [...new Set(list.map((c) => c.category))].sort();
        for (const cat of cats) {
          out.push(h('h3', {}, cat), h('dl', { class: 'component-list' }, ...list.filter((c) => c.category === cat).sort((a, b) => a.name.localeCompare(b.name)).flatMap((c) => [h('dt', {}, c.name), h('dd', {}, c.description)])));
        }
      }
      return out;
    },
  },
  {
    id: 'reference:browser', title: 'This browser', kind: 'reference',
    text: () => 'browser support codecs decode encode H.264 AAC Opus VP9 FLAC WebCodecs WebGL file access storage',
    render: () => {
      const table = h('table', { class: 'capabilities' }, h('tr', {}, h('td', { class: 'hint' }, 'Measuring…')));
      void probe().then((list) => table.replaceChildren(...list.map((p) => h('tr', {}, h('td', {}, p.group), h('td', {}, p.label), h('td', { class: `cap ${p.support}` }, p.support === 'yes' ? 'Yes' : p.support === 'no' ? 'No' : 'Unknown'), h('td', { class: 'hint' }, p.note ?? '')))));
      const req = required();
      return [h('h1', {}, 'This browser'),
        h('h2', {}, 'What the editor needs'), h('table', { class: 'capabilities' }, ...req.map((r) => h('tr', {}, h('td', {}, r.label), h('td', { class: `cap ${r.ok ? 'yes' : 'no'}` }, r.ok ? 'Yes' : 'No')))),
        h('h2', {}, 'Formats and files'), table,
        h('p', { class: 'hint' }, `SandBox ${APP_VERSION}. Measured now, in this browser; another browser or device can differ.`)];
    },
  },
];

const chapterTopic = (c: HelpChapter): Topic => ({
  id: c.id, title: c.title, kind: 'chapter', text: () => `${c.title} ${c.text}`,
  render: () => { const div = h('div', { class: 'help-chapter' }); div.innerHTML = `<h1>${escapeHtml(c.title)}</h1>${c.html}`; return [div]; },
});

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

let win: ToolWindow | null = null;
let show: ((id: string, anchor?: string) => void) | null = null;
/** The topic shown last (the window reopens there). */
let current = '';

/** Opens Help at a topic (a chapter id, `reference:…`, optionally `#anchor`); the guide's first chapter by default. */
export function openHelp(topic?: string): void {
  const [id, anchor] = (topic ?? '').split('#');
  if (win && show) { show(id || current, anchor); return; }
  const topics: Topic[] = [...chapters.map(chapterTopic), ...reference];
  if (!topics.some((t) => t.id === current)) current = topics[0].id;
  const search = h('input', { type: 'search', class: 'help-search', placeholder: 'Search help', 'aria-label': 'Search help', spellcheck: 'false' });
  const toc = h('nav', { class: 'help-toc', 'aria-label': 'Help contents' });
  const content = h('article', { class: 'help-content', tabindex: '-1', 'aria-live': 'polite' });
  const drawToc = (filter = '') => {
    const words = filter.toLowerCase().split(/\s+/).filter(Boolean);
    const match = (t: Topic) => words.every((w) => t.text().toLowerCase().includes(w) || t.title.toLowerCase().includes(w));
    const item = (t: Topic) => h('li', {}, h('button', { type: 'button', class: `help-toc-item${t.id === current ? ' on' : ''}`, 'aria-current': t.id === current ? 'page' : undefined, onclick: () => show!(t.id) }, t.title));
    const guide = topics.filter((t) => t.kind === 'chapter' && match(t));
    const refs = topics.filter((t) => t.kind === 'reference' && match(t));
    toc.replaceChildren(
      ...(chapters.length ? [h('h3', {}, 'Guide'), guide.length ? h('ul', {}, ...guide.map(item)) : h('p', { class: 'hint' }, 'No chapter matches.')] : [h('h3', {}, 'Guide'), h('p', { class: 'hint' }, 'The guide is missing from this build. ', h('a', { href: new URL('../help/', document.baseURI).href, target: '_blank', rel: 'noopener' }, 'Public Help'))]),
      h('h3', {}, 'Reference'), refs.length ? h('ul', {}, ...refs.map(item)) : h('p', { class: 'hint' }, 'No reference matches.'),
    );
  };
  show = (id: string, a?: string) => {
    const t = topics.find((x) => x.id === id) ?? topics[0];
    current = t.id;
    content.replaceChildren(...t.render());
    drawToc(search.value);
    const target = a ? content.querySelector(`#${CSS.escape(a)}`) : null;
    if (target) target.scrollIntoView({ block: 'start' }); else content.scrollTop = 0;
    win?.title.replaceChildren(`Help · ${t.title}`);
  };
  // Links inside chapters move within the window; links to the web open a new tab.
  content.addEventListener('click', (e) => {
    const a = (e.target as HTMLElement).closest('a');
    if (!a) return;
    const chapter = a.dataset.chapter;
    const ref = a.dataset.reference;
    const anc = a.dataset.anchor;
    if (chapter || ref || (anc && !a.getAttribute('href')?.startsWith('http'))) {
      e.preventDefault();
      if (chapter || ref) show!(chapter ?? `reference:${ref}`, anc);
      else content.querySelector(`#${CSS.escape(anc!)}`)?.scrollIntoView({ block: 'start' });
    }
  });
  search.addEventListener('input', () => drawToc(search.value));
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { const first = toc.querySelector('button'); first?.click(); }
    if (e.key === 'Escape' && search.value) { e.stopPropagation(); search.value = ''; drawToc(); }
  });
  win = toolWindow('help', 'Help', [360, 300], [760, 560]);
  win.el.classList.add('help-window');
  win.body.append(search, h('div', { class: 'help-layout' }, toc, content));
  win.footer.append(h('span', { class: 'hint spacer' }, `SandBox ${APP_VERSION}`), h('button', { type: 'button', class: 'primary', onclick: () => win?.close() }, 'Close'));
  win.onClose = () => { win = null; show = null; };
  show(id || current, anchor);
  setTimeout(() => search.focus(), 0);
}
