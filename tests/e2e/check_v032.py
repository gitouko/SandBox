"""SandBox 0.3.2 through the real interface, in the engines a device would use.

R  Range controls (Firefox, Chrome, WebKit; compact and touch; a custom accent): the track and a square thumb
   are drawn (pixels, also at the minimum and the maximum), a drag is one undo step and the typed field follows,
   arrow keys step, double-click resets, typing moves the thumb, the focus ring, the disabled look; Audio Event FX
   (Chorus), Video Event FX and the track headers' Level, Vol and Pan.
G  Track rows (WebKit, compact and touch, a compositing child and a track group): no header control reaches past
   its own row and every header lines up with its lane; a finger (Chrome touch events) drags the headers' sliders.
L  Windows (Chrome): an Event FX window placed for a large screen comes back inside a small one, and after a
   rotation, with its title, close button and grips on screen.
T  The Space bar (Chrome): Play/Pause and Play/Stop, the transport toggle and Settings, Stop returning to where
   playback started (preview and timeline toolbar), Stop while stopped, a second press during a start, loops,
   the natural end, Space in fields and menus, a reload; switching changes no project and adds no undo step.
P  Event Pitch (WebKit with touch, Chrome with a render and a save): steps from each event's own pitch, a typed
   value for all, the sign button, rounding, limits, invalid text, undo and redo, video and unselected events
   untouched, a selection without audio, the Edit menu, the keys unchanged, the tone in the render 7 semitones up
   with its position and length unchanged, and the pitches after saving and reopening.
O  Effect browsers (WebKit with touch, Firefox, Chrome): a tap chooses a preset and Apply, the chosen row's + and
   Enter apply that one, once (double-clicks included); room for the list in an iPad-sized pane; Show
   Descriptions from the browser's menu and Settings, kept across a reload, search still reading descriptions;
   Audio FX and the Event Pitch preset route; nothing selected.
H  HEVC (every engine): for each fixture of make_media.sh's hevc/ folder (skipped without libx265), what the
   browser says, what is imported (and what the message names), and whether the preview draws a frame; Replace
   Media and locating a VEGAS entry refuse a file whose picture this browser cannot decode, and Cancel and a
   retry with a usable file behave.

python3 tests/e2e/check_v032.py [--only=R,G,L,T,P,O,H]

Run `npm run build` and `tests/e2e/make_media.sh` first. Firefox and WebKit are Playwright's own builds
(`python3 -m playwright install firefox webkit`); Firefox needs a display for WebGL (`xvfb-run -a python3 …`),
and is skipped without one. Emulated viewports and Linux engines are not devices: a pass here says nothing
about an iPad's Safari or Firefox on Windows, which the owner checks by hand.
"""
import base64, io, json, os, subprocess, sys
import harness
from check_v024 import check, results
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1].split(',') for a in sys.argv if a.startswith('--only=')), None)
OUT = harness.OUT
TPS = 141120000
HAS_DISPLAY = bool(os.environ.get('DISPLAY'))


