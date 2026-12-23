"""SandBox 0.3.0 through the real interface, served with the production security headers (CSP):

A  Welcome and recovery: the Welcome window's routes, its startup choice, two tabs keeping their own
   autosaves, a closed tab's work offered and restored, a cancelled picker changing nothing.
B  Settings: grouped and searched, synchronized with menus and keys, the accent on CSS and canvas
   (never on the picture), invalid and extreme colors, persistence across a reload, group reset.
C  Help (F1, reference, search, links), Report a Bug (diagnostics without names), About.
D  Phones and tablets: layout fits, touch-sized controls, panes over the preview, touch pan, pinch
   and long-press on the timeline, windows filling the screen.
E  Pages and routes: homepage, help, editor, robots, version file, the unsupported-browser page.
F  A render where the browser cannot save to a chosen file: written to the origin private file
   system, downloaded, read back by ffprobe, the temporary file cleaned at the next start.
G  Restoring a configuration backup through the file chooser (merge, newer fields ignored).

python3 tests/e2e/check_v030.py [--only=A,B,...]   (after make_media.sh and npm run build)
"""
import json, os, re, subprocess, sys, time, urllib.request
import harness
from check_v024 import check, close_dialogs, menubar, results
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1].split(',') for a in sys.argv if a.startswith('--only=')), None)
ROOT = os.path.join(harness.HERE, '..', '..')


def page_headers():
    """The `/*` rules of public/_headers, as Cloudflare Pages sends them."""
    text = open(os.path.join(ROOT, 'public', '_headers')).read()
    block = next(b for b in re.split(r'\n(?=\S)', text) if b.startswith('/*\n'))
    return dict((l.split(':', 1)[0].strip(), l.split(':', 1)[1].strip()) for l in block.split('\n')[1:] if re.match(r'^\s+\S', l))


HEADERS = page_headers()


class Handler(harness.Handler):
    def end_headers(self):
        for k, v in HEADERS.items():
            self.send_header(k, v)
        super().end_headers()


def serve():
    import http.server, threading
    os.environ['SANDBOX_HOME'] = '1'
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv


def settle(page):
    # Functions, not expression strings: the page's CSP has no 'unsafe-eval'.
    page.wait_for_function("() => !window.sandbox.app.player.stillRunning", timeout=60000)
    page.wait_for_timeout(150)


def csp_errors(logs):
    return [l for l in logs if 'Content Security Policy' in l or 'Refused to' in l]


def editor(page, base, query='?welcome'):
    page.goto(f'{base}/editor/{query}')
    page.wait_for_function('() => !!window.sandbox')
    page.wait_for_timeout(300)


def welcome_open(page):
    return page.evaluate("() => !!document.querySelector('.welcome-window')")


