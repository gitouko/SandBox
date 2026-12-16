import json, time, subprocess, struct
from harness import *
S = 141120000; FT = S // 30
R = {}
with sync_playwright() as p:
    srv = serve(); b, page, logs = launch(p)
    page.goto(f'http://127.0.0.1:{srv.server_port}/index.html'); page.wait_for_function('window.sandbox')
    ids = page.evaluate(IMPORT_JS, ['rotated.mp4', 'sync.mp4', 'clipA.mp4'])
    page.get_by_role('button', name='Keep', exact=True).click()
    ROT, SYNC, A = ids
    # Rotated phone-style video: displayed portrait, pillarboxed in the 16:9 frame.
    page.evaluate(f"window.sandbox.app.insertAsset('{ROT}', 0)")
    page.evaluate(f"window.sandbox.app.seek({S})"); page.wait_for_timeout(300); page.wait_for_function("!window.sandbox.app.player.stillRunning")
    page.locator('.preview-stage').screenshot(path='shot_rotated.png')
    page.evaluate("window.sandbox.app.selectAll()"); page.keyboard.press('Delete')
    # A/V sync through export: the clip's flash (frame 30) and click (1.000 s) start at 0.5 s on the timeline.
    page.evaluate(f"window.sandbox.app.insertAsset('{SYNC}', {S//2})")
    page.evaluate("delete window.showSaveFilePicker; window.showSaveFilePicker = undefined")
    page.get_by_role('button', name='Render').first.click()
    dlg = page.locator('.dialog'); page.wait_for_function("document.querySelector('.dialog .export-info')?.textContent.includes('Video')", timeout=15000)
    with page.expect_download(timeout=300000) as dl:
        dlg.get_by_role('button', name='Render', exact=True).click()
    dl.value.save_as('sync_export.mp4')
    page.evaluate("window.sandbox.app.selectAll()"); page.keyboard.press('Delete')
    # Scalability: 10,000 events on one track.
    t0 = time.time()
    n = page.evaluate(f"""(() => {{ const a = window.sandbox.app; a.insertAsset('{A}', 0);
      const p = a.project; const tr = p.tracks[0]; const e = tr.events[0]; const ev = [];
      for (let i = 0; i < 10000; i++) ev.push({{ ...e, id: 'x' + i, groupId: null, start: i * {FT}, length: {FT}, offset: (i % 240) * {FT}, panCrop: e.panCrop, effects: [] }});
      a.edit('bulk', (q) => ({{ ...q, tracks: q.tracks.map((t, i) => i === 0 ? {{ ...t, events: ev }} : {{ ...t, events: [] }}) }}));
      return a.project.tracks[0].events.length; }})()""")
    R['events'] = n
    R['ops_ms'] = page.evaluate(f"""(() => {{ const a = window.sandbox.app; const m = {{}}; const time = (k, f) => {{ const t = performance.now(); f(); m[k] = +(performance.now() - t).toFixed(2); }};
      a.select(['x5000']);
      time('edit_one_event', () => a.edit('nudge', (p) => ({{ ...p, tracks: p.tracks.map((t, i) => i ? t : {{ ...t, events: t.events.map((e) => e.id === 'x5000' ? {{ ...e, start: e.start + 1 }} : e).sort((x, y) => x.start - y.start) }}) }})));
      time('split_at_cursor', () => {{ a.seek({5000*FT + FT//2}); a.split(); }});
      time('undo', () => a.undo());
      time('select_all', () => a.selectAll());
      time('autosave_serialize', () => a.serialize());
      return m; }})()""")
    page.evaluate("window.sandbox.workspace.timeline.fit()")
    draws = page.evaluate("""(() => { const tl = window.sandbox.workspace.timeline; const out = [];
      for (let i = 0; i < 20; i++) { const t = performance.now(); tl.draw(); out.push(performance.now() - t); } out.sort((a, b) => a - b); return [out[10], out[18]]; })()""")
    R['timeline_draw_ms_fit_all_median_p90'] = [round(x, 2) for x in draws]
    page.evaluate("window.sandbox.workspace.timeline.zoom(400)")
    draws = page.evaluate("""(() => { const tl = window.sandbox.workspace.timeline; const out = [];
      for (let i = 0; i < 20; i++) { const t = performance.now(); tl.draw(); out.push(performance.now() - t); } out.sort((a, b) => a - b); return [out[10], out[18]]; })()""")
    R['timeline_draw_ms_zoomed_median_p90'] = [round(x, 2) for x in draws]
    # Mouse move of one event among 10,000 through the UI.
    page.evaluate(f"window.sandbox.app.seek({5000*FT})")
    page.screenshot(path='shot_10k.png')
    R['console_errors'] = [l for l in logs if ('error' in l.lower() or 'pageerror' in l) and 'GPU stall' not in l][:5]
    print(json.dumps(R, indent=1))
    b.close()
# Analyze the sync export: first bright frame and click onset must coincide.
log = subprocess.run(['ffmpeg', '-i', 'sync_export.mp4', '-vf', 'signalstats,metadata=print:key=lavfi.signalstats.YAVG', '-f', 'null', '-'], capture_output=True, text=True).stderr.splitlines()
flash = None
for prev, line in zip(log, log[1:]):
    if 'YAVG=' in line and float(line.split('=')[-1]) > 128 and 'pts_time:' in prev:
        flash = float(prev.split('pts_time:')[-1]); break
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', 'sync_export.mp4', '-ac', '1', '-f', 'f32le', '-'], capture_output=True).stdout
v = struct.unpack('%df' % (len(raw) // 4), raw)
onset = next(i for i, x in enumerate(v) if abs(x) > 0.2) / 48000
print('flash at', flash, 's; click onset at', round(onset, 4), 's; A/V offset', round((onset - flash) * 1000, 1), 'ms')