def launch(p, engine, width, height, touch=False, mobile=False, scale=1):
    if engine == 'chromium':
        b = p.chromium.launch(executable_path=harness.CHROME, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'])
    elif engine == 'firefox':
        b = p.firefox.launch(headless=False)
    else:
        b = p.webkit.launch()
    kw = dict(viewport={'width': width, 'height': height}, device_scale_factor=scale, has_touch=touch)
    if mobile and engine != 'firefox':
        kw['is_mobile'] = True
    ctx = b.new_context(**kw)
    page = ctx.new_page()
    logs = []
    page.on('console', lambda m: logs.append(f'{m.type}: {m.text}'))
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    return b, ctx, page, logs


def editor(page, base, density=None):
    page.goto(base + '/editor/')
    page.wait_for_function('() => window.sandbox && window.sandbox.app', timeout=30000)
    page.wait_for_timeout(300)
    if density:
        page.evaluate('(d) => window.sandbox.app.setPref("density", d)', density)
        page.wait_for_timeout(150)


def dismiss(page):
    page.evaluate('() => { for (const n of [...window.sandbox.app.notices]) window.sandbox.app.dismiss(n.id); }')


def engines(wanted):
    for e in wanted:
        if e == 'firefox' and not HAS_DISPLAY:
            print('SKIP Firefox: it needs a display for WebGL (run under xvfb-run)', flush=True)
            continue
        yield e


CLIP = '''async (names) => { const app = window.sandbox.app;
  const files = await Promise.all(names.map(async (n) => new File([await (await fetch('/test-media/' + n)).blob()], n.split('/').pop())));
  const ids = await app.importFiles(files); for (const x of [...app.notices]) app.dismiss(x.id); return ids; }'''
undo = lambda page: page.evaluate('() => window.sandbox.app.history.past.length')
events = '() => window.sandbox.app.project.tracks.flatMap((t) => t.events)'


def columns(png):
    """Columns of a slider screenshot holding the track colour (--line) and the thumb colour (--text)."""
    from PIL import Image
    im = Image.open(io.BytesIO(png)).convert('RGB')
    w, h = im.size
    track = thumb = 0
    for x in range(w):
        col = [im.getpixel((x, y)) for y in range(h)]
        track += any(abs(c[0] - 0x38) < 10 and abs(c[1] - 0x3d) < 10 and abs(c[2] - 0x44) < 10 for c in col)
        thumb += any(min(c) > 200 for c in col)
    return track, thumb, w


def part_r(p, base):
    for eng, dens, accent in [('firefox', 'compact', None), ('firefox', 'touch', None), ('firefox', 'compact', '#e0457b'), ('chromium', 'compact', None), ('chromium', 'touch', None), ('webkit', 'compact', None), ('webkit', 'touch', '#e0457b')]:
        if eng not in engines([eng]):
            continue
        tag = f'R [{eng} {dens}{" " + accent if accent else ""}]'
        b, ctx, page, logs = launch(p, eng, 1400, 900, dens == 'touch')
        editor(page, base, dens)
        if accent:
            page.evaluate('(a) => window.sandbox.app.setPref("accent", a)', accent)
        page.evaluate(CLIP, ['clipA.mp4'])
        ids = page.evaluate('''() => { const app = window.sandbox.app; app.insertAsset(Object.keys(app.project.assets)[0], 0);
          const audio = app.project.tracks.find((t) => t.type === 'audio').events[0], video = app.project.tracks.find((t) => t.type === 'video').events[0];
          app.select([audio.id]); app.addAudioEffect('chorus-2'); return { audio: audio.id, video: video.id }; }''')
        dismiss(page)
        sel = '.floating-window .param-row input[type=range]'
        page.evaluate("(id) => window.sandbox.workspace.chainWindow.open({ kind: 'event', eventId: id })", ids['audio'])
        page.wait_for_timeout(700)
        s3 = page.locator(sel).nth(2)
        tr, th, w = columns(s3.screenshot())
        check(f'{tag} Audio FX slider: a track across its width and one square thumb', tr > w * 0.8 and 3 <= th <= 30, f'track {tr}/{w}, thumb {th}')
        page.locator('.floating-window').last.screenshot(path=os.path.join(OUT, f'v032 R {eng} {dens} chorus.png'))
        box = s3.bounding_box()
        u0, v0 = undo(page), s3.input_value()
        page.mouse.move(box['x'] + box['width'] * 0.3, box['y'] + box['height'] / 2)
        page.mouse.down()
        for k in range(1, 11):
            page.mouse.move(box['x'] + box['width'] * (0.3 + 0.04 * k), box['y'] + box['height'] / 2)
        page.mouse.up()
        page.wait_for_timeout(300)
        fld = page.locator('.floating-window .param-row').nth(2).locator('input[type=text]')
        check(f'{tag} a drag is one undo step and the typed field follows', s3.input_value() != v0 and undo(page) == u0 + 1 and abs(float(fld.input_value()) - float(s3.input_value())) < 0.06, f'{v0} → {s3.input_value()}, field {fld.input_value()}')
        s3.focus()
        u1, step, v2 = undo(page), float(s3.get_attribute('step')), float(s3.input_value())
        page.keyboard.press('ArrowRight')
        page.keyboard.press('ArrowRight')
        page.wait_for_timeout(200)
        check(f'{tag} arrow keys step the value, one undo step each', abs(float(s3.input_value()) - v2 - 2 * step) < 1e-6 and undo(page) == u1 + 2)
        fld.focus()
        page.keyboard.press('Tab')
        ring = page.evaluate('(sel) => { const e = document.querySelectorAll(sel)[2]; const s = getComputedStyle(e); return (document.activeElement === e) + " " + s.outlineStyle + " " + s.outlineWidth; }', sel)
        check(f'{tag} a focus ring on the slider reached by Tab', ring == 'true solid 2px', ring)
        for which in ('min', 'max'):
            fld.fill(s3.get_attribute(which))
            fld.press('Enter')
            page.wait_for_timeout(200)
            tr, th, w = columns(s3.screenshot())
            check(f'{tag} typing the {which}imum moves the thumb there; track and thumb still whole', abs(float(s3.input_value()) - float(s3.get_attribute(which))) < 1e-6 and tr > w * 0.75 and th >= 3, f'track {tr}/{w}, thumb {th}')
        d0 = s3.input_value()
        s3.dblclick()
        page.wait_for_timeout(300)
        check(f'{tag} double-click resets the parameter', s3.input_value() != d0)
        op = page.evaluate('(sel) => { const e = document.querySelectorAll(sel)[2]; e.disabled = true; const o = getComputedStyle(e).opacity; e.disabled = false; return Number(o); }', sel)
        check(f'{tag} a disabled slider is dimmed', op < 0.6, op)
        page.evaluate('() => window.sandbox.workspace.chainWindow.close()')
        page.evaluate("(id) => { const a = window.sandbox.app; a.select([id]); const r = a.addEffect('hsl'); window.sandbox.workspace.eventWindow.open(id, r.fxId); }", ids['video'])
        page.wait_for_timeout(800)
        vs = page.locator('.event-window .param-row input[type=range]').first
        tr, th, w = columns(vs.screenshot()) if vs.count() else (0, 0, 1)
        check(f'{tag} Video Event FX slider drawn', tr > w * 0.75 and th >= 3, f'track {tr}/{w}, thumb {th}')
        page.evaluate('() => window.sandbox.workspace.eventWindow.close()')
        for i, name in [(0, 'Level'), (1, 'Vol'), (2, 'Pan')]:
            tr, th, w = columns(page.locator('.track-header input[type=range]').nth(i).screenshot())
            check(f'{tag} track {name} slider drawn', tr > w * 0.6 and th >= 3, f'track {tr}/{w}, thumb {th}')
        page.locator('.timeline-left').screenshot(path=os.path.join(OUT, f'v032 R {eng} {dens} headers.png'))
        check(f'{tag} no page errors', not [l for l in logs if 'pageerror' in l], str(logs[:3]))
        b.close()


GEOMETRY = '''() => {
  const tl = window.sandbox.workspace.timeline, canvas = document.querySelector('.timeline-canvas').getBoundingClientRect();
  return [...document.querySelectorAll('.track-header')].map((el) => {
    const r = el.getBoundingClientRect(); let over = 0;
    for (const c of el.querySelectorAll('*')) { if (c.closest('.track-meter') || c.offsetParent === null) continue; const b = c.getBoundingClientRect(); if (b.height) over = Math.max(over, b.bottom - r.bottom, r.top - b.top); }
    const row = tl.trackRow(el.dataset.track);
    return { h: Math.round(r.height), over: Math.round(over), top: Math.round(r.top), laneTop: Math.round(canvas.top + row.y), laneH: row.h };
  }); }'''


def part_g(p, base):
    for dens in ['compact', 'touch']:
        b, ctx, page, logs = launch(p, 'webkit', 1180, 800, dens == 'touch')
        editor(page, base, dens)
        page.evaluate(CLIP, ['clipA.mp4'])
        page.evaluate('''() => { const s = window.sandbox, app = s.app; app.insertAsset(Object.keys(app.project.assets)[0], 0);
          app.edit('t', (p) => s.edit.addTrack(p, 'video', 1).project); app.edit('t', (p) => s.edit.addTrack(p, 'audio', 3).project);
          app.makeChild(app.project.tracks[1].id);
          app.edit('g', (p) => ({ ...p, trackGroups: [...(p.trackGroups ?? []), { id: 'g1', name: 'Group', collapsed: false }], tracks: p.tracks.map((t) => t.type === 'audio' ? { ...t, groupId: 'g1' } : t) })); }''')
        page.wait_for_timeout(500)
        rows = page.evaluate(GEOMETRY)
        bad = [r for r in rows if r['over'] > 0 or r['top'] != r['laneTop'] or r['h'] != r['laneH']]
        check(f'G [{dens}] every header control stays in its row and each header lines up with its lane (child, group)', len(rows) == 4 and not bad, json.dumps(rows))
        page.screenshot(path=os.path.join(OUT, f'v032 G {dens}.png'))
        b.close()
    # A finger on the header sliders (Chrome's touch events: Playwright cannot drag a finger in WebKit).
    b, ctx, page, logs = launch(p, 'chromium', 1180, 800, True)
    editor(page, base, 'touch')
    page.evaluate(CLIP, ['clipA.mp4'])
    page.evaluate('() => { const app = window.sandbox.app; app.insertAsset(Object.keys(app.project.assets)[0], 0); }')
    dismiss(page)
    page.wait_for_timeout(400)
    cdp = ctx.new_cdp_session(page)
    for i, name in [(0, 'Level'), (1, 'Vol'), (2, 'Pan')]:
        s = page.locator('.track-header input[type=range]').nth(i)
        box = s.bounding_box()
        y = box['y'] + box['height'] / 2
        v0, u0 = s.input_value(), undo(page)
        xs = [box['x'] + box['width'] * (0.5 - 0.035 * k) for k in range(11)]
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': xs[0], 'y': y}]})
        for x in xs[1:]:
            cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x, 'y': y}]})
            page.wait_for_timeout(16)
        cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})
        page.wait_for_timeout(300)
        check(f'G a finger drags the track {name} slider: one undo step, no transaction left open', s.input_value() != v0 and undo(page) == u0 + 1 and not page.evaluate('() => window.sandbox.app.history.inTransaction'), f'{v0} → {s.input_value()}')
    b.close()


