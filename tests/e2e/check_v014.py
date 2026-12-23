"""Prototype 0.1.4 acceptance through the real interface (software WebGL in Chrome).

Part A, legacy parity with 0.1.3, using the owner's private 0.1.3 fixture (tests/e2e/media/
test 0.1.3.sbx with fredcrazy.mp4; never committed): it opens with 5 tracks, 52 events (24 audio,
18 of them pitched), 1920×1080 at 60 fps, 304 frames (5.066667 s); every one of the 304 paused
preview frames at full quality has the same RGB in the 0.1.3 build and in this build; the full
render and the 1.400–2.100 s region (42 frames) match the 0.1.3 build's renders and the owner's
0.1.3 baseline renders; opening the older file and saving does not overwrite it unasked.

Part B, the 0.1.4 features: generator states beyond the texture cache (the 0.1.3 blackout);
the Pitch field width; Live Preview proposals (Event Properties, the compositing menu, Paste
Repeat) that never reach saves, autosave or undo; compositing modes against their definitions;
parent/child groups and parent composite modes; Track FX and Video Output FX; Audio Track FX
(gain, pan) and independent audio fades in renders; selection (anchored Shift-click, Ctrl+Shift,
marquee, Ctrl+A, Esc); Project Properties tabs, ruler formats, musical grid; the F8 family;
markers (M during playback, rename, drag, snapping, navigation, saving); the metronome (heard,
never rendered); timeline scrollbars and zoom; External Video Preview; Copy and Save Snapshot;
Recent Projects; Rename Project; format 4 save and reopen; no console errors.

Usage: check_v014.py [path to the 0.1.3 build, default /tmp/baseline/dist013]
The 0.1.3 build is made from revision 45d5025 with `npm ci && npx vite build`."""
import base64, functools, http.server, json, os, subprocess, sys, threading, time, urllib.parse
import numpy as np
from playwright.sync_api import sync_playwright
import harness
from harness import launch, MEDIA, OUT, IMPORT_JS

OLD = next((a for a in sys.argv[1:] if not a.startswith('--')), '/tmp/baseline/dist013')
ONLY = next((a.split('=', 1)[1] for a in sys.argv[1:] if a.startswith('--only=')), 'AB')
TPS = 141120000
F60 = TPS // 60
FIXTURE = 'test 0.1.3.sbx'
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)
    if not ok: failures.append(name)

def server(root):
    class H(harness.Handler):
        def translate_path(self, path):
            p = urllib.parse.unquote(path.split('?')[0])
            if p.startswith('/test-media/'):
                return os.path.join(MEDIA, p[len('/test-media/'):])
            return os.path.join(root, p.lstrip('/'))
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{srv.server_address[1]}/' + ('editor/' if os.path.exists(os.path.join(root, 'editor', 'index.html')) else '')  # (the editor's own page since 0.3.0)

NEW_URL = server(harness.DIST)
# The build under test (this checkout).
CUR = harness.APP_VERSION

OPEN = """async ([t, name]) => { const { app, workspace } = window.sandbox; await workspace.openText(t, name || 'owner.sbx');
  const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1696201022000 });
  return await app.relink(Object.values(app.project.assets)[0], f, null); }"""
# The frame's RGB (alpha left out: 0.1.4 composites over an opaque background) as a SHA-256, plus a sample grid.
FRAME = """async () => { const px = window.sandbox.app.compositor.readPixels(); const rgb = new Uint8Array(px.length / 4 * 3);
  for (let i = 0, j = 0; i < px.length; i += 4) { rgb[j++] = px[i]; rgb[j++] = px[i + 1]; rgb[j++] = px[i + 2]; }
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', rgb)); let hex = ''; for (const b of d) hex += b.toString(16).padStart(2, '0');
  const s = []; for (let i = 0; i < px.length; i += 4 * 211) s.push(px[i], px[i + 1], px[i + 2]);
  return { hash: hex, sample: s }; }"""