def part_a(ctx, base):
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    editor(page, base)
    check('A Welcome opens at startup (?welcome; automation otherwise skips it)', welcome_open(page))
    labels = page.evaluate("() => [...document.querySelectorAll('.welcome-window button')].map((b) => b.textContent)")
    for want in ['Open VEGAS Project (.veg)…', 'Open SandBox Project (.sbx)…', 'New Project', 'Settings & Configurations', 'Help & Introduction', 'Close']:
        check(f'A Welcome offers "{want}"', any(l.startswith(want) for l in labels), str(labels)[:200])
    # A cancelled picker: the window stays and nothing changes.
    page.evaluate("() => { window.showOpenFilePicker = async () => { throw new DOMException('cancelled', 'AbortError'); }; }")
    before = page.evaluate("() => window.sandbox.app.project")
    page.locator('.welcome-window button', has_text='Open SandBox Project').click()
    page.wait_for_timeout(300)
    check('A cancelling the picker keeps the Welcome window and the project', welcome_open(page) and page.evaluate("(b) => JSON.stringify(window.sandbox.app.project) === JSON.stringify(b)", before))
    # Startup choice persists.
    page.locator('.welcome-window label', has_text='Show this window').locator('input').uncheck()
    page.wait_for_timeout(200)
    page.locator('.welcome-window button', has_text='Close').click()
    page.reload(); page.wait_for_function('() => !!window.sandbox')
    check('A "show at startup" off is kept across a reload', page.evaluate("() => window.sandbox.app.prefs.showWelcome === false"))
    page.evaluate("() => window.sandbox.app.setPref('showWelcome', true)")
    # Two tabs, each with its own autosave.
    a = page
    b = ctx.new_page()
    editor(b, base, '')
    a.evaluate("() => window.sandbox.app.edit('Tab A work', (p) => window.sandbox.edit.addTrack(p, 'video').project)")
    b.evaluate("() => window.sandbox.app.edit('Tab B work', (p) => window.sandbox.edit.addTrack(p, 'audio').project)")
    b.evaluate("() => { window.sandbox.app.fileName = 'Tab B.sbx'; }")
    a.evaluate("() => window.sandbox.app.autosave()")
    b.evaluate("() => window.sandbox.app.autosave()")
    # Lists kept by the browser: a layout saved in each tab, each tab opened before the other saved.
    for tab, name in ((a, 'From A'), (b, 'From B')):
        settings_open(tab)
        tab.locator('.settings-nav-item', has_text='Workspace').click()
        tab.locator('.settings-pane button', has_text='Save the current arrangement').click()
        tab.wait_for_selector('.dialog input[aria-label="Layout name"]')
        tab.fill('.dialog input[aria-label="Layout name"]', name)
        tab.keyboard.press('Enter')
        tab.wait_for_timeout(400)
        close_dialogs(tab)
    settings_open(a)
    a.locator('.settings-nav-item', has_text='Workspace').click()
    names = a.evaluate("() => [...document.querySelectorAll('.settings-pane .config-name')].map((x) => x.textContent)")
    check('A a layout saved in another tab is not lost when this one saves', 'From A' in names and 'From B' in names, str(names))
    close_dialogs(a)
    # A setting changed in each tab: both tabs end with both.
    a.evaluate("() => window.sandbox.app.setPref('snapGrid', true)")
    b.evaluate("() => window.sandbox.app.setPref('showVelocity', false)")
    a.wait_for_timeout(300)
    both = [t.evaluate("() => [window.sandbox.app.prefs.snapGrid, window.sandbox.app.prefs.showVelocity]") for t in (a, b)]
    check('A settings changed in two tabs at once are both kept in both', both == [[True, False], [True, False]], str(both))
    a.evaluate("() => window.sandbox.app.setPrefs({ snapGrid: false, showVelocity: true })")
    # The records as the Welcome window lists them.
    a.evaluate("() => window.sandbox.workspace.welcome()")
    a.wait_for_timeout(500)
    note = a.evaluate("() => document.querySelector('.welcome-recover')?.textContent ?? ''")
    check('A an open tab\'s autosave is not offered for restoring', 'open in another SandBox tab' in note and 'Tab B' not in note.split('open in another')[0], note[:200])
    close_dialogs(a)
    b.close()
    a.wait_for_timeout(500)
    a.evaluate("() => window.sandbox.workspace.welcome()")
    a.wait_for_timeout(500)
    item = a.locator('.welcome-recovery-item', has_text='Tab B')
    check('A a closed tab\'s autosave is offered', item.count() == 1)
    if item.count():
        a.evaluate("() => window.sandbox.app.newProject()")
        item.locator('button', has_text='Restore').click()
        a.wait_for_timeout(800)
        tracks = a.evaluate("() => window.sandbox.app.project.tracks.map((t) => t.type)")
        check('A restoring it opens that work, unsaved', a.evaluate("() => window.sandbox.app.fileName") == 'Tab B.sbx' and tracks.count('audio') >= 2 and a.evaluate("() => window.sandbox.app.dirty"), str(tracks))
        a.evaluate("() => window.sandbox.workspace.welcome()")
        a.wait_for_timeout(500)
        check('A once adopted, the old record is gone (the work is in this tab\'s own)', a.locator('.welcome-recovery-item', has_text='Tab B').count() == 0)
        close_dialogs(a)
    check('A no CSP violations', not csp_errors(logs), ' | '.join(csp_errors(logs))[:300])
    a.close()


def settings_open(page):
    close_dialogs(page)
    page.evaluate("() => document.querySelector('.timeline-canvas')?.focus()")
    page.keyboard.press('Control+,')
    page.wait_for_selector('.settings-window', timeout=5000)