def part_l(p, base):
    b, ctx, page, logs = launch(p, 'chromium', 1600, 1000)
    editor(page, base)
    page.evaluate(CLIP, ['clipA.mp4'])
    vid = page.evaluate('() => { const app = window.sandbox.app; app.insertAsset(Object.keys(app.project.assets)[0], 0); const v = app.project.tracks[0].events[0].id; app.select([v]); return v; }')
    page.evaluate('(id) => window.sandbox.workspace.eventWindow.open(id, "pancrop")', vid)
    page.wait_for_timeout(500)
    inside = '''() => { const w = document.querySelector('.event-window'), r = w.getBoundingClientRect(), c = w.querySelector('.window-title button[aria-label^="Close"], .window-title button:last-child').getBoundingClientRect();
      return { r: [r.left, r.top, r.right, r.bottom].map(Math.round), vw: innerWidth, vh: innerHeight, inside: r.left >= 0 && r.top >= 0 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5, close: c.right <= innerWidth && c.left >= 0 && c.top >= 0 }; }'''
    # Moved and sized for the large screen, then the window shrinks (a smaller screen, a split view).
    page.evaluate('() => { const w = window.sandbox.workspace.eventWindow.win; w.rect = { left: 700, top: 300, width: 880, height: 640 }; w.apply(); }')
    for size, name in [((1180, 820), 'iPad landscape'), ((820, 1180), 'iPad portrait'), ((1180, 740), 'landscape again')]:
        page.set_viewport_size({'width': size[0], 'height': size[1]})
        page.wait_for_timeout(400)
        g = page.evaluate(inside)
        check(f'L Event FX window after resizing to {name}: inside the screen, close button reachable', g['inside'] and g['close'], json.dumps(g))
    b.close()


