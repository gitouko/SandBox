"""Checks 0.2.1 in the built app (real Chrome), through the interface where the feature has one.

Part A: Event FX, Pan/Crop and Properties of an event inside a crossfade (the head buttons and the
        context menu reach it; the transition stays reachable too).
Part B: playback rate and reverse from Event Properties and the context menu: the source at the
        event's start never moves, reversing twice restores the event exactly, Normal Speed keeps
        the source anchor, Ctrl+drag of an edge stretches (rate = source span / new length), undo,
        save and reopen keep everything.
Part C: Audio Event FX: added from the Audio FX organizer onto the selected audio event (the chain
        window opens), Distortion changes the mix, Pitch Shift without Preserve duration doubles the
        frequency within the event, with Preserve duration too (prepared ahead), the WAV render
        equals the mix with the event chain, and Bypass All Audio FX bypasses event chains.
Part D: Project Media: two entries reading one file (after Replace Media from the panel's menu)
        group under the file in the Grouped view, stand alone in the Individual view (the choice is
        remembered), keep their own names, and Media FX belong to one entry only.
Part E: decimal frame rates typed in Project Properties (29.97, 23.5, 239.99, 240; 241 refused):
        stepping a frame lands on frame boundaries round(n × 141120000 × den / num).
Part F: the five new video effects from the Video FX organizer on a real clip, and Color Curves'
        curve editor (drag a point, type a value).
Part G: the owner's VEGAS projects (skipped when absent): imported, the new effects carried with
        their records kept and marked, nothing left to re-evaluate, the JSON report exported without
        folder names; on a 0.2.0-style copy (carried effects removed, records unmarked),
        File › Re-evaluate Native Compatibility brings them back in one undo step.

Usage: python3 tests/e2e/check_v021.py [--only=A|B|C|D|E|F|G]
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


def wait(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=60000)
    page.wait_for_timeout(100)


MEAN = """() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return s / (px.length / 4) / 3; }"""
PIXEL = """([fx, fy]) => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height;
  const x = Math.min(w - 1, Math.floor(w * fx)), y = Math.min(h - 1, Math.floor(h * fy)); const i = ((h - 1 - y) * w + x) * 4; return [px[i], px[i + 1], px[i + 2]]; }"""
# The mix with the app's caches (event FX prepared as playback and export prepare them).
MIX = """async ([start, n, fx]) => { const a = window.sandbox.app; const p = a.project; const sr = p.settings.sampleRate; const tps = 141120000 / sr;
  const { mixInto, neededAudio } = window.sandbox.mixer;
  await Promise.all(neededAudio(p, a.pcm, start * tps, (start + n) * tps).map((r) => a.pcm.load(r.assetId, r.i0, r.i1)));
  await a.pitchRuns.prepare(p, start * tps, (start + n) * tps, true);
  if (fx) await a.eventFx.prepare(p, a.pcm, a.pitchRuns, start * tps, (start + n) * tps, true);
  const l = new Float32Array(n), r = new Float32Array(n); const missing = mixInto(p, a.pcm, start, n, l, r, a.pitchRuns, fx ? a.eventFx : null);
  let s = 0, z = 0; for (let i = 0; i < n; i++) { s += l[i] * l[i]; if (i && (l[i - 1] < 0) !== (l[i] < 0)) z++; }
  return { missing, rms: Math.sqrt(s / n), hz: z / 2 / (n / sr) }; }"""
EVENTS = "() => window.sandbox.app.project.tracks.flatMap((t) => t.events)"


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


def click_menu(page, label):
    """Clicks the menu item whose label is exactly `label` (or starts with it, for items with a count)."""
    ok = page.evaluate("""(l) => { const items = [...document.querySelectorAll('.menu .menu-item')];
      const it = items.find((b) => b.querySelector('.menu-label')?.textContent === l) ?? items.find((b) => b.querySelector('.menu-label')?.textContent.startsWith(l));
      if (!it) return false; it.click(); return true; }""", label)
    if not ok:
        raise RuntimeError(f'no menu item {label!r}: {menu_labels(page)}')


def new_with(page, names):
    close_dialogs(page)
    page.evaluate("() => window.sandbox.app.newProject()")
    return page.evaluate(harness.IMPORT_JS, names)


def part_a(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.insertAsset('{clip}', 0, null, null); a.insertAsset('{clip}', 3 * 141120000, null, null); }}""")
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(14)")
    vids = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events.map((e) => ({ id: e.id, start: e.start }))")
    second = vids[1]['id']
    overl = page.evaluate(f"""() => {{ const t = window.sandbox.app.project.tracks.find((x) => x.type === 'video'); const [a, b] = t.events; return a.start + a.length > b.start; }}""")
    check('A the second event starts inside the first (a crossfade)', overl)
    x, y = canvas_point(page, second, 'fx')
    page.mouse.click(x, y)
    page.wait_for_timeout(300)
    opened = page.evaluate("() => { const w = [...document.querySelectorAll('.floating-window')].find((x) => !x.hidden && x.querySelector('.fx-chain')); return w ? w.querySelector('.window-name')?.textContent ?? 'open' : null; }")
    check('A the head fx button of the transitional event opens its Event FX', opened is not None, str(opened))
    page.keyboard.press('Escape')
    bx, by = canvas_point(page, second, 'body')
    page.mouse.click(bx, by, button='right')
    labels = menu_labels(page)
    check('A its context menu offers Event FX, Event Pan/Crop, Media FX and Properties', all(l in labels for l in ('Event FX…', 'Event Pan/Crop…', 'Media FX…', 'Properties…')), str(labels[:12]))
    check('A …and still the transition', any('Transition' in l or 'Crossfade' in l or 'Fade' in l for l in labels), str([l for l in labels if 'rans' in l or 'ade' in l][:4]))
    click_menu(page, 'Properties…')
    page.wait_for_selector('.dialog input[aria-label="Playback rate"]', timeout=5000)
    check('A Properties opens Event Properties with the playback rate', True)
    close_dialogs(page)


