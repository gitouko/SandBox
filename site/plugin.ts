/**
 * Build steps for the public site, as one Vite plugin with no dependency of its own:
 *
 * - the Help chapters (`help/*.md`) as the in-app Help's content (`virtual:sandbox-help`) and as
 *   static pages under `/help/`, with `/help/reference/` generated from the program. The development
 *   server and the build render them with the same functions (`readHelp`, `helpPages`);
 * - the head of each page: canonical address, social preview, and `noindex` on anything that is not
 *   the production build;
 * - `robots.txt`, `sitemap.xml` (production only: they name the real address) and `version.json`
 *   (what the running editor compares with to offer an update).
 *
 * The production address is never guessed: it comes from `SANDBOX_SITE_URL`. A production build
 * stops without it or without the exact commit; local and preview builds work without either.
 *
 * Paths (0.3.1): native file paths go through `node:path` and URLs stay URLs; the two meet only
 * in `inside`/`pagePath` (`relative`) and `normalizePath`. Chapter discovery is separate from file
 * watching: the development server watches the `help` folder itself and reloads, and only real
 * chapter files are ever handed to `addWatchFile` (in a load hook Vite resolves those as imports, so
 * a folder there broke the editor's startup in 0.3.0).
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, type Dirent } from 'node:fs';
import path, { join } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { normalizePath, type Plugin } from 'vite';
import { renderMarkdown, type LinkTarget, type RenderedChapter } from './markdown.ts';
import { TYPE_LABELS, componentsOf, type ComponentType } from '../src/core/components.ts';
import { SHORTCUTS } from '../src/ui/shortcuts.ts';

/** The guide's reading order (docs/help-outline.md); other chapters follow alphabetically. */
export const CHAPTER_ORDER = ['getting-started', 'projects', 'media', 'vegas-projects', 'timeline', 'video-effects', 'audio', 'preview-and-render', 'settings', 'devices', 'troubleshooting', 'history'];

/** Topics of the generated reference (`reference:<id>` in a chapter). */
export const REFERENCE_TOPICS = ['shortcuts', 'components', 'browser'];

export interface Chapter extends RenderedChapter { id: string; description: string }

export type Deploy = 'production' | 'preview' | 'local';

export interface BuildInfo { version: string; commit: string; builtAt: string; deploy: Deploy; siteUrl: string | null }

/** The site's HTML pages that Vite builds, by their path in the project (forward slashes), and their address on the site. */
export const PAGES: Record<string, string> = { 'index.html': '', 'editor/index.html': 'editor/' };

export function buildInfo(root: string, env: Record<string, string | undefined> = process.env): BuildInfo {
  const version = (JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { version: string }).version;
  // SANDBOX_COMMIT first: a workflow cannot override GITHUB_SHA (the run's own commit) for a step.
  let commit = env.SANDBOX_COMMIT || env.CF_PAGES_COMMIT_SHA || env.GITHUB_SHA || '';
  if (!commit) { try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { commit = 'unknown'; } }
  const raw = env.SANDBOX_SITE_URL?.trim() ?? '';
  const siteUrl = /^https:\/\/[a-z0-9.-]+(?::\d+)?(\/[\w.~/-]*)?$/i.test(raw) ? raw.replace(/\/?$/, '/') : null;
  const releaseBranch = env.SANDBOX_RELEASE_BRANCH || 'release';
  const named = env.SANDBOX_DEPLOY;
  const deploy: Deploy = named === 'production' || named === 'preview' || named === 'local' ? named
    : env.CF_PAGES ? (env.CF_PAGES_BRANCH === releaseBranch ? 'production' : 'preview') : 'local';
  return { version, commit, builtAt: new Date().toISOString(), deploy, siteUrl };
}

/** Why a production build must not go ahead (empty when it may, and for every other build). */
export function productionProblems(info: BuildInfo): string[] {
  if (info.deploy !== 'production') return [];
  const out: string[] = [];
  if (!info.siteUrl) out.push('SANDBOX_SITE_URL is missing or not an https:// address: a production build needs the approved public address (docs/release.md)');
  if (!/^[0-9a-f]{40}$/.test(info.commit)) out.push(`the commit is "${info.commit}": a production build needs the exact 40-character commit (SANDBOX_COMMIT, CF_PAGES_COMMIT_SHA or a Git checkout)`);
  return out;
}

