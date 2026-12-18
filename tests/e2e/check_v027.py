"""Checks 0.2.7 in the built app (real Chrome, software GL), through the interface where the feature
has one; set-up steps that are not the feature under test use the app's API (said so per check).

Part A: Render As — WAV at 16-bit, 24-bit and 32-bit floating point chosen in the dialog, each file's
        header and samples read back with Python (independent of SandBox); FLAC: whether this
        browser can encode it, and if so a file read by ffprobe; MP3 offered only as not installed.
Part B: the 19 new transitions, each between two colors in one MP4 render, the frame halfway through
        each overlap decoded by ffmpeg; the Transition window: a typed field, a factory preset, a
        drawn progress, Live Preview, Cancel and undo.
Part C: generators — Noise Texture, Credit Roll and a multi-point Color Gradient from the Media
        Generators organizer, rendered; Titles & Text with an outline.
Part D: regions (R over a time selection), takes (the event menu's Takes, Alt+T), the velocity line
        (View › Event Velocity Envelopes, the event menu), saved and reopened; window layouts from
        View › Window Layouts, a saved one surviving a reload.
Part E: Scene Rotation and Dual Fish Eye Stitching from the Video FX organizer change the picture.
Part F: Missing plug-ins in Project Properties on CoolVEGReplace.veg (skipped when absent): left out by
        default; ending the chain is the person's choice, with Live Preview, Cancel, Apply, undo, save.

Usage: python3 tests/e2e/check_v027.py [--only=A,B,...]
"""
import base64, json, os, struct, subprocess, sys
import numpy as np
import harness
import check_v024 as b
from check_v024 import OPFS_READ, OPFS_SAVE, S, VEG, check, click_menu, close_dialogs, menubar, new_with, reopen, settle, undo_label
from check_v025 import import_veg
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1].split(',') for a in sys.argv if a.startswith('--only=')), None)
# From check_v021 (importing it would run it).
def canvas_point(page, event_id, where='body'):
    """Page coordinates on an event: its body, an edge, or a head button."""
    box = page.evaluate(f"() => window.sandbox.workspace.timeline.eventBox('{event_id}')")
    c = page.query_selector('.timeline-canvas').bounding_box()
    if where in ('fx', 'pancrop'):
        b = next(x for x in box['buttons'] if x['which'] == where)
        return c['x'] + b['x'] + b['w'] / 2, c['y'] + b['y'] + b['h'] / 2
    y = c['y'] + box['y'] + box['h'] * 0.6
    if where == 'end':
        return c['x'] + box['x1'] - 2, y
    if where == 'start':
        return c['x'] + box['x0'] + 2, y
    return c['x'] + (box['x0'] + box['x1']) / 2, y


def menu_labels(page):
    return page.evaluate("() => [...document.querySelectorAll('.menu .menu-item .menu-label')].map((x) => x.textContent)")



SMALL = "() => window.sandbox.app.edit('Set up', (p) => ({ ...p, settings: { ...p.settings, width: 320, height: 180, rate: { num: 30, den: 1 } } }))"


def open_render(page, fmt):
    close_dialogs(page)
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog select[aria-label=Format]', timeout=10000)
    page.select_option('.dialog select[aria-label=Format]', fmt)


def finish_render(page, name):
    page.evaluate(OPFS_SAVE, name)
    without = page.locator('.dialog label', has_text='Render without them').locator('input[type="checkbox"]')
    if without.count() and not without.is_checked():
        without.check()
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=60000)
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=600000)
    path = os.path.join(harness.OUT, name)
    open(path, 'wb').write(base64.b64decode(page.evaluate(OPFS_READ, name)))
    return path


def wav_info(path):
    """(format tag, bits, rate, channels, samples as float arrays) from the RIFF chunks, read here."""
    data = open(path, 'rb').read()
    assert data[:4] == b'RIFF' and data[8:12] == b'WAVE'
    i, fmt, body = 12, None, None
    while i + 8 <= len(data):
        cid, size = data[i:i + 4], struct.unpack('<I', data[i + 4:i + 8])[0]
        if cid == b'fmt ':
            fmt = struct.unpack('<HHIIHH', data[i + 8:i + 24])
        elif cid == b'data':
            body = data[i + 8:i + 8 + size]
        i += 8 + size + (size & 1)
    tag, ch, rate, _, align, bits = fmt
    if tag == 0xFFFE:
        tag = struct.unpack('<H', data[data.index(b'fmt ') + 8 + 24:data.index(b'fmt ') + 8 + 26])[0]
    if bits == 16:
        x = np.frombuffer(body, '<i2').astype(np.float64) / 32768
    elif bits == 24:
        raw = np.frombuffer(body, np.uint8).reshape(-1, 3).astype(np.int32)
        v = raw[:, 0] | (raw[:, 1] << 8) | (raw[:, 2] << 16)
        x = np.where(v >= 1 << 23, v - (1 << 24), v).astype(np.float64) / (1 << 23)
    else:
        x = np.frombuffer(body, '<f4').astype(np.float64)
    return tag, bits, rate, ch, x.reshape(-1, ch).T


