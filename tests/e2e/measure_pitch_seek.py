"""Investigation (spec 0.1.3, P2): how long playback waits for pitched audio after seeking deep into
a long pitched event, and whether loop playback reuses processed audio.

Setup: synthetic media/long180.m4a (make_media.sh; 180 s), one event over all of it at +700 cents.
For each seek depth, the processed and decoded audio is dropped first (a cold start, as after
opening a project), then playback starts at that depth and the script measures how long until
the processed audio covers the position plus 250 ms (`ready`), and how long until the first
processed samples exist at all (`first piece`). This is a measurement, not a pass/fail check:
the numbers depend on the machine. Run it alone (other browser work slows it down)."""
import json, sys, time
from playwright.sync_api import sync_playwright
from harness import serve, launch, IMPORT_JS

srv = serve()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
TPS = 141120000

RUN = """() => { const runs = [...window.sandbox.app.pitchRuns.runs.values()]; return runs.map((r) => ({ key: r.key, n: r.n, ready: r.ready, rate: r.rate, error: r.error && r.error.message })); }"""

with sync_playwright() as p:
    b, page, logs = launch(p, 1600, 1000)
    page.goto(url)
    page.wait_for_function('window.sandbox')
    ids = page.evaluate(IMPORT_JS, ['long180.m4a'])
    page.evaluate(f"""() => {{ const a = window.sandbox.app; a.insertAsset('{ids[0]}', 0);
      a.edit('pitch', (p) => ({{ ...p, tracks: p.tracks.map((t) => ({{ ...t, events: t.events.map((e) => ({{ ...e, pitch: 700 }})) }})) }})); }}""")
    length = page.evaluate("() => window.sandbox.app.project.tracks.flatMap(t => t.events)[0].length") / TPS
    print(f'event: {length:.1f} s at +700 cents', flush=True)
    rows = []
    for depth in (0, 10, 30, 60, 120, 170):
        page.evaluate(f"""() => {{ const a = window.sandbox.app; a.player.pause(); a.pitchRuns.clear(); a.pcm.forget('{ids[0]}'); a.seek({int(depth * TPS)}); }}""")
        time.sleep(0.3)
        t0 = time.time()
        page.evaluate('() => window.sandbox.app.player.play()')
        first = None
        ready = None
        while time.time() - t0 < 300:
            r = page.evaluate(RUN)
            if r and r[0]['ready'] > 0 and first is None: first = time.time() - t0
            if r and r[0]['ready'] >= (depth + 0.25) * r[0]['rate']:
                ready = time.time() - t0
                break
            time.sleep(0.05)
        page.evaluate('() => window.sandbox.app.player.pause()')
        r = page.evaluate(RUN)
        rows.append({'depth_s': depth, 'first_piece_s': round(first, 2) if first else None, 'ready_at_position_s': round(ready, 2) if ready else None, 'processed_s': round(r[0]['ready'] / r[0]['rate'], 1) if r else None})
        print(json.dumps(rows[-1]), flush=True)
    # Throughput while processing from the start: seconds of audio processed per second.
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.pitchRuns.clear(); a.seek({170 * TPS}); a.player.play(); }}")
    time.sleep(3)
    r0 = page.evaluate(RUN)[0]['ready']; t0 = time.time()
    time.sleep(5)
    r1 = page.evaluate(RUN)[0]['ready']; dt = time.time() - t0
    page.evaluate('() => window.sandbox.app.player.pause()')
    print(f'processing speed: {(r1 - r0) / 48000 / dt:.1f}× real time (decoded audio cached)', flush=True)

    # Loop playback over a selection deep in the event: the run is processed once and reused.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const c = window.sandbox.app.pitchRuns; c.created = 0; const orig = c.create.bind(c); c.create = (s) => {{ c.created++; return orig(s); }};
      a.setTimeSelection([100 * {TPS}, 102 * {TPS}]); a.setLoopPlayback(true); a.seek(100 * {TPS}); a.player.play(); }}""")
    missing_after = []
    t0 = time.time()
    while time.time() - t0 < 45:
        r = page.evaluate(RUN)
        if r and r[0]['ready'] >= r[0]['n']: break
        time.sleep(0.2)
    done_at = time.time() - t0
    runs_before = page.evaluate("() => window.sandbox.app.pitchRuns.created")
    t1 = time.time()
    while time.time() - t1 < 6:
        missing_after.append(page.evaluate('() => window.sandbox.app.player.audioMissing'))
        time.sleep(0.1)
    runs_after = page.evaluate("() => window.sandbox.app.pitchRuns.created")
    page.evaluate('() => window.sandbox.app.player.pause()')
    print(json.dumps({'loop': '100–102 s', 'run_complete_after_s': round(done_at, 1), 'runs_created_before_reuse': runs_before, 'runs_created_during_6_s_of_repeats': runs_after - runs_before, 'audio_missing_during_repeats': any(missing_after)}), flush=True)
    errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    print('console errors:', errs[:3] or 'none')
    b.close()
