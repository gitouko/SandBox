"""Checks 0.2.2 in the built app (real Chrome), through the interface where the feature has one.

Part T: tracks — the audio and video track context menus (Insert/Remove Envelope, Pan Type,
        Switches, Duplicate Track, Track Group, Track Display Color, Set Default Track
        Properties), F2 rename, the pan slider and field, envelope points added by double-click
        and dragged (one undo step, sample-accurate mix), the mute envelope on video, event opacity
        and gain lines (drag, reset), collapsed groups, save and reopen (format 8; 0.2.3 saves format 9, and its mask rows replace the single 'pan-mask' row).
Part M: Track Motion — the window from the track header, typed position, a 2D Shadow, Parent Motion
        on a compositing parent, the rendered picture moves.
Part P: user presets — Save, rename, overwrite (confirmed), apply from the organizer, delete,
        export and import; Track Motion presets; they survive a reload.
Part C: the compact Color Curves editor (channel select, typed point) and the Infrared preset.
Part R: Re-evaluate Native Compatibility on a dense fixture: preview, Cancel restores, Apply is one
        undo step; the Original Import Report and the Current Compatibility Report differ after
        edits.
Part N: the owner's VEGAS projects (skipped when absent): new mappings (Track Motion, blurs, track
        plug-ins, envelopes) and reports.

Usage: python3 tests/e2e/check_v022.py [--only=T|M|P|C|G|R|N|S]
"""
import json, os, sys
import harness
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1] for a in sys.argv if a.startswith('--only=')), None)
VEG = os.path.join(harness.MEDIA, 'veg')
TPS = 141_120_000
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''))


def close_dialogs(page):
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
    page.keyboard.press('Escape')


def wait(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=60000)
    page.wait_for_timeout(100)


PIXEL = """([fx, fy]) => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height;
  const x = Math.min(w - 1, Math.floor(w * fx)), y = Math.min(h - 1, Math.floor(h * fy)); const i = ((h - 1 - y) * w + x) * 4; return [px[i], px[i + 1], px[i + 2]]; }"""
MEAN = """() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return s / (px.length / 4) / 3; }"""
# Sample values of the mix (left channel) at the given project samples.
MIXAT = """async ([start, n, at]) => { const a = window.sandbox.app; const p = a.project; const sr = p.settings.sampleRate; const tps = 141120000 / sr;
  const { mixInto, neededAudio } = window.sandbox.mixer;
  await Promise.all(neededAudio(p, a.pcm, start * tps, (start + n) * tps).map((r) => a.pcm.load(r.assetId, r.i0, r.i1)));
  const l = new Float32Array(n), r = new Float32Array(n); mixInto(p, a.pcm, start, n, l, r, a.pitchRuns, null);
  let s = 0; for (let i = 0; i < n; i++) s += l[i] * l[i];
  return { rms: Math.sqrt(s / n), at: at.map((i) => l[i]), r: at.map((i) => r[i]) }; }"""
TRACKS = "() => window.sandbox.app.project.tracks"


def menu_labels(page):
    return page.evaluate("() => [...document.querySelectorAll('.menu .menu-item .menu-label')].map((x) => x.textContent)")


def click_menu(page, label):
    ok = page.evaluate("""(l) => { const items = [...document.querySelectorAll('.menu .menu-item')];
      const it = items.find((b) => b.querySelector('.menu-label')?.textContent === l) ?? items.find((b) => b.querySelector('.menu-label')?.textContent.startsWith(l));
      if (!it) return false; it.click(); return true; }""", label)
    if not ok:
        raise RuntimeError(f'no menu item {label!r}: {menu_labels(page)}')
    page.wait_for_timeout(80)


def header(page, track_id):
    return page.locator(f'.track-header[data-track="{track_id}"]')


def track_menu(page, track_id, *path):
    """Right-clicks a track header and follows a menu path (submenus open on click)."""
    hd = header(page, track_id)
    box = None
    for _ in range(20):  # headers are rebuilt on the next frame after an edit
        page.wait_for_timeout(50)
        box = hd.bounding_box()
        if box:
            break
    if box is None:
        raise RuntimeError(f'header {track_id} not visible: ' + str(page.evaluate("() => [...document.querySelectorAll('.track-header')].map((e) => [e.dataset.track, e.getBoundingClientRect().y, getComputedStyle(e).display])")))
    page.mouse.click(box['x'] + box['width'] * 0.6, box['y'] + 6, button='right')
    page.wait_for_selector('.menu', timeout=3000)
    for label in path:
        click_menu(page, label)


def new_with(page, names):
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
    page.evaluate("() => window.sandbox.app.newProject()")
    return page.evaluate(harness.IMPORT_JS, names) if names else []


def track_row(page, track_id):
    """The track's row on the canvas, in page coordinates."""
    r = page.evaluate(f"() => window.sandbox.workspace.timeline.trackRow('{track_id}')")
    c = page.query_selector('.timeline-canvas').bounding_box()
    return {'x': c['x'], 'y': c['y'] + r['y'], 'h': r['h'], 'w': c['width'], 'px': r['pxPerSecond'], 'x0': r['x0']}


