"""Mask performance measurements for 0.2.3 (not pass/fail: the numbers depend on the machine; this VM
renders WebGL in software (SwiftShader), so GPU-bound figures say little about a real GPU).

Synthetic, on a 1280×720 clip at 1.5 s, the paused-frame redraw cost (draw plus a read-back that
waits for the GPU) with: no mask; a static rectangle; a static ellipse feathered both ways by 5 %;
the same ellipse animated between two keyframes (its shape differs on every frame, so the coverage
is rasterized again per frame: measured by stepping one frame per redraw); four feathered paths
(positive and negative); a mask with Apply to FX on and one Gaussian Blur after Pan/Crop. Also the
CPU rasterization alone (maskCoverage) at 1280×720 for the same shapes.

Then THE EPICNESS OF FLIPPY (skipped when absent; its media relinked to fredcrazy.mp4): paused
frames over each masked event's span against the same frames with masks switched off, and a 3 s
MP4 region render over the first masked event with masks on and off.

Usage: python3 tests/e2e/measure_v023.py  (after npm run build)
"""
import json, os, sys, time
from playwright.sync_api import sync_playwright
import harness

TPS = 141_120_000
VEG = os.path.join(harness.MEDIA, 'veg')
FLIPPY = 'THE EPICNESS OF FLIPPY VEG FILE.veg'
R = {}

REDRAW = """async ([n, step]) => {
  // Paused redraws: the draw plus a read-back that waits for the GPU. With step > 0 each redraw
  // first moves the cursor by one frame (so an animated mask changes every time).
  const a = window.sandbox.app; const pl = a.player; const ts = [];
  const r = a.project.settings.rate; const frame = Math.round(141120000 * r.den / r.num);
  const t0 = pl.time();
  for (let i = 0; i < n; i++) {
    if (step) { a.seek(t0 + (i % 20) * frame); while (pl.stillRunning) await new Promise((r) => setTimeout(r, 1)); }
    // Wall clock from the request to the read-back's end (0.2.4 correction: lastRenderMs alone is
    // the CPU submission; the GPU's work could finish during the wait and be left out).
    pl.lastRenderMs = -1; const t0 = performance.now(); pl.requestRender();
    while (pl.lastRenderMs < 0 || pl.stillRunning) await new Promise((r) => setTimeout(r, 1));
    a.compositor.readPixels(); ts.push(performance.now() - t0);
  }
  if (step) a.seek(t0);
  const mean = ts.reduce((x, y) => x + y, 0) / n; ts.sort((x, y) => x - y);
  return { mean_ms: +mean.toFixed(1), median_ms: +ts[ts.length >> 1].toFixed(1), p90_ms: +ts[Math.floor(ts.length * 0.9)].toFixed(1), n };
}"""
MEAN = """() => { const px = window.sandbox.app.compositor.readPixels(); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return +(s / (px.length / 4) / 3).toFixed(2); }"""
SET_MASK = """([id, js]) => { const s = window.sandbox; const m = s.mask; const a = s.app;
  const e = a.project.tracks.flatMap((t) => t.events).find((x) => x.id === id);
  const W = a.project.assets[e.source.assetId].video.width, H = a.project.assets[e.source.assetId].video.height;
  const T = 141120000;
  const mask = new Function('m', 'W', 'H', 'T', 'e', 's', 'return ' + js)(m, W, H, T, e, s);
  a.edit('mask', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((x) => (x.id === id ? { ...x, panCrop: { ...x.panCrop, ...(mask ? { mask } : {}) }, ...(mask === null ? { panCrop: (({ mask: _, ...rest }) => rest)(x.panCrop) } : {}) } : x)) })) }));
  return [W, H]; }"""
FEATHER = "(p, f, k) => ({ ...p, feather: f, featherAmount: k })"
RASTER = """([js, n]) => { const s = window.sandbox; const m = s.mask; const W = 1280, H = 720, T = 141120000;
  const mask = new Function('m', 'W', 'H', 'T', 'e', 's', 'return ' + js)(m, W, H, T, { offset: 0 }, s);
  const ts = []; let cov = 0;
  for (let i = 0; i < n; i++) { const st = m.maskAt({ keys: [], mask }, (i % 10) * Math.round(T / 30), [W, H]); const t0 = performance.now(); const c = m.maskCoverage(st, [W, H], W, H); ts.push(performance.now() - t0); cov = c.data ? c.data.reduce((x, y) => x + y, 0) / c.data.length : 0; }
  ts.sort((x, y) => x - y); return { median_ms: +ts[ts.length >> 1].toFixed(1), p90_ms: +ts[Math.floor(ts.length * 0.9)].toFixed(1), coverage: +cov.toFixed(3) }; }"""

