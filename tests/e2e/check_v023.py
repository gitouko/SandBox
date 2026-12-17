"""Checks 0.2.3 in the built app (real Chrome), through the interface where the feature has one.

Part A: ordinary masking — the Pan/Crop window's Mask mode on a video event: the pen (anchors, closing
        on the first one), dragging an anchor, pulling out handles, inserting an anchor on a segment,
        a rectangle, a negative path, opacity, feathering, anti-aliasing, typed position and anchor
        fields, a rotation; the rendered picture (cut, then Apply to FX with Invert), save and reopen,
        an MP4 region render read back with ffmpeg.
Part B: animated masks — a second Mask key added from the keyframe view, the path moved there with the
        transform tool, opacity at that key; interpolation in the picture; a split changes no frame;
        copies are independent; rate and reverse keep the animation clock; replaced media keeps the
        mask on the picture; undo, redo, save and reopen.
Part C: Track Display Color — whole events take the track's color (canvas pixels: body, label bar,
        generated media, low zoom), the selection and a moved event; rendering is unchanged.
Part D: THE EPICNESS OF FLIPPY (skipped when absent): its 7 masks applied at import, shown in the Mask
        mode, changing the picture; a split of imported events keeps their carried effects carried.
Part E: a project imported by 0.2.2 (format 8): its masks stay unapplied when opened; Re-evaluate
        previews them, Cancel restores, Apply is one undo step; a disabled and a deleted mask stay as
        the user left them on a second Re-evaluate; save and reopen; the current report.

Usage: python3 tests/e2e/check_v023.py [--only=A|B|C|D|E]
"""
import json, os, subprocess, sys
import harness
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1] for a in sys.argv if a.startswith('--only=')), None)
VEG = os.path.join(harness.MEDIA, 'veg')
S = 141_120_000
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''))


def close_dialogs(page):
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
    page.keyboard.press('Escape')


def click_menu(page, label):
    ok = page.evaluate("""(l) => { const items = [...document.querySelectorAll('.menu .menu-item')];
      const it = items.find((b) => b.querySelector('.menu-label')?.textContent === l) ?? items.find((b) => b.querySelector('.menu-label')?.textContent.startsWith(l));
      if (!it) return false; it.click(); return true; }""", label)
    if not ok:
        raise RuntimeError(f'no menu item {label!r}')
    page.wait_for_timeout(80)


def track_menu(page, track_id, *path):
    hd = page.locator(f'.track-header[data-track="{track_id}"]')
    box = None
    for _ in range(20):
        page.wait_for_timeout(50)
        box = hd.bounding_box()
        if box:
            break
    page.mouse.click(box['x'] + box['width'] * 0.6, box['y'] + 6, button='right')
    page.wait_for_selector('.menu', timeout=3000)
    for label in path:
        click_menu(page, label)


def new_with(page, names):
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
    page.evaluate("() => window.sandbox.app.newProject()")
    return page.evaluate(harness.IMPORT_JS, names) if names else []


def settle(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=60000)
    page.wait_for_timeout(150)


EVENT = "(id) => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === id)"
MASK = "(id) => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === id)?.panCrop?.mask ?? null"
# The preview's pixel at a point of the frame (fractions), RGB.
PIXEL = """([fx, fy]) => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height;
  const x = Math.min(w - 1, Math.floor(w * fx)), y = Math.min(h - 1, Math.floor(h * fy)); const i = ((h - 1 - y) * w + x) * 4; return [px[i], px[i + 1], px[i + 2]]; }"""
# Mean RGB of the whole preview.
FRAME = """() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] * 3 + px[i + 1] * 5 + px[i + 2] * 7; return s / px.length; }"""


def pixel_at(page, t, fx, fy):
    page.evaluate(f"() => window.sandbox.app.seek({int(t)})")
    settle(page)
    return page.evaluate(PIXEL, [fx, fy])


def frame_sig(page, t):
    page.evaluate(f"() => window.sandbox.app.seek({int(t)})")
    settle(page)
    return page.evaluate(FRAME)


def open_mask_mode(page, event_id):
    page.evaluate(f"() => {{ window.sandbox.app.select(['{event_id}']); window.sandbox.workspace.eventWindow.open('{event_id}', 'pancrop'); }}")
    page.wait_for_selector('.event-window .pancrop-canvas', timeout=5000)
    page.locator('.event-window .pancrop-tools button.seg', has_text='Mask').click()
    page.wait_for_timeout(250)


def tool(page, name):
    page.locator(f'.mask-tools button[data-tool="{name}"]').click()
    page.wait_for_timeout(50)


def ws(page, sx, sy):
    """Page coordinates of a source pixel in the Pan/Crop workspace."""
    return page.evaluate("""([sx, sy]) => { const ed = window.sandbox.workspace.eventWindow.editor; const r = ed.canvas.getBoundingClientRect(); const v = ed.toView(ed.camera, sx, sy); return [r.left + v[0], r.top + v[1]]; }""", [sx, sy])


def click_src(page, sx, sy):
    x, y = ws(page, sx, sy)
    page.mouse.click(x, y)
    page.wait_for_timeout(60)