def part_t(page):
    (tone, clip) = new_with(page, ['tone.wav', 'clipA.mp4'])
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{tone}', 0, null, null); }}")
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(6)")
    tracks = page.evaluate(TRACKS)
    audio = next(t for t in tracks if t['type'] == 'audio' and t['events'])
    video = next(t for t in tracks if t['type'] == 'video')
    aid, vid = audio['id'], video['id']
    # The audio track menu: the commands are there.
    track_menu(page, aid)
    labels = menu_labels(page)
    want = ['Rename', 'Insert Audio Track', 'Duplicate Track', 'Delete Track', 'Audio Track FX…', 'Pan Type', 'Insert/Remove Envelope', 'Switches', 'Set Default Track Properties…', 'Track Group', 'Track Display Color']
    check('T the audio track menu has the 0.2.2 commands', all(w in labels for w in want), str([w for w in want if w not in labels]))
    page.keyboard.press('Escape')
    # Envelope: Insert Volume from the menu.
    track_menu(page, aid, 'Insert/Remove Envelope', 'Volume')
    envs = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').envelopes")
    check('T Insert/Remove Envelope › Volume inserts a neutral volume envelope', envs and envs[0]['kind'] == 'volume' and len(envs[0]['points']) == 1 and envs[0]['points'][0]['value'] == 1, json.dumps(envs)[:200])
    row = track_row(page, aid)
    # The 0 dB line sits in the middle of the lane (top = +6 dB).
    mid_y = row['y'] + 5 + (row['h'] - 10) / 2
    x1 = row['x'] + row['x0'] + 1.0 * row['px']
    x2 = row['x'] + row['x0'] + 2.0 * row['px']
    page.mouse.dblclick(x1, mid_y)
    page.mouse.dblclick(x2, mid_y)
    pts = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').envelopes[0].points.map((p) => [p.time / 141120000, p.value])")
    check(f'T double-clicks on the line add points on it ({pts})', len(pts) == 3 and all(abs(v - 1) < 1e-9 for _, v in pts) and abs(pts[1][0] - 1) < 0.05 and abs(pts[2][0] - 2) < 0.05)
    # Drag the 2 s point down to the bottom (silence): one undo step.
    t2 = pts[2][0]
    px2 = row['x'] + row['x0'] + t2 * row['px']
    page.mouse.move(px2, mid_y)
    page.mouse.down()
    page.mouse.move(px2, mid_y + 10, steps=3)
    page.mouse.move(px2, row['y'] + row['h'] + 30, steps=5)
    page.mouse.up()
    pts2 = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').envelopes[0].points.map((p) => [p.time / 141120000, p.value])")
    label = page.evaluate("() => window.sandbox.app.history.undoLabel")
    check(f'T dragging the point to the bottom: silence there, its time kept, one undo step "{label}"', len(pts2) == 3 and pts2[2][1] == 0 and abs(pts2[2][0] - t2) < 1e-9 and label == 'Volume envelope point', str(pts2))
    sr = 48000
    w = [page.evaluate(MIXAT, [int(a * sr), int(0.1 * sr), []])['rms'] for a in (0.4, 1.45, 1.9, 2.2)]
    check(f'T the mix follows the envelope: full before 1 s, half at 1.5 s, near silence before 2 s, silent after ({[round(v, 4) for v in w]})', w[0] > 0.01 and abs(w[1] / w[0] - 0.5) < 0.06 and w[2] < w[0] * 0.1 and w[3] < 1e-6)
    page.evaluate("() => window.sandbox.app.undo()")
    pts3 = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').envelopes[0].points.map((p) => p.value)")
    check('T undo restores the point', pts3 == [1, 1, 1], str(pts3))
    # Type a point: double-click it, type −6 dB.
    page.mouse.dblclick(px2, mid_y)
    field = page.wait_for_selector('.dialog input[aria-label="Volume"]', timeout=3000)
    field.fill('-6')
    field.press('Enter')
    page.locator('.dialog button.primary', has_text='OK').click()
    v = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').envelopes[0].points[2].value")
    check(f'T Envelope Point dialog: typed −6 dB → gain {v:.4f}', abs(v - 10 ** (-6 / 20)) < 1e-4)
    # Pan: type 50 L in the header field, then Pan Type from the menu.
    pan_field = header(page, aid).locator('input[aria-label="Pan"]')
    pan_field.fill('50L')
    pan_field.press('Enter')
    pan = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').pan")
    check(f'T the header pan field takes "50L" → {pan}', pan == -0.5)
    track_menu(page, aid, 'Pan Type', 'Constant Power')
    pt = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').panType")
    m2 = page.evaluate(MIXAT, [0, 4800, [100]])
    check(f'T Pan Type › Constant Power is set and the mix changes ({pt}; L {m2["at"][0]:.3f} R {m2["r"][0]:.3f})', pt == 'constant-power' and abs(m2['at'][0]) > abs(m2['r'][0]) > 0)
    # Switches › Invert Phase.
    before = page.evaluate(MIXAT, [0, 4800, [100]])['at'][0]
    track_menu(page, aid, 'Switches', 'Invert Phase')
    after = page.evaluate(MIXAT, [0, 4800, [100]])['at'][0]
    check(f'T Switches › Invert Phase reverses the polarity ({before:.4f} → {after:.4f})', abs(before + after) < 1e-6 and abs(before) > 1e-3)
    # F2: rename the active track.
    page.evaluate(f"() => {{ window.sandbox.app.activeTrack = '{aid}'; document.activeElement?.blur(); }}")
    page.keyboard.press('F2')
    inp = header(page, aid).locator('input').first
    inp.wait_for(timeout=3000)
    inp.fill('Voice')
    inp.press('Enter')
    name = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').name")
    check(f'T F2 renames the active track ("{name}")', name == 'Voice')
    # Duplicate Track.
    n0 = len(page.evaluate(TRACKS))
    track_menu(page, aid, 'Duplicate Track')
    tr = page.evaluate(TRACKS)
    i = next(k for k, t in enumerate(tr) if t['id'] == aid)
    copy = tr[i + 1] if i + 1 < len(tr) else {}
    check('T Duplicate Track: a copy below with its own ids, the same settings and envelopes', len(tr) == n0 + 1 and copy['name'] == 'Voice (copy)' and copy['envelopes'] == tr[i]['envelopes'] and copy['pan'] == -0.5 and copy['events'][0]['id'] != tr[i]['events'][0]['id'], copy['name'])
    page.evaluate(f"() => window.sandbox.app.edit('t', (p) => window.sandbox.edit.setTrack(p, '{copy['id']}', {{ pan: 0.25 }}))")
    still = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').pan")
    check('T …and independent: changing the copy leaves the original', still == -0.5)
    # Track Group: New Group… on the original, Add to it from the copy, collapse from the group bar.
    ungrouped = page.evaluate(MIXAT, [0, 9600, [100, 5000]])
    track_menu(page, aid, 'Track Group', 'New Group…')
    gi = page.wait_for_selector('.dialog input[aria-label="Name"]', timeout=3000)
    gi.fill('Voices')
    gi.press('Enter')
    track_menu(page, copy['id'], 'Track Group', 'Add to "Voices"')
    tr = page.evaluate(TRACKS)
    gid = next(t for t in tr if t['id'] == aid).get('groupId')
    members = [t['id'] for t in tr if t.get('groupId') == gid]
    check('T Track Group: New Group… and Add to group put both tracks in "Voices"', gid and set(members) == {aid, copy['id']}, str(members))
    h0 = track_row(page, aid)['h']
    header(page, aid).locator('.track-group-bar button').click()
    h1 = track_row(page, aid)['h']
    collapsed = page.evaluate("() => window.sandbox.app.project.trackGroups[0].collapsed")
    check(f'T the group bar collapses the group to compact rows ({h0} → {h1} px)', collapsed and h1 < h0)
    grouped = page.evaluate(MIXAT, [0, 9600, [100, 5000]])
    check('T …and grouping (and collapsing) never changes the output', grouped == ungrouped)
    page.screenshot(path='v022_tracks_collapsed.png')
    header(page, aid).locator('.track-group-bar button').click()
    page.wait_for_timeout(200)
    page.screenshot(path='v022_tracks.png')
    # Display color.
    track_menu(page, vid, 'Track Display Color', 'Teal')
    color = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vid}').color")
    border = header(page, vid).evaluate("(e) => getComputedStyle(e).borderLeftColor")
    check(f'T Track Display Color › Teal colors the header ({color}, {border})', color == '#3f9b98' and border == 'rgb(63, 155, 152)')
    # Set Default Track Properties from the audio track (volume −6 dB), then insert an audio track.
    page.evaluate(f"() => window.sandbox.app.edit('v', (p) => window.sandbox.edit.setTrack(p, '{aid}', {{ volume: 0.5 }}))")
    track_menu(page, aid, 'Set Default Track Properties…')
    page.wait_for_selector('.dialog', timeout=3000)
    page.locator('.dialog label', has_text='Volume').locator('input').check()
    page.locator('.dialog label', has_text='Pan Type').locator('input').check()
    page.locator('.dialog button.primary', has_text='OK').click()
    track_menu(page, aid, 'Insert Audio Track')
    tr = page.evaluate(TRACKS)
    new = next(t for t in tr if t['type'] == 'audio' and t['id'] not in (aid, copy['id']) and not t['events'] and t['name'].startswith('Audio'))
    check(f'T Set Default Track Properties: a new audio track starts at the default volume and pan type ({new["volume"]}, {new.get("panType")})', new['volume'] == 0.5 and new.get('panType') == 'constant-power')
    page.evaluate("() => window.sandbox.app.setTrackDefaults(window.sandbox.app.project.tracks.find((t) => t.type === 'audio').id, {})")
    # The audio event's gain line: drag to the middle (−6 dB), the label shows dB, the mix halves.
    aev = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{aid}').events[0]")
    page.evaluate(f"() => window.sandbox.app.edit('reset', (p) => window.sandbox.edit.updateTrackEnvelope(p, '{aid}', 'volume', () => null))")
    page.evaluate(f"() => window.sandbox.app.select([])")
    # Only this track sounds while measuring (the copy is solo-free: mute it for the measure).
    page.evaluate(f"() => window.sandbox.app.edit('m', (p) => window.sandbox.edit.setTrack(p, '{copy['id']}', {{ mute: true }}))")
    g0 = page.evaluate(MIXAT, [int(0.4 * 48000), 4800, []])['rms']
    arow = track_row(page, aid)
    atop = arow['y'] + 2 + 15
    aspan = arow['h'] - 4 - 15
    ax = arow['x'] + arow['x0'] + 1.5 * arow['px']
    page.mouse.move(ax, atop)
    page.wait_for_timeout(80)
    page.mouse.down()
    page.mouse.move(ax, atop + 4, steps=2)
    page.mouse.move(ax, atop + aspan * 0.5, steps=4)
    page.mouse.up()
    gain = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{aev['id']}').gain")
    g1 = page.evaluate(MIXAT, [int(0.4 * 48000), 4800, []])['rms']
    check(f'T the audio event gain line: dragged to the middle gives about −6 dB ({gain:.3f}) and the mix follows ({g0:.4f} → {g1:.4f})', abs(gain - 0.5) < 0.05 and abs(g1 / g0 - gain) < 0.01 and page.evaluate("() => window.sandbox.app.history.undoLabel") == 'Event gain')
    page.evaluate("() => window.sandbox.app.undo()")
    page.evaluate("() => window.sandbox.app.undo()")
    # Video: event opacity line, composite level and mute envelopes.
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{clip}', 0, '{vid}', null); }}")
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(6)")
    ev = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vid}').events[0]")
    vrow = track_row(page, vid)
    top = vrow['y'] + 2 + 15
    ex = vrow['x'] + vrow['x0'] + 1.5 * vrow['px']
    page.mouse.move(ex, top)
    page.wait_for_timeout(100)
    cursor = page.evaluate("() => document.querySelector('.timeline-canvas').style.cursor")
    page.mouse.down()
    span = vrow['h'] - 4 - 15
    page.mouse.move(ex, top + 5, steps=2)
    page.mouse.move(ex, top + span * 0.5, steps=4)
    page.mouse.up()
    op = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev['id']}').opacity")
    check(f'T the event opacity line: hover shows the resize cursor, a drag to the middle gives about 50 % ({op:.3f}), one undo step', cursor == 'ns-resize' and abs(op - 0.5) < 0.04 and page.evaluate("() => window.sandbox.app.history.undoLabel") == 'Event opacity')
    ly = top + (1 - op) * span
    page.mouse.dblclick(ex, ly)
    op2 = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev['id']}').opacity")
    check('T double-clicking the line resets it to 100 %', op2 == 1)
    track_menu(page, vid, 'Insert/Remove Envelope', 'Track Mute')
    page.evaluate(f"""() => window.sandbox.app.edit('mute at 1 s', (p) => window.sandbox.edit.updateTrackEnvelope(p, '{vid}', 'mute', (e) => ({{ ...e, points: [...e.points, {{ time: 141120000, value: 0, interp: 'hold' }}] }})))""")
    page.evaluate("() => window.sandbox.app.seek(Math.round(0.5 * 141120000))")
    wait(page)
    lit = page.evaluate(MEAN)
    page.evaluate("() => window.sandbox.app.seek(Math.round(1.5 * 141120000))")
    wait(page)
    dark = page.evaluate(MEAN)
    check(f'T a video mute envelope hides the track from its point (mean {lit:.1f} → {dark:.1f})', lit > 20 and dark < 1)
    # Save and reopen.
    saved = page.evaluate('() => window.sandbox.app.serialize()')
    doc = json.loads(saved)
    page.evaluate("async (t) => { await window.sandbox.workspace.openText(t, 'v022.sbx'); }", saved)
    back = page.evaluate(TRACKS)
    same = [ (t.get('envelopes'), t.get('pan'), t.get('panType'), t.get('invertPhase'), t.get('color'), t.get('groupId')) for t in back] == [ (t.get('envelopes'), t.get('pan'), t.get('panType'), t.get('invertPhase'), t.get('color'), t.get('groupId')) for t in doc['project']['tracks']]
    check(f'T save and reopen keep envelopes, pan, pan type, polarity, colors and groups (format {doc["version"]})', doc['version'] >= 8 and same and page.evaluate("() => window.sandbox.app.project.trackGroups?.length") == 1)


