"""Media lifecycle: thumbnails and waveforms after import, reopening in the same session,
a full reload with recovery, automatic reconnection through stored file handles (OPFS
handles stand in for picked files), manual relinking after opening offline, repeated
project switching, replaced or released media during generation, and relink identity.
Uses the owner's private test.sbx and fredcrazy.mp4 from tests/e2e/media."""
import json, os, sys, time
from playwright.sync_api import sync_playwright
from harness import serve, launch, MEDIA, OWNER_SBX, migrated

srv = serve()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
sbx = open(os.path.join(MEDIA, OWNER_SBX)).read()
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''))
    if not ok: failures.append(name)

FETCH = "async (n) => new File([await (await fetch('/test-media/' + n)).blob()], n, { lastModified: 1696201022000 })"
DERIVED = """async (timeout) => {
  const { app } = window.sandbox;
  const ids = Object.keys(app.project.assets);
  const t0 = performance.now();
  for (;;) {
    const r = ids.map((id) => ({ id, online: app.library.has(id), gen: app.library.generation(id), thumb: !!app.library.thumbnail(id), peaks: !!app.library.waveform(id) || !app.project.assets[id].audio }));
    if (r.every((x) => x.online && x.thumb && x.peaks) || performance.now() - t0 > timeout) return r;
    await new Promise((res) => setTimeout(res, 100));
  }
}"""
PANEL_THUMB = """() => { const c = document.querySelector('.media-item canvas.thumb'); if (!c) return -1;
  const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; }"""

