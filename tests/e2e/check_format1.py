"""Format 1 projects keep their rendered and audible behavior. The owner's fixtures are format 2,
so this check makes format 1 projects with the 0.1.1 build itself, from synthetic media: three
events on one video track with partial overlaps (a three-way case), linked audio, a text event,
static HSL, Invert and Vignette (format 1's cx/cy center), animated Pan/Crop with Linear and Hold
keys, and the project's automatic crossfade setting on (every overlap crossfades) and off (none
does). Each is rendered by 0.1.1 and by this build after migration; the paused
preview is compared exactly every 3rd frame, and the decoded renders (pictures and audio).

Usage: check_format1.py [0.1.1 build, default /tmp/baseline/dist011]
The 0.1.1 build is made from revision 21b29a8 with `npm ci && npx vite build --outDir …`."""
import urllib.parse, base64, hashlib, http.server, json, os, subprocess, sys, threading
import numpy as np
from playwright.sync_api import sync_playwright
import harness
from harness import launch, MEDIA, OUT, IMPORT_JS

OLD = sys.argv[1] if len(sys.argv) > 1 else '/tmp/baseline/dist011'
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

URLS = {'0.1.1': server(OLD), 'this build': server(harness.DIST)}
FRAME = """async () => { const px = window.sandbox.app.compositor.readPixels();
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', px)); let hex = ''; for (const b of d) hex += b.toString(16).padStart(2, '0');
  const s = []; for (let i = 0; i < px.length; i += 4 * 211) s.push(px[i], px[i + 1], px[i + 2], px[i + 3]);
  return { hash: hex, sample: s }; }"""
SAVE_TO = """async (name) => { const root = await navigator.storage.getDirectory();
  const h = await root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; }"""
READ_B64 = """async (name) => { const f = await (await (await navigator.storage.getDirectory()).getFileHandle(name)).getFile(); const b = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(s); }"""
RELINK = """async (t) => { const { app, workspace } = window.sandbox; await workspace.openText(t, 'format1.sbx'); let n = 0;
  for (const a of Object.values(app.project.assets)) { const f = new File([await (await fetch('/test-media/' + a.name)).blob()], a.name, { lastModified: 1700000000000 }); if (await app.relink(a, f, null)) n++; }
  return n; }"""

# Built in the 0.1.1 page with its own model shapes (format 1).
BUILD = """async ([names, auto]) => { const app = window.sandbox.app; app.newProject();
  const ids = await app.importFiles(await Promise.all(names.map(async (n) => new File([await (await fetch('/test-media/' + n)).blob()], n, { lastModified: 1700000000000 }))));
  const [clipA, clipB, still] = ids; const S = 141120000;
  app.edit('auto', (p) => ({ ...p, settings: { ...p.settings, autoCrossfade: auto } }));
  app.insertAsset(clipA, 0);
  const vt = app.project.tracks.find((t) => t.type === 'video').id; const at = app.project.tracks.find((t) => t.type === 'audio').id;
  app.insertAsset(still, 4.5 * S, vt, at);
  app.insertAsset(clipB, 6 * S, vt, at);
  window.sandbox.workspace.timeline.insertTextAt(1 * S);
  let n = 0; const id = () => 'fx' + (n++);
  app.edit('fx', (p) => ({ ...p, tracks: p.tracks.map((t) => ({ ...t, events: t.events.map((e) => {
    if (e.type !== 'video') return e;
    if (e.source.kind === 'text') return { ...e, length: 6 * S, source: { ...e.source, text: 'Format 1', size: 140, color: '#ffd000' } };
    const asset = p.assets[e.source.assetId];
    if (asset.name === 'clipA.mp4') return { ...e, effects: [{ id: id(), kind: 'hsl', bypass: false, params: { hue: 0.1, saturation: 0.4, lightness: 1.1 } }] };
    if (asset.name === 'still.png') return { ...e, opacity: 0.8, effects: [{ id: id(), kind: 'invert', bypass: false, params: { amount: 0.6 } }] };
    const k = e.panCrop.keys[0];
    return { ...e, effects: [{ id: id(), kind: 'vignette', bypass: false, params: { outer: 0.7, inner: 0.2, aspect: 1.5, cx: 0.3, cy: 0.6, rotation: 20, feather: 3, color: [0.2, 0, 0.4, 1], invert: false } }],
      panCrop: { ...e.panCrop, keys: [{ ...k, time: e.offset, interp: 'linear' }, { ...k, time: e.offset + 2 * S, interp: 'hold', x: k.x + 100, w: k.w * 0.6, h: k.h * 0.6, rotation: 25 }, { ...k, time: e.offset + 4 * S, interp: 'linear', flipH: true, crop: [0.1, 0, 0, 0.1] }] } };
  }) })) }));
  return app.serialize(); }"""

def wait_render(page):
    page.wait_for_function("!window.sandbox.app.player.stillRunning", timeout=30000)

