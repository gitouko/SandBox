"""Measurement (0.1.3 investigation; 0.1.5 bounded processing): how long playback waits for pitched
audio after seeking deep into a long pitched event, and whether loop playback reuses processed audio.
Works with builds before 0.1.5 (runs processed from their start) and after (in chunks).
Usage: measure_pitch_seek.py [build folder, default: this checkout's dist]

Setup: synthetic media/long180.m4a (make_media.sh; 180 s), one event over all of it at +700 cents.
For each seek depth, the processed and decoded audio is dropped first (a cold start, as after
opening a project), then playback starts at that depth and the script measures how long until
the processed audio covers the position plus 250 ms (`ready`), and how long until the first
processed samples exist at all (`first piece`). This is a measurement, not a pass/fail check:
the numbers depend on the machine. Run it alone (other browser work slows it down)."""
import functools, http.server, json, os, sys, threading, time, urllib.parse
from playwright.sync_api import sync_playwright
import harness
from harness import serve, launch, IMPORT_JS, MEDIA

if len(sys.argv) > 1:
    root = sys.argv[1]
    class H(harness.Handler):
        def translate_path(self, path):
            q = urllib.parse.unquote(path.split('?')[0])
            if q.startswith('/test-media/'): return os.path.join(MEDIA, q[len('/test-media/'):])
            return os.path.join(root, q.lstrip('/'))
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
else:
    srv = serve()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
TPS = 141120000

# `ready`: processed samples from the start (before 0.1.5); `readyAt`: whether [i, i + 0.25 s) is processed (both).
RUN = """(at) => { const runs = [...window.sandbox.app.pitchRuns.runs.values()];
  const ok = (r, i) => { if (r.ready !== undefined) return i < r.ready; const c = Math.floor(i / r.chunk); const a = r.complete.length > 1 ? Math.max(0, c * r.chunk - r.pre) : 0;
    if (c + 1 < r.complete.length && i >= (c + 1) * r.chunk - r.xf) return !!r.joined[c + 1]; return i - a < r.filled[c]; };
  return runs.map((r) => { const i0 = Math.floor((at ?? 0) * r.rate); let ready = true; for (let i = i0; i < Math.min(r.n, i0 + Math.round(0.25 * r.rate)); i += 64) if (!ok(r, i)) { ready = false; break; }
    const processed = r.ready !== undefined ? r.ready : [...r.filled].reduce((s, f, c) => s + Math.min(f, r.chunk), 0);
    return { key: r.key, n: r.n, rate: r.rate, readyAt: ready, any: processed > 0, processed, done: r.ready !== undefined ? r.ready >= r.n : [...r.complete].every(Boolean), error: r.error && r.error.message }; }); }"""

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
            r = page.evaluate(RUN, depth)
            if r and r[0]['any'] and first is None: first = time.time() - t0
            if r and r[0]['readyAt']:
                ready = time.time() - t0
                break
            time.sleep(0.05)
        page.evaluate('() => window.sandbox.app.player.pause()')
        r = page.evaluate(RUN, depth)
        rows.append({'depth_s': depth, 'first_piece_s': round(first, 2) if first else None, 'ready_at_position_s': round(ready, 2) if ready else None, 'processed_s': round(r[0]['processed'] / r[0]['rate'], 1) if r else None})
        print(json.dumps(rows[-1]), flush=True)
    # Throughput while processing from the start: seconds of audio processed per second.
    page.evaluate(f"() => {{ const a = window.sandbox.app; a.pitchRuns.clear(); a.seek({170 * TPS}); a.player.play(); }}")
    time.sleep(3)
    r0 = page.evaluate(RUN, 170)[0]['processed']; t0 = time.time()
    time.sleep(5)
    r1 = page.evaluate(RUN, 170)[0]['processed']; dt = time.time() - t0
    page.evaluate('() => window.sandbox.app.player.pause()')
    print(f'processing speed: {(r1 - r0) / 48000 / dt:.1f}× real time (decoded audio cached)', flush=True)

    # Loop playback over a selection deep in the event: the run is processed once and reused.
    page.evaluate(f"""() => {{ const a = window.sandbox.app; const c = window.sandbox.app.pitchRuns; c.created = 0; const orig = c.create.bind(c); c.create = (s) => {{ c.created++; return orig(s); }};
      a.setTimeSelection([100 * {TPS}, 102 * {TPS}]); a.setLoopPlayback(true); a.seek(100 * {TPS}); a.player.play(); }}""")
    missing_after = []
    t0 = time.time()
    while time.time() - t0 < 45:
        r = page.evaluate(RUN, 100)
        if r and (r[0]['done'] or r[0]['readyAt']) and time.time() - t0 > 1: break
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