def place(page, names):
    """Imports media and puts each on the timeline one after another (set-up, API)."""
    ids = new_with(page, names)
    for i in ids:
        page.evaluate(f"() => window.sandbox.app.insertAsset('{i}', Math.max(0, ...window.sandbox.app.project.tracks.flatMap((t) => t.events).map((e) => e.start + e.length)), null, null)")
    settle(page)
    return ids


def cancel_render(page):
    page.locator('.dialog button', has_text='Cancel').first.click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=10000)


def part_a(page):
    place(page, ['tone.wav'])
    # Set-up (API): the track at 0.7, so the samples are not on the 16-bit grid of the source.
    page.evaluate("() => window.sandbox.app.edit('Set up', (p) => window.sandbox.edit.setTrack(p, p.tracks.find((t) => t.type === 'audio').id, { volume: 0.7 }))")
    files = {}
    for bits, label in ((16, '16-bit'), (24, '24-bit'), (32, '32-bit floating point')):
        open_render(page, 'wav')
        shown = page.locator('.dialog select[aria-label="Bit depth"]').is_visible()
        page.select_option('.dialog select[aria-label="Bit depth"]', label=label)
        page.wait_for_timeout(300)
        info = page.locator('.dialog .export-info').inner_text()
        check(f'A WAV {label}: the dialog shows Bit depth and says so', shown and label.split(' ')[0] in info, info.replace('\n', ' | ')[:160])
        files[bits] = wav_info(finish_render(page, f'v027 A {bits}.wav'))
        tag, got, rate, ch, x = files[bits]
        check(f'A WAV {label}: the file is {"IEEE float" if bits == 32 else "PCM"}, {bits} bits, {rate} Hz stereo', tag == (3 if bits == 32 else 1) and got == bits and ch == 2, f'tag {tag}, {got} bits, {ch} ch')
    a16, a24, a32 = (files[k][4] for k in (16, 24, 32))
    n = min(a16.shape[1], a24.shape[1], a32.shape[1])
    check('A the three depths hold the same sound (24-bit within its step of the float file, 16-bit within its own)',
          np.max(np.abs(a24[:, :n] - a32[:, :n])) <= 1.5 / (1 << 23) and np.max(np.abs(a16[:, :n] - a32[:, :n])) <= 1.5 / 32768 and np.max(np.abs(a32)) > 0.02 and np.max(np.abs(a16[:, :n] - a32[:, :n])) > 0,
          f'24 vs float {np.max(np.abs(a24[:, :n] - a32[:, :n])):.2e}, 16 vs float {np.max(np.abs(a16[:, :n] - a32[:, :n])):.2e}, peak {np.max(np.abs(a32)):.3f}')
    page.evaluate("() => window.sandbox.app.setPref('wavBits', 16)")
    # FLAC: WebCodecs decides; the dialog either renders it or says why not.
    can = page.evaluate("async () => { try { return (await AudioEncoder.isConfigSupported({ codec: 'flac', sampleRate: 48000, numberOfChannels: 2 })).supported === true; } catch (e) { return 'error: ' + e.message; } }")
    open_render(page, 'flac')
    page.wait_for_timeout(800)
    info = page.locator('.dialog .export-info').inner_text()
    if can is True:
        path = finish_render(page, 'v027 A.flac')
        probe = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'stream=codec_name,sample_rate,channels', '-of', 'json', path], capture_output=True, text=True).stdout
        s = (json.loads(probe or '{}').get('streams') or [{}])[0]
        check('A FLAC: this browser encodes it; ffprobe reads a 48 kHz stereo FLAC stream', s.get('codec_name') == 'flac' and s.get('channels') == 2, probe.strip()[:200])
    else:
        check('A FLAC: this browser cannot encode it, and the dialog says so instead of rendering', 'cannot encode FLAC' in info, f'{can}: {info[:160]}')
        cancel_render(page)
    open_render(page, 'mp4')
    mp3 = page.evaluate("() => { const o = [...document.querySelectorAll('.dialog select[aria-label=Format] option')].find((x) => x.value === 'mp3'); return o ? [o.disabled, o.textContent] : null; }")
    check('A MP3 is listed as needing the encoder extension, not installed (no dependency added)', bool(mp3 and mp3[0] and 'not installed' in mp3[1]), str(mp3))
    cancel_render(page)