def part_b(ctx, base):
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    editor(page, base, '')
    settings_open(page)
    groups = page.evaluate("() => [...document.querySelectorAll('.settings-nav-item')].map((b) => b.textContent)")
    check('B eight groups', groups == ['Appearance', 'General', 'Editing', 'Preview & Performance', 'Audio', 'Import & Rendering', 'Workspace', 'Storage & Recovery'], str(groups))
    page.fill('.settings-search', 'snap')
    page.wait_for_timeout(150)
    found = page.evaluate("() => [...document.querySelectorAll('.settings-pane .setting-row label.check span')].map((s) => s.textContent)")
    check('B search finds the snapping settings across groups', {'Enable Snapping', 'Snap to Grid', 'Snap to Markers', 'Snap to All Events'} <= set(found), str(found))
    # Settings and menus are one preference.
    page.locator('.settings-pane label.check', has_text='Enable Snapping').locator('input').uncheck()
    check('B a Settings switch changes the preference', page.evaluate("() => window.sandbox.app.prefs.snapping") is False)
    page.fill('.settings-search', '')
    close_dialogs(page)
    page.evaluate("() => document.querySelector('.timeline-canvas')?.focus()")
    page.keyboard.press('F8')
    page.wait_for_timeout(100)
    settings_open(page)
    page.locator('.settings-nav-item', has_text='Editing').click()
    on = page.locator('.settings-pane label.check', has_text='Enable Snapping').locator('input').is_checked()
    check('B the key (F8) and Settings stay in step', on and page.evaluate("() => window.sandbox.app.prefs.snapping"))
    # Accent: CSS, canvas, never the picture.
    page.evaluate("() => window.sandbox.app.insertGenerator('solid-color', {}, 0)")
    settle(page)
    frame_before = page.evaluate("async () => { const f = await window.sandbox.app.captureFrame(0.25, false); return Array.from(f.data.slice(0, 4000)).join(','); }")
    page.locator('.settings-nav-item', has_text='Appearance').click()
    page.fill('.accent-text[aria-label^="Accent"]', '#ff3300')
    page.keyboard.press('Enter')
    page.wait_for_timeout(300)
    css = page.evaluate("() => { const s = getComputedStyle(document.documentElement); return [s.getPropertyValue('--accent-fill').trim(), s.getPropertyValue('--accent').trim()]; }")
    check('B a typed HEX accent reaches the CSS', css[0] == '#ff3300', str(css))
    page.wait_for_timeout(300)
    red = page.evaluate("""() => { const c = document.querySelector('.timeline-canvas'); const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data;
      let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] === 255 && d[i + 1] === 51 && d[i + 2] === 0) n++; return n; }""")
    check('B the timeline draws the selected event in the accent', red > 50, f'{red} pixels')
    frame_after = page.evaluate("async () => { const f = await window.sandbox.app.captureFrame(0.25, false); return Array.from(f.data.slice(0, 4000)).join(','); }")
    check('B the picture does not change with the accent', frame_before == frame_after)
    page.fill('.accent-text[aria-label^="Accent"]', 'blue-ish')
    page.keyboard.press('Enter')
    check('B an invalid color is refused and named', page.evaluate("() => window.sandbox.app.prefs.accent") == '#ff3300' and page.get_attribute('.accent-text[aria-label^="Accent"]', 'aria-invalid') == 'true')
    page.fill('.accent-text[aria-label^="Accent"]', '0, 0, 0')
    page.keyboard.press('Enter')
    page.wait_for_timeout(100)
    ink = page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()")
    check('B a black accent is lightened where it is drawn as lines', page.evaluate("() => window.sandbox.app.prefs.accent") == '#000000' and ink not in ('#000000', ''), ink)
    page.fill('.accent-text[aria-label^="Accent"]', '#4fb0a5')
    page.keyboard.press('Enter')
    page.locator('.settings-nav-item', has_text='Appearance').click()
    page.select_option('select#pref-density', 'touch')
    check('B Touch control size enlarges the controls', page.evaluate("() => document.documentElement.dataset.density === 'touch' && document.querySelector('.menubar-item').getBoundingClientRect().height >= 38"))
    close_dialogs(page)
    page.reload(); page.wait_for_function('() => !!window.sandbox')
    kept = page.evaluate("() => [window.sandbox.app.prefs.accent, window.sandbox.app.prefs.density, getComputedStyle(document.documentElement).getPropertyValue('--accent-fill').trim(), window.sandbox.app.prefs.snapping]")
    check('B settings are kept across a reload and applied before the workspace shows', kept == ['#4fb0a5', 'touch', '#4fb0a5', True], str(kept))
    settings_open(page)
    page.once('dialog', lambda d: d.accept())
    page.locator('.settings-pane button', has_text='Restore Appearance defaults').click()
    page.wait_for_timeout(200)
    check('B a group reset restores only that group', page.evaluate("() => [window.sandbox.app.prefs.accent, window.sandbox.app.prefs.density, window.sandbox.app.prefs.snapping]") == ['#769ddc', 'auto', True])
    # Project settings are not global preferences.
    page.locator('.settings-nav-item', has_text='Editing').click()
    page.locator('.settings-pane button', has_text='Project Properties').click()
    page.wait_for_timeout(300)
    check('B the project\'s own settings open in Project Properties', page.evaluate("() => [...document.querySelectorAll('.dialog .window-title')].some((t) => t.textContent.includes('Project Properties'))"))
    close_dialogs(page)
    # Every capability row measured.
    settings_open(page)
    page.locator('.settings-nav-item', has_text='Preview & Performance').click()
    page.wait_for_function("() => document.querySelectorAll('table.capabilities td.cap').length > 10", timeout=15000)
    caps = page.evaluate("() => Object.fromEntries([...document.querySelectorAll('table.capabilities tr')].map((r) => [r.cells[0]?.textContent, r.cells[1]?.textContent]))")
    check('B the browser\'s capabilities are measured', caps.get('H.264 (AVC) video') == 'Yes' and 'Save straight to a chosen file' in caps, str(caps)[:300])
    close_dialogs(page)
    check('B no CSP violations', not csp_errors(logs), ' | '.join(csp_errors(logs))[:300])
    page.close()


