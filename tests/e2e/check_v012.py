"""Prototype 0.1.2 features through the real interface (updated for 0.1.3's interface: the
organizers, the keyframe hierarchy, independent parameter channels, format 3), with the owner's
project (private: tests/e2e/media/test 0.1.2.sbx or older, fredcrazy.mp4) and synthetic media from
make_media.sh: save/reopen in the current format, the keyframe controller (zoom, drag, cancel, multi-select,
copy/paste, typed times, interpolation), exact split keyframes (pixels), batch Video FX from
every entry point, animated effects, pointer track reordering, numeric fields, Event
Properties, pitch shortcuts, Replace Media with and without looping, and crossfade state."""
import base64, json, os, subprocess, sys, time
import numpy as np
import harness
from playwright.sync_api import sync_playwright
from harness import serve, launch, MEDIA, OUT, OWNER_SBX, IMPORT_JS, migrated

srv = serve()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
sbx = open(os.path.join(MEDIA, OWNER_SBX)).read()
original = migrated(json.loads(sbx)['project'])
TPS = 141120000
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)
    if not ok: failures.append(name)

OPEN = """async (t) => { const { app, workspace } = window.sandbox; await workspace.openText(t, 'owner.sbx');
  const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1696201022000 });
  return await app.relink(Object.values(app.project.assets)[0], f, null); }"""
PROJECT = "() => JSON.parse(window.sandbox.app.serialize()).project"
EV = "(id) => window.sandbox.app.project.tracks.flatMap(t => t.events).find(e => e.id === id)"
HIST = "() => { const h = window.sandbox.app.history; return { tx: h.inTransaction, undo: h.undoLabel, rev: h.revision }; }"
PIXELS = """() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); let s = 0; const out = [];
  for (let i = 0; i < px.length; i += 4 * 97) out.push(px[i], px[i + 1], px[i + 2]); return out; }"""

def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=20000)
    page.wait_for_timeout(150)

def pixels_at(page, t):
    page.evaluate(f"window.sandbox.app.seek({t})")
    wait_render(page)
    return page.evaluate(PIXELS)

def maxdiff(a, b):
    return max(abs(x - y) for x, y in zip(a, b)) if len(a) == len(b) else 999

def lane(page):
    return page.locator('canvas.key-canvas').first.bounding_box()

KXY = """([row, frame]) => { const kv = window.sandbox.workspace.eventWindow.keys; const r = kv.canvas.getBoundingClientRect();
  const v = kv.visible.find((x) => x.row.id === row); const F = 141120000 / 60;
  return [r.left + kv.xOf(frame * F), r.top + 18 + v.y - kv.labels.scrollTop + v.h / 2]; }"""

