"""Performance measurements for 0.2.4 (not pass/fail: the numbers depend on the machine; this VM
renders WebGL in software, so GPU-bound figures say little about a real GPU).

Video: on a 1280×720 clip in a 1920×1080 project, the paused-frame redraw cost (wall clock from
the redraw request to the end of a read-back, so the GPU's work is included) at the preview's Auto size and at Full, with no effect and with
each of the nineteen 0.2.4 Video FX at its default; the three custom compositors (a second clip
above as the map); Test Pattern alone. Determinism: TV Simulator and Film Effects drawn twice at
the same frame give the same picture.

Audio: WAV renders (wall clock, through the Render dialog) of 20 s of two tones with no effects,
with Reverb on the master, and with ExpressFX Delay and Reverb on each of 40 short events
(Event FX); the time from a seek 15 s into a project with a stateful master chain to the first
audible block (deep seek); the player's block preparation counted as underruns if any.

Usage: python3 tests/e2e/measure_v024.py  (after npm run build); writes out/measure_v024.json
"""
import base64, json, os, time
from playwright.sync_api import sync_playwright
import harness

S = 141_120_000
R = {}

REDRAW = """async ([n]) => {
  const a = window.sandbox.app; const pl = a.player; const ts = [];
  for (let i = 0; i < n; i++) {
    // Wall clock from the request to the read-back's end: WebGL calls return before the GPU has
    // drawn, so the player's own lastRenderMs (CPU submission only) would leave the GPU work out.
    pl.lastRenderMs = -1; const t0 = performance.now(); pl.requestRender();
    while (pl.lastRenderMs < 0 || pl.stillRunning) await new Promise((r) => setTimeout(r, 1));
    a.compositor.readPixels(); ts.push(performance.now() - t0);
  }
  ts.sort((x, y) => x - y);
  return { median_ms: +ts[ts.length >> 1].toFixed(1), p90_ms: +ts[Math.floor(ts.length * 0.9)].toFixed(1), n };
}"""
SIG = """() => { const px = window.sandbox.app.compositor.readPixels(); let s = 0; for (let i = 0; i < px.length; i += 4) s = (s * 31 + px[i] + 7 * px[i + 1] + 13 * px[i + 2]) % 1000000007; return s; }"""
KINDS = ['swirl', 'gradient-map', 'light-rays', 'soft-contrast', 'threshold', 'wave', 'cookie-cutter', 'radial-pixelate', 'tv-simulator', 'pinch-punch',
         'unsharp-mask', 'pixelate', 'glow', 'film-effects', 'color-corrector-secondary', 'sepia', 'starburst', 'lens-flare', 'border']

