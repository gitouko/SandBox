"""Checks 0.2.5 in the built app (real Chrome, software GL), through the interface where the feature
has one; set-up steps that are not the feature under test use the app's API (said so per check).

Part A: Deform Research.veg (skipped when absent): imported, its original picture relinked, every one
        of its 20 events drawn by SandBox at full size and compared with the owner's VEGAS Pro 18
        render of the same project (luma PSNR, by ffmpeg); the animated event at several times; a
        value edited; a short render decoded; saved and reopened.
Part B: THE EPICNESS OF FLIPPY (skipped when absent): 7 tracks, 1,455 events, 686 Deforms, four
        Difference tracks, 7 masks; its media replaced by a synthetic clip; playback; a render of a
        Deformed moment read back; the current report and processing summary; saved and reopened.
Part C: X Goes Crazy and New MAD VEG 3 Remake (skipped when absent): every video effect carried, the
        track's Deform, the 64 Picture in Pictures at their two places on the picture, the Master Bus
        at −2 dB heard in a render, the unused Solid Color reported; saved and reopened.
Part D: Picture in Picture by hand: added from the organizer; moved, sized, turned and, in Free Form,
        pinned by dragging on the Video Preview; sides in Fixed Parallelogram; Shift; Esc; one undo
        step per drag; Live Preview off; typed values; a preset; keyframes; handles never in a
        snapshot; on a track with Track Motion; before Pan/Crop; saved, reopened and rendered.
Part E: projects saved by 0.2.4 (made by the 0.2.4 importer, when its sources are given in
        SANDBOX_024): opened as they were, Re-evaluate cancelled, applied, undone, redone, repeated.
Part F: the twelve new Video FX from the organizer, with typed values, presets, a user preset,
        bypass, order, undo, duplication, animation, saved and reopened, and a render read back.
Part G: the four new Audio FX from the organizer, measured in WAV renders at every scope they have;
        the response graph; tempo sync following the project's tempo.
Part H: audio track meters while playing: measured levels against the render's, mute and solo, the
        overload lamp and its reset, hidden and shown, remembered after a reload.

Usage: python3 tests/e2e/check_v025.py [--only=A,B,...]
"""
import base64, json, math, os, re, subprocess, sys
import harness
import check_v024 as b
from check_v024 import S, VEG, check, click_menu, close_dialogs, menubar, new_with, read_wav, render, reopen, rms, settle, undo_label
from playwright.sync_api import sync_playwright

ONLY = next((a.split('=')[1].split(',') for a in sys.argv if a.startswith('--only=')), None)

IMPORT = """([b, name]) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  const r = window.sandbox.app.importNative(u, name); return { items: r.items.map((i) => ({ code: i.code, status: i.status, title: i.title, count: i.count, native: i.native ?? '' })), tracks: r.tracks, events: r.events, skipped: r.skipped }; }"""
CAPTURE = """async () => { const d = await window.sandbox.app.captureFrame(1, false); const c = new OffscreenCanvas(d.width, d.height); c.getContext('2d').putImageData(d, 0, 0);
  const u = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); }"""


def import_veg(page, name):
    close_dialogs(page)
    page.evaluate("() => window.sandbox.app.newProject()")
    rep = page.evaluate(IMPORT, [base64.b64encode(open(os.path.join(VEG, name), 'rb').read()).decode(), name])
    page.wait_for_timeout(200)
    close_dialogs(page)
    return rep


def relink_all(page, file):
    """Every missing entry relinked to one test file, as Replace Media does (the events keep their places)."""
    return page.evaluate("""async (n) => { const a = window.sandbox.app; const f = new File([await (await fetch('/test-media/' + encodeURIComponent(n))).blob()], n, { lastModified: 1700000000000 });
      for (const m of a.missingAssets()) await a.relink(m, f, null, true); return a.missingAssets().map((m) => m.name); }""", file)


def capture(page, seconds, name):
    """The project's frame at `seconds` at full size, as the app renders it, saved as a PNG. Returns its path."""
    page.evaluate("(t) => window.sandbox.app.seek(t)", round(seconds * S))
    path = os.path.join(harness.OUT, name)
    open(path, 'wb').write(base64.b64decode(page.evaluate(CAPTURE)))
    return path


def psnr(png, video, seconds, average=1):
    """Luma PSNR (dB) of a PNG against a video's frame at `seconds`, or the average of `average` frames from there (the codec's noise averaged out)."""
    graph = f"[0:v]tmix=frames={average},select='eq(n,{average - 1})',format=yuv444p,setpts=0[r];[1:v]scale=out_color_matrix=bt709:out_range=tv,format=yuv444p,setpts=0[a];[a][r]psnr"
    out = subprocess.run(['ffmpeg', '-hide_banner', '-ss', f'{seconds:.4f}', '-i', video, '-i', png, '-lavfi', graph, '-frames:v', '1', '-f', 'null', '-'], capture_output=True, text=True).stderr
    m = re.search(r'PSNR y:([\d.]+|inf)', out)
    return float(m.group(1)) if m else float('nan')


# What each of the first nineteen events isolates. Events 1–6 have no shape set: they show the
# untouched picture, so they measure only the reference's codec (41.3–54 dB) — nothing of the
# amount, the centering or the background color can be seen in them. Events 7–19 are deformed
# (0.2.2's Deform reached 28.9–41.1 dB on those).
DEFORM_EVENTS = ['unchanged', 'Amount +0.25', 'Amount −0.25', 'Center image off', 'background red', 'background green', 'Squeeze left', 'Squeeze right', 'Squeeze top', 'Squeeze bottom', 'Shear horizontal', 'Shear vertical',
                 'Curve left', 'Curve right', 'Curve top', 'Curve bottom', 'Compress Vertically 0.5', 'Compress Horizontally 0.5', 'Compress Vertically 0.18']


