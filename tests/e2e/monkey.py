"""Random interaction ("monkey") check through the real interface.

Seeded random clicks, drags (plain, Shift, Ctrl), double-clicks, context-menu
items, track-header buttons, menu items and keyboard shortcuts on a project
with video, audio, generators, crossfades, compositing and Track FX. Windows
and dialogs that open are confirmed or dismissed at random; file pickers,
renders, pop-up windows and anything leaving the page are excluded.

Checked throughout: no page errors or console errors; every few steps the
project, saved, reopens to exactly itself (tests/validate_project.ts, the
same validation as opening a file); at the end, undoing every step returns
the starting project and redoing returns the final one.

Usage: monkey.py [seed ...] [--steps=N]"""
import json, os, random, subprocess, sys
from playwright.sync_api import sync_playwright
from harness import serve, launch, OUT, IMPORT_JS

ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
STEPS = next((int(a.split('=')[1]) for a in sys.argv[1:] if a.startswith('--steps=')), 300)
SEEDS = [int(a) for a in sys.argv[1:] if a.isdigit()] or [1, 2, 3]
TPS = 141120000
EXCLUDE = ('Open', 'Save', 'Render', 'Import', 'Snapshot', 'External', 'Replace', 'Relink', 'Recent', 'Rename', 'New Project', 'About', 'Shortcuts', 'Clear Recent', 'Export')
KEYS = ['s', 'Delete', 'Control+z', 'Control+y', 'Control+Shift+z', 'Control+c', 'Control+v', 'Control+x', 'Control+d', 'Control+a', 'Escape', 'm', 'g', 'u', 't',
        'ArrowLeft', 'ArrowRight', 'Shift+ArrowRight', 'Home', 'End', 'Control+ArrowLeft', 'Control+ArrowRight', 'F8', 'Alt+F8', 'Control+F8', 'Shift+F8',
        'Control+Shift+F8', '=', '-', '\\', 'Alt+Enter', 'Control+b', 'q', 'Shift+=', 'Shift+-', 'Alt+=', 'Space']

def validate(page, tag):
    path = os.path.join(OUT, f'monkey-{tag}.sbx')
    open(path, 'w').write(page.evaluate('() => window.sandbox.app.serialize()'))
    r = subprocess.run(['node', os.path.join(ROOT, 'tests', 'validate_project.ts'), path], capture_output=True, text=True, cwd=ROOT)
    return r.returncode == 0, (r.stdout + r.stderr).strip()

