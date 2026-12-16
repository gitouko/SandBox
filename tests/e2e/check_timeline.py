"""Frame exactness, split/move/trim through the real timeline UI, undo/redo."""
import json
from harness import *
FT = 141120000 // 30
JS_PIXEL = """() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height;
  const s = w / 1920, y = Math.floor(h / 2);
  const at = (x) => { const i = (y * w + Math.floor(x)) * 4; return px[i]; };
  const bits = Array.from({ length: 8 }, (_, k) => at((240 + (k * 40 + 20) * 4.5) * s));
  const mid = at(w / 2); return { bits, black: bits.every(v => v === 0) && at(5) === 0 && mid === 0 }; }"""
def expected(n): return [(n*7) % 256, (n*13) % 256, (n*29) % 256]
def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=10000); page.wait_for_timeout(120)
def pix_at(page, t):
    page.evaluate(f"window.sandbox.app.seek({t})"); wait_render(page); return page.evaluate(JS_PIXEL)
def frame_of(px): return sum((1 << k) for k, v in enumerate(px['bits']) if v > 128) if all(v < 40 or v > 215 for v in px['bits']) else None
def ok(px, n): return frame_of(px) == n
results = {}
with sync_playwright() as p:
    srv = serve(); b, page, logs = launch(p)
    page.goto(f'http://127.0.0.1:{srv.server_port}/index.html'); page.wait_for_function('window.sandbox')
    ids = page.evaluate(IMPORT_JS, ['index.mp4', 'clipA.mp4'])
    page.get_by_role('button', name='Keep', exact=True).click()
    page.evaluate(f"window.sandbox.app.insertAsset('{ids[0]}', 0)")
    frames = [0, 1, 2, 29, 30, 31, 44, 45, 59, 60, 61, 100, 118, 119]
    got = {n: pix_at(page, n*FT) for n in frames}
    results['exact_frames'] = all(ok(got[n], n) for n in frames)
    if not results['exact_frames']: print('frames', {n: (got[n], frame_of(got[n])) for n in frames})
    # Scrub stress: many rapid seeks, the final frame must be the last requested one.
    page.evaluate(f"(() => {{ const a = window.sandbox.app; for (let i = 0; i < 60; i++) a.seek(((i*37) % 120) * {FT}); a.seek(77 * {FT}); }})()")
    wait_render(page); page.wait_for_timeout(300)
    results['scrub_latest_wins'] = ok(page.evaluate(JS_PIXEL), 77)
    # Sequential decode lanes (playback/export path): forward, backward and far jumps.
    seq = page.evaluate(f"""async () => {{ const a = window.sandbox.app; const id = '{ids[0]}'; const out = [];
      const c = new OffscreenCanvas(320, 240); const g = c.getContext('2d', {{ willReadFrequently: true }});
      const read = async (n) => {{ const s = await a.frames.sequential('lane-test', id, n / 30); if (!s) return null; s.draw(g, 0, 0); s.close();
        const d = g.getImageData(0, 120, 320, 1).data; let v = 0; for (let k = 0; k < 8; k++) if (d[(k * 40 + 20) * 4] > 128) v |= 1 << k; return v; }};
      for (const n of [0, 1, 2, 3, 10, 11, 40, 41, 12, 5, 110, 111, 119]) out.push([n, await read(n)]);
      a.frames.releaseLanes(0); return out; }}""")
    results['sequential_lanes'] = all(n == got for n, got in seq)
    if not results['sequential_lanes']: print('lanes', seq)
    # Split with the S key at frame 45 after clicking the event in the timeline.
    canvas = page.locator('.timeline-canvas'); bb = canvas.bounding_box()
    page.evaluate(f"window.sandbox.app.seek(45 * {FT})"); wait_render(page)
    canvas.click(position={'x': 20, 'y': 50})  # selects the event (and moves the cursor there)
    page.evaluate(f"window.sandbox.app.seek(45 * {FT})")
    page.keyboard.press('s')
    ev = page.evaluate("window.sandbox.app.project.tracks[0].events.map(e => [e.start, e.length, e.offset])")
    results['split_ui'] = ev == [[0, 45*FT, 0], [45*FT, 75*FT, 45*FT]]
    results['split_pixels'] = ok(pix_at(page, 44*FT), 44) and ok(pix_at(page, 45*FT), 45)
    # Drag the right half 1 s later with the mouse (snapped to frames).
    pps = page.evaluate("window.sandbox.workspace.timeline.pxPerSecond")
    x0 = (45*FT/141120000) * pps + 30
    page.mouse.move(bb['x'] + x0, bb['y'] + 50); page.mouse.down()
    page.mouse.move(bb['x'] + x0 + pps/2, bb['y'] + 50, steps=5); page.mouse.move(bb['x'] + x0 + pps, bb['y'] + 50, steps=5); page.mouse.up()
    ev = page.evaluate("window.sandbox.app.project.tracks[0].events.map(e => [e.start, e.length, e.offset])")
    results['move_ui'] = ev[1][0] == 75*FT and ev[1][2] == 45*FT
    if not results['move_ui']: print('after move', ev)
    a, c = pix_at(page, 75*FT), pix_at(page, 90*FT)
    results['move_pixels'] = ok(a, 45) and ok(c, 60)
    if not results['move_pixels']: print('move pixels', a, frame_of(a), c, frame_of(c))
    # Gap shows black.
    results['gap_black'] = pix_at(page, 60*FT)['black']
    # Trim the left edge of the moved event 10 frames later by mouse; content stays in place.
    x_edge = (75*FT/141120000) * pps + 1
    page.mouse.move(bb['x'] + x_edge, bb['y'] + 50); page.mouse.down()
    page.mouse.move(bb['x'] + x_edge + 10*pps/30, bb['y'] + 50, steps=6); page.mouse.up()
    ev = page.evaluate("window.sandbox.app.project.tracks[0].events.map(e => [e.start, e.length, e.offset])")
    results['trim_ui'] = ev[1] == [85*FT, 65*FT, 55*FT]
    if not results['trim_ui']: print('after trim', ev)
    results['trim_pixels'] = ok(pix_at(page, 85*FT), 55) and pix_at(page, 80*FT)['black']
    # Undo three times (trim, move, split) restores one event; redo reapplies.
    snap_final = page.evaluate("JSON.stringify(window.sandbox.app.project)")
    for _ in range(3): page.keyboard.press('Control+z')
    ev = page.evaluate("window.sandbox.app.project.tracks[0].events.map(e => [e.start, e.length, e.offset])")
    results['undo'] = ev == [[0, 120*FT, 0]]
    for _ in range(3): page.keyboard.press('Control+y')
    results['redo'] = page.evaluate("JSON.stringify(window.sandbox.app.project)") == snap_final
    results['history_steps'] = page.evaluate("window.sandbox.app.history.past.length")
    page.screenshot(path='shot_flow2.png')
    errs = [l for l in logs if ('error' in l.lower()) and 'GPU stall' not in l]
    results['console_errors'] = errs[:5]
    print(json.dumps(results, indent=1))
    b.close()
