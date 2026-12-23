"""Legacy equivalence: the owner's projects (private, tests/e2e/media) shown and rendered by the
0.1.2 build and by this build. Every frame of the paused preview at full quality (1920×1080) is
compared exactly (SHA-256 of the pixels, plus the largest channel difference on a sample grid);
the whole project is rendered by both builds and the decoded pictures and audio compared; the
owner's media replacement (funny rage 2020 480p.mp4 for fredcrazy.mp4) is repeated through the
Replace Media dialog in both builds and compared, and this build's render of it is compared with
the owner's 0.1.2 render of it.

Usage: check_legacy.py [path to the 0.1.2 build, default /tmp/baseline/dist012]
The 0.1.2 build is made from revision 2abc6cb with `npm ci && npm run build`. Without the owner's
replacement file clipA.mp4 stands in for it (both builds still have to agree); comparisons with an
owner's render that is absent are skipped, and said."""
import urllib.parse, base64, functools, hashlib, http.server, json, os, subprocess, sys, threading, time
import numpy as np
from playwright.sync_api import sync_playwright
import harness
from harness import launch, MEDIA, OUT

# --analyze: only compare the renders an earlier run left in out/.
ANALYZE_ONLY = '--analyze' in sys.argv
if ANALYZE_ONLY: sys.argv.remove('--analyze')
OLD = sys.argv[1] if len(sys.argv) > 1 else '/tmp/baseline/dist012'
NEW = harness.DIST
OTHER = next(n for n in ('funny rage 2020 480p.mp4', 'clipA.mp4') if os.path.exists(os.path.join(MEDIA, n)))
TPS = 141120000
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''), flush=True)
    if not ok: failures.append(name)

def server(root):
    class H(harness.Handler):
        def translate_path(self, path):
            p = urllib.parse.unquote(path.split('?')[0])
            if p.startswith('/test-media/'):
                return os.path.join(MEDIA, p[len('/test-media/'):])
            return os.path.join(root, p.lstrip('/'))
    srv = http.server.ThreadingHTTPServer(('127.0.0.1', 0), H)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return f'http://127.0.0.1:{srv.server_address[1]}/' + ('editor/' if os.path.exists(os.path.join(root, 'editor', 'index.html')) else '')  # (the editor's own page since 0.3.0)

URLS = {'0.1.2': server(OLD), '0.1.3': server(NEW)}

OPEN = """async (t) => { const { app, workspace } = window.sandbox; await workspace.openText(t, 'owner.sbx');
  const f = new File([await (await fetch('/test-media/fredcrazy.mp4')).blob()], 'fredcrazy.mp4', { lastModified: 1696201022000 });
  return await app.relink(Object.values(app.project.assets)[0], f, null); }"""
FRAME = """async () => { const px = window.sandbox.app.compositor.readPixels();
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', px)); let hex = ''; for (const b of d) hex += b.toString(16).padStart(2, '0');
  const s = []; for (let i = 0; i < px.length; i += 4 * 211) s.push(px[i], px[i + 1], px[i + 2], px[i + 3]);
  return { hash: hex, sample: s, n: px.length }; }"""
REPLACE = """async (other) => { const { app, workspace } = window.sandbox;
  const file = new File([await (await fetch('/test-media/' + other)).blob()], other, { lastModified: 1700000000000 });
  window.showOpenFilePicker = async () => [{ kind: 'file', name: file.name, getFile: async () => file }];
  const asset = Object.values(app.project.assets)[0];
  workspace.media.onReplace(asset); }"""