def fx_of(page, event_id):
    return page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{event_id}').effects")


def user_presets(page):
    return page.evaluate("() => window.sandbox.presets.allUserPresets().map((p) => ({ id: p.id, type: p.type, component: p.component, name: p.name, params: p.params }))")


def notices(page):
    return page.evaluate("() => [...document.querySelectorAll('.notice, .toast, .notification')].map((n) => n.textContent)")


def part_p(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{clip}', 0, null, null); a.insertAsset('{clip}', 9 * 141120000, null, null); }}")
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(20)")
    evs = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events.map((e) => e.id)")
    first, second = evs
    page.evaluate(f"() => window.sandbox.app.select(['{first}'])")
    dialogs = []
    page.on('dialog', lambda d: (dialogs.append(d.message), d.accept()))
    page.locator('.tabs .tab', has_text='Video FX').click()
    org = page.locator('.organizer[data-type="video-fx"]')
    org.locator('.org-search').fill('gaussian')
    org.locator('.org-item', has_text='Gaussian Blur').first.click()
    org.locator('.org-preset', has_text='Medium Blur').dblclick()
    page.wait_for_timeout(300)
    field = page.locator('.floating-window:not([hidden]) .effect-editor input[type="text"][aria-label="Horizontal range"]')
    field.fill('0.123')
    field.press('Enter')
    page.wait_for_timeout(100)
    bar = page.locator('.floating-window:not([hidden]) .effect-editor .preset-bar')
    opts = bar.locator('select').evaluate("(s) => [...s.options].map((o) => o.textContent)")
    check('P the effect editor has a preset bar with the factory presets', 'Medium Blur' in opts and 'Soften' in opts, str(opts[:8]))
    bar.locator('button', has_text='Save Preset…').click()
    name = page.wait_for_selector('.dialog input[aria-label="Name"]', timeout=3000)
    name.fill('My Blur')
    name.press('Enter')
    page.wait_for_timeout(150)
    ups = user_presets(page)
    check('P Save Preset… keeps the values at the cursor as a user preset', len(ups) == 1 and ups[0]['name'] == 'My Blur' and abs(ups[0]['params']['horizontal'] - 0.123) < 1e-9, json.dumps(ups)[:200])
    tile = org.locator('.org-preset.user', has_text='My Blur')
    check('P …it appears at once in the Video FX organizer, marked as a user preset', tile.count() == 1 and tile.locator('.org-user-mark').count() == 1)
    # Overwrite: same name, confirmed.
    field.fill('0.2')
    field.press('Enter')
    bar.locator('button', has_text='Save Preset…').click()
    name = page.wait_for_selector('.dialog input[aria-label="Name"]', timeout=3000)
    name.fill('my blur')
    name.press('Enter')
    page.wait_for_timeout(150)
    ups2 = user_presets(page)
    check('P saving under an existing name asks first, then overwrites it (same identity)', any('Replace the user preset' in d for d in dialogs) and len(ups2) == 1 and ups2[0]['id'] == ups[0]['id'] and abs(ups2[0]['params']['horizontal'] - 0.2) < 1e-9, str(dialogs))
    # Factory names are protected.
    bar.locator('button', has_text='Save Preset…').click()
    name = page.wait_for_selector('.dialog input[aria-label="Name"]', timeout=3000)
    name.fill('Soften')
    name.press('Enter')
    page.wait_for_timeout(150)
    check('P a factory preset name is refused (factory presets are protected)', len(user_presets(page)) == 1 and any('protected' in n for n in notices(page)), str(notices(page))[:200])
    # Rename from the organizer tile.
    tile.click(button='right')
    click_menu(page, 'Rename…')
    name = page.wait_for_selector('.dialog input[aria-label="Name"]', timeout=3000)
    name.fill('Blur Two')
    name.press('Enter')
    page.wait_for_timeout(150)
    check('P Rename… from the organizer', [p['name'] for p in user_presets(page)] == ['Blur Two'])
    # Drag the user tile onto the second event.
    page.keyboard.press('Escape')
    box = page.evaluate(f"() => window.sandbox.workspace.timeline.eventBox('{second}')")
    c = page.query_selector('.timeline-canvas').bounding_box()
    org.locator('.org-preset.user', has_text='Blur Two').drag_to(page.locator('.timeline-canvas'), target_position={'x': (box['x0'] + box['x1']) / 2, 'y': box['y'] + box['h'] * 0.6})
    page.wait_for_timeout(300)
    fx2 = fx_of(page, second)
    check('P dragging the user preset onto an event applies its values (by its id)', len(fx2) == 1 and fx2[0]['kind'] == 'gaussian-blur' and abs(fx2[0]['params']['horizontal'] - 0.2) < 1e-9, json.dumps(fx2)[:200])
    # Persistence across a reload.
    page.wait_for_timeout(300)
    page.reload()
    page.wait_for_function('window.sandbox && window.sandbox.app')
    page.wait_for_timeout(1200)
    check('P user presets survive closing and reopening the site', [p['name'] for p in user_presets(page)] == ['Blur Two'])
    # Export, delete, import.
    page.locator('.tabs .tab', has_text='Video FX').click()
    org = page.locator('.organizer[data-type="video-fx"]')
    with page.expect_download() as dl:
        org.locator('.org-more').click()
        click_menu(page, 'Export User Presets…')
    path = os.path.join(harness.OUT, 'v022 presets.json')
    dl.value.save_as(path)
    data = json.load(open(path))
    check('P Export User Presets… saves a backup file', data.get('kind') == 'user-presets' and len(data['presets']) == 1)
    org.locator('.org-search').fill('gaussian')
    org.locator('.org-item', has_text='Gaussian Blur').first.click()
    org.locator('.org-preset.user', has_text='Blur Two').click(button='right')
    click_menu(page, 'Delete')
    page.wait_for_timeout(150)
    check('P Delete (confirmed) removes it', user_presets(page) == [])
    with page.expect_file_chooser() as fc:
        org.locator('.org-more').click()
        click_menu(page, 'Import User Presets…')
    fc.value.set_files(path)
    page.wait_for_timeout(400)
    check('P Import User Presets… brings it back', [p['name'] for p in user_presets(page)] == ['Blur Two'])
    # Track Motion presets.
    page.evaluate("() => window.sandbox.app.newProject()")
    vt = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').id")
    page.evaluate("() => window.sandbox.workspace.timeline.render()")
    page.wait_for_timeout(200)
    header(page, vt).locator('button[aria-label^="Track Motion"]').first.click()
    win = page.locator('.tool-window:has(.motion-props)').first
    win.wait_for(timeout=3000)
    sel = win.locator('.preset-bar select').first
    sel.select_option(label='Picture-in-picture, top right')
    page.wait_for_timeout(150)
    key = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vt}').motion?.keys[0]")
    check('P Track Motion › Position preset "Picture-in-picture, top right" sets the box', key and abs(key['w'] - 0.35) < 1e-9 and abs(key['x'] - 0.3) < 1e-9, str(key)[:200])
    win.locator('.preset-bar button', has_text='Save Preset…').first.click()
    name = page.wait_for_selector('.dialog input[aria-label="Name"]', timeout=3000)
    name.fill('My Corner')
    name.press('Enter')
    page.wait_for_timeout(150)
    mp = [p for p in user_presets(page) if p['type'] == 'track-motion']
    check('P a Track Motion position preset is saved (an independent box snapshot)', len(mp) == 1 and mp[0]['component'] == 'position' and abs(mp[0]['params']['w'] - 0.35) < 1e-9, json.dumps(mp)[:200])
    page.keyboard.press('Escape')


