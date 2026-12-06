"""Performance measurements for 0.1.4 (not pass/fail checks; the numbers depend on the machine and
say nothing about a real GPU). Run alone, after `npm run build`, with a 0.1.3 build for comparison
(default /tmp/baseline/dist013) and the owner's `test 0.1.3.sbx` in media/.

1. Owner project: full render speed in 0.1.3 and 0.1.4, alternating, twice each; paused preview
   draw time per frame at full quality (every 2nd frame).
2. Compositing: draw time of four full-frame 1080p layers (a clip and three generators) all
   Source Alpha (the direct path), with three of them in blend modes, as a parent group with three
   children, with Track FX on each, and with Video Output FX.
3. The timeline with 10,000 events and 1,000 markers: redraw time, fitted and zoomed.
"""
import urllib.parse, http.server, json, os, sys, threading, time
from playwright.sync_api import sync_playwright
import harness
from harness import launch, MEDIA, OUT, IMPORT_JS

OLD = sys.argv[1] if len(sys.argv) > 1 else '/tmp/baseline/dist013'
TPS = 141120000
R = {}

def server(root):
    class H(harness.Handler):
        def translate_path(self, path):
            p = urllib.parse.unquote(path.split('?')[0])
            if p.startswith('/test-media/'):
                return os.path.join(MEDIA, p[len('/test-media/'):])
            return os.path.join(root, p.lstrip('/'))
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{srv.server_address[1]}/'

URLS = {'0.1.3': server(OLD), '0.1.4': server(harness.DIST)}
OPEN = """async (t) => { const { app, workspace } = window.sandbox; await workspace.openText(t, 'owner.sbx');
  const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1696201022000 });
  return await app.relink(Object.values(app.project.assets)[0], f, null); }"""