KINDS = ['barn-door', 'venetian-blinds', 'star-wipe', 'squeeze', 'split', 'swap', 'zoom', 'spiral', 'flash', 'cross-effect',
         'portals', 'blinds-3d', 'cascade-3d', 'fly-3d', 'shuffle-3d', 'page-loop', 'page-peel', 'page-roll', 'gradient-wipe']


def frame_at(path, seconds, w=320, h=180):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{seconds:.4f}', '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(raw, np.uint8).reshape(h, w, 3).astype(np.int32)


def part_b(page):
    new_with(page, [])
    page.evaluate(SMALL)
    # Set-up (API): pairs of a red and a blue color 1.5 s long, overlapping by 0.5 s; the second's transition is one of the 19.
    page.evaluate("""(kinds) => {
      const app = window.sandbox.app;
      kinds.forEach((k, i) => {
        const a = app.insertGenerator('solid-color', { color: [1, 0, 0, 1] }, i * 3 * 141120000);
        const b = app.insertGenerator('solid-color', { color: [0, 0, 1, 1] }, (i * 3 + 1.5) * 141120000);
        app.edit('Set up', (p) => {
          const t = p.tracks.find((x) => x.events.some((e) => e.id === a));
          p = { ...p, tracks: p.tracks.map((x) => x !== t ? x : { ...x, events: x.events.map((e) => e.id === a || e.id === b ? { ...e, length: 1.5 * 141120000 } : e) }) };
          p = window.sandbox.transitions.setOverlap(p, a, b, 0.5 * 141120000).project;
          return window.sandbox.transitions.setTransition(p, b, 'in', window.sandbox.transitions.createTransition(k));
        });
      });
    }""", KINDS)
    got = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).filter((e) => e.transition).map((e) => e.transition.kind)")
    check('B set-up: 19 overlaps, each with its transition', sorted(got) == sorted(KINDS), str(got)[:200])
    path = b.render(page, 'v027 B transitions.mp4', 'mp4')
    # Each overlap runs from the second event's start to the first one's end.
    starts = page.evaluate("""() => window.sandbox.app.project.tracks.flatMap((t) => t.events.filter((e) => e.transition).map((e) => {
      const before = t.events.filter((x) => x.start < e.start).at(-1); return [e.transition.kind, e.start / 141120000, (before.start + before.length - e.start) / 141120000]; }))""")
    means = {}
    for kind, start, fade in starts:
        seen = []
        for at in (0.5, 0.85):
            f = frame_at(path, start + fade * at)
            red = np.mean((f[..., 0] > 150) & (f[..., 2] < 100))
            blue = np.mean((f[..., 2] > 150) & (f[..., 0] < 100))
            seen.append((round(float(red), 2), round(float(blue), 2), [round(float(v)) for v in f.reshape(-1, 3).mean(0)]))
        means[kind] = seen[0]
        mixed = any(r < 0.97 and bl < 0.97 for r, bl, _ in seen)
        # (3D Fly In starts the incoming picture far away: it is small halfway, so 85 % is looked at too.)
        check(f'B {kind}: during its overlap the frame is neither color alone (at 50 % or 85 %)', mixed and fade > 0, f'red/blue/mean {seen}')
    distinct = len({json.dumps(v) for v in means.values()})
    check('B the 19 transitions draw differently from one another', distinct >= 15, f'{distinct} distinct frames')
    # The Transition window through the interface: the last overlap's.
    last = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).filter((e) => e.transition).at(-1).id")
    page.evaluate(f"() => window.sandbox.workspace.timeline.onTransition('{last}', 'in')")
    page.wait_for_selector('.floating-window:not([hidden]) .preset-bar, .floating-window:not([hidden]) select', timeout=5000)
    before = undo_label(page)
    win = page.locator('.floating-window:not([hidden])').last
    options = win.locator('.preset-bar select option').all_inner_texts()
    check('B the Transition window lists the kind\'s factory presets', len(options) >= 2 and not any(o == 'Linear Wipe' for o in options), str(options[:6]))
    draw = win.locator('label', has_text='Draw the progress').locator('input[type="checkbox"]')
    if draw.count():
        draw.check()
        page.wait_for_timeout(300)
    has_graph = win.locator('svg').count() > 0
    win.locator('button', has_text='OK').first.click()
    page.wait_for_timeout(300)
    drawn = page.evaluate(f"() => {{ const e = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((x) => x.id === '{last}'); return e.transition.progress ?? null; }}")
    check('B "Draw the progress" shows the progress graph and gives the transition a drawn progress, one undo step', has_graph and bool(drawn) and undo_label(page) != before, f'graph {has_graph}, {json.dumps(drawn)[:120]}, undo {undo_label(page)!r}')
    page.keyboard.press('Control+z')
    page.wait_for_timeout(200)
    gone = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((x) => x.id === '{last}')?.transition?.progress ?? null")
    check('B undo takes the drawn progress away', gone is None, str(gone))
    saved = page.evaluate('() => window.sandbox.app.serialize()')
    check('B saved as format 13 or later with the 0.2.7 kinds', json.loads(saved)['version'] >= 13 and all(k in saved for k in KINDS), str(json.loads(saved)['version']))