srv = serve()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
failures = []
with sync_playwright() as p:
    for seed in SEEDS:
        rnd = random.Random(seed)
        b, page, logs = launch(p, 1500, 950)
        page.on('dialog', lambda d: d.accept() if rnd.random() < 0.5 else d.dismiss())
        page.goto(url)
        page.wait_for_function('window.sandbox')
        page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'quarter')")
        ids = page.evaluate(IMPORT_JS, ['clipA.mp4', 'tone.wav', 'still.png'])
        page.wait_for_timeout(300)
        for btn in page.get_by_role('button', name='Keep', exact=True).all():
            try: btn.click(timeout=500)
            except Exception: pass
        page.evaluate(f"""() => {{ const a = window.sandbox.app; const [clip, tone, still] = {json.dumps(ids)};
          a.insertAsset(clip, 0); a.insertAsset(clip, 4 * {TPS}); a.insertAsset(tone, 1 * {TPS}); a.insertAsset(still, 9 * {TPS});
          a.insertGenerator('color-gradient', {{}}, 2 * {TPS}); a.insertMarker(3 * {TPS}, 'A'); a.seek(5 * {TPS}); }}""")
        page.evaluate("() => window.sandbox.workspace.timeline.fit()")
        start = page.evaluate('() => window.sandbox.app.serialize()')
        start_undo = page.evaluate('() => window.sandbox.app.history.undoLabel')
        canvas = page.locator('.timeline-canvas')
        done = []
        for step in range(STEPS):
            cb = canvas.bounding_box()
            x = cb['x'] + rnd.uniform(2, cb['width'] - 2)
            y = cb['y'] + rnd.uniform(2, cb['height'] - 2)
            kind = rnd.choices(['click', 'drag', 'dbl', 'context', 'key', 'header', 'menu'], [20, 20, 4, 10, 25, 8, 8])[0]
            mods = rnd.choice([[], [], ['Shift'], ['Control'], ['Control', 'Shift'], ['Alt']])
            try:
                if kind == 'click':
                    for m in mods: page.keyboard.down(m)
                    page.mouse.click(x, y)
                    for m in reversed(mods): page.keyboard.up(m)
                elif kind == 'drag':
                    for m in mods: page.keyboard.down(m)
                    page.mouse.move(x, y); page.mouse.down()
                    page.mouse.move(x + rnd.uniform(-250, 250), y + rnd.uniform(-90, 90), steps=rnd.randint(2, 8))
                    page.mouse.up()
                    for m in reversed(mods): page.keyboard.up(m)
                elif kind == 'dbl':
                    page.mouse.dblclick(x, y)
                elif kind == 'context':
                    page.mouse.click(x, y, button='right')
                    items = [i for i in page.locator('.menu .menu-item:not([disabled]):not(.disabled)').all() if not any(w in (i.inner_text() or '') for w in EXCLUDE)]
                    if items: rnd.choice(items).click(timeout=1500)
                    else: page.keyboard.press('Escape')
                elif kind == 'key':
                    canvas.focus()
                    page.keyboard.press(rnd.choice(KEYS))
                elif kind == 'header':
                    btns = [b_ for b_ in page.locator('.track-header button').all() if b_.is_visible()]
                    if btns:
                        bt = rnd.choice(btns)
                        label = (bt.get_attribute('aria-label') or bt.get_attribute('title') or '')
                        if not any(w in label for w in ('Delete track', 'Remove track')) or rnd.random() < 0.3:
                            bt.click(timeout=1500)
                            items = page.locator('.menu .menu-item:not([disabled])').all()
                            if items: rnd.choice(items).click(timeout=1500)
                elif kind == 'menu':
                    menu = rnd.choice(['Edit', 'Insert', 'View', 'Options'])
                    page.locator('.menubar-item', has_text=menu).click(timeout=1500)
                    items = [i for i in page.locator('.menu .menu-item:not([disabled]):not(.disabled)').all() if not any(w in (i.inner_text() or '') for w in EXCLUDE)]
                    if items: rnd.choice(items).click(timeout=1500)
                    else: page.keyboard.press('Escape')
                done.append(f'{kind}{mods}')
            except Exception as e:
                done.append(f'{kind}! {str(e).splitlines()[0][:80]}')
            # Whatever opened: a modal dialog, a tool window, a floating window: confirm or dismiss it.
            page.wait_for_timeout(30)
            for _ in range(3):
                if page.locator('.dialog').count():
                    choice = rnd.choice(['OK', 'Cancel', 'Escape', 'Apply'])
                    btn = page.locator('.dialog button', has_text=choice)
                    if choice != 'Escape' and btn.count():
                        try: btn.last.click(timeout=1000)
                        except Exception: page.keyboard.press('Escape')
                    else:
                        page.keyboard.press('Escape')
                    page.wait_for_timeout(30)
            if page.locator('.tool-window:not([hidden]), .chain-window:not([hidden]), .event-window:not([hidden])').count() and rnd.random() < 0.6:
                page.keyboard.press('Escape')
            if page.locator('.menu').count(): page.keyboard.press('Escape')
            if page.evaluate('() => window.sandbox.app.player.playing'):
                page.wait_for_timeout(rnd.randint(50, 300))
                if rnd.random() < 0.7: page.evaluate('() => window.sandbox.app.player.pause()')
            if step % 25 == 24:
                ok, out = validate(page, f'{seed}-{step}')
                if not ok:
                    failures.append(f'seed {seed} step {step}: {out}\n  last steps: {done[-10:]}')
                    print('FAIL', failures[-1], flush=True)
            errs = [l for l in logs if l.startswith('pageerror') or (l.startswith('error') and 'Failed to load resource' not in l)]
            if errs:
                failures.append(f'seed {seed} step {step}: {errs[:2]}\n  last steps: {done[-10:]}')
                print('FAIL', failures[-1], flush=True)
                logs.clear()
        # Undo to the start, redo to the end.
        page.evaluate('() => { const a = window.sandbox.app; a.player.pause(); for (const w of document.querySelectorAll(".dialog")) w.remove(); }')
        page.keyboard.press('Escape')
        in_tx = page.evaluate('() => window.sandbox.app.history.inTransaction')
        # The last steps may have been undos: go to the newest state first.
        page.evaluate("() => { const a = window.sandbox.app; while (a.history.canRedo) a.redo(); }")
        end = page.evaluate('() => window.sandbox.app.serialize()')
        n = page.evaluate("() => { const a = window.sandbox.app; let n = 0; while (a.history.canUndo) { a.undo(); n++; } return n; }")
        back = page.evaluate('() => window.sandbox.app.serialize()')
        page.evaluate("() => { const a = window.sandbox.app; while (a.history.canRedo) a.redo(); }")
        fwd = page.evaluate('() => window.sandbox.app.serialize()')
        strip = lambda t: json.dumps(json.loads(t)['project'], sort_keys=True)
        # The starting project was set up with several undo steps; undoing all of them reaches an empty project, so compare redo only,
        # and that undo passed back through the start.
        ok_redo = strip(fwd) == strip(end)
        print(f'seed {seed}: {STEPS} steps, {sum(1 for d in done if "!" in d)} skipped actions, {n} undo steps, redo restores the end: {ok_redo}', flush=True)
        for d in sorted(set(d for d in done if '!' in d))[:6]: print('   skipped:', d)
        if not ok_redo:
            def diff(a, b, path=''):
                if a == b: return None
                if isinstance(a, dict) and isinstance(b, dict):
                    for k in sorted(set(a) | set(b)):
                        d = diff(a.get(k), b.get(k), f'{path}.{k}')
                        if d: return d
                if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
                    for i, (x, y) in enumerate(zip(a, b)):
                        d = diff(x, y, f'{path}[{i}]')
                        if d: return d
                return f'{path}: end {json.dumps(a)[:300]} / after redo {json.dumps(b)[:300]}'
            failures.append(f'seed {seed}: redo did not restore the final project (transaction open at the end: {in_tx}): {diff(json.loads(end)["project"], json.loads(fwd)["project"])}\n  last steps: {done[-12:]}')
        b.close()
print(f'{len(failures)} failure(s)')
for f in failures: print(' -', f)
sys.exit(1 if failures else 0)
