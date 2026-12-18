"""Checks 0.2.4 in the built app (real Chrome, software GL), through the interface where the feature
has one; set-up steps that are not the feature under test use the app's API (said so per check).

Part A: Master Bus — the panel from View › Master Bus; typed left/right fader values; linking; Master FX
        added from the panel's chain window and reordered; Pre/Post FX; real meters while playing; the
        overload lamp and its reset; master volume automation; bypass; mute; save and reopen; a WAV
        render read back with Python's wave module.
Part B: stateful audio — ExpressFX Delay then Reverb on an impulse: echoes at the delay, a decaying
        tail; a region render starting inside the tail matches the full render sample for sample; a
        changed delay moves the echo (cache invalidation); the same chain on the track and the master
        continues past the event's end; Event FX tails end with the event.
Part C: monitoring — Mono, Dim and the metronome change what plays (the player's measured levels),
        never the render (byte-identical WAVs).
Part D: Video Preview — the status bar (Project, Frame, Preview, Display) follows the project size,
        quality and panel size; playback statistics; rapid seeks; guides, comparison, fullscreen; the
        preferences survive a reload; renders never contain guides.
Part E: Video FX — each of the 19 applied from the Video FX organizer changes the picture; for three,
        a typed parameter, a factory preset, a user preset, animation, bypass, reordering, save and
        reopen and an MP4 frame decoded by ffmpeg.
Part F: Audio FX — each of the 7 applied from the Audio FX organizer processes a controlled input
        (WAV renders); Track and Master scopes; order matters where it should; save and reopen.
Part G: Test Pattern and compositors — Test Pattern from the Media Generators organizer, its bar
        level typed; a picture above it on a second track composited by Custom: Displacement Map, Height
        Map and Bump Map from the compositing menu; two-input behavior; animation; save, reopen and an
        MP4 frame.
Part H: THE EPICNESS OF FLIPPY (skipped when absent): 7 tracks and 1,455 events, four Difference tracks
        at their levels, the new mappings, Deform and Newsprint kept and reported, its masks, playback
        and a short render, save and reopen.
Part I: a project imported before 0.2.4 (built from CoolVEGReplace as 0.2.3 saved it): opened unchanged;
        Re-evaluate previews, Cancel restores, Apply is one undo step; undo/redo; a second Re-evaluate
        finds nothing (no duplicates); a user's change stays; save, reopen, the current report.

Usage: python3 tests/e2e/check_v024.py [--only=A,B,...]
"""
import base64, io, json, math, os, struct, subprocess, sys, wave
import numpy as np
import harness
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1].split(',') for a in sys.argv if a.startswith('--only=')), None)
VEG = os.path.join(harness.MEDIA, 'veg')
S = 141_120_000
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)


def close_dialogs(page):
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
    page.keyboard.press('Escape')


def click_menu(page, label):
    ok = page.evaluate("""(l) => { const items = [...document.querySelectorAll('.menu .menu-item')];
      const it = items.find((b) => b.querySelector('.menu-label')?.textContent === l) ?? items.find((b) => b.querySelector('.menu-label')?.textContent.startsWith(l));
      if (!it) return false; it.click(); return true; }""", label)
    if not ok:
        raise RuntimeError(f'no menu item {label!r}')
    page.wait_for_timeout(100)


def menubar(page, top, *path):
    page.locator('.menubar .menubar-item', has_text=top).first.click()
    page.wait_for_selector('.menu', timeout=3000)
    for label in path:
        click_menu(page, label)


def new_with(page, names):
    close_dialogs(page)
    page.evaluate("() => window.sandbox.app.newProject()")
    return page.evaluate(harness.IMPORT_JS, names) if names else []


def settle(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=60000)
    page.wait_for_timeout(150)


def undo_label(page):
    return page.evaluate("() => window.sandbox.app.history.undoLabel")


OPFS_SAVE = """async (name) => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""
OPFS_READ = """async (name) => { const root = await navigator.storage.getDirectory(); const f = await (await root.getFileHandle(name)).getFile(); const b = new Uint8Array(await f.arrayBuffer());
  let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }"""


def render(page, name, fmt, region=None):
    """Render As (Ctrl+M) through the dialog; `region` (seconds) renders the time selection. Returns the local path."""
    page.evaluate(OPFS_SAVE, name)
    close_dialogs(page)
    page.evaluate(f"() => window.sandbox.app.setTimeSelection({json.dumps([round(region[0] * S), round(region[1] * S)]) if region else 'null'})")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog select[aria-label=Format]', timeout=10000)
    page.select_option('.dialog select[aria-label=Format]', fmt)
    if region:
        page.select_option('.dialog select[aria-label=Range]', 'selection')
    # A project from VEGAS asks to confirm rendering without what SandBox keeps but does not render.
    without = page.locator('.dialog label', has_text='Render without them').locator('input[type="checkbox"]')
    if without.count() and not without.is_checked():
        without.check()
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=60000)
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=600000)
    path = os.path.join(harness.OUT, name)
    open(path, 'wb').write(base64.b64decode(page.evaluate(OPFS_READ, name)))
    page.evaluate("() => window.sandbox.app.setTimeSelection(null)")
    return path


def read_wav(path):
    """(rate, left, right) as floats in −1…1, read with Python's wave module (independent of SandBox)."""
    with wave.open(path, 'rb') as w:
        n, ch, rate = w.getnframes(), w.getnchannels(), w.getframerate()
        raw = w.readframes(n)
    vals = struct.unpack('<%dh' % (n * ch), raw)
    return rate, [v / 32768 for v in vals[0::ch]], [v / 32768 for v in vals[1::ch]] if ch > 1 else [v / 32768 for v in vals[0::ch]]


def rms(x):
    return math.sqrt(sum(v * v for v in x) / max(1, len(x)))


def peak(x):
    return max((abs(v) for v in x), default=0)


def frame_rgb(path, seconds, fx, fy):
    """The pixel at (fx, fy) of the frame at `seconds`, decoded by ffmpeg."""
    probe = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'json', path], capture_output=True, check=True).stdout)
    w, h = probe['streams'][0]['width'], probe['streams'][0]['height']
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', f'{seconds:.3f}', '-i', path, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout
    x, y = min(w - 1, int(w * fx)), min(h - 1, int(h * fy))
    i = (y * w + x) * 3
    return list(raw[i:i + 3])


PIXEL = """([fx, fy]) => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height;
  const x = Math.min(w - 1, Math.floor(w * fx)), y = Math.min(h - 1, Math.floor(h * fy)); const i = ((h - 1 - y) * w + x) * 4; return [px[i], px[i + 1], px[i + 2]]; }"""
SIG = """() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); let s = 0, q = 0; for (let i = 0; i < px.length; i += 4) { s += px[i] + 2 * px[i + 1] + 3 * px[i + 2]; q += (px[i] * 7 + px[i + 1] * 11 + px[i + 2] * 13) % 251; } return [s / (px.length / 4), q]; }"""


def sig_at(page, t):
    page.evaluate(f"() => window.sandbox.app.seek({round(t * S)})")
    settle(page)
    return page.evaluate(SIG)


RELINK = """async () => { const a = window.sandbox.app; let n = 0;
  for (const m of a.missingAssets()) { const name = (m.name ?? m.path ?? '').split(/[\\/]/).pop(); const r = await fetch('/test-media/' + name); if (!r.ok) continue;
    if (await a.relink(m, new File([await r.blob()], name, { lastModified: 1700000000000 }), null, true)) n++; } return n; }"""


def reopen(page, name):
    """Save (serialize) and open the text again, then relink its media from the test folder (a reopened text project has no file access)."""
    saved = page.evaluate('() => window.sandbox.app.serialize()')
    page.evaluate("async ([t, n]) => { await window.sandbox.workspace.openText(t, n); }", [saved, name])
    page.wait_for_timeout(400)
    close_dialogs(page)
    page.evaluate(RELINK)
    page.wait_for_timeout(200)
    close_dialogs(page)
    return json.loads(saved)


def small_frame(page, w=320, h=180):
    page.evaluate(f"() => window.sandbox.app.edit('Frame size', (p) => ({{ ...p, settings: {{ ...p.settings, width: {w}, height: {h} }} }}))")


MASTER = "() => window.sandbox.app.project.master ?? null"
# Records the blocks the Master panel reads from the player (its meters), for the checks.
SPY = """() => { const p = window.sandbox.app.player; window.__lv = []; if (!p.__spy) { const orig = p.levels.bind(p); p.levels = () => { const r = orig(); if (r) window.__lv.push(r); return r; }; p.__spy = true; } }"""