def part_c(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{clip}', 0, null, null); }}")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    page.evaluate(f"() => window.sandbox.app.select(['{ev}'])")
    page.evaluate("() => window.sandbox.app.seek(Math.round(2 * 141120000))")
    wait(page)
    before = page.evaluate(MEAN)
    page.locator('.tabs .tab', has_text='Video FX').click()
    org = page.locator('.organizer[data-type="video-fx"]')
    org.locator('.org-search').fill('curves')
    org.locator('.org-item', has_text='Color Curves').first.click()
    org.locator('.org-preset', has_text='Default').first.dblclick()
    page.wait_for_timeout(300)
    ed = page.locator('.floating-window:not([hidden]) .effect-editor')
    canvases = ed.locator('.color-curves canvas.curve-canvas').evaluate_all("(cs) => cs.filter((c) => c.offsetParent !== null).length")
    opts = ed.locator('select[aria-label="Color Curves channel"]').evaluate("(s) => [...s.options].map((o) => o.textContent)")
    check(f'C one curve graph with a channel choice ({opts}) instead of four graphs', canvases == 1 and opts == ['RGB', 'Red', 'Green', 'Blue', 'Alpha'] and ed.locator('input[aria-label="Show other channel curves"]').is_checked())
    # Red: add a point by clicking the graph, then type its position.
    green0 = fx_of(page, ev)[0]['params']['green']
    ed.locator('select[aria-label="Color Curves channel"]').select_option('red')
    graph = ed.locator('canvas[aria-label="Red curve"]')
    b = graph.bounding_box()
    graph.click(position={'x': b['width'] * 0.5, 'y': b['height'] * 0.3})
    xin = ed.locator('input[type="text"][aria-label="Red point in"]')
    yout = ed.locator('input[type="text"][aria-label="Red point out"]')
    xin.fill('0.5')
    xin.press('Enter')
    yout.fill('0.8')
    yout.press('Enter')
    page.wait_for_timeout(150)
    fx = fx_of(page, ev)[0]
    red, green = fx['params']['red'], fx['params']['green']
    pts = [red[i:i + 6] for i in range(0, len(red), 6)]
    check(f'C Red: a point added on the graph and typed to (0.5, 0.8); green unchanged', any(abs(p[0] - 0.5) < 1e-9 and abs(p[1] - 0.8) < 1e-9 for p in pts) and green == green0, f'{pts} {green}')
    page.locator('.floating-window:not([hidden])').filter(has=page.locator('.color-curves')).screenshot(path='v022_color_curves.png')
    ed.locator('select[aria-label="Color Curves channel"]').select_option('rgb')
    locked = ed.locator('.color-curves .curve-editor.locked').count()
    check('C RGB is view-only while the channels differ (a hint says why)', locked == 1 and 'different curves' in ed.locator('.color-curves .hint').inner_text())
    # Infrared from the preset bar.
    ed.locator('.preset-bar select').select_option(label='Infrared')
    page.wait_for_timeout(200)
    fx = fx_of(page, ev)[0]
    p = fx['params']
    check('C the Infrared factory preset sets red, green and blue (5, 8 and 6 points)', len(p['red']) == 30 and len(p['green']) == 48 and len(p['blue']) == 36, str([len(p[k]) for k in ('red', 'green', 'blue')]))
    wait(page)
    after = page.evaluate(MEAN)
    check(f'C …and it changes the picture (mean {before:.1f} → {after:.1f})', abs(after - before) > 2)
    page.evaluate("() => window.sandbox.app.undo()")
    fx = fx_of(page, ev)[0]
    check('C applying the preset is one undo step', len(fx['params']['green']) == len(green), str(len(fx['params']['green'])))
    page.keyboard.press('Escape')


IMPORT = """async (n) => { const f = new File([await (await fetch('/test-media/veg/' + encodeURIComponent(n))).blob()], n); await window.sandbox.workspace.importNative(f); }"""
KINDS = """() => { const out = {}; for (const t of window.sandbox.app.project.tracks) { for (const f of [...(t.videoEffects ?? []), ...(t.audioEffects ?? [])]) out[f.kind] = (out[f.kind] ?? 0) + 1;
  for (const e of t.events) for (const f of e.effects ?? []) out[f.kind] = (out[f.kind] ?? 0) + 1; } return out; }"""
CURRENT = "() => { const r = window.sandbox.reports.current(window.sandbox.app.project); return r && { effects: r.effects, items: r.items.map((i) => [i.code, i.status, i.count, i.title]), gone: r.gone.length, original: !!r.original }; }"


def veg_names():
    return sorted(n for n in os.listdir(VEG) if n.lower().endswith('.veg')) if os.path.isdir(VEG) else []


def part_r(page):
    n = 'THE EPICNESS OF FLIPPY VEG FILE.veg'
    if n not in veg_names():
        print('SKIP R: the Flippy fixture is absent')
        return
    page.evaluate(IMPORT, n)
    page.wait_for_selector('.report-dialog', timeout=60000)
    tabs = page.locator('.report-dialog .report-tabs button').all_inner_texts()
    check('R the import opens the Native Compatibility Report with its two views', tabs == ['Original Import', 'Current Compatibility'], str(tabs))
    page.locator('.report-dialog .report-tabs button', has_text='Current Compatibility').click()
    summary = page.locator('.report-dialog .export-info').inner_text()
    check('R Current Compatibility counts carried, recovered, removed and kept effects', 'carried at import' in summary and 'kept without rendering' in summary, summary[:240])
    cur0 = page.evaluate(CURRENT)
    close_dialogs(page)
    # A 0.2.1-style state: Gaussian Blur effects (new in 0.2.2) removed and their records unmarked, as 0.2.1 would have imported them.
    page.evaluate("""() => { const a = window.sandbox.app; a.edit('legacy', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => {
      if (!e.effects || e.type !== 'video') return e; const gone = new Set(e.effects.filter((f) => f.kind === 'gaussian-blur').map((f) => f.id)); if (!gone.size) return e;
      const keep = e.effects.filter((f) => !gone.has(f.id)); const pre = e.effects.slice(0, e.panCropIndex ?? 0).filter((f) => !gone.has(f.id)).length;
      const out = { ...e, effects: keep, native: { ...e.native, records: e.native.records.map((r) => { if (!gone.has(r.mapped)) return r; const { mapped, ...x } = r; return x; }) } };
      if (pre) out.panCropIndex = pre; else delete out.panCropIndex; return out; }) })) })); }""")
    legacy = page.evaluate(KINDS)
    rec = page.evaluate("() => window.sandbox.recover.recoverableCount(window.sandbox.app.project)")
    check(f'R the 0.2.1-style copy has {rec} recoverable Gaussian Blur effects', rec == 5 and 'gaussian-blur' not in legacy, str(rec))
    # File › Re-evaluate Native Compatibility…: preview, Cancel restores.
    page.locator('.menubar button', has_text='File').click()
    click_menu(page, 'Re-evaluate Native Compatibility…')
    page.wait_for_selector('.dialog .recovery-body', timeout=10000)
    previewed = page.evaluate("() => { const out = {}; for (const t of window.sandbox.app.viewProject.tracks) for (const e of t.events) for (const f of e.effects ?? []) out[f.kind] = (out[f.kind] ?? 0) + 1; return out['gaussian-blur'] ?? 0; }")
    committed = page.evaluate(KINDS).get('gaussian-blur', 0)
    check(f'R Live Preview shows the recovered effects before Apply ({previewed} previewed, {committed} committed)', previewed == 5 and committed == 0)
    page.locator('.dialog button', has_text='Cancel').click()
    page.wait_for_timeout(100)
    after_cancel = page.evaluate("() => { let n = 0; for (const t of window.sandbox.app.viewProject.tracks) for (const e of t.events) for (const f of e.effects ?? []) if (f.kind === 'gaussian-blur') n++; return n; }")
    check('R Cancel restores the project (nothing previewed or committed)', after_cancel == 0 and page.evaluate(KINDS).get('gaussian-blur', 0) == 0)
    page.locator('.menubar button', has_text='File').click()
    click_menu(page, 'Re-evaluate Native Compatibility…')
    page.wait_for_selector('.dialog .recovery-body', timeout=10000)
    page.locator('.dialog button', has_text='Apply').click()
    page.wait_for_timeout(200)
    label = page.evaluate("() => window.sandbox.app.history.undoLabel")
    cur = page.evaluate(CURRENT)
    check(f'R Apply recovers them in one undo step ("{label}"); the current report counts them as recovered', label == 'Re-evaluate Native Compatibility' and page.evaluate(KINDS).get('gaussian-blur', 0) == 5 and cur['effects']['recovered'] == 5, json.dumps(cur['effects']))
    orig = page.evaluate("() => window.sandbox.app.project.native.original.findings.length")
    check(f'R the Original Import Report is not rewritten by recovery ({orig} findings kept)', orig > 0 and page.evaluate("() => window.sandbox.app.project.native.original.app").startswith('SandBox'))
    # Remove one carried effect by hand: the current report counts it as removed.
    page.evaluate("""() => { const a = window.sandbox.app; a.edit('rm', (p) => { let done = false; return { ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => {
      if (done || e.type !== 'video' || !e.effects.some((f) => f.kind === 'hsl')) return e; done = true; const i = e.effects.findIndex((f) => f.kind === 'hsl');
      const out = { ...e, effects: e.effects.filter((_, k) => k !== i) }; if ((e.panCropIndex ?? 0) > i) out.panCropIndex = e.panCropIndex - 1; return out; }) })) }; }); }""")
    cur2 = page.evaluate(CURRENT)
    check(f'R a carried effect removed by hand shows as "since removed" ({cur2["effects"]["removed"]})', cur2['effects']['removed'] == cur['effects']['removed'] + 1)
    # Save and reopen: both reports remain.
    saved = page.evaluate('() => window.sandbox.app.serialize()')
    page.evaluate("async (t) => { await window.sandbox.workspace.openText(t, 'flippy.sbx'); }", saved)
    cur3 = page.evaluate(CURRENT)
    check('R after saving and reopening, the current report is the same and the original is still there', cur3 == cur2 and cur3['original'])
    page.locator('.menubar button', has_text='File').click()
    click_menu(page, 'Native Compatibility Report…')
    page.wait_for_selector('.report-dialog', timeout=10000)
    view = page.locator('.report-dialog .report-tabs button.on').inner_text()
    page.locator('.report-dialog .report-tabs button', has_text='Original Import').click()
    orig_text = page.locator('.report-dialog .export-info').inner_text()
    check(f'R File › Native Compatibility Report… opens after reopening (view: {view}) with the kept original', 'Imported by SandBox' in orig_text and 'FNV-1a' in orig_text, orig_text[:200])
    with page.expect_download() as dl:
        page.locator('.report-dialog button', has_text='Export JSON').click()
        page.locator('.dialog button', has_text='Save JSON').click()
    doc = json.loads(open(dl.value.path(), encoding='utf-8').read())
    check('R the JSON export has both reports, the fingerprint and no folders', doc['schema'] == 4 and doc['original']['source'] == 'kept with the project' and doc['native']['fingerprint'] and doc['current']['effects']['recovered'] == 5 and 'Users' not in json.dumps(doc), json.dumps(doc['current']['effects']))
    close_dialogs(page)
    # File › New Project: the report belonged to the imported project, so its menu item is off.
    page.once('dialog', lambda d: d.accept())  # "Unsaved changes will be lost": yes
    page.locator('.menubar button', has_text='File').click()
    click_menu(page, 'New Project')
    page.wait_for_timeout(300)
    page.locator('.menubar button', has_text='File').click()
    off = page.evaluate("""() => [...document.querySelectorAll('.menu .menu-item')].find((b) => b.querySelector('.menu-label')?.textContent.startsWith('Native Compatibility Report'))?.disabled""")
    page.keyboard.press('Escape')
    check('R after File › New Project, Native Compatibility Report… is unavailable (no stale report)', off is True and not page.evaluate('() => !!window.sandbox.app.importReport'), str(off))


def part_n(page):
    names = veg_names()
    if not names:
        print('SKIP N: no native projects in media/veg')
        return
    expect = {
        'scan.veg': lambda k, c: k.get('linear-blur', 0) >= 200 and k.get('track-eq', 0) == 10 and k.get('track-gate', 0) == 10 and k.get('track-compressor', 0) == 10,
        'THE EPICNESS OF FLIPPY VEG FILE.veg': lambda k, c: k.get('gaussian-blur', 0) == 5 and sum(i[2] for i in c['items'] if str(i[0]).startswith('pan-mask')) == 7 and any(i[0] in ('composite-custom', 'composite-custom-mapped') and i[2] == 4 for i in c['items']),  # 0.2.4 composites these four as Difference
        'X Goes Crazy.veg': lambda k, c: k.get('linear-blur', 0) == 3 and k.get('gaussian-blur', 0) == 1,
        'CoolVEGReplace.veg': lambda k, c: True,
    }
    for n in names:
        page.evaluate(IMPORT, n)
        page.wait_for_timeout(200)
        k = page.evaluate(KINDS)
        c = page.evaluate(CURRENT)
        motion = page.evaluate("() => window.sandbox.app.project.tracks.filter((t) => t.motion || t.parentMotion).length")
        env = page.evaluate("() => window.sandbox.app.project.tracks.reduce((n, t) => n + (t.envelopes?.length ?? 0), 0)")
        ok = expect.get(n, lambda *_: True)(k, c)
        check(f'N {n}: imported with the 0.2.2 mappings (motion tracks {motion}, envelopes {env}); the current report has {len(c["items"])} kinds', ok, json.dumps({x: k[x] for x in k if x in ('gaussian-blur', 'linear-blur', 'track-eq', 'track-gate', 'track-compressor')}))
        if n == 'scan.veg':
            check('N scan: Track Motion and its 2D Shadow and the four pan envelopes carried', motion == 1 and env == 4)
        close_dialogs(page)


PICK = """async (n) => { const f = new File([await (await fetch('/test-media/' + n)).blob()], n, { lastModified: 1700000000000 });
  window.showOpenFilePicker = async () => [{ getFile: async () => f, kind: 'file', name: n }]; }"""
ASSETS = "() => Object.values(window.sandbox.app.project.assets).map((a) => ({ id: a.id, key: a.original ?? a.name, name: a.name, original: a.original ?? null, fp: a.fingerprint, fx: (a.effects ?? []).map((f) => f.kind + ':' + f.id) }))"


def part_g(page):
    a_id, b_id, c_id = new_with(page, ['clipA.mp4', 'clipB.webm', 'vfr.mp4'])
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{b_id}', 0, null, null); a.insertAsset('{c_id}', 10 * 141120000, null, null); }}")
    ev0 = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).map((e) => [e.id, e.start, e.length, e.source.assetId])")
    page.locator('.tabs .tab', has_text='Project Media').click()
    page.locator('.view-switch button', has_text='Individual').click()
    # Bind clipB's and vfr's entries to clipA's file (Replace Media… on each entry).
    for name in ('clipB.webm', 'vfr.mp4'):
        page.evaluate(PICK, 'clipA.mp4')
        page.locator('.media-item', has_text=name).first.click(button='right')
        click_menu(page, 'Replace Media…')
        page.wait_for_selector('.dialog', timeout=10000)
        page.locator('.dialog button.primary').click()
        page.wait_for_timeout(500)
    page.locator('.view-switch button', has_text='Grouped').click()
    page.wait_for_timeout(200)
    groups = page.locator('.media-group')
    check('G three entries bound to one file show as one group', groups.count() == 1, str(page.evaluate(ASSETS)))
    groups.first.click(button='right')
    labels = menu_labels(page)
    want = ['Add at Cursor', 'Replace All 3 Entries…', 'Replace One Entry', 'Locate File…', 'Media FX', 'Media Properties', 'Loop Media (all entries)', 'Remove 1 Unused Entry']
    check('G the group menu offers the entry commands (Add, Replace All/One, Locate, Media FX, Properties, Loop, Remove Unused)', all(w in labels for w in want), str(labels))
    click_menu(page, 'Media FX')
    sub = menu_labels(page)
    click_menu(page, next(l for l in sub if l.startswith('clipB.webm')))
    page.wait_for_timeout(300)
    title = page.evaluate("() => [...document.querySelectorAll('.chain-window')].filter((w) => !w.hidden).map((w) => w.querySelector('.window-name').textContent)[0] ?? null")
    check(f'G Media FX › clipB.webm opens that entry\'s Media FX ("{title}")', title == 'Media FX: clipB.webm')
    page.locator('.chain-window:not([hidden]) .chain-add').click()
    click_menu(page, 'Invert')
    page.keyboard.press('Escape')
    st = {x['key']: x for x in page.evaluate(ASSETS)}
    check('G the effect lands on clipB.webm\'s entry only', len(st['clipB.webm']['fx']) == 1 and not st['clipA.mp4']['fx'] and not st['vfr.mp4']['fx'], json.dumps(st))
    page.locator('.media-group').first.click(button='right')
    click_menu(page, 'Media FX')
    copy_label = next(l for l in menu_labels(page) if l.startswith("Copy clipB.webm's Media FX to"))
    # With an entry selected in the panel the copy goes to the selection, else to every other entry.
    targets = {'vfr.mp4'} if 'Selected' in copy_label else {'vfr.mp4', 'clipA.mp4'}
    click_menu(page, copy_label)
    st2 = {x['key']: x for x in page.evaluate(ASSETS)}
    got = {n for n in st2 if n != 'clipB.webm' and st2[n]['fx']}
    check(f'G "{copy_label}": the targets get their own copy (new ids), the rest stay as they were', got == targets and all(st2[n]['fx'][0].split(':')[1] != st2['clipB.webm']['fx'][0].split(':')[1] for n in got), json.dumps({n: st2[n]['fx'] for n in st2}))
    # Replace One Entry: vfr.mp4's entry reads clipB.webm again; the others are untouched.
    page.evaluate(PICK, 'clipB.webm')
    page.locator('.media-group').first.click(button='right')
    click_menu(page, 'Replace One Entry')
    click_menu(page, next(l for l in menu_labels(page) if l.startswith('vfr.mp4')))
    page.wait_for_selector('.dialog', timeout=10000)
    page.locator('.dialog button.primary').click()
    page.wait_for_timeout(600)
    st3 = {x['key']: x for x in page.evaluate(ASSETS)}
    ev1 = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).map((e) => [e.id, e.start, e.length, e.source.assetId])")
    check('G Replace One Entry changes only vfr.mp4\'s entry; every event keeps its entry and timing', st3['vfr.mp4']['fp'] != st3['clipB.webm']['fp'] and st3['clipB.webm']['fp'] == st3['clipA.mp4']['fp'] and ev1 == ev0, json.dumps({n: st3[n]['fp'] for n in st3}))
    page.locator('.media-group').first.click(button='right')
    click_menu(page, 'Remove 1 Unused Entry')
    st4 = {x['key']: x for x in page.evaluate(ASSETS)}
    check('G Remove Unused Entries removes only the unused one (clipA.mp4)', set(st4) == {'clipB.webm', 'vfr.mp4'})
    saved = page.evaluate('() => window.sandbox.app.serialize()')
    page.evaluate("async (t) => { await window.sandbox.workspace.openText(t, 'g.sbx'); }", saved)
    st5 = {x['key']: x for x in page.evaluate(ASSETS)}
    check('G save and reopen: the entries keep their own ids, names, files and Media FX', {n: (st5[n]['id'], st5[n]['fp'], st5[n]['fx']) for n in st5} == {n: (st4[n]['id'], st4[n]['fp'], st4[n]['fx']) for n in st4})