def part_b(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{clip}', 0, null, null)")
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(20)")
    vid = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0]")
    vid_id = vid['id']
    original = page.evaluate(f"() => JSON.stringify(window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{vid_id}'))")
    src_at = f"() => {{ const e = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((x) => x.id === '{vid_id}'); return {{ base: e.sourceStart ?? e.offset, rate: e.rate ?? 1, reverse: !!e.reverse, length: e.length }}; }}"
    s0 = page.evaluate(src_at)
    page.evaluate(f"() => window.sandbox.app.select(['{vid_id}'])")
    bx, by = canvas_point(page, vid_id)
    page.mouse.click(bx, by, button='right')
    click_menu(page, 'Properties…')
    field = page.wait_for_selector('.dialog input[aria-label="Playback rate"]')
    field.fill('2')
    field.press('Enter')
    page.wait_for_timeout(200)
    page.locator('.dialog button.primary', has_text='OK').click()
    page.wait_for_timeout(200)
    s1 = page.evaluate(src_at)
    check(f'B Properties › Playback rate 2 keeps the length and the source at the start ({s1})', s1['rate'] == 2 and s1['length'] == s0['length'] and s1['base'] == s0['base'])
    labels_ok = page.evaluate(f"() => {{ const b = window.sandbox.workspace.timeline.eventBox('{vid_id}'); return !!b; }}")
    page.mouse.click(bx, by, button='right')
    click_menu(page, 'Reverse')
    s2 = page.evaluate(src_at)
    page.mouse.click(bx, by, button='right')
    click_menu(page, 'Reverse')
    s3 = page.evaluate(src_at)
    check('B Reverse from the context menu, twice, restores the event', s2['reverse'] and not s3['reverse'] and s3 == s1, f'{s2} {s3}')
    page.mouse.click(bx, by, button='right')
    click_menu(page, 'Normal Speed')
    s4 = page.evaluate(src_at)
    check('B Normal Speed: rate 1, the source at the start unchanged (no jump)', s4['rate'] == 1 and s4['base'] == s0['base'], str(s4))
    now = page.evaluate(f"() => JSON.stringify(window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{vid_id}'))")
    check('B …and the event is exactly as it was', json.loads(now) == json.loads(original), now[:200])
    # Ctrl+drag the end edge: a time stretch.
    ex, ey = canvas_point(page, vid_id, 'end')
    page.keyboard.down('Control')
    page.mouse.move(ex, ey)
    page.mouse.down()
    page.mouse.move(ex + 60, ey, steps=6)
    page.mouse.up()
    page.keyboard.up('Control')
    s5 = page.evaluate(src_at)
    span0 = s0['length'] * 1
    check(f'B Ctrl+drag of the end edge stretches: longer, slower, same source span ({s5["rate"]:.4f} × {s5["length"] / TPS:.3f} s)', s5['length'] > s0['length'] and s5['rate'] < 1 and abs(s5['rate'] * s5['length'] - span0) <= 2 and s5['base'] == s0['base'], str(s5))
    page.evaluate("() => window.sandbox.app.undo()")
    s6 = page.evaluate(src_at)
    check('B undo restores the length and rate', s6['length'] == s0['length'] and s6['rate'] == 1, str(s6))
    page.evaluate("() => window.sandbox.app.redo()")
    saved = page.evaluate('() => window.sandbox.app.serialize()')
    page.evaluate("async (t) => { await window.sandbox.workspace.openText(t, 'v021.sbx'); }", saved)
    s7 = page.evaluate(src_at)
    check('B save and reopen keep the stretch (format 7 or later)', s7 == s5 and json.loads(saved)['version'] >= 7, str(s7))