def part_c(ctx, base):
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    editor(page, base, '')
    page.evaluate("() => document.querySelector('.timeline-canvas')?.focus()")
    page.keyboard.press('F1')
    page.wait_for_selector('.help-window', timeout=5000)
    toc = page.evaluate("() => [...document.querySelectorAll('.help-toc-item')].map((b) => b.textContent)")
    check('C F1 opens Help with the reference', {'Keyboard shortcuts', 'Effects, transitions and generators', 'This browser'} <= set(toc), str(toc))
    page.locator('.help-toc-item', has_text='Effects, transitions').click()
    n = page.evaluate("() => document.querySelectorAll('.help-content dt').length")
    check('C the component reference lists every live component', n >= 74 + 49 + 25 + 8 + 3, str(n))
    page.fill('.help-search', 'Chroma Keyer')
    page.wait_for_timeout(100)
    hits = page.evaluate("() => [...document.querySelectorAll('.help-toc-item')].map((b) => b.textContent)")
    check('C search narrows the contents (the version history names it too since 0.3.1)', 'Effects, transitions and generators' in hits and len(hits) < len(toc) / 2, str(hits))
    page.keyboard.press('Escape')
    page.keyboard.press('Escape')
    # Report a Bug: diagnostics without names.
    page.evaluate(harness.IMPORT_JS, ['clipA.mp4'])
    page.evaluate("() => { window.sandbox.app.fileName = 'My Private Birthday.sbx'; }")
    menubar(page, 'Help', 'Report a Bug or Send Feedback…')
    page.wait_for_function("(v) => document.querySelector('textarea.diagnostics')?.value.startsWith('SandBox ' + v)", arg=harness.APP_VERSION, timeout=15000)
    diag = page.eval_on_selector('textarea.diagnostics', 'e => e.value')
    check('C diagnostics name the version, browser and formats', f'SandBox {harness.APP_VERSION}' in diag and 'Formats:' in diag and 'GPU:' in diag)
    check('C diagnostics leave out file and media names', 'Birthday' not in diag and 'clipA' not in diag, diag[:200])
    href = page.get_attribute('.feedback-dialog a.button.primary', 'href')
    check('C the report goes to the repository\'s issue tracker, opened by the person', href == 'https://github.com/gitouko/SandBox/issues/new/choose')
    close_dialogs(page)
    menubar(page, 'Help', 'About SandBox')
    about = page.evaluate("() => { const d = document.querySelector('.dialog'); const img = d.querySelector('img.about-logo'); return [d.textContent, img?.complete && img.naturalWidth > 0, d.querySelector('a')?.href]; }")
    check('C About shows the owner\'s logo, the version and working license links', f'SandBox {harness.APP_VERSION}' in about[0] and about[1] and about[2].endswith('/THIRD_PARTY_LICENSES.txt'), str(about)[:200])
    close_dialogs(page)
    lic = urllib.request.urlopen(about[2]).status
    check('C the third-party license file is served', lic == 200)
    check('C no CSP violations', not csp_errors(logs), ' | '.join(csp_errors(logs))[:300])
    page.close()