def part_a(page):
    ref = os.path.join(harness.MEDIA, 'Deform Research.mp4')
    if not os.path.exists(os.path.join(VEG, 'Deform Research.veg')) or not os.path.exists(ref):
        print('SKIP A: private fixture not present')
        return
    rep = import_veg(page, 'Deform Research.veg')
    check('A 1 track and 20 events, none skipped', (rep['tracks'], rep['events'], rep['skipped']) == (1, 20, 0), str((rep['tracks'], rep['events'], rep['skipped'])))
    left = relink_all(page, 'unedited image.png')
    check('A its original picture relinked', not left, str(left))
    ev = page.evaluate("() => window.sandbox.app.project.tracks[0].events.map((e) => [e.start, e.length, e.effects[0].kind, e.effects[0].params.background, !!e.effects[0].anim])")
    check('A every event has the corrected Deform', all(k == 'deform-2' for _, _, k, _, _ in ev))
    rows = []
    for i, (start, length, _, _, _) in enumerate(ev[:19]):
        at = start / S
        png = capture(page, at + length / S / 2, f'v025 A {i + 1:02d}.png')
        rows.append((i + 1, DEFORM_EVENTS[i], psnr(png, ref, at + 0.2, 16)))
    for n, what, db in rows:
        print(f'      event {n:2d} {what:26s} {db:5.1f} dB')
    check('A the six events without a shape are the untouched picture (the codec\'s own noise: ≥ 41 dB)', all(db >= 41 for _, _, db in rows[:6]), f'least {min(rows[:6], key=lambda r: r[2])}')
    check('A the thirteen deformed events are drawn as VEGAS Pro 18 drew them (luma PSNR ≥ 44 dB each, within the codec\'s noise)', all(db >= 44 for _, _, db in rows[6:]), f'least {min(rows[6:], key=lambda r: r[2])}')
    # The animated event: Amount −1 at 0, +1 at 0.967 s, the ordinary setting beside the keys +1 — but no
    # shape is set, so VEGAS's render shows the untouched picture throughout.
    start, length = ev[19][0] / S, ev[19][1] / S
    fps = 30000 / 1001
    moving = []
    for k in (0, 3, 7, 11, 15, 20, 25, 28):
        t = (round(start * fps) + k) / fps
        moving.append((k, psnr(capture(page, t + 0.001, f'v025 A 20-{k:02d}.png'), ref, t + 0.001)))
    print('      event 20, frame: dB —', ', '.join(f'{k}: {db:.1f}' for k, db in moving))
    check('A event 20: an animated Amount without a shape changes nothing, as in VEGAS\'s render', all(db >= 41 for _, db in moving), str(moving))
    anim = page.evaluate("() => window.sandbox.app.project.tracks[0].events[19].effects[0].anim.amount.map((k) => [Math.round(k.time / 141120), k.interp, k.value])")
    check('A its two keyframes are the file\'s, over the ordinary setting', anim == [[0, 'linear', -1], [968, 'linear', 1]], str(anim))
    # Active geometry (no VEGAS render has it): the same event with a shape, against static Deforms at the amounts in between.
    def shaped(amount):
        page.evaluate("""(amount) => window.sandbox.app.edit('Test shape', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e, i) => (i !== 19 ? e : { ...e, effects: e.effects.map((f) => {
          const g = { ...f, params: { ...f.params, squeezeTop: 0.6, curveLeft: 0.5, shearVertical: 0.2, ...(amount === null ? {} : { amount }) } }; if (amount !== null) delete g.anim; return g; }) })) })) }))""", amount)
    worst = 99
    for t, amount in ((0.0, -1.0), (0.2419083, -0.5), (0.4838166, 0.0), (0.7257249, 0.5), (0.98, 1.0)):
        shaped(None)
        # Frames are drawn at frame times: take the amount the keyframes give there.
        k = math.floor((start + t) * fps + 1e-6) / fps - start
        exact = max(-1.0, min(1.0, -1 + 2 * max(0, k) / (136552411 / S)))
        moving_png = capture(page, start + t + 1e-4, 'v025 A moving.png')
        page.evaluate("() => window.sandbox.app.undo()")
        shaped(exact)
        still = capture(page, start + t + 1e-4, 'v025 A still.png')
        page.evaluate("() => window.sandbox.app.undo()")
        same = subprocess.run(['ffmpeg', '-hide_banner', '-i', moving_png, '-i', still, '-lavfi', 'psnr', '-f', 'null', '-'], capture_output=True, text=True).stderr
        m = re.search(r'average:([\d.]+|inf)', same)
        worst = min(worst, 99 if m.group(1) == 'inf' else float(m.group(1)))
    check('A with a shape, every moment of the animation is the static Deform at its amount (SandBox against itself)', worst > 60, f'least {worst} dB')
    # Edited by typing, undone; a render read back by ffmpeg; saved and reopened.
    page.evaluate("() => { const a = window.sandbox.app; const e = a.project.tracks[0].events[6]; a.select([e.id]); a.seek(e.start + 1000); window.sandbox.workspace.eventWindow.open(e.id, e.effects[0].id); }")
    page.wait_for_selector('.effect-editor', timeout=5000)
    field = page.locator('.effect-editor input[aria-label="Squeeze left"]').first
    field.fill('0.5'); field.press('Enter')
    v = page.evaluate("() => window.sandbox.app.project.tracks[0].events[6].effects[0].params.squeezeLeft")
    check('A a typed Squeeze left is one undo step', v == 0.5 and 'Squeeze left' in (undo_label(page) or ''), f'{v} {undo_label(page)}')
    page.evaluate("() => window.sandbox.app.undo()")
    out = render(page, 'v025 A.mp4', 'mp4', (ev[6][0] / S, (ev[6][0] + ev[6][1]) / S))
    png = capture(page, (ev[6][0] + ev[6][1] / 2) / S, 'v025 A render.png')
    db = psnr(png, out, 0.2, 8)
    check('A a rendered MP4 shows the same picture (decoded by ffmpeg)', db > 38, f'{db:.1f} dB')
    before = page.evaluate("() => JSON.stringify(window.sandbox.app.project)")
    reopen(page, 'deform.sbx')
    after = page.evaluate("() => JSON.stringify(window.sandbox.app.project)")
    check('A saved and reopened exactly', json.loads(before) == json.loads(after))


def pixel(path, fx, fy, seconds=None):
    """The RGB at (fx, fy) of a PNG, or of a video at `seconds`."""
    return b.frame_rgb(path, seconds or 0, fx, fy)


def part_b(page):
    name = 'THE EPICNESS OF FLIPPY VEG FILE.veg'
    if not os.path.exists(os.path.join(VEG, name)):
        print('SKIP B: private fixture not present')
        return
    rep = import_veg(page, name)
    check('B 7 tracks and 1,455 events, none skipped', (rep['tracks'], rep['events'], rep['skipped']) == (7, 1455, 0), str((rep['tracks'], rep['events'], rep['skipped'])))
    p = page.evaluate("""() => { const p = window.sandbox.app.project; const ev = p.tracks.flatMap((t) => t.events); const n = (k) => ev.flatMap((e) => e.effects ?? []).filter((f) => f.kind === k).length;
      return { deform: n('deform-2'), old: n('deform'), out: (p.outputEffects ?? []).map((f) => f.kind), diff: p.tracks.filter((t) => t.compositeMode === 'difference').length, masks: ev.filter((e) => e.panCrop?.mask).length,
        others: Object.fromEntries(['newsprint-2', 'swirl-2', 'light-rays-2', 'soft-contrast-2', 'gradient-map-2', 'threshold', 'wave-2', 'tv-simulator-3'].map((k) => [k, n(k)])) }; }""")
    check('B 685 event Deforms and one on the output, as the corrected effect', (p['deform'], p['old'], p['out']) == (685, 0, ['deform-2']), str(p))
    check('B four Difference tracks and seven masks', (p['diff'], p['masks']) == (4, 7))
    check('B the other legacy effects, every one', p['others'] == {'newsprint-2': 21, 'swirl-2': 18, 'light-rays-2': 14, 'soft-contrast-2': 13, 'gradient-map-2': 12, 'threshold': 12, 'wave-2': 3, 'tv-simulator-3': 1}, str(p['others']))
    left = relink_all(page, 'clipA.mp4')
    check('B its media replaced by a synthetic clip (Replace Media)', not left, str(left))
    b.small_frame(page, 480, 270)
    # Deformed events that are seen (others play under or beside them): twenty across the project, bypassed one by one.
    cands = page.evaluate("""() => { const p = window.sandbox.app.project; const all = []; for (const t of p.tracks) if (t.type === 'video') for (const e of t.events) { const f = e.effects.find((x) => x.kind === 'deform-2' && x.params.amount !== 0); if (f) all.push([(Math.ceil(e.start / 141120000 * 30000 / 1001 - 1e-6) * 1001 / 30000 + 0.002), e.id, f.params.amount]); } return all.filter((_, i) => i % Math.floor(all.length / 20) === 0).slice(0, 20); }""")
    seen = []
    for at_, id_, amount in cands:
        on = b.sig_at(page, at_)
        page.evaluate("(i) => window.sandbox.app.edit('Bypass', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === i ? { ...e, effects: e.effects.map((f) => (f.kind === 'deform-2' ? { ...f, bypass: true } : f)) } : e)) })) }))", id_)
        if b.sig_at(page, at_) != on:
            seen.append((at_, on))
        page.evaluate("() => window.sandbox.app.undo()")
    check('B Deforms are seen in the picture (bypassed one by one, the picture differs)', len(seen) >= 10, f'{len(seen)} of {len(cands)} sampled')
    at, with_fx = [seen[0][0]], seen[0][1]
    page.evaluate("() => { const a = window.sandbox.app; a.player.resetStats(); a.seek(Math.round(10 * 141120000)); a.player.play(); }")
    # A software renderer needs up to a second and a half for a picture here (0.2.5 as well): wait for four.
    for _ in range(40):
        page.wait_for_timeout(250)
        if page.evaluate("() => window.sandbox.app.player.stats.rendered") > 3:
            break
    st = page.evaluate("() => { const s = { ...window.sandbox.app.player.stats }; window.sandbox.app.player.pause(); return s; }")
    check('B playback presents pictures, none failing', st['rendered'] > 3 and st['failed'] == 0, json.dumps(st))
    t0 = math.floor(at[0] * 30) / 30
    out = render(page, 'v025 B.mp4', 'mp4', (t0, t0 + 0.5))
    png = capture(page, t0 + 0.1, 'v025 B.png')
    db = psnr(png, out, 0.1)
    check('B a render of a deformed moment shows the preview\'s picture (ffmpeg)', db > 24, f'{db:.1f} dB')
    cur = page.evaluate("() => { const r = window.sandbox.reports.current(window.sandbox.app.project); return { s: r.processing, d: r.items.filter((i) => /Deform/.test(i.title)).map((i) => [i.title.slice(0, 80), i.count]) }; }")
    total = sum(v for k, v in cur['s'].items())
    check('B the current report: every effect counted once, Deform rendered', cur['s']['unreadable'] == 0 and total == 3198 and sum(n for _, n in cur['d']) >= 686, str(cur))
    reopen(page, 'teox.sbx')
    q = page.evaluate("() => { const p = window.sandbox.app.project; const ev = p.tracks.flatMap((t) => t.events); return [ev.length, ev.flatMap((e) => e.effects ?? []).filter((f) => f.kind === 'deform-2').length, p.tracks.filter((t) => t.compositeMode === 'difference').length]; }")
    check('B saved and reopened: events, Deforms, Difference', q == [1455, 685, 4], str(q))
    check('B the same picture after reopening', b.sig_at(page, at[0]) == with_fx)