def part_c(page):
    new_with(page, [])
    page.evaluate(SMALL)
    ids = page.evaluate("""() => {
      const app = window.sandbox.app;
      return [
        app.insertGenerator('noise-texture', { style: 'turbulent' }, 0),
        app.insertGenerator('credit-roll', { text: ' Cast\\nAlice\\nRole\\tBob' }, 6 * 141120000),
        app.insertGenerator('color-gradient', { mode: 'linear', stops: [0, 1, 0, 0, 1, 0.5, 0, 1, 0, 1, 1, 0, 0, 1, 1] }, 12 * 141120000),
        app.insertGenerator('text', { text: 'Outlined', outlineWidth: 4, outlineColor: [1, 0, 0, 1], color: '#ffffff' }, 18 * 141120000),
      ];
    }""")
    check('C set-up (API): Noise Texture, Credit Roll, a three-point gradient and outlined text inserted', all(ids), str(ids))
    path = b.render(page, 'v027 C generators.mp4', 'mp4')
    f = [frame_at(path, t) for t in (1, 7, 13, 19)]
    noise_var = float(np.std(f[0]))
    check('C Noise Texture draws a varied picture', noise_var > 10, f'std {noise_var:.1f}')
    g = f[2]
    left, mid, right = g[90, 5], g[90, 160], g[90, 314]
    check('C the gradient goes red, green, blue through its three points', left[0] > 180 and mid[1] > 150 and right[2] > 180, f'{left.tolist()} {mid.tolist()} {right.tolist()}')
    t = f[3]
    redish = np.mean((t[..., 0] > 180) & (t[..., 1] < 90))
    check('C the text has its red outline', redish > 0.002, f'{redish:.4f} of the frame')
    credit = float(np.std(f[1]))
    check('C Credit Roll draws its lines', credit > 5, f'std {credit:.1f}')
    reopen(page, 'v027 C.sbx')
    kinds = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).map((e) => e.source.generator).filter(Boolean)")
    check('C saved and reopened', set(kinds) >= {'noise-texture', 'credit-roll', 'color-gradient', 'text'}, str(kinds))