/** Whether the native path `file` is inside the folder `dir` (not the folder itself). `p` is node:path, or path.win32 in tests. */
export function inside(dir: string, file: string, p: path.PlatformPath = path): boolean {
  const r = p.relative(dir, file);
  return r !== '' && r !== '..' && !r.startsWith(`..${p.sep}`) && !p.isAbsolute(r);
}

/**
 * The site address of the HTML page `filename` (a native or Vite-normalized path), or null for an
 * HTML file that is not one of the site's pages (the browser check pages under tests/).
 */
export function pagePath(root: string, filename: string, p: path.PlatformPath = path): string | null {
  if (!inside(root, filename, p)) return null;
  const rel = p.relative(root, filename).split(p.sep).join('/');
  return Object.hasOwn(PAGES, rel) ? PAGES[rel] : null;
}

const CHAPTER_FILE = /^([a-z0-9-]+)\.md$/;
const IMAGE_FILE = /\.(png|jpe?g|webp|gif|svg)$/i;
// What a chapter's image reference may name (site/markdown.ts): letters, digits, _ . - and folders.
const IMAGE_SEGMENT = /^[\w-][\w.-]*$/;

export interface HelpSource {
  chapters: Chapter[];
  /** Pictures in help/images, as chapters name them (`images/x.png`, `images/a/b.png`). */
  images: string[];
  /** Chapter files, as native paths. */
  files: string[];
  /** What a person editing the guide should fix: unused files, broken links, missing pictures. */
  problems: string[];
}

function listImages(dir: string, prefix: string, depth: number, out: string[], problems: string[]): void {
  let entries: Dirent[];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const d of entries) {
    if (d.name.startsWith('.')) continue;
    const name = `${prefix}/${d.name}`;
    if (!IMAGE_SEGMENT.test(d.name)) { problems.push(`help/${name} is not used: names in help/images are letters, digits, _ . and -`); continue; }
    if (d.isDirectory()) { if (depth < 4) listImages(join(dir, d.name), name, depth + 1, out, problems); else problems.push(`help/${name} is nested too deeply to be published`); }
    else if (d.isFile()) { if (IMAGE_FILE.test(d.name)) out.push(name); else problems.push(`help/${name} is not used: only PNG, JPEG, WebP, GIF and SVG pictures are published`); }
  }
}

/** The guide, in reading order, rendered with `link` and `image` for where it is shown, and what is wrong with it. */
export function readHelp(root: string, link: (t: LinkTarget, from: string) => string, image: (path: string) => string): HelpSource {
  const dir = join(root, 'help');
  const problems: string[] = [];
  const files: string[] = [];
  const ids: string[] = [];
  let entries: Dirent[] = [];
  try { entries = readdirSync(dir, { withFileTypes: true }); } catch { /* no help folder: an empty guide */ }
  for (const d of entries) {
    if (!d.isFile()) continue;
    const m = CHAPTER_FILE.exec(d.name);
    if (m) { ids.push(m[1]); files.push(join(dir, d.name)); }
    else if (/\.md$/i.test(d.name) && d.name.toLowerCase() !== 'readme.md') problems.push(`help/${d.name} is not used: chapter file names are lower-case letters, digits and hyphens (getting-started.md)`);
  }
  const images: string[] = [];
  listImages(join(dir, 'images'), 'images', 1, images, problems);
  const rank = (id: string) => { const i = CHAPTER_ORDER.indexOf(id); return i < 0 ? CHAPTER_ORDER.length : i; };
  ids.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const links: { from: string; t: LinkTarget }[] = [];
  const pictures: { from: string; path: string }[] = [];
  const chapters = ids.map((id): Chapter => {
    const r = renderMarkdown(readFileSync(join(dir, `${id}.md`), 'utf8'), {
      link: (t) => { links.push({ from: id, t }); return link(t, id); },
      image: (p) => { pictures.push({ from: id, path: p }); return image(p); },
      problem: (text) => problems.push(`help/${id}.md: ${text}`),
    });
    if (!r.title) problems.push(`help/${id}.md has no title (a first line "# Title")`);
    const title = r.title || id;
    const body = r.text.startsWith(title) ? r.text.slice(title.length).trim() : r.text;
    return { id, ...r, title, description: body.length > 155 ? `${body.slice(0, 155).replace(/\s+\S*$/, '')}…` : body };
  });
  const headings = new Map(chapters.map((c) => [c.id, new Set(c.headings.map((x) => x.id))]));
  for (const { from, t } of links) {
    const target = t.chapter ?? from;
    if (t.chapter && !headings.has(t.chapter)) problems.push(`help/${from}.md links to ${t.chapter}.md, which does not exist`);
    else if (t.anchor && !headings.get(target)?.has(t.anchor)) problems.push(`help/${from}.md links to #${t.anchor} in ${target}.md, which has no such heading`);
    if (t.reference && !REFERENCE_TOPICS.includes(t.reference)) problems.push(`help/${from}.md links to reference:${t.reference}; the reference has ${REFERENCE_TOPICS.join(', ')}`);
  }
  for (const p of pictures) if (!images.includes(p.path)) problems.push(`help/${p.from}.md shows ${p.path}, which is not in help/images`);
  return { chapters, images, files, problems };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const unesc = (s: string) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]!);

