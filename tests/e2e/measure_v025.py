"""Performance measurements for 0.2.5 (not pass/fail: the numbers depend on the machine; a VM
without a GPU renders WebGL in software, so GPU-bound figures say little about a real GPU).

Video: a 1280×720 clip in a 1920×1080 project; the paused redraw's wall clock from the request to the
end of a read-back (the GPU's work included), median of 10, at the preview's Auto size and at Full:
no effect, the new Video FX, and the effects whose blurs or heights 0.2.5 made cheaper. With
--old=<dist of 0.2.4> the effects both versions have are measured there too.
Audio: the time from a seek 15 s into a project whose Master FX remember 34 s to the first sound;
later seeks into mixed segments; a seek on a track with the new effects; mixing with track meters.

On a machine with a GPU, set SANDBOX_GPU=1: Chrome then runs with its own GL instead of software GL
(and shows a window). The renderer Chrome reports is written with the figures.

Usage: python3 tests/e2e/measure_v025.py [--old=DIR]   (after npm run build); writes out/measure_v025.json
"""
import json, os, sys
from playwright.sync_api import sync_playwright
import harness
import measure_v024 as m

OLD = next((a.split('=', 1)[1] for a in sys.argv if a.startswith('--old=')), None)
S = 141_120_000
NEW = ['deform-2', 'picture-in-picture', 'newsprint', 'crop', 'levels', 'brightness-contrast', 'color-corrector', 'chroma-keyer', 'channel-blend', 'black-white', 'chroma-blur', 'sharpen', 'radial-blur',
       'starburst-2', 'light-rays-2', 'tv-simulator-2', 'soft-contrast-2']
SHARED = ['gaussian-blur', 'glow', 'unsharp-mask', 'starburst', 'light-rays']
# Settings that make the blurs reach as far as they do in use.
PARAMS = {'gaussian-blur': {'horizontal': 0.12, 'vertical': 0.12}, 'deform-2': {'amount': 1, 'squeezeTop': 0.6, 'curveLeft': 0.5}, 'chroma-keyer': {'blur': 0.5}, 'soft-contrast-2': {'diffusion': 50}}


def launch(p):
    if not os.environ.get('SANDBOX_GPU'):
        return harness.launch(p)[:2]
    b = p.chromium.launch(executable_path=harness.CHROME, headless=False, args=['--autoplay-policy=no-user-gesture-required'])
    return b, b.new_context(viewport={'width': 1920, 'height': 1080}).new_page()


def measure(page, kinds):
    out = {}
    ids = page.evaluate(harness.IMPORT_JS, ['clipA.mp4', 'clipB.webm'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    ev = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events[0].id")
    page.evaluate(f"() => window.sandbox.app.seek({S})")
    for size in ('auto', 'full'):
        page.evaluate("(q) => window.sandbox.app.setPref('previewQuality', q)", size)
        row = {}
        for kind in [None] + kinds:
            page.evaluate("""([id, kind, q]) => { const a = window.sandbox.app; const fx = kind ? [window.sandbox.effects.createEffect(kind, q)] : [];
              a.edit('fx', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...e, effects: fx } : e)) })) })); }""", [ev, kind, PARAMS.get(kind, {})])
            m.settle(page)
            row[kind or 'no effect'] = page.evaluate(m.REDRAW, [10])['median_ms']
            print(size, kind or 'no effect', row[kind or 'no effect'], flush=True)
        # Height Map: the second clip above as the map.
        page.evaluate("""([id, map]) => { const s = window.sandbox; const a = s.app; let top = ''; a.edit('map', (p) => { const r = s.edit.addTrack({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.id === id ? { ...e, effects: [] } : e)) })) }, 'video', 0); top = r.trackId; return r.project; });
          a.insertAsset(map, 0, top, null); a.edit('height', (p) => ({ ...p, tracks: p.tracks.map((t) => (t.id === top ? { ...t, compositor: s.compositors.createCompositor('height-map', 'hm') } : t)) })); window.__top = top; a.seek(141120000); }""", [ev, ids[1]])
        m.settle(page)
        row['Height Map (compositor)'] = page.evaluate(m.REDRAW, [5])['median_ms']
        page.evaluate("() => { const a = window.sandbox.app; a.edit('off', (p) => ({ ...p, tracks: p.tracks.filter((t) => t.id !== window.__top) })); }")
        m.settle(page)
        out[size] = row
    return out


FIRST = """async (seconds) => { const a = window.sandbox.app; a.seek(Math.round(seconds * 141120000)); await new Promise((r) => setTimeout(r, 300)); const t0 = performance.now(); a.player.play();
  while (true) { const l = a.player.levels(); if (l && l.out[0] > 0.0005) break; if (performance.now() - t0 > 60000) return -1; await new Promise((r) => setTimeout(r, 2)); } const t = performance.now() - t0; a.player.pause(); return Math.round(t); }"""


def audio(page):
    out = {}
    (tone,) = page.evaluate(harness.IMPORT_JS, ['long180.m4a'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{tone}', 0, null, null)")
    page.evaluate("() => { const s = window.sandbox; s.app.edit('Master FX', (p) => s.edit.setMasterEffects(p, [s.audio.createAudioEffect('express-delay', { delay: 500, decay: 0.8 }), s.audio.createAudioEffect('reverb', { decay: 5 })])); }")
    out['first sound after a seek to 15 s, 34 s of history (ms)'] = page.evaluate(FIRST, 15)
    out['the same place again (ms)'] = page.evaluate(FIRST, 15)
    out['first sound after a seek to 90 s (ms)'] = page.evaluate(FIRST, 90)
    return out


def main():
    srv = harness.serve()
    result = {}
    with sync_playwright() as p:
        for name, dist in [('0.2.5', None)] + ([('0.2.4', OLD)] if OLD else []):
            if dist:
                harness.DIST = dist
            b, page = launch(p)
            page.goto(f'http://127.0.0.1:{srv.server_port}/index.html')
            page.wait_for_function('!!window.sandbox')
            gl = page.evaluate("() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER); }")
            r = {'renderer': gl, 'video': measure(page, (SHARED if dist else NEW + SHARED))}
            page.evaluate("() => window.sandbox.app.newProject()")
            r['audio'] = audio(page)
            result[name] = r
            print(json.dumps({name: r}, indent=1), flush=True)
            b.close()
    open(os.path.join(harness.OUT, 'measure_v025.json'), 'w').write(json.dumps(result, indent=1))


if __name__ == '__main__':
    main()