def drag_src(page, a, b, steps=6):
    x0, y0 = ws(page, *a)
    x1, y1 = ws(page, *b)
    page.mouse.move(x0, y0)
    page.mouse.down()
    for i in range(1, steps + 1):
        page.mouse.move(x0 + (x1 - x0) * i / steps, y0 + (y1 - y0) * i / steps)
    page.mouse.up()
    page.wait_for_timeout(80)


def field(page, label):
    return page.locator(f'.mask-props input[type="text"][aria-label="{label}"]').first


def type_field(page, label, value):
    f = field(page, label)
    f.fill(str(value))
    f.press('Enter')
    page.wait_for_timeout(60)


def undo_label(page):
    return page.evaluate("() => window.sandbox.app.history.undoLabel")


OPFS_SAVE = """async (name) => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""
OPFS_READ = """async (name) => { const root = await navigator.storage.getDirectory(); const f = await (await root.getFileHandle(name)).getFile(); const b = new Uint8Array(await f.arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }"""


def render_mp4(page, name):
    import base64
    page.evaluate(OPFS_SAVE, name)
    close_dialogs(page)
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog select[aria-label=Format]', timeout=10000)
    page.select_option('.dialog select[aria-label=Format]', 'mp4')
    page.select_option('.dialog select[aria-label=Range]', 'selection')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=60000)
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=600000)
    path = os.path.join(harness.OUT, name)
    open(path, 'wb').write(base64.b64decode(page.evaluate(OPFS_READ, name)))
    return path


def decoded(path, seconds):
    out = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', path], capture_output=True, check=True).stdout
    st = json.loads(out)['streams'][0]
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{seconds:.3f}', '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout
    return raw, st['width'], st['height']


def rgb(frame, fx, fy):
    raw, w, h = frame
    x, y = min(w - 1, int(w * fx)), min(h - 1, int(h * fy))
    i = (y * w + x) * 3
    return list(raw[i:i + 3])


def near(a, b, tol=12):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


def black(c, tol=10):
    return all(v <= tol for v in c)


def reopen(page, name):
    saved = page.evaluate('() => window.sandbox.app.serialize()')
    page.evaluate("async ([t, n]) => { await window.sandbox.workspace.openText(t, n); }", [saved, name])
    page.wait_for_timeout(300)
    return json.loads(saved)


def part_a(page):
    new_with(page, ['clipA.mp4'])
    page.evaluate("() => { const a = window.sandbox.app; a.insertAsset(Object.keys(a.project.assets)[0], 0, null, null); }")
    vid = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    page.evaluate("() => window.sandbox.app.seek(Math.round(1.5 * 141120000))")
    settle(page)
    # The frame's points (fractions of the 1920×1080 frame) for the source's (1280×720, same aspect) pixels.
    fr = lambda sx, sy: [sx / 1280, sy / 720]
    inside, hole, outside = fr(400, 300), fr(600, 350), fr(1150, 650)
    plain = {k: page.evaluate(PIXEL, v) for k, v in (('in', inside), ('hole', hole), ('out', outside))}
    open_mask_mode(page, vid)
    tool(page, 'pen')
    for pt in [(300, 150), (900, 150), (900, 550), (300, 550)]:
        click_src(page, *pt)
    m = page.evaluate(MASK, vid)
    check('A the pen draws an open path anchor by anchor (an open path masks nothing)', m and len(m['keys'][0]['paths'][0]['anchors']) == 4 and not m['keys'][0]['paths'][0]['closed'])
    check('A …and the open path leaves the picture as it was', near(pixel_at(page, 1.5 * S, *outside), plain['out'], 2))
    click_src(page, 300, 150)
    m = page.evaluate(MASK, vid)
    p0 = m['keys'][0]['paths'][0]
    check(f'A clicking the first anchor closes the path ("{undo_label(page)}")', p0['closed'] and len(p0['anchors']) == 4 and undo_label(page) == 'Close mask path')
    check('A the closed positive path cuts the picture: outside black, inside unchanged', black(pixel_at(page, 1.5 * S, *outside)) and near(page.evaluate(PIXEL, inside), plain['in'], 3), f"{page.evaluate(PIXEL, inside)} vs {plain['in']}")
    tool(page, 'normal')
    drag_src(page, (900, 150), (1000, 120))
    a1 = page.evaluate(MASK, vid)['keys'][0]['paths'][0]['anchors'][1]
    check(f'A Normal edit: dragging an anchor moves it ("{undo_label(page)}")', abs(a1['x'] - 1000) < 3 and abs(a1['y'] - 120) < 3 and undo_label(page) == 'Move mask anchors', f"{a1['x']:.1f}, {a1['y']:.1f}")
    tool(page, 'tangent')
    drag_src(page, (900, 550), (980, 600))
    a2 = page.evaluate(MASK, vid)['keys'][0]['paths'][0]['anchors'][2]
    check('A Split tangent: dragging from an anchor pulls out even handles', a2['kind'] == 'even' and abs(a2['ox'] - 80) < 3 and abs(a2['ix'] + 80) < 3, json.dumps(a2))
    tool(page, 'add')
    click_src(page, 300, 350)
    p0 = page.evaluate(MASK, vid)['keys'][0]['paths'][0]
    ins = p0['anchors'][4] if len(p0['anchors']) == 5 else None
    check('A Add anchor: a click on a straight segment inserts a corner anchor on it (the shape is kept)', ins and abs(ins['x'] - 300) < 1 and abs(ins['y'] - 350) < 3 and ins['kind'] == 'corner', json.dumps(ins))
    tool(page, 'rect')
    drag_src(page, (500, 250), (700, 450))
    m = page.evaluate(MASK, vid)
    check(f'A Rectangle tool: a second path ("{undo_label(page)}")', len(m['keys'][0]['paths']) == 2 and len(m['keys'][0]['paths'][1]['anchors']) == 4)
    page.select_option('.mask-props select[aria-label=Mode]', 'negative')
    m = page.evaluate(MASK, vid)
    check('A the Mode list makes the rectangle negative', m['keys'][0]['paths'][1]['mode'] == 'negative')
    check('A …a hole: black inside the rectangle, the rest of the first path unchanged', black(pixel_at(page, 1.5 * S, *hole)) and near(page.evaluate(PIXEL, inside), plain['in'], 3))
    type_field(page, 'Path opacity', 50)
    half = pixel_at(page, 1.5 * S, *hole)
    check('A typed Opacity 50 %: the hole is half transparent', m and all(abs(h - p / 2) <= 6 for h, p in zip(half, plain['hole'])), f'{half} vs {plain["hole"]}')
    type_field(page, 'Path opacity', 100)
    page.select_option('.mask-props select[aria-label="Feather type"]', 'both')
    type_field(page, 'Feather', 5)
    m = page.evaluate(MASK, vid)
    r = m['keys'][0]['paths'][1]
    check('A Feather type Both and a typed 5 % feather', r['feather'] == 'both' and abs(r['featherAmount'] - 0.05) < 1e-9)
    edge_soft = pixel_at(page, 1.5 * S, *fr(700, 350))
    check('A the feathered edge is between inside and outside', not black(edge_soft, 4) and not near(edge_soft, plain['hole'], 4), str(edge_soft))
    page.locator('.mask-props label.check', has_text='Anti-alias').locator('input').uncheck()
    m = page.evaluate(MASK, vid)
    check('A Anti-alias off', m['keys'][0]['paths'][1]['antialias'] is False)
    page.locator('.mask-props label.check', has_text='Anti-alias').locator('input').check()
    # Typed position and rotation of the selected path, then the first path's anchor typed exactly.
    w0 = m['keys'][0]['paths'][1]['anchors'][1]['x'] - m['keys'][0]['paths'][1]['anchors'][0]['x']
    type_field(page, 'Path width', 300)
    r = page.evaluate(MASK, vid)['keys'][0]['paths'][1]
    check(f'A typed Width scales the path about its center ({w0:.0f} → {r["anchors"][1]["x"] - r["anchors"][0]["x"]:.0f} px)', abs(r['anchors'][1]['x'] - r['anchors'][0]['x'] - 300) < 0.01 and abs((r['anchors'][1]['x'] + r['anchors'][0]['x']) / 2 - 600) < 0.01)
    type_field(page, 'Rotate by', 30)
    r2 = page.evaluate(MASK, vid)['keys'][0]['paths'][1]
    ang = __import__('math').degrees(__import__('math').atan2(r2['anchors'][1]['y'] - r2['anchors'][0]['y'], r2['anchors'][1]['x'] - r2['anchors'][0]['x']))
    check(f'A typed Rotate by 30° turns the path ({ang:.2f}°) and the field returns to 0', abs(ang - 30) < 1e-6 and field(page, 'Rotate by').input_value() == '0')
    page.evaluate("() => window.sandbox.app.undo()")
    page.select_option('.mask-props select[aria-label="Mask paths"]', index=0)
    tool(page, 'normal')
    click_src(page, 300, 550)
    type_field(page, 'Anchor X', 320.25)
    a3 = page.evaluate(MASK, vid)['keys'][0]['paths'][0]['anchors'][3]
    check('A a typed Anchor X places the selected anchor exactly', a3['x'] == 320.25, str(a3['x']))
    # Apply to FX with an Invert after Pan/Crop.
    page.evaluate(f"() => window.sandbox.app.addEffect('invert', '{vid}')")
    page.wait_for_timeout(200)
    cut_out = pixel_at(page, 1.5 * S, *outside)
    page.locator('.event-window .chain-item', has_text='Pan/Crop').click()
    page.wait_for_timeout(150)
    if not page.locator('.mask-props').is_visible():
        page.locator('.event-window .pancrop-tools button.seg', has_text='Mask').click()
    page.locator('.mask-props label.check', has_text='Apply to FX').locator('input').check()
    fx_in = pixel_at(page, 1.5 * S, *inside)
    fx_out = page.evaluate(PIXEL, outside)
    check('A Apply to FX: inside inverted, outside the picture without the effect (not cut)', black(cut_out) and near(fx_in, [255 - v for v in plain['in']], 4) and near(fx_out, plain['out'], 3), f'in {fx_in} vs {plain["in"]}, out {fx_out} vs {plain["out"]}')
    page.screenshot(path='v023_mask_mode.png')
    page.evaluate("() => window.sandbox.app.setTimeSelection([141120000, 2 * 141120000])")
    path = render_mp4(page, 'v023_mask.mp4')
    f = decoded(path, 0.5)
    check('A an MP4 render of 1–2 s read back by ffmpeg: inside inverted, outside as without the effect', near(rgb(f, *inside), fx_in, 14) and near(rgb(f, *outside), fx_out, 14), f'{rgb(f, *inside)} / {fx_in}; {rgb(f, *outside)} / {fx_out}')
    page.evaluate("() => window.sandbox.app.setTimeSelection(null)")
    before = page.evaluate(MASK, vid)
    doc = reopen(page, 'a.sbx')
    after = page.evaluate(MASK, vid)
    check(f'A save (format {doc["version"]}) and reopen: the mask is exactly as it was', doc['version'] >= 9 and after == before)


def part_b(page):
    new_with(page, [])
    page.evaluate("() => window.sandbox.app.insertGenerator('solid-color', { color: [1, 1, 1, 1] }, 0, null)")
    gid = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    open_mask_mode(page, gid)
    W, H = page.evaluate("() => [window.sandbox.app.project.settings.width, window.sandbox.app.project.settings.height]")
    tool(page, 'ellipse')
    drag_src(page, (W * 0.1, H * 0.3), (W * 0.3, H * 0.7))
    m = page.evaluate(MASK, gid)
    check('B an oval mask: one path of four even anchors, one keyframe', len(m['keys']) == 1 and [a['kind'] for a in m['keys'][0]['paths'][0]['anchors']] == ['even'] * 4)
    # The Mask lane: add a key at 2 s from the keyframe view.
    page.evaluate("() => window.sandbox.app.seek(2 * 141120000)")
    settle(page)
    lane = page.locator('.event-window .key-labels .key-row', has_text='Mask').first
    lane.click()
    page.locator('.event-window .key-tools button', has_text='Add').click()
    page.wait_for_timeout(100)
    m = page.evaluate(MASK, gid)
    check(f'B the keyframe view adds a Mask key at the cursor ("{undo_label(page)}")', len(m['keys']) == 2 and m['keys'][1]['time'] == 2 * S, str([k['time'] for k in m['keys']]))
    tool(page, 'transform')
    drag_src(page, (W * 0.2, H * 0.5), (W * 0.7, H * 0.5))
    type_field(page, 'Path opacity', 50)
    m = page.evaluate(MASK, gid)
    cx = lambda k: sum(a['x'] for a in m['keys'][k]['paths'][0]['anchors']) / 4
    check('B at the second key the path is moved and half opaque; the first key is untouched', abs(cx(0) - W * 0.2) < 2 and abs(cx(1) - W * 0.7) < 4 and m['keys'][1]['paths'][0]['opacity'] == 0.5 and m['keys'][0]['paths'][0]['opacity'] == 1)
    mid = pixel_at(page, 1 * S, 0.45, 0.5)
    start = pixel_at(page, 0, 0.45, 0.5)
    check(f'B between the keys the mask is between them (1 s: {mid[0]}, 0 s: {start[0]})', black(start) and mid[0] > 150 and mid[0] < 220, f'{start} {mid}')
    times = [0.3, 0.9, 1.29, 1.31, 1.7, 2.0, 2.4]
    sig0 = [frame_sig(page, t * S) for t in times]
    page.evaluate(f"() => {{ window.sandbox.app.select(['{gid}']); window.sandbox.app.seek(Math.round(1.3 * 141120000)); }}")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('s')
    page.wait_for_timeout(200)
    ids = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events.map((e) => e.id)")
    sig1 = [frame_sig(page, t * S) for t in times]
    right = page.evaluate(MASK, ids[1]) if len(ids) == 2 else None
    check(f'B a split at 1.3 s changes no frame (7 frames compared) and the right half starts with a Mask key', len(ids) == 2 and sig0 == sig1 and right and any(k['time'] == page.evaluate(EVENT, ids[1])['offset'] for k in right['keys']), f'{sig0} {sig1}')
    # Copies are independent.
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.select(['{ids[0]}']); a.copy(); a.seek(6 * 141120000); a.paste(); }}")
    page.wait_for_timeout(150)
    copy = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events.find((e) => e.start === 6 * 141120000)?.id")
    open_mask_mode(page, copy)
    page.evaluate("() => window.sandbox.app.seek(6 * 141120000)")
    settle(page)
    type_field(page, 'Feather', 20)
    orig = page.evaluate(MASK, ids[0])
    cm = page.evaluate(MASK, copy)
    check('B a pasted copy has its own mask: editing it leaves the original', copy and orig['keys'][0]['paths'][0]['featherAmount'] == 0 and any(abs(p['featherAmount'] - 0.2) < 1e-9 for k in cm['keys'] for p in k['paths']))
    # Rate and reverse keep the animation clock (a clip, since generators have no source clock).
    imported = page.evaluate(harness.IMPORT_JS, ['clipA.mp4'])
    page.evaluate("() => { const a = window.sandbox.app; const id = Object.values(a.project.assets).find((x) => x.name === 'clipA.mp4').id; a.insertAsset(id, 10 * 141120000, null, null); }")
    cid = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events.find((e) => e.start === 10 * 141120000).id")
    page.evaluate(f"""(m) => window.sandbox.app.edit('mask', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{cid}' ? {{ ...e, panCrop: {{ ...e.panCrop, mask: {{ ...m, keys: m.keys.map((k) => ({{ ...k, time: k.time - m.keys[0].time }})) }} }} }} : e) }})) }}))""", orig)
    at = lambda: page.evaluate(f"() => {{ const e = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((x) => x.id === '{cid}'); return window.sandbox.mask.evalMask(e.panCrop.mask, e.offset + 141120000)[0].anchors[0].x; }}")
    x0 = at()
    page.evaluate(f"() => window.sandbox.app.edit('Rate', (p) => window.sandbox.edit.setRate(p, ['{cid}'], 2))")
    x1 = at()
    page.evaluate(f"() => window.sandbox.app.edit('Reverse', (p) => window.sandbox.edit.setReverse(p, ['{cid}'], true))")
    x2 = at()
    check('B rate 2 and reverse keep the mask on the animation clock (same shape 1 s into the event)', x0 == x1 == x2, f'{x0} {x1} {x2}')
    # Replaced media: the mask stays on the picture (fitted like the box).
    page.evaluate(harness.IMPORT_JS, ['index.mp4'])
    # 1 s into the clip: the oval's centre (in the clip's 1280×720 pixels, which fill the frame) shows the picture, a far corner is cut.
    mask0 = page.evaluate(MASK, cid)
    cx, cy = page.evaluate(f"() => {{ const e = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((x) => x.id === '{cid}'); const a = window.sandbox.mask.evalMask(e.panCrop.mask, e.offset + 141120000)[0].anchors; return [a.reduce((s, q) => s + q.x, 0) / a.length / 1280, a.reduce((s, q) => s + q.y, 0) / a.length / 720]; }}")
    before = (pixel_at(page, 11 * S, cx, cy), page.evaluate(PIXEL, [0.02, 0.02]))
    page.evaluate("""() => { const a = window.sandbox.app; const old = Object.values(a.project.assets).find((x) => x.name === 'clipA.mp4'); const nu = Object.values(a.project.assets).find((x) => x.name === 'index.mp4');
      a.edit('Replace', (p) => window.sandbox.edit.replaceAsset(p, old.id, { ...nu, id: 'x' }, false)); }""")
    e = page.evaluate(EVENT, cid)
    replaced = (pixel_at(page, 11 * S, cx, cy), page.evaluate(PIXEL, [0.02, 0.02]))
    check(f'B replacing the media by a 320×240 file keeps the mask as made (Pan/Crop reference 1280×720) and on the picture: {replaced[0]} inside, {replaced[1]} outside', e['panCrop']['ref'] == [1280, 720] and e['panCrop']['mask'] == mask0 and not black(before[0]) and black(before[1]) and black(replaced[1]) and replaced[0] != before[0])
    page.evaluate("() => window.sandbox.app.undo()")
    back = (pixel_at(page, 11 * S, cx, cy), page.evaluate(PIXEL, [0.02, 0.02]))
    check('B undo restores the picture exactly', back == before, f'{back} {before}')
    page.evaluate("() => window.sandbox.app.redo()")
    snap = page.evaluate("() => JSON.stringify(window.sandbox.app.project.tracks.flatMap((t) => t.events).map((e) => e.panCrop?.mask ?? null))")
    reopen(page, 'b.sbx')
    check('B save and reopen keep every mask', page.evaluate("() => JSON.stringify(window.sandbox.app.project.tracks.flatMap((t) => t.events).map((e) => e.panCrop?.mask ?? null))") == snap)
    void_ = imported


CANVAS_PX = """([x, y]) => { const c = document.querySelector('.timeline-canvas'); const r = c.getBoundingClientRect(); const d = window.devicePixelRatio || 1;
  const g = c.getContext('2d'); const p = g.getImageData(Math.round((x - r.left) * d), Math.round((y - r.top) * d), 1, 1).data; return [p[0], p[1], p[2]]; }"""


def part_c(page):
    new_with(page, ['clipA.mp4'])
    page.evaluate("() => { const a = window.sandbox.app; a.insertAsset(Object.keys(a.project.assets)[0], 0, null, null); }")
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(20)")
    tracks = page.evaluate("() => window.sandbox.app.project.tracks.map((t) => ({ id: t.id, type: t.type }))")
    vt = next(t['id'] for t in tracks if t['type'] == 'video')
    at = next(t['id'] for t in tracks if t['type'] == 'audio')
    page.evaluate(f"() => window.sandbox.app.insertGenerator('text', {{ text: 'Hi' }}, 9 * 141120000, '{vt}')")
    page.evaluate("() => window.sandbox.app.select([])")
    page.wait_for_timeout(300)
    ev = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).map((e) => ({ id: e.id, type: e.type, gen: e.source.kind === 'generated' }))")
    vid = next(e['id'] for e in ev if e['type'] == 'video' and not e['gen'])
    gen = next(e['id'] for e in ev if e['gen'])
    aud = next(e['id'] for e in ev if e['type'] == 'audio')
    canvas = page.locator('.timeline-canvas').bounding_box()

    def sample(eid):
        b = page.evaluate(f"() => window.sandbox.workspace.timeline.eventBox('{eid}')")
        # Left of the head buttons (fx, PC), below the label's text.
        x = canvas['x'] + b['x1'] - 60
        return {'head': page.evaluate(CANVAS_PX, [x, canvas['y'] + b['y'] + 14]), 'body': page.evaluate(CANVAS_PX, [x, canvas['y'] + b['y'] + b['h'] - 5])}
    frame0 = frame_sig(page, 1 * S)
    v0, a0, g0 = sample(vid), sample(aud), sample(gen)
    track_menu(page, vt, 'Track Display Color', 'Teal')
    track_menu(page, at, 'Track Display Color', 'Orange')
    page.wait_for_timeout(300)
    v1, a1, g1 = sample(vid), sample(aud), sample(gen)
    teal = lambda c: c[1] > c[0] + 25 and c[2] > c[0] + 25
    orange = lambda c: c[0] > c[2] + 40 and c[0] > c[1]
    check('C Teal on the video track: the event\'s whole body and its label bar are teal (not a stripe)', teal(v1['head']) and teal(v1['body']) and v1['body'] != v0['body'], f'{v0} → {v1}')
    check('C Orange on the audio track: body and label bar orange', orange(a1['head']) and orange(a1['body']), f'{a0} → {a1}')
    check('C generated media on the teal track takes the color too (its own shade)', teal(g1['head']) and teal(g1['body']) and g1['body'] != v1['body'], f'{g1} vs {v1}')
    page.evaluate(f"() => window.sandbox.app.select(['{vid}'])")
    page.wait_for_timeout(200)
    sel = sample(vid)
    check('C a selected event keeps the accent label bar over its colored body', sel['head'] != v1['head'] and teal(sel['body']), str(sel))
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(3600)")
    page.wait_for_timeout(300)
    b = page.evaluate(f"() => window.sandbox.workspace.timeline.eventBox('{gen}')")
    tiny = page.evaluate(CANVAS_PX, [canvas['x'] + (b['x0'] + b['x1']) / 2, canvas['y'] + b['y'] + b['h'] / 2])
    check('C at a low zoom the compact event is drawn in the track\'s color', teal(tiny), str(tiny))
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(20)")
    page.evaluate("() => window.sandbox.app.select([])")
    # Move the generated event to a second video track without a color.
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.edit('add', (p) => window.sandbox.edit.addTrack(p, 'video').project); }}")
    v2 = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.type === 'video' && t.id !== '{vt}').id")
    page.evaluate(f"() => window.sandbox.app.edit('move', (p) => window.sandbox.edit.moveEvents(p, ['{gen}'], 0, 1, 'video'))")
    page.wait_for_timeout(300)
    moved_to = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.events.some((e) => e.id === '{gen}')).id")
    g2 = sample(gen)
    check('C an event moved to an uncolored track takes that track\'s (default) colors', moved_to == v2 and g2['body'] == g0['body'], f'{moved_to} {g2} vs {g0}')
    check('C the track color never changes the rendered picture', frame_sig(page, 1 * S) == frame0)
    reopen(page, 'c.sbx')
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(20)")
    page.wait_for_timeout(500)
    again = (sample(vid), sample(aud))
    # Reopened without its media (offline here): the warning body stays red, the label bars keep the track colors.
    check('C after save and reopen the colors are kept; offline events keep the missing-media warning body', teal(again[0]['head']) and orange(again[1]['head']) and again[0]['body'] == [122, 52, 52], str(again))


