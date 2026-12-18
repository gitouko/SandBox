"""Performance measurements for 0.2.7 (not pass/fail: the numbers depend on the machine; a VM
without a GPU renders WebGL in software, so GPU-bound figures say little about a real GPU).

Video: the paused redraw (request to the end of a read-back, median of 10) of a 1920×1080 project
at the preview's Auto size and at Full:
- halfway through a crossfade of two clips, for the dissolve and each of the 19 new transitions;
- one 1280×720 clip with Scene Rotation and with Dual Fish Eye Stitching;
- each of the four new or expanded generators alone (Noise Texture with five layers, Credit Roll,
  a five-point Color Gradient, Titles & Text with outline and shadow).

On a machine with a GPU, set SANDBOX_GPU=1 (see measure_v025.py).

Usage: python3 tests/e2e/measure_v027.py   (after npm run build); writes out/measure_v027.json
"""
import json, os
from playwright.sync_api import sync_playwright
import harness
import measure_v024 as m
import measure_v025 as v

S = v.S
KINDS = ['dissolve', 'barn-door', 'venetian-blinds', 'star-wipe', 'squeeze', 'split', 'swap', 'zoom', 'spiral', 'flash', 'cross-effect',
         'portals', 'blinds-3d', 'cascade-3d', 'fly-3d', 'shuffle-3d', 'page-loop', 'page-peel', 'page-roll', 'gradient-wipe']
GENERATORS = [
    ('Noise Texture, 5 layers', 'noise-texture', {'style': 'turbulent', 'layers': 5}),
    ('Credit Roll', 'credit-roll', {'text': ' Cast\nAlice\nBob\nCarol\n\n Crew\nRole\tDave'}),
    ('Color Gradient, 5 points', 'color-gradient', {'mode': 'elliptical', 'stops': [0, 1, 0, 0, 1, 0.25, 1, 1, 0, 1, 0.5, 0, 1, 0, 1, 0.75, 0, 0, 1, 1, 1, 1, 0, 1, 1]}),
    ('Titles & Text, outline and shadow', 'text', {'text': 'SandBox', 'outlineWidth': 4, 'shadow': True}),
]


def redraw(page):
    m.settle(page)
    return page.evaluate(m.REDRAW, [10])['median_ms']


def measure(page):
    out = {}
    ids = page.evaluate(harness.IMPORT_JS, ['clipA.mp4', 'clipB.webm'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[1]}', 4 * {S}, null, null)")
    a, b = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').events.map((e) => e.id)")
    page.evaluate(f"() => window.sandbox.app.edit('Overlap', (p) => window.sandbox.transitions.setOverlap(p, '{a}', '{b}', {S}).project)")
    mid = page.evaluate(f"() => {{ const t = window.sandbox.app.project.tracks.find((x) => x.type === 'video'); const [x, y] = t.events; return Math.round((y.start + x.start + x.length) / 2); }}")
    for size in ('auto', 'full'):
        page.evaluate("(q) => window.sandbox.app.setPref('previewQuality', q)", size)
        row = {}
        page.evaluate(f"() => window.sandbox.app.seek({mid})")
        for kind in KINDS:
            page.evaluate(f"(k) => window.sandbox.app.edit('t', (p) => window.sandbox.transitions.setTransition(p, '{b}', 'in', window.sandbox.transitions.createTransition(k)))", kind)
            row[f'transition {kind}'] = redraw(page)
            print(size, kind, row[f'transition {kind}'], flush=True)
        page.evaluate(f"() => window.sandbox.app.seek({S})")
        for kind, q in (('scene-rotation', {'yAngle': 30, 'xAngle': 10}), ('stitching', {})):
            page.evaluate(f"""([k, q]) => window.sandbox.app.edit('fx', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => (e.id === '{a}' ? {{ ...e, effects: [window.sandbox.effects.createEffect(k, q)] }} : e)) }})) }}))""", [kind, q])
            row[kind] = redraw(page)
            print(size, kind, row[kind], flush=True)
        page.evaluate(f"""() => window.sandbox.app.edit('fx', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => (e.id === '{a}' ? {{ ...e, effects: [] }} : e)) }})) }}))""")
        out[size] = row
    # Generators, each alone on a new project.
    for size in ('auto', 'full'):
        page.evaluate("(q) => window.sandbox.app.setPref('previewQuality', q)", size)
        for name, kind, q in GENERATORS:
            page.evaluate("() => window.sandbox.app.newProject()")
            page.evaluate("([k, q]) => { window.sandbox.app.insertGenerator(k, q, 0); window.sandbox.app.seek(141120000); }", [kind, q])
            out[size][name] = redraw(page)
            print(size, name, out[size][name], flush=True)
    return out


def main():
    srv = harness.serve()
    with sync_playwright() as p:
        b, page = v.launch(p)
        page.goto(f'http://127.0.0.1:{srv.server_port}/index.html')
        page.wait_for_function('!!window.sandbox')
        gl = page.evaluate("() => { const g = document.createElement('canvas').getContext('webgl2'); const e = g.getExtension('WEBGL_debug_renderer_info'); return e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER); }")
        result = {'renderer': gl, 'video': measure(page)}
        b.close()
    with open(os.path.join(harness.OUT, 'measure_v027.json'), 'w') as f:
        f.write(json.dumps(result, indent=1))
    print(json.dumps(result, indent=1))


if __name__ == '__main__':
    main()
