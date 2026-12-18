"""SandBox 0.3.1 through the real interface: the launch corrections.

S  Startup: the homepage's Open the editor, /editor/ opened directly, the ordinary first start (the
   Welcome window, in a browser that does not announce automation), New Project, a real edit with
   undo and redo, F1 opening the populated guide (search, links between chapters, the reference),
   a preference kept across a reload, and no page errors, Vite error overlay or leftover startup text.
F  Failed starts: the editor's program missing (404), a start that throws, a browser without
   WebCodecs, storage that never opens, a start that hangs: each explained with Retry and Help, the
   diagnostics free of paths, and nothing stored touched.
R  Routes: every help page opened directly and reloaded, links and pictures between them, the
   reference, back and forward, /editor and /help without their slash, unknown pages answering 404.
U  Reloading for an update (a preview build it makes itself, with a newer version.json): a clean
   project; unsaved work while storage refuses the recovery copy (no reload; Retry, Save, Cancel);
   storage back (reload, then the copy restored equal to what was on screen); Cancel; a render
   running; edits made while the copy is written; Reload Without Saving.

python3 tests/e2e/check_v031.py [--only=S,F,R,U] [--base=http://localhost:5173]

Without --base it serves dist/ (run `npm run build` first) as a static site with the production
headers: the homepage at /, the editor at /editor/, 404.html for unknown addresses. With --base it
checks any running server instead (`npm run dev`, `npm run preview`). U always serves its own build.
"""
import http.server, json, os, re, subprocess, sys, threading, time, urllib.parse, urllib.request
import harness
from check_v024 import check, results
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1].split(',') for a in sys.argv if a.startswith('--only=')), None)
BASE = next((a.split('=', 1)[1].rstrip('/') for a in sys.argv if a.startswith('--base=')), None)
ROOT = os.path.abspath(os.path.join(harness.HERE, '..', '..'))
sys.path.insert(0, harness.HERE)
from check_v030 import HEADERS  # the `/*` rules of public/_headers

CHAPTERS = re.search(r"CHAPTER_ORDER = \[([^\]]+)\]", open(os.path.join(ROOT, 'site', 'plugin.ts')).read()).group(1).replace("'", '').replace(' ', '').split(',')
# Software WebGL in a headless container reports these; they are the driver's, not SandBox's.
NOISE = ('GPU stall due to ReadPixels', 'GL Driver Message', 'Automatic fallback to software WebGL')


def site(folder, version_json=None):
    """A static host for a built site, like Cloudflare Pages: folders redirect to their slash, unknown addresses get 404.html."""
    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **k):
            super().__init__(*a, directory=folder, **k)

        def log_message(self, *a):
            pass

        def end_headers(self):
            for k, v in HEADERS.items():
                self.send_header(k, v)
            self.send_header('Cache-Control', 'no-store')
            super().end_headers()

        def do_GET(self):
            path = urllib.parse.urlparse(self.path).path
            if version_json and path == '/version.json':
                body = json.dumps(version_json).encode()
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            target = self.translate_path(path)
            if not os.path.exists(target):
                body = open(os.path.join(folder, '404.html'), 'rb').read()
                self.send_response(404)
                self.send_header('Content-Type', 'text/html; charset=utf-8')
                self.send_header('Content-Length', str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            super().do_GET()

    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f'http://127.0.0.1:{srv.server_address[1]}'


def watch(page):
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}') if m.type in ('error', 'warning') and not any(n in m.text for n in NOISE) else None)
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    return logs


def errors(logs):
    return [l for l in logs if l.startswith(('error', 'pageerror'))]


def open_editor(page, url):
    page.goto(url)
    page.wait_for_selector('.workspace, .unsupported, #startup[data-state]', timeout=30000)


def module_src(base):
    html = urllib.request.urlopen(f'{base}/editor/').read().decode()
    src = re.search(r'<script type="module"[^>]*src="([^"]+)"', html).group(1)
    return urllib.parse.urljoin(f'{base}/editor/', src)


