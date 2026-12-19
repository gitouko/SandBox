/**
 * The Markdown the owner's Help chapters are written in (0.3.0), turned into HTML once, at build
 * time, for both the in-app Help window and the public help pages. A deliberately small subset:
 * headings, paragraphs, lists, tables, quotes, code, emphasis, links and images. All text is
 * escaped, so nothing in a chapter can become markup or script; links are limited to the web,
 * e-mail, other chapters, anchors and SandBox's generated reference.
 */

export interface Heading { level: number; id: string; text: string }
export interface RenderedChapter { title: string; html: string; headings: Heading[]; text: string }

export interface LinkTarget { href: string; external?: boolean; chapter?: string; anchor?: string; reference?: string }

export interface RenderOptions {
  /** How a link to another chapter (`name.md#anchor`), an anchor (`#anchor`) or the reference (`reference:x`) is written. */
  link: (t: LinkTarget) => string;
  /** The address of an image in `help/images/` (`images/x.png`). */
  image: (path: string) => string;
  /** Told about a link or image the renderer left out (not one a chapter may use), so the build can report it. */
  problem?: (text: string) => void;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

export function slug(text: string): string {
  return text.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
}

/** A link's target, or null when it is not one a chapter may use. */
export function parseLink(raw: string): LinkTarget | null {
  const href = raw.trim();
  if (/^https?:\/\/[^\s]+$/i.test(href) || /^mailto:[^\s@]+@[^\s@]+$/i.test(href)) return { href, external: true };
  let m = /^reference:([a-z-]+)$/.exec(href);
  if (m) return { href, reference: m[1] };
  m = /^#([a-z0-9-]+)$/.exec(href);
  if (m) return { href, anchor: m[1] };
  m = /^([a-z0-9-]+)\.md(?:#([a-z0-9-]+))?$/.exec(href);
  if (m) return { href, chapter: m[1], anchor: m[2] };
  return null;
}

function inline(src: string, o: RenderOptions, plain: string[]): string {
  // Code spans first: their contents are literal.
  const parts = src.split(/(`[^`]+`)/g);
  return parts.map((p) => {
    if (/^`[^`]+`$/.test(p)) { plain.push(p.slice(1, -1)); return `<code>${esc(p.slice(1, -1))}</code>`; }
    let out = '';
    let rest = p;
    const re = /!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)/;
    for (let m = re.exec(rest); m; m = re.exec(rest)) {
      out += emphasis(rest.slice(0, m.index), plain);
      if (m[1] !== undefined && m[2] !== undefined) {
        const path = m[2];
        if (/^images\/[\w./-]+\.(png|jpe?g|webp|gif|svg)$/i.test(path) && !path.includes('..')) out += `<img src="${esc(o.image(path))}" alt="${esc(m[1])}" loading="lazy">`;
        else { out += esc(m[0]); o.problem?.(`image ${path} is not in images/ or not a picture format`); }
        plain.push(m[1]);
      } else {
        const t = parseLink(m[4]);
        if (!t) o.problem?.(`link ${m[4]} is not one a chapter may use`);
        const label = emphasis(m[3], plain);
        out += t ? `<a href="${esc(o.link(t))}"${t.external ? ' rel="noopener" target="_blank"' : ''}${t.chapter ? ` data-chapter="${t.chapter}"` : ''}${t.anchor ? ` data-anchor="${t.anchor}"` : ''}${t.reference ? ` data-reference="${t.reference}"` : ''}>${label}</a>` : label;
      }
      rest = rest.slice(m.index + m[0].length);
    }
    return out + emphasis(rest, plain);
  }).join('');
}

function emphasis(s: string, plain: string[]): string {
  plain.push(s);
  return esc(s)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^\w*])\*([^*\s][^*]*)\*(?!\w)/g, '$1<em>$2</em>')
    .replace(/(^|[^\w])_([^_\s][^_]*)_(?!\w)/g, '$1<em>$2</em>');
}

const cells = (line: string): string[] => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());