SAVE_TO = """async (name) => { const root = await navigator.storage.getDirectory();
  const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""
READ_B64 = """async (name) => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile(); const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }"""

def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=30000)

def all_frames(page, n):
    out = []
    for f in range(n):
        page.evaluate(f"window.sandbox.app.seek({f * TPS // 60})")
        wait_render(page)
        out.append(page.evaluate(FRAME))
    return out

def render(page, name):
    page.evaluate(SAVE_TO, name)
    page.evaluate("() => document.querySelector('.timeline-canvas')?.focus()")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=30000)
    page.locator('.dialog button.primary').click()
    page.wait_for_function("() => !document.querySelector('.dialog')", timeout=900_000)
    note = page.evaluate('() => window.sandbox.app.notices.at(-1)?.text') or ''
    path = os.path.join(OUT, name)
    open(path, 'wb').write(base64.b64decode(page.evaluate(READ_B64, name)))
    return note, path

def frame_hashes(path):
    """MD5 of every decoded frame (streamed: full-size renders do not fit in memory together)."""
    out = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-map', '0:v', '-f', 'framemd5', '-'], capture_output=True, text=True).stdout
    return [l.split(',')[-1].strip() for l in out.splitlines() if l and not l.startswith('#')]

def small(path):
    v = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', 'scale=480:270', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    return np.frombuffer(v, np.uint8).reshape(-1, 270, 480, 3)

def audio(path):
    a = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], capture_output=True).stdout
    return np.frombuffer(a, np.float32).reshape(-1, 2)

def compare(name, a, b):
    same = sum(1 for x, y in zip(a, b) if x['hash'] == y['hash'])
    worst = max((max(abs(p - q) for p, q in zip(x['sample'], y['sample'])) for x, y in zip(a, b)), default=999)
    diff = [i for i, (x, y) in enumerate(zip(a, b)) if x['hash'] != y['hash']]
    check(f'{name}: every preview frame identical in 0.1.2 and 0.1.3', len(a) == len(b) and same == len(a), f'{same}/{len(a)} identical, largest sampled difference {worst}, differing frames {diff[:12]}')
    return diff

def analyze(results):
    for kind, baseline in (('render', 'baseline-test 0.1.2.mp4'), ('replaced-render', 'baseline-test 0.1.2 replaced.mp4')):
        f_old, f_new = results[('0.1.2', kind)][1], results[('0.1.3', kind)][1]
        h0, h1 = frame_hashes(f_old), frame_hashes(f_new)
        same = sum(1 for x, y in zip(h0, h1) if x == y)
        if len(h0) == len(h1) and same == len(h0):
            check(f'{kind}: 0.1.3 renders the same decoded pictures as 0.1.2', True, f'{len(h0)} frames, every decoded frame identical')
        else:
            v0, v1 = small(f_old), small(f_new)
            d = [float(np.abs(x.astype(np.int16) - y).mean()) for x, y in zip(v0, v1)]
            # The software H.264 encoder is not bit-reproducible from run to run: two renders of the owner's project by the
            # same build differed by up to 1.87/255 mean per frame (median 0.52) on this machine. The preview comparison
            # above checks the shared rendering path exactly.
            check(f'{kind}: 0.1.3 renders the same pictures as 0.1.2 within encoder run-to-run differences', len(h0) == len(h1) and max(d) < 3, f'{len(h0)} / {len(h1)} frames, {same} decode identically; mean abs difference (480×270) median {np.median(d):.2f}, max {max(d):.2f}')
        a0, a1 = audio(f_old), audio(f_new)
        ad = float(np.abs(a0 - a1).max()) if a0.shape == a1.shape else 999
        check(f'{kind}: 0.1.3 renders the same decoded audio as 0.1.2', a0.shape == a1.shape and ad == 0, f'{a0.shape} / {a1.shape}, largest difference {ad}')
        if not os.path.exists(os.path.join(MEDIA, baseline)) or (kind == 'replaced-render' and not OTHER.startswith('funny')):
            print(f'SKIP {kind}: {baseline} is not here'); continue
        vb, v1 = small(os.path.join(MEDIA, baseline)), small(f_new)
        d = [float(np.abs(x.astype(np.int16) - y).mean()) for x, y in zip(vb, v1)]
        check(f"{kind}: matches the owner's 0.1.2 render ({baseline}) frame by frame within encoder differences", len(vb) == len(v1) and max(d) < 6, f'{len(vb)} / {len(v1)} frames, mean abs difference median {np.median(d):.2f}, max {max(d):.2f}')
        ab = audio(os.path.join(MEDIA, baseline))
        n = min(len(ab), len(a1)) - 2000
        best = max(range(-1024, 1025, 8), key=lambda k: float(np.dot(ab[2000:n, 0], a1[2000 + k:n + k, 0])) if 2000 + k >= 0 and n + k <= len(a1) else -1e9)
        al = a1[2000 + best:n + best]
        snr = 10 * np.log10(np.sum(ab[2000:n] ** 2) / max(1e-12, np.sum((ab[2000:n] - al) ** 2)))
        check(f"{kind}: audio matches the owner's render (aligned within one AAC frame)", abs(best) <= 1024 and snr > 15, f'offset {best} samples, SNR {snr:.1f} dB (the owner rendered AAC; this browser may encode Opus)')

fixtures = [n for n in ('test 0.1.2.sbx', 'test 0.1.1.sbx', 'test 0.1.1 (resaved by 0.1.2).sbx') if os.path.exists(os.path.join(MEDIA, n))]
results = {}
if ANALYZE_ONLY:
    for build in ('0.1.2', '0.1.3'):
        results[(build, 'render')] = ('', os.path.join(OUT, f'legacy-{build}.mp4'))
        results[(build, 'replaced-render')] = ('', os.path.join(OUT, f'legacy-{build}-replaced.mp4'))
else:
    with sync_playwright() as p:
        for build, url in URLS.items():
            b, page, logs = launch(p, 1700, 1050)
            page.on('dialog', lambda d: d.accept())
            page.goto(url)
            page.wait_for_function('window.sandbox')
            page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
            for fx in fixtures:
                t0 = time.time()
                ok = page.evaluate(OPEN, open(os.path.join(MEDIA, fx)).read())
                results[(build, fx)] = all_frames(page, 304) if ok else []
                print(f'{build} {fx}: relinked {ok}, 304 frames in {time.time() - t0:.0f} s', flush=True)
            # The owner's render, then the media replacement.
            page.evaluate(OPEN, open(os.path.join(MEDIA, fixtures[0])).read())
            t0 = time.time()
            results[(build, 'render')] = render(page, f'legacy-{build}.mp4')
            print(f'{build} render: {results[(build, "render")][0]} in {time.time() - t0:.0f} s', flush=True)
            page.evaluate(REPLACE, OTHER)
            page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=60000)
            page.locator('.dialog button.primary').click()
            page.wait_for_function("() => !document.querySelector('.dialog')")
            page.wait_for_function("(n) => Object.values(window.sandbox.app.project.assets).some((a) => a.name === n)", arg=OTHER)
            results[(build, 'replaced')] = all_frames(page, 304)
            results[(build, 'replaced-render')] = render(page, f'legacy-{build}-replaced.mp4')
            errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
            check(f'{build}: no console errors', not errs, '; '.join(errs[:3]))
            b.close()

    for fx in fixtures:
        compare(fx, results[('0.1.2', fx)], results[('0.1.3', fx)])
    compare(f'media replaced by {OTHER}', results[('0.1.2', 'replaced')], results[('0.1.3', 'replaced')])

analyze(results)

print(f'{len(failures)} failure(s)')
sys.exit(1 if failures else 0)
