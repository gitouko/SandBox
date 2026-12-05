"""Performance measurements for 0.1.3 (not pass/fail checks; the numbers depend on the machine and
say nothing about a real GPU). Run alone, after `npm run build`, with a 0.1.2 build for comparison
(default /tmp/baseline/dist012) and the owner's project in media/.

1. Owner project: full render wall time in 0.1.2 and 0.1.3, alternating, twice each; paused
   preview draw time per frame at full quality (every 2nd frame).
2. Effect order: draw time of a 1280×720 clip at full 1080p quality with no effects, with HSL,
   Invert and Vignette after Pan/Crop, and with the same three before Pan/Crop (zoomed in 2× and
   zoomed out to half size).
3. Transitions and generators: draw time inside a dissolve, a clock wipe and an iris, and of each
   generator.
4. The Event FX window's keyframe hierarchy with 500 keys spread over Pan/Crop and a vignette's
   parameters: refresh (`sync`) plus draw.
"""
import urllib.parse, base64, http.server, json, os, sys, threading, time
from playwright.sync_api import sync_playwright
import harness
from harness import launch, MEDIA, OUT, IMPORT_JS

# --later: only parts 3 and 4.
LATER = '--later' in sys.argv
if LATER: sys.argv.remove('--later')
OLD = sys.argv[1] if len(sys.argv) > 1 else '/tmp/baseline/dist012'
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

URLS = {'0.1.2': server(OLD), '0.1.3': server(harness.DIST)}
OPEN = """async (t) => { const { app, workspace } = window.sandbox; await workspace.openText(t, 'owner.sbx');
  const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1696201022000 });
  return await app.relink(Object.values(app.project.assets)[0], f, null); }"""
