/**
 * 0.3.1: the launch corrections.
 *
 * - The editor's startup: Help is read without ever handing a folder to Vite as a file to watch
 *   (0.3.0's "Failed to resolve import …help\images" overlay), through a real development server and
 *   a real build in a folder whose name has spaces, a tilde and non-ASCII letters, like the owner's.
 * - The site's addresses: page paths from native paths (POSIX and Windows, with and without a final
 *   separator), canonical links and descriptions in an actual production build, the production gate.
 * - The guide: discovery, ordering, problems reported, the static pages and the in-app content equal.
 * - Reloading for an update never leaves unsaved work behind (0.3.0 reloaded after a failed autosave).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, renameSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path, { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { request } from 'node:http';
import type { Plugin } from 'vite';
import { CHAPTER_ORDER, buildInfo, helpPages, inside, pagePath, productionProblems, readHelp, sandboxSite, staticLink, type BuildInfo } from '../site/plugin.ts';
import { RECOVERY_QUESTION, RENDER_QUESTION, compareVersions, describeUpdate, reloadForUpdate, type ReloadHost } from '../src/update.ts';
import { componentsOf } from '../src/core/components.ts';
import { COMPOSITE_MODES } from '../src/core/compositing.ts';

const REPO = fileURLToPath(new URL('..', import.meta.url));
const COMMIT = '0123456789abcdef0123456789abcdef01234567';

/** A small site in a new folder named like the owner's (spaces, a tilde, non-ASCII letters). */
function project(help: Record<string, string> | null): string {
  const root = mkdtempSync(join(tmpdir(), 'SandBox ~ Ünïcode 編集 '));
  writeFileSync(join(root, 'package.json'), JSON.stringify({ version: '9.8.7' }));
  const page = (title: string, description: string) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><meta name="description" content="${description}"><!--sandbox:head--></head><body><script type="module" src="./main.ts"></script></body></html>`;
  writeFileSync(join(root, 'index.html'), page('Home &amp; more', 'The home page &quot;quoted&quot;.'));
  mkdirSync(join(root, 'editor'));
  writeFileSync(join(root, 'editor', 'index.html'), page('Editor', 'The editor page.').replace('./main.ts', '../main.ts'));
  writeFileSync(join(root, 'main.ts'), "import chapters, { build } from 'virtual:sandbox-help';\nconsole.log(chapters.length, build.version);\n");
  mkdirSync(join(root, 'public'));
  writeFileSync(join(root, 'public', '404.html'), '<!doctype html><title>Page not found</title>');
  if (help) {
    mkdirSync(join(root, 'help', 'images', 'nested'), { recursive: true });
    writeFileSync(join(root, 'help', 'README.md'), '# About this folder\n');
    writeFileSync(join(root, 'help', 'images', '.gitkeep'), '');
    for (const [name, text] of Object.entries(help)) writeFileSync(join(root, 'help', name), text);
  }
  return root;
}

const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');

test('page addresses come from real relative paths: POSIX and Windows, with and without a final separator', () => {
  for (const root of ['/home/o/SandBox ~ Browser-Based Editor', '/home/o/SandBox ~ Browser-Based Editor/']) {
    assert.equal(pagePath(root, '/home/o/SandBox ~ Browser-Based Editor/index.html', path.posix), '');
    assert.equal(pagePath(root, '/home/o/SandBox ~ Browser-Based Editor/editor/index.html', path.posix), 'editor/');
    assert.equal(pagePath(root, '/home/o/SandBox ~ Browser-Based Editor/tests/browser/effects.html', path.posix), null);
    assert.equal(pagePath(root, '/home/o/Other/index.html', path.posix), null);
  }
  // Vite gives Windows paths with forward slashes; the project folder may end in a backslash.
  for (const root of ['C:\\Users\\ouko_\\Videos\\SandBox ~ Browser-Based Editor', 'C:\\Users\\ouko_\\Videos\\SandBox ~ Browser-Based Editor\\', 'C:/Users/ouko_/Videos/SandBox ~ Browser-Based Editor/']) {
    assert.equal(pagePath(root, 'C:/Users/ouko_/Videos/SandBox ~ Browser-Based Editor/index.html', path.win32), '', root);
    assert.equal(pagePath(root, 'C:/Users/ouko_/Videos/SandBox ~ Browser-Based Editor/editor/index.html', path.win32), 'editor/', root);
    assert.equal(pagePath(root, 'c:\\users\\ouko_\\videos\\sandbox ~ browser-based editor\\editor\\index.html', path.win32), 'editor/', 'Windows paths ignore case');
    assert.equal(pagePath(root, 'D:/SandBox ~ Browser-Based Editor/index.html', path.win32), null);
  }
  assert.equal(pagePath('/p/Vidéos 編集', '/p/Vidéos 編集/editor/index.html', path.posix), 'editor/');
  assert.ok(inside('/a/b', '/a/b/..c/x', path.posix), 'a folder named "..c" is inside');
  assert.ok(!inside('/a/b', '/a/b', path.posix) && !inside('/a/b', '/a/bc', path.posix) && !inside('/a/b', '/a/x', path.posix));
  assert.ok(inside('C:\\a\\b', 'C:/a/b/help/x.md', path.win32) && !inside('C:\\a\\b', 'D:\\a\\b\\x', path.win32));
});

test('the project folder is found with fileURLToPath, so a name with spaces and a tilde works (0.3.0 used URL.pathname)', () => {
  const root = project(null);
  try {
    const url = new URL(`file://${root.split(path.sep).map(encodeURIComponent).join('/').replace(/^\/?/, '/')}/`);
    assert.ok(url.pathname.includes('%20'), 'the URL form of the folder is percent-encoded');
    assert.equal(buildInfo(fileURLToPath(url), { GITHUB_SHA: 'x' }).version, '9.8.7');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the guide: chapters found in reading order, folders and other files never treated as chapters, problems reported', () => {
  const root = project({
    'timeline.md': '# The timeline\n\nSee [projects](projects.md#saving), [nowhere](missing.md), [a bad anchor](projects.md#nope), [keys](reference:shortcuts), [odd](reference:nothing) and [js](javascript:alert(1)).\n\n![A picture](images/nested/shot.png) ![Gone](images/gone.png)\n',
    'projects.md': '# Projects\n\nThe first paragraph explains projects.\n\n## Saving\n\nText.\n',
    'zebra.md': '# Zebra\n\nAn extra chapter.\n',
    'Getting Started.md': '# Wrong name\n',
    'notes.txt': 'not a chapter',
  });
  try {
    writeFileSync(join(root, 'help', 'images', 'nested', 'shot.png'), PNG);
    writeFileSync(join(root, 'help', 'images', 'raw.psd'), 'x');
    mkdirSync(join(root, 'help', 'folder.md'));
    const help = readHelp(root, staticLink, (p) => `../${p}`);
    assert.deepEqual(help.chapters.map((c) => c.id), ['projects', 'timeline', 'zebra'], 'reading order first, then alphabetical; README, folders and bad names left out');
    assert.deepEqual(help.files.map((f) => path.basename(f)).sort(), ['projects.md', 'timeline.md', 'zebra.md']);
    assert.ok(help.files.every((f) => existsSync(f) && f.endsWith('.md')), 'only files are ever watched');
    assert.deepEqual(help.images, ['images/nested/shot.png']);
    const problems = help.problems.join('\n');
    for (const want of ['Getting Started.md is not used', 'raw.psd is not used', 'links to missing.md, which does not exist', '#nope in projects.md, which has no such heading', 'reference:nothing', 'images/gone.png, which is not in help/images', 'link javascript:alert(1 is not one a chapter may use']) assert.ok(problems.includes(want), `${want}\n${problems}`);
    assert.ok(!problems.includes('#saving') && !problems.includes('shot.png') && !problems.includes('reference:shortcuts'), problems);
    const timeline = help.chapters.find((c) => c.id === 'timeline')!;
    assert.ok(timeline.html.includes('href="../projects/#saving"') && timeline.html.includes('href="../reference/#shortcuts"') && timeline.html.includes('src="../images/nested/shot.png"'), timeline.html);
    assert.equal(help.chapters[0].description, 'The first paragraph explains projects. Saving Text.');
    // The in-app and public guides are the same chapters, only their links are written for where they are shown.
    const app = readHelp(root, (t) => t.href, (p) => `../help/${p}`);
    assert.deepEqual(app.chapters.map((c) => [c.id, c.title, c.text]), help.chapters.map((c) => [c.id, c.title, c.text]));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

const info: BuildInfo = { version: '9.8.7', commit: COMMIT, builtAt: '2026-12-18T00:00:00.000Z', deploy: 'production', siteUrl: 'https://example.pages.dev/' };

test('help pages: an empty guide says so and still offers the reference; every chapter gets a page; nothing leaks from README', () => {
  const empty = project({});
  const one = project({ 'getting-started.md': '# Getting started\n\nWelcome to the guide.\n' });
  try {
    const none = helpPages(info, readHelp(empty, staticLink, (p) => `../${p}`));
    assert.deepEqual(none.map((p) => p.path), ['help/', 'help/reference/']);
    assert.ok(none[0].html.includes('missing from this build') && none[0].html.includes('href="reference/"') && !none[0].html.includes('<ul></ul>'), none[0].html);
    assert.ok(!none.some((p) => p.html.includes('About this folder')));
    const pages = helpPages(info, readHelp(one, staticLink, (p) => `../${p}`));
    assert.deepEqual(pages.map((p) => p.file), ['help/index.html', 'help/getting-started/index.html', 'help/reference/index.html']);
    assert.ok(pages[0].html.includes('<a href="getting-started/">Getting started</a>') && pages[0].html.includes('Welcome to the guide.'));
    assert.ok(pages[1].html.includes('<link rel="canonical" href="https://example.pages.dev/help/getting-started/">') && pages[1].html.includes('content="Welcome to the guide."'));
    const ref = pages[2].html;
    assert.ok(ref.includes('id="shortcuts"') && ref.includes('<kbd>Ctrl+Z / Ctrl+Y</kbd>') && ref.includes('id="components-video-fx"') && ref.includes('id="browser"'), 'the reference is generated from the program');
  } finally { rmSync(empty, { recursive: true, force: true }); rmSync(one, { recursive: true, force: true }); }
});

test('load hook: in the development server nothing is added as a watched import; in a build only chapter files', async () => {
  const root = project({ 'projects.md': '# Projects\n\nText.\n' });
  try {
    for (const command of ['serve', 'build'] as const) {
      const plugin = sandboxSite(root) as Plugin & { configResolved: (c: unknown) => void; load: (this: unknown, id: string) => string };
      plugin.configResolved({ command });
      const watched: string[] = [];
      const code = plugin.load.call({ addWatchFile: (f: string) => watched.push(f) }, '\0virtual:sandbox-help');
      assert.ok(code.includes('"id":"projects"') && code.includes('"version":"9.8.7"'));
      if (command === 'serve') assert.deepEqual(watched, []);
      else assert.deepEqual(watched, [join(root, 'help', 'projects.md').split(path.sep).join('/')]);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('a real development server in a folder with spaces, a tilde and Unicode: the editor\'s Help module loads, pages route, new chapters appear', async () => {
  const { createServer } = await import('vite');
  const root = project({ 'projects.md': '# Projects\n\n![Shot](images/nested/shot.png)\n' });
  writeFileSync(join(root, 'help', 'images', 'nested', 'shot.png'), PNG);
  const server = await createServer({ root, configFile: false, appType: 'mpa', logLevel: 'silent', plugins: [sandboxSite(root)], server: { port: 0, strictPort: false, watch: { usePolling: true, interval: 50 } } });
  try {
    await server.listen();
    const port = (server.httpServer!.address() as { port: number }).port;
    const get = (p: string, accept = 'text/html') => fetch(`http://localhost:${port}${p}`, { headers: { accept }, redirect: 'manual' });
    const module = await get('/@id/__x00__virtual:sandbox-help', '*/*');
    const code = await module.text();
    assert.equal(module.status, 200, code.slice(0, 300));
    assert.ok(code.includes('"id":"projects"') && !code.includes('Failed to resolve'), code.slice(0, 300));
    const main = await get('/main.ts', '*/*');
    assert.equal(main.status, 200);
    assert.equal((await get('/')).status, 200);
    assert.equal((await get('/editor/')).status, 200);
    assert.equal((await get('/editor')).headers.get('location'), '/editor/');
    assert.equal((await get('/help')).headers.get('location'), '/help/');
    const index = await (await get('/help/')).text();
    assert.ok(index.includes('<a href="projects/">Projects</a>'), 'the development server shows the same index as the build');
    assert.equal((await get('/help/projects/')).status, 200);
    assert.equal((await get('/help/reference/')).status, 200);
    const img = await get('/help/images/nested/shot.png', 'image/*');
    assert.equal(img.status, 200);
    assert.equal(img.headers.get('content-type'), 'image/png');
    // Raw request paths (fetch would normalize the dots away before sending them).
    const raw = (p: string) => new Promise<{ status: number; body: string }>((resolve, reject) => {
      request({ host: 'localhost', port, path: p, headers: { accept: 'text/html' } }, (r) => { let body = ''; r.on('data', (c) => { body += c; }); r.on('end', () => resolve({ status: r.statusCode ?? 0, body })); }).on('error', reject).end();
    });
    // The Help handler serves only the pictures it would publish. (Vite itself serves files of the
    // project folder to localhost, so a path that resolves to /package.json is Vite's, not the guide's.)
    for (const bad of ['/help/images/..%2f..%2fpackage.json', '/help/images/nested/..%2f..%2f..%2fpackage.json', '/help/images/nested/missing.png', '/help/nope/']) {
      const r = await raw(bad);
      assert.equal(r.status, 404, bad);
      assert.ok(!r.body.includes('9.8.7'), `${bad} must not reach package.json`);
    }
    assert.equal((await get('/nope')).status, 404, 'an unknown page is a 404, not the homepage');
    // A chapter added while the server runs is part of the guide at the next request, no restart.
    writeFileSync(join(root, 'help', 'timeline.md'), '# The timeline\n\nNew.\n');
    let after = '';
    for (let i = 0; i < 60 && !after.includes('"id":"timeline"'); i++) {
      await new Promise((r) => setTimeout(r, 100));
      after = await (await get('/@id/__x00__virtual:sandbox-help', '*/*')).text();
    }
    assert.ok(after.includes('"id":"timeline"'), 'the new chapter reached the editor\'s Help');
    // A rename (how many editors save) and a removal.
    renameSync(join(root, 'help', 'timeline.md'), join(root, 'help', 'media.md'));
    for (let i = 0; i < 60 && !after.includes('"id":"media"'); i++) {
      await new Promise((r) => setTimeout(r, 100));
      after = await (await get('/@id/__x00__virtual:sandbox-help', '*/*')).text();
    }
    assert.ok(after.includes('"id":"media"') && !after.includes('"id":"timeline"'), after.slice(0, 200));
  } finally {
    await server.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test('a real production build in such a folder: exact canonical addresses, descriptions, sitemap; no address means no production build', async () => {
  const { build } = await import('vite');
  const root = project({ 'projects.md': '# Projects\n\nHow projects work.\n', 'getting-started.md': '# Getting started\n\nFirst steps.\n' });
  const saved = { ...process.env };
  const run = (env: Record<string, string>) => {
    Object.assign(process.env, env);
    try { return build({ root, configFile: false, base: './', logLevel: 'silent', plugins: [sandboxSite(root)], build: { outDir: 'dist', emptyOutDir: true, rolldownOptions: { input: { home: join(root, 'index.html'), editor: join(root, 'editor', 'index.html') } } } }); }
    finally { process.env = { ...saved }; }
  };
  try {
    await run({ SANDBOX_DEPLOY: 'production', SANDBOX_SITE_URL: 'https://example.pages.dev', SANDBOX_COMMIT: COMMIT });
    const read = (p: string) => readFileSync(join(root, 'dist', p), 'utf8');
    const home = read('index.html');
    const editor = read('editor/index.html');
    assert.ok(home.includes('<link rel="canonical" href="https://example.pages.dev/">'), home);
    assert.ok(editor.includes('<link rel="canonical" href="https://example.pages.dev/editor/">'), editor);
    assert.ok(home.includes('<meta property="og:description" content="The home page &quot;quoted&quot;.">'), 'the description reaches the social tags, escaped once');
    assert.ok(home.includes('<meta property="og:title" content="Home &amp; more">'));
    assert.ok(editor.includes('<meta property="og:description" content="The editor page.">'));
    assert.ok(!home.includes('noindex') && !editor.includes('noindex'));
    const sitemap = read('sitemap.xml');
    for (const p of ['', 'editor/', 'help/', 'help/getting-started/', 'help/projects/', 'help/reference/']) assert.ok(sitemap.includes(`<loc>https://example.pages.dev/${p}</loc>`), p);
    assert.match(read('robots.txt'), /Sitemap: https:\/\/example\.pages\.dev\/sitemap\.xml/);
    assert.deepEqual(JSON.parse(read('version.json')), { ...JSON.parse(read('version.json')), version: '9.8.7', commit: COMMIT, deploy: 'production' });
    // A production build without the approved address, or without the exact commit, does not happen.
    await assert.rejects(() => run({ SANDBOX_DEPLOY: 'production', SANDBOX_COMMIT: COMMIT }), /SANDBOX_SITE_URL/);
    await assert.rejects(() => run({ SANDBOX_DEPLOY: 'production', SANDBOX_SITE_URL: 'http://insecure.example', SANDBOX_COMMIT: COMMIT }), /SANDBOX_SITE_URL/);
    await assert.rejects(() => run({ SANDBOX_DEPLOY: 'production', SANDBOX_SITE_URL: 'https://example.pages.dev', SANDBOX_COMMIT: 'unknown' }), /exact 40-character commit/);
    // A local build needs neither, and is never indexed.
    await run({ SANDBOX_DEPLOY: 'local', SANDBOX_COMMIT: 'unknown' });
    assert.ok(read('index.html').includes('noindex') && !read('index.html').includes('canonical') && !existsSync(join(root, 'dist', 'sitemap.xml')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('production gate: reasons, and none for local and preview builds', () => {
  assert.deepEqual(productionProblems({ ...info }), []);
  assert.equal(productionProblems({ ...info, siteUrl: null }).length, 1);
  assert.equal(productionProblems({ ...info, commit: 'abc' }).length, 1);
  assert.deepEqual(productionProblems({ ...info, deploy: 'preview', siteUrl: null, commit: 'unknown' }), []);
  assert.deepEqual(productionProblems({ ...info, deploy: 'local', siteUrl: null, commit: 'unknown' }), []);
});

/** A stand-in editor for `reloadForUpdate`: each edit is a new project object, as in the app. */
function editor(o: { dirty?: boolean; exporting?: boolean; answers?: boolean[]; autosave?: (n: number) => Promise<boolean> }) {
  const s = { project: {}, saved: o.dirty ? null : ({} as object | null), exporting: !!o.exporting, writes: 0, reloads: 0, asked: [] as string[], answers: [...(o.answers ?? [])] };
  if (!o.dirty) s.saved = s.project;
  const host: ReloadHost = {
    exporting: () => s.exporting,
    project: () => s.project,
    dirty: () => s.project !== s.saved,
    autosave: () => { s.writes++; return o.autosave ? o.autosave(s.writes) : Promise.resolve(true); },
    ask: (m) => { s.asked.push(m); return s.answers.shift() ?? false; },
    reload: () => { s.reloads++; },
  };
  return { s, host, edit: () => { s.project = {}; } };
}

test('update reload: a clean project reloads at once, without asking or writing', async () => {
  const { s, host } = editor({});
  assert.equal(await reloadForUpdate(host), 'reloaded');
  assert.deepEqual([s.writes, s.reloads, s.asked.length], [0, 1, 0]);
});

test('update reload: unsaved work reloads only after consent and a stored recovery copy', async () => {
  const ok = editor({ dirty: true, answers: [true] });
  assert.equal(await reloadForUpdate(ok.host), 'reloaded');
  assert.deepEqual([ok.s.writes, ok.s.reloads], [1, 1]);
  assert.deepEqual(ok.s.asked, [RECOVERY_QUESTION]);
  // 0.3.0: autosave() => false still reloaded (1 write, 1 reload). Now: no reload.
  for (const failing of [() => Promise.resolve(false), () => Promise.reject(new DOMException('full', 'QuotaExceededError')), () => Promise.resolve(undefined as unknown as boolean)]) {
    const e = editor({ dirty: true, answers: [true], autosave: failing });
    assert.equal(await reloadForUpdate(e.host), 'not-kept');
    assert.deepEqual([e.s.writes, e.s.reloads], [1, 0], 'a refused, rejected or unclear write never reloads');
  }
  const no = editor({ dirty: true, answers: [false] });
  assert.equal(await reloadForUpdate(no.host), 'cancelled');
  assert.deepEqual([no.s.writes, no.s.reloads], [0, 0], 'cancel writes nothing and changes nothing');
});

test('update reload: edits made while the copy is written are written again; a project that never settles does not reload', async () => {
  let x: ReturnType<typeof editor>;
  x = editor({ dirty: true, answers: [true], autosave: async (n) => { if (n === 1) x.edit(); return true; } });
  assert.equal(await reloadForUpdate(x.host), 'reloaded');
  assert.deepEqual([x.s.writes, x.s.reloads], [2, 1], 'the second write holds the edit made during the first');
  let y: ReturnType<typeof editor>;
  y = editor({ dirty: true, answers: [true], autosave: async () => { y.edit(); return true; } });
  assert.equal(await reloadForUpdate(y.host), 'busy');
  assert.equal(y.s.reloads, 0);
  // Saved to its file while the copy was being written: nothing unsaved is left, so it may reload.
  let z: ReturnType<typeof editor>;
  z = editor({ dirty: true, answers: [true], autosave: async () => { z.edit(); z.s.saved = z.s.project; return true; } });
  assert.equal(await reloadForUpdate(z.host), 'reloaded');
});

test('update reload: a running render is stopped only with consent, also one started while the copy was written', async () => {
  const no = editor({ exporting: true, answers: [false] });
  assert.equal(await reloadForUpdate(no.host), 'cancelled');
  assert.deepEqual([no.s.reloads, no.s.asked], [0, [RENDER_QUESTION]]);
  const yes = editor({ exporting: true, dirty: true, answers: [true, true] });
  assert.equal(await reloadForUpdate(yes.host), 'reloaded');
  assert.deepEqual(yes.s.asked, [RENDER_QUESTION, RECOVERY_QUESTION]);
  let late: ReturnType<typeof editor>;
  late = editor({ dirty: true, answers: [true, false], autosave: async () => { late.s.exporting = true; return true; } });
  assert.equal(await reloadForUpdate(late.host), 'cancelled');
  assert.deepEqual([late.s.reloads, late.s.asked], [0, [RECOVERY_QUESTION, RENDER_QUESTION]]);
});

test('update notice: a newer version, a rollback and another build of the same version are told apart', () => {
  const own = { version: '0.3.1', commit: 'aaa' };
  assert.equal(describeUpdate({ version: '0.3.2', commit: 'b' }, own), 'SandBox 0.3.2 is available.');
  assert.equal(describeUpdate({ version: '0.3.0', commit: 'b' }, own), 'The site now serves SandBox 0.3.0, an earlier version than this page\'s 0.3.1.');
  assert.equal(describeUpdate({ version: '0.3.1', commit: 'b' }, own), 'The site now serves a different build of SandBox 0.3.1.');
  assert.equal(describeUpdate({ version: '0.10.0', commit: 'b' }, own), 'SandBox 0.10.0 is available.', 'numeric, not alphabetical');
  assert.equal(describeUpdate({ version: 'x', commit: 'b' }, own), 'The site now serves SandBox x (this page is 0.3.1).');
  assert.equal(compareVersions('1.2', '1.2.0'), 0);
  assert.equal(compareVersions('1.-2', '1.2'), null);
});

test('the repository\'s own guide: all twelve chapters, in order, substantive, with no broken links or pictures', () => {
  const help = readHelp(REPO, staticLink, (p) => `../${p}`);
  assert.deepEqual(help.problems, []);
  assert.deepEqual(help.chapters.map((c) => c.id), CHAPTER_ORDER);
  for (const c of help.chapters) {
    const words = c.text.split(/\s+/).length;
    assert.ok(words >= 400, `${c.id}: ${words} words`);
    assert.ok(!/\b(TODO|TBD|lorem ipsum|placeholder)\b/i.test(c.text), `${c.id} has placeholder text`);
    assert.ok(c.headings.length >= 2, `${c.id} has sections`);
  }
});

test('numbers the guide and the README state are the program\'s own (registries), so they cannot go stale', () => {
  const want: [RegExp, number][] = [
    [/(\d+) Video FX/g, componentsOf('video-fx').length], [/(\d+) Audio FX/g, componentsOf('audio-fx').length],
    [/(\d+) transitions/g, componentsOf('transition').length], [/(\d+) (?:media )?generators/g, componentsOf('generator').length],
    [/(\d+) (?:custom )?compositors/g, componentsOf('compositor').length], [/(\d+) compositing modes/g, COMPOSITE_MODES.length],
  ];
  const files = [...CHAPTER_ORDER.map((c) => join(REPO, 'help', `${c}.md`)), join(REPO, 'README.md')];
  let seen = 0;
  for (const f of files) {
    const text = readFileSync(f, 'utf8');
    for (const [re, n] of want) for (const m of text.matchAll(re)) { seen++; assert.equal(Number(m[1]), n, `${path.basename(f)}: "${m[0]}" but the program has ${n}`); }
  }
  assert.ok(seen >= 8, `the counts are still stated somewhere (${seen})`);
});
