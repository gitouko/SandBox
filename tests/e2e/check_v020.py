"""Checks 0.2.0 in the built app (real Chrome).

Part A imports every native VEGAS project in media/veg/ (the owner's private corpus; skipped when
absent) through the interface's import path: track and event counts must equal what the reader
finds, the report must be shown, the source file must be unchanged, and saving and reopening the
imported project must give exactly the same project.
Part B is the replacement workflow: an imported project's media is located with a different file
(the owner's fredcrazy.mp4), once for all its events; its Pan/Crop keys keep their native size as
a reference, frames render and the mix plays.
Part C checks retimed playback with synthetic media: a video event at rate 2 shows every second
source frame, a reversed one counts down, an audio event at rate 0.5 keeps its pitch, and splits
of retimed events change nothing.
Part D feeds damaged files to the import: the current project must stay as it was.
Part E is the editing workflow added with it: the bottom timeline toolbar (its switches mirror
the preferences, its time fields type the cursor and the selection), Auto Ripple (Ctrl+L) on a
delete, Ignore Event Grouping (Ctrl+Shift+U) on a move, Bypass All Audio FX on playback, and the
render warning of an imported project with native features SandBox does not render.
Part F renders audio only: Render As › WAV writes a 16-bit PCM file of the project's length whose
samples equal the project's mix (within 16-bit rounding); MP3, WMV and AVI are listed unavailable.

Usage: python3 tests/e2e/check_v020.py [--only=A|B|C|D|E|F]
"""
import hashlib, json, os, sys
import harness
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1] for a in sys.argv if a.startswith('--only=')), None)
VEG = os.path.join(harness.MEDIA, 'veg')
TPS = 141_120_000
results = []


def check(name, ok, detail=''):
    results.append((name, bool(ok)))
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''))


IMPORT = """async (n) => { const f = new File([await (await fetch('/test-media/veg/' + encodeURIComponent(n))).blob()], n);
  await window.sandbox.workspace.importNative(f); const a = window.sandbox.app;
  return { tracks: a.project.tracks.length, events: a.project.tracks.reduce((s, t) => s + t.events.length, 0), report: !!a.importReport,
    dialog: !!document.querySelector('.report-dialog'), items: a.importReport ? a.importReport.items.length : 0, file: a.fileName }; }"""
CANON = """(t) => { const c = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x));
  return c(JSON.parse(t).project); }"""
REOPEN = """async (t) => { await window.sandbox.workspace.openText(t, 'reopened.sbx'); return window.sandbox.app.serialize(); }"""
PIXEL = """([fx, fy]) => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height;
  const x = Math.min(w - 1, Math.floor(w * fx)), y = Math.min(h - 1, Math.floor(h * fy)); const i = ((h - 1 - y) * w + x) * 4; return [px[i], px[i + 1], px[i + 2], px[i + 3]]; }"""
MEAN = """() => { const c = window.sandbox.app.compositor; const px = c.readPixels(); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return s / (px.length / 4) / 3; }"""
MIX = """async ([start, n]) => { const a = window.sandbox.app; const p = a.project; const sr = p.settings.sampleRate; const tps = 141120000 / sr;
  const { mixInto, neededAudio } = window.sandbox.mixer;
  await Promise.all(neededAudio(p, a.pcm, start * tps, (start + n) * tps).map((r) => a.pcm.load(r.assetId, r.i0, r.i1)));
  await a.pitchRuns.prepare(p, start * tps, (start + n) * tps, true);
  const l = new Float32Array(n), r = new Float32Array(n); const missing = mixInto(p, a.pcm, start, n, l, r, a.pitchRuns);
  let s = 0, z = 0; for (let i = 0; i < n; i++) { s += l[i] * l[i]; if (i && (l[i - 1] < 0) !== (l[i] < 0)) z++; }
  return { missing, rms: Math.sqrt(s / n), hz: z / 2 / (n / sr) }; }"""
FILE = """async (n) => new File([await (await fetch('/test-media/' + n)).blob()], n, { lastModified: 1700000000000 })"""


def wait(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=60000)
    page.wait_for_timeout(100)


def close_dialogs(page):
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")