def part_c(page):
    (tone,) = new_with(page, ['tone.wav'])
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{tone}', 0, null, null); a.select([a.project.tracks.find((t) => t.type === 'audio').events[0].id]); }}")
    aud = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'audio').events[0].id")
    sr = 48000
    dry = page.evaluate(MIX, [int(0.5 * sr), sr // 2, True])
    # Audio FX organizer: Distortion, preset "Fuzz 1" (double-click its tile).
    page.locator('.tabs .tab', has_text='Audio FX').click()
    page.locator('.organizer[data-type="audio-fx"] .org-item', has_text='Distortion').first.click()
    page.locator('.organizer[data-type="audio-fx"] .org-preset', has_text='Fuzz 1').dblclick()
    page.wait_for_timeout(300)
    title = page.evaluate("() => [...document.querySelectorAll('.chain-window')].filter((w) => !w.hidden).map((w) => w.querySelector('.window-name').textContent)[0] ?? null")
    fx = page.evaluate(f"() => (window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{aud}').effects ?? []).map((f) => f.kind)")
    check('C the organizer adds Distortion to the selected audio event and opens its Audio Event FX', fx == ['distortion'] and title and title.startswith('Audio Event FX'), f'{fx} {title}')
    wet = page.evaluate(MIX, [int(0.5 * sr), sr // 2, True])
    check(f'C Distortion changes the sound (rms {dry["rms"]:.3f} → {wet["rms"]:.3f})', not wet['missing'] and abs(wet['rms'] - dry['rms']) > 0.01)
    # Order: Pitch Shift (tape, +12) after it.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.addAudioEffect('pitch-shift-fx', '{aud}', {{ semitones: 12 }}); }}""")
    up = page.evaluate(MIX, [int(0.25 * sr), sr // 2, True])
    check(f'C Pitch Shift (tape) doubles the pitch: {up["hz"]:.0f} Hz from 220 Hz', not up['missing'] and abs(up['hz'] - 440) < 12, json.dumps(up))
    tail = page.evaluate(MIX, [int(2.0 * sr), sr // 2, True])
    check(f'C …and the raised sound ends at half the event (rms {tail["rms"]:.4f} after 1.5 s)', not tail['missing'] and tail['rms'] < 1e-3)
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.edit('preserve', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{aud}' ? {{ ...e, effects: [e.effects[1]].map((f) => ({{ ...f, params: {{ ...f.params, preserve: true }} }})) }} : e) }})) }})); }}""")
    keep = page.evaluate(MIX, [int(1.5 * sr), sr // 2, True])
    check(f'C Pitch Shift with Preserve duration: {keep["hz"]:.0f} Hz through to the end', not keep['missing'] and abs(keep['hz'] - 440) < 15 and keep['rms'] > 0.05, json.dumps(keep))
    # The WAV render (export pipeline) equals the mix with the event chain.
    page.evaluate("""async () => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle('v021.wav', { create: true }); window.showSaveFilePicker = async () => h; }""")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog select[aria-label=Format]')
    page.select_option('.dialog select[aria-label=Format]', 'wav')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=300000)
    got = page.evaluate("""async () => { const root = await navigator.storage.getDirectory(); const f = await (await root.getFileHandle('v021.wav')).getFile();
      const b = new DataView(await f.arrayBuffer()); const tag = (o) => String.fromCharCode(b.getUint8(o), b.getUint8(o + 1), b.getUint8(o + 2), b.getUint8(o + 3));
      let o = 12, data = null; while (o + 8 <= b.byteLength) { const id = tag(o), n = b.getUint32(o + 4, true); if (id === 'data') { data = [o + 8, n]; break; } o += 8 + n + (n & 1); }
      const a = window.sandbox.app; const sr = a.project.settings.sampleRate; const n = data[1] / 4; const tps = 141120000 / sr;
      const { mixInto, neededAudio } = window.sandbox.mixer;
      await Promise.all(neededAudio(a.project, a.pcm, 0, n * tps).map((x) => a.pcm.load(x.assetId, x.i0, x.i1)));
      await a.eventFx.prepare(a.project, a.pcm, a.pitchRuns, 0, n * tps, true);
      const l = new Float32Array(n), r = new Float32Array(n); if (mixInto(a.project, a.pcm, 0, n, l, r, a.pitchRuns, a.eventFx)) return { missing: true };
      let err = 0, rms = 0; for (let i = 0; i < n; i++) { const v = b.getInt16(data[0] + 4 * i, true) / 32768; err = Math.max(err, Math.abs(v - l[i])); rms += v * v; }
      return { n, err, rms: Math.sqrt(rms / n) }; }""")
    check(f'C the WAV render equals the mix with Audio Event FX (max difference {got.get("err", 1):.6f})', not got.get('missing') and got['err'] < 2 / 32768 and got['rms'] > 0.05, json.dumps(got))
    page.evaluate("() => window.sandbox.app.setPref('bypassAudioFx', true)")
    bp = page.evaluate("() => { const a = window.sandbox.app; const fx = (p) => p.tracks.flatMap((t) => t.events).flatMap((e) => e.effects ?? []).map((f) => f.bypass); return [fx(a.playProject(a.project)), fx(a.project)]; }")
    check('C Bypass All Audio FX bypasses Audio Event FX in playback only', bp[0] and all(bp[0]) and not any(bp[1]), str(bp))
    page.evaluate("() => window.sandbox.app.setPref('bypassAudioFx', false)")


def part_d(page):
    a_id, b_id = new_with(page, ['clipA.mp4', 'clipB.webm'])
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{a_id}', 0, null, null); a.insertAsset('{b_id}', 9 * 141120000, null, null); }}")
    page.locator('.tabs .tab', has_text='Project Media').click()
    page.locator('.view-switch button', has_text='Grouped').click()
    page.wait_for_function("window.sandbox.app.prefs.mediaView === 'grouped'")
    # Replace clipB's entry with clipA from the panel's context menu (the file picker answers clipA.mp4).
    page.evaluate("""async () => { const f = new File([await (await fetch('/test-media/clipA.mp4')).blob()], 'clipA.mp4', { lastModified: 1700000000000 });
      window.showOpenFilePicker = async () => [{ getFile: async () => f, kind: 'file', name: 'clipA.mp4' }]; }""")
    page.locator('.media-item', has_text='clipB.webm').first.click(button='right')
    click_menu(page, 'Replace Media…')
    page.wait_for_selector('.dialog', timeout=10000)
    page.locator('.dialog button.primary').click()
    page.wait_for_timeout(500)
    st = page.evaluate(f"() => {{ const a = window.sandbox.app; const x = a.project.assets['{a_id}'], y = a.project.assets['{b_id}']; return {{ ids: Object.keys(a.project.assets).length, yName: y && y.name, yOriginal: y && y.original, same: x.fingerprint === y.fingerprint }}; }}")
    check('D Replace Media keeps the entry (same id), now reading clipA.mp4, named clipB.webm still', st['ids'] == 2 and st['same'] and st['yOriginal'] == 'clipB.webm', json.dumps(st))
    page.wait_for_timeout(300)
    groups = page.evaluate("() => [...document.querySelectorAll('.media-group')].map((g) => g.textContent)")
    if not groups:
        print('DEBUG', page.evaluate("() => ({ view: window.sandbox.app.prefs.mediaView, items: [...document.querySelectorAll('.media-item')].map((x) => x.className + ':' + x.textContent.slice(0, 40)), keys: Object.values(window.sandbox.app.project.assets).map((a) => a.size + ':' + a.fingerprint + ':' + !!a.unresolved) })"))
    check('D the Grouped view shows one file with its two entries', len(groups) == 1, str(groups))
    page.locator('.view-switch button', has_text='Individual').click()
    page.wait_for_timeout(100)
    ind = page.evaluate("() => [...document.querySelectorAll('.media-item')].filter((x) => !x.classList.contains('media-group')).length")
    pref = page.evaluate("() => window.sandbox.app.prefs.mediaView")
    check(f'D the Individual view lists both entries, and is remembered ({pref})', ind == 2 and pref == 'individual' and not page.query_selector('.media-group'))
    # Media FX on entry A only.
    page.locator('.media-item', has_text='clipA.mp4').first.click(button='right')
    click_menu(page, 'Media FX…')
    page.wait_for_timeout(300)
    title = page.evaluate("() => [...document.querySelectorAll('.chain-window')].filter((w) => !w.hidden).map((w) => w.querySelector('.window-name').textContent)[0] ?? null")
    page.evaluate(f"() => window.sandbox.app.edit('mirror', (p) => window.sandbox.edit.setAssetEffects(p, '{a_id}', [window.sandbox.effects.createEffect('mirror', {{ angle: 90 }})]))")
    page.keyboard.press('Escape')
    def sym(t):
        page.evaluate(f"window.sandbox.app.seek({int(t * TPS)})")
        wait(page)
        left, right = page.evaluate(PIXEL, [0.3, 0.4]), page.evaluate(PIXEL, [0.7, 0.4])
        return max(abs(a - b) for a, b in zip(left, right))
    da, db = sym(2), sym(11)
    check(f'D Media FX (Mirror) opened as "{title}" mirror the entry\'s events only (difference across the line {da} vs {db})', title and title.startswith('Media FX') and da <= 3 and db > 10)


def part_e(page):
    new_with(page, [])
    page.evaluate("() => { document.activeElement?.blur?.(); }")
    def set_rate(text):
        page.evaluate("() => window.sandbox.dialogs.settingsDialog()")
        page.wait_for_selector('.dialog select[aria-label="Frame rate"]')
        page.select_option('.dialog select[aria-label="Frame rate"]', 'custom')
        f = page.wait_for_selector('.dialog input[aria-label="Custom frame rate"]')
        f.fill(text)
        f.press('Enter')
        page.locator('.dialog button.primary').click()
        page.wait_for_timeout(100)
        close_dialogs(page)
        return page.evaluate("() => window.sandbox.app.project.settings.rate")
    for text, num, den in (('29.97', 2997, 100), ('23.5', 47, 2), ('239.99', 23999, 100), ('240', 240, 1)):
        r = set_rate(text)
        steps = page.evaluate("""() => { const a = window.sandbox.app; a.seek(0); const out = []; for (let i = 0; i < 3; i++) { a.step(1); out.push(a.time); } return out; }""")
        expect = [round(n * TPS * den / num) for n in (1, 2, 3)]
        check(f'E {text} fps typed: {r["num"]}/{r["den"]}, frames step to round(n × 141120000 × q/p) {steps}', r == {'num': num, 'den': den} and steps == expect, str(expect))
    r = set_rate('241')
    check('E 241 fps is refused (the rate stays)', r == {'num': 240, 'den': 1}, str(r))


def part_f(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.insertAsset('{clip}', 0, null, null); a.select([a.project.tracks.find((t) => t.type === 'video').events[0].id]); a.seek(2 * 141120000); }}")
    wait(page)
    base = page.evaluate(MEAN)
    page.locator('.tabs .tab', has_text='Video FX').click()
    vid = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    for name in ('Mirror', 'Spherize', 'Convolution Kernel', 'Bump Map', 'Color Curves'):
        page.evaluate(f"() => window.sandbox.app.select(['{vid}'])")
        page.locator('.organizer[data-type="video-fx"] .org-item', has_text=name).first.dblclick()
        page.wait_for_timeout(400)
        close_dialogs(page)
        page.keyboard.press('Escape')
        wait(page)
        kinds = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{vid}').effects.map((f) => f.kind)")
        m = page.evaluate(MEAN)
        check(f'F {name} added from the organizer and rendered (mean {base:.1f} → {m:.1f})', kinds[-1] in ('mirror', 'spherize-2', 'convolution', 'bump-map-2', 'color-curves') and m > 1, str(kinds))
        page.evaluate(f"() => window.sandbox.app.edit('clear', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.id === '{vid}' ? {{ ...e, effects: [] }} : e) }})) }}))")
    # Color Curves' editor: open the event's FX on Color Curves and drag the red curve's middle up.
    page.evaluate(f"() => window.sandbox.app.addEffect('color-curves', '{vid}')")
    page.evaluate("() => window.sandbox.workspace.timeline.setVisible(12)")
    x, y = canvas_point(page, vid, 'fx')
    page.mouse.click(x, y)
    page.wait_for_timeout(400)
    canvas = page.query_selector('.floating-window:not([hidden]) .curve-canvas')
    ok = canvas is not None
    if ok:
        bb = canvas.bounding_box()
        page.mouse.click(bb['x'] + bb['width'] * 0.5, bb['y'] + bb['height'] * 0.5)
        page.mouse.down()
        page.mouse.move(bb['x'] + bb['width'] * 0.5, bb['y'] + bb['height'] * 0.2, steps=5)
        page.mouse.up()
        page.wait_for_timeout(200)
    red = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{vid}').effects.at(-1).params.red")
    check(f'F the curve editor adds and drags a point ({len(red) // 6} points)', ok and len(red) == 18 and red[7] > 0.6, str(red[:12]))
    # 0.2.2's compact editor opens on RGB (the three color curves together); its fields are the visible ones.
    fields = [f for f in page.query_selector_all('.floating-window:not([hidden]) .curve-editor input[aria-label^="RGB point"], .floating-window:not([hidden]) .curve-editor input[aria-label^="Red point"]') if f.is_visible()]
    if fields:
        fields[1].fill('0.25')
        fields[1].press('Enter')
        page.wait_for_timeout(100)
    red2 = page.evaluate(f"() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === '{vid}').effects.at(-1).params.red")
    check('F typing the selected point\'s output level sets it exactly', len(fields) >= 2 and abs(red2[7] - 0.25) < 1e-9, str(red2[:12]))


def part_g(page):
    names = sorted(n for n in os.listdir(VEG) if n.lower().endswith('.veg')) if os.path.isdir(VEG) else []
    if not names:
        print('SKIP G: no native projects in media/veg')
        return
    IMPORT = """async (n) => { const f = new File([await (await fetch('/test-media/veg/' + encodeURIComponent(n))).blob()], n); await window.sandbox.workspace.importNative(f); }"""
    KINDS = """() => { const out = {}; let recs = 0, mapped = 0; for (const t of window.sandbox.app.project.tracks) { for (const f of [...(t.videoEffects ?? []), ...(t.audioEffects ?? [])]) out[f.kind] = (out[f.kind] ?? 0) + 1;
      for (const e of t.events) { for (const f of e.effects ?? []) out[f.kind] = (out[f.kind] ?? 0) + 1; for (const r of e.native?.records ?? []) { recs++; if (r.mapped) mapped++; } } } return { kinds: out, recs, mapped }; }"""
    for n in names:
        page.evaluate(IMPORT, n)
        got = page.evaluate(KINDS)
        rec = page.evaluate("() => window.sandbox.recover.recoverableCount(window.sandbox.app.project)")
        check(f'G {n}: imported; {got["mapped"]} of {got["recs"]} native event records carried; nothing left to re-evaluate', rec == 0 and got['mapped'] <= got['recs'], json.dumps(got['kinds']))
        close_dialogs(page)
    n = 'THE EPICNESS OF FLIPPY VEG FILE.veg'
    if n not in names:
        return
    page.evaluate(IMPORT, n)
    # The report's JSON export, without folders.
    with page.expect_download() as dl:
        page.locator('.report-dialog button', has_text='Export JSON').click()
        page.locator('.dialog button', has_text='Save JSON').click()
    text = open(dl.value.path(), encoding='utf-8').read()
    doc = json.loads(text)
    # 0.2.2's schema 2: the original import findings and the current ones.
    check(f'G the JSON report is saved locally, without folder names ({len(doc["original"]["findings"])} findings)', doc['paths'] == 'left out' and 'Users\\\\' not in text and 'Admin' not in text and doc['current']['recoverable'] == 0)
    close_dialogs(page)
    before = page.evaluate(KINDS)
    CHAINS = "() => Object.fromEntries(window.sandbox.app.project.tracks.flatMap((t) => [[t.id, (t.videoEffects ?? t.audioEffects ?? []).map((f) => f.kind).join()], ...t.events.map((e) => [e.id, (e.effects ?? []).map((f) => f.kind).join() + '|' + (e.panCropIndex ?? 0)])]))"
    chains0 = page.evaluate(CHAINS)
    # A 0.2.0-style copy: the effects 0.2.1 carries removed, their records unmarked.
    # 0.2.2 also carries the effects it adds (blurs, the track plug-ins): a 0.2.0 import had none of them either.
    page.evaluate("""() => { const a = window.sandbox.app; const NEW = new Set(['color-curves', 'convolution', 'mirror', 'spherize', 'bump-map', 'distortion', 'express-distortion', 'pitch-shift-fx', 'gaussian-blur', 'linear-blur', 'track-gate', 'track-eq', 'track-compressor']);
      a.edit('legacy', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, audioEffects: t.audioEffects?.filter((f) => !NEW.has(f.kind)), videoEffects: t.videoEffects?.filter((f) => !NEW.has(f.kind)),
        native: t.native && { ...t.native, records: t.native.records?.map((r) => { const { mapped, beforePanCrop, ...x } = r; return mapped && ![...(t.videoEffects ?? []), ...(t.audioEffects ?? [])].some((f) => f.id === mapped && !NEW.has(f.kind)) ? x : r; }) },
        events: t.events.map((e) => { const keep = (e.effects ?? []).filter((f) => !NEW.has(f.kind)); const ids = new Set(keep.map((f) => f.id));
          const pre = e.type === 'video' ? e.effects.slice(0, e.panCropIndex ?? 0).filter((f) => !NEW.has(f.kind)).length : 0;
          const records = e.native?.records?.map((r) => { if (!r.mapped || ids.has(r.mapped)) return r; const { mapped, beforePanCrop, ...x } = r; return x; });
          const out = { ...e, effects: e.type === 'video' ? keep : (keep.length ? keep : undefined), ...(e.native ? { native: { ...e.native, records } } : {}) };
          if (e.type === 'video') { if (pre) out.panCropIndex = pre; else delete out.panCropIndex; }
          if (out.effects === undefined) delete out.effects; return out; }) })) })); }""")
    legacy = page.evaluate(KINDS)
    recoverable = page.evaluate("() => window.sandbox.recover.recoverableCount(window.sandbox.app.project)")
    page.evaluate("() => { document.activeElement?.blur?.(); }")
    page.locator('.menubar button', has_text='File').click()
    click_menu(page, 'Re-evaluate Native Compatibility')
    page.wait_for_selector('.dialog', timeout=10000)
    text = page.inner_text('.dialog')
    # 0.2.2: a proposal first; nothing is committed before Apply.
    pending = page.evaluate(KINDS)
    check('G Re-evaluate proposes without committing (the project is unchanged until Apply)', page.evaluate("() => window.sandbox.app.history.undoLabel") == 'legacy' and pending == legacy)
    page.locator('.dialog button', has_text='Apply').click()
    after = page.evaluate(KINDS)
    same = all(after['kinds'].get(k, 0) == before['kinds'].get(k, 0) for k in before['kinds'])
    check(f'G Re-evaluate on the 0.2.0-style copy carries {recoverable} effects back: the same effects as a fresh import', recoverable > 0 and same and 'would render' in text, f'{legacy["kinds"]} → {after["kinds"]}')
    chains1 = page.evaluate(CHAINS)
    diff = [k for k in chains0 if chains0[k] != chains1.get(k)]
    check(f'G …in the same chain order and Pan/Crop place on all {len(chains0)} tracks and events', not diff, str([(k, chains0[k], chains1.get(k)) for k in diff[:3]]))
    close_dialogs(page)
    undo = page.evaluate("() => window.sandbox.app.history.undoLabel")
    page.evaluate("() => window.sandbox.app.undo()")
    back = page.evaluate(KINDS)
    check('G …in one undo step', undo == 'Re-evaluate Native Compatibility' and back == legacy, undo)


with sync_playwright() as p:
    srv = harness.serve()
    url = f'http://127.0.0.1:{srv.server_address[1]}/'
    b, page, logs = harness.launch(p, 1600, 1000)
    page.goto(url)
    page.wait_for_function('window.sandbox && window.sandbox.app')
    page.wait_for_timeout(1000)  # stored preferences arrive
    for name, fn in (('A', part_a), ('B', part_b), ('C', part_c), ('D', part_d), ('E', part_e), ('F', part_f), ('G', part_g)):
        if ONLY and ONLY != name:
            continue
        try:
            fn(page)
        except Exception as e:  # a part that cannot finish is a failure, the others still run
            check(f'{name} finished', False, f'{type(e).__name__}: {str(e)[:300]}')
            close_dialogs(page)
    errors = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    check('no page or console errors', not errors, '; '.join(errors[:3]))
    b.close()
failed = [n for n, ok in results if not ok]
print(f'{len(results) - len(failed)}/{len(results)} passed')
sys.exit(1 if failed else 0)