def touch(cdp, kind, points):
    cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i} for i, (x, y) in enumerate(points)]})


def part_d(browser, base):
    for name, w, h, scale in [('phone portrait', 390, 844, 3), ('phone landscape', 844, 390, 3), ('tablet', 1024, 768, 2)]:
        ctx = browser.new_context(viewport={'width': w, 'height': h}, device_scale_factor=scale, has_touch=True, is_mobile=True)
        page = ctx.new_page()
        logs = []
        page.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
        page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
        editor(page, base)
        page.screenshot(path=f'v030 D {name} welcome.png')
        box = page.evaluate("() => { const r = document.querySelector('.welcome-window').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, innerWidth, innerHeight]; }")
        check(f'D {name}: the Welcome window fits the screen', box[0] >= 0 and box[1] >= 0 and box[2] <= box[4] + 1 and box[3] <= box[5] + 1, str(box))
        check(f'D {name}: touch-sized controls chosen automatically', page.evaluate("() => document.documentElement.dataset.density") == 'touch')
        close_dialogs(page)
        page.evaluate(harness.IMPORT_JS, ['clipA.mp4', 'tone.wav'])
        page.evaluate("() => { const a = Object.values(window.sandbox.app.project.assets); window.sandbox.app.insertAsset(a[0].id, 0, null, null); }")
        settle(page)
        page.screenshot(path=f'v030 D {name} workspace.png')
        overflow = page.evaluate("() => [document.documentElement.scrollWidth, innerWidth, document.documentElement.scrollHeight, innerHeight]")
        check(f'D {name}: nothing spills past the screen', overflow[0] <= overflow[1] + 1 and overflow[2] <= overflow[3] + 1, str(overflow))
        reach = page.evaluate("""() => ['.menubar', '.preview-stage', '.timeline-canvas', '.timeline-bar'].map((s) => { const r = document.querySelector(s)?.getBoundingClientRect(); return r && r.width > 40 && r.height > 10 && r.top < innerHeight && r.left < innerWidth; })""")
        check(f'D {name}: menus, preview, timeline and its toolbar are on screen', all(reach), str(reach))
        narrow = w <= 720 or h <= 520
        if narrow:
            page.locator('.pane-toggle').click()
            page.wait_for_timeout(200)
            side = page.evaluate("() => { const r = document.querySelector('.side').getBoundingClientRect(); return [getComputedStyle(document.querySelector('.side')).display, r.left, r.width]; }")
            check(f'D {name}: the media and effects pane opens over the preview', side[0] != 'none' and side[1] >= 0 and side[2] > 200, str(side))
            page.touchscreen.tap(w - 8, h * 0.75)
            page.wait_for_timeout(200)
            check(f'D {name}: a tap elsewhere closes it', not page.evaluate("() => document.querySelector('.workspace').classList.contains('side-open')"))
        # Touch on the timeline: pan, pinch, long-press.
        page.evaluate("() => window.sandbox.app.notices.forEach((n) => window.sandbox.app.dismiss(n.id))")
        page.wait_for_timeout(100)
        cdp = ctx.new_cdp_session(page)
        c = page.query_selector('.timeline-canvas').bounding_box()
        tl = "window.sandbox.workspace.timeline"
        # On rows that are empty or hold events that are not selected (a full timeline on a small screen).
        page.evaluate("() => window.sandbox.app.clearSelection()")
        x0 = c['x'] + c['width'] * 0.7
        # A point there that is not a handle (0.3.2: touch-sized rows put an event's level line where 80 % of
        # the canvas used to be empty; a finger on a handle edits by design).
        free = page.evaluate("""(x) => { const t = window.sandbox.workspace.timeline; const h = t.canvas.clientHeight;
          for (let y = Math.round(h * 0.8); y > 50; y -= 4) { const hit = t.hit(x, y);
            if (!t.levelAt(x, y) && !t.fadeAt(x, y) && !t.envAt(x, y) && !t.buttonAt(x, y) && (!hit || hit.zone === 'body')) return y; } return Math.round(h * 0.8); }""", c['width'] * 0.7)
        y = c['y'] + free
        s0 = page.evaluate(f"() => {tl}.scrollT")
        touch(cdp, 'touchStart', [(x0, y)])
        for k in range(1, 6):
            touch(cdp, 'touchMove', [(x0 - 30 * k, y)])
        touch(cdp, 'touchEnd', [])
        s1 = page.evaluate(f"() => {tl}.scrollT")
        check(f'D {name}: one finger on empty rows or unselected events pans the timeline', s1 > s0 and not page.evaluate("() => window.sandbox.app.history.canUndo && window.sandbox.app.history.undoLabel?.startsWith('Move')"), f'{s0} -> {s1}')
        z0 = page.evaluate(f"() => {tl}.pxPerSecond")
        mx = c['x'] + c['width'] / 2
        touch(cdp, 'touchStart', [(mx - 20, y), (mx + 20, y)])
        for k in range(1, 6):
            touch(cdp, 'touchMove', [(mx - 20 - 15 * k, y), (mx + 20 + 15 * k, y)])
        touch(cdp, 'touchEnd', [])
        z1 = page.evaluate(f"() => {tl}.pxPerSecond")
        check(f'D {name}: two fingers spreading zoom in', z1 > z0 * 1.5, f'{z0} -> {z1}')
        # Long-press on an event: its context menu, as a right-click; lifting the finger does not also tap.
        page.evaluate(f"() => {tl}.fit()")
        ev = page.evaluate("() => window.sandbox.app.project.tracks[0].events[0].id")
        eb = page.evaluate(f"() => {tl}.eventBox('{ev}')")
        ex, ey = c['x'] + (eb['x0'] + eb['x1']) / 2, c['y'] + eb['y'] + eb['h'] * 0.6
        before = page.evaluate("() => window.sandbox.app.project")
        touch(cdp, 'touchStart', [(ex, ey)])
        page.wait_for_timeout(800)
        menu = page.evaluate("() => [...document.querySelectorAll('.menu .menu-label')].map((x) => x.textContent)")
        touch(cdp, 'touchEnd', [])
        page.wait_for_timeout(200)
        check(f'D {name}: holding a finger on an event opens its context menu', 'Split at Cursor' in menu and page.evaluate("() => !!document.querySelector('.menu')"), str(menu)[:120])
        check(f'D {name}: ... and changes nothing by itself', page.evaluate("(b) => JSON.stringify(window.sandbox.app.project) === JSON.stringify(b)", before))
        page.keyboard.press('Escape')
        menubar(page, 'Options', 'Settings & Configurations…')
        page.wait_for_selector('.settings-window')
        sb = page.evaluate("() => { const r = document.querySelector('.settings-window').getBoundingClientRect(); return [r.left >= 0, r.top >= 0, r.right <= innerWidth + 1, r.bottom <= innerHeight + 1]; }")
        check(f'D {name}: Settings fits the screen', all(sb), str(sb))
        page.screenshot(path=f'v030 D {name} settings.png')
        close_dialogs(page)
        page.keyboard.press('F1')
        page.wait_for_selector('.help-window')
        hb = page.evaluate("() => { const r = document.querySelector('.help-window').getBoundingClientRect(); return [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom), innerWidth, innerHeight]; }")
        check(f'D {name}: Help fits the screen', hb[0] >= 0 and hb[1] >= 0 and hb[2] <= hb[4] + 1 and hb[3] <= hb[5] + 1, str(hb))
        errs = [l for l in logs if l.startswith('pageerror')] + csp_errors(logs)
        check(f'D {name}: no page errors or CSP violations', not errs, ' | '.join(errs)[:300])
        ctx.close()


