"""SandBox 0.3.3: the Edit and Selection tools, by finger and by mouse, through the real interface.

N  Normal touch (Chrome touch events): a tap selects (its group too) and sets the range anchor a click sets; one
   finger on empty rows or on an unselected event scrolls and edits nothing; a finger that goes and comes back is
   no tap; a selected event moves by finger (one undo step); double tap and long press still work.
A  Selection Tool taps and drags (Chrome touch events; WebKit taps in part I): one finger moved across events
   selects them, with no mode to choose; events added and removed across tracks with their groups, quick taps,
   an edge, a fade handle and the FX button select instead of editing, the count.
R  Range: first and last taps, both directions, across tracks, Add and Replace, a repeated last event, an empty
   place on a track, New start, Clear; a moved and a deleted track. Each result is compared with Shift+click and
   Ctrl+Shift+click by mouse on the same project.
B  The box: from an event and from empty rows, replace and add, a box that grows and shrinks, after a pinch zoom and
   a two-finger scroll to an offscreen event, compared with the mouse band; nothing edited.
C  Navigation and cancelling: one finger from a selected event draws a box (it neither moves nor scrolls), pinch
   and two-finger scrolling, a second finger, touchcancel, Esc, a density change and a new project in the middle
   of a box; Esc goes back to the Edit Tool; a long press adds to the selection and its
   lift is no tap; the tap that closes a menu is no tap; quick double taps open nothing.
G  Grouping: grouped audio and video together, Ignore Event Grouping, the band's events as they are, the count.
E  Selection to edit (fingers only): back to the Edit Tool, the selection is kept; a finger moves it; Delete, Duplicate, Group,
   Ungroup, Split, Event Pitch and Video FX act on exactly those events; undo, redo, save and reopen.
D  Desktop (mouse, compact): the toolbar keeps one row; with the tool off, click, Ctrl+click, Shift+click, the
   band, Ctrl+band, moving, the context menu and double-click are as before; Edit › Edit Tool, Selection Tool
   and Clear Selection; with the Selection Tool, clicks toggle and a drag from an event draws a box.
I  Interface (WebKit taps): iPad-sized landscape and portrait with touch controls, a constrained compact window
   (a trackpad connected) used by finger, a custom accent: labels, sizes, the count, nothing off screen, the
   toolbar's rows, the Edit Tool always reachable.
P  Pure selection: after the selection-only parts the project is the same object, with no undo step, not dirty,
   and the preferences unchanged.
S  Color Corrector (Secondary), VEGAS's: the window laid out as VEGAS's Custom tab (wide, and stacked when narrow),
   VEGAS's digits and slider ranges; the wheel by mouse (Esc gives up a drag, double-click resets) and by keyboard;
   typed values; the eyedroppers and Select effect range on the Video Preview (a click, a rectangle, black, Esc,
   the same button again) read the picture as it enters the effect, for Event, Track and Output FX, studio levels'
   values unspread; by finger the same; a preset; saved and reopened; 0.2.4's version upgraded in its window; and
   X Goes Crazy.veg's Secondary imported into it.

python3 tests/e2e/check_v033.py [--only=N,A,R,B,C,G,E,D,I,S]

Run `npm run build` and `tests/e2e/make_media.sh` first. WebKit is Playwright's own build. Chrome's touch
events (CDP) and WebKit's taps go through the browsers' real pointer-event paths, but they are synthetic input
in Linux engines: they say nothing about an iPad's Safari, which the owner checks by hand.
"""
import json, os, sys
import harness
from check_v024 import check, results
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1].split(',') for a in sys.argv if a.startswith('--only=')), None)
OUT = harness.OUT
S = 141120000

FIXTURE = '''async () => {
  const s = window.sandbox, app = s.app;
  if (app.project.tracks.some((t) => t.events.length)) app.newProject();
  const names = ['clipA.mp4', 'tone.wav', 'onesec.mp4'];
  if (Object.keys(app.project.assets).length < 3) {
    const files = await Promise.all(names.map(async (n) => new File([await (await fetch('/test-media/' + n)).blob()], n)));
    await app.importFiles(files);
  }
  for (const n of [...app.notices]) app.dismiss(n.id);
  const asset = (n) => Object.values(app.project.assets).find((a) => a.name === n).id;
  app.edit('fixture', (p) => s.edit.addTrack(p, 'video', 1).project);
  app.edit('fixture', (p) => s.edit.addTrack(p, 'audio').project);
  const [V1, V2, A1, A2] = app.project.tracks.map((t) => t.id);
  const put = (n, sec, v, a) => app.insertAsset(asset(n), Math.round(sec * 141120000), v, a);
  put('clipA.mp4', 0, V1, A1); put('tone.wav', 10, null, A1); put('tone.wav', 14, null, A2);
  put('onesec.mp4', 20, V2, A2); put('onesec.mp4', 21, V2, A2);
  put('onesec.mp4', 30, V1, A1); put('onesec.mp4', 30.5, V1, A1);
  put('tone.wav', 90, null, A2);
  const at = (track, sec) => app.project.tracks.find((t) => t.id === track).events.find((e) => Math.abs(e.start - sec * 141120000) < 2).id;
  const ids = { VA: at(V1, 0), AA: at(A1, 0), T1: at(A1, 10), T2: at(A2, 14), S1: at(V2, 20), S1a: at(A2, 20), S2: at(V2, 21), S2a: at(A2, 21),
    O1: at(V1, 30), O1a: at(A1, 30), O2: at(V1, 30.5), O2a: at(A1, 30.5), F: at(A2, 90) };
  for (const n of [...app.notices]) app.dismiss(n.id);
  s.workspace.timeline.setTimelineTool('edit');
  app.clearSelection(); app.selectionAnchor = null; app.seek(0);
  s.workspace.timeline.setVisible(36);
  window.__p0 = app.project; window.__u0 = app.history.past.length; window.__d0 = app.dirty;
  window.__prefs0 = JSON.stringify(app.prefs);
  return { ids, tracks: { V1, V2, A1, A2 } };
}'''

BOXES = '''() => { const tl = window.sandbox.workspace.timeline, app = window.sandbox.app;
  const r = document.querySelector('.timeline-canvas').getBoundingClientRect(); const out = {};
  for (const t of app.project.tracks) for (const e of t.events) { const b = tl.eventBox(e.id); if (b) out[e.id] = { x0: r.left + b.x0, x1: r.left + b.x1, y: r.top + b.y, h: b.h,
    cx: r.left + (b.x0 + b.x1) / 2, cy: r.top + b.y + b.h * 0.62, buttons: b.buttons.map((q) => ({ which: q.which, x: r.left + q.x + q.w / 2, y: r.top + q.y + q.h / 2 })) }; }
  return out; }'''
ROWS = '''() => { const tl = window.sandbox.workspace.timeline, app = window.sandbox.app; const r = document.querySelector('.timeline-canvas').getBoundingClientRect();
  return Object.fromEntries(app.project.tracks.map((t) => { const q = tl.trackRow(t.id); return [t.id, { top: r.top + q.y, h: q.h, x0: r.left + q.x0, pps: q.pxPerSecond }]; })); }'''
STATE = '''() => { const a = window.sandbox.app, tl = window.sandbox.workspace.timeline;
  return { sel: [...a.selection].sort(), anchor: a.selectionAnchor, tool: tl.timelineTool, add: tl.selectAdd, range: tl.rangeTaps, undo: a.history.past.length, inTx: a.history.inTransaction,
    same: a.project === window.__p0, dirty: a.dirty, time: a.time, win: !!window.sandbox.workspace.eventWindow.isOpen, menu: !!document.querySelector('.menu') }; }'''
SCROLL = '() => { const tl = window.sandbox.workspace.timeline; return { t: tl.scrollT, y: tl.scrollY, pps: tl.pxPerSecond }; }'
COUNT = "() => { const c = document.querySelector('.tool-btn .select-count'); return c.hidden ? 0 : Number(c.textContent); }"
CENTER = "() => { const r = document.querySelector('.timeline-canvas').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r.right]; }"


def chromium(p, width=1280, height=900, touch=True):
    b = p.chromium.launch(executable_path=harness.CHROME, args=['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'])
    ctx = b.new_context(viewport={'width': width, 'height': height}, has_touch=touch)
    page = ctx.new_page()
    logs = []
    page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
    return b, ctx, page, logs


def editor(page, base, density, upper='230px'):
    page.goto(base + '/editor/')
    page.wait_for_function('() => window.sandbox && window.sandbox.app', timeout=30000)
    page.evaluate('(d) => window.sandbox.app.setPref("density", d)', density)
    page.evaluate("(h) => document.querySelector('.workspace').style.setProperty('--upper-height', h)", upper)
    page.wait_for_timeout(300)
    fx = page.evaluate(FIXTURE)
    page.wait_for_timeout(400)
    return fx['ids'], fx['tracks']


class Fingers:
    """Chrome's touch events (CDP): real pointer events of type touch, one or two fingers."""
    def __init__(self, ctx, page):
        self.cdp = ctx.new_cdp_session(page)
        self.page = page

    def send(self, kind, pts):
        self.cdp.send('Input.dispatchTouchEvent', {'type': kind, 'touchPoints': [{'x': x, 'y': y, 'id': i + 1} for i, (x, y) in enumerate(pts)]})

    def tap(self, x, y, hold=40, after=70):
        self.send('touchStart', [(x, y)])
        self.page.wait_for_timeout(hold)
        self.send('touchEnd', [])
        self.page.wait_for_timeout(after)

    def el(self, locator, after=120):
        # (0.3.4: the Edit menu has more commands than a tablet's height, as a finger would scroll it.)
        locator.scroll_into_view_if_needed()
        b = locator.bounding_box()
        self.tap(b['x'] + b['width'] / 2, b['y'] + b['height'] / 2, after=after)

    # Chrome's synthetic gestures drop a tap that follows a drag within a few hundred ms (as after a fling):
    # the drags rest before the next touch.
    def path(self, pts, steps=8, lift=True, after=500):
        """One finger through `pts`; with lift=False it stays down at the last point."""
        self.send('touchStart', [pts[0]])
        cur = pts[0]
        for nxt in pts[1:]:
            for k in range(1, steps + 1):
                self.send('touchMove', [(cur[0] + (nxt[0] - cur[0]) * k / steps, cur[1] + (nxt[1] - cur[1]) * k / steps)])
                self.page.wait_for_timeout(10)
            cur = nxt
        if lift:
            self.send('touchEnd', [])
            self.page.wait_for_timeout(after)
        return cur

    def two(self, a0, b0, a1, b1, steps=8, after=500):
        """Two fingers from a0, b0 to a1, b1, then both lifted."""
        self.send('touchStart', [a0])
        self.send('touchStart', [a0, b0])
        for k in range(1, steps + 1):
            f = k / steps
            self.send('touchMove', [(a0[0] + (a1[0] - a0[0]) * f, a0[1] + (a1[1] - a0[1]) * f), (b0[0] + (b1[0] - b0[0]) * f, b0[1] + (b1[1] - b0[1]) * f)])
            self.page.wait_for_timeout(12)
        self.send('touchEnd', [])
        self.page.wait_for_timeout(after)


def st(page):
    return page.evaluate(STATE)


def sel(page):
    return page.evaluate('() => [...window.sandbox.app.selection].sort()')


def names(ids, chosen):
    inv = {v: k for k, v in ids.items()}
    return sorted(inv.get(i, i) for i in chosen)