SHAPES = {
    'rect': "m.createMask(e.offset, [m.rectanglePath('r', W * 0.2, H * 0.2, W * 0.8, H * 0.8)])",
    'ellipse_feather_both_5pct': f"m.createMask(e.offset, [({FEATHER})(m.ellipsePath('o', W * 0.2, H * 0.1, W * 0.8, H * 0.9), 'both', 0.05)])",
    'ellipse_animated': f"(() => {{ const k0 = m.createMask(e.offset, [({FEATHER})(m.ellipsePath('o', W * 0.2, H * 0.1, W * 0.8, H * 0.9), 'both', 0.05)]); return m.writeMaskAt(k0, e.offset + 2 * T, (ps) => ps.map((p) => m.transformPath(p, m.affineAbout(W / 2, H / 2, 0.5, 0.5, 90)))); }})()",
    'four_paths_feathered': f"m.createMask(e.offset, [({FEATHER})(m.ellipsePath('a', W * 0.05, H * 0.05, W * 0.5, H * 0.5), 'both', 0.03), ({FEATHER})(m.ellipsePath('b', W * 0.5, H * 0.05, W * 0.95, H * 0.5), 'out', 0.03), ({FEATHER})(m.rectanglePath('c', W * 0.1, H * 0.5, W * 0.9, H * 0.95), 'in', 0.02), {{ ...({FEATHER})(m.ellipsePath('d', W * 0.4, H * 0.3, W * 0.6, H * 0.7), 'both', 0.02), mode: 'negative' }}])",
}


def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=60000)


def render_region(page, name, t0, t1):
    page.evaluate("""async (name) => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }""", name)
    page.evaluate(f"() => window.sandbox.app.setTimeSelection([{int(t0)}, {int(t1)}])")
    page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
    page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog select[aria-label=Format]')
    page.select_option('.dialog select[aria-label=Format]', 'mp4')
    page.select_option('.dialog select[aria-label=Range]', 'selection')
    ack = page.query_selector('.dialog .export-native input[type=checkbox]')
    if ack:
        ack.check()
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=60000)
    start = time.time()
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog') || /Nothing was written|stopped/.test(document.querySelector('.dialog .export-status')?.textContent ?? '')", timeout=900_000)
    took = time.time() - start
    err = page.evaluate("() => document.querySelector('.dialog .export-status')?.textContent ?? null")
    if err:
        page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
        raise RuntimeError(f'render failed: {err}')
    return took


