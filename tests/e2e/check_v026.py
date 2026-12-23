"""Checks 0.2.6 in the built app (real Chrome, software GL), through the interface where the feature
has one; set-up steps that are not the feature under test use the app's API (said so per check).

Part A: Render As with a picture of its own: the output's size, rate and shape in the actual file,
        read by ffprobe and ffmpeg; which project frame each file frame shows (from a clip whose
        frames carry their number); a region; a typed rate; borders or stretched; kept setups.
Part B: New MAD VEG 3 Remake with the owner's clip (skipped when absent): rendered at 1920×1080,
        30000/1001 through the dialog and compared with the owner's VEGAS Pro 18 render of it,
        picture and sound.
Part C: Color Curves: several keyframes, channels and interpolation through the window, saved,
        reopened and rendered; the native keyed curves of CoolVEGReplace.
Part D: the 30 new and the revised Video FX from the organizer: each applied, its window's fields,
        typed values, presets, a user preset, undo, saved and reopened, a render read back.
Part E: the 31 new Audio FX from the organizer: each heard in a WAV render; the windows with groups
        and the response graph; event, track and master scopes; Pitch Shift's older version upgraded
        on request.
Part F: Re-evaluate on a project saved by 0.2.5 (made by 0.2.5's importer, when SANDBOX_025 names a
        folder of them): opened as it was, proposed, cancelled, applied, undone, redone, repeated;
        with the original .veg chosen; with an event edited by hand.
Part G: Replace Media on events with Pan/Crop, with and without Maintain Aspect, and retimed events
        that read past a shorter replacement's end.

Usage: python3 tests/e2e/check_v026.py [--only=A,B,...]
"""
import base64, json, os, re, subprocess, sys
import harness
import check_v024 as b
from check_v024 import OPFS_READ, OPFS_SAVE, S, VEG, check, click_menu, close_dialogs, menubar, new_with, read_wav, render, reopen, rms, settle, undo_label
from check_v025 import CAPTURE, import_veg
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1].split(',') for a in sys.argv if a.startswith('--only=')), None)
TIMEOUT = 3_600_000
SMALL = "() => window.sandbox.app.edit('Set up', (p) => ({ ...p, settings: { ...p.settings, width: 320, height: 240, rate: { num: 30, den: 1 } } }))"


def open_render(page, fmt='mp4', region=None):
    close_dialogs(page)
    page.evaluate(f"() => window.sandbox.app.setTimeSelection({json.dumps([round(region[0] * S), round(region[1] * S)]) if region else 'null'})")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog select[aria-label=Format]', timeout=10000)
    page.select_option('.dialog select[aria-label=Format]', fmt)
    if region:
        page.select_option('.dialog select[aria-label=Range]', 'selection')
    without = page.locator('.dialog label', has_text='Render without them').locator('input[type="checkbox"]')
    if without.count() and not without.is_checked():
        without.check()


def set_output(page, setup=None, width=None, height=None, rate=None, fit=None):
    """The dialog's Output fields, as typed and chosen by hand."""
    if setup is not None:
        page.select_option('.dialog select[aria-label=Output]', label=setup)
    for name, v in (('Output width', width), ('Output height', height)):
        if v is not None:
            f = page.locator(f'.dialog input[type="text"][aria-label="{name}"]')
            f.fill(str(v)); f.press('Enter')
    if rate is not None:
        page.select_option('.dialog select[aria-label="Output frame rate"]', label='Custom…')
        f = page.locator('.dialog input[aria-label="Custom output frame rate"]')
        f.fill(rate); f.press('Tab')
    if fit is not None:
        page.select_option('.dialog select[aria-label=Fit]', fit)


def finish_render(page, name):
    page.evaluate(OPFS_SAVE, name)
    page.wait_for_timeout(300)
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=60000)
    said = page.locator('.dialog .export-info').inner_text()
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=TIMEOUT)
    path = os.path.join(harness.OUT, name)
    open(path, 'wb').write(base64.b64decode(page.evaluate(OPFS_READ, name)))
    page.evaluate("() => window.sandbox.app.setTimeSelection(null)")
    return path, said


def probe(path):
    out = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-count_frames', '-show_streams', '-of', 'json', path], capture_output=True, text=True).stdout)
    v = next((s for s in out['streams'] if s['codec_type'] == 'video'), {})
    a = next((s for s in out['streams'] if s['codec_type'] == 'audio'), {})
    return {'size': (v.get('width'), v.get('height')), 'rate': v.get('r_frame_rate'), 'avg': v.get('avg_frame_rate'), 'frames': int(v.get('nb_read_frames', 0)),
            'duration': float(v.get('duration', 0)), 'audio': a.get('sample_rate')}


def gray_frames(path, w, h):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'rawvideo', '-pix_fmt', 'gray', '-fps_mode', 'passthrough', '-'], capture_output=True).stdout
    return [raw[i:i + w * h] for i in range(0, len(raw), w * h)]


def numbers(path, w, h, box):
    """The frame number index.mp4 wrote into each frame: 8 blocks across the picture's box, least bit at the left."""
    x, y, bw, bh = box
    row = round(y + bh / 2)
    return [sum((f[row * w + round(x + bw * (i + 0.5) / 8)] > 127) << i for i in range(8)) for f in gray_frames(path, w, h)]