def pt(rows, track, sec, frac=0.62):
    r = rows[track]
    return (r['x0'] + sec * r['pps'], r['top'] + r['h'] * frac)


def tool(page, fingers, name):
    """The Selection Tool by finger (the toolbar's Select), with Range on for 'range' and off for 'tap' and 'box'
    (a drag is a box either way)."""
    if st(page)['tool'] != 'select':
        fingers.el(page.locator('.timeline-bar .tool-btn', has_text='Select'))
    if st(page)['range'] != (name == 'range'):
        fingers.el(page.locator('.select-tool button', has_text='Range'))


def edit_tool(page, fingers):
    fingers.el(page.locator('.timeline-bar .tool-btn', has_text='Edit'))


def set_add(page, fingers, on):
    if st(page)['add'] != on:
        fingers.el(page.locator('.select-tool button', has_text='Add'))


def clear(page, fingers):
    fingers.el(page.locator('.select-tool button', has_text='Clear'))


def desktop(page, steps):
    """The same choices by mouse with the tool off: [(modifiers, point)] clicks or [(modifiers, (a, b))] drags."""
    page.evaluate('() => { const a = window.sandbox.app; window.sandbox.workspace.timeline.setTimelineTool("edit"); a.clearSelection(); a.selectionAnchor = null; }')
    page.wait_for_timeout(80)
    for mods, where in steps:
        for m in mods:
            page.keyboard.down(m)
        if isinstance(where[0], tuple):
            (x0, y0), (x1, y1) = where
            page.mouse.move(x0, y0)
            page.mouse.down()
            for k in range(1, 9):
                page.mouse.move(x0 + (x1 - x0) * k / 8, y0 + (y1 - y0) * k / 8)
            page.mouse.up()
        else:
            page.mouse.click(*where)
        for m in reversed(mods):
            page.keyboard.up(m)
        # Never two clicks at one place within a double-click's time.
        page.wait_for_timeout(650)
    return sel(page)


def pure(page, tag):
    s = st(page)
    prefs = page.evaluate('() => JSON.stringify(window.sandbox.app.prefs) === window.__prefs0')
    check(f'P [{tag}] selection only: the same project object, no undo step, not dirty, preferences unchanged, no transaction open',
          s['same'] and s['undo'] == page.evaluate('() => window.__u0') and s['dirty'] == page.evaluate('() => window.__d0') and prefs and not s['inTx'], json.dumps({k: s[k] for k in ('same', 'undo', 'dirty', 'inTx')}))


def part_n(p, base):
    b, ctx, page, logs = chromium(p)
    ids, tr = editor(page, base, 'touch')
    f = Fingers(ctx, page)
    bx, rows = page.evaluate(BOXES), page.evaluate(ROWS)
    pressed = page.evaluate("() => [...document.querySelectorAll('.timeline-bar .tool-btn')].map((b) => [b.querySelector('.btn-label').textContent, b.getAttribute('aria-pressed')])")
    check('N the toolbar offers the Edit and Selection tools, Edit in use', pressed == [['Edit', 'true'], ['Select', 'false']] and st(page)['tool'] == 'edit', str(pressed))
    f.tap(bx[ids['VA']]['cx'], bx[ids['VA']]['cy'])
    s = st(page)
    check('N a tap on an unselected event selects it and its group', names(ids, s['sel']) == ['AA', 'VA'], str(names(ids, s['sel'])))
    check('N the tap sets the range anchor a click sets (its track and span)', s['anchor'] and s['anchor']['trackId'] == tr['V1'] and s['anchor']['start'] == 0 and s['anchor']['end'] == 8 * S, json.dumps(s['anchor']))
    # Shift+click by mouse after that tap ranges from it, as after a click.
    page.keyboard.down('Shift')
    page.mouse.click(bx[ids['T1']]['cx'], bx[ids['T1']]['cy'])
    page.keyboard.up('Shift')
    page.wait_for_timeout(120)
    after_touch = sel(page)
    want = desktop(page, [([], (bx[ids['VA']]['cx'], bx[ids['VA']]['cy'])), (['Shift'], (bx[ids['T1']]['cx'], bx[ids['T1']]['cy']))])
    check('N Shift+click after a tap selects what it selects after a click', after_touch == want, f'{names(ids, after_touch)} vs {names(ids, want)}')
    page.evaluate('() => { const a = window.sandbox.app; a.clearSelection(); a.selectionAnchor = null; }')
    s0 = page.evaluate(SCROLL)
    e0 = pt(rows, tr['V2'], 4)
    f.path([e0, (e0[0] - 160, e0[1] - 30)])
    s1, s = page.evaluate(SCROLL), st(page)
    check('N one finger on empty rows scrolls the timeline and edits nothing', s1['t'] > s0['t'] and s['same'] and not s['sel'], json.dumps([s0, s1]))
    page.evaluate('() => { const tl = window.sandbox.workspace.timeline; tl.scrollT = 0; tl.scrollY = 0; tl.draw(); }')
    page.wait_for_timeout(80)
    bx = page.evaluate(BOXES)
    t1 = bx[ids['T1']]
    f.path([(t1['cx'], t1['cy']), (t1['cx'] - 150, t1['cy'])])
    s = st(page)
    check('N one finger from an unselected event scrolls; the event stays where it was', s['same'] and not s['sel'] and page.evaluate(SCROLL)['t'] > 0)
    page.evaluate('() => { const tl = window.sandbox.workspace.timeline; tl.scrollT = 0; tl.draw(); }')
    page.wait_for_timeout(80)
    bx = page.evaluate(BOXES)
    t1 = bx[ids['T1']]
    time0 = st(page)['time']
    f.path([(t1['cx'], t1['cy']), (t1['cx'] + 40, t1['cy']), (t1['cx'] + 2, t1['cy'])])
    s = st(page)
    check('N a finger that went 40 px and came back is no tap: nothing selected, the cursor stays', not s['sel'] and s['time'] == time0 and s['same'], json.dumps({'sel': s['sel'], 't': [time0, s['time']]}))
    page.evaluate('() => { const tl = window.sandbox.workspace.timeline; tl.scrollT = 0; tl.draw(); }')
    page.wait_for_timeout(80)
    bx = page.evaluate(BOXES)
    f.tap(bx[ids['T1']]['cx'], bx[ids['T1']]['cy'])
    page.wait_for_timeout(450)
    u0 = st(page)['undo']
    t1 = bx[ids['T1']]
    f.path([(t1['cx'], t1['cy']), (t1['cx'] + rows[tr['A1']]['pps'] * 2, t1['cy'])], steps=10)
    moved = page.evaluate('(id) => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === id).start', ids['T1'])
    s = st(page)
    check('N a finger on a selected event moves it (one undo step)', moved > 10 * S + S and s['undo'] == u0 + 1 and not s['inTx'], f'{moved / S:.3f} s')
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(450)
    bx = page.evaluate(BOXES)
    va = bx[ids['VA']]
    f.tap(va['cx'], va['cy'], after=60)
    f.tap(va['cx'], va['cy'], after=400)
    check('N a double tap still opens the event\'s effects', st(page)['win'])
    page.evaluate('() => window.sandbox.workspace.eventWindow.close()')
    page.wait_for_timeout(450)
    f.send('touchStart', [(va['cx'], va['cy'])])
    page.wait_for_timeout(800)
    f.send('touchEnd', [])
    page.wait_for_timeout(200)
    check('N a long press still opens the event menu', st(page)['menu'])
    page.keyboard.press('Escape')
    check('N no page errors', not logs, str(logs[:3]))
    b.close()


def part_a(p, base):
    b, ctx, page, logs = chromium(p)
    ids, tr = editor(page, base, 'touch')
    f = Fingers(ctx, page)
    tool(page, f, 'tap')
    s = st(page)
    check('A Select switches to the Selection Tool, Range off and Add on; the selection and the project stay', s['tool'] == 'select' and not s['range'] and s['add'] and s['same'] and not s['sel'])
    # One finger moved around the events selects them: no mode to choose first.
    rows = page.evaluate(ROWS)
    f.path([pt(rows, tr['V1'], 9), pt(rows, tr['A1'], 13.5), pt(rows, tr['A2'], 15)])
    s = st(page)
    check('A one finger moved across events selects them, from anywhere; nothing moves', names(ids, s['sel']) == ['T1', 'T2'] and s['same'], str(names(ids, s['sel'])))
    clear(page, f)
    bx = page.evaluate(BOXES)
    for k in ['VA', 'T1', 'S1']:
        f.tap(bx[ids[k]]['cx'], bx[ids[k]]['cy'])
    s = st(page)
    check('A taps on three events on three tracks select them all (with their groups)', names(ids, s['sel']) == ['AA', 'S1', 'S1a', 'T1', 'VA'], str(names(ids, s['sel'])))
    check('A the count shows the selected events, groups included', page.evaluate(COUNT) == len(s['sel']) == 5, str(page.evaluate(COUNT)))
    f.tap(bx[ids['T1']]['cx'], bx[ids['T1']]['cy'])
    s = st(page)
    check('A a second tap takes an event out again; the others stay', names(ids, s['sel']) == ['AA', 'S1', 'S1a', 'VA'], str(names(ids, s['sel'])))
    s2 = bx[ids['S2']]
    f.tap(s2['cx'], s2['cy'], hold=30, after=30)
    f.tap(s2['cx'], s2['cy'], hold=30, after=500)
    s = st(page)
    check('A two quick taps add and take out (no double-click: no window, no edit)', names(ids, s['sel']) == ['AA', 'S1', 'S1a', 'VA'] and not s['win'] and s['same'], json.dumps({'sel': names(ids, s['sel']), 'win': s['win']}))
    t2 = bx[ids['T2']]
    fx = [q for q in t2['buttons'] if q['which'] == 'fx']
    f.tap(fx[0]['x'], fx[0]['y'], after=400)
    s = st(page)
    check('A a tap on an event\'s FX button selects it and opens nothing', len(fx) == 1 and 'T2' in names(ids, s['sel']) and not s['win'] and s['same'], json.dumps({'sel': names(ids, s['sel']), 'win': s['win']}))
    # The audio fade handle sits on the event's top corner, the trim edge on its side.
    t1 = bx[ids['T1']]
    f.tap(t1['x1'] - 3, t1['y'] + 6)
    o1 = bx[ids['O1']]
    f.tap(o1['x0'] + 3, o1['cy'])
    s = st(page)
    check('A a tap on a fade handle and on a trim edge selects: no fade, no trim', {'T1', 'O1', 'O1a'} <= set(names(ids, s['sel'])) and s['same'], str(names(ids, s['sel'])))
    pure(page, 'A')
    page.screenshot(path=os.path.join(OUT, 'v033 A tap.png'))
    check('A no page errors', not logs, str(logs[:3]))
    b.close()