/** The head lines every page gets: canonical address and social preview in production, noindex elsewhere. */
export function headTags(info: BuildInfo, path: string, title: string, description: string): string {
  const tags: string[] = [];
  if (info.deploy !== 'production') tags.push('<meta name="robots" content="noindex, nofollow">');
  if (info.deploy === 'production' && info.siteUrl) {
    const url = new URL(path, info.siteUrl).href;
    tags.push(`<link rel="canonical" href="${esc(url)}">`, `<meta property="og:url" content="${esc(url)}">`, `<meta property="og:image" content="${esc(new URL('brand/social-1200x630.png', info.siteUrl).href)}">`);
  }
  tags.push(`<meta property="og:type" content="website">`, `<meta property="og:site_name" content="SandBox">`, `<meta property="og:title" content="${esc(title)}">`, `<meta property="og:description" content="${esc(description)}">`, '<meta name="twitter:card" content="summary_large_image">');
  return tags.join('\n    ');
}

export function robotsTxt(info: BuildInfo): string {
  if (info.deploy !== 'production') return 'User-agent: *\nDisallow: /\n';
  return `User-agent: *\nAllow: /\n${info.siteUrl ? `\nSitemap: ${new URL('sitemap.xml', info.siteUrl).href}\n` : ''}`;
}

export function sitemapXml(info: BuildInfo, paths: string[]): string | null {
  if (info.deploy !== 'production' || !info.siteUrl) return null;
  const day = info.builtAt.slice(0, 10);
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${paths.map((p) => `  <url><loc>${esc(new URL(p, info.siteUrl!).href)}</loc><lastmod>${day}</lastmod></url>`).join('\n')}\n</urlset>\n`;
}

/** A static help page: `depth` folders below the site's root. */
export function helpPage(info: BuildInfo, depth: number, path: string, title: string, description: string, body: string, nav: string): string {
  const up = '../'.repeat(depth);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <meta name="color-scheme" content="dark">
    <title>${esc(title)}</title>
    <meta name="description" content="${esc(description)}">
    ${headTags(info, path, title, description)}
    <link rel="icon" href="${up}brand/favicon-32.png" sizes="32x32" type="image/png">
    <link rel="apple-touch-icon" href="${up}brand/apple-touch-icon.png">
    <link rel="stylesheet" href="${up}site.css">
  </head>
  <body class="help-page">
    <header class="site-header">
      <a class="site-brand" href="${up}"><img src="${up}brand/title-v1-64.webp" alt="SandBox" width="146" height="32"></a>
      <nav class="site-nav" aria-label="Site"><a href="${up}help/">Help</a><a href="https://github.com/gitouko/SandBox">Source</a><a class="site-cta" href="${up}editor/">Open the editor</a></nav>
    </header>
    <div class="help-layout">
      <nav class="help-toc" aria-label="Chapters">${nav}</nav>
      <main class="help-content" id="content">${body}</main>
    </div>
    <footer class="site-footer"><p>SandBox ${esc(info.version)} · <a href="https://github.com/gitouko/SandBox/blob/main/LICENSE">GPL-3.0-or-later</a> · <a href="${up}THIRD_PARTY_LICENSES.txt">Third-party licenses</a> · <a href="https://github.com/gitouko/SandBox/issues">Report a bug</a></p></footer>
  </body>
</html>
`;
}