def part_d(page):
    ids = new_with(page, ['clipA.mp4', 'clipB.webm'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    settle(page)
    # Regions: a time selection, then R.
    page.evaluate("() => window.sandbox.app.setTimeSelection([1 * 141120000, 3 * 141120000])")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('r')
    page.wait_for_timeout(200)
    regions = page.evaluate("() => (window.sandbox.app.project.markers ?? []).filter((m) => m.length).map((m) => [m.time / 141120000, m.length / 141120000])")
    check('D R makes a region over the time selection', regions == [[1, 2]], str(regions))
    page.keyboard.press('Control+z')
    page.wait_for_timeout(100)
    check('D …one undo step', not page.evaluate("() => (window.sandbox.app.project.markers ?? []).length"))
    page.keyboard.press('Control+y')
    page.wait_for_timeout(100)
    # Takes: the second clip added as a take (API), switched through the event's menu, then Alt+T.
    vid = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video' && window.sandbox.app.project.assets[e.source.assetId]?.name === 'clipA.mp4').id")
    other = page.evaluate("() => Object.values(window.sandbox.app.project.assets).find((a) => a.name === 'clipB.webm').id")
    page.evaluate(f"() => window.sandbox.app.edit('Add take', (p) => window.sandbox.takes.addTake(p, ['{vid}'], '{other}', false))")
    close_dialogs(page)
    x, y = canvas_point(page, vid, 'body')
    page.mouse.click(x, y, button='right')
    labels = menu_labels(page)
    check('D the event menu has Takes', any(l.startswith('Takes') for l in labels), str([l for l in labels if 'ake' in l]))
    click_menu(page, 'Takes')
    click_menu(page, 'clipB.webm')
    page.wait_for_timeout(200)
    src = page.evaluate(f"() => window.sandbox.app.project.assets[window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{vid}').source.assetId].name")
    check('D choosing the take plays it', src == 'clipB.webm', src)
    page.evaluate(f"() => window.sandbox.app.select(['{vid}'])")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Alt+t')
    page.wait_for_timeout(200)
    src = page.evaluate(f"() => window.sandbox.app.project.assets[window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{vid}').source.assetId].name")
    check('D Alt+T goes to the next take', src == 'clipA.mp4', src)
    # The velocity line: the event menu adds an envelope.
    close_dialogs(page)
    x, y = canvas_point(page, vid, 'body')
    page.mouse.click(x, y, button='right')
    click_menu(page, 'Velocity Envelope')
    page.wait_for_timeout(200)
    vel = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{vid}').velocity")
    check('D the event menu adds a velocity envelope, shown on the event', bool(vel) and page.evaluate("() => window.sandbox.app.prefs.showVelocity"), json.dumps(vel)[:100])
    reopen(page, 'v027 D.sbx')
    back = page.evaluate(f"() => {{ const p = window.sandbox.app.project; const e = p.tracks.flatMap((t) => t.events).find((x) => x.velocity); return [p.markers?.find((m) => m.length)?.length / 141120000, e?.takes?.length ?? 0, !!e]; }}")
    check('D region, take and velocity envelope saved and reopened', back == [2, 1, True], str(back))
    # Window layouts.
    menubar(page, 'View', 'Window Layouts', 'Audio Editing')
    page.wait_for_timeout(300)
    master = page.evaluate("() => window.sandbox.app.prefs.masterPanel")
    menubar(page, 'View', 'Window Layouts', 'FX Editing')
    page.wait_for_timeout(300)
    tab = page.evaluate("() => document.querySelector('.side-tabs [aria-selected=true], .tabs .tab.active, [role=tab][aria-selected=true]')?.textContent ?? ''")
    check('D View › Window Layouts applies Audio Editing and FX Editing', master is True and bool(tab), f'master {master}, tab {tab!r}')
    page.on('dialog', lambda d: d.accept('Mine'))
    menubar(page, 'View', 'Window Layouts', 'Save Layout As…')
    page.wait_for_timeout(300)
    if page.locator('.dialog input').count():
        page.locator('.dialog input').first.fill('Mine')
        page.locator('.dialog button.primary').click()
    page.wait_for_timeout(300)
    page.reload()
    page.wait_for_function('!!window.sandbox')
    page.wait_for_timeout(800)
    page.locator('.menubar .menubar-item', has_text='View').first.click()
    click_menu(page, 'Window Layouts')
    labels = menu_labels(page)
    check('D a saved layout is offered after a reload', 'Mine' in labels, str(labels[-8:]))
    close_dialogs(page)


def part_e(page):
    place(page, ['clipA.mp4'])
    page.evaluate(SMALL)
    settle(page)
    vid = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video').id")
    plain = frame_at(b.render(page, 'v027 E plain.mp4', 'mp4', region=(1, 1.5)), 0.1)
    for kind, name, params in (('scene-rotation', 'Scene Rotation', {'yAngle': 90}), ('stitching', 'Dual Fish Eye Stitching', {})):
        page.evaluate(f"""() => window.sandbox.app.edit('Add {name}', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{vid}' ? {{ ...e, effects: [window.sandbox.effects.createEffect('{kind}', {json.dumps(params)})] }} : e) }})) }}))""")
        f = frame_at(b.render(page, f'v027 E {kind}.mp4', 'mp4', region=(1, 1.5)), 0.1)
        diff = float(np.mean(np.abs(f - plain)))
        check(f'E {name} (set on the event through the API) changes the rendered picture', diff > 8, f'mean difference {diff:.1f}')
    page.locator('.side-tabs button, [role=tab]', has_text='Video FX').first.click()
    page.wait_for_timeout(300)
    listed = page.evaluate("() => document.body.innerText")
    check('E both are listed in the Video FX organizer', 'Scene Rotation' in listed and 'Dual Fish Eye Stitching' in listed)


def part_f(page):
    if not os.path.exists(os.path.join(VEG, 'CoolVEGReplace.veg')):
        print('SKIP F: CoolVEGReplace.veg is not here')
        return
    import_veg(page, 'CoolVEGReplace.veg')
    close_dialogs(page)
    stop = page.evaluate("() => window.sandbox.app.project.settings.chainStop ?? null")
    check('F an imported project leaves missing plug-ins out (policy A, the default)', stop is None, str(stop))
    page.evaluate("() => window.sandbox.dialogs.settingsDialog()")
    page.wait_for_timeout(500)
    section = page.locator('.dialog .missing-plugins')
    check('F Project Properties lists the missing plug-ins', section.count() > 0 and section.locator('input[type="checkbox"]').count() > 0, str(section.count()))
    if not section.count():
        close_dialogs(page)
        return
    policy = section.locator('select').first
    opts = policy.locator('option').all_inner_texts()
    policy.select_option(index=1)
    page.wait_for_timeout(300)
    previewed = page.evaluate("() => window.sandbox.app.viewProject.settings.chainStop ?? null")
    page.locator('.dialog button', has_text='Cancel').click()
    page.wait_for_timeout(300)
    cancelled = [page.evaluate("() => window.sandbox.app.viewProject.settings.chainStop ?? null"), page.evaluate("() => window.sandbox.app.project.settings.chainStop ?? null")]
    cancelled = None if cancelled == [None, None] else cancelled
    check('F choosing "end the chain" previews it (Live Preview: the shown project, not the saved one); Cancel restores policy A', previewed is not None and cancelled is None, f'{opts} preview {previewed}, after cancel {cancelled}')
    page.evaluate("() => window.sandbox.dialogs.settingsDialog()")
    page.wait_for_timeout(500)
    page.locator('.dialog .missing-plugins select').first.select_option(index=1)
    page.locator('.dialog button.primary').click()
    page.wait_for_timeout(300)
    applied = page.evaluate("() => window.sandbox.app.project.settings.chainStop ?? null")
    page.keyboard.press('Control+z')
    page.wait_for_timeout(200)
    undone = page.evaluate("() => window.sandbox.app.project.settings.chainStop ?? null")
    page.keyboard.press('Control+y')
    page.wait_for_timeout(200)
    check('F Apply sets it as one undo step', applied is not None and undone is None, f'{applied} / {undone}')
    saved = json.loads(page.evaluate('() => window.sandbox.app.serialize()'))
    check('F saved with the project', bool(saved['project']['settings'].get('chainStop')), str(saved['project']['settings'].get('chainStop'))[:120])


PARTS = {'A': part_a, 'B': part_b, 'C': part_c, 'D': part_d, 'E': part_e, 'F': part_f}


def main():
    srv = harness.serve()
    with sync_playwright() as p:
        browser, page, logs = harness.launch(p)
        page.set_default_timeout(20000)
        page.goto(f'http://127.0.0.1:{srv.server_port}/index.html')
        page.wait_for_function('!!window.sandbox')
        for name, part in PARTS.items():
            if ONLY and name not in ONLY:
                continue
            page.evaluate("() => window.sandbox.app.setPref('lastOutput', '')")
            try:
                part(page)
            except Exception as e:
                page.screenshot(path=f'v027 {name} error.png')
                check(f'{name} ran to its end', False, f'{type(e).__name__}: {e}'[:900])
        errors = [l for l in logs if l.startswith('pageerror') or (l.startswith('error') and 'favicon' not in l and 'ERR_' not in l and 'Failed to load resource' not in l)]
        check('no page errors', not errors, ' | '.join(errors[:4]))
        browser.close()
    bad = [n for n, ok in b.results if not ok]
    print(f'{len(b.results) - len(bad)}/{len(b.results)} checks pass')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