with sync_playwright() as p:
    srv = harness.serve()
    url = f'http://127.0.0.1:{srv.server_address[1]}/'
    b, page, logs = harness.launch(p, 1600, 1000)
    page.on('dialog', lambda d: d.accept())
    page.goto(url)
    page.wait_for_function('window.sandbox && window.sandbox.app')
    page.wait_for_timeout(800)
    R['renderer'] = page.evaluate("() => { const c = document.createElement('canvas').getContext('webgl2'); const d = c && c.getExtension('WEBGL_debug_renderer_info'); return d ? c.getParameter(d.UNMASKED_RENDERER_WEBGL) : 'unknown'; }")

    # Synthetic costs.
    page.evaluate("() => window.sandbox.app.newProject()")
    ids = page.evaluate(harness.IMPORT_JS, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    eid = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).find((e) => e.type === 'video').id")
    R['clip'] = page.evaluate("() => { const s = window.sandbox.app.project.settings; const c = window.sandbox.app.compositor.canvas; return `project ${s.width}x${s.height}, preview canvas ${c.width}x${c.height}`; }")
    page.evaluate(f"() => window.sandbox.app.seek({int(1.5 * TPS)})")
    wait_render(page)

    def cost(step=False):
        r = page.evaluate(REDRAW, [40, 1 if step else 0])
        r['mean'] = page.evaluate(MEAN)
        return r

    R['clip_plain'] = cost()
    R['clip_plain_stepping'] = cost(True)
    for name, js in SHAPES.items():
        page.evaluate(SET_MASK, [eid, js])
        wait_render(page)
        R[f'clip_mask_{name}'] = cost()
        R[f'clip_mask_{name}_stepping'] = cost(True)
    # Apply to FX with one effect after Pan/Crop.
    page.evaluate(SET_MASK, [eid, "({ ...m.createMask(e.offset, [({FEATHER})(m.ellipsePath('o', W * 0.2, H * 0.1, W * 0.8, H * 0.9), 'both', 0.05)]), applyToFx: true })".replace('{FEATHER}', FEATHER)])
    page.evaluate(f"""() => {{ const s = window.sandbox; const a = s.app; a.edit('fx', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((x) => (x.id === '{eid}' ? {{ ...x, effects: [...x.effects, s.effects.createEffect('gaussian-blur')] }} : x)) }})) }})); }}""")
    wait_render(page)
    R['clip_mask_apply_to_fx_blur'] = cost()
    page.evaluate(SET_MASK, [eid, "({ ...m.createMask(e.offset, [({FEATHER})(m.ellipsePath('o', W * 0.2, H * 0.1, W * 0.8, H * 0.9), 'both', 0.05)]), applyToFx: false })".replace('{FEATHER}', FEATHER)])
    wait_render(page)
    R['clip_mask_cut_blur'] = cost()
    page.evaluate(SET_MASK, [eid, 'null'])
    wait_render(page)
    R['clip_blur_no_mask'] = cost()
    print('synthetic', json.dumps({k: R[k] for k in R if k.startswith('clip')}), flush=True)

    R['raster_cpu_1280x720'] = {name: page.evaluate(RASTER, [js, 20]) for name, js in SHAPES.items()}
    print('raster', json.dumps(R['raster_cpu_1280x720']), flush=True)

    # THE EPICNESS OF FLIPPY: masked events, masks on and off.
    if os.path.exists(os.path.join(VEG, FLIPPY)):
        page.evaluate("() => window.sandbox.app.newProject()")
        page.evaluate("""async (n) => { const f = new File([await (await fetch('/test-media/veg/' + encodeURIComponent(n))).blob()], n); await window.sandbox.workspace.importNative(f); }""", FLIPPY)
        page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
        R['flippy_relinked'] = page.evaluate("""async () => { const a = window.sandbox.app; const bytes = await (await fetch('/test-media/fredcrazy.mp4')).arrayBuffer();
          let ok = 0; for (const asset of Object.values(a.project.assets)) { if (asset.source?.kind === 'generated') continue; try { if (await a.relink(asset, new File([bytes], 'fredcrazy.mp4'), null, true)) ok++; } catch {} } return ok; }""")
        spans = page.evaluate("() => window.sandbox.app.project.tracks.flatMap((t) => t.events).filter((e) => e.type === 'video' && e.panCrop.mask).map((e) => [e.id, e.start, e.length])")
        spans.sort(key=lambda s: s[1])
        TOGGLE = """(on) => { const a = window.sandbox.app; a.edit('masks', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => (e.type === 'video' && e.panCrop.mask ? { ...e, panCrop: { ...e.panCrop, mask: { ...e.panCrop.mask, enabled: on } } } : e)) })) })); }"""
        FRAME = """async (t) => { const a = window.sandbox.app; const pl = a.player; a.seek(t); while (pl.stillRunning) await new Promise((r) => setTimeout(r, 2));
          pl.lastRenderMs = -1; pl.requestRender(); while (pl.lastRenderMs < 0 || pl.stillRunning) await new Promise((r) => setTimeout(r, 1));
          const t1 = performance.now(); a.compositor.readPixels(); return pl.lastRenderMs + performance.now() - t1; }"""
        times = [s[1] + s[2] * k // 4 for s in spans for k in range(4)]
        out = {}
        for on in (True, False):
            page.evaluate(TOGGLE, on)
            for t in times:  # warm: decoded frames in cache
                page.evaluate(FRAME, t)
            v = sorted(page.evaluate(FRAME, t) for t in times)
            out['masks_on' if on else 'masks_off'] = {'median_ms': round(v[len(v) // 2], 1), 'p90_ms': round(v[int(len(v) * 0.9)], 1), 'n': len(v)}
        R['flippy_masked_frames'] = out
        fps = page.evaluate("() => { const r = window.sandbox.app.project.settings.rate; return r.num / r.den; }")
        renders = {}
        t0 = spans[0][1]
        for on in (True, False):
            page.evaluate(TOGGLE, on)
            try:
                s = render_region(page, f'perf-mask-{on}.mp4', t0, t0 + 3 * TPS)
                renders['masks_on' if on else 'masks_off'] = {'seconds': round(s, 1), 'fps': round(3 * fps / s, 2)}
            except RuntimeError as e:
                renders['masks_on' if on else 'masks_off'] = {'error': str(e)}
        R['flippy_render_3s'] = renders
        R['flippy_masked_events'] = len(spans)
        print('flippy', json.dumps({k: R[k] for k in R if k.startswith('flippy')}), flush=True)
    else:
        print('SKIP flippy: not present')
    b.close()
    os.makedirs(harness.OUT, exist_ok=True)
    json.dump(R, open(os.path.join(harness.OUT, 'measure_v023.json'), 'w'), indent=1)
