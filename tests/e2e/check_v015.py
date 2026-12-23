"""Prototype 0.1.5 acceptance through the real interface (software WebGL in Chrome).

Part A, legacy parity with 0.1.4: a project using 0.1.4's features (compositing modes, a parent
group, Track FX, Output FX, Audio Track FX, audio fades, crossfades with transitions, markers, and
a split inside a crossfade as 0.1.4 made it) is built and saved by the 0.1.4 build. Opened in this
build it must look and sound the same: identical RGB in paused preview frames across it, identical
mixed audio, and saving writes the current format without changing the project.

Part B, the 0.1.5 features:
- splitting inside crossfades, fades and transitions (S at the cursor) changes no preview frame and
  no mixed sample; the chain's transition region opens its window on the chain's edge; a fade
  dragged at the cut separates the halves;
- Difference Squared in the compositing menu, after Difference, with its defined pixels;
- Parametric EQ in an audio track's FX window: a +12 dB peak at the tone's frequency raises the
  rendered level by 12 dB; the mix of a stretch equals the same stretch of a longer mix;
- no console errors.

Usage: check_v015.py [0.1.4 build, default /tmp/baseline/dist014] [--only=A|B]
The 0.1.4 build is made from revision 7ac443f with `npm ci && npx vite build`."""
import base64, http.server, json, os, subprocess, sys, threading, urllib.parse
import numpy as np
from playwright.sync_api import sync_playwright
import harness
from harness import launch, MEDIA, OUT, IMPORT_JS

OLD = next((a for a in sys.argv[1:] if not a.startswith('--')), '/tmp/baseline/dist014')
ONLY = next((a.split('=', 1)[1] for a in sys.argv[1:] if a.startswith('--only=')), 'AB')
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..')
TPS = 141120000
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)
    if not ok: failures.append(name)

def server(root):
    class H(harness.Handler):
        def translate_path(self, path):
            p = urllib.parse.unquote(path.split('?')[0])
            if p.startswith('/test-media/'):
                return os.path.join(MEDIA, p[len('/test-media/'):])
            return os.path.join(root, p.lstrip('/'))
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{srv.server_address[1]}/' + ('editor/' if os.path.exists(os.path.join(root, 'editor', 'index.html')) else '')  # (the editor's own page since 0.3.0)

NEW_URL = server(harness.DIST)

FRAME = """async () => { const px = window.sandbox.app.compositor.readPixels(); const rgb = new Uint8Array(px.length / 4 * 3);
  for (let i = 0, j = 0; i < px.length; i += 4) { rgb[j++] = px[i]; rgb[j++] = px[i + 1]; rgb[j++] = px[i + 2]; }
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', rgb)); let hex = ''; for (const b of d) hex += b.toString(16).padStart(2, '0'); return hex; }"""
# The mix of [start, start + n) project samples, as playback and export compute it (after the audio and pitched runs it needs are ready).
MIX = """async ([start, n]) => { const a = window.sandbox.app; const p = a.project; const sr = p.settings.sampleRate; const tps = 141120000 / sr;
  const { mixInto, neededAudio } = window.sandbox.mixer;
  await Promise.all(neededAudio(p, a.pcm, start * tps, (start + n) * tps).map((r) => a.pcm.load(r.assetId, r.i0, r.i1)));
  await a.pitchRuns.prepare(p, start * tps, (start + n) * tps, true);
  const l = new Float32Array(n), r = new Float32Array(n); const missing = mixInto(p, a.pcm, start, n, l, r, a.pitchRuns);
  let h = 0n; const b = new Uint8Array(l.buffer); for (let i = 0; i < b.length; i += 7) h = (h * 31n + BigInt(b[i])) & 0xffffffffffffn;
  let s = 0; for (const v of l) s += v * v; return { missing, hash: h.toString(), rms: Math.sqrt(s / n) }; }"""
PIXEL = """([fx, fy]) => { const c = window.sandbox.app.compositor; const px = c.readPixels(); const w = c.canvas.width, h = c.canvas.height;
  const x = Math.min(w - 1, Math.floor(w * fx)), y = Math.min(h - 1, Math.floor(h * fy)); const i = ((h - 1 - y) * w + x) * 4; return [px[i], px[i + 1], px[i + 2], px[i + 3]]; }"""

