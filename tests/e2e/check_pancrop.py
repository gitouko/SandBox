"""Event FX window and Pan/Crop workspace with the owner's project (tests/e2e/media/test.sbx
and fredcrazy.mp4, private, not in the repository): resizing, maximizing, camera vs event
state, move/resize/rotate gestures as single undo steps, cancel, event switching during a
gesture, field sync, high-DPI backing stores and square corners."""
import json, math, os, sys, time
from playwright.sync_api import sync_playwright
from harness import serve, launch, MEDIA, OWNER_SBX

srv = serve()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
sbx = open(os.path.join(MEDIA, OWNER_SBX)).read()
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''))
    if not ok: failures.append(name)

OPEN = """async (t) => {
  const { app, workspace } = window.sandbox;
  await workspace.openText(t, 'test.sbx');
  const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4');
  await app.relink(Object.values(app.project.assets)[0], f, null);
}"""
KEY = "(id) => JSON.stringify(window.sandbox.app.project.tracks.flatMap(t => t.events).find(e => e.id === id).panCrop)"
STATE = """() => { const a = window.sandbox.app; return { inTx: a.history.inTransaction, undo: a.history.undoLabel, canUndo: a.history.canUndo }; }"""

for scale in (1, 1.5):
    with sync_playwright() as p:
        b, page, logs = launch(p, 1707, 1067, scale)
        page.goto(url)
        page.wait_for_function('window.sandbox')
        page.evaluate(OPEN, sbx)
        ev = '257ae9e1e4a6'  # a long event on Video 1 (offset 0.5 s)
        page.evaluate(f"() => {{ const a = window.sandbox.app; a.seek(296352000 + 30000000); a.select(['{ev}']); window.sandbox.workspace.eventWindow.open('{ev}'); }}")
        time.sleep(1.2)
        win = page.locator('.event-window')
        canvas = page.locator('canvas.pancrop-canvas')
        cb = canvas.bounding_box()
        dims = page.evaluate("() => { const c = document.querySelector('canvas.pancrop-canvas'); return [c.width, c.height, c.clientWidth, c.clientHeight, devicePixelRatio]; }")
        check(f'@{scale}x workspace backing store matches CSS size × devicePixelRatio', abs(dims[0] - round(dims[2] * dims[4])) <= 1 and abs(dims[1] - round(dims[3] * dims[4])) <= 1, str(dims))
        check(f'@{scale}x workspace is large', cb['width'] > 500 and cb['height'] > 300, f"{cb['width']:.0f}×{cb['height']:.0f}")
        if scale == 1:
            page.screenshot(path='pancrop_window.png')

        # Window resize from the south-east grip, then maximize and restore.
        wb = win.bounding_box()
        grip = page.locator('.event-window .resize-grip.se').bounding_box()
        gx, gy = grip['x'] + grip['width'] / 2, grip['y'] + grip['height'] / 2
        before_key = page.evaluate(KEY, ev)
        undo_before = page.evaluate(STATE)
        page.mouse.move(gx, gy); page.mouse.down(); page.mouse.move(gx - 150, gy - 100, steps=5); page.mouse.up()
        wb2 = win.bounding_box()
        check(f'@{scale}x window resizes from its corner', abs((wb['width'] - wb2['width']) - 150) < 3 and abs((wb['height'] - wb2['height']) - 100) < 3, f"{wb['width']:.0f}×{wb['height']:.0f} → {wb2['width']:.0f}×{wb2['height']:.0f}")
        time.sleep(0.3)
        cb2 = canvas.bounding_box()
        check(f'@{scale}x workspace follows the window size', cb2['width'] < cb['width'] - 100, f"{cb['width']:.0f} → {cb2['width']:.0f}")
        check(f'@{scale}x window geometry does not touch the project or history', page.evaluate(KEY, ev) == before_key and page.evaluate(STATE) == undo_before)
        page.locator('.event-window .window-title').dblclick(position={'x': 120, 'y': 12})
        time.sleep(0.2)
        mb = win.bounding_box()
        vp = page.viewport_size
        check(f'@{scale}x double-click on the title maximizes', abs(mb['width'] - vp['width']) < 2 and abs(mb['height'] - vp['height']) < 2)
        page.get_by_role('button', name='Restore').click()
        time.sleep(0.2)
        rb = win.bounding_box()
        check(f'@{scale}x restore returns to the previous size', abs(rb['width'] - wb2['width']) < 2)
        # Shrinking the browser keeps the title bar reachable.
        page.set_viewport_size({'width': 900, 'height': 600})
        time.sleep(0.3)
        sb = win.bounding_box()
        check(f'@{scale}x window stays reachable in a smaller viewport', sb['x'] < 900 - 60 and sb['y'] >= 0 and sb['y'] < 600 - 25 and sb['width'] <= 900, json.dumps({k: round(v) for k, v in sb.items()}))
        page.set_viewport_size({'width': 1707, 'height': 1067})
        page.get_by_role('button', name='Maximize').click()
        time.sleep(0.4)
        page.locator('.pancrop-tools').get_by_role('button', name='Fit the box and source in view').click()
        time.sleep(0.3)
        cb = canvas.bounding_box()

        # Zooming the workspace changes the view, never the event.
        k0 = page.evaluate(KEY, ev)
        page.mouse.move(cb['x'] + cb['width'] / 2, cb['y'] + cb['height'] / 2)
        page.mouse.wheel(0, -300)
        time.sleep(0.2)
        check(f'@{scale}x wheel zoom leaves the Pan/Crop state alone', page.evaluate(KEY, ev) == k0 and not page.evaluate(STATE)['inTx'])
        page.locator('.pancrop-tools').get_by_role('button', name='Fit the box and source in view').click()
        time.sleep(0.3)

        geo = page.evaluate(f"""() => {{
          const w = window.sandbox.workspace.eventWindow; const ed = w.editor; const e = ed.event();
          const s = ed.state(e).state; const g = ed.geometry(s); const r = ed.canvas.getBoundingClientRect();
          return {{ cx: r.left + g.center[0], cy: r.top + g.center[1], zoom: ed.camera.zoom, se: g.handles.find(x => x.handle === 'se').p.map((v, i) => v + (i ? r.top : r.left)), e: g.handles.find(x => x.handle === 'e').p.map((v, i) => v + (i ? r.top : r.left)), rot: [r.left + g.rotate[0], r.top + g.rotate[1]], s }};
        }}""")
        s0 = geo['s']
        # Move: the canvas must survive the drag and the drag must be one undo step.
        page.evaluate("() => { window.__c0 = document.querySelector('canvas.pancrop-canvas'); }")
        page.keyboard.up('Shift')
        x0, y0 = geo['cx'] + 20, geo['cy'] + 20
        page.mouse.move(x0, y0); page.mouse.down()
        for i in range(1, 21):
            page.mouse.move(x0 + i * 4, y0 + i * 1)
        mid = page.evaluate("() => ({ same: window.__c0 === document.querySelector('canvas.pancrop-canvas'), inTx: window.sandbox.app.history.inTransaction, x: Number(document.querySelector('.pancrop-props input').value) })")
        page.mouse.up()
        after = page.evaluate(STATE)
        s1 = json.loads(page.evaluate(KEY, ev))['keys'][0]
        expect_dx = 80 / geo['zoom']
        check(f'@{scale}x box drag keeps its canvas and shows live values', mid['same'] and mid['inTx'] and abs(mid['x'] - s1['x']) < 0.02, json.dumps(mid))
        check(f'@{scale}x box drag closes its transaction as one undo step', not after['inTx'] and after['undo'] == 'Move Pan/Crop box', json.dumps(after))
        check(f'@{scale}x box moves by the pointer distance in source pixels', abs((s1['x'] - s0['x']) - expect_dx) < 8 / geo['zoom'] + 0.01 and abs((s1['y'] - s0['y']) - 20 / geo['zoom']) < 8 / geo['zoom'] + 0.01, f"dx {s1['x'] - s0['x']:.2f} (expected {expect_dx:.2f}), dy {s1['y'] - s0['y']:.2f}")
        page.evaluate('() => window.sandbox.app.undo()')
        check(f'@{scale}x undo restores the box', json.loads(page.evaluate(KEY, ev))['keys'][0]['x'] == s0['x'])

        # Resize from a corner with the aspect locked: centered, aspect kept, one undo step.
        sx, sy = geo['se']
        page.mouse.move(sx, sy); page.mouse.down(); page.mouse.move(sx + 40, sy + 40, steps=8); page.mouse.up()
        s2 = json.loads(page.evaluate(KEY, ev))['keys'][0]
        check(f'@{scale}x corner resize keeps aspect and center', abs(s2['w'] / s2['h'] - s0['w'] / s0['h']) < 1e-6 and abs(s2['x'] - s0['x']) < 1e-6 and s2['w'] > s0['w'], f"{s0['w']:.1f}×{s0['h']:.1f} → {s2['w']:.1f}×{s2['h']:.1f}")
        check(f'@{scale}x resize is one undo step', page.evaluate(STATE)['undo'] == 'Resize Pan/Crop box')
        page.evaluate('() => window.sandbox.app.undo()')

        # Anchored edge resize (Alt): the opposite edge stays.
        ex, ey = geo['e']
        page.keyboard.down('Alt'); page.mouse.move(ex, ey); page.mouse.down(); page.mouse.move(ex + 50, ey, steps=6); page.mouse.up(); page.keyboard.up('Alt')
        s3 = json.loads(page.evaluate(KEY, ev))['keys'][0]
        left0 = s0['x'] - s0['w'] / 2
        left3 = s3['x'] - s3['w'] / 2
        check(f'@{scale}x Alt edge resize anchors the opposite edge', abs(left3 - left0) < 1e-6 and s3['w'] > s0['w'], f'left {left0:.2f} → {left3:.2f}')
        page.evaluate('() => window.sandbox.app.undo()')

        # Rotation only from the rotation handle; Esc cancels mid-drag.
        rx, ry = geo['rot']
        page.mouse.move(rx, ry); page.mouse.down(); page.mouse.move(rx + 60, ry + 30, steps=6)
        rotating = json.loads(page.evaluate(KEY, ev))['keys'][0]['rotation']
        page.keyboard.press('Escape')
        page.mouse.up()
        s4 = json.loads(page.evaluate(KEY, ev))['keys'][0]
        st4 = page.evaluate(STATE)
        check(f'@{scale}x rotation handle rotates; Esc cancels and restores', rotating != 0 and s4['rotation'] == s0['rotation'] and not st4['inTx'] and page.evaluate('() => window.sandbox.workspace.eventWindow.isOpen'), f'during {rotating:.1f}°')
        # Clicking outside the box pans the view; it no longer rotates.
        page.mouse.move(cb['x'] + 15, cb['y'] + 15); page.mouse.down(); page.mouse.move(cb['x'] + 70, cb['y'] + 50, steps=4); page.mouse.up()
        check(f'@{scale}x dragging outside the box pans the view only', page.evaluate(KEY, ev) == k0 and not page.evaluate(STATE)['inTx'])

        # A selection change during a drag does not redirect the gesture.
        other = '9c9a3409c932'
        page.locator('.pancrop-tools').get_by_role('button', name='Fit the box and source in view').click()
        time.sleep(0.2)
        geo = page.evaluate("""() => { const ed = window.sandbox.workspace.eventWindow.editor; const s = ed.state(ed.event()).state; const g = ed.geometry(s); const r = ed.canvas.getBoundingClientRect(); return { cx: r.left + g.center[0], cy: r.top + g.center[1] }; }""")
        other0 = page.evaluate(KEY, other)
        page.mouse.move(geo['cx'] + 10, geo['cy'] + 10); page.mouse.down(); page.mouse.move(geo['cx'] + 30, geo['cy'] + 10, steps=3)
        page.evaluate(f"() => window.sandbox.app.select(['{other}'])")
        page.mouse.move(geo['cx'] + 60, geo['cy'] + 10, steps=3); page.mouse.up()
        time.sleep(0.2)
        moved = json.loads(page.evaluate(KEY, ev))['keys'][0]['x'] != s0['x']
        check(f'@{scale}x gesture stays on its event when the selection changes', moved and page.evaluate(KEY, other) == other0 and page.evaluate('() => window.sandbox.workspace.eventWindow.editor.eventId') == other)
        page.evaluate('() => window.sandbox.app.undo()')

        # Typed values: one undo step, field and box in sync.
        page.evaluate(f"() => window.sandbox.app.select(['{ev}'])")
        time.sleep(0.2)
        xi = page.locator('.pancrop-props input').first
        xi.fill('100'); xi.press('Enter')
        check(f'@{scale}x typing X sets the box', json.loads(page.evaluate(KEY, ev))['keys'][0]['x'] == 100 and page.evaluate(STATE)['undo'] == 'Pan/Crop position')
        page.evaluate('() => window.sandbox.app.undo()')

        # Source picture: the frame at the cursor, from the event's own source time.
        has_frame = page.evaluate("() => { const ed = window.sandbox.workspace.eventWindow.editor; return !!ed.frame && ed.frame.key.startsWith('d7cc75f79e74#'); }")
        check(f'@{scale}x workspace shows the decoded source frame', has_frame)
        if scale == 1:
            page.evaluate(f"() => window.sandbox.app.edit('t', (p) => ({{ ...p, tracks: p.tracks.map(t => ({{ ...t, events: t.events.map(e => e.id === '{ev}' ? {{ ...e, panCrop: {{ ...e.panCrop, keys: [{{ ...e.panCrop.keys[0], w: 400, h: 300, rotation: 25, flipH: true }}] }} }} : e) }})) }}))")
            page.locator('.pancrop-tools').get_by_role('button', name='Fit the box and source in view').click()
            time.sleep(0.6)
            page.screenshot(path='pancrop_maximized_rotated_flipped.png')

        if scale == 1:
            # Direct manipulation in the preview of a rotated, letterboxed box keeps its letterbox.
            page.evaluate("() => window.sandbox.workspace.eventWindow.close()")
            page.evaluate(f"() => {{ const a = window.sandbox.app; a.edit('t', (p) => ({{ ...p, tracks: p.tracks.map(t => ({{ ...t, events: t.events.map(e => e.id === '{ev}' ? {{ ...e, panCrop: {{ ...e.panCrop, keys: [{{ ...e.panCrop.keys[0], x: 330, y: 170, w: 260, h: 260, rotation: 30, flipH: false }}] }} }} : e) }})) }})); a.select(['{ev}']); a.player.requestRender(); }}")
            time.sleep(0.8)
            BLACK_OUTSIDE = '''() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height;
              // Frame points left and right of the square window (the window spans the middle 1080 px of 1920).
              const pts = [[0.05, 0.5], [0.2, 0.2], [0.8, 0.8], [0.95, 0.5]];
              return pts.map(([u, v]) => { const x = Math.floor(u * w), y = h - 1 - Math.floor(v * h); const i = (y * w + x) * 4; return px[i] + px[i + 1] + px[i + 2]; }); }'''
            before = page.evaluate(BLACK_OUTSIDE)
            ov = page.locator('canvas.preview-overlay').bounding_box()
            cx, cy = ov['x'] + ov['width'] / 2, ov['y'] + ov['height'] / 2
            page.mouse.move(cx, cy); page.mouse.down(); page.mouse.move(cx + 60, cy + 25, steps=6); page.mouse.up()
            time.sleep(0.8)
            after = page.evaluate(BLACK_OUTSIDE)
            k = json.loads(page.evaluate(KEY, ev))['keys'][0]
            check('preview drag of a rotated letterboxed picture keeps the bars', max(before) == 0 and max(after) == 0 and abs(k['w'] - 260) < 1e-6 and k['x'] != 330, f'outside the window before {before}, after {after}; box {k["w"]:.1f}×{k["h"]:.1f} at {k["x"]:.1f},{k["y"]:.1f}')
            page.screenshot(path='preview_rotated_letterbox.png')

        # Square application chrome: no element has rounded corners.
        rounded = page.evaluate("() => [...document.querySelectorAll('*')].filter(el => { const cs = getComputedStyle(el); return ['borderTopLeftRadius','borderTopRightRadius','borderBottomLeftRadius','borderBottomRightRadius'].some(k => cs[k] !== '0px'); }).map(el => el.className || el.tagName).slice(0, 5)")
        check(f'@{scale}x no element has rounded corners', not rounded, str(rounded))
        errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
        check(f'@{scale}x no console errors', not errs, '; '.join(errs[:3]))
        b.close()

sys.exit(1 if failures else 0)
