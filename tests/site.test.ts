/**
 * 0.3.0 site and release: the Help Markdown (escaping, links, structure), the build's head tags,
 * robots and sitemap by deployment, and the Cloudflare Pages Function's maintenance mode.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseLink, renderMarkdown, slug, type RenderOptions } from '../site/markdown.ts';
import { buildInfo, headTags, robotsTxt, sitemapXml, type BuildInfo } from '../site/plugin.ts';
// @ts-expect-error The Function is plain JavaScript (Cloudflare builds it), without type declarations.
import { PAGE_HEADERS, onRequest, readMode } from '../functions/_middleware.js';

const opts: RenderOptions = { link: (t) => (t.chapter ? `../${t.chapter}/${t.anchor ? `#${t.anchor}` : ''}` : t.reference ? `#ref-${t.reference}` : t.href), image: (p) => `../${p}` };

test('chapter text is escaped: nothing in a chapter becomes markup or script', () => {
  const r = renderMarkdown('# T\n\n<script>alert(1)</script> <img src=x onerror=alert(1)> & "q"\n\n[x](javascript:alert(1)) [y](data:text/html,1) ![z](../../etc/passwd) ![w](images/ok.png)', opts);
  assert.ok(!r.html.includes('<script') && !r.html.includes('<img src=x') && !r.html.includes('javascript:') && !r.html.includes('data:text'), r.html);
  assert.ok(r.html.includes('&lt;script&gt;') && r.html.includes('&amp;') && r.html.includes('&quot;q&quot;'));
  assert.ok(r.html.includes('<img src="../images/ok.png" alt="w" loading="lazy">'));
  assert.ok(!r.html.includes('passwd"'), 'image paths stay in help/images');
});

test('links: web, mail, chapters, anchors and the reference only', () => {
  assert.deepEqual(parseLink('https://example.com/a?b=1'), { href: 'https://example.com/a?b=1', external: true });
  assert.deepEqual(parseLink('timeline.md#snapping'), { href: 'timeline.md#snapping', chapter: 'timeline', anchor: 'snapping' });
  assert.deepEqual(parseLink('#here'), { href: '#here', anchor: 'here' });
  assert.deepEqual(parseLink('reference:shortcuts'), { href: 'reference:shortcuts', reference: 'shortcuts' });
  for (const bad of ['javascript:x', 'file:///c', '../x.md', 'x.html', 'ftp://a', '//evil.com']) assert.equal(parseLink(bad), null, bad);
  const r = renderMarkdown('See [Rendering](preview-and-render.md#render-setups) and [shortcuts](reference:shortcuts) and [GitHub](https://github.com).', opts);
  assert.ok(r.html.includes('href="../preview-and-render/#render-setups" data-chapter="preview-and-render" data-anchor="render-setups"'), r.html);
  assert.ok(r.html.includes('rel="noopener" target="_blank"'));
});

test('structure: title, unique heading ids, lists, tables, quotes, code, emphasis', () => {
  const md = '# Getting started\n\nIntro *one* and **two** and `Ctrl+S`.\n\n## Saving\n\n- a\n- b\n  - b1\n- c\n\n1. first\n2. second\n\n## Saving\n\n| Key | Does |\n|---|---|\n| `S` | Split |\n\n> Tip: **save** often.\n\n```\n<raw>\n```\n';
  const r = renderMarkdown(md, opts);
  assert.equal(r.title, 'Getting started');
  assert.deepEqual(r.headings.map((x) => x.id), ['saving', 'saving-2']);
  assert.ok(r.html.includes('<em>one</em>') && r.html.includes('<strong>two</strong>') && r.html.includes('<code>Ctrl+S</code>'));
  assert.ok(r.html.includes('<ul><li>a</li><li>b<ul><li>b1</li></ul></li><li>c</li></ul>'), r.html);
  assert.ok(r.html.includes('<ol><li>first</li><li>second</li></ol>'));
  assert.ok(r.html.includes('<th>Key</th>') && r.html.includes('<td><code>S</code></td>'));
  assert.ok(r.html.includes('<blockquote><p>Tip: <strong>save</strong> often.</p></blockquote>'));
  assert.ok(r.html.includes('<pre><code>&lt;raw&gt;</code></pre>'));
  assert.ok(r.text.includes('Split') && !r.text.includes('<strong>'), 'search text is plain');
  assert.equal(slug('Pan/Crop & Masks!'), 'pan-crop-masks');
});

const prod: BuildInfo = { version: '0.3.0', commit: 'abc', builtAt: '2026-12-18T00:00:00.000Z', deploy: 'production', siteUrl: 'https://sandbox-editor.pages.dev/' };

test('production pages name their canonical address; previews and local builds are never indexed', () => {
  const p = headTags(prod, 'help/', 'Help', 'd');
  assert.ok(p.includes('<link rel="canonical" href="https://sandbox-editor.pages.dev/help/">'));
  assert.ok(!p.includes('noindex'));
  for (const deploy of ['preview', 'local'] as const) {
    const t = headTags({ ...prod, deploy }, 'help/', 'Help', 'd');
    assert.ok(t.includes('noindex') && !t.includes('canonical'), deploy);
    assert.equal(robotsTxt({ ...prod, deploy }), 'User-agent: *\nDisallow: /\n');
    assert.equal(sitemapXml({ ...prod, deploy }, ['']), null);
  }
  assert.match(robotsTxt(prod), /Allow: \/\n\nSitemap: https:\/\/sandbox-editor\.pages\.dev\/sitemap\.xml/);
  assert.match(sitemapXml(prod, ['', 'help/'])!, /<loc>https:\/\/sandbox-editor\.pages\.dev\/help\/<\/loc><lastmod>2026-12-18<\/lastmod>/);
  // Without the address there is no canonical link or sitemap, never an invented one.
  assert.equal(sitemapXml({ ...prod, siteUrl: null }, ['']), null);
  assert.ok(!headTags({ ...prod, siteUrl: null }, '', 'x', 'y').includes('canonical'));
});

test('the deployment is production only on the release branch or when named; the address must be https', () => {
  // A native path (fileURLToPath): URL.pathname keeps %20 and %7E, which no file system knows.
  const root = fileURLToPath(new URL('..', import.meta.url));
  assert.equal(buildInfo(root, { CF_PAGES: '1', CF_PAGES_BRANCH: 'release', CF_PAGES_COMMIT_SHA: 'x' }).deploy, 'production');
  assert.equal(buildInfo(root, { CF_PAGES: '1', CF_PAGES_BRANCH: 'main', CF_PAGES_COMMIT_SHA: 'x' }).deploy, 'preview');
  assert.equal(buildInfo(root, { GITHUB_SHA: 'x' }).deploy, 'local');
  assert.equal(buildInfo(root, { SANDBOX_DEPLOY: 'production', GITHUB_SHA: 'x' }).deploy, 'production');
  assert.equal(buildInfo(root, { SANDBOX_SITE_URL: 'https://sandbox-editor.pages.dev', GITHUB_SHA: 'x' }).siteUrl, 'https://sandbox-editor.pages.dev/');
  for (const bad of ['http://x.dev', 'javascript:alert(1)', 'https://a b', '']) assert.equal(buildInfo(root, { SANDBOX_SITE_URL: bad, GITHUB_SHA: 'x' }).siteUrl, null, bad);
  assert.equal(buildInfo(root, { CF_PAGES_COMMIT_SHA: 'abc' }).commit, 'abc');
  // A workflow cannot override GITHUB_SHA for a step: the verified commit comes in its own variable.
  assert.equal(buildInfo(root, { SANDBOX_COMMIT: 'verified', GITHUB_SHA: 'head-of-main' }).commit, 'verified');
});

const ctx = (url: string, env: Record<string, unknown> = {}, method = 'GET') => {
  let nexted = 0;
  return {
    request: new Request(url, { method }), env,
    next: async () => { nexted++; return new Response('<html>editor</html>', { headers: { 'Content-Type': 'text/html' } }); },
    get nexted() { return nexted; },
  };
};
const kv = (v: string | null, fail = false) => ({ get: async (key: string, o: { cacheTtl: number }) => { assert.equal(key, 'mode'); assert.ok(o.cacheTtl >= 60); if (fail) throw new Error('kv down'); return v; } });

test('live: the editor is served with its security headers; previews are marked noindex', async () => {
  const c = ctx('https://sandbox-editor.pages.dev/editor/');
  const r = await onRequest(c);
  assert.equal(r.status, 200);
  assert.equal(c.nexted, 1);
  assert.equal(await r.text(), '<html>editor</html>');
  for (const [k, v] of Object.entries(PAGE_HEADERS)) assert.equal(r.headers.get(k), v);
  assert.equal(r.headers.get('X-Robots-Tag'), null, 'production is indexable');
  assert.equal(r.headers.get('Cache-Control'), 'no-cache');
  const p = await onRequest(ctx('https://abc123.sandbox-editor.pages.dev/editor/'));
  assert.equal(p.headers.get('X-Robots-Tag'), 'noindex, nofollow');
});

test('maintenance: /editor answers 503 with Retry-After, uncached, from KV or the environment; everything else passes', async () => {
  for (const env of [{ SANDBOX_CONTROL: kv('maintenance') }, { SANDBOX_MODE: 'maintenance' }, { SANDBOX_CONTROL: kv(null), SANDBOX_MODE: 'maintenance' }]) {
    for (const path of ['/editor', '/editor/', '/editor/index.html', '/editor/?x=1']) {
      const c = ctx(`https://sandbox-editor.pages.dev${path}`, { ...env, SANDBOX_RETRY_AFTER: '600' });
      const r = await onRequest(c);
      assert.equal(r.status, 503, path);
      assert.equal(c.nexted, 0);
      assert.equal(r.headers.get('Retry-After'), '600');
      assert.equal(r.headers.get('Cache-Control'), 'no-store');
      assert.match(await r.text(), /paused for maintenance/);
    }
  }
  const head = await onRequest(ctx('https://x.pages.dev/editor/', { SANDBOX_MODE: 'maintenance', SANDBOX_RETRY_AFTER: 'soon<script>' }, 'HEAD'));
  assert.equal(head.status, 503);
  assert.equal(head.headers.get('Retry-After'), '3600', 'only a number of seconds is passed on');
  const msg = await (await onRequest(ctx('https://x.pages.dev/editor/', { SANDBOX_MODE: 'maintenance', SANDBOX_MAINTENANCE_MESSAGE: '<b>Back at 5</b>' }))).text();
  assert.ok(msg.includes('&lt;b&gt;Back at 5&lt;/b&gt;'));
  const other = ctx('https://x.pages.dev/editorial', { SANDBOX_MODE: 'maintenance' });
  assert.equal((await onRequest(other)).status, 200, 'only the editor route');
});

test('the mode: KV first, then the environment; a failed or odd value means live; status is public and uncached', async () => {
  assert.deepEqual(await readMode({}), { mode: 'live', source: 'default' });
  assert.deepEqual(await readMode({ SANDBOX_CONTROL: kv('live'), SANDBOX_MODE: 'maintenance' }), { mode: 'live', source: 'kv' });
  assert.deepEqual(await readMode({ SANDBOX_CONTROL: kv(null, true), SANDBOX_MODE: 'maintenance' }), { mode: 'maintenance', source: 'env' });
  assert.deepEqual(await readMode({ SANDBOX_CONTROL: kv(null, true) }), { mode: 'live', source: 'default' });
  assert.deepEqual(await readMode({ SANDBOX_MODE: 'Maintenance mode please' }), { mode: 'live', source: 'env' });
  const s = await onRequest(ctx('https://x.pages.dev/api/status', { SANDBOX_CONTROL: kv('maintenance') }));
  assert.deepEqual(await s.json(), { editor: 'maintenance', source: 'kv' });
  assert.equal(s.headers.get('Cache-Control'), 'no-store');
});

test('the Function sends the same page headers as public/_headers gives static files', () => {
  const text = readFileSync(new URL('../public/_headers', import.meta.url), 'utf8');
  const block = text.split(/\n(?=\S)/).find((b) => b.startsWith('/*\n'))!;
  const rules = Object.fromEntries(block.split('\n').slice(1).filter((l) => /^\s+\S/.test(l)).map((l) => { const i = l.indexOf(':'); return [l.slice(0, i).trim(), l.slice(i + 1).trim()]; }));
  assert.deepEqual(rules, PAGE_HEADERS);
  const routes = JSON.parse(readFileSync(new URL('../public/_routes.json', import.meta.url), 'utf8'));
  assert.deepEqual(routes.include, ['/editor', '/editor/*', '/api/status'], 'the Function runs for the editor and the status only');
});