/** How a chapter's links are written on the static pages (`/help/<id>/`). */
export function staticLink(t: LinkTarget): string {
  if (t.external) return t.href;
  if (t.reference) return `../reference/#${t.reference}`;
  if (t.chapter) return `../${t.chapter}/${t.anchor ? `#${t.anchor}` : ''}`;
  return `#${t.anchor ?? ''}`;
}

/** The generated reference: shortcuts and every component, from the program itself. */
function referenceBody(info: BuildInfo): string {
  const types = Object.keys(TYPE_LABELS) as ComponentType[];
  const parts = [`<h1>Reference</h1><p>Generated from SandBox ${esc(info.version)} itself, so it always matches this version. The editor's Help window has the same lists, plus a measurement of what your browser can do.</p>`,
    '<h2 id="shortcuts">Keyboard shortcuts</h2>', `<table class="shortcuts"><thead><tr><th>Keys</th><th>Does</th></tr></thead><tbody>${SHORTCUTS.map(([k, v]) => `<tr><td><kbd>${esc(k)}</kbd></td><td>${esc(v)}</td></tr>`).join('')}</tbody></table>`,
    `<h2 id="components">Effects, transitions and generators</h2><p>${types.map((t) => `<a href="#components-${t}">${esc(TYPE_LABELS[t])} (${componentsOf(t).length})</a>`).join(' · ')}</p>`];
  for (const t of types) {
    const list = componentsOf(t);
    parts.push(`<h3 id="components-${t}">${esc(TYPE_LABELS[t])} (${list.length})</h3>`);
    for (const cat of [...new Set(list.map((c) => c.category))].sort()) {
      parts.push(`<h4>${esc(cat)}</h4><dl class="component-list">${list.filter((c) => c.category === cat).sort((a, b) => a.name.localeCompare(b.name)).map((c) => `<dt>${esc(c.name)}</dt><dd>${esc(c.description)}</dd>`).join('')}</dl>`);
    }
  }
  parts.push('<h2 id="browser">What your browser can do</h2><p>That depends on the browser and the device, so the editor measures it where it runs: open the editor and choose <strong>Help › Reference › This browser</strong> (or Settings › Preview &amp; Performance). <a href="../devices/">Devices and browsers</a> explains what the results mean.</p>');
  return parts.join('\n');
}

export interface Page { file: string; path: string; html: string }

/** Every static help page, as the build writes them and the development server serves them. */
export function helpPages(info: BuildInfo, source: HelpSource): Page[] {
  const { chapters } = source;
  const nav = (current: string, depth: number) => {
    const up = '../'.repeat(depth);
    return `<ul>${chapters.map((c) => `<li><a href="${up}help/${c.id}/"${c.id === current ? ' aria-current="page"' : ''}>${esc(c.title)}</a></li>`).join('')}<li><a href="${up}help/reference/"${current === 'reference' ? ' aria-current="page"' : ''}>Reference</a></li></ul>`;
  };
  const intro = chapters.length
    ? `<h1>SandBox Help</h1><p>How to use SandBox, from the first project to rendering, VEGAS imports and what to do when something goes wrong. Start with <a href="${chapters[0].id}/">${esc(chapters[0].title)}</a> if you are new.</p><ul class="help-index">${chapters.map((c) => `<li><a href="${c.id}/">${esc(c.title)}</a>${c.description ? `<br><span class="hint">${esc(c.description)}</span>` : ''}</li>`).join('')}</ul><p>The <a href="reference/">Reference</a> lists every keyboard shortcut, effect, transition and generator. The editor's Help window (F1) has all of this too, with search.</p>`
    : '<h1>SandBox Help</h1><p><strong>The user guide is missing from this build.</strong> That is a problem with how this copy of SandBox was built, not with your browser or your projects.</p><p>The <a href="reference/">Reference</a> still lists every keyboard shortcut, effect, transition and generator, and the guide\'s source is in the <a href="https://github.com/gitouko/SandBox/tree/main/help">help folder of the repository</a>.</p><p><a href="../editor/">Open the editor</a> · <a href="../">SandBox home page</a></p>';
  const pages: Page[] = [{ file: 'help/index.html', path: 'help/', html: helpPage(info, 1, 'help/', 'Help · SandBox', 'How to use SandBox, the free browser video editor: projects, media, VEGAS imports, editing, effects, audio, rendering and troubleshooting.', intro, nav('', 1)) }];
  for (const c of chapters) pages.push({ file: `help/${c.id}/index.html`, path: `help/${c.id}/`, html: helpPage(info, 2, `help/${c.id}/`, `${c.title} · SandBox Help`, c.description, `<h1>${esc(c.title)}</h1>${c.html}`, nav(c.id, 2)) });
  pages.push({ file: 'help/reference/index.html', path: 'help/reference/', html: helpPage(info, 2, 'help/reference/', 'Reference · SandBox Help', 'Every keyboard shortcut, effect, transition and generator in SandBox.', referenceBody(info), nav('reference', 2)) });
  return pages;
}