def part_a(page):
    names = sorted(n for n in os.listdir(VEG) if n.lower().endswith('.veg')) if os.path.isdir(VEG) else []
    if not names:
        print('SKIP A: no native projects in media/veg')
        return
    # What the reader alone finds, computed in Node from the same sources.
    import subprocess
    script = "import { readFileSync } from 'node:fs'; import { readVeg } from './src/core/veg/read.ts'; const out = {}; for (const f of process.argv.slice(1)) { const d = readVeg(new Uint8Array(readFileSync(f))); out[f.split('/').pop()] = { tracks: d.tracks.length, events: d.tracks.reduce((s, t) => s + t.events.length, 0) }; } console.log(JSON.stringify(out));"
    root = os.path.join(harness.HERE, '..', '..')
    expect = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', script, *[os.path.join(VEG, n) for n in names]], cwd=root))
    for n in names:
        before = hashlib.sha256(open(os.path.join(VEG, n), 'rb').read()).hexdigest()
        got = page.evaluate(IMPORT, n)
        close_dialogs(page)
        check(f'A {n}: {got["tracks"]} tracks, {got["events"]} events as read', got['tracks'] == expect[n]['tracks'] and got['events'] == expect[n]['events'], json.dumps(got))
        check(f'A {n}: report kept and shown ({got["items"]} kinds of findings)', got['report'] and got['dialog'] and got['items'] > 0)
        check(f'A {n}: named {got["file"]}', got['file'].endswith('.sbx'))
        saved = page.evaluate('() => window.sandbox.app.serialize()')
        again = page.evaluate(REOPEN, saved)
        check(f'A {n}: save and reopen give the same project', page.evaluate(CANON, saved) == page.evaluate(CANON, again))
        after = hashlib.sha256(open(os.path.join(VEG, n), 'rb').read()).hexdigest()
        check(f'A {n}: the .veg file is unchanged', before == after)