PROJECT = "() => JSON.parse(window.sandbox.app.serialize()).project"
EV = "(id) => window.sandbox.app.project.tracks.flatMap(t => t.events).find(e => e.id === id)"
SAVE_TO = """async (name) => { const root = await navigator.storage.getDirectory();
  const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""
READ = """async (name) => (await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()).text()"""
READ_B64 = """async (name) => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile(); const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }"""
WRITE_OPFS = """async ([name, text]) => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle(name, { create: true });
  const w = await h.createWritable(); await w.write(text); await w.close(); return true; }"""
OPFS_NAMES = """async () => { const out = []; for await (const [n] of (await navigator.storage.getDirectory()).entries()) out.push(n); return out.sort(); }"""
# One pixel of the presented preview, (x, y) as fractions from the top left.
PIXEL = """([fx, fy]) => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height;
  const x = Math.min(w - 1, Math.floor(w * fx)), y = Math.min(h - 1, Math.floor(h * fy)); const i = ((h - 1 - y) * w + x) * 4; return [px[i], px[i + 1], px[i + 2], px[i + 3]]; }"""
MEAN = """() => { const px = window.sandbox.app.compositor.readPixels(); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return s / (px.length / 4) / 3; }"""

def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=30000)
    page.wait_for_timeout(120)

def pixel(page, fx=0.5, fy=0.5):
    wait_render(page)
    return page.evaluate(PIXEL, [fx, fy])

def near(a, b, tol=2):
    return all(abs(x - y) <= tol for x, y in zip(a, b))

def render(page, name, selection=False):
    page.evaluate(SAVE_TO, name)
    page.evaluate("() => document.querySelector('.timeline-canvas')?.focus()")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
    if selection:
        page.locator('.dialog select[aria-label="Range"]').select_option('selection')
        page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=1_200_000)
    note = page.evaluate('() => window.sandbox.app.notices.at(-1)?.text') or ''
    path = os.path.join(OUT, name)
    open(path, 'wb').write(base64.b64decode(page.evaluate(READ_B64, name)))
    return note, path

def probe(path):
    p = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames,duration,start_time,r_frame_rate', '-of', 'json', path], capture_output=True, text=True).stdout)
    return next(s for s in p['streams'] if s['codec_type'] == 'video')

def small(path):
    v = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', 'scale=480:270', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(v, np.uint8).reshape(-1, 270, 480, 3).astype(np.int16)

def pcm(path):
    a = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], capture_output=True).stdout
    return np.frombuffer(a, np.float32).reshape(-1, 2)

def framemd5(path):
    out = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-map', '0:v', '-f', 'framemd5', '-'], capture_output=True, text=True).stdout
    return [l.split(',')[-1].strip() for l in out.splitlines() if l and not l.startswith('#')]

def picture_match(a, b):
    """Mean absolute difference per frame (480×270) of two renders: encoder run-to-run noise only when small."""
    va, vb = small(a), small(b)
    if len(va) != len(vb): return False, f'{len(va)} / {len(vb)} frames'
    d = [float(np.abs(x - y).mean()) for x, y in zip(va, vb)]
    same = sum(1 for x, y in zip(framemd5(a), framemd5(b)) if x == y)
    return max(d) < 3, f'{len(va)} frames, {same} decode identically, mean abs difference median {np.median(d):.2f}, max {max(d):.2f}'

def audio_match(a, b, exact=True):
    x, y = pcm(a), pcm(b)
    if exact and x.shape == y.shape:
        return float(np.abs(x - y).max()) == 0, f'{x.shape}, largest difference {float(np.abs(x - y).max())}'
    n = min(len(x), len(y)) - 2000
    best = max(range(-1024, 1025, 8), key=lambda k: float(np.dot(x[2000:n, 0], y[2000 + k:n + k, 0])) if 2000 + k >= 0 and n + k <= len(y) else -1e9)
    al = y[2000 + best:n + best]
    snr = 10 * np.log10(np.sum(x[2000:n] ** 2) / max(1e-12, np.sum((x[2000:n] - al) ** 2)))
    return abs(best) <= 1024 and snr > 15, f'offset {best} samples, SNR {snr:.1f} dB'

fixture = open(os.path.join(MEDIA, FIXTURE)).read()
fixture_project = json.loads(fixture)['project']

with sync_playwright() as p:
    # ---------------------------------------------------------------- Part A
    if 'A' in ONLY:
        stats = {}
        frames = {}
        renders = {}
        for build, url in (('0.1.3', server(OLD)), (CUR, NEW_URL)):
            b, page, logs = launch(p, 1700, 1050)
            page.on('dialog', lambda d: d.accept())
            page.goto(url)
            page.wait_for_function('window.sandbox')
            page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
            ok = page.evaluate(OPEN, [fixture, 'test 0.1.3.sbx'])
            proj = page.evaluate(PROJECT)
            evs = [e for t in proj['tracks'] for e in t['events']]
            s = proj['settings']
            stats[build] = {
                'relinked': ok, 'tracks': len(proj['tracks']), 'events': len(evs), 'audio': sum(1 for e in evs if e['type'] == 'audio'),
                'pitched': sum(1 for e in evs if e['type'] == 'audio' and e.get('pitch', 0) != 0), 'size': [s['width'], s['height']],
                'fps': s['rate']['num'] / s['rate']['den'], 'end': page.evaluate("() => { const p = window.sandbox.app.project; return Math.max(...p.tracks.flatMap(t => t.events.map(e => e.start + e.length))); }"),
            }
            if build == CUR:
                check('A1. the owner\'s 0.1.3 project opens unchanged (same project as 0.1.3 holds it)', proj == fixture_project, '')
            out = []
            for f in range(304):
                page.evaluate(f"window.sandbox.app.seek({f * F60})")
                page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=30000)
                out.append(page.evaluate(FRAME))
            frames[build] = out
            page.evaluate(f"() => window.sandbox.app.setTimeSelection(null)")
            renders[(build, 'full')] = render(page, f'v014-legacy-{build}.mp4')
            page.evaluate(f"() => window.sandbox.app.setTimeSelection([{int(1.4 * TPS)}, {int(2.1 * TPS)}])")
            renders[(build, 'region')] = render(page, f'v014-legacy-{build}-region.mp4', selection=True)
            errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
            check(f'A. {build}: no console errors', not errs, '; '.join(errs[:3]))
            b.close()
        st = stats[CUR]
        check('A1. 5 tracks, 52 events, 24 audio of which 18 pitched, 1920×1080, 60 fps, 304 frames (5.066667 s)',
              st['relinked'] and st['tracks'] == 5 and st['events'] == 52 and st['audio'] == 24 and st['pitched'] == 18 and st['size'] == [1920, 1080] and st['fps'] == 60 and st['end'] == 304 * F60,
              json.dumps(st))
        a, c = frames['0.1.3'], frames[CUR]
        same = sum(1 for x, y in zip(a, c) if x['hash'] == y['hash'])
        worst = max(max(abs(u - v) for u, v in zip(x['sample'], y['sample'])) for x, y in zip(a, c))
        diff = [i for i, (x, y) in enumerate(zip(a, c)) if x['hash'] != y['hash']]
        check(f'A2. all 304 preview frames (full quality) have identical RGB in 0.1.3 and {CUR}', same == 304, f'{same}/304 identical, largest sampled difference {worst}, differing {diff[:10]}')
        for kind, frames_expected, baseline in (('full', 304, 'baseline-test 0.1.3.mp4'), ('region', 42, 'baseline-test 0.1.3 region.mp4')):
            n_old, f_old = renders[('0.1.3', kind)]
            n_new, f_new = renders[(CUR, kind)]
            v = probe(f_new)
            check(f'A3. {kind} render: {frames_expected} frames', n_new.startswith('Rendered') and int(v['nb_read_frames']) == frames_expected, json.dumps(v))
            ok, detail = picture_match(f_old, f_new)
            check(f'A3. {kind} render: pictures match the 0.1.3 build within encoder run-to-run differences', ok, detail)
            ok, detail = audio_match(f_old, f_new)
            check(f'A3. {kind} render: decoded audio identical to the 0.1.3 build', ok, detail)
            if os.path.exists(os.path.join(MEDIA, baseline)):
                vb, vn = small(os.path.join(MEDIA, baseline)), small(f_new)
                d = [float(np.abs(x - y).mean()) for x, y in zip(vb, vn)]
                check(f"A4. {kind} render matches the owner's {baseline} frame by frame (encoder differences only)", len(vb) == len(vn) and max(d) < 6, f'{len(vb)} / {len(vn)} frames, median {np.median(d):.2f}, max {max(d):.2f}')
                ok, detail = audio_match(os.path.join(MEDIA, baseline), f_new, exact=False)
                check(f"A4. {kind} render's audio matches the owner's (aligned within one AAC frame)", ok, detail)

    if 'B' not in ONLY:
        print(f'{len(failures)} failure(s)')
        sys.exit(1 if failures else 0)

    # ---------------------------------------------------------------- Part B
    b, page, logs = launch(p, 1700, 1050)
    ctx = page.context
    ctx.grant_permissions(['clipboard-read', 'clipboard-write'], origin=NEW_URL.rstrip('/'))
    dialogs = []
    def on_dialog(d):
        dialogs.append(d.message)
        # Overwriting an older project: Cancel (save a copy instead), as a careful user would.
        if 'older SandBox' in d.message: d.dismiss()
        else: d.accept()
    page.on('dialog', on_dialog)
    page.goto(NEW_URL)
    page.wait_for_function('window.sandbox')
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'quarter')")
    canvas = page.locator('.timeline-canvas')
    app = lambda js: page.evaluate(f"() => {{ const app = window.sandbox.app, ws = window.sandbox.workspace; return ({js}); }}")

    # B1. Opening an older project and saving never overwrites it unasked.
    page.evaluate(WRITE_OPFS, ['owner-013.sbx', fixture])
    page.evaluate("""async () => { const { app, workspace } = window.sandbox; const h = await (await navigator.storage.getDirectory()).getFileHandle('owner-013.sbx');
      await workspace.openText(await (await h.getFile()).text(), 'owner-013.sbx', h);
      const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1696201022000 });
      await app.relink(Object.values(app.project.assets)[0], f, null); }""")
    page.evaluate(SAVE_TO, 'owner-013-v4.sbx')
    page.evaluate('() => window.sandbox.workspace.save(false)')
    page.wait_for_timeout(300)
    orig_after = page.evaluate(READ, 'owner-013.sbx')
    copy = json.loads(page.evaluate(READ, 'owner-013-v4.sbx'))
    check(f'B1. Save on a format 3 file asks first; declining writes a format {harness.FORMAT_VERSION} copy and leaves the original byte for byte', orig_after == fixture and copy['version'] == harness.FORMAT_VERSION and copy['app'].endswith(harness.APP_VERSION) and copy['project'] == fixture_project and any('older SandBox' in m for m in dialogs), f"version {copy['version']}")
    reopened = page.evaluate("async (t) => { await window.sandbox.workspace.openText(t, 'x.sbx'); return JSON.parse(window.sandbox.app.serialize()).project; }", json.dumps(copy))
    check('B1. the copy reopens to the same project', reopened == fixture_project)

    # B2. The generator blackout: many distinct states (a parameter dragged), checkerboard and stripes too.
    app("app.newProject()")
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
    for kind, params, key, scale in (('color-gradient', "{ color1: [0.1, 0.2, 0.6, 1], color2: [0.9, 0.5, 0.2, 1] }", 'angle', 2.5),
                                     ('checkerboard', "{ cell: [40, 40] }", 'rotation', 3),
                                     ('checkerboard', "{ cell: [4000, 24], color1: [1, 1, 1, 1], color2: [0, 0, 0, 1] }", 'rotation', 1.5)):
        app("app.newProject()")
        gid = page.evaluate(f"() => window.sandbox.app.insertGenerator('{kind}', {params}, 0)")
        app(f"app.seek({TPS // 10})")
        means = []
        for k in range(90):
            page.evaluate("""([id, key, v]) => window.sandbox.app.edit('drag', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => e.id === id ? { ...e, source: { ...e.source, params: { ...e.source.params, [key]: v } } } : e) })) }))""", [gid, key, k * scale])
            page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=20000)
            means.append(page.evaluate(MEAN))
        label = 'stripes' if 'cell: [4000' in params else kind
        check(f'B2. {label}: 90 parameter states in a row all render (no blackout)', min(means) > 20, f'mean level min {min(means):.1f}, last {means[-1]:.1f}')
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'quarter')")

    # B3. The Pitch field shows its value in full.
    def fresh_tone():
        # A new project clears Project Media: import the tone again.
        app("app.newProject()")
        tone = page.evaluate(IMPORT_JS, ['tone.wav'])[0]
        page.wait_for_timeout(100)
        for btn in page.get_by_role('button', name='Keep', exact=True).all(): btn.click()
        app(f"app.insertAsset('{tone}', 0)")
        return tone
    fresh_tone()
    aud = app("app.project.tracks.find(t => t.type === 'audio').events[0].id")
    app(f"app.select(['{aud}'])")
    page.evaluate(f"() => window.sandbox.app.applyPitch(-2399, '{aud}')")
    canvas.focus(); page.keyboard.press('Alt+Enter')
    page.wait_for_selector('.dialog input[aria-label="Pitch"]')
    fit = page.evaluate("() => { const i = document.querySelector('.dialog input[aria-label=\"Pitch\"]'); return { w: i.clientWidth, sw: i.scrollWidth, v: i.value }; }")
    check('B3. the Pitch field is wide enough for its value', fit['w'] >= 50 and fit['sw'] <= fit['w'] + 1, json.dumps(fit))

    # B4. Live Preview: Event Properties changes are previewed, never saved, autosaved or undoable until applied.
    hist0 = app("app.history.undoLabel")
    gain = page.locator('.dialog input[aria-label="Gain"]')
    gain.fill('-12'); gain.press('Enter')
    page.wait_for_timeout(150)
    viewg = app(f"app.viewProject.tracks.flatMap(t => t.events).find(e => e.id === '{aud}').gain")
    realg = app(f"app.project.tracks.flatMap(t => t.events).find(e => e.id === '{aud}').gain")
    saved = json.loads(app("app.serialize()"))
    savedg = next(e for t in saved['project']['tracks'] for e in t['events'] if e['id'] == aud)['gain']
    check('B4. a pending change shows in the view (preview, timeline, playback) but not in the project, a save or undo', abs(viewg - 10 ** (-12 / 20)) < 1e-3 and realg == 1 and savedg == 1 and app("app.history.undoLabel") == hist0, f'view {viewg:.4f} project {realg} saved {savedg}')
    page.locator('.dialog label', has_text='Live preview').locator('input').uncheck()
    page.wait_for_timeout(100)
    check('B4. Live Preview off: the view shows the committed project', app(f"app.viewProject.tracks.flatMap(t => t.events).find(e => e.id === '{aud}').gain") == 1 and app("app.prefs.livePreview") is False)
    page.locator('.dialog label', has_text='Live preview').locator('input').check()
    page.locator('.dialog button', has_text='Cancel').click()
    check('B4. Cancel discards the pending change', app(f"app.viewProject.tracks.flatMap(t => t.events).find(e => e.id === '{aud}').gain") == 1 and not app("app.hasProposal()"))
    canvas.focus(); page.keyboard.press('Alt+Enter')
    gain = page.locator('.dialog input[aria-label="Gain"]')
    gain.fill('-6'); gain.press('Enter')
    page.locator('.dialog button', has_text='OK').click()
    check('B4. OK applies it as one undo step', abs(page.evaluate(EV, aud)['gain'] - 10 ** (-6 / 20)) < 1e-3 and app("app.history.undoLabel") != hist0)
    app("app.undo()")
    check('B4. undo restores it', page.evaluate(EV, aud)['gain'] == 1)

    # B5. Compositing modes against their definitions; the menu previews a mode on hover.
    def two_layers(top, bottom, base=None):
        app("app.newProject()")
        page.evaluate("""([top, bottom, base]) => { const app = window.sandbox.app;
          const tr = (id, name) => ({ id, type: 'video', name, mute: false, solo: false, volume: 1, events: [] });
          app.edit('tracks', (p) => ({ ...p, tracks: [tr('vtop', 'Top'), ...(base ? [tr('vmid', 'Mid')] : []), ...p.tracks] }));
          const bottomTrack = app.project.tracks.filter((t) => t.type === 'video').at(-1).id;
          app.insertGenerator('solid-color', { color: top }, 0, 'vtop');
          app.insertGenerator('solid-color', { color: base ? bottom : bottom }, 0, base ? 'vmid' : bottomTrack);
          if (base) app.insertGenerator('solid-color', { color: base }, 0, bottomTrack);
          app.seek(14112000); }""", [top, bottom, base])
    two_layers([0.5, 0.5, 0.5, 1], [0.8, 0.4, 0.2, 1])
    page.locator('.track-header').first.locator('.composite-btn').click()
    page.locator('.menu .menu-item', has_text='Multiply (Mask)').hover()
    page.wait_for_timeout(200)
    hover_px = pixel(page)
    check('B5. hovering a mode in the menu previews it (the project is unchanged)', app("app.viewProject.tracks[0].compositeMode") == 'multiply' and app("app.project.tracks[0].compositeMode") is None and near(hover_px[:3], [102, 51, 26]), str(hover_px))
    page.locator('.menu .menu-item', has_text='Multiply (Mask)').click()
    check('B5. choosing it applies it (one undo step)', app("app.project.tracks[0].compositeMode") == 'multiply' and not app("app.hasProposal()"))
    expected = {'multiply': [102, 51, 26], 'add': [255, 230, 179], 'screen': [230, 179, 153], 'difference': [77, 26, 77], 'subtract': [77, 0, 0],
                'darken': [128, 102, 51], 'lighten': [204, 128, 128], 'cut': [0, 0, 0], 'source-alpha': [128, 128, 128]}
    got = {}
    for mode, want in expected.items():
        app(f"app.setCompositeMode('vtop', '{mode}')")
        got[mode] = pixel(page)[:3]
    bad = {m: g for m, g in got.items() if not near(g, expected[m], 3)}
    check('B5. modes give their defined results (gray 50 % over orange)', not bad, json.dumps(bad) if bad else ', '.join(f'{m} {g}' for m, g in got.items()))
    app("app.undo()")

    # B6. Parent/child: gray (Multiply) as parent of orange, over blue; the parent composite mode joins the group to blue.
    two_layers([0.5, 0.5, 0.5, 1], [0.8, 0.4, 0.2, 1], [0, 0, 1, 1])
    app("app.setCompositeMode('vtop', 'multiply')")
    page.locator('.track-header').nth(1).get_by_role('button', name='Make compositing child').click()
    depth = app("app.project.tracks.map(t => t.compositeDepth ?? 0)")
    before = pixel(page)[:3]
    app("app.setCompositeMode('vtop', 'add', true)")
    after = pixel(page)[:3]
    check('B6. Make compositing child nests the track under the one above', depth[:3] == [0, 1, 0], str(depth))
    # Multiply (Mask) also masks: the group's alpha is the gray's luma (50 %), so blue shows through under Source Alpha.
    check('B6. the group (orange × gray) joins the track below by the parent composite mode (Source Alpha, then Add)', near(before, [102, 51, 153]) and near(after, [102, 51, 255]), f'{before} {after}')
    hdr = page.locator('.track-header').nth(1)
    check('B6. the child is indented under its parent', 'child' in (hdr.get_attribute('class') or ''))
    page.locator('.track-header').nth(1).get_by_role('button', name='Make compositing parent').click()
    check('B6. Make compositing parent returns it to the top level', app("app.project.tracks.map(t => t.compositeDepth ?? 0)")[:3] == [0, 0, 0])

    # B7. Track FX and Video Output FX.
    two_layers([0.5, 0.5, 0.5, 1], [0.8, 0.4, 0.2, 1])
    app("app.setCompositeMode('vtop', 'cut')")  # hide the top track's picture: only the bottom shows
    app("app.setCompositeMode('vtop', 'source-alpha')")
    page.locator('.track-header').nth(1).get_by_role('button', name='Track FX').click()
    page.wait_for_selector('.chain-window:not([hidden])')
    check('B7. the Track FX button opens the track\'s FX window', 'Track FX' in page.locator('.chain-window .window-name').inner_text())
    page.keyboard.press('Escape')
    app("app.edit('fx', (p) => ({ ...p, tracks: p.tracks.map((t) => t.id === 'vtop' ? { ...t, videoEffects: [{ id: 'fxa', kind: 'invert', bypass: false, params: { amount: 1 } }] } : t) }))")
    px_track = pixel(page)[:3]
    app("app.edit('out', (p) => ({ ...p, outputEffects: [{ id: 'fxo', kind: 'invert', bypass: false, params: { amount: 1 } }] }))")
    px_out = pixel(page)[:3]
    check('B7. Track FX process the track before compositing; Output FX the finished frame', near(px_track, [127, 127, 127]) and near(px_out, [128, 128, 128]), f'{px_track} {px_out}')
    page.get_by_role('button', name='Video Output FX').first.click()
    page.wait_for_selector('.chain-window:not([hidden])')
    check('B7. the preview\'s Output FX button opens the Video Output FX window', 'Output' in page.locator('.chain-window .window-name').inner_text())
    page.keyboard.press('Escape')

    # B8. Audio Track FX and audio fades in renders (tone.wav, a 1 s region).
    def tone_render(name, fx=None, fade=None):
        fresh_tone()
        if fx: page.evaluate("(fx) => window.sandbox.app.edit('fx', (p) => ({ ...p, tracks: p.tracks.map((t) => t.type === 'audio' ? { ...t, audioEffects: fx } : t) }))", fx)
        if fade: page.evaluate("(f) => window.sandbox.app.edit('fade', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => e.type === 'audio' ? { ...e, ...f } : e) })) }))", fade)
        app(f"app.setTimeSelection([0, {TPS}])")
        return pcm(render(page, name, selection=True)[1])
    plain = tone_render('v014-tone.mp4')
    half = tone_render('v014-tone-gain.mp4', [{'id': 'g1', 'kind': 'gain', 'bypass': False, 'params': {'gain': -6.0206}}])
    left = tone_render('v014-tone-pan.mp4', [{'id': 'p1', 'kind': 'pan', 'bypass': False, 'params': {'pan': -1, 'mode': 'balance-0'}}])
    rms = lambda x: float(np.sqrt(np.mean(x[2000:40000] ** 2)))
    check('B8. Audio Track FX Gain −6.02 dB halves the rendered level', abs(rms(half[:, 0]) / rms(plain[:, 0]) - 0.5) < 0.02, f'{rms(half[:, 0]) / rms(plain[:, 0]):.4f}')
    check('B8. Audio Track FX Pan fully left silences the right channel', rms(left[:, 1]) < 0.01 * rms(plain[:, 1]) and rms(left[:, 0]) > 0.5 * rms(plain[:, 0]), f'L {rms(left[:, 0]):.4f} R {rms(left[:, 1]):.5f}')
    faded = tone_render('v014-tone-fade.mp4', fade={'fadeIn': TPS // 2})
    q = lambda x, a, b: float(np.sqrt(np.mean(x[a:b, 0] ** 2)))
    check('B8. an independent 0.5 s fade-in rises from silence (linear)', q(faded, 0, 1200) < 0.06 * q(plain, 0, 1200) + 1e-6 and abs(q(faded, 11000, 13000) / q(plain, 11000, 13000) - 0.5) < 0.03 and abs(q(faded, 30000, 40000) / q(plain, 30000, 40000) - 1) < 0.02, f'{q(faded, 11000, 13000) / q(plain, 11000, 13000):.3f} at 0.25 s')
    # The fade handle in the timeline.
    app("app.setTimeSelection(null)")
    app("ws.timeline.fit()")
    page.wait_for_timeout(100)
    aid = app("app.project.tracks.find(t => t.type === 'audio').events[0].id")
    row = app("ws.timeline.trackRow(app.project.tracks.find(t => t.type === 'audio').id)")
    x0 = app(f"ws.timeline.x(app.project.tracks.flatMap(t => t.events).find(e => e.id === '{aid}').start)")
    pps = app("ws.timeline.pxPerSecond")
    cb = canvas.bounding_box()
    page.mouse.move(cb['x'] + x0 + 1, cb['y'] + row['y'] + 4); page.mouse.down()
    page.mouse.move(cb['x'] + x0 + 1 + 0.5 * pps, cb['y'] + row['y'] + 4, steps=6); page.mouse.up()
    fi = page.evaluate(EV, aid).get('fadeIn', 0)
    check('B8. dragging the fade-in handle sets the event\'s own fade', abs(fi - TPS / 2) < TPS / 20, f'{fi / TPS:.3f} s')

    # B9. Selection: click, anchored Shift-click, Ctrl+Shift-click, marquee, Ctrl+A, Esc.
    app("app.newProject()")
    for k in range(6):
        page.evaluate(f"() => window.sandbox.app.insertGenerator('solid-color', {{ color: [{k / 6}, 0.3, 0.5, 1] }}, {k * 2 * TPS})")
    # 1.5 s each, so they do not overlap.
    app(f"app.edit('len', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => ({{ ...e, length: {int(1.5 * TPS)}, crossfadeFrom: undefined }})) }})) }}))")
    app("app.clearSelection()")
    app("ws.timeline.fit()")
    page.wait_for_timeout(100)
    evs = app("app.project.tracks[0].events.map(e => e.id)")
    XY = "(id) => { const tl = window.sandbox.workspace.timeline; const p = window.sandbox.app.project; for (const t of p.tracks) { const e = t.events.find((x) => x.id === id); if (e) { const r = tl.trackRow(t.id); return { x: tl.x(e.start + e.length / 2), y: r.y + r.h / 2 }; } } }"
    cb = canvas.bounding_box()
    def click_ev(i, mods=()):
        xy = page.evaluate(XY, evs[i])
        for m in mods: page.keyboard.down(m)
        page.mouse.click(cb['x'] + xy['x'], cb['y'] + xy['y'])
        for m in reversed(mods): page.keyboard.up(m)
    sel = lambda: sorted(evs.index(i) for i in app("[...app.selection]"))
    click_ev(1); click_ev(3, ['Shift'])
    s1 = sel()
    click_ev(4, ['Shift'])
    s2 = sel()
    click_ev(0, ['Control', 'Shift'])
    s3 = sel()
    check('B9. Shift-click selects from the anchor; again from the same anchor; Ctrl+Shift adds a range', s1 == [1, 2, 3] and s2 == [1, 2, 3, 4] and s3 == [0, 1, 2, 3, 4], f'{s1} {s2} {s3}')
    page.keyboard.press('Escape')
    check('B9. Esc clears the selection', sel() == [])
    r0 = app("ws.timeline.trackRow(app.project.tracks[0].id)")
    x2 = page.evaluate(XY, evs[2])['x']; x4 = page.evaluate(XY, evs[4])['x']
    # Marquee from below the last track (empty space) up across track 1, from event 2's middle to event 4's middle.
    empty_y = app("(() => { const t = app.project.tracks.at(-1); const r = ws.timeline.trackRow(t.id); return r.y + r.h + 20; })()")
    page.mouse.move(cb['x'] + x2, cb['y'] + min(empty_y, cb['height'] - 10)); page.mouse.down()
    page.mouse.move(cb['x'] + x4, cb['y'] + r0['y'] + 5, steps=8); page.mouse.up()
    s4 = sel()
    check('B9. a marquee drag from empty space selects the events it touches', s4 == [2, 3, 4], str(s4))
    canvas.focus(); page.keyboard.press('Control+a')
    check('B9. Ctrl+A selects every event', sel() == [0, 1, 2, 3, 4, 5])

    # B10. Project Properties: Ruler tab, musical grid, ruler formats.
    page.keyboard.press('Escape')
    canvas.focus(); page.keyboard.press('Alt+Enter')
    page.wait_for_selector('.dialog [role="tab"]')
    tabs = page.locator('.dialog [role="tab"]').all_inner_texts()
    page.get_by_role('tab', name='Ruler').click()
    page.locator('.dialog select[aria-label="Ruler time format"]').select_option('measures-beats')
    bpm = page.locator('.dialog input[aria-label="Beats per minute"]')
    bpm.fill('150'); bpm.press('Enter')
    page.locator('.dialog button', has_text='OK').click()
    r = app("app.project.settings.ruler")
    check('B10. Alt+Enter with nothing selected opens Project Properties with Video, Audio and Ruler tabs; Ruler settings apply', tabs[:3] == ['Video', 'Audio', 'Ruler'] and r and r['format'] == 'measures-beats' and r['bpm'] == 150, f'{tabs} {r}')
    app(f"app.seek({TPS})")
    wait_render(page)
    tc = page.locator('.timecode').first.inner_text()
    check('B10. the preview time shows measures and beats (1 s at 150 BPM = 2.5 beats: 1.3.032)', tc == '1.3.032', tc)

    # B11. The F8 family and quantize.
    p0 = app("({ ...app.prefs })")
    canvas.focus()
    page.keyboard.press('F8'); page.keyboard.press('Alt+F8'); page.keyboard.press('Control+F8'); page.keyboard.press('Shift+F8'); page.keyboard.press('Control+Shift+F8')
    p1 = app("({ ...app.prefs })")
    flipped = all(p1[k] != p0[k] for k in ('snapping', 'quantize', 'snapGrid', 'snapMarkers', 'snapAllEvents'))
    for key in ('F8', 'Alt+F8', 'Control+F8', 'Shift+F8', 'Control+Shift+F8'): page.keyboard.press(key)
    check('B11. F8, Alt+F8, Ctrl+F8, Shift+F8, Ctrl+Shift+F8 toggle snapping, quantize, grid, markers, all events', flipped and app("({ ...app.prefs })") == p0)
    page.locator('.menubar-item', has_text='Options').click()
    opts = page.locator('.menu .menu-item').all_inner_texts()
    page.keyboard.press('Escape')
    check('B11. the Options menu lists them with their keys, the metronome and Live Preview', all(any(s in o for o in opts) for s in ('Quantize to Frames', 'Enable Snapping', 'Snap to Grid', 'Snap to Markers', 'Snap to All Events', 'Metronome', 'Live Preview')))

    # B12. Markers: M during playback, rename, drag, snapping to markers, navigation, saving.
    app("app.newProject()")
    gid = page.evaluate("() => window.sandbox.app.insertGenerator('solid-color', { color: [1, 0, 0, 1] }, 0)")
    app("app.seek(0)")
    app("app.player.play()")
    time.sleep(0.6)
    canvas.focus(); page.keyboard.press('m')
    heard = app("app.time")
    app("app.player.pause()")
    mk = app("app.project.markers ?? []")
    check('B12. M during playback inserts a marker at the playing time', len(mk) == 1 and abs(mk[0]['time'] - heard) < TPS * 0.25 and mk[0]['time'] % F60 == 0 if app("app.project.settings.rate.num") == 60 else len(mk) == 1, f'{[m["time"] / TPS for m in mk]} heard {heard / TPS:.3f}')
    app(f"app.seek({3 * TPS})"); page.keyboard.press('m')
    app("ws.timeline.fit()"); page.wait_for_timeout(100)
    mk = app("app.project.markers")
    cb = canvas.bounding_box()
    mx = app(f"ws.timeline.x({mk[1]['time']})")
    page.mouse.dblclick(cb['x'] + mx + 4, cb['y'] + 8)
    page.wait_for_selector('.marker-rename')
    page.locator('.marker-rename').fill('Drop'); page.locator('.marker-rename').press('Enter')
    check('B12. double-clicking a marker renames it', app("app.project.markers[1].name") == 'Drop')
    page.mouse.move(cb['x'] + mx + 4, cb['y'] + 8); page.mouse.down()
    page.mouse.move(cb['x'] + mx + 4 + app("ws.timeline.pxPerSecond"), cb['y'] + 8, steps=6); page.mouse.up()
    moved = app("app.project.markers.find(m => m.name === 'Drop').time")
    check('B12. dragging a marker moves it (on a frame)', abs(moved - 4 * TPS) < TPS / 10 and moved % app("app.project.settings.rate.den * 141120000 / app.project.settings.rate.num") == 0, f'{moved / TPS:.3f}')
    app("app.seek(0)"); page.keyboard.press('Control+ArrowRight')
    t1 = app("app.time"); page.keyboard.press('Control+ArrowRight')
    t2 = app("app.time"); page.keyboard.press('Control+ArrowLeft')
    t3 = app("app.time")
    check('B12. Ctrl+Right / Ctrl+Left go to the next / previous marker', t1 == mk[0]['time'] and t2 == moved and t3 == mk[0]['time'], f'{t1} {t2} {t3}')
    # Snap an event's start to the marker: drag it near the marker.
    ev0 = page.evaluate(EV, gid)
    xy = page.evaluate(XY, gid)
    start_x = app(f"ws.timeline.x({ev0['start']})")
    target = app(f"ws.timeline.x({moved})") + 4  # a few pixels off the marker
    page.mouse.move(cb['x'] + xy['x'], cb['y'] + xy['y']); page.mouse.down()
    page.mouse.move(cb['x'] + xy['x'] + (target - start_x), cb['y'] + xy['y'], steps=10); page.mouse.up()
    check('B12. a dragged event snaps to a marker', page.evaluate(EV, gid)['start'] == moved, f"{page.evaluate(EV, gid)['start'] / TPS:.4f} vs {moved / TPS:.4f}")
    saved = json.loads(app("app.serialize()"))
    check('B12. markers are saved with the project', [m['name'] for m in saved['project'].get('markers', [])] == ['', 'Drop'])
    app("app.select([])")
    mid = app("app.project.markers[0].id")
    app(f"app.deleteMarker('{mid}')")
    check('B12. deleting a marker', len(app("app.project.markers")) == 1)

    # B13. Metronome: playback only, never in renders.
    fresh_tone()
    app("app.setPref('metronome', true)")
    app("app.player.play()"); time.sleep(1.0); app("app.player.pause()")
    app(f"app.setTimeSelection([0, {TPS}])")
    with_click = pcm(render(page, 'v014-metro-on.mp4', selection=True)[1])
    app("app.setPref('metronome', false)")
    no_click = pcm(render(page, 'v014-metro-off.mp4', selection=True)[1])
    check('B13. the metronome plays without errors and is never rendered', with_click.shape == no_click.shape and float(np.abs(with_click - no_click).max()) == 0)

    # B14. Paste Repeat (Ctrl+B) with a live preview of the copies.
    app("app.newProject()")
    gid = page.evaluate("() => window.sandbox.app.insertGenerator('solid-color', { color: [0, 1, 0, 1] }, 0)")
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.select(['{gid}']); a.copy(); a.seek({6 * TPS}); }}")
    canvas.focus(); page.keyboard.press('Control+b')
    page.wait_for_selector('.dialog input[aria-label="Number of times to paste"]')
    n = page.locator('.dialog input[aria-label="Number of times to paste"]')
    n.fill('4'); n.press('Enter')
    page.wait_for_timeout(150)
    view_n = app("app.viewProject.tracks[0].events.length"); real_n = app("app.project.tracks[0].events.length")
    page.locator('.dialog button', has_text='OK').click()
    after = app("app.project.tracks[0].events.map(e => e.start)")
    L = page.evaluate(EV, gid)['length']
    check('B14. Paste Repeat previews 4 copies, then pastes them end to end as one undo step', view_n == 5 and real_n == 1 and sorted(after) == [0, 6 * TPS, 6 * TPS + L, 6 * TPS + 2 * L, 6 * TPS + 3 * L], f'{view_n} {real_n} {[a / TPS for a in sorted(after)]}')
    app("app.undo()")
    check('B14. undo removes all 4', app("app.project.tracks[0].events.length") == 1)

    # B15. Timeline scrollbars and zoom.
    app("ws.timeline.fit()")
    z0 = app("ws.timeline.pxPerSecond")
    has = page.locator('.tl-scroll.h').count() == 1 and page.locator('.tl-scroll.v').count() == 1
    page.get_by_role('button', name='Zoom in').first.click()
    z1 = app("ws.timeline.pxPerSecond")
    check('B15. horizontal and vertical scrollbars; the zoom buttons zoom', has and z1 > z0, f'{z0:.1f} → {z1:.1f}')

    # B16. External Video Preview shows the same picture.
    app("app.newProject()")
    page.evaluate("() => window.sandbox.app.insertGenerator('color-gradient', { color1: [1, 0, 0, 1], color2: [0, 0, 1, 1] }, 0)")
    app("app.seek(0)")
    with ctx.expect_page() as popup_info:
        page.get_by_role('button', name='External Video Preview').first.click()
    popup = popup_info.value
    popup.wait_for_load_state()
    wait_render(page)
    page.wait_for_timeout(200)
    same = page.evaluate("""() => { const src = window.sandbox.app.compositor.canvas; const w = window.open('', 'sandbox-external-preview'); const c = w.document.querySelector('canvas');
      const g = c.getContext('2d'); const d = g.getImageData(0, 0, c.width, c.height).data; const o = document.createElement('canvas'); o.width = src.width; o.height = src.height;
      const og = o.getContext('2d'); og.drawImage(src, 0, 0); const e = og.getImageData(0, 0, o.width, o.height).data; let m = 0; for (let i = 0; i < d.length; i += 97) m = Math.max(m, Math.abs(d[i] - e[i])); return { w: c.width, h: c.height, sw: src.width, sh: src.height, max: m }; }""")
    check('B16. the external window shows the preview\'s picture (no second renderer)', same['w'] == same['sw'] and same['h'] == same['sh'] and same['max'] <= 1, json.dumps(same))
    check('B16. the preview button shows it is open', app("ws.external.isOpen"))
    popup.close()
    page.wait_for_timeout(1300)
    check('B16. closing the window is noticed', not app("ws.external.isOpen"))

    # B17. Copy Snapshot and Save Snapshot (transparent PNG, project size, added to Project Media).
    app("app.newProject()")
    page.evaluate("() => window.sandbox.app.insertGenerator('shapes', { size: [400, 300], color: [1, 1, 0, 1] }, 0)")
    app("app.seek(0)"); wait_render(page)
    page.get_by_role('button', name='Copy Snapshot').first.click()
    page.wait_for_timeout(1500)
    clip = page.evaluate("""async () => { const items = await navigator.clipboard.read(); const blob = await items[0].getType('image/png'); const bmp = await createImageBitmap(blob); return [bmp.width, bmp.height]; }""")
    ps = app("[app.project.settings.width, app.project.settings.height]")
    check('B17. Copy Snapshot puts the frame on the clipboard at project size', clip == ps, f'{clip} {ps}')
    page.evaluate(SAVE_TO, 'snap.png')
    media0 = app("Object.keys(app.project.assets).length")
    page.get_by_role('button', name='Save Snapshot').first.click()
    page.wait_for_selector('.dialog')
    page.locator('.dialog label', has_text='Transparent background').locator('input').check()
    page.locator('.dialog button', has_text='Save').last.click()
    page.wait_for_function("(n) => Object.keys(window.sandbox.app.project.assets).length > n", arg=media0, timeout=20000)
    img = page.evaluate("""async () => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle('snap.png')).getFile(); const bmp = await createImageBitmap(f, { premultiplyAlpha: 'none' });
      const c = new OffscreenCanvas(bmp.width, bmp.height); const g = c.getContext('2d'); g.drawImage(bmp, 0, 0); const at = (x, y) => [...g.getImageData(x, y, 1, 1).data];
      return { w: bmp.width, h: bmp.height, corner: at(5, 5), center: at(bmp.width >> 1, bmp.height >> 1) }; }""")
    check('B17. Save Snapshot writes a project-size PNG: transparent where nothing covers, the shape opaque', [img['w'], img['h']] == ps and img['corner'][3] == 0 and img['center'] == [255, 255, 0, 255], json.dumps(img))
    check('B17. the snapshot is added to Project Media', app("Object.values(app.project.assets).some(a => a.name === 'snap.png')"))

    # B18. Recent Projects and Rename Project.
    page.evaluate(SAVE_TO, 'recent-a.sbx')
    page.evaluate('() => window.sandbox.workspace.save(true)')
    page.wait_for_timeout(300)
    page.reload(); page.wait_for_function('window.sandbox')
    page.wait_for_timeout(500)
    page.locator('.menubar-item', has_text='File').click()
    items = page.locator('.menu .menu-item').all_inner_texts()
    check('B18. File › Recent Projects lists the saved project after a reload', any('recent-a.sbx' in i for i in items), ' | '.join(i.replace('\n', ' ') for i in items)[:200])
    page.locator('.menu .menu-item', has_text='recent-a.sbx').click()
    page.wait_for_function("() => window.sandbox.app.fileName === 'recent-a.sbx'", timeout=10000)
    check('B18. choosing it opens it', app("app.project.tracks[0].events.length") == 1)
    page.locator('.menubar-item', has_text='File').click()
    page.locator('.menu .menu-item', has_text='Rename Project').click()
    page.locator('.dialog input[aria-label="Project name"]').fill('renamed b')
    page.locator('.dialog button', has_text='Rename').click()
    page.wait_for_function("() => window.sandbox.app.fileName === 'renamed b.sbx'", timeout=10000)
    names = page.evaluate(OPFS_NAMES)
    check('B18. Rename Project renames the file in place', 'renamed b.sbx' in names and 'recent-a.sbx' not in names, str(names))
    page.locator('.menubar-item', has_text='File').click()
    items = page.locator('.menu .menu-item').all_inner_texts()
    page.keyboard.press('Escape')
    check('B18. the recent list follows the rename', any('renamed b.sbx' in i for i in items) and not any('recent-a.sbx' in i for i in items))

    # B19. Autosave never holds a pending proposal.
    canvas.focus()
    gid = app("app.project.tracks[0].events[0].id")
    app(f"app.select(['{gid}'])")
    page.keyboard.press('Alt+Enter')
    op = page.locator('.dialog input[aria-label="Opacity"]')
    op.fill('10'); op.press('Enter')
    page.evaluate('() => window.sandbox.app.autosave()')
    auto = page.evaluate("""() => new Promise((res, rej) => { const r = indexedDB.open('sandbox'); r.onerror = () => rej(r.error);
      r.onsuccess = () => { const q = r.result.transaction('autosave').objectStore('autosave').getAll(); q.onsuccess = () => res(JSON.parse(q.result.sort((a, b) => b.savedAt - a.savedAt)[0].json).project); q.onerror = () => rej(q.error); }; })""")
    pending = app(f"app.viewProject.tracks.flatMap(t => t.events).find(e => e.id === '{gid}').opacity")
    page.locator('.dialog button', has_text='Cancel').click()
    check('B19. autosave writes the committed project, not a pending change', abs(pending - 0.1) < 1e-6 and next(e for t in auto['tracks'] for e in t['events'] if e['id'] == gid)['opacity'] == 1, f'pending {pending}')

    errs = [l for l in logs if (l.startswith('pageerror') or l.startswith('error')) and 'GPU stall' not in l]
    check('B. no console errors', not errs, '; '.join(errs[:3]))
    b.close()

print(f'{len(failures)} failure(s)')
sys.exit(1 if failures else 0)
