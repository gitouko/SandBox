"""Project integrity: unsaved-work detection without timeline events, confirmation on
new/open/restore and on closing the page, saves that race with edits or with opening
another project, autosave flushing when the page is hidden, and single render sessions."""
import json, sys, time
from playwright.sync_api import sync_playwright
from harness import serve, launch, OWNER_SBX

srv = serve()
url = f'http://127.0.0.1:{srv.server_address[1]}/'
failures = []

def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + (f' — {detail}' if detail else ''))
    if not ok: failures.append(name)

FETCH = "async (n) => new File([await (await fetch('/test-media/' + n)).blob()], n, { lastModified: 1700000000000 })"
DIRTY = "() => ({ dirty: window.sandbox.app.dirty, title: document.title })"
# The newest autosave there is (each tab writes a record of its own since 0.3.1).
AUTOSAVE = """() => new Promise((res) => { const r = indexedDB.open('sandbox'); r.onsuccess = () => { const all = r.result.transaction('autosave').objectStore('autosave').getAll(); all.onsuccess = () => { const q = { result: all.result.sort((a, b) => b.savedAt - a.savedAt)[0] }; res(q.result ? { savedAt: q.result.savedAt, unsaved: q.result.unsaved, tracks: JSON.parse(q.result.json).project.tracks.length, width: JSON.parse(q.result.json).project.settings.width } : null); }; }; })"""
# A save target whose write and close take time, recording what reaches the "disk".
SLOW_PICKER = """() => {
  window.__disk = null;
  window.__writes = 0;
  const handle = { name: 'race.sbx', createWritable: async () => { window.__writes++; let pending = null; return {
    write: async (t) => { await new Promise((r) => setTimeout(r, 600)); pending = t; },
    close: async () => { await new Promise((r) => setTimeout(r, 200)); window.__disk = pending; },
    abort: async () => {},
  }; } };
  window.showSaveFilePicker = async () => handle;
  window.__handle = handle;
}"""

