"""Performance measurements for 0.2.2 on dense projects (not pass/fail: the numbers depend on the
machine; this VM renders WebGL in software, so GPU-bound figures say little about a real GPU).
Also: 6 s of playback from the keyboard (clock progress, dropped frames, silent mixed blocks), one
edit over every event with its undo and redo, and the JS heap after a garbage collection before,
during and after (closing with New Project).

For each of the owner's VEGAS projects present in media/veg: import time; every media entry relinked
to fredcrazy.mp4 (the owner's media are not in this workspace); timeline draw time (whole project
and a 10 s view, with waveforms); paused preview frame time at 30 times; the audio mix time of 10 s
at the densest point (real-time factor); and a 3 s MP4 region render (frames per second).

Then synthetic costs: a 1280×720 clip with Track Motion (box), + 2D Shadow, + 2D Glow, Parent Motion;
an audio track with volume and pan envelopes against none.

Usage: python3 tests/e2e/measure_v022.py  (after npm run build)
"""
import json, os, sys, time
from playwright.sync_api import sync_playwright
import harness

TPS = 141_120_000
VEG = os.path.join(harness.MEDIA, 'veg')
R = {}

IMPORT = """async (n) => { const f = new File([await (await fetch('/test-media/veg/' + encodeURIComponent(n))).blob()], n);
  const t0 = performance.now(); await window.sandbox.workspace.importNative(f); return performance.now() - t0; }"""
RELINK = """async () => { const a = window.sandbox.app; const bytes = new Uint8Array(await (await fetch('/test-media/fredcrazy.mp4')).arrayBuffer());
  let ok = 0; for (const asset of Object.values(a.project.assets)) { if (asset.source?.kind === 'generated') continue; try { if (await a.relink(asset, new File([bytes], 'fredcrazy.mp4'), null, true)) ok++; } catch {} } return ok; }"""
TIMELINE = """(n) => { const tl = window.sandbox.workspace.timeline; const ts = []; for (let i = 0; i < n; i++) { const t0 = performance.now(); tl.draw(); ts.push(performance.now() - t0); } ts.sort((a, b) => a - b); return { median_ms: +ts[ts.length >> 1].toFixed(2), p90_ms: +ts[Math.floor(ts.length * 0.9)].toFixed(2) }; }"""
DENSEST = """() => { const p = window.sandbox.app.project; const end = p.tracks.reduce((m, t) => Math.max(m, ...t.events.map((e) => e.start + e.length)), 0);
  let best = 0, at = 0; for (let t = 0; t < end; t += 141120000) { let n = 0; for (const tr of p.tracks) for (const e of tr.events) if (e.start <= t && e.start + e.length > t) n++; if (n > best) { best = n; at = t; } } return { at, events: best, end }; }"""
MIXTIME = """async ([start, seconds]) => { const a = window.sandbox.app; const p = a.project; const sr = p.settings.sampleRate; const tps = 141120000 / sr; const n = Math.round(seconds * sr); const s0 = Math.round(start / tps);
  const { mixInto, neededAudio } = window.sandbox.mixer;
  await Promise.all(neededAudio(p, a.pcm, s0 * tps, (s0 + n) * tps).map((r) => a.pcm.load(r.assetId, r.i0, r.i1)));
  await a.pitchRuns.prepare(p, s0 * tps, (s0 + n) * tps, true); await a.eventFx.prepare(p, a.pcm, a.pitchRuns, s0 * tps, (s0 + n) * tps, true);
  const l = new Float32Array(n), r = new Float32Array(n); const t0 = performance.now();
  for (let i = 0; i < n; i += 1024) mixInto(p, a.pcm, s0 + i, Math.min(1024, n - i), l.subarray(i, i + 1024), r.subarray(i, i + 1024), a.pitchRuns, a.eventFx);
  const ms = performance.now() - t0; return { ms: +ms.toFixed(1), realtime_x: +(seconds * 1000 / ms).toFixed(1) }; }"""