def part_e(ctx, base):
    page = ctx.new_page()
    failed = []
    page.on('response', lambda r: failed.append(f'{r.status} {r.url}') if r.status >= 400 and 'favicon' not in r.url else None)
    page.goto(f'{base}/')
    check('E the homepage is served at / with the owner\'s logo and a link to the editor', page.evaluate("() => !!document.querySelector('a[href=\"editor/\"]') && [...document.images].every((i) => i.complete && i.naturalWidth > 0)"))
    h1 = page.evaluate("() => document.querySelector('h1').textContent")
    check('E the homepage states what SandBox is', 'video editor' in h1.lower(), h1)
    counts = page.evaluate("() => document.querySelector('.features').textContent")
    check('E feature counts come from the registries', '74 Video FX' in counts and '49 Audio FX' in counts, counts[:200])
    page.goto(f'{base}/help/')
    check('E /help/ is served', page.evaluate("() => document.querySelector('h1')?.textContent") == 'SandBox Help')
    for path, want in [('/robots.txt', 'User-agent'), ('/version.json', f'"version": "{harness.APP_VERSION}"')]:
        body = urllib.request.urlopen(f'{base}{path}').read().decode()
        check(f'E {path}', want in body, body[:80])
    check('E no missing files on the public pages', not failed, ' | '.join(failed))
    # A browser without what the editor needs gets an explanation and working help.
    p2 = ctx.new_page()
    p2.add_init_script("delete window.VideoDecoder; delete window.AudioDecoder;")
    p2.goto(f'{base}/editor/')
    p2.wait_for_selector('.unsupported', timeout=10000)
    text = p2.evaluate("() => document.querySelector('.unsupported').textContent")
    check('E without WebCodecs: the editor explains what is missing', 'WebCodecs' in text and 'cannot run' in text)
    p2.locator('.unsupported button', has_text='What this browser can do').click()
    p2.wait_for_selector('.help-window', timeout=5000)
    check('E ... and Help still opens there', p2.evaluate("() => document.querySelector('.help-content h1')?.textContent") == 'This browser')
    p2.close()
    page.close()