def part_r(p, base):
    b, ctx, page, logs = chromium(p)
    ids, tr = editor(page, base, 'touch')
    f = Fingers(ctx, page)
    bx = page.evaluate(BOXES)
    rows = page.evaluate(ROWS)
    c = lambda k: (bx[ids[k]]['cx'], bx[ids[k]]['cy'])

    def touch(seq, add, first='new'):
        tool(page, f, 'range')
        set_add(page, f, add)
        if first == 'clear':
            clear(page, f)
        elif first == 'new' and st(page)['anchor']:
            f.el(page.locator('.select-tool button', has_text='New start'))
        for where in seq:
            f.tap(*where)
        return sel(page)

    tool(page, f, 'range')
    clear(page, f)
    check('R Range: "Tap the first event" and New start disabled', page.locator('.select-hint').inner_text() == 'Tap the first event' and page.locator('.select-tool button', has_text='New start').is_disabled())
    got = touch([c('S1'), c('T2')], False)
    want = desktop(page, [([], c('S1')), (['Shift'], c('T2'))])
    check('R first and last taps (backward, across tracks) select what Shift+click selects', got == want and len(got) > 2, f'{names(ids, got)} vs {names(ids, want)}')
    got = touch([c('T1'), c('S2')], False)
    want = desktop(page, [([], c('T1')), (['Shift'], c('S2'))])
    check('R forward from a lower track to a higher one: as Shift+click', got == want, f'{names(ids, got)} vs {names(ids, want)}')
    # Add keeps a selection made before (as Ctrl+Shift+click does).
    tool(page, f, 'tap')
    clear(page, f)
    f.tap(*c('VA'))
    got = touch([c('S1'), c('T2')], True)
    want = desktop(page, [([], c('VA')), (['Control'], c('S1')), (['Control', 'Shift'], c('T2'))])
    check('R with Add, a range keeps the earlier selection: as Ctrl+Shift+click', got == want and {'VA', 'AA'} <= set(names(ids, got)), f'{names(ids, got)} vs {names(ids, want)}')
    tool(page, f, 'range')
    check('R the hint then says "Tap the last event" and New start is enabled', page.locator('.select-hint').inner_text() == 'Tap the last event' and page.locator('.select-tool button', has_text='New start').is_enabled())
    got = touch([c('S1'), c('T2'), c('T1')], False)
    want = desktop(page, [([], c('S1')), (['Shift'], c('T2')), (['Shift'], c('T1'))])
    check('R a repeated last tap keeps the first one: as repeated Shift+clicks', got == want, f'{names(ids, got)} vs {names(ids, want)}')
    empty = pt(rows, tr['A1'], 26)
    got = touch([c('S1'), empty], False)
    want = desktop(page, [([], c('S1')), (['Shift'], empty)])
    check('R an empty place on a track ends the range there: as Shift+click there', got == want and len(got) >= 2, f'{names(ids, got)} vs {names(ids, want)}')
    tool(page, f, 'range')
    clear(page, f)
    s = st(page)
    check('R Clear: no events, no anchor, the hint back to the first event', not s['sel'] and s['anchor'] is None and page.locator('.select-hint').inner_text() == 'Tap the first event')
    pure(page, 'R')
    # The anchor's track moves up: the range still starts on it.
    f.tap(*c('S1'))
    page.locator('.track-header').nth(1).click(button='right')
    page.locator('.menu .menu-item', has_text='Move Track Up').click()
    page.wait_for_timeout(300)
    order = page.evaluate('() => window.sandbox.app.project.tracks.map((t) => t.id)')
    anchor = st(page)['anchor']
    bx2, rows2 = page.evaluate(BOXES), page.evaluate(ROWS)
    c2 = lambda k: (bx2[ids[k]]['cx'], bx2[ids[k]]['cy'])
    tool(page, f, 'range')
    f.tap(*c2('T2'))
    got = sel(page)
    want = desktop(page, [([], c2('S1')), (['Shift'], c2('T2'))])
    check('R after its track moved up, the range still starts on the first event\'s track', order[0] == tr['V2'] and got == want and 'S1' in names(ids, got), f'{names(ids, got)} vs {names(ids, want)}; anchor {anchor}')
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(200)
    tool(page, f, 'range')
    set_add(page, f, False)
    clear(page, f)
    bx = page.evaluate(BOXES)
    f.tap(bx[ids['S1']]['cx'], bx[ids['S1']]['cy'])
    page.evaluate('''(id) => window.sandbox.app.edit('Delete track', (p) => ({ ...p, tracks: p.tracks.filter((t) => t.id !== id) }))''', tr['V2'])
    page.wait_for_timeout(200)
    check('R after its track is deleted, there is no first event any more', not page.evaluate('() => window.sandbox.workspace.timeline.rangeStarted') and page.locator('.select-hint').inner_text() == 'Tap the first event')
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(200)
    page.evaluate('() => window.sandbox.app.newProject()')
    page.wait_for_timeout(200)
    s = st(page)
    check('R a new project: no anchor, no selection, the Edit Tool', s['anchor'] is None and not s['sel'] and s['tool'] == 'edit')
    page.screenshot(path=os.path.join(OUT, 'v033 R range.png'))
    check('R no page errors', not logs, str(logs[:3]))
    b.close()


def part_b(p, base):
    b, ctx, page, logs = chromium(p)
    ids, tr = editor(page, base, 'touch')
    f = Fingers(ctx, page)
    rows, bx = page.evaluate(ROWS), page.evaluate(BOXES)
    tool(page, f, 'box')
    set_add(page, f, False)
    a, z = pt(rows, tr['A1'], 8.8), pt(rows, tr['A2'], 15)
    f.path([a, z])
    got = sel(page)
    want = desktop(page, [([], (a, z))])
    check('B a box from empty rows selects what the mouse band selects', got == want and names(ids, got) == ['T1', 'T2'], f'{names(ids, got)} vs {names(ids, want)}')
    tool(page, f, 'box')
    set_add(page, f, False)
    a, z = pt(rows, tr['V1'], 6), pt(rows, tr['V2'], 20.5)
    f.path([a, z])
    got = sel(page)
    # The mouse cannot start a band on an event (it would move it): the same rectangle from its empty corners.
    want = desktop(page, [([], (pt(rows, tr['V1'], 20.5), pt(rows, tr['V2'], 6)))])
    s = st(page)
    check('B a box that starts on an event moves nothing and selects what the band selects (from the other corners)', got == want and s['same'] and set(names(ids, got)) == {'VA', 'S1'}, f'{names(ids, got)} vs {names(ids, want)}')
    tool(page, f, 'box')
    set_add(page, f, False)
    a = pt(rows, tr['A1'], 8.8)
    f.path([a, pt(rows, tr['A2'], 18), pt(rows, tr['A2'], 12.5)])
    check('B a box that grows and shrinks again ends with only what it covers', names(ids, sel(page)) == ['T1'], str(names(ids, sel(page))))
    # Add: the box joins what was selected.
    tool(page, f, 'tap')
    clear(page, f)
    f.tap(bx[ids['VA']]['cx'], bx[ids['VA']]['cy'])
    tool(page, f, 'box')
    set_add(page, f, True)
    a, z = pt(rows, tr['A1'], 8.8), pt(rows, tr['A2'], 15)
    f.path([a, z])
    got = sel(page)
    want = desktop(page, [([], (bx[ids['VA']]['cx'], bx[ids['VA']]['cy'])), (['Control'], (a, z))])
    check('B with Add, the box keeps the earlier selection: as Ctrl+band', got == want and names(ids, got) == ['AA', 'T1', 'T2', 'VA'], f'{names(ids, got)} vs {names(ids, want)}')
    # Zoom by pinching, then a box at the new zoom.
    tool(page, f, 'box')
    set_add(page, f, True)
    pps0, pinched = page.evaluate(SCROLL)['pps'], sel(page)
    m = pt(rows, tr['V2'], 18)
    f.two((m[0] - 60, m[1]), (m[0] + 60, m[1]), (m[0] - 120, m[1]), (m[0] + 120, m[1]))
    pps1 = page.evaluate(SCROLL)['pps']
    rows = page.evaluate(ROWS)
    before = sel(page)
    a, z = pt(rows, tr['V1'], 29.8), pt(rows, tr['A1'], 30.7)
    cx, cy, vis = page.evaluate(CENTER)
    if a[0] > vis - 10:
        # Scroll there with two fingers first.
        dx = a[0] - vis + 200
        f.two((cx - 40, cy), (cx + 40, cy), (cx - 40 - dx, cy), (cx + 40 - dx, cy))
        rows = page.evaluate(ROWS)
        a, z = pt(rows, tr['V1'], 29.8), pt(rows, tr['A1'], 30.7)
    f.path([a, z])
    got = sel(page)
    check('B a pinch zooms with the Selection Tool without changing the selection', pps1 > pps0 * 1.3 and before == pinched, f'{pps0:.1f} → {pps1:.1f} px/s')
    page.evaluate('''(ids) => { const a = window.sandbox.app; a.selection = new Set(ids); a.selectionAnchor = null; a.changed(); window.sandbox.workspace.timeline.setTimelineTool('edit'); }''', before)
    page.wait_for_timeout(80)
    page.keyboard.down('Control')
    page.mouse.move(*a)
    page.mouse.down()
    for k in range(1, 9):
        page.mouse.move(a[0] + (z[0] - a[0]) * k / 8, a[1] + (z[1] - a[1]) * k / 8)
    page.mouse.up()
    page.keyboard.up('Control')
    page.wait_for_timeout(100)
    want = sel(page)
    check('B after zooming and scrolling, an added box selects what Ctrl+band selects there', got == want and {'O1', 'O1a', 'O2', 'O2a'} <= set(names(ids, got)) and set(before) <= set(got), f'{names(ids, got)} vs {names(ids, want)}')
    # An event offscreen: two fingers scroll to it, then a box adds it.
    tool(page, f, 'box')
    set_add(page, f, True)
    before = sel(page)
    for _ in range(12):
        if page.evaluate(BOXES)[ids['F']]['x1'] < vis - 20:
            break
        f.two((cx + 250, cy - 20), (cx + 250, cy + 20), (cx - 250, cy - 20), (cx - 250, cy + 20))
    rows, bx = page.evaluate(ROWS), page.evaluate(BOXES)
    fb = bx[ids['F']]
    f.path([(fb['x0'] - 10, fb['cy']), (fb['cx'], fb['cy'] - 10)])
    got = sel(page)
    check('B two fingers scroll to an event that was offscreen and a box adds it; the rest stays', set(before) | {ids['F']} == set(got), str(names(ids, got)))
    pure(page, 'B')
    page.screenshot(path=os.path.join(OUT, 'v033 B box.png'))
    check('B no page errors', not logs, str(logs[:3]))
    b.close()