def part_t(p, base):
    b, ctx, page, logs = launch(p, 'chromium', 1400, 900)
    editor(page, base)
    page.evaluate(CLIP, ['clipA.mp4'])
    page.evaluate('() => { const app = window.sandbox.app; app.insertAsset(Object.keys(app.project.assets)[0], 0); app.clearSelection(); }')
    dismiss(page)
    st = lambda: page.evaluate('() => { const a = window.sandbox.app; return { t: a.time, active: a.player.active, started: a.player.startedAt, pref: a.prefs.spaceAction, undo: a.history.past.length, dirty: a.project !== a.savedProject }; }')
    seek = lambda t: page.evaluate(f'() => window.sandbox.app.seek({int(t)})')
    playing = lambda: page.wait_for_function('() => window.sandbox.app.player.playing', timeout=8000)
    focus = lambda: page.locator('.timeline-canvas').click(position={'x': 5, 'y': 5})
    focus()
    check('T Space starts as Play/Pause (the 0.3.1 behaviour)', st()['pref'] == 'pause')
    stop = page.locator('.transport button[aria-label^="Stop"]')
    check('T Stop is disabled while nothing plays', stop.is_disabled())
    seek(TPS)
    page.keyboard.press(' ')
    playing()
    page.wait_for_timeout(700)
    page.keyboard.press(' ')
    page.wait_for_timeout(300)
    s1 = st()
    check('T Play/Pause: Space pauses where playback is', not s1['active'] and s1['t'] > TPS * 1.3, s1)
    page.keyboard.press(' ')
    playing()
    check('T Play/Pause: the next start is at the paused position', abs(st()['started'] - s1['t']) < 2)
    page.keyboard.press(' ')
    page.wait_for_timeout(300)
    u0, d0 = st()['undo'], st()['dirty']
    toggle = page.locator('.transport .space-mode')
    toggle.click()
    page.wait_for_timeout(200)
    check('T the transport toggle switches to Play/Stop (pressed state)', st()['pref'] == 'stop' and toggle.get_attribute('aria-pressed') == 'true')
    check('T switching adds no undo step and changes no project', st()['undo'] == u0 and st()['dirty'] == d0)
    focus()
    for start, how in [(2 * TPS, 'Space'), (2 * TPS, 'preview Stop'), (3 * TPS, 'timeline Stop')]:
        seek(start)
        page.keyboard.press(' ')
        playing()
        page.wait_for_timeout(700)
        if how == 'Space':
            page.keyboard.press(' ')
        elif how == 'preview Stop':
            stop.click()
        else:
            page.locator('.timeline-bar button[aria-label^="Stop"]').click()
        page.wait_for_timeout(300)
        s = st()
        check(f'T Play/Stop: {how} stops and returns to where playback started ({start / TPS:.0f} s), not to 0', not s['active'] and s['t'] == start, s)
        focus()
    page.evaluate(f'() => {{ window.sandbox.app.seek({4 * TPS}); window.sandbox.app.stopPlayback(); }}')
    check('T Stop while stopped leaves the cursor', st()['t'] == 4 * TPS)
    for mode in ('stop', 'pause'):
        page.evaluate('(m) => window.sandbox.app.setPref("spaceAction", m)', mode)
        seek(TPS)
        page.keyboard.press(' ')
        page.keyboard.press(' ')
        page.wait_for_timeout(3600)
        s = st()
        check(f'T {mode}: a second Space during the start calls it off (no late start)', not s['active'] and s['t'] == TPS, s)
    page.evaluate('() => window.sandbox.app.setPref("spaceAction", "stop")')
    page.evaluate(f'() => {{ const a = window.sandbox.app; a.setTimeSelection([{TPS}, {2 * TPS}]); a.setLoopPlayback(true); }}')
    for start, expect, name in [(1.5 * TPS, 1.5 * TPS, 'inside the loop'), (5 * TPS, TPS, 'outside the loop (starts at the loop)')]:
        seek(start)
        page.keyboard.press(' ')
        playing()
        page.wait_for_timeout(1200)
        page.keyboard.press(' ')
        page.wait_for_timeout(300)
        check(f'T loop playback {name}: Stop returns to where it started', st()['t'] == int(expect), st())
    page.evaluate('() => { const a = window.sandbox.app; a.setLoopPlayback(false); a.setTimeSelection(null); }')
    seek(7.6 * TPS)
    page.keyboard.press(' ')
    playing()
    page.wait_for_function('() => !window.sandbox.app.player.active', timeout=8000)
    check('T the natural end leaves the cursor at the end (unchanged)', st()['t'] >= int(7.9 * TPS))
    dismiss(page)
    page.locator('.timeline-bar .time-field input').first.focus()
    page.keyboard.press(' ')
    page.wait_for_timeout(600)
    check('T Space typed in a field does not play', not st()['active'])
    page.keyboard.press('Escape')
    page.locator('.quality').focus()
    page.keyboard.press(' ')
    page.wait_for_timeout(600)
    check('T Space on a menu does not play', not st()['active'])
    page.keyboard.press('Escape')
    page.reload()
    page.wait_for_function('() => window.sandbox && window.sandbox.app')
    check('T the mode is kept across a reload', st()['pref'] == 'stop' and page.locator('.transport .space-mode').get_attribute('aria-pressed') == 'true')
    page.evaluate('() => window.sandbox.workspace.settings()')
    page.wait_for_timeout(300)
    page.locator('.settings-search').fill('space')
    page.wait_for_timeout(300)
    sel = page.locator('.settings-window select').first
    check('T Settings shows it', sel.input_value() == 'stop')
    sel.select_option('pause')
    page.wait_for_timeout(300)
    check('T changing it in Settings updates the transport toggle', page.locator('.transport .space-mode').get_attribute('aria-pressed') == 'false')
    check('T no page errors', not [l for l in logs if 'pageerror' in l], str(logs[:3]))
    b.close()


