#!/usr/bin/env node
/**
 * Checks a built site before it is published: what must be there and what must never be (private
 * media and projects, history bundles, notes, credentials, personal paths), Cloudflare Pages'
 * free-plan limits, and, by reading the emitted pages themselves (0.3.1):
 *
 * - every page's title, description and robots rule; in production its canonical address is exactly
 *   the page's own address under the approved origin, and the social tags agree with it;
 * - every link, picture, script and stylesheet between the site's own pages resolves, anchors too;
 * - the guide: all its chapters published with real text, listed on the help index, the reference;
 * - the sitemap names every public page and nothing else; robots.txt matches the deployment;
 * - version.json names the expected version, commit and deployment;
 * - the Function runs only where it must (`_routes.json`) and the security headers are there.
 *
 *   node tools/site/audit-dist.mjs [dist] [--commit=<sha>] [--production --site=<https://…/>]
 *
 * `--site` defaults to SANDBOX_SITE_URL. Exits 1 with the list of problems, or prints an inventory.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const args = process.argv.slice(2);
const dist = args.find((a) => !a.startsWith('--')) ?? 'dist';
const commit = args.find((a) => a.startsWith('--commit='))?.slice(9);
const production = args.includes('--production');
const site = (args.find((a) => a.startsWith('--site='))?.slice(7) ?? process.env.SANDBOX_SITE_URL ?? '').trim();
const siteUrl = site ? site.replace(/\/?$/, '/') : null;
const problems = [];

const files = [];
const walk = (dir) => { for (const name of readdirSync(dir)) { const p = join(dir, name); const s = statSync(p); if (s.isDirectory()) walk(p); else files.push({ path: relative(dist, p).replace(/\\/g, '/'), size: s.size }); } };
try { walk(dist); } catch (e) { console.error(`Cannot read ${dist}: ${e.message}`); process.exit(1); }
const has = new Set(files.map((f) => f.path));
const read = (p) => readFileSync(join(dist, p), 'utf8');

const REQUIRED = ['index.html', '404.html', 'editor/index.html', 'help/index.html', 'help/reference/index.html', 'robots.txt', 'version.json', 'startup.js', '_headers', '_routes.json', 'THIRD_PARTY_LICENSES.txt', 'site.css', 'brand/favicon-32.png', 'brand/title-v1-64.webp', 'brand/title-v2-360.webp'];
for (const r of REQUIRED) if (!has.has(r)) problems.push(`missing: ${r}`);

const FORBIDDEN = [/\.(veg|sbx|bundle|mp4|m4v|mov|mkv|webm|wav|flac|mp3|m4a|aac|ogg|opus|sfk|7z|zip|md|psd|txt)$/i, /(^|\/)\.env/, /(^|\/)(node_modules|tests|docs|src|Claude outputs)\//i, /\.(pem|key|p12)$/i, /sandbox-vegas-inventory/i, /writing[ _-]?style/i, /screenshot/i];
const ALLOWED_TEXT = new Set(['robots.txt', 'THIRD_PARTY_LICENSES.txt']);
for (const f of files) {
  if (!ALLOWED_TEXT.has(f.path) && FORBIDDEN.some((re) => re.test(f.path))) problems.push(`must not be published: ${f.path}`);
  if (f.size > 25 * 1024 * 1024) problems.push(`over Cloudflare Pages' 25 MiB file limit: ${f.path} (${(f.size / 1048576).toFixed(1)} MiB)`);
}
if (files.length > 20000) problems.push(`${files.length} files: over Cloudflare Pages' 20,000`);

// Text that must not appear in anything served: credentials and places on the developer's computers.
const SECRETS = [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bghp_[A-Za-z0-9]{20,}/, /\bgithub_pat_[A-Za-z0-9_]{20,}/, /CLOUDFLARE_API_TOKEN\s*[=:]\s*\S{10,}/, /[A-Za-z]:\\\\?Users\\\\?[^\\\s"']+\\/, /\/home\/[a-z_][\w-]*\/(?!\.)/, /\/Users\/[A-Za-z][\w.-]*\/(?:Videos|Documents|Desktop|Downloads)/, /file:\/\/\/[A-Za-z]:/];
for (const f of files) {
  if (!/\.(html|js|css|json|txt|xml|map|webmanifest|svg)$/i.test(f.path) && !/^_/.test(f.path.split('/').pop())) continue;
  const text = read(f.path);
  for (const re of SECRETS) if (re.test(text)) problems.push(`${f.path} contains text matching ${re}`);
}

let version = null;
try {
  version = JSON.parse(read('version.json'));
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  if (version.version !== pkg.version) problems.push(`version.json says ${version.version}, package.json ${pkg.version}`);
  if (commit && version.commit !== commit) problems.push(`version.json names commit ${version.commit}, expected ${commit}`);
  if (!['production', 'preview', 'local'].includes(version.deploy)) problems.push(`version.json names deployment "${version.deploy}"`);
} catch (e) { problems.push(`version.json: ${e.message}`); }
if (production) {
  if (version?.deploy !== 'production') problems.push(`built as "${version?.deploy}", not production (set SANDBOX_DEPLOY or build on the release branch)`);
  if (!/^[0-9a-f]{40}$/.test(version?.commit ?? '')) problems.push(`a production build must name its exact commit, not "${version?.commit}"`);
  if (!siteUrl || !/^https:\/\/[a-z0-9.-]+(:\d+)?\//i.test(siteUrl)) problems.push('--production needs the approved https:// address (--site=… or SANDBOX_SITE_URL)');
}

const unesc = (s) => s.replace(/&(amp|lt|gt|quot|#39);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e]);
const meta = (html, re) => { const m = re.exec(html); return m ? unesc(m[1]) : null; };
const pages = files.filter((f) => f.path.endsWith('.html')).map((f) => f.path);
const publicPages = pages.filter((p) => p !== '404.html');
const address = (file) => (file === 'index.html' ? '' : file.replace(/index\.html$/, ''));

// Each page's head.
for (const p of pages) {
  const html = read(p);
  const title = meta(html, /<title>([^<]*)<\/title>/);
  const description = meta(html, /<meta name="description" content="([^"]*)"/);
  const noindex = /<meta name="robots" content="[^"]*noindex/i.test(html);
  const canonical = meta(html, /<link rel="canonical" href="([^"]*)"/);
  if (!title) problems.push(`${p}: no title`);
  if (p === '404.html') { if (!noindex) problems.push('404.html must not be indexed'); continue; }
  if (!description) problems.push(`${p}: no description`);
  if (production && siteUrl) {
    const want = new URL(address(p), siteUrl).href;
    if (noindex) problems.push(`${p} says noindex in a production build`);
    if (canonical !== want) problems.push(`${p}: canonical ${canonical ?? 'missing'}, expected ${want}`);
    if (meta(html, /<meta property="og:url" content="([^"]*)"/) !== want) problems.push(`${p}: og:url is not its canonical address`);
    if (meta(html, /<meta property="og:description" content="([^"]*)"/) !== description) problems.push(`${p}: og:description differs from its description`);
    if (meta(html, /<meta property="og:title" content="([^"]*)"/) !== title) problems.push(`${p}: og:title differs from its title`);
    if (meta(html, /<meta property="og:image" content="([^"]*)"/) !== new URL('brand/social-1200x630.png', siteUrl).href) problems.push(`${p}: og:image is not the site's social picture`);
  } else if (!production) {
    if (!noindex) problems.push(`${p} must say noindex: only the production build is indexed`);
    if (canonical) problems.push(`${p} names a canonical address outside a production build`);
  }
}

// Links between the site's own files (the editor's assets included), anchors checked in the target.
const local = new URL('https://audit.invalid/');
let checked = 0;
for (const p of pages) {
  if (p === '404.html') continue; // served at any depth: its links are rooted on purpose
  const html = read(p);
  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
  for (const m of html.matchAll(/<(a|link|script|img)\b[^>]*?\s(href|src)="([^"]*)"/g)) {
    const ref = unesc(m[3]);
    if (/^(https?:|mailto:)/i.test(ref) && !ref.startsWith(siteUrl ?? '\0')) continue;
    if (/^(javascript|data|vbscript):/i.test(ref)) { problems.push(`${p}: link ${ref.slice(0, 40)}`); continue; }
    if (ref === '' || ref === '#') { problems.push(`${p}: an empty link`); continue; }
    if (ref.startsWith('/') && !ref.startsWith('//')) { problems.push(`${p}: ${ref} is rooted; the site's own files are addressed relative to the page`); continue; }
    // An absolute address on the site itself (canonical, og:url) is checked as that file of the build.
    const url = siteUrl && ref.startsWith(siteUrl) ? new URL(ref.slice(siteUrl.length), local) : new URL(ref, new URL(p, local));
    if (url.origin !== local.origin) continue;
    checked++;
    let target = decodeURIComponent(url.pathname.slice(1));
    if (target === '' || target.endsWith('/')) target += 'index.html';
    if (target === p && url.hash) { if (!ids.has(decodeURIComponent(url.hash.slice(1)))) problems.push(`${p}: no #${url.hash.slice(1)} on the page`); continue; }
    if (!has.has(target)) { problems.push(`${p}: ${ref} → ${target}, which is not in the build`); continue; }
    if (url.hash && target.endsWith('.html') && !read(target).includes(`id="${decodeURIComponent(url.hash.slice(1))}"`)) problems.push(`${p}: ${ref} has no #${url.hash.slice(1)} in ${target}`);
  }
}

// The guide: every chapter, with text, listed on the index; the reference generated.
let chapters = [];
try { chapters = /CHAPTER_ORDER = \[([^\]]+)\]/.exec(readFileSync('site/plugin.ts', 'utf8'))[1].replace(/['\s]/g, '').split(','); } catch { problems.push('cannot read the guide\'s chapter list from site/plugin.ts (run from the repository root)'); }
const words = (html) => (/<main[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1] ?? '').replace(/<[^>]+>/g, ' ').split(/\s+/).filter(Boolean).length;
const index = has.has('help/index.html') ? read('help/index.html') : '';
if (/missing from this build/.test(index)) problems.push('help/index.html says the guide is missing');
for (const id of chapters) {
  const file = `help/${id}/index.html`;
  if (!has.has(file)) { problems.push(`the guide's chapter ${id} is not published (${file})`); continue; }
  const n = words(read(file));
  if (n < 300) problems.push(`${file} has only ${n} words`);
  if (!index.includes(`href="${id}/"`)) problems.push(`help/index.html does not list ${id}`);
}
if (has.has('help/reference/index.html')) for (const id of ['shortcuts', 'components', 'browser']) if (!read('help/reference/index.html').includes(`id="${id}"`)) problems.push(`help/reference/ has no #${id}`);

// robots.txt and the sitemap, by deployment.
const robots = has.has('robots.txt') ? read('robots.txt') : '';
if (production && siteUrl) {
  if (/Disallow: \/\s*$/m.test(robots)) problems.push('the production robots.txt disallows everything');
  if (!robots.includes(`Sitemap: ${new URL('sitemap.xml', siteUrl).href}`)) problems.push('robots.txt does not name the sitemap at the production address');
  if (!has.has('sitemap.xml')) problems.push('no sitemap.xml');
  else {
    const locs = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => unesc(m[1]));
    const want = publicPages.map((p) => new URL(address(p), siteUrl).href);
    for (const w of want) if (!locs.includes(w)) problems.push(`sitemap.xml leaves out ${w}`);
    for (const l of locs) if (!want.includes(l)) problems.push(`sitemap.xml names ${l}, which is not a page of this build`);
  }
} else if (!production) {
  if (!/Disallow: \/\s*$/m.test(robots)) problems.push('robots.txt of a non-production build must disallow everything');
  if (has.has('sitemap.xml')) problems.push('a non-production build must not have a sitemap');
}

// The Function: only the editor's routes and the status (anything wider spends the free quota on static files).
try {
  const routes = JSON.parse(read('_routes.json'));
  const allowed = ['/editor', '/editor/*', '/api/status'];
  if (!Array.isArray(routes.include) || !routes.include.includes('/editor/*') || routes.include.some((r) => !allowed.includes(r))) problems.push(`_routes.json includes ${JSON.stringify(routes.include)}; expected only ${allowed.join(', ')}`);
} catch (e) { problems.push(`_routes.json: ${e.message}`); }
if (has.has('_headers') && !/^\/\*\n(?:\s+.*\n)*?\s+Content-Security-Policy: /m.test(read('_headers'))) problems.push('_headers has no Content-Security-Policy for /*');

if (problems.length) {
  console.error(`Site audit of ${dist}: ${problems.length} problem${problems.length === 1 ? '' : 's'}`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
const total = files.reduce((n, f) => n + f.size, 0);
console.log(`Site audit of ${dist}: ${files.length} files, ${(total / 1048576).toFixed(1)} MiB, version ${version?.version} (${version?.commit?.slice(0, 12)}, ${version?.deploy})${production ? ` at ${siteUrl}` : ''}; ${pages.length} pages, ${checked} internal links, ${chapters.length} chapters. No problems.`);
for (const f of files.sort((a, b) => a.path.localeCompare(b.path))) console.log(`  ${f.path}  ${f.size}`);