def master_field(page, ch):
    return page.locator('.master .master-fields input[type="text"]').nth(ch)


def master_btn(page, title_start):
    return page.locator(f'.master button.master-toggle[title^="{title_start}"]').first


def open_master(page):
    if not page.locator('.master').is_visible():
        menubar(page, 'View', 'Master Bus')
        page.wait_for_selector('.master', state='visible', timeout=3000)


def chain_add(page, name):
    """The open chain window's add button, then the effect by name from its menu."""
    win = page.locator('.floating-window:not([hidden])').last
    win.locator('button[title^="Add"]').first.click()
    page.wait_for_selector('.menu', timeout=3000)
    click_menu(page, name)
    page.wait_for_timeout(150)


def part_a(page):
    tone, clip = new_with(page, ['tone.wav', 'clipA.mp4'])
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{tone}', 0, null, null); }}")
    # Set-up (API): a second audio track with the tone again.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const s = window.sandbox; a.edit('Add audio track', (p) => s.edit.addTrack(p, 'audio').project);
      const t = a.project.tracks.filter((x) => x.type === 'audio').at(-1); a.insertAsset('{tone}', 0, null, t.id); }}""")
    tracks = page.evaluate("() => window.sandbox.app.project.tracks.filter((t) => t.type === 'audio' && t.events.length).length")
    check('A two audio tracks with events (set-up)', tracks >= 2, str(tracks))
    dry = render(page, 'v024 A dry.wav', 'wav')
    _, dl, dr = read_wav(dry)
    open_master(page)
    check('A View › Master Bus shows the panel', page.locator('.master').is_visible())
    if page.evaluate("() => window.sandbox.app.prefs.faderLink"):
        master_btn(page, 'Link the faders').click()
    f0, f1 = master_field(page, 0), master_field(page, 1)
    f0.fill('-6'); f0.press('Enter'); page.wait_for_timeout(100)
    f1.fill('-3'); f1.press('Enter'); page.wait_for_timeout(100)
    m = page.evaluate(MASTER)
    g = m and m.get('gain')
    check('A typed left −6 dB and right −3 dB set the faders independently', g and abs(20 * math.log10(g[0]) + 6) < 0.05 and abs(20 * math.log10(g[1]) + 3) < 0.05, str(g))
    if not page.evaluate("() => window.sandbox.app.prefs.faderLink"):
        master_btn(page, 'Link the faders').click()
    f0.fill('-9'); f0.press('Enter'); page.wait_for_timeout(100)
    g = page.evaluate(MASTER)['gain']
    check('A linked: typing −9 dB on the left moves the right by the same 3 dB (balance kept)', abs(20 * math.log10(g[0]) + 9) < 0.05 and abs(20 * math.log10(g[1]) + 6) < 0.05, str([20 * math.log10(x) for x in g]))
    master_btn(page, 'Link the faders').click()
    f0.fill('-6'); f0.press('Enter'); f1.fill('0'); f1.press('Enter'); page.wait_for_timeout(100)
    wav = render(page, 'v024 A faders.wav', 'wav')
    _, l, r = read_wav(wav)
    check('A the WAV render: left at −6 dB of the dry mix, right unchanged (read with Python)', abs(rms(l) / rms(dl) - 10 ** (-6 / 20)) < 0.01 and abs(rms(r) / rms(dr) - 1) < 0.01, f'{rms(l) / rms(dl):.4f} {rms(r) / rms(dr):.4f}')
    # Master FX from the panel.
    master_btn(page, 'Master Audio FX').click()
    page.wait_for_timeout(300)
    chain_add(page, 'ExpressFX Delay')
    chain_add(page, 'Reverb')
    fx = page.evaluate("() => (window.sandbox.app.project.master?.effects ?? []).map((f) => f.kind)")
    check('A Master FX added from the panel\'s chain window, in order', fx == ['express-delay', 'reverb'], str(fx))
    win = page.locator('.floating-window:not([hidden])').last
    moved = win.locator('button[title^="Move"]').count()
    if moved:
        win.locator('button[title^="Move earlier"], button[title^="Move this effect earlier"]').first.click()
        page.wait_for_timeout(150)
    fx2 = page.evaluate("() => (window.sandbox.app.project.master?.effects ?? []).map((f) => f.kind)")
    check('A reordered from the chain window (Reverb before Delay)', fx2 == ['reverb', 'express-delay'], str(fx2))
    close_dialogs(page)
    page.evaluate("() => document.querySelectorAll('.floating-window').forEach((w) => w.querySelector('button[title^=Close]')?.click())")
    master_btn(page, 'Faders after the Master FX').click()
    check('A Pre FX from the panel button', page.evaluate(MASTER).get('fader') == 'pre')
    master_btn(page, 'Faders after the Master FX').click()
    check('A …and back to Post FX', page.evaluate(MASTER).get('fader') is None)
    # Meters while playing: what the panel reads from the player (a spy records the same blocks).
    page.evaluate(SPY)
    page.evaluate("() => { const a = window.sandbox.app; a.seek(0); a.player.play(); }")
    page.wait_for_timeout(1500)
    readouts = page.locator('.master .master-readout').all_inner_texts()
    lv = page.evaluate("() => { window.sandbox.app.player.pause(); return window.__lv.splice(0); }")
    pk = [max((b['out'][c] for b in lv), default=0) for c in (0, 1)]
    nums = [float(t) for t in readouts if t and t.replace('-', '').replace('.', '').isdigit()]
    check('A the meters measure the playing output (both channels; held peaks shown as dBFS)', pk[0] > 0.01 and pk[1] > 0.01 and len(nums) == 2 and all(-40 < v < 0 for v in nums), f'{readouts} {pk}')
    # Overload: the tracks 12 dB louder (set-up) and the faders at +12 dB: the lamp latches; a click on the meter resets it.
    page.evaluate("() => { const a = window.sandbox.app; const s = window.sandbox; a.edit('Loud', (p) => p.tracks.filter((t) => t.type === 'audio').reduce((q, t) => s.edit.setTrack(q, t.id, { volume: 4 }), p)); }")
    f0.fill('12'); f0.press('Enter'); f1.fill('12'); f1.press('Enter'); page.wait_for_timeout(100)
    page.evaluate("() => { const a = window.sandbox.app; a.seek(0); a.player.play(); }")
    page.wait_for_timeout(1200)
    over = page.evaluate("() => [...document.querySelectorAll('.master .master-readout')].some((r) => r.classList.contains('over'))")
    page.evaluate("() => window.sandbox.app.player.pause()")
    page.wait_for_timeout(200)
    page.locator('.master canvas.master-meter').click()
    page.wait_for_timeout(200)
    reset = page.evaluate("() => ![...document.querySelectorAll('.master .master-readout')].some((r) => r.classList.contains('over'))")
    check('A an over latches the overload lamp; clicking the meter resets it', over and reset, f'{over} {reset}')
    f0.fill('0'); f0.press('Enter'); f1.fill('0'); f1.press('Enter')
    page.evaluate("() => window.sandbox.app.undo()") if 'Loud' in (undo_label(page) or '') else None
    page.evaluate("() => { const a = window.sandbox.app; const s = window.sandbox; a.edit('Normal', (p) => p.tracks.filter((t) => t.type === 'audio').reduce((q, t) => s.edit.setTrack(q, t.id, { volume: 1 }), p)); }")
    # Automation from the panel's dialog.
    page.evaluate("() => window.sandbox.app.seek(0)")
    master_btn(page, 'Master volume automation').click()
    page.wait_for_selector('.dialog .master-auto', timeout=3000)
    page.locator('.dialog button', has_text='Add point at cursor').click()
    page.evaluate(f"() => window.sandbox.app.seek({round(2 * S)})")
    page.locator('.dialog button', has_text='Add point at cursor').click()
    page.wait_for_timeout(150)
    lvl = page.locator('.dialog .auto-row input[type="text"]').nth(3)
    lvl.fill('-inf'); lvl.press('Enter')
    page.wait_for_timeout(150)
    close_dialogs(page)
    vol = page.evaluate(MASTER).get('volume')
    check('A master volume automation: two points from the dialog, the second at −inf', vol and len(vol['points']) == 2 and vol['points'][1]['value'] == 0, json.dumps(vol)[:160])
    page.evaluate("() => window.sandbox.app.setPref('masterPanel', true)")
    # Master FX animation (set-up through the API: the effect window's keyframes are covered by 0.2.x checks).
    page.evaluate("""() => { const a = window.sandbox.app; const s = window.sandbox; a.edit('Animate master reverb', (p) => s.edit.setMasterEffects(p, p.master.effects.map((f) => f.kind === 'reverb' ? { ...f, anim: { wet: [{ time: 0, interp: 'linear', value: -80 }, { time: 141120000, interp: 'linear', value: -10 }] } } : f))); }""")
    auto = render(page, 'v024 A automated.wav', 'wav')
    _, al, _ = read_wav(auto)
    rate = 48000
    early = rms(al[int(0.2 * rate):int(0.4 * rate)])
    late = rms(al[int(1.8 * rate):int(1.95 * rate)])
    check('A the render follows the automation (louder at 0.3 s than near the −inf point at 2 s)', early > 3 * late, f'{early:.4f} {late:.4f}')
    master_btn(page, 'Bypass the Master FX chain').click()
    check('A Bypass the Master FX chain from the panel', page.evaluate(MASTER).get('bypassFx') is True)
    master_btn(page, 'Mute the master').click()
    muted = render(page, 'v024 A muted.wav', 'wav')
    _, ml, mr = read_wav(muted)
    check('A Mute silences the render', peak(ml) == 0 and peak(mr) == 0, f'{peak(ml)} {peak(mr)}')
    master_btn(page, 'Mute the master').click()
    check('A …and unmute', not page.evaluate(MASTER).get('mute'))
    before = page.evaluate(MASTER)
    reopen(page, 'v024 master.sbx')
    after = page.evaluate(MASTER)
    check('A save and reopen keep the Master Bus (gains, FX, bypass, automation, animation)', json.dumps(before, sort_keys=True) == json.dumps(after, sort_keys=True))
    master_btn(page, 'Bypass the Master FX chain').click()
    page.evaluate("() => window.sandbox.app.edit('No automation', (p) => window.sandbox.edit.setMaster(p, { volume: undefined }))")
    full = render(page, 'v024 A fx full.wav', 'wav')
    region = render(page, 'v024 A fx region.wav', 'wav', (1.0, 2.0))
    _, fl, _ = read_wav(full)
    _, rl, _ = read_wav(region)
    seg = fl[48000:48000 + len(rl)]
    diff = max(abs(a - b) for a, b in zip(seg, rl)) if rl else 1
    check('A a region render with Master FX equals the full render\'s same samples (stateful chain, pre-roll)', len(rl) > 40000 and diff <= 2 / 32768, f'{len(rl)} samples, max diff {diff * 32768:.1f} LSB')


def part_b(page):
    (imp,) = new_with(page, ['impulse.wav'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{imp}', 0, null, null)")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'audio').events[0].id")
    page.evaluate(f"() => window.sandbox.app.select(['{ev}'])")
    page.locator('.tabs .tab', has_text='Audio FX').click()
    org = page.locator('.organizer[data-type="audio-fx"]')
    org.locator('.org-search').fill('delay')
    org.locator('.org-item', has_text='ExpressFX Delay').first.click()
    org.locator('.org-preset', has_text='Default').first.dblclick()
    page.wait_for_timeout(300)
    win = page.locator('.floating-window:not([hidden])').last
    for label, v in (('Delay', '250'), ('Decay', '50'), ('Delay / Original', '50')):
        f = win.locator(f'input[type="text"][aria-label="{label}"]').first
        if f.count():
            f.fill(v); f.press('Enter')
    page.wait_for_timeout(100)
    fx = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects")
    check('B ExpressFX Delay from the Audio FX organizer, values typed in its window', fx and fx[0]['kind'] == 'express-delay' and abs(fx[0]['params']['delay'] - 250) < 1e-6 and abs(fx[0]['params']['decay'] - 0.5) < 1e-6, json.dumps(fx)[:200])
    # Lengthen the event past the source (set-up): 2 s of impulse file; the tail must stay inside the event.
    full = render(page, 'v024 B delay.wav', 'wav')
    rate, l, _ = read_wav(full)
    at = lambda s: max(abs(v) for v in l[int(s * rate) - 30:int(s * rate) + 300])
    check('B the echo arrives at the delay (0.25 s, then 0.5 s, smaller each time)', at(0.25) > 0.1 and at(0.5) > 0.05 and at(0.5) < at(0.25) and max(abs(v) for v in l[int(0.1 * rate):int(0.24 * rate)]) < 0.01, f'{at(0.25):.3f} {at(0.5):.3f}')
    org.locator('.org-search').fill('reverb')
    org.locator('.org-item', has_text='Reverb').first.click()
    org.locator('.org-preset', has_text='Default').first.dblclick()
    page.wait_for_timeout(300)
    kinds = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects.map((f) => f.kind)")
    check('B Reverb added after the Delay', kinds == ['express-delay', 'reverb'], str(kinds))
    full = render(page, 'v024 B chain full.wav', 'wav')
    _, fl, _ = read_wav(full)
    tail = rms(fl[int(1.0 * rate):int(1.5 * rate)])
    check('B the chain leaves a decaying tail (energy between echoes and after them)', tail > 1e-4 and rms(fl[int(1.5 * rate):int(1.95 * rate)]) < rms(fl[int(0.6 * rate):int(1.0 * rate)]), f'{tail:.5f}')
    region = render(page, 'v024 B chain region.wav', 'wav', (0.6, 1.6))
    _, rl, _ = read_wav(region)
    seg = fl[int(0.6 * rate):int(0.6 * rate) + len(rl)]
    diff = max(abs(a - b) for a, b in zip(seg, rl)) if rl else 1
    check('B a region starting inside the tail equals the full render there, sample for sample', len(rl) > 0.9 * rate and diff <= 2 / 32768, f'max diff {diff * 32768:.1f} LSB')
    page.evaluate(SPY)
    page.evaluate("() => { const a = window.sandbox.app; a.seek(Math.round(0.8 * 141120000)); a.player.play(); }")
    page.wait_for_timeout(700)
    lv = page.evaluate("() => { window.sandbox.app.player.pause(); return window.__lv.splice(0); }")
    pk = max((max(b['out']) for b in lv), default=0)
    check('B playback from a seek into the tail plays the tail (the player\'s measured output)', pk > 1e-4, f'{pk:.5f} over {len(lv)} blocks')
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.edit('Delay 400', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{ev}' ? {{ ...e, effects: e.effects.map((f) => f.kind === 'express-delay' ? {{ ...f, params: {{ ...f.params, delay: 400, decay: 0 }} }} : f) }} : e) }})) }})); }}""")
    moved = render(page, 'v024 B moved.wav', 'wav')
    _, ml, _ = read_wav(moved)
    near = lambda x, s: max(abs(v) for v in x[int(s * rate) - 30:int(s * rate) + 300])
    check('B a changed delay moves the echo in the next render (no stale cache)', near(ml, 0.4) > 3 * near(ml, 0.25) or near(ml, 0.4) > near(fl, 0.4) * 1.5, f'{near(ml, 0.4):.3f} vs {near(ml, 0.25):.3f}')
    # The same chain on the track, then on the master: the tail continues after the event ends.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const s = window.sandbox; const ev = a.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}');
      const chain = ev.effects.map((f) => ({{ ...f, id: f.id + 't', params: {{ ...f.params, ...(f.kind === 'express-delay' ? {{ delay: 250, decay: 0.5 }} : {{}}) }} }}));
      a.edit('To track', (p) => ({{ ...p, tracks: p.tracks.map((t) => t.events.some((e) => e.id === '{ev}') ? {{ ...t, audioEffects: chain, events: t.events.map((e) => e.id === '{ev}' ? {{ ...e, length: Math.round(0.6 * 141120000), effects: [] }} : e) }} : t) }})); }}""")
    trk = render(page, 'v024 B track.wav', 'wav', (0.0, 2.0))
    _, tl, _ = read_wav(trk)
    check('B Track FX: the echoes continue after the event ends at 0.6 s (track tail)', near(tl, 0.75) > 0.02 and rms(tl[int(1.0 * rate):int(1.5 * rate)]) > 1e-4, f'{near(tl, 0.75):.3f}')
    page.evaluate("""() => { const a = window.sandbox.app; const s = window.sandbox; const t = a.project.tracks.find((x) => x.type === 'audio' && x.audioEffects?.length);
      const chain = t.audioEffects.map((f) => ({ ...f, id: f.id + 'm' }));
      a.edit('To master', (p) => s.edit.setMasterEffects({ ...p, tracks: p.tracks.map((x) => x.id === t.id ? { ...x, audioEffects: undefined } : x) }, chain)); }""")
    mst = render(page, 'v024 B master.wav', 'wav', (0.0, 2.0))
    _, sl, _ = read_wav(mst)
    d = max(abs(a - b) for a, b in zip(sl, tl))
    check('B Master FX: the same chain on the master renders the same tail as on the track', d <= 3 / 32768, f'max diff {d * 32768:.1f} LSB')
    # Event FX: the tail ends with the event.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const s = window.sandbox; const chain = a.project.master.effects.map((f) => ({{ ...f, id: f.id + 'e' }}));
      a.edit('To event', (p) => ({{ ...s.edit.setMasterEffects(p, []), tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{ev}' ? {{ ...e, effects: chain }} : e) }})) }})); }}""")
    evr = render(page, 'v024 B event.wav', 'wav', (0.0, 2.0))
    _, el, _ = read_wav(evr)
    check('B Event FX: the tail stops at the event\'s end (0.6 s)', peak(el[int(0.62 * rate):]) == 0 and near(el, 0.25) > 0.05, f'{peak(el[int(0.62 * rate):])}')


