"""Crossfades, Pan/Crop direct manipulation and keyframes, effects, text, playback, save/reload/relink, export."""
import json, subprocess, time
from harness import *
S = 141120000; FT = S // 30
GRID = """() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height; const out = [];
  for (let gy = 1; gy < 8; gy++) for (let gx = 1; gx < 12; gx++) { const i = (Math.floor(h*gy/8) * w + Math.floor(w*gx/12)) * 4; out.push(px[i], px[i+1], px[i+2]); } return out; }"""
def render_at(page, t):
    page.evaluate(f"window.sandbox.app.seek({t})"); page.wait_for_timeout(60)
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=10000); page.wait_for_timeout(100)
    return page.evaluate(GRID)
def maxdiff(a, b): return max(abs(x-y) for x, y in zip(a, b))
R = {}
with sync_playwright() as p:
    srv = serve(); b, page, logs = launch(p)
    page.goto(f'http://127.0.0.1:{srv.server_port}/index.html'); page.wait_for_function('window.sandbox')
    ids = page.evaluate(IMPORT_JS, ['clipA.mp4', 'clipB.webm', 'still.png', 'tone.mp3'])
    page.get_by_role('button', name='Keep', exact=True).click()
    A, B, IMG, MP3 = ids
    vt = page.evaluate("window.sandbox.app.project.tracks[0].id")
    page.evaluate(f"window.sandbox.app.insertAsset('{A}', 0, '{vt}')")
    page.evaluate(f"window.sandbox.app.insertAsset('{B}', {6*S}, '{vt}')")
    R['crossfade_lengths'] = page.evaluate("(() => { const p = window.sandbox.app.project; return p.tracks.map(t => t.events.map(e => [e.start / 141120000, e.length / 141120000])); })()")
    # Crossfade at 7 s should be the average of A alone and B alone.
    px_x = render_at(page, 7*S)
    aev = page.evaluate("window.sandbox.app.project.tracks[0].events[0].id")
    bev = page.evaluate("window.sandbox.app.project.tracks[0].events[1].id")
    def alone(hide):
        # Crossfades are relationships stored on the events (format 3): clear them so each clip renders alone.
        page.evaluate("window.sandbox.app.edit('t', p => ({...p, tracks: p.tracks.map(t => ({...t, events: t.events.map(e => { const { crossfadeFrom, ...rest } = e; return rest; })}))}))")
        page.evaluate(f"window.sandbox.app.edit('t', p => ({{...p, tracks: p.tracks.map((t, i) => i ? t : {{...t, events: t.events.map(e => e.id === '{hide}' ? {{...e, opacity: 0}} : e)}})}}))")
        px = render_at(page, 7*S)
        page.keyboard.press('Control+z'); page.keyboard.press('Control+z')
        return px
    px_a = alone(bev); px_b = alone(aev)
    mix = [(a + b) / 2 for a, b in zip(px_a, px_b)]
    R['crossfade_is_average'] = maxdiff(px_x, mix) <= 3
    R['crossfade_detail'] = {'max_vs_average': maxdiff(px_x, mix), 'a_vs_b': maxdiff(px_a, px_b)}
    R['undo_restored_xfade'] = page.evaluate("(() => { const e = window.sandbox.app.project.tracks[0].events; return !!e[1].crossfadeFrom && e[1].crossfadeFrom.includes(e[0].id); })()")
    # Toolbar toggle turns automatic crossfades off and back on.
    page.get_by_role('button', name='Automatic crossfades').click()
    R['toggle_off'] = page.evaluate("window.sandbox.app.project.settings.autoCrossfade") is False
    page.get_by_role('button', name='Automatic crossfades').click()

    # Select A in the timeline and drag its picture in the preview.
    canvas = page.locator('.timeline-canvas'); cb = canvas.bounding_box()
    pps = page.evaluate("window.sandbox.workspace.timeline.pxPerSecond")
    canvas.click(position={'x': 1.0 * pps, 'y': 50})
    page.evaluate(f"window.sandbox.app.seek({S})"); page.wait_for_timeout(200)
    ov = page.locator('.preview-overlay'); ob = ov.bounding_box()
    k = ob['width'] / 1920
    obj0 = page.evaluate("(() => { const a = window.sandbox.app; const e = a.focusEvent().event; return [e.panCrop.keys[0].x, e.panCrop.keys[0].y]; })()")
    page.mouse.move(ob['x'] + ob['width']*0.4, ob['y'] + ob['height']*0.6); page.mouse.down()
    page.mouse.move(ob['x'] + ob['width']*0.4 + 80, ob['y'] + ob['height']*0.6 + 40, steps=8); page.mouse.up()
    obj1 = page.evaluate("(() => { const a = window.sandbox.app; const e = a.focusEvent().event; return [e.panCrop.keys[0].x, e.panCrop.keys[0].y, e.panCrop.keys.length]; })()")
    # Box moves opposite to the picture, in source pixels (source 1280 wide in a 1920 frame: 1.5 frame px per source px).
    R['preview_move'] = abs((obj0[0] - obj1[0]) - 80 / k / 1.5) < 1 and abs((obj0[1] - obj1[1]) - 40 / k / 1.5) < 1 and obj1[2] == 1
    R['preview_move_detail'] = [obj0, obj1, 80/k/1.5]
    page.screenshot(path='shot_moved.png')
    page.keyboard.press('Control+z')
    R['preview_move_undo'] = page.evaluate("window.sandbox.app.focusEvent().event.panCrop.keys[0].x") == obj0[0]

    # Event FX window: keyframes. Open with a double-click.
    canvas.dblclick(position={'x': 1.0 * pps, 'y': 50})
    win = page.locator('.event-window'); R['window_open'] = win.is_visible()
    page.evaluate(f"window.sandbox.app.seek({S})"); page.wait_for_timeout(150)
    win.locator('.key-tools button', has_text='Add').click()
    page.evaluate(f"window.sandbox.app.seek({3*S})"); page.wait_for_timeout(200)
    xin = win.locator('label.field', has_text='X').first.locator('input')
    xin.fill('100'); xin.press('Enter'); page.wait_for_timeout(150)
    keys = page.evaluate("window.sandbox.app.focusEvent().event.panCrop.keys.map(k => [k.time / 141120000, Math.round(k.x)])")
    R['keyframes'] = keys
    page.evaluate(f"window.sandbox.app.seek({2*S})"); page.wait_for_timeout(250)
    xmid = float(win.locator('label.field', has_text='X').first.locator('input').input_value())
    R['keyframe_interp_mid'] = abs(xmid - (640 + 100) / 2) < 0.6
    R['keyframe_x_mid'] = xmid
    page.screenshot(path='shot_window.png')
    win.get_by_role('button', name='Reset all').click()

    # Effects: drag Invert from the Video FX tab onto event A.
    px_plain = render_at(page, S)
    page.get_by_role('tab', name='Video FX').click()
    page.locator('.organizer[data-type="video-fx"] .org-item', has_text='Invert').drag_to(canvas, target_position={'x': 1.2 * pps, 'y': 50})
    page.wait_for_timeout(200)
    R['fx_added'] = page.evaluate("window.sandbox.app.project.tracks[0].events[0].effects.map(f => f.kind)")
    px_inv = render_at(page, S)
    R['invert_pixels'] = maxdiff([255 - v for v in px_plain], px_inv) <= 2
    # Add HSL from the chain's Add menu, set saturation 0 by typing.
    win.locator('.chain-add').click(); page.get_by_role('menuitem', name='HSL Adjust').click()
    sat = win.locator('.effect-panel label.field', has_text='Saturation').locator('input'); sat.fill('0'); sat.press('Enter')
    px_gray = render_at(page, S)
    R['hsl_gray'] = max(max(px_gray[i:i+3]) - min(px_gray[i:i+3]) for i in range(0, len(px_gray), 3)) <= 2
    win.get_by_role('button', name='Move earlier in the chain').click()
    R['fx_order'] = page.evaluate("window.sandbox.app.project.tracks[0].events[0].effects.map(f => f.kind)")
    page.screenshot(path='shot_fx.png')

    # Text: T inserts at the cursor and opens the text editor.
    page.locator('.timeline-canvas').focus(); page.evaluate(f"window.sandbox.app.seek({S})")
    page.keyboard.press('t'); page.wait_for_timeout(200)
    ta = win.locator('textarea'); ta.fill('YTP TIME\nsecond line'); ta.blur(); page.wait_for_timeout(200)
    R['text'] = page.evaluate("window.sandbox.app.focusEvent().event.source.params.text")
    size = win.locator('label.field', has_text='Size').locator('input[aria-label="Size"], input[type=text]').first; size.fill('140'); size.press('Enter')
    win.get_by_role('button', name='Close').click()
    render_at(page, int(1.5*S)); page.screenshot(path='shot_text.png')

    # Playback with the audio clock.
    page.evaluate(f"window.sandbox.app.seek(0)")
    page.keyboard.press('Space'); t0 = time.time(); page.wait_for_timeout(2500)
    playing = page.evaluate("window.sandbox.app.player.playing"); pos = page.evaluate("window.sandbox.app.time / 141120000"); wall = time.time() - t0
    page.keyboard.press('Space')
    R['playback'] = {'playing': playing, 'position_s': round(pos, 3), 'wall_s': round(wall, 3), 'dropped': page.evaluate("window.sandbox.app.player.droppedFrames"), 'last_render_ms': round(page.evaluate("window.sandbox.app.player.lastRenderMs"), 1)}

    # Save, reload, restore from autosave and relink.
    before = page.evaluate("window.sandbox.app.serialize()")
    proj_before = json.loads(before)['project']
    px_before = render_at(page, int(1.5*S))
    page.evaluate("window.sandbox.app.autosave()"); page.wait_for_timeout(300)
    page.reload(); page.wait_for_function('window.sandbox'); page.wait_for_timeout(500)
    page.get_by_role('button', name='Restore').click(); page.wait_for_timeout(400)
    R['restored_missing'] = page.evaluate("window.sandbox.app.missingAssets().map(a => a.name)")
    relinked = page.evaluate("""async () => { const a = window.sandbox.app; let n = 0; for (const asset of a.missingAssets()) {
      const f = new File([await (await fetch('/test-media/' + asset.name)).blob()], asset.name, { lastModified: 1700000000000 });
      if (await a.relink(asset, f)) n++; } return n; }""")
    R['relinked'] = relinked
    proj_after = json.loads(page.evaluate("window.sandbox.app.serialize()"))['project']
    R['project_roundtrip'] = proj_before == proj_after
    px_after = render_at(page, int(1.5*S))
    R['render_after_reload_identical'] = maxdiff(px_before, px_after) <= 1

    # Export through the Render dialog (download fallback, no native picker).
    page.evaluate("delete window.showSaveFilePicker; window.showSaveFilePicker = undefined")
    page.get_by_role('button', name='Render').first.click()
    dlg = page.locator('.dialog'); page.wait_for_function("document.querySelector('.dialog .export-info')?.textContent.includes('Video')", timeout=15000)
    R['export_plan'] = dlg.locator('.export-info').inner_text()
    with page.expect_download(timeout=300000) as dl:
        dlg.get_by_role('button', name='Render', exact=True).click()
    d = dl.value; d.save_as('export.mp4')
    R['export_seconds'] = page.evaluate("window.sandbox.app.notices.map(n => n.text).join(' | ')")
    R['console_errors'] = [l for l in logs if ('error' in l.lower() or 'pageerror' in l) and 'GPU stall' not in l][:8]
    print(json.dumps(R, indent=1))
    b.close()