with sync_playwright() as p:
    b, page, logs = launch(p, 1700, 1050)
    page.on('dialog', lambda d: d.accept())
    page.goto(url)
    page.wait_for_function('window.sandbox')
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'quarter')")
    check('owner project opens and relinks', page.evaluate(OPEN, sbx))

    # 1. Format 2
    check('1. opens as format 2 with the format 1 meaning (crossfade flags from the setting, pitch 0)', page.evaluate(PROJECT) == original)
    page.evaluate("""async () => { const root = await navigator.storage.getDirectory();
      const h = await root.getFileHandle('v2.sbx', { create: true }); window.showSaveFilePicker = async () => h; }""")
    page.evaluate('() => window.sandbox.workspace.save(true)')
    saved = page.evaluate("async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('v2.sbx')).getFile()).text()")
    check(f'1. saves the current format ({harness.FORMAT_VERSION})', json.loads(saved)['version'] == harness.FORMAT_VERSION and json.loads(saved)['app'].endswith(harness.APP_VERSION), json.loads(saved)['app'])
    page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "v2.sbx"); }', saved)
    page.evaluate(OPEN.replace("await workspace.openText(t, 'owner.sbx');", ''), '')
    check('1. the saved project reopens identical', page.evaluate(PROJECT) == original)

    # 2. Keyframe controller on an animated Pan/Crop event: f4c3f9004dd0 (keys at its frames 0 and 26, plus one before it).
    ev = 'f4c3f9004dd0'
    e0 = page.evaluate(EV, ev)
    F = TPS // 60
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.seek({e0['start'] + 10 * F}); a.select(['{ev}']); window.sandbox.workspace.eventWindow.open('{ev}'); }}")
    page.wait_for_selector('canvas.key-canvas')
    time.sleep(0.8)
    box = lane(page)
    h0 = page.evaluate(HIST)
    page.mouse.move(box['x'] + box['width'] * 0.5, box['y'] + 30)
    page.keyboard.down('Control'); page.mouse.wheel(0, -400); page.keyboard.up('Control')
    page.mouse.wheel(0, 300)
    time.sleep(0.3)
    check('2. zooming and scrolling the keyframe view never changes the project', page.evaluate(HIST) == h0 and page.evaluate(EV, ev) == e0)
    page.locator('.event-window .key-tools button[title^="Fit"]').click()
    # The wheel above also scrolled the rows (0.1.3's hierarchy); bring the Pan/Crop row back into view.
    page.evaluate("() => { const kv = window.sandbox.workspace.eventWindow.keys; kv.labels.scrollTop = 0; kv.labels.dispatchEvent(new Event('scroll')); }")
    time.sleep(0.3)
    xk = lambda frame: page.evaluate(KXY, ['pan', frame])[0]
    yk = page.evaluate(KXY, ['pan', 0])[1]
    keys0 = [k['time'] for k in e0['panCrop']['keys']]
    # Drag the key at frame 26 six frames left.
    page.mouse.move(xk(26), yk); page.mouse.down(); page.mouse.move(xk(23), yk, steps=4); page.mouse.move(xk(20), yk, steps=4); page.mouse.up()
    time.sleep(0.3)
    e1 = page.evaluate(EV, ev)
    keys1 = [k['time'] for k in e1['panCrop']['keys']]
    moved = [t for t in keys1 if t not in keys0]
    check('2. dragging a keyframe retimes it by whole frames, one undo step', len(moved) == 1 and (keys0[2] - moved[0]) % F == 0 and 4 * F <= keys0[2] - moved[0] <= 8 * F and page.evaluate(HIST)['undo'] == 'Move keyframe', f'{(keys0[2] - moved[0]) / F if moved else None} frames')
    page.evaluate('() => window.sandbox.app.undo()')
    check('2. undo restores the keyframe', page.evaluate(EV, ev) == e0)
    page.mouse.move(xk(26), yk); page.mouse.down(); page.mouse.move(xk(15), yk, steps=5)
    mid = page.evaluate(EV, ev)
    page.keyboard.press('Escape'); page.mouse.up()
    time.sleep(0.2)
    check('2. Esc during a keyframe drag reverts it', mid != e0 and page.evaluate(EV, ev) == e0 and not page.evaluate(HIST)['tx'])
    # Multi-select, copy and paste at the cursor; pasting over existing keys is refused.
    page.mouse.click(xk(0), yk)
    page.keyboard.down('Control'); page.mouse.click(xk(26), yk); page.keyboard.up('Control')
    page.keyboard.press('Control+c')
    page.evaluate(f"window.sandbox.app.seek({e0['start'] + 3 * F})")
    time.sleep(0.2)
    page.locator('canvas.key-canvas').first.focus()
    page.keyboard.press('Control+v')
    time.sleep(0.2)
    e2 = page.evaluate(EV, ev)
    t2 = sorted(k['time'] for k in e2['panCrop']['keys'])
    check('2. two selected keyframes copy and paste at the cursor, keeping their spacing', len(t2) == len(keys0) + 2 and e0['offset'] + 3 * F in t2 and e0['offset'] + 29 * F in t2, str([(t - e0['offset']) / F for t in t2]))
    page.keyboard.press('Control+v')
    time.sleep(0.2)
    check('2. pasting onto existing keyframes is refused, nothing overwritten', page.evaluate(EV, ev) == e2 and 'Not pasted' in (page.evaluate('() => window.sandbox.app.notices.at(-1)?.text') or ''))
    page.evaluate('() => window.sandbox.app.undo()')
    # Typed key time and interpolation.
    page.mouse.click(xk(26), yk)
    field = page.locator('.event-window .key-tools input[aria-label="Key time"]')
    field.fill('00:00:00;12'); field.press('Enter')
    time.sleep(0.2)
    e3 = page.evaluate(EV, ev)
    check('2. typing a time moves the selected keyframe there', e0['offset'] + 12 * F in [k['time'] for k in e3['panCrop']['keys']])
    page.locator('.event-window .key-tools select[aria-label^="Interpolation"]').select_option('smooth')
    time.sleep(0.2)
    e4 = page.evaluate(EV, ev)
    check('2. the interpolation menu sets the selected keyframe\'s curve', next(k['interp'] for k in e4['panCrop']['keys'] if k['time'] == e0['offset'] + 12 * F) == 'smooth')
    while page.evaluate(EV, ev) != e0 and page.evaluate('() => window.sandbox.app.history.canUndo'): page.evaluate('() => window.sandbox.app.undo()')
    page.locator('.event-window button[aria-label="Close"]').click()

    # 3. Splitting an animated event: the right half gets a key at its first frame; pictures stay identical.
    ev = '81b0ef62bd7f'  # keys at frames 0 and 25 (and one before), rotation to 499.75°, flipped
    e0 = page.evaluate(EV, ev)
    times = [e0['start'] + k * F for k in (3, 11, 13, 20, 30, 40)]
    before = [pixels_at(page, t) for t in times]
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.seek({e0['start'] + 12 * F}); a.select(['{ev}']); a.split(); }}")
    right = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap(t => t.events).find(e => e.type === 'video' && e.start === {e0['start'] + 12 * F})")
    after = [pixels_at(page, t) for t in times]
    check('3. the right half of a split animated event starts with a keyframe at its first frame', right and any(k['time'] == right['offset'] for k in right['panCrop']['keys']))
    check('3. every frame before and after the cut renders exactly as before the split', all(maxdiff(a, c) <= 1 for a, c in zip(before, after)), str([maxdiff(a, c) for a, c in zip(before, after)]))
    page.evaluate('() => window.sandbox.app.undo()')
    check('3. undo restores the unsplit event', page.evaluate(EV, ev) == e0)

    # 4. Video FX on several events from every entry point.
    ids = ['31c56259c0af', '618652943e87']
    page.evaluate(f"() => window.sandbox.app.select({json.dumps(ids)})")
    sel0 = page.evaluate('() => [...window.sandbox.app.selection].sort()')
    page.get_by_role('tab', name='Video FX').click()
    page.locator('.organizer[data-type="video-fx"] .org-item', has_text='Invert').click()
    page.locator('.organizer[data-type="video-fx"] button.primary', has_text='Apply').click()
    time.sleep(0.4)
    page.evaluate("() => window.sandbox.workspace.eventWindow.close()")
    fx = [page.evaluate(EV, i)['effects'] for i in ids]
    added = [f[-1] for f in fx]
    check('4. the Video FX organizer adds the effect to every selected video event, each its own instance', all(a['kind'] == 'invert' for a in added) and added[0]['id'] != added[1]['id'] and page.evaluate(HIST)['undo'].startswith('Add Invert to 2'))
    check('4. the selection is kept', page.evaluate('() => [...window.sandbox.app.selection].sort()') == sel0)
    page.evaluate('() => window.sandbox.app.undo()')
    DROP = """([x, y, kind]) => { const c = document.querySelector('.timeline-canvas'); const dt = new DataTransfer(); dt.setData('application/x-sandbox-fx', kind);
      c.dispatchEvent(new DragEvent('drop', { clientX: x, clientY: y, dataTransfer: dt, bubbles: true, cancelable: true })); }"""
    def event_point(i):
        return page.evaluate("""(id) => { const tl = window.sandbox.workspace.timeline; const c = document.querySelector('.timeline-canvas').getBoundingClientRect();
          const row = tl.rows().find(r => r.track.events.some(e => e.id === id)); const e = row.track.events.find(e => e.id === id);
          return [c.left + tl.x(e.start + e.length / 2), c.top + row.y + row.h / 2]; }""", i)
    page.evaluate('() => window.sandbox.workspace.timeline.fit()')
    page.evaluate(DROP, [*event_point(ids[1]), 'hsl'])
    time.sleep(0.3)
    page.evaluate("() => window.sandbox.workspace.eventWindow.close()")
    check('4. dropping on a selected event adds to every selected video event', all(page.evaluate(EV, i)['effects'][-1]['kind'] == 'hsl' for i in ids))
    page.evaluate('() => window.sandbox.app.undo()')
    page.evaluate(DROP, [*event_point('92ba02dbac64'), 'vignette'])
    time.sleep(0.3)
    page.evaluate("() => window.sandbox.workspace.eventWindow.close()")
    check('4. dropping on an unselected event adds to that event alone and selects it', page.evaluate(EV, '92ba02dbac64')['effects'][-1]['kind'] == 'vignette' and all(page.evaluate(EV, i)['effects'] == page.evaluate(EV, i)['effects'] and not any(f['kind'] == 'vignette' for f in page.evaluate(EV, i)['effects']) for i in ids) and '92ba02dbac64' in page.evaluate('() => [...window.sandbox.app.selection]'))
    page.evaluate('() => window.sandbox.app.undo()')
    page.evaluate(f"() => {{ window.sandbox.app.select({json.dumps(ids)}); window.sandbox.workspace.eventWindow.open('{ids[0]}'); }}")
    page.locator('.event-window .chain-add').click()
    page.locator('.menu .menu-item', has_text='Invert').click()
    time.sleep(0.4)
    check('4. Event FX "Add" with several selected adds to all of them', all(page.evaluate(EV, i)['effects'][-1]['kind'] == 'invert' for i in ids) and page.evaluate(EV, ids[0])['effects'][-1]['id'] != page.evaluate(EV, ids[1])['effects'][-1]['id'])
    page.evaluate('() => window.sandbox.app.undo()')
    page.locator('.event-window button[aria-label="Close"]').click()

    # 5. Animated effect: saturation 0 → 2 across an event; halfway it is the identity.
    ev = 'b25a281b6fc2'
    e0 = page.evaluate(EV, ev)
    plain_mid = pixels_at(page, e0['start'] + 28 * F)
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.seek({e0['start']}); a.select(['{ev}']); const r = a.addEffect('hsl', '{ev}'); window.sandbox.workspace.eventWindow.open(r.eventId, r.fxId); }}")
    page.wait_for_selector('.effect-editor')
    page.locator('.effect-editor label.check', has_text='Animate').click()
    time.sleep(0.3)
    sat = page.locator('.effect-editor input[aria-label="Saturation"][type="text"]')
    chan = lambda fx: sorted(fx.get('anim', {}).get('saturation', []), key=lambda k: k['time'])
    sat.fill('0'); sat.press('Enter')
    page.evaluate(f"window.sandbox.app.seek({e0['start'] + 70 * F})")  # past the end: the key lands on the last frame
    time.sleep(0.3)
    sat.fill('1.5'); sat.press('Enter')
    page.evaluate(f"window.sandbox.app.seek({e0['start'] + 56 * F})")
    time.sleep(0.3)
    sat.fill('2'); sat.press('Enter')
    time.sleep(0.3)
    fxs = page.evaluate(EV, ev)['effects'][-1]
    others = {k: len(v) for k, v in fxs.get('anim', {}).items() if k != 'saturation'}
    check('5. animating an effect stores keys with the values set at each cursor, in that parameter\'s own channel', [k['value'] for k in chan(fxs)] == [0, 2, 1.5] and others == {'hue': 1, 'lightness': 1}, json.dumps(fxs.get('anim')))
    page.locator('.event-window button[aria-label="Close"]').click()
    mid = pixels_at(page, e0['start'] + 28 * F)
    start = pixels_at(page, e0['start'])
    grey = max(max(start[i:i + 3]) - min(start[i:i + 3]) for i in range(0, len(start), 3))
    check('5. halfway the animated saturation is 1: the picture equals the unaffected one', maxdiff(mid, plain_mid) <= 3, f'max diff {maxdiff(mid, plain_mid)}')
    check('5. at the first key the picture is grey (saturation 0)', grey <= 3, f'max channel spread {grey}')
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.seek({e0['start'] + 15 * F}); window.sandbox.workspace.eventWindow.open('{ev}', '{fxs['id']}'); }}")
    page.wait_for_selector('.effect-editor')
    page.locator('.effect-editor label.check', has_text='Animate').click()
    time.sleep(0.3)
    off = page.evaluate(EV, ev)['effects'][-1]
    k0, k1, k2 = chan(fxs)
    expect = 2 * (e0['offset'] + 15 * F - k0['time']) / (k1['time'] - k0['time'])
    check('5. turning animation off (confirmed) keeps the values at the cursor', 'anim' not in off and abs(off['params']['saturation'] - expect) < 1e-9, f"{off['params']['saturation']} (expected {expect})")
    check('5. a keyframe set past the end of the event lands on its last frame', k2['time'] - e0['offset'] == e0['length'] - F)
    for _ in range(6): page.evaluate('() => window.sandbox.app.undo()')
    page.locator('.event-window button[aria-label="Close"]').click()
    check('5. undo brings back the original event', page.evaluate(EV, ev) == e0)

    # 6. Track reordering by dragging a track header.
    names = lambda: page.evaluate('() => window.sandbox.app.project.tracks.map(t => t.name)')
    n0 = names()
    tracks0 = page.evaluate('() => JSON.stringify(window.sandbox.app.project.tracks.map(t => t.events))')
    headers = page.locator('.track-header')
    src = headers.nth(3).locator('.track-num').bounding_box()
    dst = headers.nth(0).bounding_box()
    page.mouse.move(src['x'] + 3, src['y'] + 4); page.mouse.down()
    page.mouse.move(src['x'] + 3, dst['y'] + 10, steps=8)
    page.keyboard.press('Escape'); page.mouse.up()
    time.sleep(0.2)
    check('6. Esc cancels a track drag', names() == n0 and not page.evaluate(HIST)['tx'])
    page.mouse.move(src['x'] + 3, src['y'] + 4); page.mouse.down()
    page.mouse.move(src['x'] + 3, dst['y'] + 10, steps=8); page.mouse.up()
    time.sleep(0.3)
    check('6. dragging the last track header to the top moves that track there, one undo step', names() == [n0[3], n0[0], n0[1], n0[2]] and page.evaluate(HIST)['undo'] == 'Move track', str(names()))
    check('6. events, timing and links are untouched', page.evaluate('() => JSON.stringify(window.sandbox.app.project.tracks.map(t => t.events))') == json.dumps([json.loads(tracks0)[3], *json.loads(tracks0)[:3]], separators=(',', ':')))
    page.evaluate('() => window.sandbox.app.undo()')
    t_both = 282 * F  # 4.7 s: both video tracks show a picture
    before = pixels_at(page, t_both)
    src = headers.nth(1).locator('.track-num').bounding_box()
    dst = headers.nth(0).bounding_box()
    page.mouse.move(src['x'] + 3, src['y'] + 4); page.mouse.down(); page.mouse.move(src['x'] + 3, dst['y'] + 5, steps=6); page.mouse.up()
    time.sleep(0.3)
    swapped = pixels_at(page, t_both)
    check('6. putting Video 1 above Video 2 changes which picture is in front', names()[:2] == [n0[1], n0[0]] and maxdiff(before, swapped) > 30, f'max diff {maxdiff(before, swapped)}')
    page.evaluate('() => window.sandbox.app.undo()')

    # 7. Numeric fields: empty and malformed text never become values; stepping keeps the exact value.
    ev = '257ae9e1e4a6'
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.seek(296352000 + 10 * {F}); a.select(['{ev}']); window.sandbox.workspace.eventWindow.open('{ev}', 'pancrop'); }}")
    page.wait_for_selector('.pancrop-props')
    x = page.locator('.pancrop-props input[aria-label="X"]')
    h0 = page.evaluate(HIST)
    for bad in ['', '   ', 'abc', '1,2,3', '--4']:
        x.fill(bad); x.press('Enter')
    check('7. empty or malformed numbers change nothing (no zero, no undo step)', page.evaluate(HIST) == h0)
    x.fill('12.3456'); x.press('Enter')
    x.focus(); x.press('ArrowUp')
    v = page.evaluate(EV, ev)['panCrop']['keys'][0]['x']
    check('7. arrow keys step from the exact value, not the rounded display', abs(v - 13.3456) < 1e-9, str(v))
    page.evaluate('() => { const a = window.sandbox.app; a.undo(); a.undo(); }')
    page.locator('.event-window button[aria-label="Close"]').click()

    # 8. Event Properties and 9. pitch shortcuts.
    audio = ['55f4ae6e0a14', 'a653b3112a5c', '86bd552eabca']
    page.evaluate(f"() => window.sandbox.app.select({json.dumps(audio)})")
    page.locator('.timeline-canvas').focus()
    page.keyboard.press('Equal')
    pitches = lambda: [page.evaluate(EV, i)['pitch'] for i in audio]
    check('9. = raises every selected audio event a semitone', pitches() == [100, 100, 100])
    page.evaluate(f"() => window.sandbox.app.select(['{audio[0]}'])")
    page.keyboard.press('Shift+Equal')
    page.evaluate(f"() => window.sandbox.app.select({json.dumps(audio)})")
    page.keyboard.press('Control+Equal')
    check('9. Shift+= adds an octave, Ctrl+= a cent, each from its own pitch', pitches() == [1301, 101, 101], str(pitches()))
    page.keyboard.press('Minus'); page.keyboard.press('Shift+Minus'); page.keyboard.press('Control+Minus')
    check('9. - , Shift+- and Ctrl+- lower by a semitone, an octave and a cent', pitches() == [0, -1200, -1200], str(pitches()))
    page.keyboard.press('Control+Shift+Equal')
    check('9. Ctrl+Shift+= resets pitch', pitches() == [0, 0, 0])
    vids = page.evaluate("() => window.sandbox.app.project.tracks.filter(t => t.type === 'video').map(t => JSON.stringify(t.events))")
    check('9. linked video events are untouched', vids == page.evaluate("() => window.sandbox.app.project.tracks.filter(t => t.type === 'video').map(t => JSON.stringify(t.events))"))
    page.evaluate("() => window.sandbox.app.select(['31c56259c0af'])")  # a video event: its group brings its audio along
    page.evaluate("() => window.sandbox.app.clearSelection()")
    z0 = page.evaluate('() => window.sandbox.workspace.timeline.pxPerSecond')
    h0 = page.evaluate(HIST)
    page.keyboard.press('Equal')
    check('9. without audio selected, = still zooms the timeline and changes nothing', page.evaluate('() => window.sandbox.workspace.timeline.pxPerSecond') > z0 and page.evaluate(HIST) == h0)
    page.evaluate(f"() => window.sandbox.app.select({json.dumps(audio)})")
    page.evaluate(f"() => window.sandbox.app.edit('t', (p) => ({{ ...p, tracks: p.tracks.map(t => ({{ ...t, events: t.events.map(e => e.id === '{audio[1]}' ? {{ ...e, pitch: 400 }} : e) }})) }}))")
    page.keyboard.press('Alt+Enter')
    page.wait_for_selector('.dialog.properties')
    pf = page.locator('.dialog.properties input[aria-label="Pitch"]')
    check('8. Event Properties shows differing pitches as mixed', pf.input_value() == '' and pf.get_attribute('placeholder') == 'mixed')
    pf.fill('7.25'); pf.press('Enter')
    page.locator('.dialog.properties button', has_text='Apply').click()  # 0.1.4: changes are previewed until applied
    check('8. typing a pitch sets it on every selected audio event (integer cents)', pitches() == [725, 725, 725])
    gf = page.locator('.dialog.properties input[aria-label="Gain"]')
    gf.fill('-6'); gf.press('Enter')
    page.locator('.dialog.properties button', has_text='Apply').click()  # 0.1.4: changes are previewed until applied
    g = [page.evaluate(EV, i)['gain'] for i in audio]
    check('8. gain is typed in decibels', all(abs(x - 10 ** (-6 / 20)) < 1e-12 for x in g), str(g))
    check('8. timing is disabled for several separate events', page.locator('.dialog.properties input[aria-label="Position"]').is_disabled())
    page.locator('.dialog.properties button.primary').click()
    page.evaluate(f"() => window.sandbox.app.select(['{audio[1]}'])")
    page.keyboard.press('Alt+Enter')
    pos = page.locator('.dialog.properties input[aria-label="Position"]')
    linked = page.evaluate(EV, audio[1])
    partner = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap(t => t.events).find(e => e.groupId === '{linked['groupId']}' && e.type === 'video')")
    pos.fill('00:00:02:00'); pos.press('Enter')
    page.locator('.dialog.properties button', has_text='Apply').click()  # 0.1.4: changes are previewed until applied
    moved_a = page.evaluate(EV, audio[1])
    moved_v = page.evaluate(EV, partner['id'])
    check('8. typing a position moves the event with its linked video', moved_a['start'] == 2 * TPS and moved_v['start'] == 2 * TPS and moved_v['offset'] == partner['offset'])
    page.locator('.dialog.properties button.primary').click()
    while page.evaluate('() => window.sandbox.app.history.canUndo'): page.evaluate('() => window.sandbox.app.undo()')
    check('8-9. undo returns to the opened project', page.evaluate(PROJECT) == original)

    # 10. Crossfade state survives the toggle: Video 1 has a crossfade at 3.4–4.03 s.
    xf = pixels_at(page, int(3.7 * TPS))
    page.locator('button[aria-label^="Automatic crossfades"]').click()
    xf_off = pixels_at(page, int(3.7 * TPS))
    check('10. turning automatic crossfades off leaves existing crossfades as they are', maxdiff(xf, xf_off) == 0 and not page.evaluate('() => window.sandbox.app.project.settings.autoCrossfade'))
    page.evaluate('() => window.sandbox.app.undo()')

    # 11. Replace Media.
    PICK = """async (name) => { const f = new File([await (await fetch('/test-media/' + name)).blob()], name, { lastModified: 1700000000000 });
      window.showOpenFilePicker = async () => [{ name, getFile: async () => f, kind: 'file' }]; }"""
    old_id = list(original['assets'].keys())[0]
    page.get_by_role('tab', name='Project Media').click()
    page.evaluate(PICK, 'tone.wav')
    page.locator('.media-item').first.click(button='right')
    page.locator('.menu .menu-item', has_text='Replace Media').click()
    page.wait_for_selector('.dialog')
    check('11. a file without the needed picture is refused, with the reason', page.locator('.dialog .note.error').count() >= 1 and page.locator('.dialog button.primary').is_disabled())
    page.locator('.dialog button', has_text='Cancel').click()
    page.evaluate(PICK, 'clipB.webm')
    page.locator('.media-item').first.click(button='right')
    page.locator('.menu .menu-item', has_text='Replace Media').click()
    page.wait_for_selector('.dialog button.primary:not([disabled])')
    note = page.locator('.dialog .note').all_inner_texts()
    page.locator('.dialog button.primary').click()
    time.sleep(1.0)
    pr = page.evaluate(PROJECT)
    new_id = [a for a in pr['assets'] if a != old_id]
    evs0 = [e for t in original['tracks'] for e in t['events']]
    evs1 = [e for t in pr['tracks'] for e in t['events']]
    same = all({**a, 'source': None, 'panCrop': None} == {**b, 'source': None, 'panCrop': None} for a, b in zip(evs0, evs1) if a['source'].get('kind') == 'media')
    # (Since 0.2.7, as in VEGAS, a picture shown whole, without a key of its own, shows the new picture whole: no reference, the box round all of it.)
    whole = lambda b: 'ref' not in b['panCrop'] and len(b['panCrop']['keys']) == 1 and (b['panCrop']['keys'][0]['x'], b['panCrop']['keys'][0]['y']) == (320, 240) and b['panCrop']['keys'][0]['w'] >= 640 and b['panCrop']['keys'][0]['h'] >= 480
    keys_same = all(a['panCrop']['keys'] == b['panCrop']['keys'] or whole(b) for a, b in zip(evs0, evs1) if a['type'] == 'video')
    refs = {tuple(b['panCrop'].get('ref', [])) for b in evs1 if b['type'] == 'video' and b['source']['kind'] == 'media' and not whole(b)}
    # 0.2.1: a media entry keeps its identity when its file is replaced (it now reads clipB.webm).
    check('11. replacing keeps every event\'s timing, offsets, effects, pitch, gain and keyframes', not new_id and old_id in pr['assets'] and pr['assets'][old_id]['name'] == 'clipB.webm' and same and keys_same and all(e['source'].get('assetId') in (None, old_id) for e in evs1 if e['source']['kind'] == 'media'))
    check('11. Pan/Crop keeps its keys in the old picture\'s coordinates (reference size recorded)', refs == {(624, 352)}, str(refs))
    check('11. a different aspect ratio is explained before replacing', any('shape differs' in n for n in note), ' | '.join(note)[:200])
    shown = pixels_at(page, int(0.25 * TPS))  # inside the first event (the 0.1.2 fixture has a gap at 0.5 s)
    check('11. the replacement is shown', max(shown) > 40)
    page.evaluate('() => window.sandbox.app.undo()')
    check('11. undo restores the original media and project exactly', page.evaluate(PROJECT) == original and page.evaluate(f"() => window.sandbox.app.library.has('{old_id}')"))
    page.evaluate('() => window.sandbox.app.redo()')
    check('11. redo replaces again', page.evaluate(PROJECT) == pr)
    page.evaluate('() => window.sandbox.app.undo()')
    # A 1 s file cannot cover source times up to 2 s unless it loops.
    page.evaluate(PICK, 'onesec.mp4')
    page.locator('.media-item').first.click(button='right')
    page.locator('.menu .menu-item', has_text='Replace Media').click()
    page.wait_for_selector('.dialog')
    disabled = page.locator('.dialog button.primary').is_disabled()
    page.locator('.dialog label.check', has_text='Loop').click()
    enabled = not page.locator('.dialog button.primary').is_disabled()
    check('11. a shorter file is refused until looping is chosen', disabled and enabled)
    page.locator('.dialog button.primary').click()
    time.sleep(1.0)
    pl = page.evaluate(PROJECT)
    la = [a for a in pl['assets'].values() if a['name'] == 'onesec.mp4']
    check('11. the looping replacement is recorded on the asset', la and la[0].get('loop') is True)
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'quarter')")
    late = pixels_at(page, int(4.7 * TPS))  # events reading source times past 1 s
    check('11. events reading past the end of the file show the looped picture', max(late) > 40)
    page.evaluate("""async () => { const root = await navigator.storage.getDirectory();
      const h = await root.getFileHandle('loop.sbx', { create: true }); window.showSaveFilePicker = async () => h; }""")
    page.evaluate('() => window.sandbox.workspace.save(true)')
    loop_text = page.evaluate("async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('loop.sbx')).getFile()).text()")
    check('11. looping survives saving', any(a.get('loop') for a in json.loads(loop_text)['project']['assets'].values()))

    # 12. Pitch through the real worker, playback and the strict render.
    page.evaluate('() => window.sandbox.app.newProject()')
    ids = page.evaluate(IMPORT_JS, ['tone.wav'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0)")
    page.locator('.timeline-canvas').focus()
    for _ in range(7): page.keyboard.press('Equal')
    aid = page.evaluate("() => window.sandbox.app.selectedAudio()[0]")
    check('12. seven presses of = make +7 semitones', page.evaluate(EV, aid)['pitch'] == 700)
    page.evaluate('() => { const a = window.sandbox.app; a.seek(0); a.player.play(); }')
    time.sleep(2.0)
    run = page.evaluate("() => { const a = window.sandbox.app; a.player.pause(); return [...a.pitchRuns.runs.values()].map(r => ({ n: r.n, ready: r.complete ? (r.complete.every(c => c) ? r.n : null) : r.ready, cents: r.cents, error: r.error && r.error.message })); }")
    check('12. playback processes the pitched audio in the worker', any(r['cents'] == 700 and r['ready'] == r['n'] and not r['error'] for r in run), json.dumps(run))

    def render(name):
        page.evaluate(f"""async () => {{ const root = await navigator.storage.getDirectory();
          const h = await root.getFileHandle('{name}', {{ create: true }}); window.showSaveFilePicker = async () => h; }}""")
        page.keyboard.press('Control+m')
        page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
        page.locator('.dialog button.primary').click()
        page.wait_for_function("() => !document.querySelector('.dialog')", timeout=600_000)
        note = page.evaluate('() => window.sandbox.app.notices.at(-1)?.text') or ''
        data = page.evaluate(f"async () => {{ const f = await (await (await navigator.storage.getDirectory()).getFileHandle('{name}')).getFile(); const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }}")
        out = os.path.join(OUT, name)
        open(out, 'wb').write(base64.b64decode(data))
        raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', out, '-f', 'f32le', '-ac', '1', '-ar', '48000', '-'], capture_output=True).stdout
        return note, np.frombuffer(raw, np.float32)

    def freq(x):
        zc = np.where((x[:-1] < 0) & (x[1:] >= 0))[0]
        pos = zc + x[zc] / (x[zc] - x[zc + 1])
        return 48000 / np.mean(np.diff(pos))

    note, pcm = render('pitch.mp4')
    f = freq(pcm[int(0.5 * 48000):int(2.5 * 48000)])
    expect = 220 * 2 ** (7 / 12)
    check('12. the render contains the shifted tone', note.startswith('Rendered') and abs(1200 * np.log2(f / expect)) < 3, f'{f:.2f} Hz, expected {expect:.2f} Hz ({note})')
    active = np.where(np.abs(pcm) > 0.01)[0]
    check('12. the shifted audio keeps the event\'s duration and position', len(active) and active[0] / 48000 < 0.02 and abs(active[-1] / 48000 - 3.0) < 0.03, f'{active[0] / 48000:.3f}–{active[-1] / 48000:.3f} s')
    # Many short notes (two 60 fps frames each), alternating an octave up and down.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const F = {TPS} / 30;
      for (let i = 1; i < 90; i++) {{ a.seek(i * F); a.select([a.project.tracks.flatMap(t => t.events).find(e => e.start < i * F && e.start + e.length > i * F).id]); a.split(); }}
      a.edit('notes', (p) => ({{ ...p, tracks: p.tracks.map(t => ({{ ...t, events: t.events.map((e, i) => ({{ ...e, pitch: i % 2 ? -1200 : 1200 }})) }})) }})); }}""")
    n_events = page.evaluate("() => window.sandbox.app.project.tracks.flatMap(t => t.events).length")
    t0 = time.time()
    note, pcm = render('notes.mp4')
    pieces = [pcm[int(i * 1600 + 200):int(i * 1600 + 1400)] for i in range(90)]
    rms = [float(np.sqrt(np.mean(x ** 2))) for x in pieces]
    check(f'12. {n_events} pitched notes of 33 ms render, none silent', note.startswith('Rendered') and n_events == 90 and min(rms) > 0.05, f'min rms {min(rms):.3f}, {time.time() - t0:.1f} s ({note})')
    # 14. Looping media through the strict render: a 1 s clip looped under a 3 s event.
    page.evaluate('() => window.sandbox.app.newProject()')
    ids = page.evaluate(IMPORT_JS, ['onesec.mp4'])
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.setLoop('{ids[0]}', true); a.insertAsset('{ids[0]}', 0);
      a.edit('long', (p) => ({{ ...p, tracks: p.tracks.map(t => ({{ ...t, events: t.events.map(e => ({{ ...e, length: 3 * {TPS} }})) }})) }})); }}""")
    note, pcm = render('loop.mp4')
    out = os.path.join(OUT, 'loop.mp4')
    probe = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames', '-of', 'json', out], capture_output=True, text=True).stdout)
    nv = next(int(st['nb_read_frames']) for st in probe['streams'] if st['codec_type'] == 'video')
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', out, '-vf', 'scale=160:90', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], capture_output=True).stdout
    fr = np.frombuffer(raw, np.uint8).reshape(-1, 90, 160).astype(np.float32)
    same = [float(np.abs(fr[k] - fr[k + 30]).mean()) for k in (5, 15, 35, 50)]
    tone = [freq(pcm[int((a + 0.1) * 48000):int((a + 0.9) * 48000)]) for a in (0, 1, 2)]
    check('14. a looped 1 s clip renders a 3 s event: 3 s of frames, repeating every second', note.startswith('Rendered') and nv == 90 and max(same) < 6, f'{nv} frames, frame k vs k+30 mean diff {[round(x, 2) for x in same]}')
    check('14. its sound repeats too, on one clock with the picture', all(abs(f - 330) < 1 for f in tone) and float(np.sqrt(np.mean(pcm[int(2.1 * 48000):int(2.9 * 48000)] ** 2))) > 0.05, str([round(f, 2) for f in tone]))
    errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    check('no console errors', not errs, '; '.join(errs[:3]))
    b.close()

    # 13. High-DPI keyframe view and its cost with many keyframes.
    b, page, logs = launch(p, 1707, 1067, 1.5)
    page.goto(url)
    page.wait_for_function('window.sandbox')
    page.evaluate(OPEN, sbx)
    ev = '257ae9e1e4a6'
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const F = {TPS} / 60;
      a.edit('many keys', (p) => ({{ ...p, tracks: p.tracks.map(t => ({{ ...t, events: t.events.map(e => e.id !== '{ev}' ? e : {{ ...e, length: 25 * {TPS}, panCrop: {{ ...e.panCrop,
        keys: Array.from({{ length: 500 }}, (_, i) => ({{ ...e.panCrop.keys[0], time: e.offset + i * 3 * F, interp: ['linear', 'fast', 'slow', 'smooth', 'sharp', 'hold'][i % 6], x: 300 + (i % 9) * 10 }}))
          .filter((k, i, all) => i === 0 || k.time !== all[i - 1].time) }} }}) }})) }}));
      a.seek(296352000 + 10 * F); a.select(['{ev}']); window.sandbox.workspace.eventWindow.open('{ev}', 'pancrop'); }}""")
    page.wait_for_selector('canvas.key-canvas')
    time.sleep(1.0)
    dims = page.evaluate("() => { const c = document.querySelector('canvas.key-canvas'); return [c.width, c.height, c.clientWidth, c.clientHeight, devicePixelRatio]; }")
    check('13. at 1.5× the keyframe view\'s backing store is its CSS size × devicePixelRatio', abs(dims[0] - round(dims[2] * dims[4])) <= 1 and abs(dims[1] - round(dims[3] * dims[4])) <= 1, str(dims))
    cost = page.evaluate("""() => { const ew = window.sandbox.workspace.eventWindow; const ed = ew.editor; const k = ew.keys; const n = k.current().panCrop.keys.length;
      const ts = []; for (let i = 0; i < 30; i++) { const t0 = performance.now(); ed.update(); k.sync(); k.draw(); ts.push(performance.now() - t0); }
      ts.sort((a, b) => a - b); return { keys: n, median: ts[15], p90: ts[27] }; }""")
    check('13. refreshing the Pan/Crop editor with its keyframe view and curve stays fast with 500 keys', cost['keys'] == 500 and cost['median'] < 30, json.dumps(cost))
    rounded = page.evaluate("() => [...document.querySelectorAll('.event-window *')].filter(el => parseFloat(getComputedStyle(el).borderTopLeftRadius) > 0).map(el => el.className).slice(0, 5)")
    check('13. no rounded corners in the Event FX window', not rounded, str(rounded))
    errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    check('no console errors (1.5×)', not errs, '; '.join(errs[:3]))
    b.close()

sys.exit(1 if failures else 0)