def part_a(page):
    (clip,) = new_with(page, ['index.mp4'])
    page.evaluate(SMALL)
    page.evaluate(f"() => window.sandbox.app.insertAsset('{clip}', 0, null, null)")
    open_render(page)
    own, said = finish_render(page, 'v026 A own.mp4')
    got = probe(own)
    check('A the project\'s own picture as before', got['size'] == (320, 240) and got['rate'] == '30/1' and got['frames'] == 120 and numbers(own, 320, 240, (0, 0, 320, 240)) == list(range(120)), f'{got}')
    # Another size of the same shape and a lower rate, typed.
    open_render(page)
    set_output(page, 'Custom…', 640, 480, '24')
    path, said = finish_render(page, 'v026 A 24.mp4')
    got = probe(path)
    want = [n * 30 // 24 for n in range(96)]
    check('A 640×480 at 24 fps: the size, rate and number of frames in the file', got['size'] == (640, 480) and got['rate'] == '24/1' and got['frames'] == 96, f'{got}')
    check('A each frame shows the project at its own time, n/24 s', numbers(path, 640, 480, (0, 0, 640, 480)) == want, str(numbers(path, 640, 480, (0, 0, 640, 480))[:12]))
    check('A the dialog said so', '640×480, 24 fps' in said and '96 frames' in said, said[:160])
    # NTSC, a region, and borders: 4:3 in 16:9.
    open_render(page, region=(1.0, 2.5))
    set_output(page, 'Custom…', 1280, 720)
    page.select_option('.dialog select[aria-label="Output frame rate"]', label='59.940 fps (NTSC)')
    path, said = finish_render(page, 'v026 A ntsc.mp4')
    got = probe(path)
    frames = -(-(15 * 60000) // (10 * 1001))
    want = [30 + (n * 1001 * 30) // 60000 for n in range(frames)]
    box = (160, 0, 960, 720)
    check('A a region at 60000/1001 in 1280×720', got['size'] == (1280, 720) and got['rate'] == '60000/1001' and got['frames'] == frames, f'{got} want {frames}')
    check('A its frames start at the region\'s first frame', numbers(path, 1280, 720, box) == want, f'{numbers(path, 1280, 720, box)[:8]} {want[:8]}')
    white = gray_frames(path, 1280, 720)[-1]
    # Frame 74 is 01001010b: its first block is black, its second white.
    row = [white[360 * 1280 + x] for x in (2, 100, 157, 1123, 1200, 1277)]
    check('A the borders are black and the picture keeps its shape', max(row) < 6 and 'black borders' in said, f'{row} {said[-200:]}')
    open_render(page, region=(1.0, 1.2))
    set_output(page, 'Custom…', 1280, 720, '12.5', 'stretch')
    path, said = finish_render(page, 'v026 A stretch.mp4')
    got = probe(path)
    check('A stretched, at a typed 12.5 fps', got['size'] == (1280, 720) and got['rate'] == '25/2' and got['frames'] == 3 and numbers(path, 1280, 720, (0, 0, 1280, 720)) == [30, 32, 34], f"{got} {numbers(path, 1280, 720, (0, 0, 1280, 720))}")
    # A refused rate leaves the output as it was.
    open_render(page)
    set_output(page, 'Custom…', rate='1000')
    bad = page.locator('.dialog input[aria-label="Custom output frame rate"]').get_attribute('aria-invalid')
    check('A a rate outside 1…240 is refused', bad == 'true')
    set_output(page, 'Custom…', 854, 480, '30000/1001')
    f = page.locator('.dialog input[type="text"][aria-label="Video bit rate"]')
    f.fill('3'); f.press('Enter')
    page.locator('.dialog button', has_text='Save Setup…').click()
    name = page.locator('.dialog input[aria-label="Name"]')
    name.fill('Small upload'); name.press('Enter')
    page.wait_for_timeout(200)
    close_dialogs(page)
    page.reload()
    page.wait_for_function('!!window.sandbox')
    page.wait_for_timeout(500)
    (clip,) = new_with(page, ['index.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{clip}', 0, null, null)")
    open_render(page)
    page.wait_for_timeout(300)
    chosen = page.evaluate("() => { const d = document.querySelector('.dialog'); return [d.querySelector('select[aria-label=Output]').value, d.querySelector('input[aria-label=\"Output width\"]').value, d.querySelector('input[aria-label=\"Video bit rate\"]').value]; }")
    check('A a kept setup comes back after a reload, and is chosen again', chosen[0] == 'Small upload' and chosen[1].startswith('854') and chosen[2].startswith('3'), str(chosen))
    path, said = finish_render(page, 'v026 A setup.mp4')
    got = probe(path)
    check('A and renders', got['size'] == (854, 480) and got['rate'] == '30000/1001', f'{got}')
    open_render(page)
    page.locator('.dialog button', has_text='Delete Setup').click()
    page.wait_for_timeout(100)
    left = page.evaluate("() => window.sandbox.app.prefs.outputs.length")
    set_output(page, page.evaluate("() => document.querySelector('.dialog select[aria-label=Output]').options[0].textContent"))
    check('A deleted again; the project\'s own picture chosen', left == 0 and page.evaluate("() => window.sandbox.app.prefs.lastOutput") == '')
    # Audio alone has no picture to choose.
    page.select_option('.dialog select[aria-label=Format]', 'wav')
    page.wait_for_timeout(200)
    check('A WAV hides the picture', not page.locator('.dialog select[aria-label=Output]').is_visible())
    page.locator('.dialog button', has_text='Cancel').click()


def psnr_frames(a, b, width):
    """Luma PSNR of every pair of frames of two videos with equal rates, at a common width."""
    log = os.path.join(harness.OUT, 'v026 psnr.log')
    subprocess.run(['ffmpeg', '-v', 'error', '-i', a, '-i', b, '-lavfi', f"[0:v]scale={width}:-2:flags=area,setpts=N[a];[1:v]scale={width}:-2:flags=area,setpts=N[b];[a][b]psnr=stats_file='{log}'", '-f', 'null', '-'], check=True, cwd=harness.OUT)
    return [99.0 if m == 'inf' else float(m) for m in re.findall(r'psnr_y:([\d.]+|inf)', open(log).read())]


def mono(path, rate=12000):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-ac', '1', '-ar', str(rate), '-f', 'f32le', '-'], capture_output=True).stdout
    import numpy as np
    return np.frombuffer(raw, np.float32)


def best_lag(x, y, reach):
    """(shift of y against x in samples, correlation there), by FFT."""
    import numpy as np
    n = min(len(x), len(y))
    x, y = x[:n] - x[:n].mean(), y[:n] - y[:n].mean()
    m = 1 << (2 * n - 1).bit_length()
    c = np.fft.irfft(np.conj(np.fft.rfft(x, m)) * np.fft.rfft(y, m), m)
    c = np.concatenate([c[-reach:], c[:reach + 1]]) / (np.linalg.norm(x) * np.linalg.norm(y) + 1e-12)
    k = int(np.argmax(c))
    return k - reach, float(c[k])


def part_b(page):
    clip, target = os.path.join(harness.MEDIA, 'fredcrazy.mp4'), os.path.join(harness.MEDIA, 'MAD VEG 3 VEGAS.mp4')
    if not os.path.exists(os.path.join(VEG, 'New MAD VEG 3 Remake.veg')) or not os.path.exists(clip):
        print('SKIP B: private project or clip absent'); return
    rep = import_veg(page, 'New MAD VEG 3 Remake.veg')
    missing = page.evaluate("""async () => { const a = window.sandbox.app; const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1700000000000 });
      for (const m of a.missingAssets()) await a.relink(m, f, null, false); return a.missingAssets().map((m) => m.name); }""")
    # The clip is shorter than what its events read: VEGAS repeats it, and the notice offers that.
    page.locator('button', has_text='Loop the file').first.click()
    page.wait_for_timeout(300)
    close_dialogs(page)
    count = page.evaluate("() => { const p = window.sandbox.app.project; return [p.tracks.length, p.tracks.reduce((a, t) => a + t.events.length, 0), p.settings.width, p.settings.height]; }")
    check('B imported: 4 tracks, 198 events, 1280×720; the clip linked', count == [4, 198, 1280, 720] and not missing, f'{count} {missing}')
    kinds = page.evaluate("() => { const s = new Set(); for (const t of window.sandbox.app.project.tracks) for (const e of t.events) for (const f of e.effects ?? []) s.add(f.kind); return [...s].sort(); }")
    check('B its effects are the corrected kinds', 'tv-simulator-3' in kinds and 'pitch-shift-2' in kinds and 'tv-simulator-2' not in kinds, str(kinds))
    open_render(page)
    set_output(page, '1080p 29.97')
    path, said = finish_render(page, 'v026 B MAD VEG 3.mp4')
    got = probe(path)
    check('B the file: 1920×1080, 30000/1001, 384 frames as VEGAS\'s', got['size'] == (1920, 1080) and got['rate'] == '30000/1001' and got['frames'] == 384, f'{got}')
    if not os.path.exists(target):
        print('SKIP B: VEGAS render absent'); return
    ps = psnr_frames(path, target, 640)
    mean, mid = sum(ps) / len(ps), sorted(ps)[len(ps) // 2]
    check('B picture against VEGAS\'s render (0.2.5: mean 14.1 dB)', len(ps) == 384 and mean > 23.5 and mid > 25, f'mean {mean:.2f} dB, median {mid:.2f}, frames under 15 dB: {sum(p < 15 for p in ps)}')
    lag, c = best_lag(mono(target), mono(path), 1200)
    check('B sound against VEGAS\'s render (0.2.5: correlation about 0)', c > 0.85 and abs(lag) < 700, f'correlation {c:.3f} at {lag / 12:.1f} ms')


FX_OF = "(id) => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === id).effects ?? []"
CLEAR = "(id) => window.sandbox.app.edit('Clear', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...e, effects: [] } : e)) })) }))"
CLOSE = "() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((x) => x.click())"
SIZE = "([w, h]) => window.sandbox.app.edit('Set up', (p) => ({ ...p, settings: { ...p.settings, width: w, height: h, rate: { num: 30, den: 1 } } }))"


def pixels(page, seconds):
    """The frame at `seconds` as RGBA bytes."""
    page.evaluate("(t) => window.sandbox.app.seek(t)", round(seconds * S))
    import io
    from PIL import Image
    return Image.open(io.BytesIO(base64.b64decode(page.evaluate(CAPTURE)))).convert('RGB')


def differ(a, c):
    """Mean absolute difference of two pictures, 0…255."""
    from PIL import ImageChops, ImageStat
    return sum(ImageStat.Stat(ImageChops.difference(a, c)).mean) / 3


def organizer(page, tab, kind):
    page.locator('.tabs .tab', has_text=tab).first.click()
    return page.locator(f'.organizer[data-type="{kind}"]')


def apply_from(page, org, name, preset):
    org.locator('.org-search').fill(name)
    org.locator('.org-item').filter(has=page.get_by_text(name, exact=True)).first.click()
    org.locator('.org-preset').filter(has=page.get_by_text(preset, exact=True)).first.dblclick()
    page.wait_for_timeout(200)


def video_event(page, media, size=(640, 360)):
    ids = new_with(page, [media])
    page.evaluate(SIZE, list(size))
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    page.evaluate("(id) => { const a = window.sandbox.app; a.select([id]); a.seek(141120000); }", ev)
    return ev


def part_c(page):
    ev = video_event(page, 'clipA.mp4')
    plain = {t: pixels(page, t) for t in (0.5, 1.0, 1.5, 2.0, 3.0)}
    page.evaluate("() => window.sandbox.app.seek(0)")
    org = organizer(page, 'Video FX', 'video-fx')
    apply_from(page, org, 'Color Curves', 'Default')
    win = page.locator('.floating-window:not([hidden])').last
    win.locator('label', has_text='Animate').locator('input').first.click()
    page.wait_for_timeout(100)
    graph = win.locator('canvas.curve-canvas:visible').first
    # Half a second in: a point pulled up in the middle of RGB (the window writes a keyframe at the cursor).
    def pull(seconds, channel, x, y):
        page.evaluate("(t) => window.sandbox.app.seek(t)", round(seconds * S))
        page.wait_for_timeout(100)
        win.locator('select[aria-label="Color Curves channel"]').select_option(channel)
        box = win.locator('canvas.curve-canvas:visible').first.bounding_box()
        px, py = box['x'] + (8 + x * 224) / 240 * box['width'], box['y'] + (180 - 8 - y * 164) / 180 * box['height']
        page.mouse.click(px, py)
        page.wait_for_timeout(120)
    pull(1.0, 'rgb', 0.5, 0.85)
    pull(2.0, 'blue', 0.3, 0.1)
    fx = page.evaluate(FX_OF, ev)[0]
    keys = {k: [round(x['time'] / S, 3) for x in v] for k, v in fx.get('anim', {}).items()}
    check('C the curve editor writes keyframes at the cursor, per channel', keys.get('red') == [0, 1] and keys.get('blue') == [0, 1, 2] and keys.get('alpha', [0]) == [0], str(keys))
    at = {t: pixels(page, t) for t in plain}
    d = {t: round(differ(plain[t], at[t]), 2) for t in plain}
    check('C the picture moves between the keyframes', 0 < d[0.5] < d[1.0] and d[1.5] > 0 and abs(d[3.0] - d[2.0]) < d[2.0] * 0.5, str(d))
    # Halfway to the point the curve is halfway there: grey 128 goes to the mean of the two curves.
    # Interpolation of the first keyframe from the keyframe view: Hold.
    win.locator('.key-canvas').click(position={'x': 6, 'y': 10})
    page.evaluate("() => { const s = window.sandbox; s.app.seek(0); }")
    sel = win.locator('select[aria-label="Interpolation of the selected keyframes"]')
    if sel.is_enabled():
        options = sel.evaluate("(s) => [...s.options].map((o) => o.value)")
        sel.select_option('hold' if 'hold' in options else options[-1])
        page.wait_for_timeout(150)
        held = [k.get('interp') for k in page.evaluate(FX_OF, ev)[0]['anim']['red']]
        check('C Hold from the keyframe view keeps the first curve until the next key', differ(plain[0.5], pixels(page, 0.5)) == 0 and held[0] == 'hold', str(held))
    else:
        check('C the keyframe view offers interpolation for the first key', False)
    had = page.evaluate(FX_OF, ev)
    live = pixels(page, 1.5)
    reopen(page, 'v026 curves.sbx')
    check('C saved and reopened: the same keyframes and picture', page.evaluate(FX_OF, ev) == had and differ(live, pixels(page, 1.5)) == 0)
    path = render(page, 'v026 C curves.mp4', 'mp4', (1.5, 1.7))
    live.save(os.path.join(harness.OUT, 'v026 C.png'))
    out = subprocess.run(['ffmpeg', '-v', 'info', '-i', path, '-i', os.path.join(harness.OUT, 'v026 C.png'), '-lavfi', '[0:v]format=yuv444p[a];[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv444p[b];[a][b]psnr', '-frames:v', '1', '-f', 'null', '-'], capture_output=True, text=True).stderr
    db = float(re.search(r'PSNR y:([\d.]+|inf)', out).group(1))
    check('C and rendered', db > 24, f'{db:.1f} dB')
    if not os.path.exists(os.path.join(VEG, 'CoolVEGReplace.veg')):
        print('SKIP C: CoolVEGReplace.veg absent'); return
    import_veg(page, 'CoolVEGReplace.veg')
    keyed = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).flatMap((e) => (e.effects ?? []).filter((f) => f.kind === 'color-curves' && f.anim).map((f) => [e.id, Object.fromEntries(Object.entries(f.anim).map(([k, v]) => [k, v.map((x) => x.value.length)]))]))")
    check('C CoolVEGReplace\'s keyed Color Curves came as keyframes', len(keyed) >= 1 and all(max(len(v) for v in k[1].values()) >= 2 for k in keyed), str(keyed)[:300])


VIDEO_026 = [('TV Simulator', 'tv-simulator-3', 'TV Look'), ('Levels', 'levels-2', 'Brighten'), ('Color Corrector', 'color-corrector-2', 'Red Midtones'), ('Chroma Keyer', 'chroma-keyer-2', 'Green Screen'), ('Sharpen', 'sharpen-2', 'Medium'),
             ('Newsprint', 'newsprint-2', 'Newspaper'), ('Film Effects', 'film-effects-2', 'Very Old Film'), ('Color Balance', 'color-balance', 'Red Midtones'), ('White Balance', 'white-balance', 'Tungsten Light Corrected'),
             ('Saturation Adjust', 'saturation-adjust', 'Boost Midtones'), ('LUT Filter', 'lut-filter', 'Default'), ('LAB Adjust', 'lab-adjust', 'Lighter'), ('Black Restore', 'black-restore', 'Streaming'), ('Broadcast Colors', 'broadcast-colors', 'Lenient'),
             ('Fill Light', 'fill-light', 'Moderate'), ('Looks', 'looks', 'Bleach Bypass'), ('Denoise', 'denoise', 'Medium'), ('Defocus', 'defocus', 'Hexagon'), ('Quick Blur', 'quick-blur', 'Half'), ('Median', 'median', '25%'), ('Min and Max', 'min-max', 'Max 50%'),
             ('Offset and Wrap', 'offset-wrap', 'Four'), ('Black Bar Fill', 'black-bar-fill', 'Foreground Scaled'), ('Lens Correction', 'lens-correction', 'Wide-angle lens, strong'), ('Tiny Planet', 'tiny-planet', 'Tiny Planet'), ('Add Noise', 'add-noise', 'Grainy'),
             ('Film Grain', 'film-grain', 'Extreme'), ('Glint', 'glint', 'Sparkle'), ('Rays', 'rays', 'Luminance'), ('Mask Generator', 'mask-generator', 'Luminance Mask'), ('Layer Dimensionality', 'layer-dimensionality', 'Drop Shadow With Down Light'),
             ('Timecode', 'timecode', 'SMPTE Drop (29.97 fps)'), ('Mesh Warp', 'mesh-warp', 'Default'), ('Bézier Masking', 'bezier-masking', 'Circle'), ('Color Match', 'color-match', 'Pastels'), ('Flicker Control', 'flicker-control', 'Flicker Reduction'),
             ('Color Grading', 'color-grading', 'Warm highlights, cool shadows')]
# Effects whose picture needs a setting of its own first (a table, a moved point, a flickering clip).
QUIET = {'lut-filter', 'mesh-warp', 'flicker-control', 'black-bar-fill', 'layer-dimensionality', 'broadcast-colors', 'black-restore', 'color-match'}


def part_d(page):
    ev = video_event(page, 'clipA.mp4')
    base = pixels(page, 1.0)
    org = organizer(page, 'Video FX', 'video-fx')
    org.locator('.org-search').fill('')
    total = org.locator('.org-item').count()
    # 0.2.7 adds Scene Rotation and Dual Fish Eye Stitching (check_v027.py E).
    check('D the organizer lists 74 Video FX (72 of 0.2.6 and 0.2.7\'s two)', total == 74, str(total))
    wrong = []
    errors = []
    for name, kind, preset in VIDEO_026:
        page.evaluate("(id) => window.sandbox.app.select([id])", ev)
        apply_from(page, org, name, preset)
        fx = page.evaluate(FX_OF, ev)
        win = page.locator('.floating-window:not([hidden])').last
        seen = differ(base, pixels(page, 1.0))
        if [f['kind'] for f in fx] != [kind]:
            wrong.append((kind, 'kinds', [f['kind'] for f in fx]))
        if seen == 0 and kind not in QUIET:
            wrong.append((kind, 'no change'))
        # Every number of the window takes a typed value and gives it back; the picture still draws.
        typed = win.evaluate("""(w) => { const out = []; for (const x of w.querySelectorAll('.effect-panel .number-control input[type=text], .effect-panel input[inputmode]')) out.push(x.getAttribute('aria-label')); return out; }""")
        field = next((x for x in typed if x and 'Keyframe' not in x), None)
        if field:
            before = page.evaluate(FX_OF, ev)[0]['params']
            f = win.locator(f'.effect-panel input[aria-label="{field}"]').first
            if not f.is_visible():
                win.evaluate("(w) => w.querySelectorAll('details').forEach((d) => { d.open = true; })")
                page.wait_for_timeout(50)
            old = f.input_value()
            n = float(re.sub(r'[^0-9.\-]', '', old) or 0)
            for v in (n + 0.13, n - 0.13, n + 2, n - 2):
                f.fill(f'{v:.3f}'); f.press('Enter')
                page.wait_for_timeout(40)
                if page.evaluate(FX_OF, ev)[0]['params'] != before:
                    break
            else:
                errors.append((kind, field, old))
            page.evaluate("() => window.sandbox.app.undo()")
            if page.evaluate(FX_OF, ev)[0]['params'] != before:
                errors.append((kind, 'undo'))
        elif kind not in ('lut-filter',):
            errors.append((kind, 'no typed field', typed[:3]))
        if kind == 'lut-filter':
            cube = 'TITLE "Swap"\nLUT_3D_SIZE 2\n' + ''.join(f'{bl} {g} {r}\n' for bl in (0, 1) for g in (0, 1) for r in (0, 1))
            win.locator('input[type=file]').first.set_input_files({'name': 'Swap.cube', 'mimeType': 'text/plain', 'buffer': cube.encode()})
            page.wait_for_timeout(200)
            from PIL import Image
            r, g, bl = base.split()
            check('D LUT Filter: a .cube chosen in its window recolors exactly (red and blue swapped)', differ(Image.merge('RGB', (bl, g, r)), pixels(page, 1.0)) < 1 and 'Swap (2³)' in win.locator('.lut-name').first.inner_text(), win.locator('.lut-name').first.inner_text())
            win.locator('input[type=file]').first.set_input_files({'name': 'bad.cube', 'mimeType': 'text/plain', 'buffer': b'LUT_3D_SIZE 99999\n1 2 3'})
            page.wait_for_timeout(150)
            check('D LUT Filter: a damaged file is refused and the table kept', win.locator('.lut-row [role=status]').first.inner_text() != '' and 'Swap' in win.locator('.lut-name').first.inner_text(), win.locator('.lut-row [role=status]').first.inner_text())
        if kind == 'mesh-warp':
            box = win.locator('canvas.board').first.bounding_box()
            at = lambda x, y: (box['x'] + (x + 0.15) / 1.3 * box['width'], box['y'] + (y + 0.15) / 1.3 * box['height'])
            p = fx[0]['params']
            nx, ny = round(p['gridX']), round(p['gridY'])
            gx, gy = (nx // 2) / nx, (ny // 2) / ny
            page.mouse.move(*at(gx, gy)); page.mouse.down(); page.mouse.move(*at(gx + 0.1, gy + 0.05), steps=4); page.mouse.move(*at(gx + 0.2, gy + 0.1), steps=3); page.mouse.up()
            page.wait_for_timeout(150)
            mesh = page.evaluate(FX_OF, ev)[0]['params']['mesh']
            k = 2 * ((ny // 2) * (nx + 1) + nx // 2)
            check('D Mesh Warp: a grid point dragged in its window', abs(mesh[k] - gx - 0.2) < 0.02 and abs(mesh[k + 1] - gy - 0.1) < 0.02 and differ(base, pixels(page, 1.0)) > 0.3 and undo_label(page) is not None, f'{mesh[k:k + 2]} from {gx, gy}')
        if kind == 'bezier-masking':
            inner = pixels(page, 1.0)
            c, e = inner.getpixel((320, 180)), inner.getpixel((4, 4))
            check('D Bézier Masking: a circle keeps the middle and hides the corner', c != (0, 0, 0) and e == (0, 0, 0), f'{c} {e}')
        if kind == 'color-match':
            pic = os.path.join(harness.OUT, 'v026 warm.png')
            from PIL import Image
            g = Image.linear_gradient('L').resize((64, 64))
            Image.merge('RGB', (g.point(lambda v: min(255, 60 + v)), g.point(lambda v: v // 2 + 30), g.transpose(Image.ROTATE_90).point(lambda v: v // 4))).save(pic)
            win.locator('input[aria-label="Source image file"]').set_input_files(pic)
            page.wait_for_timeout(300)
            win.locator('button', has_text='This picture').first.click() if win.locator('button', has_text='This picture').count() else win.locator('button', has_text='Target').first.click()
            page.wait_for_timeout(600)
            m = pixels(page, 1.0)
            from PIL import ImageStat
            had = page.evaluate(FX_OF, ev)[0]['params']['targetMean']
            win.locator('.preset-bar select').first.select_option(label='Teal and Orange')
            page.wait_for_timeout(100)
            now = page.evaluate(FX_OF, ev)[0]['params']
            check('D Color Match: a preset changes the colors to have and keeps this picture\'s measure', now['targetMean'] == had and now['sourceMean'] != had and differ(m, pixels(page, 1.0)) > 1, f'{had}')
            page.evaluate('() => window.sandbox.app.undo()')
            mean = ImageStat.Stat(m).mean
            check('D Color Match: a picture file\'s colors, matched to this picture\'s own', mean[0] > mean[2] + 25, f'means {[round(v) for v in mean]} from {[round(v) for v in ImageStat.Stat(base).mean]}')
        if kind == 'timecode':
            check('D Timecode writes over the picture', 0.1 < differ(base, pixels(page, 1.0)) < 60)
        page.evaluate(CLOSE)
        page.evaluate(CLEAR, ev)
    check(f'D {len(VIDEO_026)} effects applied from the organizer change the picture', not wrong, str(wrong))
    check('D each takes a typed number in its window, and undo takes it back', not errors, str(errors))
    # All together, keyframed, saved, reopened, rendered.
    chain = [k for _, k, _ in VIDEO_026 if k in ('color-balance', 'white-balance', 'looks', 'denoise', 'quick-blur', 'median', 'lens-correction', 'glint', 'layer-dimensionality', 'timecode', 'color-grading', 'mesh-warp')]
    page.evaluate("""([id, kinds]) => { const s = window.sandbox; s.app.edit('All', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id !== id ? e : { ...e, effects: kinds.map((k) => { const f = s.effects.createEffect(k);
      return k === 'color-balance' ? { ...f, anim: { red: [{ time: 0, interp: 'smooth', value: 0 }, { time: 3 * 141120000, interp: 'linear', value: 0.5 }] } } : f; }) })) })) })); }""", [ev, chain])
    params = page.evaluate(FX_OF, ev)[0]['params']
    live, later = pixels(page, 1.0), pixels(page, 2.5)
    had = page.evaluate(FX_OF, ev)
    reopen(page, 'v026 fx.sbx')
    check('D a chain of twelve saved and reopened: values, keyframes, order, picture', page.evaluate(FX_OF, ev) == had and differ(live, pixels(page, 1.0)) == 0 and differ(live, later) > 0, f'{list(params)[:4]}')
    live.save(os.path.join(harness.OUT, 'v026 D.png'))
    path = render(page, 'v026 D.mp4', 'mp4', (1.0, 1.2))
    out = subprocess.run(['ffmpeg', '-v', 'info', '-i', path, '-i', os.path.join(harness.OUT, 'v026 D.png'), '-lavfi', '[0:v]format=yuv444p[a];[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv444p[b];[a][b]psnr', '-frames:v', '1', '-f', 'null', '-'], capture_output=True, text=True).stderr
    db = float(re.search(r'PSNR y:([\d.]+|inf)', out).group(1))
    check('D and rendered', db > 23, f'{db:.1f} dB')


AUDIO_026 = [('Noise Gate', 'noise-gate', 'Strong beats only'), ('Dither', 'dither', 'Dither for 8-bit (low sample rate)'), ('Resonant Filter', 'resonant-filter', 'Bass Hum'), ('Flange/Wah-Wah', 'flange-wah-wah', 'Phaser 1'),
             ('Paragraphic EQ', 'paragraphic-eq', '15 dB notch centered at 1000 Hz'), ('Multi-Tap Delay', 'multi-tap-delay', 'Small room 1'), ('Multi-Band Dynamics', 'multi-band-dynamics', None), ('Graphic Dynamics', 'graphic-dynamics', 'Compressor/Gate'),
             ('Graphic EQ', 'graphic-eq', 'Roll-off frequencies below 120 Hz'), ('Wave Hammer Surround', 'wave-hammer', 'Deep compression'), ('ExpressFX Equalization', 'express-eq', 'Bass only'), ('ExpressFX Noise Gate', 'express-noise-gate', 'Strong beats only'),
             ('ExpressFX Dynamics', 'express-dynamics', 'Limit levels to -6 dB'), ('ExpressFX Stutter', 'express-stutter', 'Crystal ball'), ('ExpressFX Amplitude Modulation', 'express-amplitude-modulation', 'Slow modulation'),
             ('ExpressFX Graphic EQ', 'express-graphic-eq', 'Boost bass around 125 Hz by 6 dB'), ('ExpressFX Reverb', 'express-reverb', 'Dream-verb'), ('ExpressFX Audio Restoration', 'express-audio-restoration', 'Default'),
             ('ExpressFX Time Stretch', 'express-time-stretch', 'Time expand 110 % of original'), ('Studio Gate', 'studio-gate', None), ('DeEsser', 'deesser', 'Female Vox'), ('Studio Limiter', 'studio-limiter', 'Default'), ('Tremolo/Pan', 'tremolo-pan', '440 Hz noise'),
             ('Tube Stage', 'tube-stage', 'Aggressive Bassdrum'), ('Vocal Strip', 'vocal-strip', 'Vocal with de-squeak'), ('Studio Compressor', 'studio-compressor', 'FET style 1'), ('Phaser', 'phaser', '4 Stage Feedback'),
             ('Chorus/Flanger', 'chorus-flanger', 'Acoustic Guitar'), ('Studio Reverb', 'studio-reverb', 'Cathedral'), ('Stereo Delay', 'stereo-delay', '1984 Shack Reverb'), ('Time Stretch', 'time-stretch', 'Time expand 110 % of original'), ('Pitch Shift', 'pitch-shift-2', 'Fifth down')]
GRAPHED = {'graphic-dynamics', 'graphic-eq'}


def part_e(page):
    (tone,) = new_with(page, ['bursts.wav'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{tone}', 0, null, null)")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'audio').events[0].id")
    import numpy as np
    wav = lambda name: np.array(read_wav(render(page, name, 'wav'))[1:3])
    dry = wav('v026 E dry.wav')
    org = organizer(page, 'Audio FX', 'audio-fx')
    org.locator('.org-search').fill('')
    # 51 kinds: the three fixed track tools (gate, compressor, EQ) are in no chain, and Event Pitch is listed beside them.
    check('E the organizer lists 48 chain effects and Event Pitch', org.locator('.org-item').count() == 49, str(org.locator('.org-item').count()))
    out, errors = [], []
    for name, kind, preset in AUDIO_026:
        page.evaluate("(id) => window.sandbox.app.select([id])", ev)
        org.locator('.org-search').fill(name)
        org.locator('.org-item').filter(has=page.get_by_text(name, exact=True)).first.click()
        ps = org.locator('.org-preset')
        (ps.filter(has=page.get_by_text(preset, exact=True)).first if preset else ps.nth(ps.count() - 1)).dblclick()
        page.wait_for_timeout(150)
        kinds = [f['kind'] for f in page.evaluate(FX_OF, ev)]
        win = page.locator('.floating-window:not([hidden])').last
        if win.locator('canvas').count() and kind in GRAPHED:
            lit = win.locator('canvas').first.evaluate("(c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 100) n++; return n; }")
            if lit < 100:
                errors.append((kind, 'empty graph', lit))
        win.evaluate("(w) => w.querySelectorAll('details').forEach((d) => { d.open = true; })")
        page.wait_for_timeout(30)
        f = win.locator('.effect-panel input[inputmode]:enabled')
        before = page.evaluate(FX_OF, ev)[0]['params']
        done = kind == 'dither' and f.count() == 0  # (all choices)
        for i in range(min(6, f.count())):
            x = f.nth(i)
            n = float(re.sub(r'[^0-9.\-]', '', x.input_value()) or 0)
            for v in (n + 1, n - 1, n + 0.1, n - 0.1):
                x.fill(f'{v:.2f}'); x.press('Enter')
                page.wait_for_timeout(30)
                if page.evaluate(FX_OF, ev)[0]['params'] != before:
                    done = True
                    break
            if done:
                page.evaluate("() => window.sandbox.app.undo()")
                break
        if not done:
            errors.append((kind, 'no typed value taken', f.count()))
        w = wav(f'v026 E {kind}.wav')
        n = min(w.shape[1], dry.shape[1])
        d = float(np.sqrt(np.mean((w[:, :n] - dry[:, :n]) ** 2)))
        out.append((kind, kinds == [kind], round(d, 5), round(float(np.abs(w).max()), 3)))
        page.evaluate(CLOSE)
        page.evaluate(CLEAR, ev)
    bad = [o for o in out if not o[1] or o[2] < (1e-4 if o[0] == 'dither' else 1e-3) or not 0.02 < o[3] <= 1]
    check(f'E {len(AUDIO_026)} Audio FX from the organizer are heard in a render, none silent', not bad, str(bad) or str(out))
    check('E each window takes a typed number; graphs are drawn', not errors, str(errors))
    # Track and master scopes; those that change time are for events only.
    for scope, kind, title in (('track', 'graphic-eq', 'Track'), ('master', 'studio-limiter', 'Master')):
        page.evaluate("""([scope, kind]) => { const s = window.sandbox; const t = s.app.project.tracks.find((x) => x.type === 'audio'); const fx = s.audio.createAudioEffect(kind, kind === 'studio-limiter' ? { threshold: -20 } : {});
          s.app.edit('Scope', (p) => scope === 'track' ? s.edit.setTrack(p, t.id, { audioEffects: [fx] }) : s.edit.setMasterEffects(p, [fx])); }""", [scope, kind])
        w = wav(f'v026 E {scope}.wav')
        n = min(w.shape[1], dry.shape[1])
        same = float(np.abs(w[:, :n] - dry[:, :n]).max())
        check(f'E at the {scope}: {kind}' + (' (flat) leaves the sound' if scope == 'track' else ' works'), same < 1e-3 if scope == 'track' else same > 1e-3, f'{same:.5f}')
        page.evaluate("() => window.sandbox.app.undo()")
    page.evaluate("() => { const s = window.sandbox; s.workspace.chainWindow.open({ kind: 'track', trackId: s.app.project.tracks.find((t) => t.type === 'audio').id }); }")
    page.wait_for_timeout(200)
    page.locator('.floating-window:not([hidden])').last.locator('button[title^="Add"]').first.click()
    menu = page.evaluate("() => [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent)")
    page.keyboard.press('Escape')
    check('E a track offers the new effects, without those that change time (Pitch Shift works on tracks since 0.3.4)', all(any(n in m for m in menu) for n in ('Graphic EQ', 'Studio Reverb', 'DeEsser')) and not any('Time Stretch' in m for m in menu), str(len(menu)))
    page.evaluate(CLOSE)
    # The 0.2.5 Pitch Shift keeps sounding as it did and is updated on request.
    page.evaluate("(id) => { const s = window.sandbox; s.app.edit('Old', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...e, effects: [s.audio.createAudioEffect('pitch-shift-fx', { semitones: -5, preserve: true })] } : e)) })) })); s.workspace.chainWindow.open({ kind: 'event', eventId: id }); }", ev)
    page.wait_for_timeout(200)
    win = page.locator('.floating-window:not([hidden])').last
    b_ = win.locator('.retired-note button').first
    check('E the earlier Pitch Shift says what it is', b_.count() == 1)
    old = page.evaluate(FX_OF, ev)[0]
    b_.click()
    page.wait_for_timeout(150)
    new = page.evaluate(FX_OF, ev)[0]
    check('E and becomes the current one with its settings on request', new['kind'] == 'pitch-shift-2' and new['params'].get('semitones') == old['params'].get('semitones') and undo_label(page).startswith('Update'), f'{old} {new}')
    page.evaluate(CLOSE)
    chain = ['paragraphic-eq', 'studio-compressor', 'phaser', 'stereo-delay', 'studio-reverb', 'studio-limiter']
    page.evaluate("([id, kinds]) => { const s = window.sandbox; s.app.edit('Chain', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...e, effects: kinds.map((k) => s.audio.createAudioEffect(k)) } : e)) })) })); }", [ev, chain])
    a = wav('v026 E chain.wav')
    had = page.evaluate(FX_OF, ev)
    reopen(page, 'v026 audio.sbx')
    c = wav('v026 E reopened.wav')
    check('E a chain of six saved and reopened sounds the same', page.evaluate(FX_OF, ev) == had and a.shape == c.shape and np.array_equal(a, c))
    page.evaluate("() => { const a = window.sandbox.app; a.seek(0); a.player.play(); }")
    page.wait_for_timeout(1500)
    playing = page.evaluate("() => [window.sandbox.app.player.playing, window.sandbox.app.time / 141120000]")
    page.evaluate("() => window.sandbox.app.player.pause()")
    check('E and plays', playing[1] > 0.8, str(playing))


def open_text(page, text, name):
    page.evaluate("async ([t, n]) => { await window.sandbox.workspace.openText(t, n); }", [text, name])
    page.wait_for_timeout(400)
    close_dialogs(page)


def recovery(page):
    page.evaluate("() => window.sandbox.workspace.eventWindow.close()")
    menubar(page, 'File', 'Re-evaluate Native Compatibility')
    page.wait_for_selector('.recovery-body', timeout=60000)
    page.wait_for_timeout(200)
    return page.locator('.dialog').last


STATE = "() => { const sorted = (v) => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, sorted(v[k])])) : v); return JSON.stringify(sorted(window.sandbox.app.project)); }"


def part_f(page):
    folder = os.environ.get('SANDBOX_025') or os.path.join(harness.MEDIA, '025')
    for name, clip in (('New MAD VEG 3 Remake', 'fredcrazy.mp4'), ('THE EPICNESS OF FLIPPY VEG FILE', None), ('CoolVEGReplace', None), ('scan', None)):
        path = os.path.join(folder, f'{name}.sbx')
        if not os.path.exists(path):
            print(f'SKIP F {name}: no 0.2.5 project'); continue
        close_dialogs(page)
        open_text(page, open(path).read(), f'{name}.sbx')
        fx = "() => { const n = {}; for (const t of window.sandbox.app.project.tracks) for (const e of t.events) for (const f of e.effects ?? []) n[f.kind] = (n[f.kind] ?? 0) + 1; return n; }"
        was = page.evaluate(fx)
        had = page.evaluate(STATE)
        check(f'F {name}: opened as 0.2.5 left it', not any(k in was for k in ('tv-simulator-3', 'pitch-shift-2', 'newsprint-2', 'film-effects-2')), str(was))
        d = recovery(page)
        parts = page.evaluate("() => [...document.querySelectorAll('.dialog [data-part]')].map((x) => [x.dataset.part, x.checked, x.disabled])")
        d.locator('button', has_text='Cancel').click()
        page.wait_for_timeout(200)
        # (scan.veg holds nothing that 0.2.5 read otherwise without its .veg.)
        check(f'F {name}: proposed, and cancelled without a trace', (len(parts) > 0 or name == 'scan') and page.evaluate(STATE) == had, str(parts))
        d = recovery(page)
        d.locator('input[type=file]').set_input_files(os.path.join(VEG, f'{name}.veg'))
        page.wait_for_function("() => !document.querySelector('.dialog button.primary').disabled", timeout=60000)
        page.wait_for_timeout(1200)
        parts = page.evaluate("() => [...document.querySelectorAll('.dialog [data-part]')].map((x) => [x.dataset.part, x.checked, x.disabled])")
        said = d.inner_text()
        d.locator('button.primary').click()
        page.wait_for_timeout(500)
        now = page.evaluate(fx)
        changed = page.evaluate(STATE)
        check(f'F {name}: with its .veg, applied', changed != had and not any(k in now for k in ('tv-simulator-2', 'pitch-shift-fx', 'newsprint', 'film-effects')), f'{parts} {now}')
        page.evaluate("() => window.sandbox.app.undo()")
        back = page.evaluate(STATE) == had
        page.evaluate("() => window.sandbox.app.redo()")
        check(f'F {name}: one undo step back and again', back and page.evaluate(STATE) == changed)
        d = recovery(page)
        check(f'F {name}: repeated, nothing is left to correct', d.locator('button.primary').is_disabled() or not page.evaluate("() => [...document.querySelectorAll('.dialog [data-part]')].some((x) => x.checked && !x.disabled)"), d.inner_text()[:200])
        close_dialogs(page)
        saved = page.evaluate('() => window.sandbox.app.serialize()')
        open_text(page, saved, f'{name} 2.sbx')
        check(f'F {name}: saved as format 12 or later and reopened the same', json.loads(saved)['version'] >= 12 and page.evaluate(STATE) == changed)
    # Another .veg is refused; an event edited by hand is left alone.
    path = os.path.join(folder, 'New MAD VEG 3 Remake.sbx')
    if not os.path.exists(path):
        return
    open_text(page, open(path).read(), 'mad.sbx')
    edited = page.evaluate("""() => { const s = window.sandbox; const ev = s.app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video' && e.rate && e.rate.num !== e.rate.den && e.effects?.length) ?? s.app.project.tracks.flatMap((t) => t.events).find((e) => (e.effects ?? []).some((f) => f.kind === 'pitch-shift-fx'));
      const was = ev.effects[0]; const id = Object.keys(was.params).find((k) => typeof was.params[k] === 'number');
      s.app.edit('By hand', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === ev.id ? { ...e, effects: e.effects.map((f, i) => (i ? f : { ...f, params: { ...f.params, [id]: was.params[id] + 1 } })) } : e)) })) })); return [ev.id, was.kind, id, was.params[id] + 1]; }""")
    d = recovery(page)
    d.locator('input[type=file]').set_input_files(os.path.join(VEG, 'CoolVEGReplace.veg'))
    page.wait_for_timeout(800)
    said = d.inner_text()
    check('F another project\'s .veg is refused with a reason', 'not the VEGAS project this one came from' in said, said.replace('\n', ' ')[-500:])
    d.locator('button.primary').click()
    page.wait_for_timeout(300)
    f = page.evaluate(FX_OF, edited[0])[0]
    check('F an effect edited by hand keeps its value', abs(f['params'].get(edited[2], 1e9) - edited[3]) < 1e-9, f'{edited} {f["kind"]} {f["params"]}')


def part_g(page):
    """The picture is index.mp4's frame number: what each event shows says which source frame it reads."""
    ids = new_with(page, ['clipA.mp4', 'index.mp4', 'onesec.mp4', 'still.png'])
    page.evaluate(SIZE, [640, 360])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    mute = "() => window.sandbox.app.edit('Picture alone', (p) => ({ ...p, tracks: p.tracks.map((t) => (t.type === 'audio' ? { ...t, events: [] } : { ...t, events: t.events.map(({ groupId, ...e }) => e) })) }))"
    page.evaluate(mute)
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    event = "(id) => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === id)"

    def replace(name, loop=False):
        page.evaluate("""async (n) => { const f = new File([await (await fetch('/test-media/' + n)).blob()], n, { lastModified: 1700000000000 });
          window.showOpenFilePicker = async () => [{ getFile: async () => f, kind: 'file', name: n }]; }""", name)
        page.locator('.tabs .tab', has_text='Project Media').first.click()
        page.locator('.media-item').first.click(button='right')
        click_menu(page, 'Replace Media…')
        page.wait_for_selector('.dialog', timeout=10000)
        page.wait_for_timeout(150)
        box = page.locator('.dialog label', has_text='Loop ').locator('input')
        asked = box.count() > 0
        if loop and asked:
            box.first.check()
        ready = page.locator('.dialog button.primary').is_enabled()
        if ready:
            page.locator('.dialog button.primary').click()
        page.wait_for_timeout(300)
        close_dialogs(page)
        return asked, ready

    def number(seconds, box):
        im = pixels(page, seconds).convert('L')
        x, y, w, h = box
        return sum((im.getpixel((min(639, round(x + w * (i + 0.5) / 8)), round(y + h / 2))) > 127) << i for i in range(8))

    # Maintain aspect ratio off, from the Pan/Crop window; then a file of another shape (4:3 for 16:9).
    page.evaluate("(id) => window.sandbox.workspace.eventWindow.open(id)", ev)
    page.wait_for_timeout(200)
    page.locator('.event-window label', has_text='Maintain aspect ratio').locator('input').first.click()
    page.evaluate("() => window.sandbox.workspace.eventWindow.close()")
    check('G Maintain Aspect off from the Pan/Crop window', page.evaluate(event, ev)['panCrop']['keepAspect'] is False)
    page.evaluate("(id) => window.sandbox.app.edit('Shorter', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, length: 3 * 141120000 })) })) }))", ev)
    replace('index.mp4')
    full, inner = (0, 0, 640, 360), (80, 0, 480, 360)
    check('G replaced by a 4:3 file with Maintain Aspect off: it fills the frame the old picture filled', [number(t, full) for t in (0.5, 1.0, 2.5)] == [15, 30, 75], str([number(t, full) for t in (0.5, 1.0, 2.5)]))
    had = page.evaluate(event, ev)
    reopen(page, 'v026 replaced.sbx')
    check('G and after saving and reopening', page.evaluate(event, ev) == had and number(1.0, full) == 30)
    page.evaluate("(id) => window.sandbox.app.edit('Keep', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...e, panCrop: (({ fit, ...c }) => ({ ...c, keepAspect: true }))(e.panCrop) } : e)) })) }))", ev)
    check('G with it on, the new picture is fitted inside, its shape kept', number(1.0, inner) == 30 and max(pixels(page, 2.5).convert('L').getpixel((x, 180)) for x in (4, 40, 70, 600, 636)) < 8)
    # Retimed (rate 2 from 3 s in) past the end of the 4 s file: looping wraps the source time; not looping is refused.
    page.evaluate("""([id, a]) => { const s = window.sandbox; s.app.newProject(); }""", [ev, ids[0]])
    ids = new_with(page, ['clipA.mp4'])
    page.evaluate(SIZE, [640, 360])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    page.evaluate(mute)
    page.evaluate("([id]) => { const s = window.sandbox; const all = s.app.project.tracks.flatMap((t) => t.events).map((e) => e.id); s.app.edit('Retime', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, offset: 3 * 141120000, rate: 2, length: 2 * 141120000 })) })) })); }", [ev])
    e = page.evaluate(event, ev)
    asked, ready = replace('index.mp4')
    check('G an event at rate 2 that reads up to 7 s asks for looping with a 4 s file', asked and not ready, f"{e.get('rate')} {asked} {ready}")
    asked, ready = replace('index.mp4', loop=True)
    got = [number(t, inner) for t in (0.0, 0.4, 0.5, 1.0, 1.9)]
    want = [round(((3 + 2 * t) % 4) * 30) % 120 for t in (0.0, 0.4, 0.5, 1.0, 1.9)]
    check('G looped, it reads (3 s + 2t) wrapped into the file', ready and got == want, f'{got} want {want}')
    path = render(page, 'v026 G loop.mp4', 'mp4')
    got = numbers(path, 640, 360, inner)
    want = [(90 + 2 * n) % 120 for n in range(60)]
    check('G and so does the rendered file, frame by frame', got == want, f'{got[:20]} {want[:20]}')
    # An offer about one project is gone with it.
    page.evaluate("() => window.sandbox.app.newProject()")
    ids = page.evaluate(harness.IMPORT_JS, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    offers = "() => window.sandbox.app.notices.filter((n) => n.text.startsWith('Match the project')).length"
    before = page.evaluate(offers)
    page.evaluate("() => window.sandbox.app.newProject()")
    check('G the offer to match a project to its first clip does not outlive the project', (before, page.evaluate(offers)) == (1, 0), str(before))


PARTS = {'A': part_a, 'B': part_b, 'C': part_c, 'D': part_d, 'E': part_e, 'F': part_f, 'G': part_g}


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
            # The output chosen last is remembered between projects: each part starts with the project's own.
            page.evaluate("() => window.sandbox.app.setPref('lastOutput', '')")
            try:
                part(page)
            except Exception as e:
                page.screenshot(path=f'v026 {name} error.png')
                check(f'{name} ran to its end', False, f'{type(e).__name__}: {e}'[:900])
        errors = [l for l in logs if l.startswith('pageerror') or (l.startswith('error') and 'favicon' not in l and 'ERR_' not in l and 'Failed to load resource' not in l)]
        check('no page errors', not errors, ' | '.join(errors[:4]))
        browser.close()
    bad = [n for n, ok in b.results if not ok]
    print(f'{len(b.results) - len(bad)}/{len(b.results)} checks pass')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