const TYPES: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };

type Next = (err?: unknown) => void;

/**
 * Unknown pages answer 404 with the site's own page, as Cloudflare Pages does, never a 200 homepage.
 * Runs as Vite's post middleware: after its HTML fallback has pointed real pages at their file
 * (`/editor/` → `/editor/index.html`) and before the middleware that serves them.
 */
function notFound(folder: string, pages: string) {
  const page = join(pages, '404.html');
  return (req: IncomingMessage, res: ServerResponse, next: Next) => {
    let pathname: string;
    try { pathname = decodeURIComponent((req.url ?? '').split('?')[0]); } catch { next(); return; }
    if (pathname.endsWith('.html') && existsSync(join(folder, ...pathname.split('/').filter(Boolean)))) { next(); return; }
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !(req.headers.accept ?? '').includes('text/html') || !existsSync(page)) { next(); return; }
    res.statusCode = 404;
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.end(req.method === 'HEAD' ? undefined : readFileSync(page));
  };
}

/** `/editor` → `/editor/` (and any folder with an index page), as the host does. */
function slashRedirect(exists: (pathname: string) => boolean) {
  return (req: IncomingMessage, res: ServerResponse, next: Next) => {
    const [url, query] = (req.url ?? '').split(/\?(.*)/s);
    let pathname: string;
    try { pathname = decodeURIComponent(url); } catch { next(); return; }
    if (pathname.endsWith('/') || /\.[a-z0-9]+$/i.test(pathname) || pathname.startsWith('/@') || !exists(pathname)) { next(); return; }
    res.statusCode = 302;
    res.setHeader('Location', `${url}/${query ? `?${query}` : ''}`);
    res.end();
  };
}