def part_p(p, base):
    for eng, render in [('webkit', False), ('chromium', True)]:
        touch = True
        tag = f'P [{eng}]'
        b, ctx, page, logs = launch(p, eng, 1180, 800, touch)
        editor(page, base, 'touch')
        page.evaluate("() => document.querySelector('.workspace').style.setProperty('--upper-height', '260px')")
        page.evaluate(CLIP, ['clipA.mp4', 'tone.wav'])
        ids = page.evaluate('''() => { const app = window.sandbox.app; const [a, t] = Object.keys(app.project.assets);
          app.insertAsset(a, 0); app.insertAsset(t, 9 * 141120000); app.insertAsset(t, 13 * 141120000);
          return { audio: app.project.tracks.filter((x) => x.type === 'audio').flatMap((x) => x.events).map((e) => e.id),
                   video: app.project.tracks.filter((x) => x.type === 'video').flatMap((x) => x.events).map((e) => ({ id: e.id, json: JSON.stringify(e) })) }; }''')
        A = ids['audio']
        pitches = lambda: page.evaluate(f'(ids) => ids.map((id) => ({events})().find((e) => e.id === id).pitch)', A)
        tap = lambda loc: loc.tap()
        page.evaluate('(ids) => { const a = window.sandbox.app; a.select([ids[1]]); a.applyPitch(300); a.select([ids[0], ids[1]]); }', A)
        dismiss(page)
        btn = page.locator('.timeline-bar .pitch-btn')
        check(f'{tag} the timeline toolbar has Pitch, labelled with touch-sized controls', btn.count() == 1 and btn.locator('.btn-label').is_visible())
        tap(btn)
        page.wait_for_timeout(400)
        win = page.locator('.pitch-window')
        field = win.locator('.pitch-field input')
        check(f'{tag} it opens; a mixed selection shows as such; no field takes the focus (no on-screen keyboard)', win.is_visible() and '2 different pitches' in win.locator('.pitch-info').inner_text() and field.input_value() == '' and page.evaluate('() => document.activeElement.tagName') != 'INPUT')
        u0 = undo(page)
        steps = [('+ 1 st', [100, 400]), ('− 1 cent', [99, 399]), ('+ 1 oct', [1299, 1599]), ('− 1 oct', [99, 399]), ('− 1 st', [-1, 299]), ('+ 1 cent', [0, 300])]
        for label, expect in steps:
            tap(win.locator('button', has_text=label))
            page.wait_for_timeout(150)
            check(f'{tag} {label} moves each selected event from its own pitch', pitches()[:2] == expect, pitches())
        check(f'{tag} one undo step a tap; the unselected event untouched', undo(page) == u0 + len(steps) and pitches()[2] == 0)
        change = lambda text: (field.fill(text), field.evaluate('(e) => e.dispatchEvent(new Event("change"))'), page.wait_for_timeout(150))
        change('-3.25')
        check(f'{tag} a typed negative fractional value sets them all (integer cents)', pitches()[:2] == [-325, -325] and field.input_value() == '-3.25' and '-325 cents' in win.locator('.pitch-cents').inner_text())
        tap(win.locator('.pitch-sign'))
        page.wait_for_timeout(150)
        check(f'{tag} ± changes the sign', pitches()[:2] == [325, 325], pitches())
        u1 = undo(page)
        for bad in ['abc', '', '1..2']:
            change(bad)
            field.evaluate('(e) => e.blur()')
        check(f'{tag} invalid or empty text changes nothing', pitches()[:2] == [325, 325] and undo(page) == u1)
        change('0.004')
        check(f'{tag} 0.004 st is 0 cents (no -0)', pitches()[:2] == [0, 0] and page.evaluate(f'(id) => Object.is(({events})().find((e) => e.id === id).pitch, 0)', A[0]))
        change('30')
        u2 = undo(page)
        tap(win.locator('button', has_text='+ 1 oct'))
        page.wait_for_timeout(150)
        check(f'{tag} values past ±24 st are limited, and a step at the limit adds no undo step', pitches()[:2] == [2400, 2400] and undo(page) == u2)
        tap(win.locator('button', has_text='Reset to 0'))
        page.wait_for_timeout(150)
        page.evaluate('() => window.sandbox.app.undo()')
        page.wait_for_timeout(200)
        check(f'{tag} Reset to 0, then undo: the window follows', pitches()[:2] == [2400, 2400] and field.input_value() == '24')
        page.evaluate('() => window.sandbox.app.redo()')
        page.wait_for_timeout(200)
        check(f'{tag} redo', pitches()[:2] == [0, 0])
        same = page.evaluate(f'(v) => v.every((x) => JSON.stringify(({events})().find((e) => e.id === x.id)) === x.json)', ids['video'])
        check(f'{tag} video events never change', same)
        page.evaluate('(v) => { const a = window.sandbox.app; a.selection = new Set([v[0].id]); a.changed(); }', ids['video'])
        page.wait_for_timeout(300)
        check(f'{tag} a selection without audio is explained and the controls are disabled', 'no audio events' in win.locator('.pitch-info').inner_text() and win.locator('.pitch-steps button').first.is_disabled())
        tap(win.locator('button', has_text='Close'))
        page.evaluate('(ids) => window.sandbox.app.select([ids[2]])', A)
        dismiss(page)
        tap(page.locator('.menubar-item', has_text='Edit'))
        page.wait_for_timeout(300)
        tap(page.locator('.menu .menu-item', has_text='Event Pitch…'))
        page.wait_for_timeout(300)
        check(f'{tag} Edit › Event Pitch… opens it for the selected event', '1 audio event' in page.locator('.pitch-info').inner_text())
        tap(page.locator('.pitch-window button', has_text='+ 1 st'))
        tap(page.locator('.pitch-window button', has_text='+ 1 st'))
        check(f'{tag} two taps: +2 st on that event alone', pitches() == [0, 0, 200], pitches())
        tap(page.locator('.pitch-window button', has_text='Close'))
        page.locator('.timeline-canvas').focus()
        for k in ('Equal', 'Shift+Equal', 'Control+Minus'):
            page.keyboard.press(k)
        check(f'{tag} the = / Shift+= / Ctrl+− keys are unchanged', pitches()[2] == 1499, pitches())
        page.keyboard.press('Control+Shift+Equal')
        check(f'{tag} Ctrl+Shift+= resets', pitches()[2] == 0)
        if render:
            page.evaluate('(ids) => { const a = window.sandbox.app; a.select([ids[2]]); a.applyPitch(700); a.setTimeSelection([13 * 141120000, 16 * 141120000]); }', A)
            dismiss(page)
            page.evaluate("async () => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle('v032 pitch.mp4', { create: true }); window.showSaveFilePicker = async () => h; }")
            page.locator('.render-btn').click()
            page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
            page.locator('.dialog select[aria-label="Range"]').select_option(index=1)
            page.locator('.dialog button.primary').click()
            page.wait_for_function("() => !document.querySelector('.dialog')", timeout=600_000)
            data = page.evaluate("async () => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle('v032 pitch.mp4')).getFile(); const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }")
            out = os.path.join(OUT, 'v032 pitch.mp4')
            open(out, 'wb').write(base64.b64decode(data))
            import numpy as np
            x = np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-i', out, '-f', 'f32le', '-ac', '1', '-ar', '48000', '-'], capture_output=True).stdout, np.float32)
            seg = x[int(0.5 * 48000):int(2.5 * 48000)]
            zc = np.where((seg[:-1] < 0) & (seg[1:] >= 0))[0]
            f = 48000 / np.mean(np.diff(zc + seg[zc] / (seg[zc] - seg[zc + 1])))
            expect = 220 * 2 ** (7 / 12)
            act = np.where(np.abs(x) > 0.01)[0]
            check(f'{tag} the render has the tone 7 semitones up', abs(1200 * np.log2(f / expect)) < 3, f'{f:.2f} Hz, expected {expect:.2f}')
            check(f'{tag} with its position and length unchanged', len(act) and act[0] / 48000 < 0.03 and abs(act[-1] / 48000 - 3.0) < 0.04, f'{act[0] / 48000:.3f}–{act[-1] / 48000:.3f} s')
            ok = page.evaluate('''async () => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle('v032 pitch.sbx', { create: true });
              window.showSaveFilePicker = async () => h; await window.sandbox.workspace.save(true); window.showOpenFilePicker = async () => [h]; return await window.sandbox.workspace.open(); }''')
            page.wait_for_timeout(800)
            check(f'{tag} saved and reopened, the pitches are kept', ok and pitches() == [0, 0, 700], pitches())
        page.screenshot(path=os.path.join(OUT, f'v032 P {eng}.png'))
        check(f'{tag} no page errors', not [l for l in logs if 'pageerror' in l], str(logs[:3]))
        b.close()