IMPORT_VEG = """async (n) => { const f = new File([await (await fetch('/test-media/veg/' + encodeURIComponent(n))).blob()], n); await window.sandbox.workspace.importNative(f); }"""
RELINK = """async () => { const a = window.sandbox.app; const bytes = await (await fetch('/test-media/fredcrazy.mp4')).arrayBuffer();
  let ok = 0; for (const asset of Object.values(a.project.assets)) { try { if (await a.relink(asset, new File([bytes], 'fredcrazy.mp4'), null, true)) ok++; } catch {} } return ok; }"""
MASKED = "() => window.sandbox.app.project.tracks.flatMap((t) => t.events).filter((e) => e.type === 'video' && e.panCrop.mask).map((e) => e.id)"
FLIPPY = 'THE EPICNESS OF FLIPPY VEG FILE.veg'
CURRENT = "() => { const r = window.sandbox.reports.current(window.sandbox.app.project); return r && { effects: r.effects, items: r.items.map((i) => [i.code, i.status, i.count]) }; }"


def count(cur, code):
    return sum(i[2] for i in cur['items'] if i[0] == code)


def part_d(page):
    if not os.path.exists(os.path.join(VEG, FLIPPY)):
        print('SKIP D: the Flippy fixture is absent')
        return
    close_dialogs(page)
    page.evaluate(IMPORT_VEG, FLIPPY)
    page.wait_for_selector('.report-dialog', timeout=60000)
    close_dialogs(page)
    counts = page.evaluate("() => [window.sandbox.app.project.tracks.length, window.sandbox.app.project.tracks.reduce((n, t) => n + t.events.length, 0)]")
    masked = page.evaluate(MASKED)
    check(f'D THE EPICNESS OF FLIPPY: {counts[0]} tracks, {counts[1]} events; {len(masked)} masks applied at import', counts == [7, 1455] and len(masked) == 7)
    relinked = page.evaluate(RELINK)
    e = page.evaluate(EVENT, masked[0])
    t = e['start'] + e['length'] // 2
    page.evaluate(f"() => window.sandbox.app.seek({t})")
    settle(page)
    on = page.evaluate(FRAME)
    open_mask_mode(page, masked[0])
    listed = page.locator('.mask-props select[aria-label="Mask paths"] option').all_inner_texts()
    check(f'D the Mask mode lists the imported path ({listed[0] if listed else "none"})', listed and '17 anchors' in listed[0] and 'positive' in listed[0])
    page.locator('.mask-props label.check', has_text='Mask').first.locator('input').uncheck()
    page.wait_for_timeout(100)
    off = frame_sig(page, t)
    check(f'D the imported mask changes the picture (media relinked: {relinked}); switching it off shows the event unmasked', abs(on - off) > 0.5, f'{on:.2f} vs {off:.2f}')
    page.evaluate("() => window.sandbox.app.undo()")
    cur0 = page.evaluate(CURRENT)
    check('D the current report lists 7 applied masks and none kept unapplied', count(cur0, 'pan-mask-mapped') == 7 and count(cur0, 'pan-mask') == 0, json.dumps([i for i in cur0['items'] if i[0].startswith('pan-mask')]))
    # A split across events with carried effects keeps them carried (not "removed").
    page.evaluate("() => window.sandbox.app.select([])")
    page.evaluate("() => window.sandbox.app.seek(Math.round(24.2 * 141120000))")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    n0 = page.evaluate("() => window.sandbox.app.project.tracks.reduce((n, t) => n + t.events.length, 0)")
    page.keyboard.press('s')
    page.wait_for_timeout(300)
    n1 = page.evaluate("() => window.sandbox.app.project.tracks.reduce((n, t) => n + t.events.length, 0)")
    cur1 = page.evaluate(CURRENT)
    check(f'D a split of {n1 - n0} imported events keeps their carried effects carried ({cur0["effects"]["carried"]} → {cur1["effects"]["carried"]}, removed {cur1["effects"]["removed"]})', n1 > n0 and cur1['effects']['removed'] == cur0['effects']['removed'] and cur1['effects']['carried'] > cur0['effects']['carried'])
    page.evaluate("() => window.sandbox.app.undo()")