export function renderMarkdown(md: string, o: RenderOptions): RenderedChapter {
  const lines = md.replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  const headings: Heading[] = [];
  const plain: string[] = [];
  const used = new Set<string>();
  let title = '';
  let i = 0;
  const isBlockStart = (l: string) => /^(#{1,4}\s|[-*]\s|\d+\.\s|>|```|\|)/.test(l) || /^-{3,}\s*$/.test(l);
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    let m = /^(#{1,4})\s+(.+?)\s*#*\s*$/.exec(line);
    if (m) {
      const level = m[1].length;
      const text = m[2];
      if (level === 1 && !title) { title = text; plain.push(text); i++; continue; }
      let id = slug(text);
      for (let n = 2; used.has(id); n++) id = `${slug(text)}-${n}`;
      used.add(id);
      const lv = Math.max(2, level);
      headings.push({ level: lv, id, text });
      out.push(`<h${lv} id="${id}">${inline(text, o, plain)}</h${lv}>`);
      i++;
      continue;
    }
    if (/^```/.test(line)) {
      const code: string[] = [];
      for (i++; i < lines.length && !/^```/.test(lines[i]); i++) code.push(lines[i]);
      i++;
      plain.push(code.join(' '));
      out.push(`<pre><code>${esc(code.join('\n'))}</code></pre>`);
      continue;
    }
    if (/^-{3,}\s*$/.test(line)) { out.push('<hr>'); i++; continue; }
    if (/^>/.test(line)) {
      const q: string[] = [];
      for (; i < lines.length && /^>/.test(lines[i]); i++) q.push(lines[i].replace(/^>\s?/, ''));
      out.push(`<blockquote>${renderMarkdown(q.join('\n'), o).html}</blockquote>`);
      plain.push(q.join(' '));
      continue;
    }
    if (/^\|/.test(line) && i + 1 < lines.length && /^\|?\s*:?-{3,}/.test(lines[i + 1])) {
      const head = cells(line);
      const rows: string[][] = [];
      for (i += 2; i < lines.length && /^\|/.test(lines[i]); i++) rows.push(cells(lines[i]));
      out.push(`<table><thead><tr>${head.map((c) => `<th>${inline(c, o, plain)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${head.map((_, k) => `<td>${inline(r[k] ?? '', o, plain)}</td>`).join('')}</tr>`).join('')}</tbody></table>`);
      continue;
    }
    m = /^(\s*)([-*]|\d+\.)\s+/.exec(line);
    if (m) {
      // A list, with items indented by two or more spaces nested one level.
      const ordered = /\d/.test(m[2]);
      const items: { depth: number; text: string; ordered: boolean }[] = [];
      for (; i < lines.length; i++) {
        const lm = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (lm) { items.push({ depth: lm[1].length >= 2 ? 1 : 0, text: lm[3], ordered: /\d/.test(lm[2]) }); continue; }
        if (lines[i].trim() && /^\s{2,}/.test(lines[i]) && items.length) { items[items.length - 1].text += ` ${lines[i].trim()}`; continue; }
        break;
      }
      const tag = ordered ? 'ol' : 'ul';
      let html = `<${tag}>`;
      let open = false;
      for (let k = 0; k < items.length; k++) {
        const it = items[k];
        if (it.depth === 1) {
          if (!open) { html = html.replace(/<\/li>$/, ''); html += `<${it.ordered ? 'ol' : 'ul'}>`; open = true; }
          html += `<li>${inline(it.text, o, plain)}</li>`;
          if (!items[k + 1] || items[k + 1].depth === 0) { html += `</${it.ordered ? 'ol' : 'ul'}></li>`; open = false; }
        } else {
          html += `<li>${inline(it.text, o, plain)}</li>`;
        }
      }
      out.push(`${html}</${tag}>`);
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && lines[i].trim() && !(para.length && isBlockStart(lines[i])); i++) para.push(lines[i].trim());
    out.push(`<p>${inline(para.join(' '), o, plain)}</p>`);
  }
  return { title, html: out.join('\n'), headings, text: plain.join(' ').replace(/\s+/g, ' ').trim() };
}