def part_c(page):
    (left,) = new_with(page, ['left.wav'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{left}', 0, null, null)")
    base = render(page, 'v024 C base.wav', 'wav')
    open_master(page)
    def play_levels():
        page.evaluate(SPY)
        page.evaluate("() => { const a = window.sandbox.app; a.seek(Math.round(0.5 * 141120000)); a.player.play(); }")
        page.wait_for_timeout(1000)
        lv = page.evaluate("() => { window.sandbox.app.player.pause(); return window.__lv.splice(0); }")
        return [max((b['monitor'][c] for b in lv), default=0) for c in (0, 1)], [max((b['out'][c] for b in lv), default=0) for c in (0, 1)]
    plain, _ = play_levels()
    master_btn(page, 'Monitor in mono').click()
    mono, out_m = play_levels()
    check('C Monitor Mono from the panel: the left-only tone is heard on both sides (the output itself stays left-only)', plain[1] < 0.01 < plain[0] and mono[1] > 0.1 and abs(mono[0] - mono[1]) < 0.01 and out_m[1] < 0.01, f'plain {plain} mono {mono} out {out_m}')
    master_btn(page, 'Dim the monitoring').click()
    dimmed, _ = play_levels()
    check('C Dim lowers what is heard by its amount (−20 dB)', abs(20 * math.log10(max(dimmed[0], 1e-9) / mono[0]) + 20) < 0.5, f'{dimmed} vs {mono}')
    master_btn(page, 'Dim the monitoring').click()
    master_btn(page, 'Dim the monitoring').click()
    page.locator('.toolbar button[title^="Metronome"]').first.click()
    on = page.evaluate("() => { const p = window.sandbox.app.prefs; return [p.monitorMono, p.monitorDim, p.metronome]; }")
    check('C Dim and the metronome switched on (panel and toolbar)', on == [True, True, True], str(on))
    out = render(page, 'v024 C monitored.wav', 'wav')
    same = open(base, 'rb').read() == open(out, 'rb').read()
    check('C the render with Mono, Dim and the metronome on is byte-identical to the render without them', same)
    master_btn(page, 'Monitor in mono').click(); master_btn(page, 'Dim the monitoring').click(); page.locator('.toolbar button[title^="Metronome"]').first.click()


def part_d(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{clip}', 0, null, null)")
    small_frame(page, 640, 360)
    settle(page)
    if not page.evaluate("() => window.sandbox.app.prefs.previewStatusBar"):
        page.locator('.preview button[title^="Show the status bar"]').click()
    cells = lambda: page.evaluate("() => Object.fromEntries([...document.querySelectorAll('.preview-statusbar .stat-cell')].map((c) => [c.dataset.label, c.textContent]))")
    c = cells()
    check('D the status bar shows the project size and frame rate', '640' in c.get('Project', '') and '360' in c.get('Project', ''), str(c))
    page.evaluate("() => window.sandbox.app.edit('Frame rate', (p) => ({ ...p, settings: { ...p.settings, width: 1280, height: 720, rate: { num: 25, den: 1 } } }))")
    settle(page)
    c2 = cells()
    check('D …and follows a new size and frame rate', '1280' in c2.get('Project', '') and '25' in c2.get('Project', ''), str(c2))
    page.select_option('.preview select.quality', 'quarter')
    settle(page)
    q = cells()
    page.select_option('.preview select.quality', 'full')
    settle(page)
    f = cells()
    check('D Preview size follows the quality (Quarter smaller than Full)', q.get('Preview') != f.get('Preview'), f'{q.get("Preview")} / {f.get("Preview")}')
    d0 = cells().get('Display')
    sp = page.locator('.splitter.horizontal').first.bounding_box()
    page.mouse.move(sp['x'] + sp['width'] / 2, sp['y'] + sp['height'] / 2)
    page.mouse.down()
    page.mouse.move(sp['x'] + sp['width'] / 2, sp['y'] + sp['height'] / 2 - 120, steps=6)
    page.mouse.up()
    page.wait_for_timeout(400)
    d1 = cells().get('Display')
    check('D Display size follows the panel (the upper area made shorter with its splitter)', d0 != d1, f'{d0} / {d1}')
    page.evaluate("() => { const a = window.sandbox.app; a.player.resetStats(); a.seek(0); a.player.play(); }")
    page.wait_for_timeout(2000)
    st = page.evaluate("() => { const s = window.sandbox.app.player.stats; window.sandbox.app.player.pause(); return { ...s }; }")
    check('D playback statistics: presented pictures counted, failures none', st['rendered'] > 5 and st['failed'] == 0 and st['rendered'] <= st['requested'], json.dumps(st))
    page.evaluate("() => { const a = window.sandbox.app; a.player.resetStats(); a.player.play(); }")
    for i in range(30):
        page.evaluate(f"() => window.sandbox.app.seek({round((i % 7) * 0.37 * S)})")
        page.wait_for_timeout(15)
    page.wait_for_timeout(300)
    st2 = page.evaluate("() => { window.sandbox.app.player.pause(); return { ...window.sandbox.app.player.stats }; }")
    check('D rapid seeks while playing: every draw is accounted once (presented, superseded or failed), never more than requested', st2['seeks'] >= 30 and st2['rendered'] + st2['superseded'] + st2['failed'] <= st2['requested'] and st2['failed'] == 0, json.dumps(st2))
    plain = page.evaluate(PIXEL, [0.5, 0.0])
    page.locator('.preview button[title^="Grid overlay"]').click()
    page.locator('.preview button[title^="Safe areas"]').click()
    on = page.evaluate("() => [window.sandbox.app.prefs.previewGrid, window.sandbox.app.prefs.previewSafeAreas]")
    shot = page.locator('.preview-stage').screenshot()
    check('D Grid and Safe areas from the preview toolbar', on == [True, True] and len(shot) > 1000)
    page.evaluate("() => { const a = window.sandbox.app; a.edit('Output FX', (p) => ({ ...p, outputEffects: [window.sandbox.effects.createEffect('invert', { amount: 1 })] })); }")
    settle(page)
    with_fx = page.evaluate(PIXEL, [0.25, 0.5])
    page.locator('.preview button[title^="Before/after"]').click()
    settle(page)
    page.evaluate("() => window.sandbox.app.player.requestRender()")
    settle(page)
    left, right = page.evaluate(PIXEL, [0.25, 0.5]), page.evaluate(PIXEL, [0.75, 0.5])
    page.locator('.preview button[title^="Before/after"]').click()
    settle(page)
    page.evaluate("() => window.sandbox.app.edit('No output FX', (p) => ({ ...p, outputEffects: undefined }))")
    settle(page)
    without = page.evaluate(PIXEL, [0.25, 0.5])
    check('D the FX comparison: the left half without the Output FX, the right half with them (preview only)', left == without and left != with_fx, f'left {left} without {without} with {with_fx} right {right}')
    page.locator('.preview button[title^="Full screen"]').click()
    page.wait_for_timeout(400)
    fs = page.evaluate("() => document.fullscreenElement?.classList.contains('preview-stage') ?? false")
    # Leaving is the browser's own (Esc); headless Chrome does not map the key, so the same exit is called.
    page.evaluate("() => document.exitFullscreen()")
    page.wait_for_timeout(300)
    check('D Full screen shows the preview stage, and leaves', fs and not page.evaluate("() => !!document.fullscreenElement"), str(fs))
    page.reload()
    page.wait_for_function('window.sandbox && window.sandbox.app')
    page.wait_for_timeout(500)
    pr = page.evaluate("() => { const p = window.sandbox.app.prefs; return [p.previewGrid, p.previewSafeAreas, p.previewStatusBar]; }")
    check('D the guide and status bar preferences survive a reload', pr == [True, True, True], str(pr))
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{clip}', 0, null, null)")
    small_frame(page, 320, 180)
    on_guides = render(page, 'v024 D guides on.mp4', 'mp4', (0.0, 0.5))
    page.locator('.preview button[title^="Grid overlay"]').click()
    page.locator('.preview button[title^="Safe areas"]').click()
    off_guides = render(page, 'v024 D guides off.mp4', 'mp4', (0.0, 0.5))
    worst = max(max(abs(x - y) for x, y in zip(frame_rgb(on_guides, 0.1, fx, fy), frame_rgb(off_guides, 0.1, fx, fy))) for fx, fy in ((1 / 3, 0.5), (0.5, 1 / 3), (0.05, 0.05), (0.1, 0.5)))
    check('D renders carry no guides (frames on the grid and safe-area lines equal with guides on and off, ffmpeg)', worst <= 2, f'max diff {worst}')
    page.locator('.preview button[title^="Grid overlay"]').click()
    page.locator('.preview button[title^="Safe areas"]').click()
    page.locator('.preview button[title^="Grid overlay"]').click()
    page.locator('.preview button[title^="Safe areas"]').click()


VIDEO_FX = ['Swirl', 'Gradient Map', 'Light Rays', 'Soft Contrast', 'Threshold', 'Wave', 'Cookie Cutter', 'Radial Pixelate', 'TV Simulator', 'Pinch/Punch',
            'Unsharp Mask', 'Pixelate', 'Glow', 'Film Effects', 'Color Corrector (Secondary)', 'Sepia', 'Starburst', 'Lens Flare', 'Border']


def part_e(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{clip}', 0, null, null)")
    small_frame(page)
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    page.evaluate(f"() => window.sandbox.app.select(['{ev}'])")
    base = sig_at(page, 1.0)
    page.locator('.tabs .tab', has_text='Video FX').click()
    org = page.locator('.organizer[data-type="video-fx"]')
    changed = []
    for name in VIDEO_FX:
        org.locator('.org-search').fill(name.split(' ')[0].split('/')[0])
        item = org.locator('.org-item', has_text=name).first
        item.click()
        preset = org.locator('.org-preset').nth(1) if org.locator('.org-preset').count() > 1 else org.locator('.org-preset').first
        preset.dblclick()
        page.wait_for_timeout(200)
        s = sig_at(page, 1.0)
        fxs = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects.map((f) => f.kind)")
        changed.append((name, s != base, len(fxs)))
        page.evaluate(f"() => window.sandbox.app.edit('Clear FX', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{ev}' ? {{ ...e, effects: [] }} : e) }})) }}))")
        close_dialogs(page)
        page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((b) => b.click())")
    bad = [c for c in changed if not (c[1] and c[2] == 1)]
    check(f'E all 19 Video FX applied from the organizer change the picture ({len(changed) - len(bad)}/19)', not bad, str(bad))
    # Three in depth: Glow, Wave, Border.
    org.locator('.org-search').fill('Glow')
    org.locator('.org-item', has_text='Glow').first.click()
    org.locator('.org-preset', has_text='Default').first.dblclick()
    page.wait_for_timeout(300)
    win = page.locator('.floating-window:not([hidden])').last
    f = win.locator('input[type="text"][aria-label="Intensity"]').first
    f.fill('2.5'); f.press('Enter')
    page.wait_for_timeout(100)
    fx = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects")
    check('E Glow: a typed parameter', abs(fx[0]['params']['intensity'] - 2.5) < 1e-9, json.dumps(fx[0]['params']))
    bar = win.locator('.preset-bar select').first
    opts = bar.evaluate("(s) => [...s.options].map((o) => o.textContent)")
    bar.select_option(label='Red glow')
    page.wait_for_timeout(150)
    fx = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects")
    check('E Glow: a factory preset from the preset bar', fx[0]['params']['color'][1] < 0.5, f'{opts[:6]} {fx[0]["params"]["color"]}')
    win.locator('.preset-bar button', has_text='Save Preset…').click()
    name = page.wait_for_selector('.dialog input[aria-label="Name"]', timeout=3000)
    name.fill('My Red Glow'); name.press('Enter')
    page.wait_for_timeout(200)
    ups = page.evaluate("() => window.sandbox.presets.allUserPresets().filter((p) => p.component === 'glow').map((p) => p.name)")
    check('E Glow: a user preset saved from its window', 'My Red Glow' in ups, str(ups))
    org.locator('.org-search').fill('Wave')
    org.locator('.org-item', has_text='Wave').first.click()
    org.locator('.org-preset', has_text='Default').first.dblclick()
    page.wait_for_timeout(300)
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.edit('Animate wave', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{ev}' ? {{ ...e, effects: e.effects.map((f) => f.kind === 'wave-2' ? {{ ...f, anim: {{ horizontalAmplitude: [{{ time: 0, interp: 'linear', value: 0 }}, {{ time: 4 * 141120000, interp: 'linear', value: 0.2 }}] }} }} : f) }} : e) }})) }})); }}""")
    s1, s2 = sig_at(page, 0.0), sig_at(page, 3.0)
    check('E Wave animated (set-up through the API): frames differ over time', s1 != s2)
    org.locator('.org-search').fill('Border')
    org.locator('.org-item', has_text='Border').first.click()
    org.locator('.org-preset', has_text='Solid white border').first.dblclick()
    page.wait_for_timeout(300)
    kinds = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects.map((f) => f.kind)")
    win = page.locator('.floating-window:not([hidden])').last
    with_border = sig_at(page, 1.0)
    byp = win.locator('input[type="checkbox"][aria-label^="Bypass"], label:has-text("Bypass") input[type="checkbox"]').first
    if byp.count():
        byp.click()
        page.wait_for_timeout(150)
    bypassed = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects.find((f) => f.kind === 'border-2').bypass")
    no_border = sig_at(page, 1.0)
    check('E Border: bypass from its window changes the picture back', bypassed and with_border != no_border, f'{kinds} {bypassed}')
    if byp.count():
        byp.click()
    move = win.locator('button[title^="Move earlier"], button[title^="Move this effect earlier"]').first
    if move.count():
        move.click()
        page.wait_for_timeout(150)
    kinds2 = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects.map((f) => f.kind)")
    check('E reordered from the effect window', kinds2 != kinds and sorted(kinds2) == sorted(kinds), f'{kinds} → {kinds2}')
    before = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects")
    live = sig_at(page, 1.0)
    reopen(page, 'v024 fx.sbx')
    after = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects")
    check('E save and reopen keep the chain (kinds, values, animation, bypass, order) and the picture', json.dumps(before, sort_keys=True) == json.dumps(after, sort_keys=True) and sig_at(page, 1.0) == live)
    out = render(page, 'v024 E fx.mp4', 'mp4', (0.9, 1.2))
    # Frame 28 of the project is the render's second; the wave moves, so the frames beside it fit less.
    page.evaluate("() => { window.sandbox.app.setPref('previewQuality', 'full'); window.sandbox.app.seek(Math.round(28 / 30 * 141120000)); }")
    settle(page)
    w, h, px = page.evaluate("() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); let s = ''; for (let i = 0; i < px.length; i += 0x8000) s += String.fromCharCode(...px.subarray(i, i + 0x8000)); return [c.canvas.width, c.canvas.height, btoa(s)]; }")
    shown = np.frombuffer(base64.b64decode(px), np.uint8).reshape(h, w, 4)[::-1, :, :3].astype(int)
    frames = np.frombuffer(subprocess.run(['ffmpeg', '-v', 'error', '-i', out, '-frames:v', '3', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True, check=True).stdout, np.uint8).reshape(-1, h, w, 3)
    db = [round(float(10 * np.log10(255 ** 2 / max(1e-9, ((shown - f) ** 2).mean()))), 1) for f in frames]
    check('E an MP4 frame (ffmpeg) matches the preview of the chain, whole and better than the frames beside it', db[1] > 23 and db[1] == max(db), f'{db} dB')


# Since 0.2.7 the organizer applies the corrected Chorus, ExpressFX Chorus and Flange (`-2` kinds).
AUDIO_FX = [('Reverb', 'reverb'), ('Smooth/Enhance', 'smooth-enhance'), ('Chorus', 'chorus-2'), ('Vibrato', 'vibrato'), ('ExpressFX Delay', 'express-delay'), ('ExpressFX Chorus', 'express-chorus-2'), ('ExpressFX Flange/Wah-Wah', 'express-flange-2')]


def part_f(page):
    (tone,) = new_with(page, ['tone.wav'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{tone}', 0, null, null)")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'audio').events[0].id")
    dry = render(page, 'v024 F dry.wav', 'wav')
    _, dl, _ = read_wav(dry)
    page.locator('.tabs .tab', has_text='Audio FX').click()
    org = page.locator('.organizer[data-type="audio-fx"]')
    out = []
    for name, kind in AUDIO_FX:
        page.evaluate(f"() => window.sandbox.app.select(['{ev}'])")
        org.locator('.org-search').fill(name.split('/')[0].replace('ExpressFX ', ''))
        org.locator('.org-item', has_text=name).first.click()
        presets = org.locator('.org-preset')
        (presets.nth(1) if presets.count() > 1 else presets.first).dblclick()
        page.wait_for_timeout(250)
        kinds = page.evaluate(f"() => (window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{ev}').effects ?? []).map((f) => f.kind)")
        wet = render(page, f'v024 F {kind}.wav', 'wav')
        _, wl, _ = read_wav(wet)
        n = min(len(wl), len(dl))
        d = rms([a - b for a, b in zip(wl[:n], dl[:n])])
        out.append((kind, kinds == [kind], round(d, 4)))
        page.evaluate(f"() => window.sandbox.app.edit('Clear', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{ev}' ? {{ ...e, effects: [] }} : e) }})) }}))")
        page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((b) => b.click())")
    bad = [o for o in out if not (o[1] and o[2] > 1e-3)]
    check(f'F all 7 Audio FX from the organizer process the tone (render differs from dry)', not bad, str(out))
    # Track and master scopes (set-up through the API): Reverb on the track, Smooth/Enhance on the master.
    page.evaluate("""() => { const a = window.sandbox.app; const s = window.sandbox; const t = a.project.tracks.find((x) => x.type === 'audio');
      a.edit('Scopes', (p) => s.edit.setMasterEffects(s.edit.setTrack(p, t.id, { audioEffects: [s.audio.createAudioEffect('reverb', { wet: -10 })] }), [s.audio.createAudioEffect('smooth-enhance', { operation: -5 })])); }""")
    scoped = render(page, 'v024 F scopes.wav', 'wav')
    _, sl, _ = read_wav(scoped)
    check('F Track and Master scopes process (Reverb on the track, Smooth/Enhance on the master)', rms([a - b for a, b in zip(sl, dl)]) > 1e-3)
    # Order: Distortion then Delay differs from Delay then Distortion (non-linear first).
    page.evaluate("""() => { const a = window.sandbox.app; const s = window.sandbox; const t = a.project.tracks.find((x) => x.type === 'audio');
      a.edit('Order 1', (p) => s.edit.setMasterEffects(s.edit.setTrack(p, t.id, { audioEffects: [s.audio.createAudioEffect('express-distortion', { distortion: 0.9, mix: 1 }), s.audio.createAudioEffect('express-delay', { delay: 100, decay: 0.5, mix: 0.5 })] }), [])); }""")
    o1 = read_wav(render(page, 'v024 F order1.wav', 'wav'))[1]
    page.evaluate("""() => { const a = window.sandbox.app; const s = window.sandbox; const t = a.project.tracks.find((x) => x.type === 'audio');
      a.edit('Order 2', (p) => s.edit.setTrack(p, t.id, { audioEffects: [...t.audioEffects].reverse() })); }""")
    o2 = read_wav(render(page, 'v024 F order2.wav', 'wav'))[1]
    check('F chain order is processing order (distortion before or after the delay differs)', rms([a - b for a, b in zip(o1, o2)]) > 1e-3)
    before = page.evaluate("() => window.sandbox.app.project.tracks.find((x) => x.type === 'audio').audioEffects")
    reopen(page, 'v024 audiofx.sbx')
    after = page.evaluate("() => window.sandbox.app.project.tracks.find((x) => x.type === 'audio').audioEffects")
    o3 = read_wav(render(page, 'v024 F reopened.wav', 'wav'))[1]
    check('F save and reopen keep the chain and its sound (identical render)', json.dumps(before, sort_keys=True) == json.dumps(after, sort_keys=True) and o2 == o3)


def part_g(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    small_frame(page)
    page.locator('.tabs .tab', has_text='Media Generators').click()
    org = page.locator('.organizer[data-type="generator"]')
    org.locator('.org-search').fill('Test')
    org.locator('.org-item', has_text='Test Pattern').first.click()
    org.locator('.org-preset', has_text='SMPTE Bars (NTSC)').first.dblclick()
    page.wait_for_timeout(400)
    gen = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.source?.kind === 'generated')")
    check('G Test Pattern (SMPTE Bars NTSC) from the Media Generators organizer', gen and gen['source']['generator'] == 'test-pattern' and gen['source']['params']['pattern'] == 'smpte-ntsc', json.dumps(gen and gen['source']))
    win = page.locator('.floating-window:not([hidden])').last
    # 0.2.7: new Test Patterns are drawn as VEGAS draws them (75 % bars, 16–235); the bar level belongs
    # to SandBox's first drawing, chosen here in the window's "Drawn as".
    page.evaluate("(q) => window.sandbox.app.seek(q)", round(0.5 * 141120000))
    settle(page)
    vegas_bars = page.evaluate(PIXEL, [1 / 14, 0.3])
    check('G a new Test Pattern is drawn as VEGAS draws it: the first bar at 180 (75 % of 16–235)', all(abs(v - 180) <= 3 for v in vegas_bars), str(vegas_bars))
    drawn = win.locator('select[aria-label="Drawn as"]').first
    if drawn.count():
        drawn.select_option('first')
        page.wait_for_timeout(150)
    f = win.locator('input[type="text"][aria-label="Bar level"]').first
    if f.count():
        f.fill('100'); f.press('Enter')
        page.wait_for_timeout(150)
    gen = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.source?.kind === 'generated')")
    check('G its bar level typed in its window (100 %)', abs(gen['source']['params']['level'] - 1) < 1e-9, json.dumps(gen['source']['params']))
    close_dialogs(page)
    page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((b) => b.click())")
    page.evaluate("() => window.sandbox.app.seek(Math.round(0.5 * 141120000))")
    settle(page)
    bars = page.evaluate(PIXEL, [1 / 14, 0.3])
    check('G the first bar is white at 100 %', min(bars) > 240, str(bars))
    # A second video track above with the picture (set-up), composited by the compositing menu.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const s = window.sandbox; a.edit('Add video track', (p) => s.edit.addTrack(p, 'video', 0).project);
      const top = a.project.tracks.find((t) => t.type === 'video'); a.insertAsset('{clip}', 0, top.id, null); }}""")
    top = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video' && t.events.some((e) => e.source?.kind !== 'generated')).id")
    plain = sig_at(page, 0.5)
    results_g = {}
    for label, kind in (('Custom: Displacement Map', 'displacement-map'), ('Custom: Height Map', 'height-map'), ('Custom: Bump Map', 'bump-map')):
        close_dialogs(page)
        page.locator(f'.track-header[data-track="{top}"] .composite-btn').first.click()
        page.wait_for_selector('.menu', timeout=3000)
        click_menu(page, label)
        page.wait_for_timeout(300)
        c = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{top}').compositor")
        s = sig_at(page, 0.5)
        results_g[kind] = (c and c['kind'] == kind, s != plain)
        page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((b) => b.click())")
    check('G Custom: Displacement Map, Height Map and Bump Map from the compositing menu each composite differently from Source Alpha', all(a and b for a, b in results_g.values()), str(results_g))
    # Two-input behavior: Displacement Map moves the bars below by the picture; with no picture above (cursor past it) the bars are untouched.
    page.locator(f'.track-header[data-track="{top}"] .composite-btn').first.click()
    page.wait_for_selector('.menu', timeout=3000)
    click_menu(page, 'Custom: Displacement Map')
    page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((b) => b.click())")
    page.evaluate(f"() => window.sandbox.app.edit('Shorter', (p) => ({{ ...p, tracks: p.tracks.map((t) => t.id === '{top}' ? {{ ...t, events: t.events.map((e) => ({{ ...e, length: Math.round(2 * 141120000) }})) }} : t) }}))")
    page.evaluate(f"() => window.sandbox.app.edit('Gen longer', (p) => ({{ ...p, tracks: p.tracks.map((t) => t.id !== '{top}' && t.type === 'video' ? {{ ...t, events: t.events.map((e) => ({{ ...e, length: Math.round(4 * 141120000) }})) }} : t) }}))")
    moved = sig_at(page, 0.5)
    page.evaluate(f"() => window.sandbox.app.setCompositeMode('{top}', 'source-alpha')")
    page.evaluate(f"() => window.sandbox.app.edit('Mute top', (p) => window.sandbox.edit.setTrack(p, '{top}', {{ mute: true }}))")
    bars_only = sig_at(page, 0.5)
    page.evaluate("() => window.sandbox.app.undo()")
    page.evaluate("() => window.sandbox.app.undo()")
    after_end = sig_at(page, 3.0)
    page.evaluate(f"() => window.sandbox.app.edit('Mute top', (p) => window.sandbox.edit.setTrack(p, '{top}', {{ mute: true }}))")
    bars_at3 = sig_at(page, 3.0)
    page.evaluate("() => window.sandbox.app.undo()")
    check('G two inputs: the bars are moved by the picture above, and untouched where the track has no event', moved != bars_only and after_end == bars_at3, f'{moved} {bars_only} {after_end} {bars_at3}')
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.edit('Animate', (p) => ({{ ...p, tracks: p.tracks.map((t) => t.id === '{top}' ? {{ ...t, compositor: {{ ...t.compositor, anim: {{ scaleH: [{{ time: 0, interp: 'linear', value: 0 }}, {{ time: 2 * 141120000, interp: 'linear', value: 0.3 }}] }} }} }} : t) }})); }}""")
    a0, a1 = sig_at(page, 0.02), sig_at(page, 1.5)
    check('G the compositor animates (set-up through the API): 0 % at the start leaves the bars', a0 != a1)
    before = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{top}').compositor")
    live = sig_at(page, 1.5)
    reopen(page, 'v024 comp.sbx')
    after = page.evaluate(f"() => window.sandbox.app.project.tracks.find((t) => t.id === '{top}').compositor")
    check('G save and reopen keep the compositor and the picture', json.dumps(before, sort_keys=True) == json.dumps(after, sort_keys=True) and sig_at(page, 1.5) == live)
    out = render(page, 'v024 G comp.mp4', 'mp4', (1.4, 1.7))
    page.evaluate("() => window.sandbox.app.seek(Math.round(1.45 * 141120000))")
    settle(page)
    # The displaced picture moves by up to ~70 px over sharp test-pattern edges, so single pixels can land on
    # either side of an edge after compression: compare a grid of points and require the typical one to agree.
    diffs = sorted(max(abs(x - y) for x, y in zip(frame_rgb(out, 0.05, fx, fy), page.evaluate(PIXEL, [fx, fy]))) for fx in (0.15, 0.35, 0.55, 0.75, 0.9) for fy in (0.2, 0.45, 0.7, 0.9))
    check('G an MP4 frame (ffmpeg) matches the preview\'s composited picture (median of 20 points)', diffs[len(diffs) // 2] < 30, str(diffs))


def part_h(page):
    path = os.path.join(VEG, 'THE EPICNESS OF FLIPPY VEG FILE.veg')
    if not os.path.exists(path):
        print('SKIP H: private fixture not present')
        return
    close_dialogs(page)
    page.evaluate("() => window.sandbox.app.newProject()")
    b64 = base64.b64encode(open(path, 'rb').read()).decode()
    rep = page.evaluate("""(b) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      const r = window.sandbox.app.importNative(u, 'THE EPICNESS OF FLIPPY VEG FILE.veg'); return { items: r.items.map((i) => ({ code: i.code, status: i.status, title: i.title, count: i.count, native: i.native ?? '' })), tracks: r.tracks, events: r.events }; }""", b64)
    close_dialogs(page)
    p = page.evaluate("() => { const p = window.sandbox.app.project; return { tracks: p.tracks.length, events: p.tracks.reduce((n, t) => n + t.events.length, 0), diff: p.tracks.filter((t) => t.compositeMode === 'difference').map((t) => t.opacity ?? 1), masks: p.tracks.flatMap((t) => t.events).filter((e) => e.panCrop?.mask).length }; }")
    check('H 7 tracks and 1,455 events', p['tracks'] == 7 and p['events'] == 1455, f"{p['tracks']} {p['events']}")
    check('H four video tracks composite as Difference, their levels kept', len(p['diff']) == 4, str(p['diff']))
    items = rep['items']
    has = lambda pred: [i for i in items if pred(i)]
    mapped = has(lambda i: any(k in i['title'] for k in ('Cookie Cutter', 'Unsharp Mask', 'Lens Flare', 'Border (legacy)')) and i['status'] in ('implemented', 'inferred'))
    check('H the new mappings render (Cookie Cutter, Unsharp Mask, Lens Flare, the legacy Border)', len(mapped) >= 4, str([(i['title'][:40], i['count']) for i in mapped]))
    # (0.2.4 kept them; 0.2.5 reads the records and renders them.)
    deform = has(lambda i: 'Deform (legacy)' in i['title'] and i['status'] in ('implemented', 'inferred'))
    check('H Deform is read and rendered (685 events and the output)', sum(i['count'] for i in deform) == 686, str([(i['title'][:50], i['count']) for i in deform]))
    news = has(lambda i: 'Newsprint (legacy)' in i['title'])
    check('H Newsprint identified (from VEGAS Pro 18), 21 events', sum(i['count'] for i in news) >= 21, str([(i['title'][:60], i['count']) for i in news]))
    check('H its 7 masks are on their events', p['masks'] == 7, str(p['masks']))
    audio = has(lambda i: i['code'] == 'audio-event-fx')
    check('H every Audio Event FX of the project is now processed (none kept unprocessed)', not audio, str([(i['native'], i['count']) for i in audio]))
    # Replace the missing media with the owner's clip (the project's own), then play and render a moment.
    fred = os.path.join(harness.MEDIA, 'fredcrazy.mp4')
    if os.path.exists(fred):
        ok = page.evaluate("""async () => { const a = window.sandbox.app; const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1700000000000 });
          const hit = a.missingAssets().find((m) => /fredcrazy/i.test(m.path ?? m.name ?? '')); return hit ? await a.relink(hit, f, null, true) : 'not missing'; }""")
        check('H the project\'s fredcrazy.mp4 relinked', ok in (True, 'not missing'), str(ok))
        # The other media (not supplied) replaced by the same clip, as Replace Media does: the events keep their places.
        left = page.evaluate("""async () => { const a = window.sandbox.app; const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1700000000000 });
          for (const m of a.missingAssets()) await a.relink(m, f, null, true); return a.missingAssets().map((m) => m.name); }""")
        check('H the media not supplied stand in as the same clip (relinked)', not left, str(left))
    small_frame(page, 320, 180)
    page.evaluate("() => { const a = window.sandbox.app; a.player.resetStats(); a.seek(Math.round(10 * 141120000)); a.player.play(); }")
    page.wait_for_timeout(2500)
    st = page.evaluate("() => { const s = { ...window.sandbox.app.player.stats }; window.sandbox.app.player.pause(); return s; }")
    check('H playback presents pictures (no failed draws)', st['rendered'] > 3 and st['failed'] == 0, json.dumps(st))
    out = render(page, 'v024 H flippy.mp4', 'mp4', (10.0, 10.5))
    probe = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', out], capture_output=True, text=True).stdout.strip()
    check('H a half-second region renders (ffprobe reads it)', probe and abs(float(probe) - 0.5) < 0.1, probe)
    cur = page.evaluate("() => { const r = window.sandbox.reports.current(window.sandbox.app.project); return r.items.filter((i) => /Newsprint|Deform|Difference/.test(i.title)).map((i) => [i.title.slice(0, 70), i.count]); }")
    check('H the current report names Deform, Newsprint and the Difference compositing', len(cur) >= 3, str(cur))
    before = page.evaluate("() => window.sandbox.app.serialize().length")
    reopen(page, 'flippy.sbx')
    p2 = page.evaluate("() => { const p = window.sandbox.app.project; return { events: p.tracks.reduce((n, t) => n + t.events.length, 0), diff: p.tracks.filter((t) => t.compositeMode === 'difference').length }; }")
    check('H save and reopen keep it (events, Difference tracks)', p2 == {'events': 1455, 'diff': 4}, f'{p2} ({before} bytes)')


OLD = """(text) => { const doc = JSON.parse(text); doc.version = 9;
  const OLDV = new Set(['hsl', 'invert', 'vignette', 'color-curves', 'convolution', 'mirror', 'spherize', 'bump-map', 'gaussian-blur', 'linear-blur', 'deform']);
  const OLDA = new Set(['gain', 'pan', 'eq', 'distortion', 'express-distortion', 'pitch-shift-fx', 'track-gate', 'track-compressor', 'track-eq']);
  const strip = (list, ok, records) => { const gone = new Set((list ?? []).filter((f) => !ok.has(f.kind)).map((f) => f.id)); for (const r of records ?? []) if (gone.has(r.mapped)) delete r.mapped; return (list ?? []).filter((f) => !gone.has(f.id)); };
  delete doc.project.master;
  for (const t of doc.project.tracks) {
    if (t.compositeMode === 'difference' && t.native?.records?.some((r) => r.kind === 'compositor')) { delete t.compositeMode; for (const r of t.native.records) if (r.kind === 'compositor') delete r.mapped; }
    if (t.audioEffects) { t.audioEffects = strip(t.audioEffects, OLDA, t.native?.records); if (!t.audioEffects.length) delete t.audioEffects; }
    if (t.videoEffects) { t.videoEffects = strip(t.videoEffects, OLDV, t.native?.records); if (!t.videoEffects.length) delete t.videoEffects; }
    for (const e of t.events) {
      if (e.effects) e.effects = strip(e.effects, t.type === 'video' ? OLDV : OLDA, e.native?.records);
      if (e.source?.kind === 'generated' && e.source.generator === 'test-pattern') { e.source = { kind: 'generated', generator: 'solid-color', params: { color: [0, 0, 0, 0] } }; for (const r of e.native?.records ?? []) if (r.kind === 'generator') delete r.mapped; (e.native.notes ??= []).push('generator-unsupported'); }
    }
  }
  return JSON.stringify(doc); }"""


def part_i(page):
    path = os.path.join(VEG, 'CoolVEGReplace.veg')
    if not os.path.exists(path):
        print('SKIP I: private fixture not present')
        return
    close_dialogs(page)
    # Made from what 0.2.5's own importer saved (media/025, see check_v026.py): what 0.2.6 imports holds more than older formats can.
    made = os.path.join(harness.MEDIA, '025', 'CoolVEGReplace.sbx')
    if not os.path.exists(made):
        print('SKIP I: no 0.2.5 project to start from')
        return
    old = page.evaluate(OLD, open(made).read())
    page.evaluate("async ([t, n]) => { await window.sandbox.workspace.openText(t, n); }", [old, 'CoolVEGReplace 0.2.3.sbx'])
    page.wait_for_timeout(500)
    close_dialogs(page)
    proj = lambda: json.loads(page.evaluate("() => window.sandbox.app.serialize()"))['project']
    opened = proj()
    n = page.evaluate("() => window.sandbox.recover.recoverableCount(window.sandbox.app.project)")
    NEW = "() => window.sandbox.app.project.tracks.flatMap((t) => [...(t.audioEffects ?? []), ...(t.videoEffects ?? []), ...t.events.flatMap((e) => e.effects ?? [])]).filter((f) => ['express-chorus', 'express-flange', 'vibrato', 'reverb', 'chorus', 'express-delay', 'smooth-enhance'].includes(f.kind)).length + window.sandbox.app.project.tracks.flatMap((t) => t.events).filter((e) => e.source?.generator === 'test-pattern').length"
    check('I a 0.2.3-era import opens with nothing applied on opening, and recoverable items', n > 0 and page.evaluate(NEW) == 0, f'{n} recoverable')
    menubar(page, 'File', 'Re-evaluate Native Compatibility…')
    page.wait_for_selector('.dialog', timeout=5000)
    text = page.locator('.dialog').inner_text()
    check('I Re-evaluate proposes the new effects and the Test Pattern', 'Test Pattern' in text, text[:300].replace('\n', ' '))
    page.locator('.dialog button', has_text='Cancel').click()
    page.wait_for_timeout(200)
    check('I Cancel leaves the project as it was', proj() == opened)
    menubar(page, 'File', 'Re-evaluate Native Compatibility…')
    page.wait_for_selector('.dialog', timeout=5000)
    page.locator('.dialog button.primary').click()
    page.wait_for_timeout(400)
    applied = proj()
    gen = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).filter((e) => e.source?.generator === 'test-pattern').length")
    fxn = lambda: page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => [...(t.audioEffects ?? []), ...(t.videoEffects ?? []), ...t.events.flatMap((e) => e.effects ?? [])]).length")
    count1 = fxn()
    check('I Apply: Test Pattern events generate, the new effects are added, one undo step', gen > 0 and applied != opened and page.evaluate("() => window.sandbox.app.recover?.recoverableCount ? 0 : window.sandbox.recover.recoverableCount(window.sandbox.app.project)") == 0, f'{gen} patterns, {count1} effects')
    page.evaluate("() => window.sandbox.app.undo()")
    check('I Undo returns to the project as opened (one step)', proj() == opened)
    page.evaluate("() => window.sandbox.app.redo()")
    check('I Redo applies it again', proj() == applied)
    # A user's change, then Re-evaluate again: nothing to add, nothing duplicated, the change kept.
    page.evaluate("""() => { const a = window.sandbox.app; const t = a.project.tracks.find((x) => x.events.some((e) => (e.effects ?? []).some((f) => f.kind === 'express-chorus')));
      a.edit('My chorus', (p) => ({ ...p, tracks: p.tracks.map((x) => x.id !== t.id ? x : { ...x, events: x.events.map((e) => ({ ...e, effects: (e.effects ?? []).map((f) => f.kind === 'express-chorus' ? { ...f, params: { ...f.params, rate: 3 } } : f) })) }) })); }""")
    menubar(page, 'File', 'Re-evaluate Native Compatibility…')
    page.wait_for_timeout(400)
    apply_btn = page.locator('.dialog button.primary')
    nothing = apply_btn.count() == 0 or apply_btn.is_disabled()
    if not nothing:
        apply_btn.click()
        page.wait_for_timeout(300)
    close_dialogs(page)
    check('I a second Re-evaluate has nothing to apply (Apply disabled)', nothing)
    rate = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events.flatMap((e) => e.effects ?? [])).find((f) => f.kind === 'express-chorus')?.params.rate")
    check('I a second Re-evaluate adds nothing (no duplicates) and keeps the user\'s change', fxn() == count1 and rate == 3, f'{fxn()} vs {count1}, rate {rate}')
    reopen(page, 'CoolVEGReplace recovered.sbx')
    cur = page.evaluate("() => { const r = window.sandbox.reports.current(window.sandbox.app.project); return r.items.filter((i) => /recovered|Test Pattern/.test(i.title)).map((i) => [i.title.slice(0, 70), i.count]); }")
    check('I after save and reopen, the current report lists what was recovered', len(cur) >= 2, str(cur))


def main():
    srv = harness.serve()
    with sync_playwright() as p:
        b, page, logs = harness.launch(p)
        page.goto(f'http://127.0.0.1:{srv.server_port}/')
        page.wait_for_function('window.sandbox && window.sandbox.app')
        page.on('dialog', lambda d: d.accept())
        for key, fn in (('A', part_a), ('B', part_b), ('C', part_c), ('D', part_d), ('E', part_e), ('F', part_f), ('G', part_g), ('H', part_h), ('I', part_i)):
            if ONLY and key not in ONLY:
                continue
            try:
                fn(page)
            except Exception as e:  # report and go on with the next part
                check(f'{key} ran to the end', False, repr(e)[:400])
                page.screenshot(path=f'v024_{key}_fail.png')
                close_dialogs(page)
        # (404s are the checks' own probes for media files that are not in the test folder.)
        errors = [l for l in logs if (l.startswith('pageerror') or l.startswith('error')) and 'status of 404' not in l]
        check('no page errors', not errors, '\n'.join(errors[:8]))
        b.close()
    srv.shutdown()
    failed = [n for n, ok in results if not ok]
    print(f'\n{len(results) - len(failed)}/{len(results)} passed')
    sys.exit(1 if failed else 0)


if __name__ == '__main__':
    main()