def frames(page, end):
    out = []
    for f in range(0, end, 3):
        page.evaluate(f"window.sandbox.app.seek({f * TPS // 30})")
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
    path = os.path.join(OUT, name)
    open(path, 'wb').write(base64.b64decode(page.evaluate(READ_B64, name)))
    return decode(path)

def decode(path):
    v = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-vf', 'scale=480:270', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'], capture_output=True).stdout
    a = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', '48000', '-'], capture_output=True).stdout
    return np.frombuffer(v, np.uint8).reshape(-1, 270, 480, 3), np.frombuffer(a, np.float32).reshape(-1, 2)

names = ['clipA.mp4', 'clipB.webm', 'still.png']
CACHE = os.path.join(OUT, 'format1-0.1.1-cache.json')
with sync_playwright() as p:
    texts, res = {}, {}
    builds = ('0.1.1', 'this build')
    if os.path.exists(CACHE):
        # The 0.1.1 side does not change between runs of this build's check: reuse it.
        c = json.load(open(CACHE))
        for auto in (True, False):
            texts[auto] = open(os.path.join(OUT, f'format1-auto-{auto}.sbx')).read()
            res[('0.1.1', auto, 'frames')] = c[str(auto)]
            res[('0.1.1', auto, 'render')] = decode(os.path.join(OUT, f'format1-0.1.1-{auto}.mp4'))
        builds = ('this build',)
        print('0.1.1 results reused from', CACHE)
    for build in builds:
        b, page, logs = launch(p, 1600, 1000)
        page.on('dialog', lambda d: d.accept())
        page.goto(URLS[build])
        page.wait_for_function('window.sandbox')
        page.evaluate("() => window.sandbox.app.setPref('previewQuality', 'full')")
        for auto in (True, False):
            if build == '0.1.1':
                texts[auto] = page.evaluate(BUILD, [names, auto])
                doc = json.loads(texts[auto])
                check(f'format 1 fixture made by 0.1.1 (crossfade setting {auto})', doc['version'] == 1 and doc['app'] == 'SandBox 0.1.1' and sum(len(t['events']) for t in doc['project']['tracks']) == 6, f"version {doc['version']}, {doc['app']}")
                open(os.path.join(OUT, f'format1-auto-{auto}.sbx'), 'w').write(texts[auto])
            else:
                n = page.evaluate(RELINK, texts[auto])
                check(f'this build opens the format 1 project and relinks its media (crossfade setting {auto})', n == 3)
                proj = json.loads(page.evaluate('() => window.sandbox.app.serialize()'))['project']
                vt = max((t for t in proj['tracks'] if t['type'] == 'video'), key=lambda t: len(t['events']))
                got = {(a, e['id']) for e in vt['events'] for a in e.get('crossfadeFrom', [])}
                ev = vt['events']
                partial = {(a['id'], b['id']) for a in ev for b in ev if a['start'] < b['start'] < a['start'] + a['length'] < b['start'] + b['length']}
                check(f'migration: every partial overlap crossfades exactly when the setting was on ({auto})', got == (partial if auto else set()) and len(partial) == 5, f'{len(got)} relationships, {len(partial)} partial overlaps (text inside clip A overlaps the still and clip B partially)')
            page.evaluate("() => window.sandbox.app.player.pause()")
            res[(build, auto, 'frames')] = frames(page, 360)
            res[(build, auto, 'render')] = render(page, f"format1-{build.replace(' ', '-')}-{auto}.mp4")
        errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
        check(f'{build}: no console errors', not errs, '; '.join(errs[:3]))
        b.close()
        if build == '0.1.1':
            json.dump({str(a): res[('0.1.1', a, 'frames')] for a in (True, False)}, open(CACHE, 'w'))

for auto in (True, False):
    a, c = res[('0.1.1', auto, 'frames')], res[('this build', auto, 'frames')]
    same = sum(1 for x, y in zip(a, c) if x['hash'] == y['hash'])
    worst = max(max(abs(p - q) for p, q in zip(x['sample'], y['sample'])) for x, y in zip(a, c))
    check(f'crossfade setting {auto}: every 3rd preview frame of 12 s identical in 0.1.1 and this build', same == len(a), f'{same}/{len(a)} identical, largest sampled difference {worst}')
    (v0, a0), (v1, a1) = res[('0.1.1', auto, 'render')], res[('this build', auto, 'render')]
    d = [float(np.abs(x.astype(np.int16) - y).mean()) for x, y in zip(v0, v1)]
    check(f'crossfade setting {auto}: renders match (pictures within encoder differences)', len(v0) == len(v1) and max(d) < 2, f'{len(v0)} / {len(v1)} frames, mean abs difference max {max(d):.2f}')
    check(f'crossfade setting {auto}: rendered audio identical', a0.shape == a1.shape and float(np.abs(a0 - a1).max()) == 0, f'{a0.shape} / {a1.shape}, largest difference {float(np.abs(a0 - a1).max()) if a0.shape == a1.shape else "n/a"}')

print(f'{len(failures)} failure(s)')
sys.exit(1 if failures else 0)