def part_s(p, base):
    b, page, _ = harness.launch(p, 1600, 900)
    logs = watch(page)
    page.goto(f'{base}/')
    page.locator('a.site-cta', has_text='Open the editor').click()
    page.wait_for_url('**/editor/')
    page.wait_for_selector('.workspace', timeout=30000)
    check('S the homepage\'s Open the editor opens the editor at /editor/', page.url.endswith('/editor/'))
    check('S no Vite error overlay', page.locator('vite-error-overlay').count() == 0)
    check('S the startup message is gone once the editor is up', page.locator('#startup').count() == 0)
    check('S the workspace has its timeline, preview and menus', page.evaluate("() => !!document.querySelector('.timeline-canvas') && !!document.querySelector('.menubar')"))
    page.goto(f'{base}/editor/')
    page.wait_for_selector('.workspace', timeout=30000)
    check('S /editor/ opened directly', page.locator('.workspace').count() == 1)

    # F1: the guide, populated, first chapter shown, searchable, links that move between topics.
    page.evaluate("() => document.querySelector('.timeline-canvas').focus()")
    page.keyboard.press('F1')
    page.wait_for_selector('.help-window', timeout=5000)
    toc = page.evaluate("() => [...document.querySelectorAll('.help-toc-item')].map((b) => b.textContent)")
    check('S F1 lists the twelve chapters and the reference', len(toc) >= len(CHAPTERS) + 3 and 'Keyboard shortcuts' in toc, str(toc))
    first = page.evaluate("() => document.querySelector('.help-content h1')?.textContent")
    words = page.evaluate("() => document.querySelector('.help-content').textContent.split(/\\s+/).length")
    check('S Help opens at the guide\'s first chapter, with real text', first == 'Getting started' and words > 400, f'{first}, {words} words')
    page.fill('.help-search', 'VEGAS')
    page.wait_for_timeout(100)
    hits = page.evaluate("() => [...document.querySelectorAll('.help-toc-item')].map((b) => b.textContent)")
    check('S search finds the VEGAS chapter', any('VEGAS' in h for h in hits), str(hits))
    page.fill('.help-search', '')
    page.locator('.help-toc-item').first.click()
    link = page.locator('.help-content a[data-chapter]').first
    target = link.get_attribute('data-chapter')
    link.click()
    page.wait_for_timeout(100)
    title = page.evaluate("() => document.querySelector('.help-content h1')?.textContent")
    check('S a link to another chapter opens it in the window', title and title != 'Getting started', f'{target} → {title}')
    ref = page.locator('.help-content a[data-reference]')
    if ref.count():
        ref.first.click()
        page.wait_for_timeout(100)
        check('S a link to the reference opens it', page.evaluate("() => ['Keyboard shortcuts', 'Effects, transitions and generators', 'This browser'].includes(document.querySelector('.help-content h1')?.textContent)"))
    page.keyboard.press('Escape')
    page.keyboard.press('Escape')

    # A real edit through the keyboard, undo and redo.
    page.evaluate("() => document.querySelector('.timeline-canvas').focus()")
    count = "() => window.sandbox.app.project.tracks.reduce((n, t) => n + t.events.length, 0)"
    before = page.evaluate(count)
    page.keyboard.press('t')
    page.wait_for_timeout(200)
    page.keyboard.press('Escape')
    page.evaluate("() => document.querySelector('.timeline-canvas').focus()")
    added = page.evaluate(count)
    page.keyboard.press('Control+z')
    undone = page.evaluate(count)
    page.keyboard.press('Control+y')
    redone = page.evaluate(count)
    check('S T inserts a text event; Ctrl+Z and Ctrl+Y undo and redo it', (before, added, undone, redone) == (0, 1, 0, 1), str((before, added, undone, redone)))
    check('S the edit marks the project unsaved', page.evaluate("() => window.sandbox.app.dirty"))

    # A preference set from the keyboard (F8, snapping) is still set after a reload.
    snap = page.evaluate("() => window.sandbox.app.prefs.snapping")
    page.keyboard.press('F8')
    page.wait_for_timeout(300)
    page.on('dialog', lambda d: d.accept())
    page.reload()
    page.wait_for_selector('.workspace', timeout=30000)
    check('S a preference survives closing and reopening', page.evaluate("() => window.sandbox.app.prefs.snapping") == (not snap))
    page.evaluate("() => document.querySelector('.timeline-canvas').focus()")
    page.keyboard.press('F8')
    page.wait_for_timeout(300)
    check('S no page errors or console errors', not errors(logs), ' | '.join(errors(logs))[:600])
    b.close()

    # The ordinary first start: a browser that does not say it is automated gets the Welcome window.
    b = p.chromium.launch(executable_path=harness.CHROME, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--disable-blink-features=AutomationControlled'])
    page = b.new_page(viewport={'width': 1600, 'height': 900})
    logs = watch(page)
    page.goto(f'{base}/editor/')
    page.wait_for_selector('.workspace', timeout=30000)
    check('S an ordinary first start (navigator.webdriver false) shows Welcome', page.evaluate("() => !navigator.webdriver") and page.wait_for_selector('.welcome-window', timeout=5000) is not None)
    page.locator('.welcome-window button', has_text='New Project').click()
    page.wait_for_timeout(200)
    check('S Welcome › New Project closes Welcome on an empty project', page.locator('.welcome-window').count() == 0 and page.evaluate("() => window.sandbox.app.project.tracks.length") >= 1)
    check('S no errors in the ordinary start', not errors(logs), ' | '.join(errors(logs))[:400])
    b.close()


def part_f(p, base):
    b, page, _ = harness.launch(p, 1400, 900)
    ctx = page.context
    src = module_src(base)
    # Something stored before the failures, to show that none of them touches it.
    open_editor(page, f'{base}/editor/')
    page.evaluate("() => window.sandbox.app.setPref('snapping', false)")
    page.wait_for_timeout(300)
    page.close()

    page = ctx.new_page()
    page.route(src, lambda r: r.fulfill(status=404, body='not found'))
    open_editor(page, f'{base}/editor/')
    state = page.evaluate("() => document.querySelector('#startup')?.dataset.state")
    text = page.evaluate("() => document.querySelector('#startup')?.textContent ?? ''")
    check('F the editor\'s program missing: "could not start", explained', state == 'failed' and 'could not be loaded' in text, text[:200])
    check('F ... with Retry, troubleshooting Help and the home page', page.locator('#startup button', has_text='Retry').count() == 1 and page.get_attribute('#startup a[href="../help/troubleshooting/"]', 'href') is not None and page.locator('#startup a[href="../"]').count() == 1)
    diag = page.eval_on_selector('#startup textarea', 'e => e.value')
    check('F ... and diagnostics with version and stage, without paths', diag.startswith('SandBox ') and 'Stage: loading the program' in diag and '/home/' not in diag and ':\\' not in diag, diag[:300])
    page.unroute(src)
    page.locator('#startup button', has_text='Retry').click()
    page.wait_for_selector('.workspace', timeout=30000)
    check('F Retry opens the editor once the program can be loaded', page.locator('.workspace').count() == 1)
    page.close()

    page = ctx.new_page()
    page.add_init_script("window.BroadcastChannel = function () { throw new Error('test: BroadcastChannel refused'); };")
    open_editor(page, f'{base}/editor/')
    text = page.evaluate("() => document.querySelector('#startup')?.textContent ?? ''")
    diag = page.evaluate("() => document.querySelector('#startup textarea')?.value ?? ''")
    check('F a module that throws while loading: explained, problem in the details', 'loading the program' in text and 'BroadcastChannel refused' in diag and page.locator('.workspace').count() == 0, text[:200])
    page.close()

    page = ctx.new_page()
    # The capability check gets its WebGL 2 context; the compositor's request then fails.
    page.add_init_script("""(() => { const gc = HTMLCanvasElement.prototype.getContext; let n = 0;
      HTMLCanvasElement.prototype.getContext = function (t, ...a) { if (t === 'webgl2' && ++n > 1) throw new Error('test: the GPU went away'); return gc.call(this, t, ...a); }; })()""")
    open_editor(page, f'{base}/editor/')
    text = page.evaluate("() => document.querySelector('#startup')?.textContent ?? ''")
    diag = page.evaluate("() => document.querySelector('#startup textarea')?.value ?? ''")
    check('F a start that throws while building the workspace: stage and problem shown, no half-built workspace', 'building the workspace' in text and 'GPU went away' in diag and page.locator('.workspace').count() == 0, text[:200])
    stored = page.evaluate("""() => new Promise((res) => { const r = indexedDB.open('sandbox'); r.onsuccess = () => { const q = r.result.transaction('prefs').objectStore('prefs').get('prefs'); q.onsuccess = () => res(q.result?.prefs?.snapping ?? q.result?.snapping ?? 'missing'); q.onerror = () => res('error'); }; r.onerror = () => res('error'); })""")
    check('F ... and stored settings are untouched by the failed start', stored is False, str(stored))
    page.close()

    page = ctx.new_page()
    page.add_init_script("delete window.VideoDecoder; delete window.AudioDecoder;")
    open_editor(page, f'{base}/editor/')
    check('F without WebCodecs: the unsupported-browser explanation, no startup text left', page.locator('.unsupported').count() == 1 and page.locator('#startup').count() == 0)
    page.close()

    page = ctx.new_page()
    page.add_init_script("indexedDB.open = () => ({});")
    t0 = time.time()
    open_editor(page, f'{base}/editor/')
    page.wait_for_selector('.workspace', timeout=30000)
    took = time.time() - t0
    warn = page.evaluate("() => [...document.querySelectorAll('.notice')].map((n) => n.textContent).join(' | ')")
    check('F storage that never opens: the editor still starts, within seconds, and says so', took < 15 and 'storage' in warn.lower(), f'{took:.1f} s; {warn[:200]}')
    page.close()

    page = ctx.new_page()
    page.clock.install()
    page.route(src, lambda r: None)  # never answered
    # The module is deferred, so the page never reaches DOMContentLoaded: wait for the response only.
    page.goto(f'{base}/editor/', wait_until='commit')
    page.wait_for_selector('#startup', state='attached', timeout=5000)
    page.clock.fast_forward(21000)
    page.wait_for_selector('#startup[data-state="slow"]', timeout=5000)
    text = page.evaluate("() => document.querySelector('#startup').textContent")
    check('F a start that hangs: "Still starting…" with Retry and Help, still waiting', 'Still starting' in text and 'Retry' in text, text[:160])
    page.close()
    b.close()


def part_r(p, base):
    b, page, _ = harness.launch(p, 1280, 900)
    logs = watch(page)
    bad = []
    page.on('response', lambda r: bad.append(f'{r.status} {r.url}') if r.status >= 400 else None)
    pages = ['/help/'] + [f'/help/{c}/' for c in CHAPTERS] + ['/help/reference/']
    links = set()
    for path in pages:
        r = page.goto(f'{base}{path}')
        h1 = page.evaluate("() => document.querySelector('h1')?.textContent ?? ''")
        r2 = page.reload()
        h1b = page.evaluate("() => document.querySelector('h1')?.textContent ?? ''")
        check(f'R {path} opens directly and after a reload', r.status == 200 and r2.status == 200 and h1 and h1 == h1b, f'{r.status} {h1!r}')
        imgs = page.evaluate("() => [...document.images].filter((i) => !i.complete || !i.naturalWidth).map((i) => i.src)")
        if imgs:
            check(f'R {path} pictures load', False, str(imgs))
        for href in page.evaluate("() => [...document.querySelectorAll('a[href]')].map((a) => a.href)"):
            if href.startswith(base):
                links.add(href)
    broken = []
    for href in sorted(links):
        url, _, anchor = href.partition('#')
        status = page.request.get(url, max_redirects=0).status
        if status in (301, 302, 308):
            status = page.request.get(url).status
        if status != 200:
            broken.append(f'{status} {href}')
            continue
        if anchor and url.startswith(f'{base}/help/'):
            page.goto(url)
            if not page.evaluate("(a) => !!document.getElementById(a)", anchor):
                broken.append(f'no #{anchor} in {url}')
    check(f'R every link on the help pages resolves, anchors included ({len(links)} links)', not broken, ' | '.join(broken)[:600])
    page.goto(f'{base}/help/')
    page.locator('.help-index a').first.click()
    one = page.url
    page.locator('.help-toc a').nth(2).click()
    two = page.url
    page.go_back()
    back = page.url
    page.go_forward()
    check('R back and forward between help pages', back == one and page.url == two and one != two, f'{one} {two} {back}')
    for path, want in [('/editor', '/editor/'), ('/help', '/help/')]:
        page.goto(f'{base}{path}')
        check(f'R {path} goes to {want}', page.url == f'{base}{want}', page.url)
    for path in ['/nope/', '/help/nope/', '/editor/nope.html']:
        r = page.request.get(f'{base}{path}', headers={'Accept': 'text/html'})
        check(f'R {path} answers 404 with the site\'s page, not a 200 homepage', r.status == 404 and 'Page not found' in r.text(), str(r.status))
    bad = [x for x in bad if '/nope' not in x]
    check('R no failed requests on the help pages', not bad, ' | '.join(bad)[:400])
    check('R no errors on the help pages', not errors(logs), ' | '.join(errors(logs))[:400])
    b.close()


def part_u(p):
    out = os.path.join(harness.OUT, 'dist-preview')
    env = {**os.environ, 'SANDBOX_DEPLOY': 'preview'}
    subprocess.run(['npx', 'vite', 'build', '--outDir', out, '--emptyOutDir', '--logLevel', 'error'], cwd=ROOT, env=env, check=True, shell=os.name == 'nt')
    srv, base = site(out, {'version': '9.9.9', 'commit': 'f' * 40, 'deploy': 'preview'})
    b = p.chromium.launch(executable_path=harness.CHROME, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader'])

    def start(ctx=None):
        ctx = ctx or b.new_context(viewport={'width': 1400, 'height': 900})
        page = ctx.new_page()
        asked = []
        answers = []
        page.on('dialog', lambda d: (asked.append((d.type, d.message)), d.accept() if (answers.pop(0) if answers else False) else d.dismiss()))
        page.goto(f'{base}/editor/?welcome')
        page.wait_for_selector('.welcome-window', timeout=30000)
        page.locator('.welcome-window button', has_text='New Project').click()
        page.evaluate("() => { window.__here = true; }")
        return ctx, page, asked, answers

    def edit(page):
        page.evaluate("() => document.querySelector('.timeline-canvas').focus()")
        page.keyboard.press('t')
        page.wait_for_timeout(100)
        page.keyboard.press('Escape')

    def offer(page):
        page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
        page.wait_for_selector('.notice button:has-text("Reload")', timeout=5000)
        return page.evaluate("() => [...document.querySelectorAll('.notice')].map((n) => n.textContent).join(' | ')")

    def reloaded(page, ms=3000):
        try:
            page.wait_for_function('() => !window.__here', timeout=ms)
            return True
        except Exception:
            return False

    block = """() => { const put = IDBObjectStore.prototype.put; window.__puts = 0; window.__block = true;
      IDBObjectStore.prototype.put = function (...a) { if (this.name === 'autosave') { window.__puts++; if (window.__block) throw new DOMException('test: the storage is full', 'QuotaExceededError'); } return put.apply(this, a); }; }"""

    ctx, page, asked, answers = start()
    text = offer(page)
    check('U the notice names the newer version', 'SandBox 9.9.9 is available' in text, text[:160])
    page.locator('.notice button', has_text='Reload').first.click()
    check('U a clean project reloads at once, asking nothing', reloaded(page) and not asked, str(asked))
    ctx.close()

    ctx, page, asked, answers = start()
    page.evaluate(block)
    edit(page)
    page.wait_for_timeout(2000)  # the edit's own autosave is refused too (and reported)
    offer(page)
    answers.append(True)
    page.locator('.notice button', has_text='Reload').first.click()
    page.wait_for_timeout(1500)
    notice = page.evaluate("() => [...document.querySelectorAll('.notice.error')].map((n) => n.textContent).join(' | ')")
    check('U unsaved work, storage refusing the copy: asked, then no reload', not reloaded(page, 1500) and len(asked) == 1 and 'recovery copy' in asked[0][1], str(asked))
    check('U ... it says why and that the work is still here, offering Retry, Save, Reload Without Saving and Cancel', 'did not reload' in notice and 'still here' in notice and all(x in notice for x in ['Retry', 'Save Project', 'Reload Without Saving', 'Cancel']), notice[:300])
    check('U ... the project is untouched', page.evaluate("() => window.sandbox.app.dirty && window.sandbox.app.project.tracks.some((t) => t.events.length)"))
    expected = page.evaluate("() => window.sandbox.app.serialize()")
    page.evaluate("() => { window.__block = false; }")
    answers.append(True)
    page.locator('.notice.error button', has_text='Retry').click()
    check('U Retry with storage back: the copy is stored, then the page reloads', reloaded(page, 8000))
    page.wait_for_selector('.welcome-recovery-item', timeout=15000)
    page.locator('.welcome-recovery-item button', has_text='Restore').first.click()
    page.wait_for_function("() => window.sandbox.app.project.tracks.some((t) => t.events.length)", timeout=10000)
    restored = page.evaluate("() => window.sandbox.app.serialize()")
    a, e = json.loads(restored), json.loads(expected)
    # savedAt is when serialize() ran (the moment of each call), not part of the project.
    diff = [k for k in set(a) | set(e) if k != 'savedAt' and a.get(k) != e.get(k)]
    if diff:
        print('restored:', json.dumps({k: a.get(k) for k in diff})[:800], '\nexpected:', json.dumps({k: e.get(k) for k in diff})[:800])
    check('U ... and the recovery copy restores exactly the project that was on screen', not diff, f'differs in {diff}')
    check('U no "leave this page?" prompt after the person agreed', not any(t == 'beforeunload' for t, _ in asked), str(asked))
    ctx.close()

    ctx, page, asked, answers = start()
    edit(page)
    page.wait_for_timeout(2000)
    page.evaluate(block)
    page.evaluate("() => { window.__block = false; }")
    offer(page)
    answers.append(False)
    page.locator('.notice button', has_text='Reload').first.click()
    page.wait_for_timeout(800)
    check('U Cancel: no reload, nothing written, the notice stays for later', not reloaded(page, 800) and page.evaluate("() => window.__puts") == 0 and page.locator('.notice button', has_text='Reload').count() == 1)
    page.evaluate("() => { window.sandbox.app.exporting = true; }")
    answers.append(False)
    page.locator('.notice button', has_text='Reload').first.click()
    page.wait_for_timeout(500)
    check('U a render running: asked first; declining keeps the render and the page', not reloaded(page, 800) and 'render is running' in asked[-1][1], str(asked[-1:]))
    page.evaluate("() => { window.sandbox.app.exporting = false; }")
    # Edits made while the copy is being written: written again before reloading.
    page.evaluate("""() => { const app = window.sandbox.app; const own = app.autosave.bind(app);
      app.autosave = async () => { const r = own(); window.__writing = true; await new Promise((x) => setTimeout(x, 1200)); window.__writing = false; return r; }; }""")
    answers.append(True)
    page.locator('.notice button', has_text='Reload').first.click()
    page.wait_for_function('() => window.__writing === true', timeout=5000)
    page.evaluate("() => { const app = window.sandbox.app; window.__late = app.project.tracks.reduce((n, t) => n + t.events.length, 0) + 1; }")
    edit(page)
    late = page.evaluate("() => window.__late")
    check('U ... edits during the write: the page reloads after the second write', reloaded(page, 10000))
    page.wait_for_selector('.welcome-recovery-item', timeout=15000)
    page.locator('.welcome-recovery-item button', has_text='Restore').first.click()
    page.wait_for_function("() => window.sandbox.app.project.tracks.some((t) => t.events.length)", timeout=10000)
    n = page.evaluate("() => window.sandbox.app.project.tracks.reduce((n, t) => n + t.events.length, 0)")
    check('U ... and the restored copy has the edit made during the write', n == late, f'{n} events, expected {late}')
    ctx.close()

    ctx, page, asked, answers = start()
    page.evaluate(block)
    edit(page)
    offer(page)
    answers.append(True)
    page.locator('.notice button', has_text='Reload').first.click()
    page.wait_for_selector('.notice.error button:has-text("Reload Without Saving")', timeout=5000)
    answers.append(False)
    page.locator('.notice.error button', has_text='Reload Without Saving').click()
    check('U Reload Without Saving asks separately; declining keeps everything', not reloaded(page, 800) and 'cannot be recovered' in asked[-1][1])
    answers.append(True)
    page.locator('.notice.error button', has_text='Reload Without Saving').click()
    check('U ... confirming it reloads', reloaded(page, 5000))
    ctx.close()
    b.close()
    srv.shutdown()


def main():
    srv = None
    base = BASE
    if not base:
        dist = os.path.join(ROOT, 'dist')
        if not os.path.exists(os.path.join(dist, 'editor', 'index.html')):
            sys.exit('Build first (npm run build), or give --base=<running server>.')
        srv, base = site(dist)
    print(f'Checking {base}', flush=True)
    with sync_playwright() as p:
        for name, part in [('S', lambda: part_s(p, base)), ('F', lambda: part_f(p, base)), ('R', lambda: part_r(p, base)), ('U', lambda: part_u(p))]:
            if ONLY and name not in ONLY:
                continue
            try:
                part()
            except Exception as e:
                check(f'{name} ran to the end', False, f'{type(e).__name__}: {e}'[:400])
    if srv:
        srv.shutdown()
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed', flush=True)
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