def part_c(p, base):
    b, ctx, page, logs = chromium(p)
    ids, tr = editor(page, base, 'touch')
    f = Fingers(ctx, page)
    rows, bx = page.evaluate(ROWS), page.evaluate(BOXES)
    tool(page, f, 'tap')
    f.tap(bx[ids['T1']]['cx'], bx[ids['T1']]['cy'])
    t1 = bx[ids['T1']]
    s0 = page.evaluate(SCROLL)
    f.path([(t1['cx'], t1['cy']), (t1['cx'] - 40, t1['cy'] - 10)])
    s = st(page)
    check('C one finger from a selected event draws a box: the event does not move and the view does not scroll', page.evaluate(SCROLL) == s0 and s['same'] and 'T1' in names(ids, s['sel']), str(names(ids, s['sel'])))
    page.evaluate('(id) => { const a = window.sandbox.app; a.select([id]); }', ids['T1'])
    page.wait_for_timeout(80)
    c0 = page.evaluate(CENTER)
    f.two((c0[0] - 30, c0[1]), (c0[0] + 30, c0[1]), (c0[0] - 230, c0[1]), (c0[0] - 170, c0[1]))
    s = st(page)
    check('C two fingers scroll the timeline with the Selection Tool; the selection stays', page.evaluate(SCROLL)['t'] > s0['t'] and names(ids, s['sel']) == ['T1'] and s['same'])
    m = pt(page.evaluate(ROWS), tr['V2'], 10)
    pps0 = page.evaluate(SCROLL)['pps']
    # Where the view is now (two fingers scrolled it): the canvas's middle.
    m = page.evaluate(CENTER)[:2]
    f.two((m[0] - 50, m[1]), (m[0] + 50, m[1]), (m[0] - 100, m[1]), (m[0] + 100, m[1]))
    s = st(page)
    check('C a pinch zooms; lifting the fingers toggles nothing', page.evaluate(SCROLL)['pps'] > pps0 and names(ids, s['sel']) == ['T1'])
    page.evaluate('() => { const tl = window.sandbox.workspace.timeline; tl.setVisible(36); tl.scrollT = 0; tl.scrollY = 0; tl.draw(); }')
    page.wait_for_timeout(100)
    rows, bx = page.evaluate(ROWS), page.evaluate(BOXES)
    t1 = bx[ids['T1']]
    f.path([(t1['cx'], t1['cy']), (t1['cx'] + 40, t1['cy']), (t1['cx'] + 1, t1['cy'])])
    check('C a finger that went 40 px and came back is a box, not a tap: the event stays selected', names(ids, sel(page)) == ['T1'])
    tool(page, f, 'box')
    set_add(page, f, False)
    base_sel = sel(page)
    a = pt(rows, tr['V1'], 9)

    def mid_box(then):
        f.path([a, pt(rows, tr['A2'], 23)], lift=False)
        during = sel(page)
        then()
        page.wait_for_timeout(150)
        return during

    def second():
        f.send('touchStart', [pt(rows, tr['A2'], 23), (a[0] + 50, a[1])])
        page.wait_for_timeout(60)
        f.send('touchMove', [pt(rows, tr['A2'], 22), (a[0] + 80, a[1])])
        f.send('touchEnd', [])
    during = mid_box(second)
    s = st(page)
    check('C a second finger during a box: the box is undone and nothing is committed when the fingers lift', during != base_sel and s['sel'] == base_sel and s['same'], json.dumps({'during': names(ids, during), 'after': names(ids, s['sel'])}))
    during = mid_box(lambda: f.send('touchCancel', []))
    check('C touchcancel during a box (the system took the touch): the selection is as before', during != base_sel and sel(page) == base_sel)
    during = mid_box(lambda: page.keyboard.press('Escape'))
    s = st(page)
    f.send('touchEnd', [])
    page.wait_for_timeout(100)
    check('C Esc during a box: the selection is as before and the Selection Tool stays', during != base_sel and s['sel'] == base_sel and s['tool'] == 'select' and sel(page) == base_sel)
    during = mid_box(lambda: page.evaluate('() => window.sandbox.app.setPref("density", "compact")'))
    s = st(page)
    f.send('touchEnd', [])
    page.wait_for_timeout(150)
    check('C a change of control size during a box (rows change height): the selection is as before', during != base_sel and s['sel'] == base_sel and sel(page) == base_sel)
    page.evaluate('() => window.sandbox.app.setPref("density", "touch")')
    page.wait_for_timeout(200)
    rows = page.evaluate(ROWS)
    page.keyboard.press('Escape')
    page.wait_for_timeout(100)
    s = st(page)
    check('C Esc with nothing in progress goes back to the Edit Tool; the selection stays', s['tool'] == 'edit' and s['sel'] == base_sel)
    pure(page, 'C')
    # A long press adds the event to the selection for its menu; lifting the finger is no tap.
    tool(page, f, 'tap')
    bx = page.evaluate(BOXES)
    s2 = bx[ids['S2']]
    f.send('touchStart', [(s2['cx'], s2['cy'])])
    page.wait_for_timeout(800)
    f.send('touchEnd', [])
    page.wait_for_timeout(200)
    s = st(page)
    check('C a long press opens the menu with the event added; lifting takes nothing out', s['menu'] and set(names(ids, s['sel'])) == {'T1', 'S2', 'S2a'}, str(names(ids, s['sel'])))
    f.tap(bx[ids['VA']]['cx'], bx[ids['VA']]['cy'], after=150)
    s = st(page)
    check('C the tap that closes the menu toggles nothing', not s['menu'] and set(names(ids, s['sel'])) == {'T1', 'S2', 'S2a'}, str(names(ids, s['sel'])))
    tool(page, f, 'box')
    f.path([a, pt(rows, tr['A2'], 23)], lift=False)
    # A move the browser still had queued arrives after the new project, before it is drawn.
    page.evaluate('''() => { const tl = window.sandbox.workspace.timeline, a = window.sandbox.app; const id = tl.pick.pointerId; a.newProject();
      const r = tl.canvas.getBoundingClientRect(); tl.canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId: id, pointerType: 'touch', bubbles: true, clientX: r.left + 300, clientY: r.top + 200 })); }''')
    page.wait_for_timeout(150)
    f.send('touchEnd', [])
    page.wait_for_timeout(150)
    s = st(page)
    band = page.evaluate("() => window.sandbox.workspace.timeline.drag")
    check('C a new project during a box: the Edit Tool again, nothing selected, no band left', s['tool'] == 'edit' and not s['sel'] and not band, json.dumps({'tool': s['tool'], 'sel': s['sel'], 'band': band}))
    # The same, with the system cancelling the touch before the new project is drawn: nothing comes back.
    ids, tr = editor(page, base, 'touch')
    rows, bx = page.evaluate(ROWS), page.evaluate(BOXES)
    tool(page, f, 'tap')
    f.tap(bx[ids['T1']]['cx'], bx[ids['T1']]['cy'])
    tool(page, f, 'box')
    f.path([pt(rows, tr['V1'], 9), pt(rows, tr['A2'], 23)], lift=False)
    n = page.evaluate('''() => { const tl = window.sandbox.workspace.timeline, a = window.sandbox.app; const id = tl.pick.pointerId; a.newProject();
      tl.canvas.dispatchEvent(new PointerEvent('pointercancel', { pointerId: id, pointerType: 'touch', bubbles: true })); return a.selection.size; }''')
    page.wait_for_timeout(150)
    f.send('touchEnd', [])
    page.wait_for_timeout(150)
    s = st(page)
    check('C a cancel that arrives after a new project, before it is drawn, brings back nothing of the old one', n == 0 and not s['sel'] and s['anchor'] is None and s['tool'] == 'edit', json.dumps({'n': n, 'sel': s['sel']}))
    page.reload()
    page.wait_for_function('() => window.sandbox && window.sandbox.app', timeout=30000)
    check('C after a reload the Edit Tool is in use', page.evaluate('() => window.sandbox.workspace.timeline.timelineTool') == 'edit')
    check('C no page errors', not logs, str(logs[:3]))
    b.close()


def part_g(p, base):
    b, ctx, page, logs = chromium(p)
    ids, tr = editor(page, base, 'touch')
    f = Fingers(ctx, page)
    rows, bx = page.evaluate(ROWS), page.evaluate(BOXES)
    tool(page, f, 'tap')
    f.tap(bx[ids['VA']]['cx'], bx[ids['VA']]['cy'])
    one = names(ids, sel(page))
    f.tap(bx[ids['AA']]['cx'], bx[ids['AA']]['cy'])
    check('G a grouped video event brings its audio; a tap on the audio takes both out', one == ['AA', 'VA'] and not sel(page), str(one))
    page.evaluate('() => window.sandbox.app.setPref("ignoreGrouping", true)')
    page.wait_for_timeout(100)
    f.tap(bx[ids['VA']]['cx'], bx[ids['VA']]['cy'])
    check('G with Ignore Event Grouping, a tap selects the event alone', names(ids, sel(page)) == ['VA'])
    page.evaluate('() => window.sandbox.app.setPref("ignoreGrouping", false)')
    page.wait_for_timeout(100)
    tool(page, f, 'box')
    set_add(page, f, False)
    a, z = pt(rows, tr['V1'], 8.6), pt(rows, tr['V1'], 5, 0.4)
    f.path([a, z])
    got = sel(page)
    want = desktop(page, [([], (a, z))])
    check('G the box selects the events it covers as they are, as the band does (the audio of the group is not added)', got == want and names(ids, got) == ['VA'], f'{names(ids, got)} vs {names(ids, want)}')
    tool(page, f, 'tap')
    check('G the count is the selection\'s size', page.evaluate(COUNT) == len(sel(page)))
    groups = page.evaluate('() => JSON.stringify(window.sandbox.app.project.tracks.flatMap((t) => t.events.map((e) => e.groupId ?? null)))')
    check('G no group was changed by selecting', groups == page.evaluate('() => JSON.stringify(window.__p0.tracks.flatMap((t) => t.events.map((e) => e.groupId ?? null)))'))
    page.evaluate('() => window.sandbox.app.setPref("ignoreGrouping", false)')
    pure(page, 'G')
    check('G no page errors', not logs, str(logs[:3]))
    b.close()