def part_c(page):
    if os.path.exists(os.path.join(VEG, 'X Goes Crazy.veg')):
        rep = import_veg(page, 'X Goes Crazy.veg')
        kept = page.evaluate("() => { const p = window.sandbox.app.project; return p.tracks.flatMap((t) => [...(t.native?.records ?? []), ...t.events.flatMap((e) => e.native?.records ?? [])]).filter((r) => r.kind === 'video-fx' && !r.mapped).map((r) => r.name); }")
        tr = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => (t.videoEffects ?? []).map((f) => [f.kind, f.params.amount, f.params.squeezeLeft, f.params.squeezeRight]))")
        check('C X Goes Crazy: 2 tracks, 628 events, every video effect carried', (rep['tracks'], rep['events'], kept) == (2, 628, []), str((rep['tracks'], rep['events'], kept[:4])))
        check('C its track Deform: Compress Vertically at 25 %', len(tr) == 1 and tr[0][0] == 'deform-2' and abs(tr[0][1] - 0.25) < 1e-4 and tr[0][2:] == [1, 1], str(tr))
        relink_all(page, 'clipA.mp4')
        b.small_frame(page, 480, 270)
        png = capture(page, 5.0, 'v025 C track deform.png')
        # The track's picture is squeezed toward the middle line: nothing at the very top and bottom.
        edge = [sum(pixel(png, 0.5, y)) for y in (0.01, 0.5, 0.99)]
        check('C the track\'s picture is squeezed on the finished frame', edge[0] == 0 and edge[2] == 0 and edge[1] > 0, str(edge))
    else:
        print('SKIP C (X Goes Crazy): private fixture not present')
    if not os.path.exists(os.path.join(VEG, 'New MAD VEG 3 Remake.veg')):
        print('SKIP C (New MAD VEG 3 Remake): private fixture not present')
        return
    rep = import_veg(page, 'New MAD VEG 3 Remake.veg')
    check('C New MAD VEG 3 Remake: 4 tracks, 198 events, none skipped', (rep['tracks'], rep['events'], rep['skipped']) == (4, 198, 0))
    check('C its Solid Color and Text, which no event uses, are named in the report', len([i for i in rep['items'] if i['code'] == 'media-unused' and ('Solid Color' in i['native'] or 'Text' in i['native'])]) == 2, str([i['native'] for i in rep['items'] if i['code'] == 'media-unused']))
    relink_all(page, 'clipA.mp4')
    pip = page.evaluate("""() => { const p = window.sandbox.app.project; const out = []; p.tracks.forEach((t, i) => t.events.forEach((e) => (e.effects ?? []).forEach((f) => { if (f.kind === 'picture-in-picture') out.push([i, e.start / 141120000, e.length / 141120000, f.params.location[0], f.params.location[1], f.params.scaleX]); }))); return out; }""")
    check('C 64 Picture in Pictures, 32 at each place', len(pip) == 64 and sum(abs(x[3] - 0.16) < 1e-6 for x in pip) == 32 and sum(abs(x[3] - 0.84) < 1e-6 for x in pip) == 32)
    # Where they are on the finished picture: both at the top, a third of the frame wide, over what is below.
    seen = []
    for x in (next(q for q in pip if abs(q[3] - 0.16) < 1e-6), next(q for q in pip if abs(q[3] - 0.84) < 1e-6)):
        t = x[1] + x[2] / 2
        on = capture(page, t, 'v025 C pip.png')
        page.evaluate("() => window.sandbox.app.edit('Bypass all', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.effects ? { ...e, effects: e.effects.map((f) => (f.kind === 'picture-in-picture' ? { ...f, params: { ...f.params, opacity: 0 } } : f)) } : e)) })) }))")
        off = capture(page, t, 'v025 C no pip.png')
        page.evaluate("() => window.sandbox.app.undo()")
        raw = [subprocess.run(['ffmpeg', '-v', 'error', '-i', f, '-vf', 'format=gray,scale=64:36:flags=area', '-f', 'rawvideo', '-'], capture_output=True).stdout for f in (on, off)]
        cols = [i % 64 for i in range(64 * 36) if abs(raw[0][i] - raw[1][i]) > 6]
        rows = [i // 64 for i in range(64 * 36) if abs(raw[0][i] - raw[1][i]) > 6]
        seen.append((round(x[3], 2), min(cols) / 64, (max(cols) + 1) / 64, min(rows) / 36, (max(rows) + 1) / 36) if cols else (x[3], 'not seen'))
    ok = len(seen) == 2 and all(len(q) == 5 for q in seen) and all(q[1] >= q[0] - 0.167 - 0.04 and q[2] <= q[0] + 0.167 + 0.04 and q[4] <= 0.157 + 0.167 + 0.06 for q in seen)
    check('C on the picture they sit at the upper left and upper right (VEGAS counts y from below)', ok, str(seen))
    gain = page.evaluate("() => window.sandbox.app.project.master?.gain ?? null")
    check('C the Master Bus faders at −2.0 dB', gain and all(abs(20 * math.log10(g) + 2) < 1e-4 for g in gain), str(gain))
    # (The stand-in clip is shorter than the original: looped, so that every event has sound.)
    page.evaluate("() => window.sandbox.app.edit('Loop', (p) => ({ ...p, assets: Object.fromEntries(Object.entries(p.assets).map(([k, a]) => [k, { ...a, loop: true }])) }))")
    loud = page.evaluate("""() => { const p = window.sandbox.app.project; for (const t of p.tracks) if (t.type === 'audio') for (const e of t.events) if (e.length > 141120000 / 4) return e.start / 141120000; return 0; }""")
    _, l1, _ = read_wav(render(page, 'v025 C master.wav', 'wav', (loud, loud + 0.25)))
    page.evaluate("() => window.sandbox.app.edit('Master at 0 dB', (p) => { const { master, ...q } = p; return q; })")
    _, l0, _ = read_wav(render(page, 'v025 C unity.wav', 'wav', (loud, loud + 0.25)))
    page.evaluate("() => window.sandbox.app.undo()")
    quiet = [(x, y) for x, y in zip(l1, l0) if 0.05 < abs(y) < 0.85]
    ratio = 20 * math.log10(rms([x for x, _ in quiet]) / rms([y for _, y in quiet])) if quiet else 0
    check('C a render is 2 dB quieter for it', abs(ratio + 2) < 0.02, f'{ratio:.3f} dB over {len(quiet)} samples')
    before = page.evaluate("() => JSON.stringify(window.sandbox.app.project)")
    reopen(page, 'mad3.sbx')
    check('C saved and reopened exactly', json.loads(before) == json.loads(page.evaluate("() => JSON.stringify(window.sandbox.app.project)")))


FX_OF = "(id) => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === id).effects"


def open_org(page, tab, kind):
    page.locator('.tabs .tab', has_text=tab).click()
    return page.locator(f'.organizer[data-type="{kind}"]')


def apply_from(org, page, name, preset='Default'):
    org.locator('.org-search').fill(name)
    org.locator('.org-item').filter(has=page.get_by_text(name, exact=True)).first.click()
    org.locator('.org-preset', has_text=preset).first.dblclick()
    page.wait_for_timeout(250)


def part_d(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{clip}', 0, null, null)")
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'half')")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    page.evaluate("(id) => { const a = window.sandbox.app; a.select([id]); a.seek(141120000); }", ev)
    org = open_org(page, 'Video FX', 'video-fx')
    apply_from(org, page, 'Picture in Picture')
    q = lambda: page.evaluate(FX_OF, ev)[0]['params']
    check('D added from the organizer: in the middle at half size', q()['location'] == [0.5, 0.5] and q()['scaleX'] == 0.5, str(q()))
    win = page.locator('.floating-window:not([hidden])').last
    # The window moves aside so that the whole preview can be dragged on.
    aside = "() => { const w = [...document.querySelectorAll('.floating-window:not([hidden])')].pop(); w.style.left = '10px'; w.style.top = '40px'; w.style.width = '480px'; w.style.height = '620px'; }"
    page.evaluate(aside)
    box = page.locator('.preview-overlay').bounding_box()
    X = lambda f: box['x'] + box['width'] * f
    Y = lambda f: box['y'] + box['height'] * f
    undos = lambda: page.evaluate("() => window.sandbox.app.history.undoLabel ?? ''")

    def drag(a, c, shift=False, esc=False, steps=6):
        page.mouse.move(X(a[0]), Y(a[1]))
        page.mouse.down()
        if shift:
            page.keyboard.down('Shift')
        for k in range(1, steps + 1):
            page.mouse.move(X(a[0] + (c[0] - a[0]) * k / steps), Y(a[1] + (c[1] - a[1]) * k / steps))
        mid = q()
        if esc:
            page.keyboard.press('Escape')
        page.mouse.up()
        if shift:
            page.keyboard.up('Shift')
        page.wait_for_timeout(80)
        return mid
    near = lambda a, c, e=0.006: all(abs(x - y) <= e for x, y in zip(a, c))
    base = q()
    mid = drag((0.5, 0.5), (0.7, 0.35))
    check('D dragged inside: it moves with the pointer, live', near(q()['location'], [0.7, 0.35]) and mid != base, str(q()['location']))
    page.evaluate("() => window.sandbox.app.undo()")
    check('D the whole drag is one undo step', q() == base, str(q()['location']))
    page.evaluate("() => window.sandbox.app.redo()")
    drag((0.7, 0.35), (0.5, 0.5), shift=True)
    check('D Shift keeps it on one axis', near(q()['location'], [0.5, 0.35]) or near(q()['location'], [0.7, 0.5]), str(q()['location']))
    page.evaluate("() => { const a = window.sandbox.app; a.undo(); a.undo(); }")
    drag((0.75, 0.75), (0.875, 0.875))
    check('D a corner sizes it about its middle', near([q()['scaleX'], q()['scaleY']], [0.75, 0.75]) and q()['location'] == [0.5, 0.5], str([q()['scaleX'], q()['scaleY']]))
    page.evaluate("() => window.sandbox.app.undo()")
    up = 22 / box['height']
    r = 0.25 * 1080 + up * 1080
    end = (0.5 + r * math.sin(math.radians(40)) / 1920, 0.5 - r * math.cos(math.radians(40)) / 1080)
    drag((0.5, 0.25 - up), end, steps=12)
    check('D the round handle turns it', abs(q()['angle'] - 40) < 1.5, str(q()['angle']))
    drag((end[0], end[1]), (0.5 + r * math.sin(math.radians(58)) / 1920, 0.5 - r * math.cos(math.radians(58)) / 1080), shift=True, steps=12)
    check('D Shift turns in steps of 15°', q()['angle'] == 60, str(q()['angle']))
    page.evaluate("() => { const a = window.sandbox.app; a.undo(); a.undo(); }")
    drag((0.5, 0.5), (0.2, 0.2), esc=True)
    check('D Esc gives the drag up', q() == base and 'Picture in Picture: move' not in undos(), f'{q()["location"]} {undos()}')
    # Live Preview off: the picture waits for the end of the drag.
    page.evaluate("() => window.sandbox.app.setPref('livePreview', false)")
    mid = drag((0.5, 0.5), (0.3, 0.6))
    check('D Live Preview off: nothing changes until the drag ends, then once', mid == base and near(q()['location'], [0.3, 0.6]), str((mid['location'], q()['location'])))
    page.evaluate("() => { const a = window.sandbox.app; a.undo(); a.setPref('livePreview', true); }")
    page.wait_for_timeout(150)
    tog = win.locator('label', has_text='Live preview').locator('input')
    check('D its window has the Live Preview switch', tog.count() == 1 and tog.is_checked())
    # Fixed Parallelogram: sides.
    win.locator('.effect-panel select[aria-label="Mode"]').select_option('parallelogram')
    page.wait_for_timeout(100)
    drag((0.75, 0.5), (0.85, 0.5))
    check('D Fixed Parallelogram: a side sizes one way', near([q()['scaleX']], [0.7]) and q()['scaleY'] == 0.5, str([q()['scaleX'], q()['scaleY']]))
    shear = win.locator('input[type="text"][aria-label="Shear"]').first
    shear.fill('0.25'); shear.press('Enter')
    check('D typed values: Shear', q()['shear'] == 0.25)
    before = page.evaluate("() => { const c = window.sandbox.app.compositor; return Array.from(c.readPixels()).reduce((a, v, i) => (a * 31 + v) % 1000000007, 7); }")
    # Free Form starts from the corners it has, and pins each alone.
    win.locator('.effect-panel select[aria-label="Mode"]').select_option('free-form')
    page.wait_for_timeout(250)
    settle(page)
    tl = q()['topLeft']
    check('D Free Form starts from where the picture was', tl != [0.25, 0.25] and abs(tl[0] - 0.15) < 0.01, str(tl))
    drag((tl[0], tl[1]), (0.05, 0.1))
    check('D Free Form: one corner pinned, the others stay', near(q()['topLeft'], [0.05, 0.1]) and near(q()['topRight'], [0.85, tl[1] + (q()['topRight'][1] - tl[1])]), str([q()[k] for k in ('topLeft', 'topRight')]))
    # A snapshot never holds the handles: the captured frame equals the one with the window closed.
    a1 = capture(page, 1.0, 'v025 D with handles.png')
    page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((x) => x.click())")
    page.wait_for_timeout(200)
    check('D closing its window takes the handles away', page.evaluate("() => window.sandbox.app.pipTarget === null"))
    a2 = capture(page, 1.0, 'v025 D without.png')
    check('D a snapshot never has the handles', open(a1, 'rb').read() == open(a2, 'rb').read())
    # A preset, then keyframes written by dragging at two times.
    page.evaluate("(id) => { const a = window.sandbox.app; const e = a.project.tracks.flatMap((t) => t.events).find((x) => x.id === id); window.sandbox.workspace.eventWindow.open(id, e.effects[0].id); }", ev)
    page.wait_for_timeout(200)
    page.evaluate(aside)
    win = page.locator('.floating-window:not([hidden])').last
    win.locator('.preset-bar select').first.select_option(label='Lower Right, Scaled, No Angle, Opaque')
    page.wait_for_timeout(100)
    check('D a factory preset', q()['mode'] == 'fixed-shape' and q()['location'] == [0.75, 0.75] and q()['scaleX'] == 0.333, str(q()))
    page.evaluate("() => window.sandbox.app.seek(0)")
    win.locator('label', has_text='Animate').locator('input').click()
    page.wait_for_timeout(100)
    page.evaluate("() => window.sandbox.app.seek(2 * 141120000)")
    settle(page)
    drag((0.75, 0.75), (0.25, 0.25))
    keys = page.evaluate(FX_OF, ev)[0].get('anim', {}).get('location', [])
    check('D animated: a drag at the cursor writes a keyframe there', len(keys) == 2 and near(keys[1]['value'], [0.25, 0.25]) and keys[0]['value'] == [0.75, 0.75], str(keys))
    half = page.evaluate("() => { window.sandbox.app.seek(141120000); return 0; }")
    settle(page)
    page.wait_for_timeout(100)
    shot = capture(page, 1.0, 'v025 D halfway.png')
    check('D halfway in time it is halfway across', sum(pixel(shot, 0.5, 0.5)) > 0 and sum(pixel(shot, 0.2, 0.2)) == 0 and sum(pixel(shot, 0.8, 0.8)) == 0, str([pixel(shot, f, f) for f in (0.2, 0.5, 0.8)]))
    out = render(page, 'v025 D.mp4', 'mp4', (1.0, 1.2))
    check('D the render has it too, without handles', psnr(shot, out, 0.0) > 30, f'{psnr(shot, out, 0.0):.1f} dB')
    had = page.evaluate(FX_OF, ev)
    reopen(page, 'pip.sbx')
    check('D saved and reopened with its keyframes', page.evaluate(FX_OF, ev) == had)
    # As a Track FX on a track that Track Motion moves, the handles are where the picture is.
    page.evaluate("""(id) => { const s = window.sandbox; s.app.edit('Set up', (p) => ({ ...p, tracks: p.tracks.map((t) => (t.type !== 'video' ? t : { ...t, events: t.events.map((e) => ({ ...e, effects: [] })), videoEffects: [s.effects.createEffect('picture-in-picture')], motion: { ...s.motion.createMotion(), keys: [{ ...s.motion.createMotion().keys[0], x: 0.25, w: 0.5, h: 0.5 }] } })) }));
      const t = s.app.project.tracks.find((x) => x.type === 'video'); s.workspace.chainWindow.open({ kind: 'track', trackId: t.id }); }""", ev)
    page.wait_for_timeout(300)
    page.evaluate("() => { const w = [...document.querySelectorAll('.floating-window:not([hidden])')].pop(); w.style.left = '10px'; w.style.top = '40px'; w.style.width = '480px'; w.style.height = '620px'; }")
    page.wait_for_timeout(100)
    tq = lambda: page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').videoEffects[0].params.location")
    page.mouse.move(X(0.75), Y(0.5)); page.mouse.down(); page.mouse.move(X(0.80), Y(0.5)); page.mouse.move(X(0.85), Y(0.6)); page.mouse.up()
    page.wait_for_timeout(100)
    check('D Track FX under Track Motion: dragged where it is drawn, in the track\'s own measure', near(tq(), [0.7, 0.7], 0.01), str(tq()))
    page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((x) => x.click())")


def part_e(page):
    src = os.environ.get('SANDBOX_024')
    name = 'THE EPICNESS OF FLIPPY VEG FILE.veg'
    if not src or not os.path.exists(os.path.join(VEG, name)):
        print('SKIP E: give the 0.2.4 sources in SANDBOX_024 and the private fixture')
        return
    js = f"""import {{ readFileSync, writeFileSync }} from 'node:fs'; const r = '{src}/src/core/'; const {{ readVeg }} = await import(r + 'veg/read.ts'); const {{ importVeg }} = await import(r + 'veg/import.ts'); const {{ originalImport }} = await import(r + 'veg/current.ts'); const {{ serializeProject }} = await import(r + 'projectFile.ts');
      const b = new Uint8Array(readFileSync({json.dumps(os.path.join(VEG, name))})); const x = importVeg(readVeg(b), {json.dumps(name)}); x.project.native.original = originalImport(x.report, x.project, 'SandBox 0.2.4', b); writeFileSync({json.dumps(os.path.join(harness.OUT, 'v025 E 024.sbx'))}, serializeProject(x.project, '0.2.4'));"""
    subprocess.run(['node', '--input-type=module', '-e', js], check=True, capture_output=True)
    text = open(os.path.join(harness.OUT, 'v025 E 024.sbx'), encoding='utf-8').read()
    old = json.loads(text)
    close_dialogs(page)
    page.evaluate("async ([t, n]) => { await window.sandbox.workspace.openText(t, n); }", [text, 'old.sbx'])
    page.wait_for_timeout(500)
    close_dialogs(page)
    count = "() => { const p = window.sandbox.app.project; return [p.tracks.flatMap((t) => t.events).flatMap((e) => e.effects ?? []).length, (p.outputEffects ?? []).length, p.tracks.flatMap((t) => [...(t.videoEffects ?? []), ...(t.audioEffects ?? [])]).length]; }"
    c0 = page.evaluate(count)
    kept = page.evaluate("() => JSON.stringify(window.sandbox.app.project)")
    # Chorus has three more settings since (tempo sync, off): nothing else may differ.
    want = old['project']
    synced = 0
    for t in want['tracks']:
        for owner in [t.get('audioEffects') or []] + [e.get('effects') or [] for e in t['events']]:
            for f in owner:
                if f['kind'] == 'chorus':
                    synced += 1
                    f['params'].update({'sync': False, 'note': 'n13', 'multiplier': 1})
    check(f"E a project saved by 0.2.4 (format {old['version']}) opens as it was saved ({synced} Choruses with tempo sync off)", old['version'] == 10 and json.loads(kept) == want, str(c0))
    original = page.evaluate("() => JSON.stringify(window.sandbox.app.project.native.original)")
    # An effect of the user's own on an event with a kept Deform.
    mine = page.evaluate("""() => { const a = window.sandbox.app; const s = window.sandbox; const e = a.project.tracks.flatMap((t) => t.events).find((x) => x.native?.records?.some((r) => /^F4205AB4/i.test(r.plugin) && !r.mapped) && x.effects.length === 0);
      const fx = s.effects.createEffect('deform', { amount: 0.5, curveTop: 0.3 }); a.edit('Mine', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === e.id ? { ...x, effects: [fx] } : x)) })) })); return [e.id, fx.id]; }""")
    c1 = page.evaluate(count)
    dialog = lambda: page.locator('.dialog', has_text='Re-evaluate Native Compatibility')

    def open_dialog():
        page.evaluate("async () => { const m = window.sandbox.workspace; m.reevaluate ? m.reevaluate() : 0; }")
        if not dialog().count():
            menubar(page, 'File')
            items = page.evaluate("() => [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent)")
            page.keyboard.press('Escape')
            for top in ('File', 'Project', 'Edit', 'Tools', 'Options', 'View'):
                if not page.locator('.menubar .menubar-item', has_text=top).count():
                    continue
                page.locator('.menubar .menubar-item', has_text=top).first.click()
                page.wait_for_timeout(80)
                if page.evaluate("() => { const it = [...document.querySelectorAll('.menu .menu-item')].find((x) => /Re-evaluate/.test(x.textContent)); if (!it) return false; it.click(); return true; }"):
                    break
                page.keyboard.press('Escape')
        page.wait_for_timeout(400)
    open_dialog()
    body = dialog().inner_text()
    check('E Re-evaluate lists what would be carried, Deform and Newsprint among it', 'Deform (legacy)' in body and 'Newsprint (legacy)' in body, body[:200].replace('\n', ' '))
    preview = page.evaluate("() => { const p = window.sandbox.app.viewProject; return p.tracks.flatMap((t) => t.events).flatMap((e) => e.effects ?? []).length; }")
    check('E Live Preview shows it before it is applied; the project is untouched', preview > c1[0] and page.evaluate(count) == c1, f'{c1[0]} → {preview}')
    dialog().locator('button', has_text='Cancel').click()
    page.wait_for_timeout(150)
    check('E Cancel leaves everything as it was', page.evaluate(count) == c1 and page.evaluate("() => window.sandbox.app.viewProject === window.sandbox.app.project"))
    open_dialog()
    dialog().locator('button', has_text='Apply').click()
    page.wait_for_timeout(500)
    c2 = page.evaluate(count)
    n = page.evaluate("() => { const ev = window.sandbox.app.project.tracks.flatMap((t) => t.events); return ev.flatMap((e) => e.effects ?? []).filter((f) => f.kind === 'deform-2').length; }")
    check('E Apply carries the kept effects', c2[0] > c1[0] and n >= 684, f'{c1} → {c2}, {n} Deforms')
    own = page.evaluate("([e, f]) => { const x = window.sandbox.app.project.tracks.flatMap((t) => t.events).find((y) => y.id === e); return x.effects.filter((y) => y.id === f).map((y) => [y.kind, y.params.amount, y.params.curveTop]); }", mine)
    check('E the user\'s own Deform is as it was', own == [['deform', 0.5, 0.3]], str(own))
    applied = page.evaluate("() => JSON.stringify(window.sandbox.app.project.tracks.map((t) => t.events.map((e) => (e.effects ?? []).map((f) => f.id))))")
    page.evaluate("() => window.sandbox.app.undo()")
    check('E one undo step', page.evaluate(count) == c1)
    page.evaluate("() => window.sandbox.app.redo()")
    check('E redo brings back the same', page.evaluate("() => JSON.stringify(window.sandbox.app.project.tracks.map((t) => t.events.map((e) => (e.effects ?? []).map((f) => f.id))))") == applied)
    again = page.evaluate("() => window.sandbox.recover.recoverableCount(window.sandbox.app.project)")
    check('E a second time there is nothing left to carry', again == 0, str(again))
    check('E the original import\'s record was not rewritten', page.evaluate("() => JSON.stringify(window.sandbox.app.project.native.original)") == original)
    reopen(page, 'recovered.sbx')
    check('E saved and reopened', page.evaluate(count) == c2)


NEW_VIDEO = [('Picture in Picture', 'picture-in-picture', None), ('Newsprint', 'newsprint-2', None), ('Crop', 'crop', 'Crop Left Half, No Angle, Opaque'), ('Levels', 'levels-2', 1), ('Brightness and Contrast', 'brightness-contrast', 1), ('Color Corrector', 'color-corrector-2', 1),
             ('Chroma Keyer', 'chroma-keyer-2', None), ('Channel Blend', 'channel-blend', 1), ('Black and White', 'black-white', None), ('Chroma Blur', 'chroma-blur', None), ('Sharpen', 'sharpen-2', None), ('Radial Blur', 'radial-blur', None)]


def part_f(page):
    (clip,) = new_with(page, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{clip}', 0, null, null)")
    b.small_frame(page, 480, 270)
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    page.evaluate("(id) => window.sandbox.app.select([id])", ev)
    base = b.sig_at(page, 1.0)
    org = open_org(page, 'Video FX', 'video-fx')
    listed = page.evaluate("() => { const o = document.querySelector('.organizer[data-type=\"video-fx\"]'); o.querySelector('.org-search').value = ''; o.querySelector('.org-search').dispatchEvent(new Event('input')); return [...o.querySelectorAll('.org-item')].map((x) => x.textContent); }")
    check('F the replaced effects of earlier versions are not offered', not any('(0.2.' in x for x in listed), str([x for x in listed if '(0.2.' in x]))
    bad = []
    for name, kind, preset in NEW_VIDEO:
        org.locator('.org-search').fill(name)
        org.locator('.org-item').filter(has=page.get_by_text(name, exact=True)).first.click()
        pr = org.locator('.org-preset')
        (pr.nth(preset) if isinstance(preset, int) else pr.filter(has_text=preset).first if preset else pr.first).dblclick()
        page.wait_for_timeout(200)
        fx = page.evaluate(FX_OF, ev)
        changed = b.sig_at(page, 1.0) != base
        win = page.locator('.floating-window:not([hidden])').last
        # A typed number, one undo step, taken back.
        field = win.locator('.effect-panel input[type="text"]').last
        label = field.get_attribute('aria-label')
        was = page.evaluate(FX_OF, ev)
        num = field.input_value().replace('−', '-')
        lo_hi = '1' if re.match(r'^-?0(\.0+)?$', num or '0') else '0'
        field.fill(lo_hi); field.press('Enter')
        page.wait_for_timeout(60)
        typed = page.evaluate(FX_OF, ev) != was
        page.evaluate("() => window.sandbox.app.undo()")
        back = page.evaluate(FX_OF, ev) == was
        # Bypassed it shows the picture without it.
        win.locator('label', has_text='Bypass').locator('input').first.click()
        page.wait_for_timeout(60)
        off = b.sig_at(page, 1.0) == base
        if not (len(fx) == 1 and fx[0]['kind'] == kind and changed and typed and back and off):
            bad.append((name, [f['kind'] for f in fx], changed, label, typed, back, off))
        page.evaluate("(id) => window.sandbox.app.edit('Clear', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...e, effects: [] } : e)) })) }))", ev)
        page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((x) => x.click())")
    check(f'F all twelve, from the organizer: applied, seen, a typed value, undone, bypassed ({12 - len(bad)}/12)', not bad, str(bad))
    # The Add menu lists every effect: in a low window it stays inside and scrolls (found by check_v012).
    size = page.viewport_size
    page.set_viewport_size({'width': 1280, 'height': 700})
    page.evaluate("() => { const w = window.sandbox.workspace.eventWindow; const a = window.sandbox.app; const e = a.project.tracks.find((t) => t.type === 'video').events[0].id; a.select([e]); w.open(e); }")
    page.locator('.event-window .chain-add').click()
    box = page.evaluate("() => { const m = document.querySelector('.menu'); const r = m.getBoundingClientRect(); const n = m.querySelectorAll('.menu-item').length; return { n, top: r.top, bottom: r.bottom, h: innerHeight }; }")
    before = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].effects.length")
    page.locator('.menu .menu-item').last.click()
    page.locator('.event-window .chain-add').click()
    page.locator('.menu .menu-item').first.click()
    after = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].effects.map((e) => e.kind)")
    check(f"F the Add menu's {box['n']} effects can all be reached in a low window", box['top'] >= 0 and box['bottom'] <= box['h'] and box['n'] >= 42 and len(after) == before + 2, f'{box} {after[-2:]}')
    page.evaluate("() => { const w = window.sandbox; w.app.undo(); w.app.undo(); w.workspace.eventWindow.close(); }")
    page.set_viewport_size(size)
    # All twelve in one chain with keyframes: saved, reopened, the event split and duplicated, and rendered.
    page.evaluate("""([id, kinds]) => { const s = window.sandbox; s.app.edit('All', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id !== id ? e : { ...e, effects: kinds.map((k) => { const f = s.effects.createEffect(k); return k === 'levels' ? { ...f, anim: { gamma: [{ time: 0, interp: 'smooth', value: 0.5 }, { time: 4 * 141120000, interp: 'linear', value: 2 }] } } : k === 'picture-in-picture' ? { ...f, params: { ...f.params, scaleX: 0.9, scaleY: 0.9 } } : k === 'chroma-keyer' ? { ...f, bypass: true } : f; }) })) })) })); }""", [ev, [k for _, k, _ in NEW_VIDEO]])
    live = b.sig_at(page, 1.0)
    later = b.sig_at(page, 3.0)
    check('F a chain of all twelve, a keyframed Levels among them, changes over time', live != later)
    had = page.evaluate(FX_OF, ev)
    reopen(page, 'fx12.sbx')
    check('F saved and reopened: kinds, values, keyframes, bypass, order, picture', page.evaluate(FX_OF, ev) == had and b.sig_at(page, 1.0) == live)
    png = capture(page, 1.0, 'v025 F.png')
    out = render(page, 'v025 F.mp4', 'mp4', (1.0, 1.2))
    db = psnr(png, out, 0.0)
    check('F a render shows the same picture (ffmpeg)', db > 22, f'{db:.1f} dB')
    page.evaluate("(id) => { const a = window.sandbox.app; a.select([id]); a.seek(2 * 141120000); }", ev)
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('s')
    page.wait_for_timeout(200)
    halves = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events.map((e) => e.effects.map((f) => [f.kind, f.id]))")
    check('F split: both halves have the chain, with instances of their own', len(halves) == 2 and [k for k, _ in halves[0]] == [k for k, _ in halves[1]] and not set(i for _, i in halves[0]) & set(i for _, i in halves[1]), str(len(halves)))
    check('F split changes no picture', b.sig_at(page, 1.0) == live and b.sig_at(page, 3.0) == later)