with sync_playwright() as p:
    b, page, logs = launch(p)
    cdp = page.context.new_cdp_session(page)
    page.goto(url)
    page.wait_for_function('window.sandbox')

    # Import through a stored file handle (OPFS handles have read permission, like a granted picked file).
    page.evaluate("""async () => {
      const root = await navigator.storage.getDirectory();
      const fh = await root.getFileHandle('fredcrazy.mp4', { create: true });
      const w = await fh.createWritable(); await w.write(await (await fetch('/test-media/fredcrazy.mp4')).blob()); await w.close();
      const { app } = window.sandbox;
      const [id] = await app.importFiles([await fh.getFile()], [fh]);
      app.insertAsset(id, 0);
      const ph = await root.getFileHandle('project.sbx', { create: true });
      window.showSaveFilePicker = async () => ph;
    }""")
    r = page.evaluate(DERIVED, 15000)
    time.sleep(0.3)
    check('1. import: thumbnail and waveform appear', all(x['thumb'] and x['peaks'] for x in r), json.dumps(r))
    check('1. import: Project Media shows the thumbnail', page.evaluate(PANEL_THUMB) > 20)
    gen1 = r[0]['gen']

    # Save, then reopen the saved file in the same session: stored handle reconnects automatically.
    page.evaluate('() => window.sandbox.workspace.save(false)')
    saved = page.evaluate("async () => (await (await (await navigator.storage.getDirectory()).getFileHandle('project.sbx')).getFile()).text()")
    page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "project.sbx"); }', saved)
    r = page.evaluate(DERIVED, 15000)
    time.sleep(0.3)
    check('2. reopen in the same session: reconnected automatically, thumbnail and waveform regenerated', all(x['thumb'] and x['peaks'] for x in r) and r[0]['gen'] != gen1, json.dumps(r))
    check('2. reopen: Project Media thumbnail restored', page.evaluate(PANEL_THUMB) > 20)
    page.screenshot(path='lifecycle_reopen.png')

    # Full reload and recovery from autosave, reconnecting through the stored handle.
    page.evaluate('() => window.sandbox.app.edit("Rename", (p) => ({ ...p, tracks: p.tracks.map((t, i) => i ? t : { ...t, name: "Renamed" }) }))')
    page.evaluate('() => window.sandbox.app.flushAutosave()')
    time.sleep(0.5)
    page.reload()
    page.wait_for_function('window.sandbox')
    page.get_by_role('button', name='Restore').click(timeout=5000)
    page.wait_for_function('Object.keys(window.sandbox.app.project.assets).length > 0')
    r = page.evaluate(DERIVED, 15000)
    time.sleep(0.3)
    check('3. reload + restore: media reconnects, thumbnail and waveform regenerate', all(x['thumb'] and x['peaks'] for x in r), json.dumps(r))
    check('3. restored session is marked unsaved', page.evaluate('() => window.sandbox.app.dirty') and page.evaluate("() => window.sandbox.app.project.tracks[0].name") == 'Renamed')
    page.evaluate('() => { window.confirm = () => true; }')

    # The owner's project opened offline, drawn while offline, then relinked by hand.
    page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "test.sbx"); }', sbx)
    time.sleep(1.0)  # the timeline and media panel ask for thumbnails and peaks while offline
    offline = page.evaluate('() => ({ missing: window.sandbox.app.missingAssets().length, json: window.sandbox.app.serialize() })')
    orig = json.loads(sbx)['project']
    check('4. the owner project opens unchanged apart from the format 3 representation (49 events, 4 tracks)', json.loads(offline['json'])['project'] == migrated(orig) and sum(len(t['events']) for t in orig['tracks']) == 49 and len(orig['tracks']) == 4)
    # A file with the same name and size but other content is refused (0.1.0 accepted it by name and size).
    forged = page.evaluate("""async () => {
      const { app } = window.sandbox;
      const bytes = new Uint8Array(await (await fetch('/test-media/fredcrazy.mp4')).arrayBuffer());
      bytes[2000000] ^= 0xff;
      const ok = await app.relink(Object.values(app.project.assets)[0], new File([bytes], 'fredcrazy.mp4'), null);
      return { ok, online: app.library.has('d7cc75f79e74'), notice: app.notices.at(-1)?.text };
    }""")
    check('7. same name and size, different content: refused', not forged['ok'] and not forged['online'] and 'content differs' in (forged['notice'] or ''), json.dumps(forged))
    other = page.evaluate("""async () => { const { app } = window.sandbox;
      const f = new File([await (await fetch('/test-media/clipA.mp4')).blob()], 'clipA.mp4');
      return await app.relink(Object.values(app.project.assets)[0], f, null); }""")
    check('7. a different file is refused', other is False)
    page.evaluate(f"async () => {{ const {{ app }} = window.sandbox; await app.relink(Object.values(app.project.assets)[0], await ({FETCH})('fredcrazy.mp4'), null); }}")
    r = page.evaluate(DERIVED, 15000)
    time.sleep(0.3)
    check('4. offline then relinked: thumbnail and waveform appear', all(x['thumb'] and x['peaks'] for x in r), json.dumps(r))
    check('4. Project Media thumbnail after relink', page.evaluate(PANEL_THUMB) > 20)
    page.evaluate("() => { const a = window.sandbox.app; a.seek(326352000); a.select(['257ae9e1e4a6']); window.sandbox.workspace.eventWindow.open('257ae9e1e4a6'); }")
    time.sleep(1.0)
    check('4. Event FX workspace shows the current source frame after reopening', page.evaluate("() => !!window.sandbox.workspace.eventWindow.editor?.frame"))
    page.screenshot(path='lifecycle_test_sbx.png')
    page.evaluate('() => window.sandbox.workspace.eventWindow.close()')

    # A relink still probing when another project opens must not attach anything.
    stale = page.evaluate(f"""async () => {{
      const {{ app }} = window.sandbox;
      const asset = Object.values(app.project.assets)[0];
      app.library.release(asset.id);
      const pending = app.relink(asset, await ({FETCH})('fredcrazy.mp4'), null);
      app.newProject();
      return {{ ok: await pending, attached: app.library.has(asset.id), assets: Object.keys(app.project.assets).length }};
    }}""")
    check('6. relink made obsolete by a project switch attaches nothing', not stale['ok'] and not stale['attached'] and stale['assets'] == 0, json.dumps(stale))

    # Media replaced while its thumbnail is being made: only the new media's thumbnail survives.
    swap = page.evaluate(f"""async () => {{
      const {{ app }} = window.sandbox;
      const lib = app.library;
      const [a] = await app.importFiles([await ({FETCH})('clipA.mp4')]);
      const [bId] = await app.importFiles([await ({FETCH})('index.mp4')]);
      const mediaB = lib.get(bId);
      // Start A's thumbnail, then put B's media under A's id before it finishes.
      lib.thumbnail(a);
      const keep = lib.get(a);
      lib.attach(a, {{ ...mediaB }});
      const t0 = performance.now();
      while (!lib.thumbnail(a) && performance.now() - t0 < 8000) await new Promise((r) => setTimeout(r, 50));
      const bmp = lib.thumbnail(a);
      const c = new OffscreenCanvas(160, 90); const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
      const d = g.getImageData(0, 0, 160, 90).data; let chroma = 0;
      for (let i = 0; i < d.length; i += 4) chroma += Math.max(d[i], d[i + 1], d[i + 2]) - Math.min(d[i], d[i + 1], d[i + 2]);
      return {{ chroma: chroma / (d.length / 4), gen: lib.generation(a) }};
    }}""")
    check('5. replaced media never shows the old thumbnail (grayscale index video, not the colored clip)', swap['chroma'] < 10, json.dumps(swap))

    # Repeated switching: memory stays bounded.
    def heap():
        cdp.send('HeapProfiler.collectGarbage'); time.sleep(0.3)
        return page.evaluate('() => performance.memory.usedJSHeapSize') / 1e6
    page.evaluate("() => { window.confirm = () => true; }")
    sizes = []
    for i in range(12):
        page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "test.sbx"); }', sbx)
        page.evaluate(f"async () => {{ const {{ app }} = window.sandbox; await app.relink(Object.values(app.project.assets)[0], await ({FETCH})('fredcrazy.mp4'), null); }}")
        page.evaluate(DERIVED, 15000)
        page.evaluate('() => window.sandbox.app.seek(150000000)')
        time.sleep(0.2)
        if i in (1, 11): sizes.append(heap())
    check('8. 12 reopen + relink cycles: JS heap does not grow', sizes[1] < sizes[0] * 1.25 + 5, f'{sizes[0]:.1f} MB after 2 cycles, {sizes[1]:.1f} MB after 12')
    errs = [l for l in logs if l.startswith('pageerror') or l.startswith('error')]
    check('no page errors', not errs, '; '.join(errs[:3]))
    b.close()

sys.exit(1 if failures else 0)