OPFS_SAVE = """async (name) => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""


def settle(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=60000)
    page.wait_for_timeout(100)


def set_fx(page, ev, kind):
    page.evaluate("""([id, kind]) => { const a = window.sandbox.app; const fx = kind ? [window.sandbox.effects.createEffect(kind)] : [];
      a.edit('fx', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => e.id === id ? { ...e, effects: fx } : e) })) })); }""", [ev, kind])
    settle(page)


def render_wav_ms(page, name):
    page.evaluate(OPFS_SAVE, name)
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog select[aria-label=Format]', timeout=10000)
    page.select_option('.dialog select[aria-label=Format]', 'wav')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=60000)
    t0 = time.perf_counter()
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=600000)
    return round((time.perf_counter() - t0) * 1000)


def main():
    srv = harness.serve()
    with sync_playwright() as p:
        b, page, logs = harness.launch(p)
        page.goto(f'http://127.0.0.1:{srv.server_port}/')
        page.wait_for_function('window.sandbox && window.sandbox.app')
        renderer = page.evaluate("() => { const gl = document.createElement('canvas').getContext('webgl2'); const d = gl.getExtension('WEBGL_debug_renderer_info'); return d ? gl.getParameter(d.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); }")
        R['renderer'] = renderer
        clip, clipb = page.evaluate(harness.IMPORT_JS, ['clipA.mp4', 'clipB.webm'])
        page.evaluate(f"() => {{ const a = window.sandbox.app; a.edit('1080p', (p) => ({{ ...p, settings: {{ ...p.settings, width: 1920, height: 1080 }} }})); a.insertAsset('{clip}', 0, null, null); a.seek(Math.round(1.5 * {S})); }}")
        settle(page)
        ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
        video = {}
        for q in ('auto', 'full'):
            page.evaluate(f"() => window.sandbox.app.setPref('previewQuality', '{q}')")
            settle(page)
            row = {'none': page.evaluate(REDRAW, [15])}
            for k in KINDS:
                set_fx(page, ev, k)
                row[k] = page.evaluate(REDRAW, [10])
            set_fx(page, ev, None)
            video[q] = row
            video[q + '_size'] = page.evaluate("() => [window.sandbox.app.compositor.canvas.width, window.sandbox.app.compositor.canvas.height]")
        R['video_fx_redraw'] = video
        # Determinism of the time-based effects.
        det = {}
        for k in ('tv-simulator', 'film-effects'):
            set_fx(page, ev, k)
            a1 = page.evaluate(SIG)
            page.evaluate("() => window.sandbox.app.player.requestRender()")
            settle(page)
            det[k] = a1 == page.evaluate(SIG)
        set_fx(page, ev, None)
        R['deterministic_same_frame'] = det
        # Compositors: a second clip above as the map.
        page.evaluate(f"""() => {{ const a = window.sandbox.app; const s = window.sandbox; a.edit('top', (p) => s.edit.addTrack(p, 'video', 0).project);
          const top = a.project.tracks.find((t) => t.type === 'video'); a.insertAsset('{clipb}', 0, top.id, null); }}""")
        top = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').id")
        comp = {}
        for q in ('auto', 'full'):
            page.evaluate(f"() => window.sandbox.app.setPref('previewQuality', '{q}')")
            page.evaluate(f"() => window.sandbox.app.setCompositor('{top}', null)")
            settle(page)
            row = {'source-alpha': page.evaluate(REDRAW, [10])}
            for k in ('displacement-map', 'height-map', 'bump-map'):
                page.evaluate(f"() => window.sandbox.app.setCompositor('{top}', '{k}')")
                settle(page)
                row[k] = page.evaluate(REDRAW, [10])
            comp[q] = row
        R['compositor_redraw'] = comp
        page.evaluate("() => window.sandbox.app.newProject()")
        page.evaluate("() => window.sandbox.app.insertGenerator('test-pattern', { pattern: 'smpte-ntsc', level: 0.75 }, 0)")
        page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
        settle(page)
        R['test_pattern_redraw_full_1080p'] = page.evaluate(REDRAW, [15])
        # Audio.
        page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
        page.evaluate("() => window.sandbox.app.newProject()")
        tone, = page.evaluate(harness.IMPORT_JS, ['tone.wav'])
        page.evaluate(f"""() => {{ const a = window.sandbox.app; for (let i = 0; i < 40; i++) a.insertAsset('{tone}', Math.round(i * 0.5 * {S}), null, null); }}""")
        audio = {'events': page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).length")}
        audio['wav_ms_plain'] = render_wav_ms(page, 'm24 plain.wav')
        page.evaluate("() => { const a = window.sandbox.app; const s = window.sandbox; a.edit('m', (p) => s.edit.setMasterEffects(p, [s.audio.createAudioEffect('reverb', { decay: 4 })])); }")
        audio['wav_ms_master_reverb'] = render_wav_ms(page, 'm24 master.wav')
        page.evaluate("""() => { const a = window.sandbox.app; const s = window.sandbox; a.edit('e', (p) => ({ ...s.edit.setMasterEffects(p, []), tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => e.type === 'audio' ? { ...e, effects: [s.audio.createAudioEffect('express-delay', { delay: 300, decay: 0.6 }), s.audio.createAudioEffect('reverb', {})] } : e) })) })); }""")
        audio['wav_ms_event_fx_40'] = render_wav_ms(page, 'm24 events.wav')
        page.evaluate("""() => { const a = window.sandbox.app; const s = window.sandbox; a.edit('m2', (p) => s.edit.setMasterEffects({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => ({ ...e, effects: [] })) })) }, [s.audio.createAudioEffect('express-delay', { delay: 500, decay: 0.8 }), s.audio.createAudioEffect('reverb', { decay: 5 })])); }""")
        seek = page.evaluate("""async () => { const a = window.sandbox.app; const pl = a.player; const out = [];
          for (const sec of [15, 5, 18]) { const t0 = performance.now(); a.seek(Math.round(sec * 141120000)); pl.play();
            let lv = null; while (!(lv = pl.levels()) && performance.now() - t0 < 10000) await new Promise((r) => setTimeout(r, 5));
            out.push(+(performance.now() - t0).toFixed(0)); pl.pause(); await new Promise((r) => setTimeout(r, 200)); }
          return out; }""")
        audio['deep_seek_to_first_audible_block_ms'] = seek
        R['audio'] = audio
        R['page_errors'] = [l for l in logs if l.startswith('pageerror')][:5]
        b.close()
    srv.shutdown()
    path = os.path.join(harness.OUT, 'measure_v024.json')
    with open(path, 'w') as f:
        json.dump(R, f, indent=1)
    print(json.dumps(R, indent=1))


if __name__ == '__main__':
    main()