PLAY = """async (seconds) => {
  // While playing: how far the clock got, frames the player skipped, and how often the
  // latest mixed block lacked audio (it played silent there).
  const pl = window.sandbox.app.player; const start = pl.time();
  const t0 = performance.now(); let polls = 0, silent = 0, playing = 0;
  while (performance.now() - t0 < seconds * 1000) { await new Promise((r) => setTimeout(r, 100)); polls++; if (pl.playing) playing++; if (pl.audioMissing) silent++; }
  const played = (pl.time() - start) / 141120000; const wall = (performance.now() - t0) / 1000;
  return { played_s: +played.toFixed(2), wall_s: +wall.toFixed(2), dropped_frames: pl.droppedFrames, silent_polls: silent, playing_polls: playing, polls };
}"""
REDRAW = """async (n) => {
  // Redraws of the paused frame at one position (its decoded frames cached): the draw plus a
  // read-back that waits for the GPU, so the compositing cost is what differs between setups.
  const a = window.sandbox.app; const pl = a.player; const ts = [];
  for (let i = 0; i < n; i++) {
    pl.lastRenderMs = -1; pl.requestRender();
    while (pl.lastRenderMs < 0 || pl.stillRunning) await new Promise((r) => setTimeout(r, 1));
    const t1 = performance.now(); a.compositor.readPixels(); ts.push(pl.lastRenderMs + performance.now() - t1);
  }
  // GPU work is pipelined (one redraw in two can absorb both), so the mean is the per-frame cost.
  const mean = ts.reduce((x, y) => x + y, 0) / n;
  ts.sort((x, y) => x - y);
  return { mean_ms: +mean.toFixed(1), median_ms: +ts[ts.length >> 1].toFixed(1), p90_ms: +ts[Math.floor(ts.length * 0.9)].toFixed(1), n };
}"""
UNDO = """() => {
  // One edit over every event (move by one frame), then undo and redo: one history step each.
  const a = window.sandbox.app; const ids = a.project.tracks.flatMap((t) => t.events.map((e) => e.id));
  const d = Math.round(141120000 / 30);
  let t0 = performance.now(); a.edit('Move all', (p) => window.sandbox.edit.moveEvents(p, ids, d)); const edit = performance.now() - t0;
  t0 = performance.now(); a.undo(); const undo = performance.now() - t0;
  t0 = performance.now(); a.redo(); const redo = performance.now() - t0;
  a.undo();
  return { events: ids.length, edit_ms: +edit.toFixed(1), undo_ms: +undo.toFixed(1), redo_ms: +redo.toFixed(1) };
}"""
SAVE_TO = """async (name) => { const root = await navigator.storage.getDirectory(); const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""


def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=60000)


FRAME = """async (t) => {
  // From the seek to a drawn frame: a draw that finds frames not yet decoded leaves
  // lastRenderMs alone, and the arriving frames ask for another draw.
  const pl = window.sandbox.app.player;
  pl.lastRenderMs = -1;
  const t0 = performance.now();
  window.sandbox.app.seek(t);
  while (pl.lastRenderMs < 0 || pl.stillRunning) {
    if (performance.now() - t0 > 60000) return null;
    await new Promise((r) => setTimeout(r, 2));
  }
  return [pl.lastRenderMs, performance.now() - t0];
}"""


def frames(page, times):
    draw, seek = [], []
    for t in times:
        wait_render(page)
        got = page.evaluate(FRAME, int(t))
        if got:
            draw.append(got[0])
            seek.append(got[1])
    q = lambda v, f: round(sorted(v)[min(len(v) - 1, int(len(v) * f))], 1) if v else None
    return {'draw_median_ms': q(draw, 0.5), 'draw_p90_ms': q(draw, 0.9), 'seek_median_ms': q(seek, 0.5), 'seek_p90_ms': q(seek, 0.9), 'n': len(draw), 'of': len(times)}


def heap(page):
    """JS heap in use after a garbage collection, MB (decoded frames, GPU textures and audio buffers outside the JS heap are not counted)."""
    cdp = page.context.new_cdp_session(page)
    cdp.send('HeapProfiler.collectGarbage')
    m = cdp.send('Runtime.getHeapUsage')
    cdp.detach()
    return round(m['usedSize'] / 2**20, 1)


def render_region(page, name, t0, t1):
    page.evaluate(SAVE_TO, name)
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
    # Done when the dialog closes; a render error keeps it open with the message in its status line.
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
    names = sorted(n for n in os.listdir(VEG) if n.lower().endswith('.veg')) if os.path.isdir(VEG) else []
    # ONLY=a.veg,b.veg measures just those fixtures (SYNTHETIC=0 skips the synthetic part).
    if os.environ.get('ONLY') is not None:
        names = [n for n in names if n in os.environ['ONLY'].split(',')]
    for n in names:
        r = {}
        page.evaluate("() => window.sandbox.app.newProject()")
        r['heap_mb_before'] = heap(page)
        r['import_ms'] = round(page.evaluate(IMPORT, n))
        page.evaluate("() => document.querySelectorAll('.backdrop').forEach((b) => b.remove())")
        r['relinked'] = page.evaluate(RELINK)
        dense = page.evaluate(DENSEST)
        r['densest'] = {'seconds': round(dense['at'] / TPS, 1), 'events': dense['events'], 'project_s': round(dense['end'] / TPS, 1)}
        page.evaluate("() => window.sandbox.workspace.timeline.fit()")
        page.wait_for_timeout(500)
        r['timeline_whole'] = page.evaluate(TIMELINE, 20)
        page.evaluate(f"() => {{ const tl = window.sandbox.workspace.timeline; tl.setVisible(10); window.sandbox.app.seek({dense['at']}); }}")
        page.wait_for_timeout(1500)  # peaks and thumbnails arrive
        r['timeline_10s'] = page.evaluate(TIMELINE, 20)
        end = dense['end']
        r['preview_frame'] = frames(page, [end * i / 30 for i in range(30)])
        r['mix_10s_densest'] = page.evaluate(MIXTIME, [max(0, dense['at'] - 5 * TPS), 10])
        r['heap_mb_loaded'] = heap(page)
        page.evaluate(f"() => window.sandbox.app.seek({max(0, dense['at'] - 2 * TPS)})")
        page.evaluate("() => { document.activeElement?.blur?.(); document.querySelector('.timeline-canvas')?.focus(); }")
        page.keyboard.press('Space')
        r['playback_6s'] = page.evaluate(PLAY, 6)
        page.keyboard.press('Space')
        page.wait_for_timeout(500)
        r['undo'] = page.evaluate(UNDO)
        fps = page.evaluate("() => { const r = window.sandbox.app.project.settings.rate; return r.num / r.den; }")
        try:
            s = render_region(page, f'perf-{n}.mp4', dense['at'], dense['at'] + 3 * TPS)
            r['render_3s'] = {'seconds': round(s, 1), 'fps': round(3 * fps / s, 2)}
        except RuntimeError as e:
            r['render_3s'] = {'error': str(e)}
        r['heap_mb_after_render'] = heap(page)
        page.evaluate("() => window.sandbox.app.newProject()")
        page.wait_for_timeout(1000)
        r['heap_mb_after_close'] = heap(page)
        R[n] = r
        print(n, json.dumps(r), flush=True)
    if os.environ.get('SYNTHETIC') == '0':
        b.close()
        json.dump(R, open(os.path.join(harness.OUT, 'measure_v022.json'), 'w'), indent=1)
        sys.exit(0)
    # Synthetic: Track Motion, Shadow, Glow, Parent Motion.
    page.evaluate("() => window.sandbox.app.newProject()")
    ids = page.evaluate(harness.IMPORT_JS, ['clipA.mp4'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    vt = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'video').id")
    R['clip_size'] = page.evaluate("() => { const s = window.sandbox.app.project.settings; const c = window.sandbox.app.compositor.canvas; return `project ${s.width}x${s.height}, preview canvas ${c.width}x${c.height}`; }")
    page.evaluate(f"() => window.sandbox.app.seek({int(1.5 * TPS)})")
    wait_render(page)
    def motion(js):
        page.evaluate(f"() => {{ const s = window.sandbox; s.app.edit('m', (p) => s.edit.setTrackMotion(p, '{vt}', false, {js})); }}")
        wait_render(page)
    def cost():
        r = page.evaluate(REDRAW, 40)
        # The picture's mean, so a setup that changed nothing on screen shows.
        r['mean'] = page.evaluate("""() => { const px = window.sandbox.app.compositor.readPixels(); let s = 0; for (let i = 0; i < px.length; i += 4) s += px[i] + px[i + 1] + px[i + 2]; return +(s / (px.length / 4) / 3).toFixed(2); }""")
        return r
    R['clip_plain'] = cost()
    motion("s.motion.createMotion()")
    R['clip_identity_motion'] = cost()
    motion("s.motion.setBoxAt(s.motion.createMotion(), 0, { x: 0.1, y: 0, w: 0.6, h: 0.6, orientation: 0, rotation: 20, px: 0.1, py: 0 })")
    R['clip_track_motion'] = cost()
    motion("{ ...s.motion.setBoxAt(s.motion.createMotion(), 0, { x: 0.1, y: 0, w: 0.6, h: 0.6, orientation: 0, rotation: 20, px: 0.1, py: 0 }), shadow: { ...s.motion.createHalo(s.motion.DEFAULT_SHADOW), on: true } }")
    R['clip_motion_shadow'] = cost()
    motion("{ ...s.motion.setBoxAt(s.motion.createMotion(), 0, { x: 0.1, y: 0, w: 0.6, h: 0.6, orientation: 0, rotation: 20, px: 0.1, py: 0 }), shadow: { ...s.motion.createHalo(s.motion.DEFAULT_SHADOW), on: true }, glow: { ...s.motion.createHalo(s.motion.DEFAULT_GLOW), on: true } }")
    R['clip_motion_shadow_glow'] = cost()
    print('synthetic video', json.dumps({k: R[k] for k in R if k.startswith('clip_')}), flush=True)
    # Synthetic: envelopes on a dense audio track.
    page.evaluate("() => window.sandbox.app.newProject()")
    ids = page.evaluate(harness.IMPORT_JS, ['long180.m4a'])
    page.evaluate(f"() => window.sandbox.app.insertAsset('{ids[0]}', 0, null, null)")
    R['mix_plain_10s'] = page.evaluate(MIXTIME, [10 * TPS, 10])
    at = page.evaluate("() => window.sandbox.app.project.tracks.find((t) => t.type === 'audio' && t.events.length).id")
    page.evaluate(f"""() => window.sandbox.app.edit('env', (p) => window.sandbox.edit.setTrack(p, '{at}', {{ pan: 0.2, envelopes: [
      {{ kind: 'volume', points: Array.from({{ length: 200 }}, (_, i) => ({{ time: i * 141120000, value: i % 2 ? 0.5 : 1.5, interp: 'smooth' }})) }},
      {{ kind: 'pan', points: Array.from({{ length: 200 }}, (_, i) => ({{ time: i * 141120000, value: i % 2 ? -0.8 : 0.8, interp: 'linear' }})) }},
      {{ kind: 'mute', points: [{{ time: 0, value: 1, interp: 'hold' }}, {{ time: 30 * 141120000, value: 0, interp: 'hold' }}] }}] }}))""")
    R['mix_envelopes_10s'] = page.evaluate(MIXTIME, [10 * TPS, 10])
    print('synthetic audio', json.dumps({k: R[k] for k in R if k.startswith('mix_')}), flush=True)
    b.close()
json.dump(R, open(os.path.join(harness.OUT, 'measure_v022.json'), 'w'), indent=1)
print(json.dumps(R, indent=1))