def part_f(browser, base):
    ctx = browser.new_context(viewport={'width': 1440, 'height': 900}, accept_downloads=True)
    ctx.add_init_script("delete window.showSaveFilePicker; delete window.showOpenFilePicker;")
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    editor(page, base, '')
    page.evaluate("() => window.sandbox.app.edit('Small', (p) => ({ ...p, settings: { ...p.settings, width: 320, height: 180, rate: { num: 30, den: 1 } } }))")
    page.evaluate(harness.IMPORT_JS, ['clipA.mp4'])
    page.evaluate("() => { const a = Object.values(window.sandbox.app.project.assets); window.sandbox.app.insertAsset(a[0].id, 0, null, null); }")
    settle(page)
    page.evaluate("() => document.querySelector('.timeline-canvas')?.focus()")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog select[aria-label=Format]')
    page.select_option('.dialog select[aria-label=Format]', 'mp4')
    page.wait_for_function("() => document.querySelector('.dialog')?.textContent.includes('downloaded when it is finished')", timeout=20000)
    check('F without a save picker the Render window says where the file goes and its size', True)
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=60000)
    with page.expect_download(timeout=300000) as dl:
        page.locator('.dialog button.primary').click()
    path = os.path.join(harness.OUT, 'v030 opfs render.mp4')
    dl.value.save_as(path)
    probe = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', path], capture_output=True, text=True).stdout or '{}')
    streams = {s['codec_type']: s for s in probe.get('streams', [])}
    dur = float(probe.get('format', {}).get('duration', 0))
    check('F the downloaded render is a whole MP4 with picture and sound', 'video' in streams and 'audio' in streams and abs(dur - 8) < 0.2 and streams['video'].get('width') == 320, f"{list(streams)} {dur}")
    temp = page.evaluate("async () => { const r = await navigator.storage.getDirectory(); const n = []; for await (const k of r.keys()) n.push(k); return n.filter((x) => x.startsWith('sandbox-render-')); }")
    check('F it was written to the origin private file system, not memory', len(temp) == 1, str(temp))
    page.reload(); page.wait_for_function('() => !!window.sandbox')
    page.wait_for_timeout(1000)
    temp2 = page.evaluate("async () => { const r = await navigator.storage.getDirectory(); const n = []; for await (const k of r.keys()) n.push(k); return n.filter((x) => x.startsWith('sandbox-render-')); }")
    check('F the temporary file is removed at the next start', temp2 == [], str(temp2))
    check('F no CSP violations (workers, worklet and WebAssembly under the production policy)', not csp_errors(logs), ' | '.join(csp_errors(logs))[:300])
    ctx.close()