def motion_field(win, label):
    return win.locator('.motion-props:not([hidden]) input[type="text"][aria-label="' + label + '"]').first


def type_field(field, value):
    field.fill(str(value))
    field.press('Enter')


OPFS_SAVE = """async (name) => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""
OPFS_READ = """async (name) => { const root = await navigator.storage.getDirectory(); const f = await (await root.getFileHandle(name)).getFile(); const b = new Uint8Array(await f.arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }"""


def render_mp4(page, name, selection):
    """Render As › MP4 through the dialog; returns the file's local path."""
    import base64
    page.evaluate(OPFS_SAVE, name)
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Control+m')
    try:
        page.wait_for_selector('.dialog select[aria-label=Format]', timeout=10000)
    except Exception:
        page.screenshot(path='v022_render_fail.png')
        raise
    page.select_option('.dialog select[aria-label=Format]', 'mp4')
    if selection:
        page.select_option('.dialog select[aria-label=Range]', 'selection')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=60000)
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=600000)
    path = os.path.join(harness.OUT, name)
    open(path, 'wb').write(base64.b64decode(page.evaluate(OPFS_READ, name)))
    return path


def frame_at(path, seconds, w, h):
    """The frame at `seconds` of a rendered file, decoded by ffmpeg (independent of SandBox), as RGB rows."""
    import subprocess
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{seconds:.3f}', '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout
    return raw, w, h