def part_o(p, base):
    for eng in engines(['webkit', 'firefox', 'chromium']):
        tag = f'O [{eng}]'
        touch = eng != 'firefox'
        tap = (lambda loc: loc.tap()) if touch else (lambda loc: loc.click())
        b, ctx, page, logs = launch(p, eng, 1180, 740, touch)
        editor(page, base, 'touch')
        page.evaluate(CLIP, ['clipA.mp4'])
        ids = page.evaluate('() => { const app = window.sandbox.app; app.insertAsset(Object.keys(app.project.assets)[0], 0); return { v: app.project.tracks[0].events[0].id, au: app.project.tracks.find((t) => t.type === "audio").events[0].id }; }')
        dismiss(page)
        fx = lambda id: page.evaluate(f'(id) => (({events})().find((e) => e.id === id).effects ?? []).map((f) => ({{ kind: f.kind, params: f.params }}))', id)
        close = lambda: page.evaluate('() => { const w = window.sandbox.workspace; w.eventWindow.isOpen && w.eventWindow.close(); w.chainWindow.isOpen && w.chainWindow.close(); for (const n of [...window.sandbox.app.notices]) window.sandbox.app.dismiss(n.id); }')
        sel = lambda: page.evaluate('(id) => window.sandbox.app.select([id])', ids['v'])
        sel()
        tap(page.locator('.tab', has_text='Video FX'))
        page.wait_for_timeout(600)
        org = page.locator('.organizer[data-type="video-fx"]')
        geo = lambda: page.evaluate('''() => { const o = document.querySelector('.organizer[data-type="video-fx"]'); const r = (s) => { const e = o.querySelector(s); if (!e || e.hidden) return null; const b = e.getBoundingClientRect(); return { top: Math.round(b.top), h: Math.round(b.height), bottom: Math.round(b.bottom) }; };
          const ob = o.getBoundingClientRect(); return { org: { top: Math.round(ob.top), h: Math.round(ob.height), bottom: Math.round(ob.bottom) }, main: r('.org-main'), desc: r('.org-desc'), foot: r('.org-foot') }; }''')
        g0 = geo()
        check(f'{tag} in an iPad-sized pane the list and presets keep their room and the Apply row shows', g0['main']['h'] >= 132 and g0['foot']['bottom'] <= g0['org']['bottom'] + 1, json.dumps(g0))
        tiles = org.locator('.org-preset')
        k = 2 if tiles.count() > 2 else 1
        name = tiles.nth(k).locator('.org-preset-name').inner_text()
        tap(tiles.nth(k))
        page.wait_for_timeout(200)
        check(f'{tag} a tap chooses a preset (marked, named in the Apply row) and applies nothing', 'on' in tiles.nth(k).get_attribute('class') and name in org.locator('.org-foot').inner_text() and fx(ids['v']) == [])
        u0 = undo(page)
        tap(org.locator('.org-foot button', has_text='Apply'))
        page.wait_for_timeout(300)
        close()
        first = fx(ids['v'])
        check(f'{tag} Apply applies the chosen preset once (one undo step)', len(first) == 1 and undo(page) == u0 + 1)
        sel()
        tiles.nth(k).dblclick()
        page.wait_for_timeout(300)
        close()
        check(f'{tag} with the settings a double-click on that tile gives', fx(ids['v'])[1] == first[0])
        sel()
        tiles.nth(0).dblclick()
        page.wait_for_timeout(300)
        close()
        check(f'{tag} and not the first preset\'s', fx(ids['v'])[2] != first[0])
        sel()
        tap(tiles.nth(k))
        page.wait_for_timeout(200)
        plus = org.locator('.org-item.on .org-add')
        check(f'{tag} the chosen row\'s + names the chosen preset', name in (plus.get_attribute('aria-label') or ''))
        tap(plus)
        page.wait_for_timeout(300)
        close()
        check(f'{tag} + applies the chosen preset once', len(fx(ids['v'])) == 4 and fx(ids['v'])[3] == first[0])
        for loc, what in [(org.locator('.org-item.on .org-add'), '+'), (org.locator('.org-foot button', has_text='Apply'), 'Apply')]:
            sel()
            n = len(fx(ids['v']))
            loc.dblclick()
            page.wait_for_timeout(300)
            close()
            check(f'{tag} a double-click on {what} applies once', len(fx(ids['v'])) == n + 1)
        page.evaluate('() => window.sandbox.app.clearSelection()')
        u1 = undo(page)
        tap(org.locator('.org-foot button', has_text='Apply'))
        page.wait_for_timeout(300)
        check(f'{tag} with nothing selected Apply warns and changes nothing', undo(page) == u1 and 'Select' in page.evaluate('() => window.sandbox.app.notices.map((n) => n.text).join()'))
        close()
        page.evaluate('(id) => window.sandbox.app.select([id])', ids['au'])
        tap(page.locator('.tab', has_text='Audio FX'))
        page.wait_for_timeout(500)
        ao = page.locator('.organizer[data-type="audio-fx"]')
        tap(ao.locator('.org-item').nth(0))
        tap(ao.locator('.org-preset').nth(1))
        tap(ao.locator('.org-foot button', has_text='Apply'))
        page.wait_for_timeout(300)
        pitch = page.evaluate(f'(id) => ({events})().find((e) => e.id === id).pitch', ids['au'])
        check(f'{tag} Audio FX › Event Pitch: the chosen preset sets the event\'s own pitch, no effect added', pitch != 0 and fx(ids['au']) == [], pitch)
        tap(ao.locator('.org-item').nth(1))
        tap(ao.locator('.org-preset').nth(1))
        tap(ao.locator('.org-foot button', has_text='Apply'))
        page.wait_for_timeout(300)
        close()
        page.evaluate('(id) => window.sandbox.app.select([id])', ids['au'])
        ao.locator('.org-preset').nth(0).dblclick()
        page.wait_for_timeout(300)
        close()
        both = fx(ids['au'])
        check(f'{tag} Audio FX: the chosen second preset, not the first', len(both) == 2 and both[0]['kind'] == both[1]['kind'] and both[0]['params'] != both[1]['params'])
        tap(page.locator('.tab', has_text='Video FX'))
        page.wait_for_timeout(300)
        tap(org.locator('.org-more'))
        tap(page.locator('.menu .menu-item', has_text='Show Descriptions'))
        page.wait_for_timeout(600)
        g1 = geo()
        check(f'{tag} Show Descriptions off: hidden, the list takes the room, Apply stays', g1['desc'] is None and g1['foot'] and g1['main']['bottom'] >= g1['foot']['top'] - 2 and g1['main']['h'] > g0['main']['h'] + 20, json.dumps(g1))
        org.locator('.org-search').fill('glowing phosphors')
        page.wait_for_timeout(300)
        check(f'{tag} search still reads the hidden descriptions', org.locator('.org-item').count() >= 1)
        org.locator('.org-search').fill('')
        page.reload()
        page.wait_for_function('() => window.sandbox && window.sandbox.app')
        tap(page.locator('.tab', has_text='Video FX'))
        page.wait_for_timeout(400)
        check(f'{tag} kept across a reload', page.evaluate("() => document.querySelector('.organizer[data-type=\"video-fx\"] .org-desc').hidden"))
        page.evaluate('() => window.sandbox.workspace.settings()')
        page.wait_for_timeout(300)
        page.locator('.settings-search').fill('description')
        page.wait_for_timeout(300)
        box = page.locator('.settings-window input[type=checkbox]').first
        check(f'{tag} Settings shows it off', not box.is_checked())
        box.click()
        page.wait_for_timeout(200)
        check(f'{tag} turning it on in Settings shows them again', page.evaluate("() => !document.querySelector('.organizer[data-type=\"video-fx\"] .org-desc').hidden"))
        check(f'{tag} no page errors', not [l for l in logs if 'pageerror' in l], str(logs[:3]))
        b.close()