def part_b(page):
    n = 'X Goes Crazy.veg'
    if not os.path.exists(os.path.join(VEG, n)) or not os.path.exists(os.path.join(harness.MEDIA, 'fredcrazy.mp4')):
        print('SKIP B: needs media/veg/X Goes Crazy.veg and media/fredcrazy.mp4')
        return
    page.evaluate(IMPORT, n)
    close_dialogs(page)
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'half')")
    before = json.loads(page.evaluate('() => window.sandbox.app.serialize()'))['project']
    res = page.evaluate("""async () => { const a = window.sandbox.app; const asset = Object.values(a.project.assets)[0];
      const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1700000000000 });
      const ok = await a.relink(asset, f, null); const now = a.project.assets[asset.id];
      return { ok, id: asset.id, unresolved: !!now.unresolved, name: now.name, video: now.video, origin: now.origin, missing: a.missingAssets().length, undo: a.history.undoLabel }; }""")
    check('B the located file stands for the native media in place (same asset id)', res['ok'] and not res['unresolved'] and res['missing'] == 0, json.dumps(res))
    check('B the native path is kept as the origin', res['origin'] and res['origin'].endswith('Taco Bell Dorito Taco Review-360p.mp4'))
    check('B locating is one undo step', res['undo'] and res['undo'].startswith('Locate'))
    after = json.loads(page.evaluate('() => window.sandbox.app.serialize()'))['project']
    ev0 = [e for t in before['tracks'] for e in t['events']]
    ev1 = [e for t in after['tracks'] for e in t['events']]
    same = all(a['start'] == b['start'] and a['length'] == b['length'] and a['offset'] == b['offset'] and a.get('rate') == b.get('rate') and a.get('sourceStart') == b.get('sourceStart') and a.get('groupId') == b.get('groupId') for a, b in zip(ev0, ev1))
    check(f'B all {len(ev1)} events keep timing, offsets, rates and groups', len(ev0) == len(ev1) and same)
    refs = [e['panCrop'].get('ref') for e in ev1 if e['type'] == 'video']
    check('B Pan/Crop keys keep the native 480×360 reference', all(r == [480, 360] for r in refs), str(refs[:3]))
    rated = [e for e in ev1 if e.get('rate')]
    check(f'B the {len(rated)} rated events kept their rate', len(rated) == 2 and all(abs(e['rate'] - 0.2716049506) < 1e-6 for e in rated))
    lit = 0
    for t in (0.5, 2.0, 4.0, 6.0, 9.0, 11.0):
        page.evaluate(f"window.sandbox.app.seek({int(t * TPS)})")
        wait(page)
        if page.evaluate(MEAN) > 8:
            lit += 1
    check(f'B frames render with the replacement media ({lit}/6 not black)', lit >= 5)
    sr = after['settings']['sampleRate']
    m = page.evaluate(MIX, [int(2 * sr), sr])
    check(f'B the mix plays ({m["rms"]:.3f} rms, nothing missing)', not m['missing'] and m['rms'] > 0.001)
    if rated:
        # The rated events read past the end of the 31 s replacement: loop it, as the app offers.
        page.evaluate("() => { const a = window.sandbox.app; a.setLoop(Object.keys(a.project.assets)[0], true); }")
        t = rated[0]['start'] / TPS + 0.2
        m2 = page.evaluate(MIX, [int(t * sr), sr // 4])
        check(f'B a rated audio event plays through its processed run ({m2["rms"]:.3f} rms)', not m2['missing'] and m2['rms'] > 0.001)


def part_c(page):
    page.evaluate("() => window.sandbox.app.newProject()")
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
    ids = page.evaluate(harness.IMPORT_JS, ['index.mp4', 'tone.wav'])
    index, tone = ids
    # index.mp4: 30 fps, its frame number in 8 blocks of 40 px (LSB left) on a 320×240 picture, fitted into 1920×1080.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.edit('settings', (p) => ({{ ...p, settings: {{ ...p.settings, rate: {{ num: 30, den: 1 }} }} }}));
      a.insertAsset('{index}', 0, null, null); }}""")

    def frame_number():
        bits = 0
        for k in range(8):
            x = (240 + 4.5 * (40 * k + 20)) / 1920
            if page.evaluate(PIXEL, [x, 0.5])[0] > 128:
                bits |= 1 << k
        return bits

    def at(seconds):
        page.evaluate(f"window.sandbox.app.seek({round(seconds * TPS)})")
        wait(page)
        return frame_number()

    plain = [at(f / 30) for f in (0, 5, 10)]
    check(f'C the frame index reads back on a plain event ({plain})', plain == [0, 5, 10])
    page.evaluate("""() => { const a = window.sandbox.app; a.edit('rate 2', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => e.type === 'video' ? { ...e, length: e.length / 2, rate: 2, sourceStart: e.offset } : e) })) })); }""")
    fast = [at(f / 30) for f in (0, 3, 10, 20)]
    check(f'C rate 2 shows every second frame ({fast})', fast == [0, 6, 20, 40])
    page.evaluate("""() => { const a = window.sandbox.app; a.select([]); a.seek(Math.round(7 / 30 * 141120000)); a.split(); }""")
    split = [at(f / 30) for f in (3, 7, 10, 20)]
    check(f'C a split of a rated event changes no frame ({split})', split == [6, 14, 20, 40])
    page.evaluate("""() => { const a = window.sandbox.app; a.undo();
      a.edit('reverse', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => e.type === 'video' ? { ...e, rate: undefined, reverse: true, sourceStart: Math.round(100 / 30 * 141120000), length: Math.round(60 / 30 * 141120000) } : e) })) })); }""")
    rev = [at(f / 30) for f in (0, 1, 10, 50)]
    check(f'C a reversed event counts down ({rev})', rev == [99, 98, 89, 49])
    # Audio: tone.wav (220 Hz) at rate 0.5 plays twice as long at the same pitch.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.edit('clear', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: [] }})) }})); a.insertAsset('{tone}', 0, null, null);
      a.edit('rate', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => ({{ ...e, length: e.length * 2, rate: 0.5, sourceStart: e.offset }})) }})) }})); }}""")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).map((e) => ({ length: e.length, rate: e.rate }))")
    sr = 48000
    m = page.evaluate(MIX, [int(1.0 * sr), sr])
    check(f'C audio at rate 0.5 keeps its pitch ({m["hz"]:.1f} Hz, event {ev[0]["length"] / TPS:.2f} s)', not m['missing'] and abs(m['hz'] - 220) < 4 and abs(ev[0]['length'] / TPS - 6) < 0.01)
    m2 = page.evaluate(MIX, [int(5.5 * sr), sr // 4])
    check(f'C …and still plays near its end ({m2["rms"]:.3f} rms)', not m2['missing'] and m2['rms'] > 0.05)


def part_d(page):
    page.evaluate("() => window.sandbox.app.newProject()")
    page.evaluate(harness.IMPORT_JS, ['tone.wav'])
    page.evaluate("() => window.sandbox.app.insertAsset(Object.keys(window.sandbox.app.project.assets)[0], 0, null, null)")
    before = page.evaluate('() => window.sandbox.app.serialize()')
    cases = {
        'not a RIFF file': "new Uint8Array(4096)",
        'a truncated project': "(async () => { const n = Object.keys({}).length; const src = await (await fetch('/test-media/veg/X%20Goes%20Crazy.veg')).arrayBuffer().catch(() => new ArrayBuffer(0)); return new Uint8Array(src).slice(0, 5000); })()",
        'a chunk larger than its file': "(() => { const b = new Uint8Array(64); const g = [0x72,0x69,0x66,0x66,0x2e,0x91,0xcf,0x11,0xa5,0xd6,0x28,0xdb,0x04,0xc1,0x00,0x00]; b.set(g, 0); new DataView(b.buffer).setBigUint64(16, 64n, true); b.set([0xef,0x29,0xc4,0x46,0x4a,0x90,0xd2,0x11,0x87,0x22,0x00,0xc0,0x4f,0x8e,0xdb,0x8a], 24); b.set(g.map((x, i) => i === 0 ? 0x6c : i === 1 ? 0x69 : i === 2 ? 0x73 : i === 3 ? 0x74 : i === 4 ? 0x2f : x), 40); new DataView(b.buffer).setBigUint64(56, 1n << 40n, true); return b; })()",
    }
    for label, js in cases.items():
        page.evaluate("() => { const a = window.sandbox.app; for (const n of [...(a.notices ?? [])]) a.dismiss(n.id); }")
        page.wait_for_timeout(100)
        res = page.evaluate(f"""async () => {{ const bytes = await {js}; const f = new File([bytes], 'bad.veg');
          await window.sandbox.workspace.importNative(f); await new Promise((r) => setTimeout(r, 300)); return {{ notice: [...document.querySelectorAll('.notice')].map((n) => n.textContent).join(' | ') }}; }}""")
        after = page.evaluate('() => window.sandbox.app.serialize()')
        same = page.evaluate(CANON, before) == page.evaluate(CANON, after)
        check(f'D {label}: refused with a message, project unchanged', same and 'Could not import' in res['notice'], res['notice'][:160])


def part_e(page):
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
    page.evaluate("() => window.sandbox.app.newProject()")
    page.evaluate(harness.IMPORT_JS, ['clipA.mp4'])
    page.evaluate("""() => { const a = window.sandbox.app; const id = Object.keys(a.project.assets)[0];
      for (const at of [0, 2, 4]) a.insertAsset(id, at * 141120000);
      a.edit('lengths', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, length: 2 * 141120000 })) })) })); }""")
    starts = "() => window.sandbox.app.project.tracks.map((t) => t.events.map((e) => e.start / 141120000))"
    bar = page.query_selector('.timeline-bar')
    check('E the timeline toolbar is shown along the bottom', bar is not None and bar.bounding_box()['height'] >= 28)
    clipped = page.evaluate("""() => [...document.querySelectorAll('.timeline-bar input[type=text]')].filter((i) => i.scrollWidth > i.clientWidth + 1).map((i) => i.getAttribute('aria-label'))""")
    check('E no field of the toolbar is clipped', not clipped, str(clipped))
    page.mouse.click(800, 300)
    page.keyboard.press('Control+l')
    page.wait_for_timeout(150)
    on = page.evaluate("() => [window.sandbox.app.prefs.autoRipple, document.querySelector('.timeline-bar button[aria-label^=\"Auto Ripple (\"]').getAttribute('aria-pressed')]")
    check('E Ctrl+L turns Auto Ripple on, and its button shows it', on == [True, 'true'], str(on))
    page.evaluate("() => { const a = window.sandbox.app; a.select([a.project.tracks[0].events[1].id]); a.deleteSelection(); }")
    got = page.evaluate(starts)
    check('E a delete with Auto Ripple closes the gap on both linked tracks', got == [[0, 2], [0, 2]], str(got))
    page.evaluate("() => window.sandbox.app.undo()")
    page.keyboard.press('Control+l')
    page.keyboard.press('Control+Shift+U')
    ig = page.evaluate("() => window.sandbox.app.prefs.ignoreGrouping")
    page.evaluate("() => { const a = window.sandbox.app; const e = a.project.tracks[0].events[2]; a.select([e.id]); a.edit('move', (p) => window.sandbox.edit.moveEvents(p, [e.id], 141120000)); }")
    got = page.evaluate(starts)
    check('E Ctrl+Shift+U: a grouped event moves alone (the group is kept)', ig and got == [[0, 2, 5], [0, 2, 4]], f'{ig} {got}')
    page.keyboard.press('Control+Shift+U')
    page.evaluate("() => window.sandbox.app.undo()")
    # Typed time fields: the cursor and a selection.
    cur = page.query_selector('.timeline-bar input[aria-label=Cursor]')
    cur.fill('00:00:03:00'); cur.press('Enter')
    t = page.evaluate("() => window.sandbox.app.time / 141120000")
    check('E typing in the Cursor field moves the cursor', abs(t - 3) < 1e-6, str(t))
    st = page.query_selector('.timeline-bar input[aria-label=Start]')
    st.fill('00:00:01:00'); st.press('Enter')
    ln = page.query_selector('.timeline-bar input[aria-label=Length]')
    ln.fill('00:00:02:00'); ln.press('Enter')
    sel = page.evaluate("() => window.sandbox.app.timeSelection && window.sandbox.app.timeSelection.map((x) => x / 141120000)")
    check('E typing Start and Length sets the time selection', sel is not None and abs(sel[0] - 1) < 1e-6 and abs(sel[1] - 3) < 1e-6, str(sel))
    # Bypass All Audio FX reaches playback but not the project.
    page.evaluate("""() => { const a = window.sandbox.app; const t = a.project.tracks.find((x) => x.type === 'audio');
      a.edit('fx', (p) => ({ ...p, tracks: p.tracks.map((x) => x.id === t.id ? { ...x, audioEffects: [{ id: 'fx1', kind: 'eq', bypass: false, params: {} }] } : x) })); }""")
    page.evaluate("() => window.sandbox.app.setPref('bypassAudioFx', true)")
    bp = page.evaluate("""() => { const a = window.sandbox.app; const play = a.playProject(a.project);
      const fx = (p) => p.tracks.flatMap((t) => t.audioEffects ?? []).map((f) => f.bypass); return [fx(play), fx(a.project)]; }""")
    check('E Bypass All Audio FX: playback hears no track FX, the project keeps them', bp[0] and all(bp[0]) and bp[1] and not any(bp[1]), str(bp))
    page.evaluate("() => window.sandbox.app.setPref('bypassAudioFx', false)")
    # The render warning of an imported project.
    vegs = [n for n in sorted(os.listdir(VEG)) if n.endswith('.veg')] if os.path.isdir(VEG) else []
    if 'X Goes Crazy.veg' in vegs:
        page.evaluate(IMPORT, 'X Goes Crazy.veg')
        close_dialogs(page)
        page.evaluate("""async () => { const a = window.sandbox.app; const asset = Object.values(a.project.assets)[0];
          const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4'); await a.relink(asset, f, null); }""")
        page.keyboard.press('Control+m')
        page.wait_for_selector('.export-native', timeout=10000)
        page.wait_for_function("!document.querySelector('.export-info').textContent.includes('Checking')", timeout=30000)
        info = page.evaluate("""() => { const d = document.querySelector('.export-native'); const btn = [...document.querySelectorAll('.dialog button')].find((b) => b.textContent === 'Render');
          return { text: d.textContent, disabled: btn.disabled, review: !![...d.querySelectorAll('button')].find((b) => b.textContent.startsWith('Review')) }; }""")
        check('E rendering an imported project lists what will not render, and waits for consent', info['disabled'] and 'will not include' in info['text'] and info['review'], info['text'][:140])
        page.check('.export-native input[type=checkbox]')
        en = page.evaluate("() => ![...document.querySelectorAll('.dialog button')].find((b) => b.textContent === 'Render').disabled")
        check('E …and allows it once accepted', en)
        page.locator('.dialog button', has_text='Cancel').click()
        page.wait_for_function("() => !document.querySelector('.dialog') && !window.sandbox.app.exporting")


def part_f(page):
    close_dialogs(page)
    page.evaluate("() => window.sandbox.app.newProject()")
    page.evaluate(harness.IMPORT_JS, ['tone.wav'])
    page.evaluate("""() => { const a = window.sandbox.app; const id = Object.keys(a.project.assets)[0]; a.insertAsset(id, 0, null, null);
      a.edit('len', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, length: 2 * 141120000, gain: 0.5 })) })) })); }""")
    page.evaluate("""async () => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle('v020.wav', { create: true });
      window.showSaveFilePicker = async () => h; }""")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog select[aria-label=Format]')
    opts = page.evaluate("() => [...document.querySelectorAll('.dialog select[aria-label=Format] option')].map((o) => [o.value, o.disabled])")
    check('F Render As lists MP4, WAV, FLAC and, unavailable, MP3, WMV and AVI', [o[0] for o in opts] == ['mp4', 'wav', 'flac', 'mp3', 'wmv', 'avi'] and [o[1] for o in opts] == [False, False, False, True, True, True], str(opts))
    page.select_option('.dialog select[aria-label=Format]', 'wav')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=300000)
    got = page.evaluate("""async () => { const root = await navigator.storage.getDirectory(); const f = await (await root.getFileHandle('v020.wav')).getFile();
      const b = new DataView(await f.arrayBuffer()); const tag = (o) => String.fromCharCode(b.getUint8(o), b.getUint8(o + 1), b.getUint8(o + 2), b.getUint8(o + 3));
      let o = 12, fmt = null, data = null; while (o + 8 <= b.byteLength) { const id = tag(o), n = b.getUint32(o + 4, true); if (id === 'fmt ') fmt = o + 8; if (id === 'data') { data = [o + 8, n]; break; } o += 8 + n + (n & 1); }
      const a = window.sandbox.app; const sr = a.project.settings.sampleRate; const n = data[1] / 4;
      const { mixInto, neededAudio } = window.sandbox.mixer; const tps = 141120000 / sr;
      await Promise.all(neededAudio(a.project, a.pcm, 0, n * tps).map((x) => a.pcm.load(x.assetId, x.i0, x.i1)));
      const l = new Float32Array(n), r = new Float32Array(n); if (mixInto(a.project, a.pcm, 0, n, l, r, a.pitchRuns)) return { missing: true };
      let err = 0, rms = 0; for (let i = 0; i < n; i++) { const v = b.getInt16(data[0] + 4 * i, true) / 32768; err = Math.max(err, Math.abs(v - l[i])); rms += v * v; }
      return { riff: tag(0) + tag(8), format: b.getUint16(fmt, true), channels: b.getUint16(fmt + 2, true), rate: b.getUint32(fmt + 4, true), bits: b.getUint16(fmt + 14, true), sr, n, err, rms: Math.sqrt(rms / n) }; }""")
    check(f'F the WAV is 16-bit PCM stereo at the project rate, 2 s long ({got["n"]} samples)', got['riff'] == 'RIFFWAVE' and got['format'] == 1 and got['channels'] == 2 and got['bits'] == 16 and got['rate'] == got['sr'] and got['n'] == 2 * got['sr'], json.dumps(got))
    check(f'F its samples are the project mix (max difference {got["err"]:.6f}, rms {got["rms"]:.3f})', got['err'] < 2 / 32768 and got['rms'] > 0.01)


with sync_playwright() as p:
    srv = harness.serve()
    url = f'http://127.0.0.1:{srv.server_address[1]}/'
    b, page, logs = harness.launch(p, 1600, 1000)
    page.goto(url)
    page.wait_for_function('window.sandbox && window.sandbox.app')
    for name, fn in (('A', part_a), ('B', part_b), ('C', part_c), ('D', part_d), ('E', part_e), ('F', part_f)):
        if ONLY and ONLY != name:
            continue
        fn(page)
    errors = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    check('no page or console errors', not errors, '; '.join(errors[:3]))
    b.close()
failed = [n for n, ok in results if not ok]
print(f'{len(results) - len(failed)}/{len(results)} passed')
sys.exit(1 if failed else 0)