with sync_playwright() as p:
    b, page, logs = launch(p)
    page.goto(url)
    page.wait_for_function('window.sandbox')
    check('fresh project is clean', not page.evaluate(DIRTY)['dirty'])

    # Importing media without placing it is unsaved work.
    page.evaluate(f"async () => {{ await window.sandbox.app.importFiles([await ({FETCH})('clipA.mp4')]); }}")
    # The title follows the state on the next animation frame (listeners are batched).
    try: page.wait_for_function("document.title.startsWith('•')", timeout=3000)
    except Exception: pass
    d = page.evaluate(DIRTY)
    check('importing media into an empty timeline marks the project unsaved', d['dirty'] and d['title'].startswith('•'), json.dumps(d))
    dialogs = []
    def dismiss(dlg):
        dialogs.append(dlg.type)
        dlg.dismiss()
    page.on('dialog', dismiss)
    page.keyboard.press('Control+Alt+n')
    time.sleep(0.3)
    check('New Project asks first; canceling keeps the work', dialogs == ['confirm'] and len(page.evaluate('() => Object.keys(window.sandbox.app.project.assets)')) == 1, str(dialogs))
    page.remove_listener('dialog', dismiss)

    # Settings changes in an empty project are unsaved work too.
    page.evaluate("() => { window.confirm = () => true; window.sandbox.app.newProject(); }")
    check('a new project is clean', not page.evaluate(DIRTY)['dirty'])
    page.evaluate("() => window.sandbox.app.edit('Project properties', (p) => ({ ...p, settings: { ...p.settings, width: 1280, height: 720 } }))")
    check('changing settings of an empty project marks it unsaved', page.evaluate(DIRTY)['dirty'])
    page.evaluate('() => window.sandbox.app.undo()')
    check('undoing back to the saved state is clean again', not page.evaluate(DIRTY)['dirty'])

    # Hiding the page writes the autosave at once instead of after the 1.5 s delay.
    page.evaluate("() => window.sandbox.app.edit('Insert audio track', (p) => ({ ...p, tracks: [...p.tracks, { id: 'extra1', type: 'audio', name: 'A2', mute: false, solo: false, volume: 1, events: [] }] }))")
    page.evaluate("() => { Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true }); document.dispatchEvent(new Event('visibilitychange')); }")
    time.sleep(0.3)
    rec = page.evaluate(AUTOSAVE)
    check('hiding the page flushes the autosave immediately', rec and rec['tracks'] == 3 and rec['unsaved'] is True, json.dumps(rec))
    page.evaluate("() => { Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true }); }")

    # A save racing with an edit: the file gets the state at save time; the edit stays unsaved.
    page.evaluate(SLOW_PICKER)
    tracks_at_save = page.evaluate('() => window.sandbox.app.project.tracks.length')
    page.evaluate('() => { window.__save = window.sandbox.workspace.save(true); }')
    time.sleep(0.2)
    page.evaluate("() => window.sandbox.app.edit('Insert audio track', (p) => ({ ...p, tracks: [...p.tracks, { id: 'extra2', type: 'audio', name: 'A3', mute: false, solo: false, volume: 1, events: [] }] }))")
    page.evaluate('() => window.__save')
    disk = page.evaluate('() => JSON.parse(window.__disk).project.tracks.length')
    d = page.evaluate(DIRTY)
    check('an edit made during a save stays unsaved', d['dirty'] and disk == tracks_at_save, f'file has {disk} tracks (expected {tracks_at_save}); {json.dumps(d)}')
    check('the saved file becomes the project file', page.evaluate('() => window.sandbox.app.fileHandle === window.__handle && window.sandbox.app.fileName === "race.sbx"'))
    page.evaluate('() => window.sandbox.app.undo()')
    check('undo to exactly the saved state is clean', not page.evaluate(DIRTY)['dirty'])

    # Opening another project while a save is still writing must not adopt the old file.
    page.evaluate(SLOW_PICKER)
    page.evaluate("() => window.sandbox.app.edit('x', (p) => ({ ...p, settings: { ...p.settings, sampleRate: 44100 } }))")
    page.evaluate('() => { window.__save = window.sandbox.workspace.save(true); }')
    time.sleep(0.2)
    other = '{"format":"sandbox-project","version":1,"project":{"settings":{"width":640,"height":480,"rate":{"num":25,"den":1},"sampleRate":48000,"autoCrossfade":true},"assets":{},"tracks":[]}}'
    page.evaluate('async (t) => { await window.sandbox.workspace.openText(t, "other.sbx"); }', other)
    page.evaluate('() => window.__save')
    st = page.evaluate('() => ({ name: window.sandbox.app.fileName, handle: window.sandbox.app.fileHandle === window.__handle, dirty: window.sandbox.app.dirty, width: window.sandbox.app.project.settings.width })')
    check('a save finishing after another project opened does not take it over', st['name'] == 'other.sbx' and not st['handle'] and not st['dirty'] and st['width'] == 640, json.dumps(st))

    # Concurrent saves run one after the other.
    page.evaluate(SLOW_PICKER)
    page.evaluate("() => { window.__handle.name = 'other.sbx'; window.sandbox.app.markSaved(window.sandbox.app.project, window.sandbox.app.session, window.__handle, 'other.sbx'); }")
    page.evaluate("() => window.sandbox.app.edit('x', (p) => ({ ...p, settings: { ...p.settings, width: 800 } }))")
    page.evaluate('() => Promise.all([window.sandbox.workspace.save(false), window.sandbox.workspace.save(false)])')
    st = page.evaluate('() => ({ writes: window.__writes, width: JSON.parse(window.__disk).project.settings.width, dirty: window.sandbox.app.dirty })')
    check('two saves in a row both complete in order', st['writes'] == 2 and st['width'] == 800 and not st['dirty'], json.dumps(st))

    # Rendering: one session at a time, and the flag clears however the dialog closes.
    page.evaluate(f"async () => {{ const {{ app }} = window.sandbox; const [id] = await app.importFiles([await ({FETCH})('clipA.mp4')]); app.insertAsset(id, 0); }}")
    page.evaluate("""() => { window.__picks = 0; window.showSaveFilePicker = async () => { window.__picks++; await new Promise((r) => setTimeout(r, 300)); throw new DOMException('cancel', 'AbortError'); }; }""")
    page.keyboard.press('Control+m')
    page.wait_for_selector('.dialog button.primary:not([disabled])', timeout=20000)
    page.locator('.dialog button.primary').dblclick()
    time.sleep(0.8)
    check('double-clicking Render starts one render', page.evaluate('() => window.__picks') == 1, str(page.evaluate('() => window.__picks')))
    page.keyboard.press('Control+m')
    check('a second Render As dialog cannot open', page.locator('.dialog').count() == 1)
    page.locator('.dialog button', has_text='Cancel').focus()
    page.keyboard.press('Escape')
    time.sleep(0.2)
    check('closing the dialog with Esc ends the render session', page.locator('.dialog').count() == 0 and not page.evaluate('() => window.sandbox.app.exporting'))

    # Closing the page with unsaved work asks, and the autosave is written first. (Playwright's
    # close(run_before_unload) never completes in this headless Chrome once any beforeunload
    # listener exists, so the handler is exercised with a cancelable beforeunload event.)
    UNLOAD = "() => { const e = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(e); return e.defaultPrevented; }"
    page.evaluate("() => window.sandbox.app.edit('y', (p) => ({ ...p, settings: { ...p.settings, width: 1024 } }))")
    check('leaving with unsaved work asks for confirmation', page.evaluate(UNLOAD))
    time.sleep(0.3)
    rec = page.evaluate(AUTOSAVE)
    check('leaving writes the autosave at once', rec and rec['unsaved'] is True and rec['width'] == 1024, json.dumps(rec))
    page.evaluate("() => { window.confirm = () => true; window.sandbox.app.newProject(); }")
    check('leaving a clean project does not ask', not page.evaluate(UNLOAD))
    errs = [l for l in logs if l.startswith('pageerror')]
    check('no page errors', not errs, '; '.join(errs[:3]))
    b.close()

sys.exit(1 if failures else 0)