HEVC = ['control-h264.mp4', 'hevc-main-hvc1.mp4', 'hevc-main-hev1.mp4', 'hevc-main10-hvc1.mp4', 'hevc-main.mkv']
PICK = """async (n) => { const f = new File([await (await fetch('/test-media/' + n)).blob()], n.split('/').pop(), { lastModified: 1700000000000 });
  window.showOpenFilePicker = async () => [{ getFile: async () => f, kind: 'file', name: n }]; }"""


def part_h(p, base):
    if not all(os.path.exists(os.path.join(harness.MEDIA, 'hevc', f)) for f in HEVC):
        print('SKIP H: no HEVC fixtures (make_media.sh needs an ffmpeg with libx265)', flush=True)
        return
    for eng in engines(['chromium', 'webkit', 'firefox']):
        b, ctx, page, logs = launch(p, eng, 1280, 800)
        editor(page, base)
        says = page.evaluate("async () => { try { return (await VideoDecoder.isConfigSupported({ codec: 'hvc1.1.6.L93.B0', codedWidth: 640, codedHeight: 360 })).supported; } catch { return false; } }")
        print(f'H [{eng} {b.version}] WebCodecs says HEVC Main 640×360: {says}', flush=True)
        for f in HEVC:
            r = page.evaluate('''async (n) => { const app = window.sandbox.app; for (const x of [...app.notices]) app.dismiss(x.id);
              const ids = await app.importFiles([new File([await (await fetch('/test-media/hevc/' + n)).blob()], n)]); const a = ids[0] && app.project.assets[ids[0]];
              return { kind: a?.kind ?? null, video: a?.video?.codec ?? null, notes: app.notices.filter((x) => x.kind !== 'info').map((x) => x.text), id: a?.id ?? null }; }''', f)
            hevc = f != 'control-h264.mp4'
            if not hevc or says:
                drawn = page.evaluate('''async (id) => { const app = window.sandbox.app; app.edit('clear', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: [] })) })); app.insertAsset(id, 0); app.player.resetStats(); app.seek(141120000); await new Promise((r) => setTimeout(r, 2500)); return app.player.stats; }''', r['id'])
                check(f'H [{eng}] {f}: imported whole and a frame is drawn', r['video'] and r['kind'] == 'video' and drawn['rendered'] >= 1 and drawn['failed'] == 0, json.dumps({**r, 'stats': drawn}))
            else:
                check(f'H [{eng}] {f}: imported as sound only, and the message names the codec and profile and what to do', r['kind'] == 'audio' and any('only its sound can be used' in n and 'HEVC (H.265)' in n and 'H.264' in n for n in r['notes']), json.dumps(r))
        if not says:
            page.evaluate("() => window.sandbox.app.newProject()")
            page.evaluate(CLIP, ['hevc/control-h264.mp4'])
            aid = page.evaluate('() => { const app = window.sandbox.app; const id = Object.keys(app.project.assets)[0]; app.insertAsset(id, 0); return id; }')
            dismiss(page)
            before, u0 = page.evaluate('() => JSON.stringify(window.sandbox.app.project)'), undo(page)
            page.evaluate(PICK, 'hevc/hevc-main10-hvc1.mp4')
            page.locator('.media-item').first.click(button='right')
            page.locator('.menu .menu-item', has_text='Replace').first.click()
            page.wait_for_timeout(1500)
            dlg = page.locator('.dialog')
            check(f'H [{eng}] Replace Media names what cannot be decoded and refuses', 'cannot decode the HEVC (H.265) Main 10' in dlg.inner_text() and dlg.locator('button', has_text='Replace').first.is_disabled())
            dlg.locator('button', has_text='Cancel').click()
            page.wait_for_timeout(300)
            check(f'H [{eng}] Cancel leaves the project and the history', page.evaluate('() => JSON.stringify(window.sandbox.app.project)') == before and undo(page) == u0)
            page.evaluate(PICK, 'clipA.mp4')
            page.locator('.media-item').first.click(button='right')
            page.locator('.menu .menu-item', has_text='Replace').first.click()
            page.wait_for_timeout(1500)
            page.locator('.dialog button', has_text='Replace').first.click()
            page.wait_for_timeout(800)
            check(f'H [{eng}] a retry with a usable file replaces it (one undo step)', page.evaluate('(id) => window.sandbox.app.project.assets[id].name', aid) == 'clipA.mp4' and undo(page) == u0 + 1)
            rs = page.evaluate('''async () => { const app = window.sandbox.app; const id = Object.keys(app.project.assets)[0];
              app.edit('unresolve', (p) => ({ ...p, assets: { ...p.assets, [id]: { ...p.assets[id], unresolved: true, fingerprint: '' } } }));
              for (const n of [...app.notices]) app.dismiss(n.id);
              const ok = await app.relink(app.project.assets[id], new File([await (await fetch('/test-media/hevc/hevc-main-hvc1.mp4')).blob()], 'hevc-main-hvc1.mp4'));
              return { ok, notes: app.notices.map((n) => n.text) }; }''')
            check(f'H [{eng}] a VEGAS entry offered that file is refused, saying why', not rs['ok'] and any('cannot decode its HEVC' in n for n in rs['notes']), json.dumps(rs)[:300])
        check(f'H [{eng}] no page errors', not [l for l in logs if 'pageerror' in l], str(logs[:3]))
        b.close()


def main():
    if not os.path.exists(os.path.join(harness.DIST, 'editor', 'index.html')):
        sys.exit('Build first (npm run build).')
    srv = harness.serve()
    base = f'http://127.0.0.1:{srv.server_port}'
    with sync_playwright() as p:
        for name, part in [('R', part_r), ('G', part_g), ('L', part_l), ('T', part_t), ('P', part_p), ('O', part_o), ('H', part_h)]:
            if ONLY and name not in ONLY:
                continue
            try:
                part(p, base)
            except Exception as e:
                check(f'{name} ran to the end', False, f'{type(e).__name__}: {e}'[:400])
    srv.shutdown()
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed', flush=True)
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