def part_e(page):
    if not os.path.exists(os.path.join(VEG, FLIPPY)):
        print('SKIP E: the Flippy fixture is absent')
        return
    # Made from what 0.2.5's own importer saved (media/025, see check_v026.py): what 0.2.6 imports holds more than older formats can.
    made = os.path.join(harness.MEDIA, '025', os.path.splitext(FLIPPY)[0] + '.sbx')
    if not os.path.exists(made):
        print('SKIP E: no 0.2.5 project to start from')
        return
    close_dialogs(page)
    # What 0.2.2 saved: format 8, no editable masks, kept masks never mapped, numeric ids.
    old = json.load(open(made))
    old['version'] = 8
    # (Later releases map more: as 0.2.2 saved it, those effects, modes and the master are not there and their records unmapped.)
    OLDV = {'hsl', 'invert', 'vignette', 'color-curves', 'convolution', 'mirror', 'spherize', 'bump-map', 'gaussian-blur', 'linear-blur', 'deform'}
    OLDA = {'gain', 'pan', 'eq', 'distortion', 'express-distortion', 'pitch-shift-fx', 'track-gate', 'track-compressor', 'track-eq'}
    old['project'].pop('master', None)
    def strip(chain, ok, records):
        gone = {f['id'] for f in chain or [] if f['kind'] not in ok}
        for r in records or []:
            if r.get('mapped') in gone:
                r.pop('mapped')
        return [f for f in chain or [] if f['id'] not in gone]
    # (0.2.5 carries the output's Deform too.)
    if old['project'].get('outputEffects') is not None:
        old['project']['outputEffects'] = strip(old['project']['outputEffects'], OLDV, (old['project'].get('native') or {}).get('records'))
        if not old['project']['outputEffects']:
            old['project'].pop('outputEffects')
    for t in old['project']['tracks']:
        recs = (t.get('native') or {}).get('records')
        if t.get('compositeMode') == 'difference' and any(r['kind'] == 'compositor' for r in recs or []):
            t.pop('compositeMode')
            for r in recs:
                r.pop('mapped', None)
        for key, ok in (('audioEffects', OLDA), ('videoEffects', OLDV)):
            if t.get(key) is not None:
                t[key] = strip(t[key], ok, recs)
                if not t[key]:
                    t.pop(key)
        for e in t['events']:
            if 'effects' in e:
                e['effects'] = strip(e['effects'], OLDV if t['type'] == 'video' else OLDA, (e.get('native') or {}).get('records'))
    mask_only = 0
    for t in old['project']['tracks']:
        for e in t['events']:
            if e.get('panCrop'):
                e['panCrop'].pop('mask', None)
            m = (e.get('native') or {}).get('mask')
            if not m:
                continue
            if not mask_only:
                # One mask-only event: its effects and their records gone (recovery must not need them).
                e['native'].pop('records', None)
                e['effects'] = []
                e.pop('panCropIndex', None)
            if not e['native'].get('records'):
                mask_only += 1
            for k in ('mapped', 'mappedNotes', 'base'):
                m.pop(k, None)
            for k in m['keys']:
                k['time'] = int(k['time'])
                for p in k['paths']:
                    p['id'] = int(p['id'])
                    for a in p['anchors']:
                        a['id'] = int(a['id'])
    page.evaluate("async ([t, n]) => { await window.sandbox.workspace.openText(t, n); }", [json.dumps(old), 'flippy022.sbx'])
    page.wait_for_timeout(300)
    check(f'E a format 8 project opens with its 7 kept masks unapplied ({mask_only} of them on an event without effect records)', mask_only == 1 and len(page.evaluate(MASKED)) == 0 and page.evaluate("() => window.sandbox.app.openedVersion") == 8)
    page.locator('.menubar button', has_text='File').click()
    click_menu(page, 'Re-evaluate Native Compatibility…')
    page.wait_for_selector('.dialog .recovery-body', timeout=10000)
    text = page.locator('.dialog .recovery-body').inner_text()
    previewed = page.evaluate("() => window.sandbox.app.viewProject.tracks.flatMap((t) => t.events).filter((e) => e.type === 'video' && e.panCrop.mask).length")
    check(f'E Re-evaluate lists the masks and previews them before Apply ({previewed} previewed, {len(page.evaluate(MASKED))} committed)', '7 kept Pan/Crop masks would be applied' in text and previewed == 7 and len(page.evaluate(MASKED)) == 0, text[:200])
    page.locator('.dialog button', has_text='Cancel').click()
    page.wait_for_timeout(100)
    check('E Cancel leaves the project as it was', page.evaluate("() => window.sandbox.app.viewProject.tracks.flatMap((t) => t.events).filter((e) => e.type === 'video' && e.panCrop.mask).length") == 0)
    page.locator('.menubar button', has_text='File').click()
    click_menu(page, 'Re-evaluate Native Compatibility…')
    page.wait_for_selector('.dialog .recovery-body', timeout=10000)
    page.locator('.dialog button', has_text='Apply').click()
    page.wait_for_timeout(200)
    masked = page.evaluate(MASKED)
    check(f'E Apply applies the 7 masks in one undo step ("{undo_label(page)}")', len(masked) == 7 and undo_label(page) == 'Re-evaluate Native Compatibility')
    page.evaluate("() => window.sandbox.app.undo()")
    undone = len(page.evaluate(MASKED))
    page.evaluate("() => window.sandbox.app.redo()")
    check('E undo removes them all, redo brings them back', undone == 0 and len(page.evaluate(MASKED)) == 7)
    # The user's changes: one mask switched off, one deleted (its path), one edited.
    open_mask_mode(page, masked[0])
    page.locator('.mask-props label.check', has_text='Mask').first.locator('input').uncheck()
    open_mask_mode(page, masked[1])
    page.locator('.mask-props button', has_text='Delete').click()
    open_mask_mode(page, masked[2])
    type_field(page, 'Path opacity', 40)
    edited = page.evaluate(MASK, masked[2])
    page.locator('.menubar button', has_text='File').click()
    click_menu(page, 'Re-evaluate Native Compatibility…')
    page.wait_for_selector('.dialog .recovery-body', timeout=10000)
    text2 = page.locator('.dialog .recovery-body').inner_text()
    close_dialogs(page)
    check('E a second Re-evaluate offers nothing for masks: the switched-off, deleted and edited ones stay as the user left them', 'Pan/Crop mask' not in text2 and page.evaluate(MASK, masked[0])['enabled'] is False and page.evaluate(MASK, masked[2]) == edited, text2[:160])
    reopen(page, 'flippy023.sbx')
    cur = page.evaluate(CURRENT)
    check(f'E after saving and reopening the report says: 5 recovered and applied, 1 switched off, 1 removed', count(cur, 'pan-mask-recovered') == 5 and count(cur, 'pan-mask-off') == 1 and count(cur, 'pan-mask-removed') == 1, json.dumps([i for i in cur['items'] if i[0].startswith('pan-mask')]))


with sync_playwright() as p:
    srv = harness.serve()
    url = f'http://127.0.0.1:{srv.server_address[1]}/'
    b, page, logs = harness.launch(p, 1600, 1000)
    page.goto(url)
    page.wait_for_function('window.sandbox && window.sandbox.app')
    page.wait_for_timeout(1000)
    page.on('dialog', lambda d: d.accept())
    for name, fn in (('C', part_c), ('A', part_a), ('B', part_b), ('D', part_d), ('E', part_e)):
        if ONLY and ONLY != name:
            continue
        try:
            fn(page)
        except Exception as e:
            import traceback
            traceback.print_exc(limit=4)
            check(f'{name} finished', False, f'{type(e).__name__}: {str(e)[:300]}')
            page.screenshot(path=f'v023_fail_{name}.png')
            close_dialogs(page)
    errors = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    check('no page or console errors', not errors, '; '.join(errors[:3]))
    b.close()
failed = [n for n, ok in results if not ok]
print(f'{len(results) - len(failed)}/{len(results)} passed')
sys.exit(1 if failed else 0)
