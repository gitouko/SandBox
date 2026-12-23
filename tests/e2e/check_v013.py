"""Prototype 0.1.3 features through the real interface, with the owner's project (private:
tests/e2e/media/test 0.1.2.sbx, or an older fixture, and fredcrazy.mp4) and synthetic media:
format 3 save/reopen with the time selection; Event FX chain reordering around Pan/Crop (pointer
drag, keyboard, Esc, undo) and its effect on the picture; the parameter hierarchy (independent
keys per parameter, moving keys from an effect's row); the organizers (search, categories,
favorites kept across reloads, presets applied by drag and drop and by double-click, Pitch Shift
setting the events' own pitch); the five generators; a transition dropped on a cut (overlap,
linked audio, properties dialog, typed duration, exact wipe pixels); ruler time selection and
loop playback; selected-region rendering compared with the matching part of a full render
(frames, timestamps, audio); a rational frame rate region; the event context menu without pitch
commands; no console errors."""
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
HIST = "() => { const h = window.sandbox.app.history; return { tx: h.inTransaction, undo: h.undoLabel }; }"
PIXELS = """() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const out = [];
  for (let i = 0; i < px.length; i += 4 * 97) out.push(px[i], px[i + 1], px[i + 2]); return out; }"""
SAVE_TO = """async (name) => { const root = await navigator.storage.getDirectory();
  const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""
READ = """async (name) => (await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile()).text()"""
READ_B64 = """async (name) => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile(); const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }"""

def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=20000)
    page.wait_for_timeout(150)

def pixels_at(page, t):
    page.evaluate(f"window.sandbox.app.seek({t})")
    wait_render(page)
    return page.evaluate(PIXELS)

def orig_event(eid):
    return next(e for t in original['tracks'] for e in t['events'] if e['id'] == eid)

# Event centers from the timeline's own row geometry (0.1.4 changed the header and track heights).
EVENT_XY = """(id) => { const tl = window.sandbox.workspace.timeline; const p = window.sandbox.app.project;
  for (const t of p.tracks) { const e = t.events.find((x) => x.id === id); if (e) { const r = tl.trackRow(t.id); return { x: tl.x(e.start + e.length / 2), y: r.y + r.h / 2 }; } } return null; }"""
# The ruler's time-selection and scrub band starts below the 0.1.4 marker bar.
RULER_Y = 16 + 18

def maxdiff(a, b):
    return max(abs(x - y) for x, y in zip(a, b)) if len(a) == len(b) else 999

def render(page, name, selection=False):
    page.evaluate(SAVE_TO, name)
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
    if selection:
        page.locator('.dialog select[aria-label="Range"]').select_option('selection')
        page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=900_000)
    note = page.evaluate('() => window.sandbox.app.notices.at(-1)?.text') or ''
    out = os.path.join(OUT, name)
    open(out, 'wb').write(base64.b64decode(page.evaluate(READ_B64, name)))
    return note, out

def probe(path):
    p = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-show_entries', 'stream=codec_type,nb_read_frames,duration,start_time,r_frame_rate,sample_rate', '-of', 'json', path], capture_output=True, text=True).stdout)
    return next(s for s in p['streams'] if s['codec_type'] == 'video'), next((s for s in p['streams'] if s['codec_type'] == 'audio'), None)

def frames(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', 'scale=480:270', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(-1, 270, 480, 3).astype(np.float32)

def pcm(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], capture_output=True).stdout
    return np.frombuffer(raw, np.float32).reshape(-1, 2)

with sync_playwright() as p:
    b, page, logs = launch(p, 1700, 1050)
    page.on('dialog', lambda d: d.accept())
    page.goto(url)
    page.wait_for_function('window.sandbox')
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'quarter')")
    check('owner project opens and relinks', page.evaluate(OPEN, sbx))

    # 1. Format 3
    check('1. an older project opens in the format 3 representation with nothing else changed', page.evaluate(PROJECT) == original)
    page.evaluate('(r) => window.sandbox.app.setTimeSelection(r)', [TPS, 3 * TPS])
    page.evaluate(SAVE_TO, 'v3.sbx')
    page.evaluate('() => window.sandbox.workspace.save(true)')
    saved = json.loads(page.evaluate(READ, 'v3.sbx'))
    check(f'1. saves (format {harness.FORMAT_VERSION}) with the time selection as session information', saved['version'] == harness.FORMAT_VERSION and saved['app'].endswith(harness.APP_VERSION) and saved.get('session', {}).get('timeSelection') == [TPS, 3 * TPS] and saved['project'] == original, saved['app'])
    page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "v3.sbx"); }', json.dumps(saved))
    page.evaluate(OPEN.replace("await workspace.openText(t, 'owner.sbx');", ''), '')
    check('1. reopens identical, with the time selection restored', page.evaluate(PROJECT) == original and page.evaluate('() => window.sandbox.app.timeSelection') == [TPS, 3 * TPS])

    # 2. Chain order around Pan/Crop: b25a281b6fc2 has an animated vignette.
    ev = 'b25a281b6fc2'
    fx = page.evaluate(EV, ev)['effects'][0]['id']
    t_test = int(3.6 * TPS)
    same_a = pixels_at(page, t_test)
    page.evaluate(f"(ev) => window.sandbox.app.edit('order', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === ev ? {{ ...e, panCropIndex: 1 }} : e) }})) }}))", ev)
    same_b = pixels_at(page, t_test)
    page.evaluate('() => window.sandbox.app.undo()')
    check('2. with the near-full-frame Pan/Crop of this event, both orders give nearly the same picture', maxdiff(same_a, same_b) <= 4, f'max diff {maxdiff(same_a, same_b)}')
    # Zoom in 2× so the order matters, then reorder through the interface.
    page.evaluate(f"""(ev) => window.sandbox.app.edit('Zoom', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === ev ? {{ ...e, panCrop: {{ ...e.panCrop, keys: e.panCrop.keys.map((k) => ({{ ...k, w: k.w / 2, h: k.h / 2 }})) }} }} : e) }})) }}))""", ev)
    zoomed = page.evaluate(PROJECT)
    before = pixels_at(page, t_test)
    page.evaluate(f"() => {{ const {{ app, workspace }} = window.sandbox; app.select(['{ev}']); workspace.eventWindow.open('{ev}', 'pancrop'); }}")
    page.wait_for_timeout(300)
    pan = page.locator('.fx-chain .chain-item[data-id="pancrop"]')
    vig = page.locator(f'.fx-chain .chain-item[data-id="{fx}"]')
    pb, vb = pan.bounding_box(), vig.bounding_box()
    # Esc during a drag cancels it.
    page.mouse.move(vb['x'] + vb['width'] / 2, vb['y'] + 10); page.mouse.down()
    page.mouse.move(pb['x'] + 2, pb['y'] + 10, steps=6)
    page.keyboard.press('Escape'); page.mouse.up()
    check('2. Esc during a chain drag changes nothing', page.evaluate(EV, ev).get('panCropIndex') is None and page.evaluate(PROJECT) == zoomed)
    page.mouse.move(vb['x'] + vb['width'] / 2, vb['y'] + 10); page.mouse.down()
    page.mouse.move(pb['x'] + 2, pb['y'] + 10, steps=8); page.mouse.up()
    page.wait_for_timeout(200)
    e2 = page.evaluate(EV, ev)
    check('2. dragging the Vignette before Pan/Crop moves it there, one undo step, keyframes kept', e2.get('panCropIndex') == 1 and e2['effects'] == orig_event(ev)['effects'] and page.evaluate(HIST)['undo'] == 'Reorder effects', json.dumps(page.evaluate(HIST)))
    after = pixels_at(page, t_test)
    check('2. the vignette now processes the source picture: the frame changes', maxdiff(before, after) > 20, f'max diff {maxdiff(before, after)}')
    page.evaluate('() => window.sandbox.app.undo()')
    check('2. undo restores the order and the exact picture', page.evaluate(EV, ev).get('panCropIndex') is None and maxdiff(before, pixels_at(page, t_test)) == 0)
    page.locator('.fx-chain .chain-item[data-id="pancrop"]').focus()
    page.keyboard.press('Alt+ArrowRight')
    page.wait_for_timeout(200)
    check('2. Alt+Right on Pan/Crop moves it after the Vignette', page.evaluate(EV, ev).get('panCropIndex') == 1 and page.evaluate(HIST)['undo'] == 'Move Pan/Crop in the chain')
    page.evaluate('() => { const a = window.sandbox.app; a.undo(); a.undo(); }')
    check('2. undo returns to the original project', page.evaluate(PROJECT) == original)

    # 3. Parameter hierarchy: independent keys.
    page.locator(f'.fx-chain .chain-item[data-id="{fx}"]').click()
    page.wait_for_timeout(300)
    labels = page.locator('.key-labels .key-row .key-label').all_inner_texts()
    # Since 0.2.3 Pan/Crop's Mask lane follows it (as in VEGAS's Pan/Crop window), mask or not.
    if labels[1:2] == ['Mask']:
        labels = labels[:1] + labels[2:]
    check('3. the hierarchy lists Pan/Crop, the effect and its parameters (center with X and Y)', labels[:2] == ['Pan/Crop', 'Vignette'] and labels[2:9] == ['Outer radius', 'Inner radius', 'Aspect', 'Center', 'X', 'Y', 'Rotation'], ' | '.join(labels[:14]))
    e0 = page.evaluate(EV, ev)
    t_key = e0['start'] + int(0.5 * TPS)
    page.evaluate(f"window.sandbox.app.seek({t_key})")
    page.wait_for_timeout(200)
    outer = page.locator('.key-labels .key-row', has_text='Outer radius').locator('input[inputmode="decimal"]')
    outer.fill('0.33'); outer.press('Enter')
    page.wait_for_timeout(200)
    e3 = page.evaluate(EV, ev)
    anim = e3['effects'][0]['anim']
    at = e0['offset'] + int(0.5 * TPS)
    check('3. typing a value in a parameter row keys only that parameter', any(k['time'] == at and abs(k['value'] - 0.33) < 1e-9 for k in anim['outer']) and all(len(anim[k]) == len(e0['effects'][0]['anim'][k]) for k in anim if k != 'outer'), json.dumps({k: len(v) for k, v in anim.items()}))
    # Drag the effect row's marker at its second key: every parameter's key there moves together.
    second = sorted(e0['effects'][0]['anim']['inner'], key=lambda k: k['time'])[1]['time']
    pt = page.evaluate(f"""() => {{ const kv = window.sandbox.workspace.eventWindow.keys; const r = kv.canvas.getBoundingClientRect(); const v = kv.visible.find((x) => x.row.id === 'fx:{fx}'); const e = kv.current();
      return {{ x: r.left + kv.xOf({second} - e.offset), y: r.top + 18 + v.y - kv.labels.scrollTop + v.h / 2, frame: kv.xOf({second} - e.offset + 141120000 / 60) - kv.xOf({second} - e.offset) }}; }}""")
    page.mouse.move(pt['x'], pt['y']); page.mouse.down()
    page.mouse.move(pt['x'] - 4 * pt['frame'], pt['y'], steps=6); page.mouse.up()
    page.wait_for_timeout(200)
    e4 = page.evaluate(EV, ev)
    moved = {k: sorted(x['time'] for x in v) for k, v in e4['effects'][0]['anim'].items()}
    shifted = [k for k in moved if second not in moved[k]]
    check('3. dragging an effect-row marker moves that time in every parameter, one undo step', len(shifted) == len(moved) and page.evaluate(HIST)['undo'].startswith('Move keyframe'), f"{len(shifted)} of {len(moved)}; {page.evaluate(HIST)['undo']}")
    page.evaluate('() => { const a = window.sandbox.app; a.undo(); a.undo(); }')
    check('3. undo returns to the original project', page.evaluate(PROJECT) == original)
    page.locator('.key-labels .key-row', has_text='Vignette').first.locator('.key-expand').click()
    page.wait_for_timeout(150)
    collapsed = page.locator('.key-labels .key-row', has_text='Outer radius').count() == 0
    page.locator('.key-labels .key-row', has_text='Vignette').first.locator('.key-expand').click()
    check('3. collapsing and expanding a chain item\'s row', collapsed and page.locator('.key-labels .key-row', has_text='Outer radius').count() == 1)
    page.screenshot(path='v013_hierarchy.png')
    page.keyboard.press('Escape')
    page.evaluate("() => window.sandbox.workspace.eventWindow.close()")

    # 3b. Splitting an event whose effect parameters have their own channels: every animated
    # channel of the right half starts with a key at its first frame and nothing changes visibly.
    e0 = page.evaluate(EV, ev)
    F = TPS // 60
    cut = e0['start'] + 20 * F
    times = [e0['start'] + k * F for k in (2, 12, 19, 20, 21, 33, 50)]
    before = [pixels_at(page, t) for t in times]
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.seek({cut}); a.select(['{ev}']); a.split(); }}")
    right = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap(t => t.events).find(e => e.type === 'video' && e.start === {cut})")
    after = [pixels_at(page, t) for t in times]
    chans = right['effects'][0].get('anim', {}) if right else {}
    check('3b. after a split every animated channel of the right half has a key at its first frame', right and chans and all(any(k['time'] == right['offset'] for k in v) for v in chans.values()), json.dumps({k: [x['time'] - right['offset'] for x in v] for k, v in chans.items()}) if right else 'no right half')
    check('3b. every tested frame renders exactly as before the split', all(maxdiff(a, c) <= 1 for a, c in zip(before, after)), str([maxdiff(a, c) for a, c in zip(before, after)]))
    page.evaluate('() => window.sandbox.app.undo()')
    check('3b. undo restores the unsplit event', page.evaluate(PROJECT) == original)

    # 4. Organizers.
    page.get_by_role('tab', name='Transitions').click()
    org = page.locator('.organizer[data-type="transition"]')
    org.locator('.org-search').fill('wipe')
    names = org.locator('.org-item .org-name').all_inner_texts()
    org.locator('.org-search').fill('opens onto')
    names2 = org.locator('.org-item .org-name').all_inner_texts()
    check('4. search matches names, categories and descriptions', {'Linear Wipe', 'Clock Wipe', 'Iris'} <= set(names) and all('wipe' in n.lower() or n in ('Iris', 'Barn Door', 'Venetian Blinds', 'Split') for n in names) and names2 == ['Iris'], f'{names} {names2}')
    org.locator('.org-search').fill('')
    org.locator('.org-item', has_text='Iris').locator('.star').click()
    org.locator('.org-cat', has_text='Favorites').click()
    favs = org.locator('.org-item .org-name').all_inner_texts()
    org.locator('.org-cat', has_text='All').click()
    check('4. favorites', favs == ['Iris'], str(favs))
    # Pitch Shift sets the events' own pitch: applying twice does not stack.
    audio = [e['id'] for t in original['tracks'] if t['type'] == 'audio' for e in t['events']][:3]
    page.evaluate(f"(ids) => window.sandbox.app.select(ids)", audio)
    page.get_by_role('tab', name='Audio FX').click()
    tile = page.locator('.organizer[data-type="audio-fx"] .org-preset', has_text='Up an octave')
    tile.dblclick(); tile.dblclick()
    pitches = [page.evaluate(EV, i)['pitch'] for i in audio]
    check('4. Pitch Shift sets the pitch of the selected audio events (twice is still +12, no second stage)', pitches == [1200, 1200, 1200], str(pitches))
    page.evaluate(f"(o) => {{ const a = window.sandbox.app; for (let i = 0; i < 2 && JSON.stringify(JSON.parse(a.serialize()).project) !== o; i++) a.undo(); }}", json.dumps(original))
    check('4. undo restores the pitches', page.evaluate(PROJECT) == original)
    # A Video FX preset dropped onto an unselected event goes to that event alone.
    page.get_by_role('tab', name='Video FX').click()
    page.evaluate("() => window.sandbox.app.select(['92ba02dbac64'])")
    canvas = page.locator('.timeline-canvas')
    page.evaluate("() => window.sandbox.workspace.timeline.fit()")
    xy = page.evaluate(EVENT_XY, '1d0b79f8e2d6')
    page.locator('.organizer[data-type="video-fx"] .org-item', has_text='Invert').click()
    page.locator('.organizer[data-type="video-fx"] .org-preset', has_text='Half').drag_to(canvas, target_position=xy)
    page.wait_for_timeout(300)
    got = page.evaluate(EV, '1d0b79f8e2d6')['effects']
    check('4. a dragged preset applies its values to the event it is dropped on', len(got) == 1 and got[0]['kind'] == 'invert' and got[0]['params']['amount'] == 0.5 and page.evaluate(EV, '92ba02dbac64')['effects'] == orig_event('92ba02dbac64')['effects'], json.dumps(got))
    page.keyboard.press('Escape')
    page.evaluate("() => { window.sandbox.workspace.eventWindow.close(); window.sandbox.app.undo(); }")
    check('4. undo restores the project', page.evaluate(PROJECT) == original)
    page.reload()
    page.wait_for_function('window.sandbox')
    page.get_by_role('tab', name='Transitions').click()
    page.locator('.organizer[data-type="transition"] .org-cat', has_text='Favorites').click()
    check('4. favorites are kept by the browser', page.locator('.organizer[data-type="transition"] .org-item .org-name').all_inner_texts() == ['Iris'])
    page.locator('.organizer[data-type="transition"] .org-cat', has_text='All').click()
    page.locator('.organizer[data-type="transition"] .org-item', has_text='Iris').locator('.star').click()

    # 5. Generators and 6. a transition on a cut, in a new 1920×1080 30 fps project.
    page.evaluate('() => window.sandbox.app.newProject()')
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'quarter')")
    page.get_by_role('tab', name='Media Generators').click()
    gorg = page.locator('.organizer[data-type="generator"]')
    made = {}
    for i, (comp, preset) in enumerate([('Solid Color', 'Red'), ('Color Gradient', 'Black to white'), ('Checkerboard', 'Black and white'), ('Shapes', 'Red circle'), ('Titles & Text', 'Big title')]):
        page.evaluate(f"window.sandbox.app.seek({i * 5 * TPS})")
        gorg.locator('.org-item', has_text=comp).click()
        gorg.locator('.org-preset', has_text=preset).dblclick()
        page.wait_for_timeout(150)
        page.keyboard.press('Escape')
        made[comp] = page.evaluate("() => window.sandbox.app.focusEvent()?.event")
    gens = [m['source']['generator'] for m in made.values() if m]
    check('5. each generator is added at the cursor from its preset', gens == ['solid-color', 'color-gradient', 'checkerboard', 'shapes', 'text'] and made['Solid Color']['source']['params']['color'] == [1, 0, 0, 1] and made['Solid Color']['length'] == 5 * TPS, str(gens))
    page.evaluate("() => window.sandbox.workspace.eventWindow.close()")
    px = pixels_at(page, int(1 * TPS))
    check('5. solid red renders red', px[0:3] == [255, 0, 0], str(px[0:3]))
    page.evaluate(f"window.sandbox.app.seek({int(6 * TPS)})"); wait_render(page)
    grad = page.evaluate("""() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height; const at = (x, y) => { const i = ((h - 1 - y) * w + x) * 4; return px[i]; }; return [at(0, h / 2), at(w / 2, h / 2), at(w - 1, h / 2)]; }""")
    check('5. the gradient runs from black at the left to white at the right', grad[0] < 4 and abs(grad[1] - 128) < 4 and grad[2] > 251, str(grad))
    # Duplicates are independent; saved and reopened generators keep their parameters.
    sid = made['Solid Color']['id']
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.select(['{sid}']); a.duplicate(); }}")
    dup = page.evaluate("() => window.sandbox.app.focusEvent().event")
    page.evaluate(f"""() => window.sandbox.app.edit('t', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{dup['id']}' ? {{ ...e, source: {{ ...e.source, params: {{ ...e.source.params, color: [0, 1, 0, 1] }} }} }} : e) }})) }}))""")
    dup = page.evaluate(EV, dup['id'])
    on_dup = page.evaluate(f"(t) => window.sandbox.app.project.tracks.filter((x) => x.type === 'video').map((x) => x.events.find((e) => e.start <= t && e.start + e.length > t)?.id ?? null)", dup['start'] + TPS // 2)
    px_dup = pixels_at(page, dup['start'] + TPS // 2)[0:3]
    px_org = pixels_at(page, int(1 * TPS))[0:3]
    check('5. a duplicated generator is edited on its own (green copy, red original, no shared cache)', page.evaluate(EV, sid)['source']['params']['color'] == [1, 0, 0, 1] and px_dup == [0, 255, 0] and px_org == [255, 0, 0], f'{px_dup} {px_org} top events {on_dup}')
    text = page.evaluate('() => window.sandbox.app.serialize()')
    page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "gen.sbx"); }', text)
    check('5. generators save and reopen', page.evaluate(PROJECT) == json.loads(text)['project'])

    # 6. A cut between two solids becomes a transition: Linear Wipe "Hard edge" dropped on it.
    page.evaluate('() => window.sandbox.app.newProject()')
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'quarter')")
    red = page.evaluate(f"() => window.sandbox.app.insertGenerator('solid-color', {{ color: [1, 0, 0, 1] }}, 0)")
    blue = page.evaluate(f"() => window.sandbox.app.insertGenerator('solid-color', {{ color: [0, 0, 1, 1] }}, {5 * TPS})")
    page.evaluate("() => window.sandbox.workspace.timeline.fit()")
    page.wait_for_timeout(100)
    page.get_by_role('tab', name='Transitions').click()
    torg = page.locator('.organizer[data-type="transition"]')
    torg.locator('.org-item', has_text='Linear Wipe').click()
    pps = page.evaluate("() => window.sandbox.workspace.timeline.pxPerSecond")
    row0 = page.evaluate("(id) => window.sandbox.workspace.timeline.trackRow(window.sandbox.app.project.tracks.find((t) => t.events.some((e) => e.id === id)).id)", red)
    torg.locator('.org-preset', has_text='Hard edge').drag_to(canvas, target_position={'x': 5.4 * pps, 'y': row0['y'] + row0['h'] / 2})
    page.wait_for_selector('.tool-window', timeout=5000)
    rb = page.evaluate(EV, red); bb = page.evaluate(EV, blue)
    check('6. dropped on a cut: a 1 s overlap centered on it, crossfading with the wipe', rb['start'] + rb['length'] == int(5.5 * TPS) and bb['start'] == int(4.5 * TPS) and bb.get('crossfadeFrom') == [red] and bb['transition']['kind'] == 'linear-wipe', f"{(rb['start'] + rb['length']) / TPS} {bb['start'] / TPS}")
    dur = page.locator('.tool-window input[aria-label="Duration"]')
    dur.fill('2'); dur.press('Enter')
    page.wait_for_timeout(200)
    # 0.1.4: the window's changes are previewed until applied; OK applies them as one undo step.
    rb = page.evaluate(EV, red)
    check('6. a typed duration is pending (previewed, not committed) until applied', rb['start'] + rb['length'] == int(5.5 * TPS))
    page.locator('.tool-window button', has_text='OK').click()
    page.wait_for_timeout(100)
    rb = page.evaluate(EV, red); bb = page.evaluate(EV, blue)
    check('6. OK applies the duration: the overlap is set, centered', rb['start'] + rb['length'] == 6 * TPS and bb['start'] == 4 * TPS)
    page.evaluate(f"window.sandbox.app.seek({5 * TPS})"); wait_render(page)
    row = page.evaluate("""() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height; const at = (x) => { const i = ((h - 1 - Math.floor(h / 2)) * w + x) * 4; return [px[i], px[i + 1], px[i + 2]]; }; return [at(10), at(Math.floor(w / 2) - 3), at(Math.floor(w / 2) + 3), at(w - 10)]; }""")
    check('6. halfway, the hard wipe from the left shows blue on the left half and red on the right', row[0] == [0, 0, 255] and row[1] == [0, 0, 255] and row[2] == [255, 0, 0] and row[3] == [255, 0, 0], str(row))
    # Linked audio stays in sync when a cut becomes a transition: two instances of a clip, each
    # trimmed by 1 s at the cut so both have media to overlap with.
    page.evaluate('() => window.sandbox.app.newProject()')
    ids = page.evaluate(IMPORT_JS, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0)")
    L = page.evaluate("() => window.sandbox.app.project.tracks[0].events[0].length")
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', {L})")
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const [x, y] = a.project.tracks[0].events;
      a.edit('setup', (p) => ({{ ...p, tracks: p.tracks.map(t => ({{ ...t, events: t.events.map(e => e.groupId === x.groupId ? {{ ...e, length: e.length - {TPS} }} : e.groupId === y.groupId ? {{ ...e, start: {L} - {TPS}, offset: {TPS}, length: e.length - {TPS} }} : e) }})) }})); }}""")
    vids = page.evaluate("() => window.sandbox.app.project.tracks[0].events")
    target = page.evaluate(f"(id) => window.sandbox.app.dropTransition({{ kind: 'push', interp: 'linear', params: {{ direction: 'left' }} }}, id, {L - TPS} + 1000)", vids[1]['id'])
    all_ev = page.evaluate("() => window.sandbox.app.project.tracks.flatMap(t => t.events.map(e => ({ ...e, track: t.type })))")
    v1 = next(e for e in all_ev if e['id'] == vids[0]['id'])
    v2 = next(e for e in all_ev if e['id'] == vids[1]['id'])
    a1 = next(e for e in all_ev if e['track'] == 'audio' and e['groupId'] == v1['groupId'])
    a2 = next(e for e in all_ev if e['track'] == 'audio' and e['groupId'] == v2['groupId'])
    check('6. a cut between clips with spare media becomes a centered 1 s overlap; linked audio follows both edges', target is not None and v2['start'] == L - 3 * TPS // 2 and v1['start'] + v1['length'] == L - TPS // 2 and [a1['start'], a1['length']] == [v1['start'], v1['length']] and [a2['start'], a2['offset'], a2['length']] == [v2['start'], v2['offset'], v2['length']], json.dumps({'L': L, 'v1': [v1['start'], v1['length']], 'v2': [v2['start'], v2['offset'], v2['length']], 'a2': [a2['start'], a2['offset'], a2['length']]}))

    # 7. Time selection on the ruler and loop playback.
    page.evaluate(OPEN, sbx)
    page.evaluate("() => { window.sandbox.workspace.timeline.fit(); window.sandbox.app.setTimeSelection(null); }")
    page.wait_for_timeout(100)
    cb = canvas.bounding_box()
    pps = page.evaluate("() => window.sandbox.workspace.timeline.pxPerSecond")
    page.mouse.move(cb['x'] + 1.0 * pps, cb['y'] + RULER_Y); page.mouse.down()
    page.mouse.move(cb['x'] + 3.0 * pps, cb['y'] + RULER_Y, steps=8); page.mouse.up()
    sel = page.evaluate('() => window.sandbox.app.timeSelection')
    check('7. dragging on the ruler makes a frame-snapped time selection, no undo step', sel and abs(sel[0] - TPS) <= TPS / 60 and abs(sel[1] - 3 * TPS) <= TPS / 60 and sel[0] % (TPS // 60) == 0 and not page.evaluate('() => window.sandbox.app.history.canUndo'), str(sel))
    page.evaluate(f'() => window.sandbox.app.setTimeSelection([{TPS}, {3 * TPS}])')
    page.mouse.click(cb['x'] + 4.0 * pps, cb['y'] + RULER_Y)
    check('7. a click on the ruler still positions the cursor and keeps the selection', abs(page.evaluate('() => window.sandbox.app.time') - 4 * TPS) <= TPS / 60 and page.evaluate('() => window.sandbox.app.timeSelection') == [TPS, 3 * TPS])
    page.keyboard.press('q')
    page.evaluate('() => window.sandbox.app.player.play()')
    time.sleep(0.3)
    seen = []
    t_end = time.time() + 4.5
    while time.time() < t_end:
        seen.append(page.evaluate('() => window.sandbox.app.time') / TPS)
        time.sleep(0.05)
    page.evaluate('() => window.sandbox.app.player.pause()')
    wraps = sum(1 for a, c in zip(seen, seen[1:]) if c < a - 0.5)
    check('7. loop playback starts at the selection and repeats it', seen and min(seen) >= 0.99 and max(seen) < 3.02 and wraps >= 1, f'{min(seen):.3f}–{max(seen):.3f} s, {wraps} wrap(s)')
    page.keyboard.press('q')

    # 8. Selected-region render vs the full render.
    page.evaluate(f'() => window.sandbox.app.setTimeSelection([{TPS}, {3 * TPS}])')
    note_r, region = render(page, 'region.mp4', selection=True)
    note_f, full = render(page, 'full.mp4')
    v, a = probe(region)
    check('8. the region renders 120 frames, 2.000 s, starting at zero', note_r.startswith('Rendered') and int(v['nb_read_frames']) == 120 and abs(float(v['duration']) - 2.0) < 0.002 and abs(float(v.get('start_time', 0))) < 0.001, json.dumps(v))
    fr, ff = frames(region), frames(full)
    d = np.abs(fr - ff[60:180]).mean(axis=(1, 2, 3)) if len(ff) >= 180 and len(fr) == 120 else np.array([999.0])
    check('8. each region frame matches full-render frame 60 + i (encoder differences only)', float(np.median(d)) < 2 and float(d.max()) < 6, f'median {np.median(d):.2f}, max {d.max():.2f}')
    pr, pf = pcm(region), pcm(full)
    seg = pf[48000:48000 + 96000]
    xs = pr[:96000, 0]
    best = max(range(-1500, 1501, 1), key=lambda k: float(np.dot(xs[2000:94000], pf[48000 + 2000 + k:48000 + 94000 + k, 0])))
    al = pf[48000 + best:48000 + best + 96000]
    snr = 10 * np.log10(np.sum(al[2000:94000] ** 2) / max(1e-12, np.sum((pr[2000:94000] - al[2000:94000]) ** 2)))
    check('8. the region\'s audio (pitched events included) is the full render\'s 1–3 s', abs(best) <= 1024 and snr > 15 and len(pr) >= 96000, f'offset {best} samples, SNR {snr:.1f} dB, {len(pr)} samples')

    # 9. A region at 29.97 fps.
    page.evaluate('() => window.sandbox.app.newProject()')
    page.evaluate("() => { const a = window.sandbox.app; a.edit('rate', (p) => ({ ...p, settings: { ...p.settings, rate: { num: 30000, den: 1001 } } })); a.insertGenerator('checkerboard', {}, 0); }")
    page.evaluate(f'() => window.sandbox.app.setTimeSelection([{TPS}, {2 * TPS}])')
    note_n, ntsc = render(page, 'ntsc.mp4', selection=True)
    v, _ = probe(ntsc)
    check('9. a 29.97 fps region renders its 30 frames (1.001 s)', int(v['nb_read_frames']) == 30 and abs(float(v['duration']) - 1.001) < 0.002, json.dumps(v))

    # 10. The event context menu has no pitch commands; = still raises pitch with audio selected.
    page.evaluate(OPEN, sbx)
    page.evaluate("() => window.sandbox.workspace.timeline.fit()")
    aud = next(e for t in original['tracks'] if t['type'] == 'audio' for e in t['events'] if e['pitch'] == 0)
    xy = page.evaluate(EVENT_XY, aud['id'])
    cb = canvas.bounding_box()
    page.mouse.click(cb['x'] + xy['x'], cb['y'] + xy['y'], button='right')
    menu = page.locator('.menu').first.inner_text()
    page.keyboard.press('Escape')
    # (0.2.1 adds the Preserve Pitch switch of rated audio, not a pitch command.)
    check('10. the event context menu has no pitch commands', 'Pitch' not in menu.replace('Preserve Pitch', ''), menu.replace('\n', ' | ')[:200])
    page.evaluate(f"() => window.sandbox.app.select(['{aud['id']}'])")
    canvas.focus()
    page.keyboard.press('Equal')
    check('10. = still raises pitch a semitone with audio selected', page.evaluate(EV, aud['id'])['pitch'] == 100)

    errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    check('no console errors', not errs, '; '.join(errs[:3]))
    b.close()

print(f'{len(failures)} failure(s)')
sys.exit(1 if failures else 0)