export function sandboxSite(root: string): Plugin {
  let info = buildInfo(root);
  let command: 'build' | 'serve' = 'build';
  const VIRTUAL = 'virtual:sandbox-help';
  const RESOLVED = `\0${VIRTUAL}`;
  const helpDir = join(root, 'help');
  // In the editor (at /editor/) chapters are opened inside the Help window: links carry data-* attributes the window follows.
  const appHelp = () => readHelp(root, (t) => t.href, (p) => `../help/${p}`);
  const staticHelp = () => readHelp(root, staticLink, (p) => `../${p}`);
  return {
    name: 'sandbox-site',
    configResolved(config) {
      command = config.command;
      // The development and preview servers are never a deployment, whatever the environment says.
      if (command === 'serve') info = { ...info, deploy: 'local' };
    },
    buildStart() {
      if (command !== 'build') return;
      const stop = productionProblems(info);
      if (stop.length) this.error(`Not building for production: ${stop.join('; ')}.`);
      for (const p of staticHelp().problems) this.warn(p);
    },
    resolveId: (id) => (id === VIRTUAL ? RESOLVED : null),
    load(id) {
      if (id !== RESOLVED) return null;
      const help = appHelp();
      // Watch mode of a build re-runs when a chapter changes. The development server does not get
      // these (its own watcher reloads, below): there, files added here are resolved as imports.
      if (command === 'build') for (const f of help.files) this.addWatchFile(normalizePath(f));
      const chapters = help.chapters.map(({ id: cid, title, html, headings, text }) => ({ id: cid, title, html, headings, text }));
      return `export default ${JSON.stringify(chapters)};\nexport const build = ${JSON.stringify({ version: info.version, commit: info.commit, deploy: info.deploy })};`;
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const page = pagePath(root, ctx.filename);
        if (page === null) {
          if (html.includes('<!--sandbox:head-->')) throw new Error(`sandbox-site: ${ctx.filename} has the site's head marker but is not one of its pages (${Object.keys(PAGES).join(', ')})`);
          return html;
        }
        // The page's own title and description (HTML text, decoded here and escaped again by headTags).
        const title = unesc(/<title>([^<]*)<\/title>/.exec(html)?.[1] ?? 'SandBox');
        const description = unesc(/<meta name="description" content="([^"]*)"/.exec(html)?.[1] ?? '');
        // Counts come from the registries, so the page never states a stale number.
        const counts: Record<string, number> = { VIDEO_FX: componentsOf('video-fx').length, AUDIO_FX: componentsOf('audio-fx').length, TRANSITIONS: componentsOf('transition').length, GENERATORS: componentsOf('generator').length };
        return html.replace('<!--sandbox:head-->', headTags(info, page, title, description))
          .replace(/__SANDBOX_VERSION__/g, info.version)
          .replace(/__SANDBOX_(VIDEO_FX|AUDIO_FX|TRANSITIONS|GENERATORS)__/g, (_, k: string) => String(counts[k]));
      },
    },
    generateBundle() {
      const help = staticHelp();
      const pages = helpPages(info, help);
      for (const p of pages) this.emitFile({ type: 'asset', fileName: p.file, source: p.html });
      for (const name of help.images) this.emitFile({ type: 'asset', fileName: `help/${name}`, source: readFileSync(join(helpDir, ...name.split('/'))) });
      this.emitFile({ type: 'asset', fileName: 'robots.txt', source: robotsTxt(info) });
      const sitemap = sitemapXml(info, [...Object.values(PAGES), ...pages.map((p) => p.path)]);
      if (sitemap) this.emitFile({ type: 'asset', fileName: 'sitemap.xml', source: sitemap });
      this.emitFile({ type: 'asset', fileName: 'version.json', source: `${JSON.stringify({ version: info.version, commit: info.commit, builtAt: info.builtAt, deploy: info.deploy }, null, 1)}\n` });
    },
    configureServer(server) {
      const report = () => { for (const p of staticHelp().problems) server.config.logger.warn(`Help: ${p}`); };
      report();
      // A chapter or picture added, changed or removed: the in-app guide is rebuilt and open pages reload.
      const changed = (file: string) => {
        if (!inside(helpDir, file)) return;
        const graph = server.environments.client.moduleGraph;
        const mod = graph.getModuleById(RESOLVED);
        if (mod) graph.invalidateModule(mod);
        report();
        server.ws.send({ type: 'full-reload' });
      };
      for (const event of ['add', 'change', 'unlink'] as const) server.watcher.on(event, changed);
      server.middlewares.use(slashRedirect((p) => p === '/editor' || p === '/help' || (p.startsWith('/help/') && /^\/help\/[a-z0-9-]+$/.test(p))));
      // The development server shows the help pages and the generated files as the build writes them.
      server.middlewares.use((req, res, next) => {
        let pathname: string;
        try { pathname = decodeURIComponent((req.url ?? '').split('?')[0]); } catch { next(); return; }
        const send = (type: string, body: string | Buffer, status = 200) => { res.statusCode = status; res.setHeader('Content-Type', type); res.end(body); };
        if (pathname === '/version.json') { send('application/json', JSON.stringify({ version: info.version, commit: info.commit, deploy: info.deploy })); return; }
        if (pathname === '/robots.txt') { send('text/plain; charset=utf-8', robotsTxt(info)); return; }
        if (!pathname.startsWith('/help/')) { next(); return; }
        const help = staticHelp();
        const rel = pathname.slice('/help/'.length);
        // Pictures are looked up in the list the build would publish, never by turning the URL into a path.
        if (rel.startsWith('images/')) { if (help.images.includes(rel)) send(TYPES[path.extname(rel).toLowerCase()] ?? 'application/octet-stream', readFileSync(join(helpDir, ...rel.split('/')))); else next(); return; }
        const page = helpPages(info, help).find((p) => `/${p.path}` === pathname);
        if (page) send('text/html; charset=utf-8', page.html); else next();
      });
      return () => { server.middlewares.use(notFound(root, join(root, 'public'))); };
    },
    configurePreviewServer(server) {
      const out = path.resolve(root, server.config.build.outDir);
      server.middlewares.use(slashRedirect((p) => existsSync(join(out, ...p.split('/').filter(Boolean), 'index.html'))));
      return () => { server.middlewares.use(notFound(out, out)); };
    },
  };
}