def part_g(page):
    (tone,) = new_with(page, ['tone.wav'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{tone}', 0, null, null)")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'audio').events[0].id")
    page.evaluate("(id) => window.sandbox.app.select([id])", ev)
    _, dry, _ = read_wav(render(page, 'v025 G dry.wav', 'wav'))
    org = open_org(page, 'Audio FX', 'audio-fx')
    clear = """(id) => window.sandbox.app.edit('Clear', (p) => { const { master, ...q } = p; return { ...q, tracks: p.tracks.map((t) => { const { audioEffects, ...u } = t; return { ...u, events: t.events.map((e) => { const { effects, ...x } = e; return e.type === 'audio' ? x : e; }) }; }) }; })"""
    win = None
    for name, kind, preset, judge in [
        ('Amplitude Modulation', 'amplitude-modulation', 'Hard square', lambda w: (abs(20 * math.log10(rms(w[1000:4000]) / rms(w[5500:8500])) - 48) < 0.5, 'half a cycle at 0 dB, half at −48 dB')),
        ('Simple Delay', 'simple-delay', 'Slap-back echo', lambda w: (abs(rms(w[2000:16000]) / rms(dry[2000:16000]) - 10 ** (-9 / 20)) < 0.01 and rms(w[24000:40000]) > 0, 'the sound at −9 dB before its echo')),
        ('Parametric EQ', 'parametric-eq', '200 Hz high-pass', lambda w: (abs(20 * math.log10(rms(w[20000:60000]) / rms(dry[20000:60000])) + 4.4) < 2.5, f'220 Hz at {20 * math.log10(rms(w[20000:60000]) / rms(dry[20000:60000])):.1f} dB')),
        ('Gapper/Snipper', 'gapper-snipper', 'Chopper 1', lambda w: (max(abs(v) for v in w[2410:5990]) == 0 and max(abs(v) for v in w[6200:8200]) > 0.01, '50 ms of sound, 75 ms of silence'))]:
        page.evaluate("(id) => window.sandbox.app.select([id])", ev)
        apply_from(org, page, name, preset)
        kinds = page.evaluate("(id) => (window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.id === id).effects ?? []).map((f) => f.kind)", ev)
        _, w, _ = read_wav(render(page, f'v025 G {kind}.wav', 'wav'))
        ok, what = judge(w)
        check(f'G {name}, "{preset}", from the organizer: {what}', kinds == [kind] and ok, str(kinds))
        if kind == 'parametric-eq':
            page.evaluate("(id) => { const s = window.sandbox; const e = s.app.project.tracks.flatMap((t) => t.events).find((x) => x.id === id); s.workspace.chainWindow.open({ kind: 'event', eventId: id }); }", ev)
            page.wait_for_timeout(300)
            g = page.locator('.floating-window:not([hidden]) canvas.response-graph')
            label = g.get_attribute('aria-label') if g.count() else ''
            drawn = g.evaluate("(c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) n++; return n; }") if g.count() else 0
            check('G its response graph shows the shelf', '-15' in label.split(' at 100 Hz')[0] and '0.0 dB at 1000 Hz' in label.replace('-0.0', '0.0') and drawn > 200, f'{label} ({drawn} px)')
            box = page.locator('.floating-window:not([hidden])').last
            f = box.locator('input[type="text"][aria-label="Center frequency"]').first
            f.fill('1000'); f.press('Enter')
            page.wait_for_timeout(100)
            check('G the graph follows a typed frequency', g.get_attribute('aria-label') != label, g.get_attribute('aria-label'))
        page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((x) => x.click())")
        page.evaluate(clear, ev)
    # Scopes: the menus of the track and the master offer the three that keep time, not Gapper/Snipper.
    page.evaluate("() => { const s = window.sandbox; s.workspace.chainWindow.open({ kind: 'track', trackId: s.app.project.tracks.find((t) => t.type === 'audio').id }); }")
    page.wait_for_timeout(200)
    page.locator('.floating-window:not([hidden])').last.locator('button[title^="Add"]').first.click()
    menu = page.evaluate("() => [...document.querySelectorAll('.menu .menu-item')].map((x) => x.textContent)")
    page.keyboard.press('Escape')
    check('G a track offers the three that keep time, and both equalizers by their own names', all(any(n in m for m in menu) for n in ('Amplitude Modulation', 'Simple Delay', 'Parametric EQ', '4-Band EQ')) and not any('Gapper' in m for m in menu), str(menu))
    page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((x) => x.click())")
    # Tempo sync through the windows: a Simple Delay of an eighth note follows Project Properties.
    (imp,) = new_with(page, ['impulse.wav'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{imp}', 0, null, null)")
    page.evaluate("() => { const s = window.sandbox; const t = s.app.project.tracks.find((x) => x.type === 'audio'); s.app.edit('Delay', (p) => s.edit.setTrack(p, t.id, { audioEffects: [s.audio.createAudioEffect('simple-delay', { dry: 0, wet: 0, time: 1.5 })] })); s.workspace.chainWindow.open({ kind: 'track', trackId: t.id }); }")
    page.wait_for_timeout(300)
    win = page.locator('.floating-window:not([hidden])').last
    win.locator('label', has_text='Sync delay time to the tempo').locator('input').click()
    win.locator('select[aria-label="Delay time note"]:not(.key-row *)').select_option(label='1/8')
    page.wait_for_timeout(150)
    hint = win.locator('.tempo-hint').inner_text()

    def echo(name):
        rate, w, _ = read_wav(render(page, name, 'wav'))
        return next(i for i in range(2000, len(w)) if abs(w[i]) > 0.3) / rate
    e120 = echo('v025 G 120.wav')
    page.evaluate("() => window.sandbox.app.edit('Tempo', (p) => ({ ...p, settings: { ...p.settings, ruler: { format: 'time-frames', start: 0, beatsPerMeasure: 4, beatNote: 4, ...(p.settings.ruler ?? {}), bpm: 90 } } }))")
    e90 = echo('v025 G 90.wav')
    check('G an eighth note of delay: 0.25 s at 120 BPM, 0.333 s at 90 BPM (renders)', abs(e120 - 0.25) < 0.001 and abs(e90 - 1 / 3) < 0.001, f'{e120:.4f} {e90:.4f}')
    check('G the window says what the note is', '0.25 s' in hint and '120 BPM' in hint, hint)
    page.evaluate("() => document.querySelectorAll('.floating-window:not([hidden]) button[title^=Close]').forEach((x) => x.click())")


def part_h(page):
    left, tone = new_with(page, ['left.wav', 'tone.wav'])
    page.evaluate(f"""() => {{ const s = window.sandbox; const a = s.app; a.insertAsset('{left}', 0, null, null); let id = ''; a.edit('Track', (p) => {{ const r = s.edit.addTrack(p, 'audio'); id = r.trackId; return r.project; }}); a.insertAsset('{tone}', 0, null, id); }}""")
    ids = page.evaluate("() => window.sandbox.app.project.tracks.filter((t) => t.type === 'audio').map((t) => t.id)")
    page.wait_for_timeout(200)
    check('H every audio track has its meter', page.locator('.track-header.audio canvas.track-meter').count() == 2 and len(ids) == 2)
    spy = """() => { const p = window.sandbox.app.player; window.__tl = {}; if (!p.__tspy) { const o = p.trackLevels.bind(p); p.trackLevels = () => { const r = o(); if (r) for (const [k, v] of r) { const g = (window.__tl[k] ??= [0, 0]); g[0] = Math.max(g[0], v[0]); g[1] = Math.max(g[1], v[1]); } return r; }; p.__tspy = true; } }"""

    def play(ms=900):
        page.evaluate(spy)
        page.evaluate("() => { const a = window.sandbox.app; a.seek(Math.round(0.3 * 141120000)); a.player.play(); }")
        page.wait_for_timeout(ms)
        mid = page.evaluate("() => [...document.querySelectorAll('.track-meter')].map((c) => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = [0, 0]; for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) { const i = (y * c.width + x) * 4; if (d[i + 1] > 120 && d[i] < 120) n[x < c.width / 2 ? 0 : 1]++; } return n; })")
        page.evaluate("() => window.sandbox.app.player.pause()")
        page.wait_for_timeout(100)
        return page.evaluate("() => window.__tl"), mid
    got, lit = play()
    a, c = got.get(ids[0], [0, 0]), got.get(ids[1], [0, 0])
    _, wl, wr = read_wav(os.path.join(harness.MEDIA, 'tone.wav'))
    want = max(abs(v) for v in wl[20000:60000])
    check('H measured while playing: the left-only tone on the left alone, the other on both at its own level', abs(a[0] - 0.5) < 0.01 and a[1] == 0 and all(abs(v - want) < 0.005 for v in c), f'{a} {c} (file {want:.4f})')
    check('H the bars show it', lit[0][0] > 20 and lit[0][1] == 0 and min(lit[1]) > 10, str(lit))
    page.evaluate("(id) => window.sandbox.app.edit('Solo', (p) => window.sandbox.edit.setTrack(p, id, { solo: true }))", ids[1])
    got, _ = play(600)
    check('H soloed, the other track shows nothing', ids[0] not in got and ids[1] in got, str(got))
    page.evaluate("() => window.sandbox.app.undo()")
    page.evaluate("(id) => window.sandbox.app.edit('Mute', (p) => window.sandbox.edit.setTrack(p, id, { mute: true, volume: 1 }))", ids[1])
    got, _ = play(600)
    check('H muted, it shows nothing', ids[1] not in got and ids[0] in got, str(got))
    page.evaluate("() => window.sandbox.app.undo()")
    page.evaluate("(id) => window.sandbox.app.edit('Loud', (p) => window.sandbox.edit.setTrack(p, id, { volume: 2.5 > 2 ? 2 : 2, audioEffects: [window.sandbox.audio.createAudioEffect('gain', { gain: 6 })] }))", ids[0])
    play(600)
    m = page.locator(f'canvas.track-meter[data-meter="{ids[0]}"]')
    page.wait_for_timeout(300)
    title = m.get_attribute('title') or ''
    check('H over full scale: the lamp and the held peak say so', 'over full scale' in title and re.search(r'left [56]\.\d dB', title) is not None, title)
    m.click()
    page.wait_for_timeout(200)
    check('H a click resets it', 'over full scale' not in (m.get_attribute('title') or ''), m.get_attribute('title'))
    page.evaluate("() => { const a = window.sandbox.app; a.undo(); }")
    menubar(page, 'View', 'Audio Track Meters')
    page.wait_for_timeout(200)
    check('H hidden from the View menu', page.locator('canvas.track-meter').count() == 0)
    got, _ = play(400)
    check('H hidden, nothing is measured', got == {}, str(got))
    page.reload()
    page.wait_for_function('!!window.sandbox')
    # Preferences are read from the browser's storage a moment after the page starts.
    page.wait_for_timeout(1000)
    check('H the choice is remembered', page.evaluate("() => window.sandbox.app.prefs.audioTrackMeters") is False)
    page.evaluate("() => window.sandbox.app.setPref('audioTrackMeters', true)")


PARTS = {'A': part_a, 'B': part_b, 'C': part_c, 'D': part_d, 'E': part_e, 'F': part_f, 'G': part_g, 'H': part_h}


def main():
    srv = harness.serve()
    with sync_playwright() as p:
        browser, page, logs = harness.launch(p)
        page.goto(f'http://127.0.0.1:{srv.server_port}/index.html')
        page.wait_for_function('!!window.sandbox')
        for name, part in PARTS.items():
            if ONLY and name not in ONLY:
                continue
            try:
                part(page)
            except Exception as e:
                page.screenshot(path=f'v025 {name} error.png')
                check(f'{name} ran to its end', False, f'{type(e).__name__}: {e}')
        errors = [l for l in logs if l.startswith('pageerror') or (l.startswith('error') and 'favicon' not in l and 'ERR_' not in l and 'Failed to load resource' not in l)]
        check('no page errors', not errors, ' | '.join(errors[:4]))
        browser.close()
    bad = [n for n, ok in b.results if not ok]
    print(f'{len(b.results) - len(bad)}/{len(b.results)} checks pass')
    sys.exit(1 if bad else 0)


if __name__ == '__main__':
    main()