def part_e(p, base):
    b, ctx, page, logs = chromium(p)
    ids, tr = editor(page, base, 'touch')
    f = Fingers(ctx, page)
    events = lambda: page.evaluate('() => Object.fromEntries(window.sandbox.app.project.tracks.flatMap((t) => t.events.map((e) => [e.id, { start: e.start, length: e.length, track: t.id, pitch: e.pitch ?? null, groupId: e.groupId ?? null, fx: (e.effects ?? []).length }])))')
    ev0 = events()
    bx = page.evaluate(BOXES)
    tool(page, f, 'tap')
    f.tap(bx[ids['T1']]['cx'], bx[ids['T1']]['cy'])
    f.tap(bx[ids['T2']]['cx'], bx[ids['T2']]['cy'])
    edit_tool(page, f)
    s = st(page)
    check('E back to the Edit Tool: the selection is kept, without an edit', s['tool'] == 'edit' and names(ids, s['sel']) == ['T1', 'T2'] and s['same'])
    u0 = s['undo']
    t2 = bx[ids['T2']]
    pps = page.evaluate(ROWS)[tr['A2']]['pps']
    f.path([(t2['cx'], t2['cy']), (t2['cx'] + 2 * pps, t2['cy'])], steps=10)
    ev = events()
    d1, d2 = ev[ids['T1']]['start'] - ev0[ids['T1']]['start'], ev[ids['T2']]['start'] - ev0[ids['T2']]['start']
    others = all(ev[i] == ev0[i] for i in ev0 if i not in (ids['T1'], ids['T2']))
    check('E a finger moves the whole selection by one amount (one undo step); nothing else moves', d1 == d2 and d1 > S and others and st(page)['undo'] == u0 + 1, f'{d1 / S:.3f} s, {d2 / S:.3f} s')
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(150)
    check('E undo puts it back exactly', events() == ev0)
    page.evaluate('() => window.sandbox.app.redo()')
    page.wait_for_timeout(150)
    check('E redo moves it again', events()[ids['T2']]['start'] == ev0[ids['T2']]['start'] + d2)
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(150)
    f.el(page.locator('.timeline-bar button[aria-label="Delete (Del)"]'))
    ev = events()
    check('E Delete removes exactly the selected events', ids['T1'] not in ev and ids['T2'] not in ev and len(ev) == len(ev0) - 2)
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(150)
    page.evaluate('(ids) => window.sandbox.app.select(ids)', [ids['T1'], ids['T2']])
    f.el(page.locator('.menubar-item', has_text='Edit'))
    f.el(page.locator('.menu .menu-item', has_text='Duplicate'))
    ev = events()
    new = [i for i in ev if i not in ev0]
    check('E Edit › Duplicate copies exactly the selected events', len(new) == 2 and all(ev[i] == ev0[i] for i in ev0), str(len(new)))
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(150)
    # Select by finger again for the rest (Duplicate's undo restored the selection's events).
    tool(page, f, 'tap')
    clear(page, f)
    bx = page.evaluate(BOXES)
    f.tap(bx[ids['T1']]['cx'], bx[ids['T1']]['cy'])
    f.tap(bx[ids['T2']]['cx'], bx[ids['T2']]['cy'])
    edit_tool(page, f)
    f.el(page.locator('.menubar-item', has_text='Edit'))
    f.el(page.locator('.menu .menu-item', has_text='Group').first)
    ev = events()
    check('E Edit › Group groups exactly the selected events', ev[ids['T1']]['groupId'] and ev[ids['T1']]['groupId'] == ev[ids['T2']]['groupId'] and all(ev[i] == ev0[i] for i in ev0 if i not in (ids['T1'], ids['T2'])))
    f.el(page.locator('.menubar-item', has_text='Edit'))
    f.el(page.locator('.menu .menu-item', has_text='Ungroup'))
    ev = events()
    check('E Edit › Ungroup takes them out of it again', not ev[ids['T1']]['groupId'] and not ev[ids['T2']]['groupId'])
    page.evaluate('() => { const a = window.sandbox.app; a.undo(); a.undo(); }')
    page.wait_for_timeout(150)
    check('E undo twice: the groups as they were', events() == ev0)
    page.evaluate('(t) => window.sandbox.app.seek(t)', int(15.5 * S))
    page.wait_for_timeout(100)
    f.el(page.locator('.timeline-bar button[aria-label="Split (S)"]'))
    ev = events()
    check('E Split cuts the selected event under the cursor only', len(ev) == len(ev0) + 1 and ev[ids['T1']] == ev0[ids['T1']] and ev[ids['T2']]['length'] == int(1.5 * S))
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(150)
    page.evaluate('(ids) => window.sandbox.app.select(ids)', [ids['T1'], ids['T2']])
    f.el(page.locator('.timeline-bar .pitch-btn'), after=400)
    f.el(page.locator('.pitch-window button', has_text='+ 1 st'))
    ev = events()
    check('E Event Pitch raises exactly the selected audio events', ev[ids['T1']]['pitch'] == 100 and ev[ids['T2']]['pitch'] == 100 and all(ev[i]['pitch'] in (0, None) for i in ev if i not in (ids['T1'], ids['T2'])), json.dumps({k: ev[ids[k]]['pitch'] for k in ('T1', 'T2', 'AA')}))
    f.el(page.locator('.pitch-window button', has_text='Close'))
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(150)
    tool(page, f, 'tap')
    clear(page, f)
    bx = page.evaluate(BOXES)
    f.tap(bx[ids['VA']]['cx'], bx[ids['VA']]['cy'])
    f.tap(bx[ids['S1']]['cx'], bx[ids['S1']]['cy'])
    edit_tool(page, f)
    # The effect browser needs its pane's height (this check shrinks it to show four tracks).
    page.evaluate("() => document.querySelector('.workspace').style.setProperty('--upper-height', '420px')")
    f.el(page.locator('.tab', has_text='Video FX'), after=400)
    org = page.locator('.organizer[data-type="video-fx"]')
    # Apply ignores the second click of a double-click: wait longer than one after choosing the preset.
    f.el(org.locator('.org-preset').first, after=800)
    f.el(org.locator('.org-foot button', has_text='Apply'), after=400)
    page.evaluate('() => { const w = window.sandbox.workspace; w.eventWindow.isOpen && w.eventWindow.close(); w.chainWindow.isOpen && w.chainWindow.close(); }')
    ev = events()
    check('E Video FX Apply adds the effect to exactly the selected video events', ev[ids['VA']]['fx'] == ev0[ids['VA']]['fx'] + 1 and ev[ids['S1']]['fx'] == ev0[ids['S1']]['fx'] + 1 and all(ev[i]['fx'] == ev0[i]['fx'] for i in ev0 if i not in (ids['VA'], ids['S1'])), json.dumps({k: ev[ids[k]]['fx'] for k in ('VA', 'S1', 'S2', 'O1')}))
    text = page.evaluate('() => window.sandbox.app.serialize()')
    page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "reopen.sbx"); }', text)
    page.wait_for_timeout(500)
    ev2 = events()
    s = st(page)
    check('E saved and reopened: the same events and effects, nothing selected, the Edit Tool', ev2 == ev and not s['sel'] and s['tool'] == 'edit')
    page.evaluate('() => { for (const n of [...window.sandbox.app.notices]) window.sandbox.app.dismiss(n.id); }')
    page.screenshot(path=os.path.join(OUT, 'v033 E edit.png'))
    check('E no page errors', not logs, str(logs[:3]))
    b.close()


def part_d(p, base):
    b, ctx, page, logs = chromium(p, 1400, 900, touch=False)
    ids, tr = editor(page, base, 'compact', '320px')
    rows, bx = page.evaluate(ROWS), page.evaluate(BOXES)
    c = lambda k: (bx[ids[k]]['cx'], bx[ids[k]]['cy'])
    bar = lambda: page.evaluate("() => { const b = document.querySelector('.timeline-bar').getBoundingClientRect(), m = document.querySelector('.timeline-bar-main').getBoundingClientRect(); return { h: b.height, right: Math.max(...[...document.querySelectorAll('.select-tool button:not([hidden]), .tool-btn')].map((x) => x.getBoundingClientRect().right)), main: m.right }; }")
    g0 = bar()
    page.mouse.click(*c('VA'))
    page.wait_for_timeout(650)
    check('D click selects the event and its group', names(ids, sel(page)) == ['AA', 'VA'])
    page.keyboard.down('Control')
    page.mouse.click(*c('T1'))
    page.keyboard.up('Control')
    page.wait_for_timeout(650)
    check('D Ctrl+click adds', names(ids, sel(page)) == ['AA', 'T1', 'VA'])
    page.keyboard.down('Shift')
    page.mouse.click(*c('T2'))
    page.keyboard.up('Shift')
    page.wait_for_timeout(650)
    got = sel(page)
    want = page.evaluate('''(a) => { const p = window.sandbox.app.project; const s = new Set(); const [i0, i1] = [2, 3];
      for (let i = i0; i <= i1; i++) for (const e of p.tracks[i].events) if (e.start < a.e && e.start + e.length > a.s) s.add(e.id); return [...s]; }''', {'s': 10 * S, 'e': 17 * S})
    check('D Shift+click selects from the last clicked event to this one', set(want) <= set(got) and ids['VA'] not in got, str(names(ids, got)))
    desktop(page, [])
    a, z = pt(rows, tr['A1'], 8.8), pt(rows, tr['A2'], 15)
    got = desktop(page, [([], (a, z))])
    check('D the band selects what it covers', names(ids, got) == ['T1', 'T2'])
    got2 = desktop(page, [([], (a, z)), (['Control'], (pt(rows, tr['V2'], 19.5), pt(rows, tr['V2'], 22.5, 0.4)))])
    check('D Ctrl+band adds to it', set(names(ids, got2)) == {'T1', 'T2', 'S1', 'S2'}, str(names(ids, got2)))
    u0 = st(page)['undo']
    va = bx[ids['VA']]
    page.mouse.move(va['cx'], va['cy'])
    page.mouse.down()
    for k in range(1, 9):
        page.mouse.move(va['cx'] + 8 * k, va['cy'])
    page.mouse.up()
    page.wait_for_timeout(200)
    check('D dragging an event moves it (one undo step)', st(page)['undo'] == u0 + 1)
    page.evaluate('() => window.sandbox.app.undo()')
    page.wait_for_timeout(650)
    page.mouse.click(*c('T1'), button='right')
    page.wait_for_timeout(150)
    check('D right-click opens the event menu', st(page)['menu'])
    page.keyboard.press('Escape')
    page.wait_for_timeout(650)
    page.mouse.dblclick(*c('VA'))
    page.wait_for_timeout(400)
    check('D double-click opens the event\'s effects', st(page)['win'])
    page.evaluate('() => window.sandbox.workspace.eventWindow.close()')
    page.locator('.menubar-item', has_text='Edit').click()
    check('D the Edit menu shows the Edit Tool checked', page.locator('.menu .menu-item', has_text='Edit Tool').locator('.menu-check').inner_text() == '✓')
    page.locator('.menu .menu-item', has_text='Selection Tool').click()
    page.wait_for_timeout(150)
    g1 = bar()
    check('D Edit › Selection Tool switches to it; the toolbar keeps one row and the tool\'s controls are in view', st(page)['tool'] == 'select' and g1['h'] == g0['h'] and g1['right'] <= g1['main'] + 0.5, json.dumps([g0, g1]))
    page.locator('.menubar-item', has_text='Edit').click()
    check('D the Edit menu shows the Selection Tool checked', page.locator('.menu .menu-item', has_text='Selection Tool').locator('.menu-check').inner_text() == '✓')
    page.keyboard.press('Escape')
    page.evaluate('() => { const a = window.sandbox.app; a.clearSelection(); a.selectionAnchor = null; }')
    page.wait_for_timeout(650)
    page.mouse.click(*c('S1'))
    page.wait_for_timeout(650)
    page.mouse.click(*c('T1'))
    page.wait_for_timeout(650)
    page.mouse.click(*c('S1'))
    page.wait_for_timeout(650)
    s = st(page)
    check('D with the Selection Tool, clicks toggle as taps do (no double-click, no edit)', names(ids, s['sel']) == ['T1'] and not s['win'] and s['undo'] == u0)
    va = bx[ids['VA']]
    page.mouse.move(va['cx'], va['cy'])
    page.mouse.down()
    for k in range(1, 9):
        page.mouse.move(va['cx'] + 12 * k, va['cy'] + 2 * k)
    page.mouse.up()
    page.wait_for_timeout(200)
    s = st(page)
    check('D with the Selection Tool, a mouse drag from an event draws a box (the event stays where it was)', s['same'] and 'VA' in names(ids, s['sel']) and 'AA' not in names(ids, s['sel']), str(names(ids, s['sel'])))
    page.locator('.menubar-item', has_text='Edit').click()
    page.locator('.menu .menu-item', has_text='Clear Selection').click()
    page.wait_for_timeout(150)
    s = st(page)
    check('D Edit › Clear Selection selects nothing and ends the range start; the time selection stays', not s['sel'] and s['anchor'] is None)
    page.keyboard.press('Escape')
    page.wait_for_timeout(100)
    check('D Esc goes back to the Edit Tool', st(page)['tool'] == 'edit')
    page.screenshot(path=os.path.join(OUT, 'v033 D desktop.png'))
    check('D no page errors', not logs, str(logs[:3]))
    b.close()