SAVE_TO = """async (name) => { const root = await navigator.storage.getDirectory();
  const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""
sbx = open(os.path.join(MEDIA, 'test 0.1.3.sbx')).read()

def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=30000)

def draw_ms(page, times):
    out = []
    for t in times:
        page.evaluate(f"() => window.sandbox.app.seek({t})")
        wait_render(page)
        out.append(page.evaluate("() => window.sandbox.app.player.lastRenderMs"))
    out.sort()
    return {'median_ms': round(out[len(out) // 2], 1), 'p90_ms': round(out[int(len(out) * 0.9)], 1), 'n': len(out)}

def render_s(page, name):
    page.evaluate(SAVE_TO, name)
    page.evaluate("() => document.querySelector('.timeline-canvas')?.focus()")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
    t0 = time.time()
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=900_000)
    return time.time() - t0

with sync_playwright() as p:
    pages = {}
    for build, url in URLS.items():
        b, page, logs = launch(p, 1600, 1000)
        page.on('dialog', lambda d: d.accept())
        page.goto(url)
        page.wait_for_function('window.sandbox')
        page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
        page.evaluate(OPEN, sbx)
        pages[build] = (b, page)
    for build in URLS:
        R[f'owner_preview_draw_{build}'] = draw_ms(pages[build][1], [f * TPS // 60 for f in range(0, 304, 2)])
    for i in range(2):
        for build in URLS:
            s = render_s(pages[build][1], f'perf14-{build}-{i}.mp4')
            R.setdefault(f'owner_render_fps_{build}', []).append(round(304 / s, 2))
    print(json.dumps(R), flush=True)
    pages['0.1.3'][0].close()
    b, page = pages['0.1.4']

    # 2. Compositing.
    page.evaluate('() => window.sandbox.app.newProject()')
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
    clip = page.evaluate(IMPORT_JS, ['clipA.mp4'])[0]
    page.evaluate(f"""() => {{ const a = window.sandbox.app;
      const tr = (id) => ({{ id, type: 'video', name: id, mute: false, solo: false, volume: 1, events: [] }});
      a.edit('tracks', (p) => ({{ ...p, tracks: [tr('g1'), tr('g2'), tr('g3'), ...p.tracks] }}));
      a.insertAsset('{clip}', 0, a.project.tracks.find((t) => t.type === 'video' && !['g1', 'g2', 'g3'].includes(t.id)).id);
      a.insertGenerator('color-gradient', {{ color1: [1, 0.2, 0.1, 0.8], color2: [0.1, 0.3, 1, 0.8] }}, 0, 'g1');
      a.insertGenerator('checkerboard', {{ rotation: 20 }}, 0, 'g2');
      a.insertGenerator('shapes', {{ size: [1200, 700], color: [0.9, 0.9, 0.2, 1] }}, 0, 'g3');
      window.__base = a.project; }}""")
    times = [int((0.5 + i * 0.1) * TPS) for i in range(30)]
    fx = "[{ id: 'h', kind: 'hsl', bypass: false, params: { hue: 0.1, saturation: 1.2, lightness: 1 } }]"
    for label, js in (
        ('four_layers_source_alpha', ""),
        ('three_in_blend_modes', "p.tracks.map((t, i) => i < 3 ? { ...t, compositeMode: ['screen', 'multiply', 'overlay'][i] } : t)"),
        ('parent_with_three_children', "p.tracks.map((t, i) => i === 0 ? { ...t, compositeMode: 'overlay', parentMode: 'add' } : i < 3 ? { ...t, compositeDepth: 1, compositeMode: 'screen' } : t)"),
        ('track_fx_on_each', f"p.tracks.map((t) => t.type === 'video' ? {{ ...t, videoEffects: {fx} }} : t)"),
        ('output_fx', None),
    ):
        page.evaluate("() => window.sandbox.app.edit('reset', () => window.__base)")
        if js: page.evaluate(f"() => window.sandbox.app.edit('setup', (p) => ({{ ...p, tracks: {js} }}))")
        if js is None: page.evaluate(f"() => window.sandbox.app.edit('setup', (p) => ({{ ...p, outputEffects: {fx} }}))")
        R[f'compositing_{label}'] = draw_ms(page, times)
    print(json.dumps({k: v for k, v in R.items() if k.startswith('compositing')}), flush=True)

    # 3. Timeline with 10,000 events and 1,000 markers.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.newProject(); const F = {TPS} / 30;
      a.edit('many', (p) => {{ const t = p.tracks.find((x) => x.type === 'video');
        const ev = (i) => ({{ id: 'e' + i, type: 'video', start: i * 10 * F, length: 8 * F, offset: 0, groupId: null,
          source: {{ kind: 'generated', generator: 'solid-color', params: {{ color: [i % 2, 0.3, 0.5, 1] }} }},
          panCrop: {{ keepAspect: true, keys: [{{ time: 0, interp: 'linear', x: 960, y: 540, w: 1920, h: 1080, rotation: 0, flipH: false, flipV: false, crop: [0, 0, 0, 0] }}] }}, effects: [], opacity: 1 }});
        return {{ ...p, markers: Array.from({{ length: 1000 }}, (_, i) => ({{ id: 'm' + i, time: i * 100 * F, name: i % 10 ? '' : 'Marker ' + i }})),
          tracks: p.tracks.map((x) => x === t ? {{ ...x, events: Array.from({{ length: 10000 }}, (_, i) => ev(i)) }} : x) }}; }}); }}""")
    for label, js in (('fitted', 'tl.fit()'), ('zoomed', 'tl.zoom(400)')):
        R[f'timeline_10000_events_1000_markers_{label}'] = page.evaluate(f"""() => {{ const tl = window.sandbox.workspace.timeline; {js};
          const ts = []; for (let i = 0; i < 40; i++) {{ const t0 = performance.now(); tl.draw(); ts.push(performance.now() - t0); }}
          ts.sort((a, b) => a - b); return {{ median_ms: +ts[20].toFixed(2), p90_ms: +ts[36].toFixed(2) }}; }}""")
    print(json.dumps({k: v for k, v in R.items() if k.startswith('timeline')}), flush=True)
    b.close()

print(json.dumps(R, indent=1))
json.dump(R, open(os.path.join(OUT, 'perf014.json'), 'w'), indent=1)