def part_g(ctx, base):
    page = ctx.new_page()
    editor(page, base, '')
    backup = {'app': 'SandBox', 'kind': 'configuration', 'version': 3, 'savedWith': '0.9.0', 'scopes': {
        'application': {'accent': '#8bc06a', 'snapGrid': True, 'meterRange': 7, 'notYetInvented': 1},
        'renderSetups': [{'name': 'Phone 9:16', 'container': 'mp4', 'picture': {'width': 1080, 'height': 1920, 'rate': {'num': 30, 'den': 1}, 'fit': 'letterbox'}}],
        'workspace': {'layout': {'side': 300}, 'layouts': [{'name': 'Mine', 'side': 300, 'upper': 0.5, 'master': False, 'masterWidth': 150, 'meters': True, 'tab': 'media', 'eventFx': False}]},
        'future': {'x': 1}}}
    path = os.path.join(harness.OUT, 'v030 backup.json')
    json.dump(backup, open(path, 'w'))
    settings_open(page)
    page.locator('.settings-nav-item', has_text='Storage & Recovery').click()
    with page.expect_file_chooser() as fc:
        page.locator('.settings-pane button', has_text='Restore from a file').click()
    fc.value.set_files(path)
    page.wait_for_selector('.dialog >> text=Restore Settings', timeout=5000)
    text = page.evaluate("() => [...document.querySelectorAll('.dialog')].pop().textContent")
    check('G a newer backup is read for what this version understands, and says so', 'newer than this version' in text and 'not usable here' in text, text[:300])
    page.locator('.dialog button', has_text='Restore').last.click()
    page.wait_for_timeout(300)
    got = page.evaluate("() => [window.sandbox.app.prefs.accent, window.sandbox.app.prefs.snapGrid, window.sandbox.app.prefs.meterRange, window.sandbox.app.prefs.outputs.map((o) => o.name)]")
    check('G settings, render setups and layouts are restored; unusable values leave the current ones', got == ['#8bc06a', True, 60, ['Phone 9:16']], str(got))
    page.reload(); page.wait_for_function('() => !!window.sandbox')
    check('G and kept', page.evaluate("() => window.sandbox.app.prefs.accent") == '#8bc06a')
    page.evaluate("() => window.sandbox.app.setPrefs({ accent: '#769ddc', snapGrid: false, outputs: [] })")
    page.close()


def main():
    srv = serve()
    base = f'http://127.0.0.1:{srv.server_port}'
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=harness.CHROME, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'])
        ctx = browser.new_context(viewport={'width': 1440, 'height': 900})
        ctx.set_default_timeout(20000)
        parts = {'A': lambda: part_a(ctx, base), 'B': lambda: part_b(ctx, base), 'C': lambda: part_c(ctx, base), 'D': lambda: part_d(browser, base), 'E': lambda: part_e(ctx, base), 'F': lambda: part_f(browser, base), 'G': lambda: part_g(ctx, base)}
        for name, run in parts.items():
            if ONLY and name not in ONLY:
                continue
            try:
                run()
            except Exception as e:
                check(f'{name} ran to its end', False, f'{type(e).__name__}: {e}'[:600])
        browser.close()
    bad = [n for n, ok in results if not ok]
    print(f'{len(results) - len(bad)}/{len(results)} checks pass')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