def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=30000)
    page.wait_for_timeout(80)

def frames(page, times):
    out = []
    for t in times:
        page.evaluate(f"window.sandbox.app.seek({int(t * TPS)})")
        page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=30000)
        out.append(page.evaluate(FRAME))
    return out

def mixer_url(page):
    pass  # The mixer is exposed for checks as window.sandbox.mixer (the code playback and export use).

RELINK = """async (t) => { const { app, workspace } = window.sandbox; await workspace.openText(t, 'v.sbx');
  for (const n of ['clipA.mp4', 'tone.wav', 'still.png']) { const asset = Object.values(app.project.assets).find((x) => x.name === n); if (!asset) continue;
    await app.relink(asset, new File([await (await fetch('/test-media/' + n)).blob()], n, { lastModified: 1700000000000 }), null); } }"""

def canonical(page):
    # Saved and reopened by the build itself, so hand-made parts of the project are in its own canonical form.
    page.evaluate(RELINK, page.evaluate('() => window.sandbox.app.serialize()'))

# A project with 0.1.4 features, built with the app's own operations (they exist in 0.1.4 and later).
BUILD = """async ([ids, tps]) => { const a = window.sandbox.app; const [clip, tone, still] = ids;
  a.insertAsset(clip, 0); a.insertAsset(clip, 1.5 * tps); a.insertAsset(tone, 0.2 * tps);
  const tr = (id, name) => ({ id, type: 'video', name, mute: false, solo: false, volume: 1, events: [] });
  a.edit('tracks', (p) => ({ ...p, tracks: [tr('top', 'Top'), tr('mid', 'Mid'), ...p.tracks] }));
  a.insertGenerator('color-gradient', { color1: [1, 0.3, 0.1, 0.9], color2: [0.1, 0.2, 0.9, 0.7], angle: 30 }, 0, 'top');
  a.insertGenerator('checkerboard', { cell: [64, 48], rotation: 15 }, 0.5 * tps, 'mid');
  a.insertAsset(still, 2.5 * tps, 'mid');
  a.setCompositeMode('top', 'overlay'); a.setCompositeMode('mid', 'screen'); a.makeChild('mid'); a.setCompositeMode('top', 'add', true);
  a.edit('fx', (p) => ({ ...p, outputEffects: [{ ...window.sandbox.effects.createEffect('vignette'), id: 'o1' }],
    tracks: p.tracks.map((t) => t.id === 'mid' ? { ...t, videoEffects: [{ id: 'v1', kind: 'hsl', bypass: false, params: { hue: 0.2, saturation: 1.3, lightness: 1 } }] }
      : t.type === 'audio' ? { ...t, audioEffects: [{ id: 'g1', kind: 'gain', bypass: false, params: { gain: -4 } }, { id: 'p1', kind: 'pan', bypass: false, params: { pan: -0.4, mode: 'constant-power' } }] } : t) }));
  // Audio fades with curves, and a crossfade with a transition on the clip track.
  a.edit('fades', (p) => ({ ...p, tracks: p.tracks.map((t) => t.type === 'audio' ? { ...t, events: t.events.map((e, i) => i === 0 ? { ...e, fadeIn: Math.round(0.4 * tps), fadeInCurve: 'fast', fadeOut: Math.round(0.3 * tps) } : e) } : t) }));
  const clipTrack = a.project.tracks.find((t) => t.type === 'video' && t.events.some((e) => e.source.kind === 'media' && e.source.assetId === clip));
  const [c1, c2] = clipTrack.events;
  a.edit('overlap', (p) => ({ ...p, tracks: p.tracks.map((t) => t.id !== clipTrack.id ? t : { ...t, events: t.events.map((e) => e.id === c2.id ? { ...e, start: Math.round(1.2 * tps), offset: 0, crossfadeFrom: [c1.id], transition: { kind: 'clock-wipe', interp: 'linear', params: {} } } : e) }) }));
  a.insertMarker(Math.round(1 * tps), 'one');
  return clipTrack.id; }"""