def rgb(raw, w, h, fx, fy):
    x, y = min(w - 1, int(w * fx)), min(h - 1, int(h * fy))
    i = (y * w + x) * 3
    return list(raw[i:i + 3])


def part_m(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    # A small frame keeps software rendering quick (setup, not the workflow under test).
    page.evaluate("() => window.sandbox.app.edit('size', (p) => ({ ...p, settings: { ...p.settings, width: 640, height: 360 } }))")
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{clip}', 0, null, null); }}")
    page.evaluate("() => window.sandbox.app.edit('len', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, length: 3 * 141120000 })) })) }))")
    vt = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').id")
    # A white background track below (Insert Video Track from the track menu, then a Solid Color generator on it).
    page.evaluate("() => window.sandbox.app.edit('Insert video track', (p) => window.sandbox.edit.addTrack(p, 'video', 1).project)")
    bg = page.evaluate("() => window.sandbox.app.project.tracks.filter((t) => t.type === 'video')[1].id")
    page.evaluate(f"() => window.sandbox.app.insertGenerator('solid-color', {{ color: [1, 1, 1, 1] }}, 0, '{bg}')")
    page.evaluate("() => window.sandbox.app.edit('len', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, length: 3 * 141120000 })) })) }))")
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(6)")
    page.evaluate("() => window.sandbox.app.seek(0)")
    header(page, vt).locator('button[aria-label="Track Motion"]').click()
    win = page.locator('.tool-window:has(.motion-props)').first
    win.wait_for(timeout=5000)
    type_field(motion_field(win, 'Width'), 320)
    type_field(motion_field(win, 'X'), 100)
    key = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vt}').motion.keys")
    check(f'M Track Motion: typed Width 320 px and X 100 px on a 640 px frame ({key[0]["w"]:.4f}, {key[0]["x"]:.5f}; aspect locked: h {key[0]["h"]:.4f})', len(key) == 1 and abs(key[0]['w'] - 0.5) < 1e-9 and abs(key[0]['x'] - 100 / 640) < 1e-9 and abs(key[0]['h'] - 0.5) < 1e-9)
    wait(page)
    corner = page.evaluate(PIXEL, [0.03, 0.05])
    inside = page.evaluate(PIXEL, [0.5 + 100 / 640, 0.5])
    check(f'M the picture moved and shrank: a corner shows the white track below {corner}, the box center the clip {inside}', min(corner) > 245 and min(inside) < 240)
    # Rotation by dragging in the workspace with Alt? Type it instead (every number has a field).
    rot = win.locator('.motion-props:not([hidden]) input[type="text"][aria-label="Rotation angle"]')
    type_field(rot, 30)
    check('M Rotation angle typed (30°)', abs(page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vt}').motion.keys[0].rotation") - 30) < 1e-9)
    type_field(rot, 0)
    # 2D Shadow on: just below the box's bottom-right corner the white darkens.
    win.locator('label', has_text='2D Shadow').locator('input').check()
    wait(page)
    near = page.evaluate(PIXEL, [0.5 + 100 / 640 + 0.25 + 0.01, 0.75 + 0.03])
    check(f'M 2D Shadow on darkens the white beside the box {near}', page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vt}').motion.shadow.on") and max(near) < 235)
    win.locator('label', has_text='2D Glow').locator('input').check()
    check('M 2D Glow on', page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vt}').motion.glow.on"))
    # Animate X: a keyframe at 2 s at −100 px; halfway the box is in the middle.
    page.evaluate("() => window.sandbox.app.seek(2 * 141120000)")
    win.locator('.motion-lane-label[data-lane="position"]').click()
    win.locator('button[title^="Add a keyframe"]').click()
    type_field(motion_field(win, 'X'), -100)
    keys = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vt}').motion.keys.map((k) => [k.time / 141120000, k.x])")
    check(f'M a second Position keyframe at 2 s with X −100 px ({keys})', len(keys) == 2 and keys[1][0] == 2 and abs(keys[1][1] + 100 / 640) < 1e-9)
    # The shadow animates too: a key at 2 s with a larger offset.
    win.locator('.motion-lane-label[data-lane="shadow"]').click()
    win.locator('button[title^="Add a keyframe"]').click()
    type_field(motion_field(win, 'X'), 30)
    win.locator('footer button', has_text='Close').click()
    sk = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vt}').motion.shadow.keys.length")
    check(f'M the 2D Shadow has its own keyframes ({sk})', sk == 2)
    page.keyboard.press('Escape')
    page.evaluate("() => window.sandbox.app.seek(141120000)")
    wait(page)
    mid = page.evaluate(PIXEL, [0.5, 0.5])
    check(f'M at 1 s the box is halfway (centered): the frame center shows the clip {mid}', min(mid) < 240)
    # Compositing parent: the white track becomes a child of the motion track; Parent Motion moves both.
    track_menu(page, bg, 'Make Compositing Child')
    parent = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{bg}').compositeDepth")
    header(page, vt).locator('button[aria-label="Parent Motion"]').click()
    pwin = page.locator('.tool-window:has(.motion-props)').first
    pwin.wait_for(timeout=5000)
    type_field(motion_field(pwin, 'Width'), 320)
    pwin.locator('footer button', has_text='Close').click()
    pm = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{vt}').parentMotion?.keys[0].w")
    page.evaluate("() => window.sandbox.app.seek(0)")
    wait(page)
    pc = page.evaluate(PIXEL, [0.03, 0.05])
    check(f'M Parent Motion on the parent (child depth {parent}) shrinks the whole group: the corner is now black {pc}', parent == 1 and abs((pm or 0) - 0.5) < 1e-9 and max(pc) < 10)
    # Duplicate the configured track; the copy is independent.
    track_menu(page, vt, 'Duplicate Track')
    tr = page.evaluate(TRACKS)
    i = next(k for k, t in enumerate(tr) if t['id'] == vt)
    copy = next(t for t in tr[i + 1:] if t['type'] == 'video' and t['name'].endswith('(copy)'))
    check('M Duplicate Track copies Track Motion, its Shadow and Glow, and Parent Motion', copy.get('motion') == tr[i]['motion'] and copy.get('parentMotion') == tr[i].get('parentMotion'))
    page.evaluate(f"() => window.sandbox.app.edit('x', (p) => window.sandbox.edit.setTrackMotion(p, '{copy['id']}', false, undefined))")
    check('M …and independent: clearing the copy\'s motion leaves the original', page.evaluate(f"() => !!window.sandbox.app.project.tracks.find((t) => t.id === '{vt}').motion"))
    page.evaluate("() => window.sandbox.app.undo()")
    track_menu(page, copy['id'], 'Delete Track')
    # Render a region, then the whole project; inspect the files with ffmpeg.
    page.evaluate("() => window.sandbox.app.setTimeSelection([141120000, 2 * 141120000])")
    region = render_mp4(page, 'v022 region.mp4', True)
    import subprocess
    dur = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', region], capture_output=True, text=True).stdout.strip())
    full = render_mp4(page, 'v022 full.mp4', False)
    dur_full = float(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', full], capture_output=True, text=True).stdout.strip())
    check(f'M Render As › MP4: the selected region lasts 1 s ({dur:.3f}), the full project 3 s ({dur_full:.3f})', abs(dur - 1) < 0.1 and abs(dur_full - 3) < 0.1)
    raw, w, h = frame_at(full, 0.1, 640, 360)
    c_corner = rgb(raw, w, h, 0.03, 0.05)
    page.evaluate("() => window.sandbox.app.seek(Math.round(0.1 * 141120000))")
    wait(page)
    live = page.evaluate(PIXEL, [0.03, 0.05])
    center = rgb(raw, w, h, 0.5 + 0.25 * (100 / 640 * 2) * 0.5, 0.5)
    check(f'M ffmpeg reads the rendered frame at 0.1 s as the editor shows it: black corner {c_corner} (editor {live}), picture inside {center}', max(c_corner) < 20 and max(live) < 20 and max(center) > 20)
    # Save and reopen (after rendering: a reopened text project must relink its media first).
    saved = page.evaluate('() => window.sandbox.app.serialize()')
    before = page.evaluate(TRACKS)
    page.evaluate("async (t) => { await window.sandbox.workspace.openText(t, 'm.sbx'); }", saved)
    after = page.evaluate(TRACKS)
    check('M save and reopen restore Track Motion, Shadow, Glow, Parent Motion and the compositing family', [(t.get('motion'), t.get('parentMotion'), t.get('compositeDepth')) for t in after] == [(t.get('motion'), t.get('parentMotion'), t.get('compositeDepth')) for t in before])


FRAME = """async (t) => {
  const pl = window.sandbox.app.player;
  pl.lastRenderMs = -1;
  const t0 = performance.now();
  window.sandbox.app.seek(t);
  while (pl.lastRenderMs < 0 || pl.stillRunning) {
    if (performance.now() - t0 > 20000) return null;
    await new Promise((r) => setTimeout(r, 5));
  }
  return performance.now() - t0;
}"""


def part_s(page):
    """Paused preview with several events reading one file at different times (0.2.2 fix)."""
    (a_id,) = new_with(page, ['clipA.mp4'])
    S = 141120000
    tracks = page.evaluate("""() => { const s = window.sandbox; const ids = [];
      s.app.edit('tracks', (p) => { let q = p; for (let i = 0; i < 3; i++) { const r = s.edit.addTrack(q, 'video'); q = r.project; ids.push(r.trackId); } return q; });
      return ids; }""")
    for i, tid in enumerate(tracks):
        page.evaluate(f"() => window.sandbox.app.insertAsset('{a_id}', {i * S}, '{tid}', null)")
    # Each lower copy half visible, so the picture depends on all three.
    page.evaluate("""() => window.sandbox.app.edit('opacity', (p) => ({ ...p, tracks: p.tracks.map((t, i) => t.type === 'video' && i > 0 ? { ...t, events: t.events.map((e) => ({ ...e, opacity: 0.5 })) } : t) }))""")
    times = [2.5, 2.25, 3.75, 2.0, 3.1, 2.6, 3.5, 2.05]
    drawn = [page.evaluate(FRAME, int(t * S)) for t in times]
    check('S a paused frame with three events reading clipA.mp4 at three times is drawn at every position (8 seeks)', all(d is not None for d in drawn), str([round(d) if d else None for d in drawn]))
    m1 = page.evaluate(MEAN)
    page.evaluate("() => window.sandbox.app.player.requestRender()")
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=20000)
    page.wait_for_timeout(200)
    m2 = page.evaluate(MEAN)
    check('S the drawn picture is the current one (a redraw changes nothing)', abs(m1 - m2) < 0.01, f'{m1} {m2}')


with sync_playwright() as p:
    srv = harness.serve()
    url = f'http://127.0.0.1:{srv.server_address[1]}/'
    b, page, logs = harness.launch(p, 1600, 1000)
    page.goto(url)
    page.wait_for_function('window.sandbox && window.sandbox.app')
    page.wait_for_timeout(1000)  # stored preferences arrive
    parts = (('T', part_t), ('M', part_m), ('P', part_p), ('C', part_c), ('G', part_g), ('R', part_r), ('N', part_n), ('S', part_s))
    for name, fn in parts:
        if ONLY and ONLY != name:
            continue
        try:
            fn(page)
        except Exception as e:  # a part that cannot finish is a failure, the others still run
            import traceback
            traceback.print_exc(limit=3)
            check(f'{name} finished', False, f'{type(e).__name__}: {str(e)[:300]}')
            close_dialogs(page)
    errors = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    check('no page or console errors', not errors, '; '.join(errors[:3]))
    b.close()
failed = [n for n, ok in results if not ok]
print(f'{len(results) - len(failed)}/{len(results)} passed')
sys.exit(1 if failed else 0)