SAVE_TO = """async (name) => { const root = await navigator.storage.getDirectory();
  const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""
sbx = open(os.path.join(MEDIA, harness.OWNER_SBX)).read()

def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=30000)

def draw_ms(page, times, repeat=1):
    out = []
    for t in times:
        for _ in range(repeat):
            page.evaluate(f"() => {{ const a = window.sandbox.app; a.seek({t}); }}")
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
    # 1. Owner project.
    for build in (() if LATER else ('0.1.2', '0.1.3')):
        R[f'owner_preview_draw_{build}'] = draw_ms(pages[build][1], [f * TPS // 60 for f in range(0, 304, 2)])
    for i in range(0 if LATER else 2):
        for build in ('0.1.2', '0.1.3'):
            s = render_s(pages[build][1], f'perf-{build}-{i}.mp4')
            R.setdefault(f'owner_render_fps_{build}', []).append(round(304 / s, 2))
    print(json.dumps({k: v for k, v in R.items() if k.startswith('owner')}), flush=True)
    pages['0.1.2'][0].close()
    b, page = pages['0.1.3']

    # 2. Effect order.
    page.evaluate('() => window.sandbox.app.newProject()')
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
    ids = page.evaluate(IMPORT_JS, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0)")
    times = [int((0.5 + i * 0.1) * TPS) for i in range(30)]
    def setup(n_before, zoom):
        page.evaluate(f"""() => {{ const a = window.sandbox.app; a.edit('fx', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => e.type !== 'video' ? e : {{
          ...e, panCropIndex: {n_before} || undefined,
          panCrop: {{ ...e.panCrop, keys: e.panCrop.keys.map((k) => ({{ ...k, w: k.w * {zoom}, h: k.h * {zoom} }})) }},
          effects: [{{ id: 'h', kind: 'hsl', bypass: false, params: {{ hue: 0.1, saturation: 0.5, lightness: 1.1 }} }}, {{ id: 'i', kind: 'invert', bypass: false, params: {{ amount: 0.3 }} }},
            {{ id: 'v', kind: 'vignette', bypass: false, params: {{ outer: 0.8, inner: 0.1, aspect: 1, center: [0.5, 0.5], rotation: 0, feather: 4, color: [0, 0, 0, 1], invert: false }} }}] }}) }})) }})); }}""")
    page.evaluate("() => { window.__base = window.sandbox.app.project; }")
    if not LATER: R['clip_720p_no_effects'] = draw_ms(page, times)
    for label, n_before, zoom in () if LATER else (('three_effects_after_pancrop', 0, 1), ('three_effects_before_pancrop', 3, 1), ('three_before_pancrop_zoomed_in_2x', 3, 0.5), ('three_before_pancrop_shown_half_size', 3, 2)):
        page.evaluate("() => window.sandbox.app.edit('reset', () => window.__base)")
        setup(n_before, zoom)
        R[label] = draw_ms(page, times)
    print(json.dumps({k: v for k, v in R.items() if 'effects' in k or 'pancrop' in k}), flush=True)

    # 3. Transitions and generators.
    page.evaluate('() => window.sandbox.app.newProject()')
    page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
    red = page.evaluate("() => window.sandbox.app.insertGenerator('solid-color', { color: [1, 0, 0, 1] }, 0)")
    blue = page.evaluate(f"() => window.sandbox.app.insertGenerator('checkerboard', {{}}, {5 * TPS})")
    times = [int((4.6 + i * 0.03) * TPS) for i in range(25)]
    for kind, params in (('dissolve', {}), ('clock-wipe', {}), ('iris', {'shape': 'oval'}), ('push', {'direction': 'left'})):
        page.evaluate(f"(id) => window.sandbox.app.dropTransition({{ kind: '{kind}', interp: 'smooth', params: {json.dumps(params)} }}, id, {int(5.2 * TPS)})", blue)
        R[f'transition_{kind}'] = draw_ms(page, times)
    for g, params in (('solid-color', {}), ('color-gradient', {'mode': 'radial'}), ('checkerboard', {'rotation': 30}), ('shapes', {'shape': 'ellipse'})):
        page.evaluate('() => window.sandbox.app.newProject()')
        page.evaluate(f"() => window.sandbox.app.insertGenerator('{g}', {json.dumps(params)}, 0)")
        # Animated (every frame a new texture) to measure generation, not the cache.
        page.evaluate("""() => window.sandbox.app.edit('anim', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => {
          const q = e.source.params; const k = Object.keys(q).find((x) => typeof q[x] === 'number'); if (!k) return e;
          return { ...e, source: { ...e.source, anim: { [k]: [{ time: 0, interp: 'linear', value: q[k] }, { time: 4 * 141120000, interp: 'linear', value: q[k] * 0.5 + 0.1 }] } } }; }) })) }))""")
        R[f'generator_{g}_animated'] = draw_ms(page, [int((0.2 + i * 0.1) * TPS) for i in range(25)])
    print(json.dumps({k: v for k, v in R.items() if k.startswith(('transition', 'generator'))}), flush=True)

    # 4. Keyframe hierarchy with 500 keys.
    page.evaluate(OPEN, sbx)
    ev = 'b25a281b6fc2'
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const F = {TPS} / 60;
      a.edit('many keys', (p) => ({{ ...p, tracks: p.tracks.map(t => ({{ ...t, events: t.events.map(e => {{ if (e.id !== '{ev}') return e;
        const fx = e.effects[0]; const n = 50; const times = Array.from({{ length: n }}, (_, i) => e.offset + i * 3 * F);
        const anim = {{}}; for (const k of ['outer', 'inner', 'aspect', 'center', 'rotation', 'feather', 'color', 'invert']) anim[k] = times.map((t, i) => ({{ time: t, interp: ['linear', 'fast', 'slow', 'smooth', 'sharp', 'hold'][i % 6], value: k === 'center' ? [0.5, 0.4 + (i % 3) * 0.1] : k === 'color' ? [i % 2, 0, 0, 1] : k === 'invert' ? i % 2 === 1 : (fx.params[k] ?? 1) * (1 + (i % 4) * 0.05) }}));
        return {{ ...e, length: 10 * {TPS}, effects: [{{ ...fx, params: {{ ...fx.params, center: [0.5, 0.5] }}, anim }}], panCrop: {{ ...e.panCrop, keys: Array.from({{ length: 100 }}, (_, i) => ({{ ...e.panCrop.keys[0], time: e.offset + i * 3 * F + F, interp: 'smooth', x: 300 + (i % 9) * 10 }})) }} }}; }}) }})) }}));
      a.seek({432768000} + 20 * F); a.select(['{ev}']); window.sandbox.workspace.eventWindow.open('{ev}', 'pancrop'); }}""")
    page.wait_for_selector('canvas.key-canvas')
    time.sleep(1.0)
    # Expand every row so all curves draw.
    page.evaluate("() => { const kv = window.sandbox.workspace.eventWindow.keys; for (const b of document.querySelectorAll('.key-labels .key-expand[aria-expanded=\"false\"]')) b.click(); }")
    time.sleep(0.5)
    R['keyframe_hierarchy_500_keys'] = page.evaluate("""() => { const kv = window.sandbox.workspace.eventWindow.keys; const e = kv.current();
      const keys = (e.effects[0].anim ? Object.values(e.effects[0].anim).reduce((s, k) => s + k.length, 0) : 0) + e.panCrop.keys.length;
      const ts = []; for (let i = 0; i < 30; i++) { const t0 = performance.now(); kv.sync(); kv.draw(); ts.push(performance.now() - t0); }
      ts.sort((a, b) => a - b); return { keys, rows: kv.visible.length, median_ms: +ts[15].toFixed(1), p90_ms: +ts[27].toFixed(1) }; }""")
    print(json.dumps(R['keyframe_hierarchy_500_keys']), flush=True)
    b.close()

print(json.dumps(R, indent=1))
json.dump(R, open(os.path.join(OUT, 'perf.json'), 'w'), indent=1)