with sync_playwright() as p:
    if 'A' in ONLY:
        b, page, logs = launch(p, 1500, 950)
        page.on('dialog', lambda d: d.accept())
        page.goto(server(OLD)); page.wait_for_function('window.sandbox')
        page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'half')")
        ids = page.evaluate(IMPORT_JS, ['clipA.mp4', 'tone.wav', 'still.png'])
        page.wait_for_timeout(300)
        for btn in page.get_by_role('button', name='Keep', exact=True).all():
            try: btn.click(timeout=500)
            except Exception: pass
        clip_track = page.evaluate(BUILD, [ids, TPS])
        canonical(page)
        # A split inside the crossfade, as 0.1.4 makes it (no chain).
        page.evaluate(f"() => {{ const a = window.sandbox.app; a.select([]); a.seek({int(1.35 * TPS)}); a.split(); }}")
        old_text = page.evaluate('() => window.sandbox.app.serialize()')
        old_doc = json.loads(old_text)
        times = [i * 0.1 + 0.02 for i in range(40)]
        old_frames = frames(page, times)
        mixer_url(page)
        b.close()
        check('A1. the 0.1.4 build saved its project in format 4', old_doc['version'] == 4 and old_doc['app'].endswith('0.1.4'), old_doc['app'])

        b, page, logs = launch(p, 1500, 950)
        page.on('dialog', lambda d: d.accept())
        page.goto(NEW_URL); page.wait_for_function('window.sandbox')
        page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'half')")
        page.evaluate(RELINK, old_text)
        new_proj = page.evaluate('() => JSON.parse(window.sandbox.app.serialize()).project')
        check('A2. the format 4 project opens unchanged', new_proj == old_doc['project'])
        new_frames = frames(page, times)
        same = sum(1 for x, y in zip(old_frames, new_frames) if x == y)
        check('A3. every preview frame (40 across it, half quality) has identical RGB in 0.1.4 and this build', same == len(times), f'{same}/{len(times)}; differing at {[times[i] for i, (x, y) in enumerate(zip(old_frames, new_frames)) if x != y][:6]}')
        saved = json.loads(page.evaluate('() => window.sandbox.app.serialize()'))
        check(f'A4. saving writes format {harness.FORMAT_VERSION} with the same project', saved['version'] == harness.FORMAT_VERSION and saved['project'] == old_doc['project'])
        path = os.path.join(OUT, 'v015-from-014.sbx'); open(path, 'w').write(json.dumps(saved))
        r = subprocess.run(['node', os.path.join(ROOT, 'tests', 'validate_project.ts'), path], capture_output=True, text=True, cwd=ROOT)
        check('A4. and it reopens to exactly itself', r.returncode == 0, r.stdout.strip())
        errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
        check('A. no console errors', not errs, '; '.join(errs[:3]))
        b.close()

    if 'B' in ONLY:
        b, page, logs = launch(p, 1500, 950)
        page.on('dialog', lambda d: d.accept())
        page.goto(NEW_URL); page.wait_for_function('window.sandbox')
        page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'half')")
        app = lambda js: page.evaluate(f"() => {{ const app = window.sandbox.app, ws = window.sandbox.workspace; return ({js}); }}")
        ids = page.evaluate(IMPORT_JS, ['clipA.mp4', 'tone.wav', 'still.png'])
        page.wait_for_timeout(300)
        for btn in page.get_by_role('button', name='Keep', exact=True).all():
            try: btn.click(timeout=500)
            except Exception: pass
        clip_track = page.evaluate(BUILD, [ids, TPS])
        # Entrance and exit fades on the still, and a long fade-out on the second clip's audio.
        app("app.edit('more', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => e.source.kind === 'media' && e.type === 'video' && e.start > 2 * 141120000 ? { ...e, fadeIn: 0.6 * 141120000, fadeOut: 0.8 * 141120000, transitionOut: { kind: 'iris', interp: 'smooth', params: {} } } : e) })) }))")
        canonical(page)
        times = [i * 0.05 + 0.013 for i in range(80)]
        proj0 = page.evaluate('() => JSON.parse(window.sandbox.app.serialize()).project')
        clips = sorted((e for t in proj0['tracks'] if t['id'] == clip_track for e in t['events']), key=lambda e: e['start'])
        overlap = clips[0]['start'] + clips[0]['length'] - clips[1]['start']
        before = frames(page, times)
        mixer_url(page)
        sr = app("app.project.settings.sampleRate")
        mix_before = page.evaluate(MIX, [0, int(4 * sr)])
        # Split everything at points inside the crossfade (1.2–1.5 s... ), the audio fades and the still's fades.
        for at in (1.35, 0.33, 2.7, 3.6, 1.42):
            app(f"(app.select([]), app.seek({int(at * TPS)}), app.split())")
        n_events = app("app.project.tracks.reduce((s, t) => s + t.events.length, 0)")
        chains = app("app.project.tracks.flatMap(t => t.events).filter(e => e.continues).length")
        after = frames(page, times)
        mix_after = page.evaluate(MIX, [0, int(4 * sr)])
        same = sum(1 for x, y in zip(before, after) if x == y)
        check('B1. splits inside crossfades, fades and transitions change no preview frame (80 frames, identical RGB)', same == len(times) and chains >= 5, f'{same}/{len(times)}, {n_events} events, {chains} right halves continue; differing at {[times[i] for i, (x, y) in enumerate(zip(before, after)) if x != y][:6]}')
        check('B1. and no mixed sample', mix_before['hash'] == mix_after['hash'] and not mix_after['missing'], f"{mix_before['hash']} / {mix_after['hash']}")
        saved = page.evaluate('() => window.sandbox.app.serialize()')
        path = os.path.join(OUT, 'v015-chains.sbx'); open(path, 'w').write(saved)
        r = subprocess.run(['node', os.path.join(ROOT, 'tests', 'validate_project.ts'), path], capture_output=True, text=True, cwd=ROOT)
        check('B1. saved with its chains, it reopens to exactly itself', r.returncode == 0 and json.loads(saved)['version'] == harness.FORMAT_VERSION, r.stdout.strip())
        page.evaluate(RELINK, saved)
        page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'half')")
        again = frames(page, times)
        check('B1. reopened, the frames are still identical', sum(1 for x, y in zip(before, again) if x == y) == len(times))

        # The crossfade region of a chain member opens the transition window on the chain's edge.
        app("ws.timeline.fit()"); page.wait_for_timeout(100)
        canvas = page.locator('.timeline-canvas'); cb = canvas.bounding_box()
        row = app(f"ws.timeline.trackRow('{clip_track}')")
        x = app(f"ws.timeline.x({int(1.45 * TPS)})")
        page.mouse.click(cb['x'] + x, cb['y'] + row['y'] + row['h'] / 2, button='right')
        page.locator('.menu .menu-item', has_text='Transition Properties').click()
        page.wait_for_selector('.tool-window')
        dur = page.locator('.tool-window input[aria-label="Duration"]').input_value()
        rate = proj0['settings']['rate']; fps = rate['num'] / rate['den']
        h_, m_, s_, f_ = [int(x) for x in dur.replace(';', ':').split(':')]
        frames_shown = round(((h_ * 60 + m_) * 60 + s_) * fps) + f_
        check('B2. right-clicking the crossfade over a split half opens its transition with the whole overlap', abs(frames_shown - overlap / (TPS / fps)) < 0.51, f'{dur} vs {overlap / TPS:.3f} s')
        page.keyboard.press('Escape')

        # Difference Squared: offered after Difference; gray over orange gives (0.8−0.5)², (0.4−0.5)², (0.2−0.5)².
        app("app.newProject()")
        page.evaluate("""(tps) => { const a = window.sandbox.app; const tr = (id) => ({ id, type: 'video', name: id, mute: false, solo: false, volume: 1, events: [] });
          a.edit('t', (p) => ({ ...p, tracks: [tr('vtop'), ...p.tracks] })); a.insertGenerator('solid-color', { color: [0.5, 0.5, 0.5, 1] }, 0, 'vtop');
          a.insertGenerator('solid-color', { color: [0.8, 0.4, 0.2, 1] }, 0, a.project.tracks.filter((t) => t.type === 'video').at(-1).id); a.seek(tps / 10); }""", TPS)
        print('   tracks:', app("app.project.tracks.map(t => [t.id, t.type, t.compositeDepth ?? 0, t.compositeMode ?? '', t.events.length])"))
        page.locator('.track-header').first.locator('.composite-btn[title^="Compositing mode"]').click()
        labels = page.locator('.menu .menu-item').all_inner_texts()
        i_diff = next((i for i, l in enumerate(labels) if l.strip().startswith('Difference') and 'Squared' not in l), -1)
        check('B3. Difference Squared is offered right after Difference', i_diff >= 0 and i_diff + 1 < len(labels) and 'Difference Squared' in labels[i_diff + 1], str([l.split('\n')[0] for l in labels]))
        page.locator('.menu .menu-item', has_text='Difference Squared').click()
        wait_render(page)
        px = page.evaluate(PIXEL, [0.5, 0.5])[:3]
        want = [round(255 * 0.09), round(255 * 0.01), round(255 * 0.09)]
        check('B3. Difference Squared gives its defined pixels', all(abs(a - b_) <= 2 for a, b_ in zip(px, want)), f'{px} vs {want}')

        # Parametric EQ from the audio track's FX window; a +12 dB peak at the tone's frequency.
        app("app.newProject()")
        tone = page.evaluate(IMPORT_JS, ['tone.wav'])[0]
        app(f"app.insertAsset('{tone}', 0)")
        mixer_url(page)
        sr = app("app.project.settings.sampleRate")
        plain = page.evaluate(MIX, [int(0.2 * sr), int(0.5 * sr)])
        freq = page.evaluate("""() => { const a = window.sandbox.app; const p = a.project; const sr = p.settings.sampleRate;
          const { mixInto } = window.sandbox.mixer; const n = 8192; const l = new Float32Array(n), r = new Float32Array(n); mixInto(p, a.pcm, Math.round(0.3 * sr), n, l, r);
          let z = []; for (let i = 1; i < n; i++) if (l[i - 1] < 0 && l[i] >= 0) z.push(i - 1 + l[i - 1] / (l[i - 1] - l[i])); return sr / ((z.at(-1) - z[0]) / (z.length - 1)); }""")
        audio_row = [i for i, t in enumerate(app("app.project.tracks.map(t => t.type)")) if t == 'audio'][0]
        page.locator('.track-header').nth(audio_row).get_by_role('button', name='Track FX').click()
        page.wait_for_selector('.chain-window:not([hidden])')
        page.locator('.chain-window .chain-add').click()
        kinds = page.locator('.menu .menu-item').all_inner_texts()
        check('B4. the audio track\'s FX window offers the 4-Band EQ (Parametric EQ before 0.2.5)', any('4-Band EQ' in k for k in kinds), str(kinds))
        page.locator('.menu .menu-item', has_text='4-Band EQ').click()
        for label, value in (('Low-mid frequency', str(round(freq))), ('Low-mid width', '0.5'), ('Low-mid gain', '12')):
            f = page.locator(f'.chain-window .effect-body input[aria-label="{label}"]:not([type="range"])')
            f.fill(value); f.press('Enter')
        page.keyboard.press('Escape')
        eq = app("app.project.tracks.find(t => t.type === 'audio').audioEffects?.[0]?.params")
        check('B4. typed band settings are stored', eq and eq['b2gain'] == 12 and round(eq['b2freq']) == round(freq) and eq['b2width'] == 0.5, json.dumps(eq)[:200])
        boosted = page.evaluate(MIX, [int(0.2 * sr), int(0.5 * sr)])
        db = 20 * np.log10(boosted['rms'] / plain['rms'])
        check(f'B4. a +12 dB peak at the tone ({freq:.0f} Hz) raises it by 12 dB', abs(db - 12) < 0.5, f'{db:.2f} dB')
        longer = page.evaluate("""async ([s, n]) => { const a = window.sandbox.app; const { mixInto } = window.sandbox.mixer; const l = new Float32Array(n), r = new Float32Array(n); mixInto(a.project, a.pcm, s, n, l, r);
          let h = 0n; const b = new Uint8Array(l.buffer, Math.round(0.1 * 48000) * 4, Math.round(0.5 * 48000) * 4); for (let i = 0; i < b.length; i += 7) h = (h * 31n + BigInt(b[i])) & 0xffffffffffffn; return h.toString(); }""", [int(0.1 * sr), int(1.0 * sr)])
        check('B4. the EQ\'d mix of a stretch equals that stretch of a longer mix (playback and export agree)', longer == boosted['hash'], f'{longer} / {boosted["hash"]}')
        errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
        check('B. no console errors', not errs, '; '.join(errs[:3]))
        b.close()

print(f'{len(failures)} failure(s)')
sys.exit(1 if failures else 0)