def part_i(p, base):
    for (w, hh, dens, accent, label) in [(1180, 820, 'touch', None, 'iPad landscape'), (820, 1180, 'touch', None, 'iPad portrait'), (1024, 700, 'compact', '#e0457b', 'constrained, compact, accent')]:
        b = p.webkit.launch()
        ctx = b.new_context(viewport={'width': w, 'height': hh}, has_touch=True)
        page = ctx.new_page()
        logs = []
        page.on('pageerror', lambda e: logs.append(f'pageerror: {e}'))
        tag = f'I [{label}]'
        page.goto(base + '/editor/')
        page.wait_for_function('() => window.sandbox && window.sandbox.app', timeout=30000)
        page.evaluate('(d) => window.sandbox.app.setPref("density", d)', dens)
        if accent:
            page.evaluate('(a) => window.sandbox.app.setPref("accent", a)', accent)
        page.evaluate("() => document.querySelector('.workspace').style.setProperty('--upper-height', '200px')")
        page.wait_for_timeout(300)
        ids = page.evaluate(FIXTURE)['ids']
        page.wait_for_timeout(400)
        h_off = page.evaluate("() => document.querySelector('.timeline-bar').getBoundingClientRect().height")
        labels = page.evaluate("() => [...document.querySelectorAll('.timeline-bar .tool-btn')].map((b) => { const r = b.getBoundingClientRect(); return [b.querySelector('.btn-label').textContent, r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight]; })")
        check(f'{tag} the Edit and Select tools are labelled and in view', labels == [['Edit', True], ['Select', True]], str(labels))
        btn = page.locator('.timeline-bar .tool-btn', has_text='Select')
        btn.tap()
        page.wait_for_timeout(200)
        geo = page.evaluate('''() => [...document.querySelectorAll('.tool-btn, .select-tool button:not([hidden])')].map((b) => { const r = b.getBoundingClientRect(); return { t: (b.querySelector('.btn-label') ?? b).textContent.trim(), l: r.left, r: r.right, top: r.top, b: r.bottom, h: r.height }; })''')
        h_on = page.evaluate("() => document.querySelector('.timeline-bar').getBoundingClientRect().height")
        inside = all(g['l'] >= 0 and g['r'] <= w + 0.5 and g['top'] >= 0 and g['b'] <= hh + 0.5 for g in geo)
        sized = all(g['h'] >= (34 if dens == 'touch' else 24) - 0.5 for g in geo)
        check(f'{tag} Selection Tool: Edit, Select, Range, Add, All and Clear in view and touch-sized for the density', inside and sized and [g['t'] for g in geo][:2] == ['Edit', 'Select'] and {'Range', 'Add', 'All', 'Clear'} <= {g['t'] for g in geo}, json.dumps(geo)[:400])
        check(f'{tag} the toolbar keeps its rows (the tool takes the transport\'s place)', h_on <= h_off + 14, f'{h_off} → {h_on}')
        # WebKit taps on the lanes (WebKit's own touch pointer events).
        bx = page.evaluate(BOXES)
        for k in ['VA', 'T1']:
            if k in ids and ids[k] in bx:
                page.touchscreen.tap(bx[ids[k]]['cx'], bx[ids[k]]['cy'])
                page.wait_for_timeout(120)
        got = names(ids, sel(page))
        check(f'{tag} WebKit taps select events and groups; the count follows', got == ['AA', 'T1', 'VA'] and page.evaluate(COUNT) == 3, str(got))
        page.touchscreen.tap(bx[ids['T1']]['cx'], bx[ids['T1']]['cy'])
        page.wait_for_timeout(120)
        check(f'{tag} a WebKit tap takes an event out', names(ids, sel(page)) == ['AA', 'VA'])
        if accent:
            colors = page.evaluate("() => [getComputedStyle(document.querySelector('.tool-btn.on')).color, getComputedStyle(document.documentElement).getPropertyValue('--accent-text').trim()]")
            from_hex = lambda s: tuple(int(s[i:i + 2], 16) for i in (1, 3, 5))
            check(f'{tag} the tool in use takes the chosen accent', colors[0].replace(' ', '') == 'rgb({},{},{})'.format(*from_hex(colors[1])), str(colors))
        page.screenshot(path=os.path.join(OUT, f'v033 I {label}.png'))
        page.locator('.timeline-bar .tool-btn', has_text='Edit').tap()
        page.wait_for_timeout(150)
        s = st(page)
        check(f'{tag} Edit: ordinary editing, the selection kept, nothing edited', s['tool'] == 'edit' and names(ids, s['sel']) == ['AA', 'VA'] and s['same'])
        check(f'{tag} no page errors', not logs, str(logs[:3]))
        b.close()


SEC = 'color-corrector-secondary-2'
SEC_FIXTURE = """async (kind) => {
  const s = window.sandbox, app = s.app;
  app.newProject();
  const f = new File([await (await fetch('/test-media/still.png')).blob()], 'still.png');
  await app.importFiles([f]);
  for (const n of [...app.notices]) app.dismiss(n.id);
  const a = Object.values(app.project.assets).find((x) => x.name === 'still.png').id;
  const V = app.project.tracks.find((t) => t.type === 'video').id;
  app.insertAsset(a, 0, V, null);
  const e = app.project.tracks.find((t) => t.id === V).events[0];
  if (kind) app.edit('fixture', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === e.id ? { ...x, effects: [s.effects.createEffect(kind)] } : x)) })) }));
  app.seek(141120000 / 2);
  return { ev: e.id, track: V, asset: a };
}"""
SEC_FX = "(id) => { const e = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((x) => x.id === id); return e.effects.map((f) => ({ kind: f.kind, params: f.params })); }"
SEC_OPEN = """(id) => { const w = window.sandbox.workspace; w.eventWindow.open(id); }"""
UNDO = '() => window.sandbox.app.history.past.length'
# still.png's stripes (its pixels): green 500-599, blue 300-399, rows 100-390; it fills the 1920x1080 frame's height from x 240.
FRAME = lambda sx, sy: (240 + sx * 1.8, sy * 1.8)


def sec_window(page, left=0, width=660):
    page.locator('.chain-item:visible', has_text='Color Corrector (Secondary)').first.click()
    page.evaluate("([l, w]) => { const f = document.querySelector('.floating-window:not([hidden])'); f.style.left = l + 'px'; f.style.top = '40px'; f.style.width = w + 'px'; }", [left, width])
    page.wait_for_timeout(300)


def on_preview(page, sx, sy):
    """A still's pixel, where the Video Preview shows it."""
    b = page.locator('.preview-overlay').bounding_box()
    fx, fy = FRAME(sx, sy)
    return b['x'] + fx * b['width'] / 1920, b['y'] + fy * b['height'] / 1080


def picked(page, ev, before, timeout=8000):
    """Waits for a pick's edit (the effect's params differ from `before`)."""
    try:
        page.wait_for_function("([id, was]) => { const e = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((x) => x.id === id); return JSON.stringify(e.effects.map((f) => f.params)) !== was; }", [ev, json.dumps(before, separators=(',', ':'))], timeout=timeout)
    except Exception:
        pass
    page.wait_for_timeout(150)


def near(a, b, by):
    return abs(a - b) <= by


def part_s(p, base):
    b, ctx, page, logs = chromium(p, 1920, 1080, touch=False)
    page.goto(base + '/editor/')
    page.wait_for_function('() => window.sandbox && window.sandbox.app', timeout=30000)
    page.evaluate('() => window.sandbox.app.setPref("density", "compact")')
    ids = page.evaluate(SEC_FIXTURE, SEC)
    ev = ids['ev']
    page.evaluate(SEC_OPEN, ev)
    page.wait_for_timeout(500)
    sec_window(page)
    # Layout, as VEGAS's Custom tab.
    lay = page.evaluate("""() => { const q = (s) => document.querySelector(s); const r = (e) => e.getBoundingClientRect();
      const labels = (sel) => [...document.querySelectorAll(sel + ' .field-label, ' + sel + ' .check > span')].map((e) => e.textContent);
      const val = (n) => document.querySelector(`input[aria-label="${n}"]`).value;
      const slider = (n) => { const i = document.querySelector(`input[type=range][aria-label="${n}"]`); return [Number(i.min), Number(i.max)]; };
      return { wheel: r(q('.sec-wheel')).toJSON(), sliders: r(q('.sec-sliders')).toJSON(), left: r(q('.sec-bottom .sec-col:first-child')).toJSON(), right: r(q('.sec-bottom .sec-col:last-child')).toJSON(),
        top: labels('.sec-sliders'), lcol: labels('.sec-bottom .sec-col:first-child'), rcol: labels('.sec-bottom .sec-col:last-child'),
        vals: ['Rotate hue', 'Saturation', 'Gamma', 'Gain', 'Offset', 'Alpha', 'Luminance high', 'Saturation high', 'Hue center', 'Hue width', 'Chrominance angle', 'Chrominance magnitude'].map(val),
        ranges: ['Saturation', 'Gamma', 'Gain', 'Offset', 'Saturation high'].map(slider),
        colon: getComputedStyle(q('.sec-sliders .field-label'), '::after').content, droppers: [...document.querySelectorAll('.wheel-pick')].map((e) => [e.className.includes('left'), e.title.split(':')[0]]) }; }""")
    check('S the wheel is left of the six sliders, the limits below (luminance left, saturation and hue right)', lay['wheel']['right'] <= lay['sliders']['left'] and near(lay['wheel']['top'], lay['sliders']['top'], 30) and lay['left']['right'] <= lay['right']['left'] and lay['left']['top'] > lay['wheel']['bottom'], json.dumps([lay['wheel'], lay['sliders']])[:200])
    check('S VEGAS\'s labels, in its order', lay['top'] == ['Rotate hue', 'Saturation', 'Gamma', 'Gain', 'Offset', 'Alpha'] and lay['lcol'] == ['Select effect range', 'Show mask', 'Invert mask', 'Limit luminance', 'Low', 'High', 'Smooth'] and lay['rcol'] == ['Limit saturation', 'Low', 'High', 'Smooth', 'Limit hue', 'Center', 'Width', 'Smooth'] and lay['colon'] == '":"', json.dumps([lay['top'], lay['lcol'], lay['rcol'], lay['colon']]))
    check('S VEGAS\'s defaults with every digit', lay['vals'] == ['0.0', '1.000', '1.000', '1.000', '0.0', '1.000', '255.0', '162.0', '180.0', '360.0', '0.0', '0.000'], str(lay['vals']))
    check('S its sliders over VEGAS\'s display ranges (the fields take the whole range)', lay['ranges'] == [[0, 3], [0.01, 2], [0, 2], [-254, 254], [0, 162]], str(lay['ranges']))
    check('S the complement\'s eyedropper on the left, the effect color\'s on the right', lay['droppers'] == [[True, 'Select the complementary color'], [False, 'Select the effect color']], str(lay['droppers']))
    page.locator('.secondary:visible').screenshot(path=os.path.join(OUT, 'v033 S window.png'))
    # Narrow: one column, nothing cut off.
    page.evaluate("() => { document.querySelector('.floating-window:not([hidden])').style.width = '400px'; }")
    page.wait_for_timeout(300)
    nar = page.evaluate("""() => { const r = (s) => document.querySelector(s).getBoundingClientRect(); const p = document.querySelector('.effect-editor .effect-panel');
      return { wheel: r('.sec-wheel').toJSON(), sliders: r('.sec-sliders').toJSON(), left: r('.sec-bottom .sec-col:first-child').toJSON(), right: r('.sec-bottom .sec-col:last-child').toJSON(), over: p.scrollWidth - p.clientWidth }; }""")
    check('S narrow: the columns stack, nothing is cut off', nar['sliders']['top'] >= nar['wheel']['bottom'] - 1 and nar['right']['top'] >= nar['left']['bottom'] - 1 and nar['over'] <= 1, json.dumps(nar)[:240])
    page.locator('.secondary:visible').screenshot(path=os.path.join(OUT, 'v033 S narrow.png'))
    sec_window(page)
    # The wheel by mouse: one undo step; Esc gives a drag up; double-click resets.
    wb = page.locator('.chroma-wheel:visible').bounding_box()
    cx, cy = wb['x'] + wb['width'] / 2, wb['y'] + wb['height'] / 2
    import math
    tx, ty = cx + math.cos(math.radians(103.5)) * 32, cy - math.sin(math.radians(103.5)) * 32
    u0 = page.evaluate(UNDO)
    page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(tx, ty, steps=8); page.mouse.up()
    page.wait_for_timeout(200)
    ch = page.evaluate(SEC_FX, ev)[0]['params']['chrominance']
    check('S dragging on the wheel sets the angle and magnitude, one undo step', near(ch[0], 103.5, 1.5) and near(ch[1], 0.5, 0.02) and page.evaluate(UNDO) == u0 + 1 and page.locator('.effect-editor input[type=text][aria-label="Chrominance angle"]').input_value() == f'{ch[0]:.1f}', f'{ch}')
    u1 = page.evaluate(UNDO)
    page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 50, cy, steps=5)
    mid = page.evaluate(SEC_FX, ev)[0]['params']['chrominance']
    page.keyboard.press('Escape'); page.mouse.up()
    page.wait_for_timeout(200)
    check('S Esc during a drag gives it up', near(mid[0], 0, 1) and page.evaluate(SEC_FX, ev)[0]['params']['chrominance'] == ch and page.evaluate(UNDO) == u1, f'{mid} {page.evaluate(SEC_FX, ev)[0]["params"]["chrominance"]}')
    page.locator('.chroma-wheel:visible').dblclick()
    page.wait_for_timeout(150)
    check('S double-click resets the wheel', page.evaluate(SEC_FX, ev)[0]['params']['chrominance'] == [0, 0])
    page.locator('.chroma-wheel:visible').focus()
    for _ in range(3):
        page.keyboard.press('ArrowUp')
    page.keyboard.press('Shift+ArrowLeft')
    kb = page.evaluate(SEC_FX, ev)[0]['params']['chrominance']
    check('S keys: Up and Down the magnitude, Left and Right the angle', near(kb[0], 10, 1e-6) and near(kb[1], 0.03, 1e-6), str(kb))
    # Typed values: beyond the slider's range too.
    field = page.locator('.effect-editor input[type=text][aria-label="Chrominance angle"]')
    field.fill('241'); field.press('Enter')
    # (0.3.4: every setting has a row in the keyframe view too; the window's own field comes first.)
    sat = page.locator('.effect-editor input[type=text][aria-label="Saturation"]')
    sat.fill('5'); sat.press('Enter')
    low = page.locator('.effect-editor input[type=text][aria-label="Luminance low"]')
    low.fill('20'); low.press('Enter')
    page.wait_for_timeout(200)
    q = page.evaluate(SEC_FX, ev)[0]['params']
    check('S typed: Angle, Saturation 5 (past its slider), Low', q['chrominance'][0] == 241 and q['saturation'] == 5 and q['lumaLow'] == 20 and page.locator('.effect-editor input[type=range][aria-label="Saturation"]').input_value() == '3' and sat.input_value() == '5.000', json.dumps({k: q[k] for k in ('chrominance', 'saturation', 'lumaLow')}))
    page.evaluate("(id) => { const s = window.sandbox; s.app.edit('reset', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === id ? { ...x, effects: [{ ...s.effects.createEffect('color-corrector-secondary-2'), id: x.effects[0].id }] } : x)) })) })); }", ev)
    page.wait_for_timeout(200)
    # The eyedroppers and Select effect range on the Video Preview.
    gx, gy = on_preview(page, 550, 250)
    before = [f['params'] for f in page.evaluate(SEC_FX, ev)]
    u2 = page.evaluate(UNDO)
    sel0 = page.evaluate('() => [...window.sandbox.app.selection]')
    page.locator('.wheel-pick.right:visible').click()
    waiting = page.evaluate("() => [!!window.sandbox.app.pickTarget, document.querySelector('.wheel-pick.right').getAttribute('aria-pressed')]")
    page.mouse.click(gx, gy)
    picked(page, ev, before)
    q = page.evaluate(SEC_FX, ev)[0]['params']
    check('S effect color: green clicked on the preview sets green\'s hue (240.7°, as Saturate Greens\'), one undo step, nothing else selected', waiting == [True, 'true'] and q['chrominance'] == [240.71, 1] and page.evaluate(UNDO) == u2 + 1 and page.evaluate('() => [...window.sandbox.app.selection]') == sel0 and not page.evaluate('() => !!window.sandbox.app.pickTarget'), f'{waiting} {q["chrominance"]}')
    before = [f['params'] for f in page.evaluate(SEC_FX, ev)]
    page.locator('.wheel-pick.left:visible').click()
    page.mouse.click(gx, gy)
    picked(page, ev, before)
    check('S complementary color: the hue across (60.7°)', page.evaluate(SEC_FX, ev)[0]['params']['chrominance'] == [60.71, 1], str(page.evaluate(SEC_FX, ev)[0]['params']['chrominance']))
    u3 = page.evaluate(UNDO)
    page.locator('.wheel-pick.right:visible').click()
    page.keyboard.press('Escape')
    page.mouse.click(gx, gy)
    page.wait_for_timeout(600)
    esc = page.evaluate("() => [!!window.sandbox.app.pickTarget, document.querySelector('.wheel-pick.right').getAttribute('aria-pressed')]")
    page.locator('.sec-select .icon-btn:visible').click()
    page.locator('.sec-select .icon-btn:visible').click()
    again = page.evaluate("() => [!!window.sandbox.app.pickTarget, document.querySelector('.sec-select .icon-btn').getAttribute('aria-pressed')]")
    check('S Esc, or the same button again, gives a pick up: nothing changes', esc == [False, 'false'] and again == [False, 'false'] and page.evaluate(UNDO) == u3 and page.evaluate(SEC_FX, ev)[0]['params']['chrominance'] == [60.71, 1], f'{esc} {again}')
    bx0, by0 = on_preview(page, 320, 120)
    bx1, by1 = on_preview(page, 380, 380)
    before = [f['params'] for f in page.evaluate(SEC_FX, ev)]
    page.locator('.sec-select .icon-btn:visible').click()
    page.mouse.move(bx0, by0); page.mouse.down(); page.mouse.move(bx1, by1, steps=6)
    page.screenshot(path=os.path.join(OUT, 'v033 S range.png'))
    page.mouse.up()
    picked(page, ev, before)
    q = page.evaluate(SEC_FX, ev)[0]['params']
    check('S Select effect range: a rectangle over blue sets blue\'s limits (luminance 29.1, saturation 114.1, hue 347.1°)', [q['lumaLow'], q['lumaHigh'], q['satLow'], q['satHigh'], q['hueCenter'], q['hueWidth'], q['lumaEnable'], q['satEnable'], q['hueEnable']] == [29.07, 29.07, 114.07, 114.07, 347.081, 0, True, True, True], json.dumps(q)[:300])
    u4 = page.evaluate(UNDO)
    page.locator('.wheel-pick.right:visible').click()
    bk = on_preview(page, 20, 20)
    page.mouse.click(*bk)
    page.wait_for_function("() => /Nothing is drawn/.test(document.querySelector('.sec-note').textContent)", timeout=8000)
    check('S a click where the picture has nothing changes nothing, and says so', page.evaluate(UNDO) == u4, page.locator('.sec-note:visible').inner_text())
    # As it enters the effect: an Invert before it makes green read as magenta.
    page.evaluate("(id) => { const s = window.sandbox; s.app.edit('invert first', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === id ? { ...x, effects: [s.effects.createEffect('invert'), ...x.effects, s.effects.createEffect('invert')] } : x)) })) })); }", ev)
    page.wait_for_timeout(400)
    sec_window(page)
    before = [f['params'] for f in page.evaluate(SEC_FX, ev)]
    page.locator('.wheel-pick.right:visible').click()
    page.mouse.click(gx, gy)
    picked(page, ev, before)
    fx = page.evaluate(SEC_FX, ev)
    check('S Event FX: the picture as it enters this effect (an Invert before counts, one after does not)', [f['kind'] for f in fx] == ['invert', SEC, 'invert'] and fx[1]['params']['chrominance'] == [60.71, 1], str(fx[1]['params']['chrominance']))
    page.locator('.wheel-pick.right:visible').click()
    waited = page.evaluate('() => !!window.sandbox.app.pickTarget')
    page.evaluate('() => window.sandbox.workspace.eventWindow.close()')
    check('S closing the window ends a pick that waits', waited and not page.evaluate('() => !!window.sandbox.app.pickTarget'))
    # Video Output FX and Track FX read their own pictures.
    page.evaluate("(id) => { const s = window.sandbox; s.app.edit('plain', (p) => ({ ...p, outputEffects: [s.effects.createEffect('invert'), s.effects.createEffect('color-corrector-secondary-2')], tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === id ? { ...x, effects: [] } : x)) })) })); s.workspace.chainWindow.open({ kind: 'output' }); }", ev)
    page.wait_for_timeout(500)
    page.locator('.chain-item:visible', has_text='Color Corrector (Secondary)').first.click()
    page.evaluate("() => { const f = [...document.querySelectorAll('.floating-window')].find((w) => !w.hidden && w.querySelector('.secondary')); f.style.left = '0px'; f.style.top = '40px'; f.style.width = '660px'; }")
    page.wait_for_timeout(300)
    OUTFX = '() => window.sandbox.app.project.outputEffects.map((f) => f.params)'
    was = page.evaluate(OUTFX)
    page.locator('.wheel-pick.right:visible').click()
    page.mouse.click(gx, gy)
    try:
        page.wait_for_function("(was) => JSON.stringify(window.sandbox.app.project.outputEffects.map((f) => f.params)) !== was", json.dumps(was, separators=(',', ':')), timeout=8000)
    except Exception:
        pass
    check('S Video Output FX: the finished frame with the Output FX before it (inverted green: 60.7°)', page.evaluate(OUTFX)[1]['chrominance'] == [60.71, 1], str(page.evaluate(OUTFX)[1].get('chrominance')))
    page.evaluate("(tr) => { const s = window.sandbox; s.workspace.chainWindow.close(); s.app.edit('track', (p) => ({ ...p, outputEffects: [], tracks: p.tracks.map((t) => (t.id === tr ? { ...t, videoEffects: [s.effects.createEffect('color-corrector-secondary-2')] } : t)) })); s.workspace.chainWindow.open({ kind: 'track', trackId: tr }); }", ids['track'])
    page.wait_for_timeout(500)
    page.locator('.chain-item:visible', has_text='Color Corrector (Secondary)').first.click()
    page.evaluate("() => { const f = [...document.querySelectorAll('.floating-window')].find((w) => !w.hidden && w.querySelector('.secondary')); f.style.left = '0px'; f.style.top = '40px'; f.style.width = '660px'; }")
    page.wait_for_timeout(300)
    TRFX = "(tr) => window.sandbox.app.project.tracks.find((t) => t.id === tr).videoEffects.map((f) => f.params)"
    was = page.evaluate(TRFX, ids['track'])
    page.locator('.wheel-pick.right:visible').click()
    page.mouse.click(gx, gy)
    try:
        page.wait_for_function("([tr, was]) => JSON.stringify(window.sandbox.app.project.tracks.find((t) => t.id === tr).videoEffects.map((f) => f.params)) !== was", [ids['track'], json.dumps(was, separators=(',', ':'))], timeout=8000)
    except Exception:
        pass
    check('S Video Track FX: the track\'s picture', page.evaluate(TRFX, ids['track'])[0]['chrominance'] == [240.71, 1], str(page.evaluate(TRFX, ids['track'])[0].get('chrominance')))
    page.evaluate("() => { const s = window.sandbox; s.workspace.chainWindow.close(); }")
    # Studio levels: a video's values as effects work on them (16-235), not spread out again: the same pick on
    # clipA's blue bar (its pixels 640-760) in a full-range and a studio-levels project.
    def blue_pick(studio):
        got = page.evaluate("""async (studio) => {
          const s = window.sandbox, app = s.app;
          app.newProject();
          const f = new File([await (await fetch('/test-media/clipA.mp4')).blob()], 'clipA.mp4');
          await app.importFiles([f]);
          for (const n of [...app.notices]) app.dismiss(n.id);
          if (studio) app.edit('studio', (p) => ({ ...p, settings: { ...p.settings, videoLevels: 'studio' } }));
          const a = Object.values(app.project.assets)[0].id;
          const V = app.project.tracks.find((t) => t.type === 'video').id;
          app.insertAsset(a, 0, V, null);
          const e = app.project.tracks.find((t) => t.id === V).events[0];
          app.edit('fx', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === e.id ? { ...x, effects: [s.effects.createEffect('color-corrector-secondary-2')] } : x)) })) }));
          app.seek(141120000 / 2);
          s.workspace.eventWindow.open(e.id);
          return e.id; }""", studio)
        page.wait_for_timeout(1200)
        sec_window(page)
        ob = page.locator('.preview-overlay').bounding_box()
        before = [x['params'] for x in page.evaluate(SEC_FX, got)]
        page.locator('.sec-select .icon-btn:visible').click()
        page.mouse.click(ob['x'] + 1050 * ob['width'] / 1920, ob['y'] + 450 * ob['height'] / 1080)
        picked(page, got, before)
        q = page.evaluate(SEC_FX, got)[0]['params']
        page.evaluate('() => window.sandbox.workspace.eventWindow.close()')
        return q
    full, studio = blue_pick(False), blue_pick(True)
    k = 219 / 255
    check('S studio levels: a video read as the effect gets it (16-235: saturation x 219/255, luminance 16 + 219/255 of it)', full['hueEnable'] and near(full['satLow'], 114, 4) and near(studio['satLow'], full['satLow'] * k, 1.5) and near(studio['lumaLow'], 16 + full['lumaLow'] * k, 1.5) and near(studio['hueCenter'], full['hueCenter'], 1.5), json.dumps([[full[x] for x in ('lumaLow', 'satLow', 'hueCenter')], [studio[x] for x in ('lumaLow', 'satLow', 'hueCenter')]]))
    # A preset, saved and reopened.
    ids = page.evaluate(SEC_FIXTURE, SEC)
    ev = ids['ev']
    page.evaluate(SEC_OPEN, ev)
    page.wait_for_timeout(500)
    sec_window(page)
    sel = page.locator('.effect-panel select').first
    opts = sel.locator('option').all_inner_texts()
    sel.select_option(label='Saturate Greens')
    page.wait_for_timeout(300)
    q = page.evaluate(SEC_FX, ev)[0]['params']
    check('S VEGAS\'s six presets, Saturate Greens applied', all(n in opts for n in ['Invert Color', 'Desaturate All but Reds', 'Desaturate Highs', 'Boost Mids', 'Darken Mids', 'Saturate Greens']) and [q['saturation'], q['hueCenter'], q['hueWidth'], q['hueSmooth']] == [2.5, 240.7, 30, 30], str(opts))
    had = page.evaluate(SEC_FX, ev)
    saved = json.loads(page.evaluate('() => window.sandbox.app.serialize()'))
    page.evaluate("async (t) => { await window.sandbox.workspace.openText(t, 'v033 secondary.sbx'); }", json.dumps(saved))
    page.wait_for_timeout(500)
    check('S saved in format 16 and reopened with its settings', saved['version'] == 16 and page.evaluate(SEC_FX, ev) == had, str(saved['version']))
    # 0.2.4's version: its window offers the current one.
    page.evaluate('() => { const w = window.sandbox.workspace; w.eventWindow.isOpen && w.eventWindow.close(); }')
    ids = page.evaluate(SEC_FIXTURE, 'color-corrector-secondary')
    ev = ids['ev']
    page.evaluate(SEC_OPEN, ev)
    page.wait_for_timeout(500)
    page.locator('.chain-item:visible', has_text='Color Corrector (Secondary)').first.click()
    page.wait_for_timeout(300)
    u5 = page.evaluate(UNDO)
    page.get_by_role('button', name='Use the current version').click()
    page.wait_for_timeout(400)
    fx = page.evaluate(SEC_FX, ev)
    check('S 0.2.4\'s Secondary: Use the current version gives VEGAS\'s, one undo step, its window laid out as VEGAS\'s', fx[0]['kind'] == SEC and page.evaluate(UNDO) == u5 + 1 and page.locator('.secondary:visible').count() == 1, f"{fx[0]['kind']} {page.evaluate(UNDO) - u5} {page.locator('.secondary:visible').count()}")
    page.evaluate('() => { const w = window.sandbox.workspace; w.eventWindow.isOpen && w.eventWindow.close(); }')
    # X Goes Crazy.veg: its Secondary (VEGAS's Invert Color) as the new one.
    if os.path.exists(os.path.join(harness.MEDIA, 'veg', 'X Goes Crazy.veg')):
        page.evaluate("async (n) => { const f = new File([await (await fetch('/test-media/veg/' + encodeURIComponent(n))).blob()], n); await window.sandbox.workspace.importNative(f); }", 'X Goes Crazy.veg')
        page.wait_for_timeout(1500)
        got = page.evaluate("""() => { const p = window.sandbox.app.project; const all = [...(p.outputEffects ?? []), ...p.tracks.flatMap((t) => [...(t.videoEffects ?? []), ...(t.postEffects ?? []), ...t.events.flatMap((e) => e.effects ?? [])]), ...Object.values(p.assets).flatMap((a) => a.effects ?? [])];
          return all.filter((f) => /color-corrector-secondary/.test(f.kind)).map((f) => ({ kind: f.kind, params: f.params })); }""")
        want = {'chrominance': [0, 0], 'rotateHue': 180, 'saturation': 1, 'gamma': 1, 'gain': 1, 'offset': 0, 'alpha': 1, 'showMask': False, 'invertMask': False, 'lumaEnable': True, 'lumaLow': 0, 'lumaHigh': 255, 'lumaSmooth': 0, 'satEnable': True, 'satLow': 0, 'satHigh': 162, 'satSmooth': 0, 'hueEnable': True, 'hueCenter': 180, 'hueWidth': 360, 'hueSmooth': 0}
        check('S X Goes Crazy.veg: its Secondary imported as VEGAS\'s, every value', len(got) == 1 and got[0]['kind'] == SEC and got[0]['params'] == want, json.dumps(got)[:300])
    else:
        print('SKIP S X Goes Crazy.veg is not here')
    check('S no page errors', not logs, str(logs[:3]))
    b.close()
    # By finger (Chrome touch events): the wheel, an eyedropper and a range on the preview.
    b, ctx, page, logs = chromium(p, 1366, 1024, touch=True)
    page.goto(base + '/editor/')
    page.wait_for_function('() => window.sandbox && window.sandbox.app', timeout=30000)
    page.evaluate('() => window.sandbox.app.setPref("density", "touch")')
    f = Fingers(ctx, page)
    ids = page.evaluate(SEC_FIXTURE, SEC)
    ev = ids['ev']
    page.evaluate(SEC_OPEN, ev)
    page.wait_for_timeout(600)
    page.locator('.chain-item:visible', has_text='Color Corrector (Secondary)').first.click()
    page.wait_for_timeout(300)
    full = page.evaluate("() => { const f = document.querySelector('.floating-window:not([hidden])').getBoundingClientRect(); return f.width >= innerWidth - 2; }")
    if not full:
        page.evaluate("() => { const f = document.querySelector('.floating-window:not([hidden])'); f.style.left = '0px'; f.style.top = '40px'; f.style.width = '520px'; }")
    page.wait_for_timeout(300)
    wb = page.locator('.chroma-wheel:visible').bounding_box()
    cx, cy = wb['x'] + wb['width'] / 2, wb['y'] + wb['height'] / 2
    u0 = page.evaluate(UNDO)
    f.path([(cx, cy), (cx + math.cos(math.radians(241)) * 48, cy - math.sin(math.radians(241)) * 48)])
    ch = page.evaluate(SEC_FX, ev)[0]['params']['chrominance']
    check('S by finger: the wheel follows a finger, one undo step', near(ch[0], 241, 1.5) and near(ch[1], 0.75, 0.02) and page.evaluate(UNDO) == u0 + 1, str(ch))
    touch_sizes = page.evaluate("() => [...document.querySelectorAll('.wheel-pick, .sec-select .icon-btn')].map((e) => Math.round(e.getBoundingClientRect().width))")
    check('S by finger: the eyedroppers are touch-sized', all(w >= 34 for w in touch_sizes), str(touch_sizes))
    if full:
        print('NOTE S the window fills the screen here: the preview picks by finger run with it hidden')
    else:
        gx, gy = on_preview(page, 550, 250)
        before = [x['params'] for x in page.evaluate(SEC_FX, ev)]
        page.locator('.wheel-pick.right:visible').scroll_into_view_if_needed()
        f.el(page.locator('.wheel-pick.right:visible'))
        f.tap(gx, gy)
        picked(page, ev, before)
        check('S by finger: the effect color tapped on the preview', page.evaluate(SEC_FX, ev)[0]['params']['chrominance'] == [240.71, 1], str(page.evaluate(SEC_FX, ev)[0]['params']['chrominance']))
        before = [x['params'] for x in page.evaluate(SEC_FX, ev)]
        # Chrome's synthetic taps: one right after another can be dropped (as after a drag); rest first.
        page.wait_for_timeout(600)
        page.locator('.sec-select .icon-btn:visible').scroll_into_view_if_needed()
        f.el(page.locator('.sec-select .icon-btn:visible'))
        armed = page.evaluate('() => !!window.sandbox.app.pickTarget')
        f.path([on_preview(page, 320, 120), on_preview(page, 380, 380)])
        picked(page, ev, before)
        q = page.evaluate(SEC_FX, ev)[0]['params']
        check('S by finger: a range dragged over blue', armed and [q['lumaLow'], q['satLow'], q['hueCenter']] == [29.07, 114.07, 347.081], f'{armed} ' + json.dumps(q)[:200])
    page.locator('.secondary:visible').screenshot(path=os.path.join(OUT, 'v033 S touch.png'))
    check('S by finger: no page errors', not logs, str(logs[:3]))
    b.close()


def main():
    if not os.path.exists(os.path.join(harness.DIST, 'editor', 'index.html')):
        sys.exit('Build first (npm run build).')
    srv = harness.serve()
    base = f'http://127.0.0.1:{srv.server_port}'
    with sync_playwright() as p:
        for name, part in [('N', part_n), ('A', part_a), ('R', part_r), ('B', part_b), ('C', part_c), ('G', part_g), ('E', part_e), ('D', part_d), ('I', part_i), ('S', part_s)]:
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
